package agentio

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"os/exec"
	"strconv"
	"strings"
	"sync"
)

// maxEventLine is the longest line of agentio output the SDK reads. A variable so tests can lower it.
var maxEventLine = 16 * 1024 * 1024

// Event is one event an event command printed; its name is Name().
type Event map[string]any

// Name is the event's name ("code", "approved", …).
func (e Event) Name() string {
	name, _ := e["event"].(string)
	return name
}

// EventHandle follows an event command such as login.
//
// The ctx given when the command starts (to Login, for example) bounds the
// life of the whole agentio process: when it ends, or the client's timeout
// passes, agentio is stopped. The ctx given to First or Done bounds only
// that wait; when it ends first, agentio keeps running until it finishes or
// Cancel is called.
type EventHandle struct {
	name      string
	startCtx  context.Context // the ctx the command was started with
	runCtx    context.Context // startCtx bounded by the client's timeout; cancelling it stops agentio
	mu        sync.Mutex
	seen      []Event
	changed   chan struct{}
	ended     bool
	stopped   *Error
	cancelled bool
	cancel    context.CancelFunc
	quit      chan struct{}
	quitOnce  sync.Once
	done      chan struct{}
	result    Event
	err       error
}

// First waits for the first event with this name and returns it; every
// later call returns that same event. Later events of the same name arrive
// on Events(). First fails with EVENT_NOT_SENT when agentio ends without
// the event, or with the reason agentio was stopped. When ctx ends first,
// First fails with TIMEOUT or ABORTED and agentio keeps running.
func (h *EventHandle) First(ctx context.Context, name string) (Event, error) {
	for {
		h.mu.Lock()
		e, changed, err := h.find(name)
		h.mu.Unlock()
		if changed == nil {
			return e, err
		}
		select {
		case <-changed:
		case <-ctx.Done():
			h.mu.Lock()
			defer h.mu.Unlock()
			if e, changed, err := h.find(name); changed == nil {
				return e, err
			}
			return nil, h.gaveUp(ctx)
		}
	}
}

// find is the first event with this name, or the error when agentio ended
// without it; otherwise it returns the channel that closes on the next
// change. h.mu must be held.
func (h *EventHandle) find(name string) (Event, <-chan struct{}, error) {
	for _, e := range h.seen {
		if e.Name() == name {
			return e, nil, nil
		}
	}
	if h.ended {
		return nil, nil, h.notSent(name)
	}
	return nil, h.changed, nil
}

// gaveUp is the error of a wait whose own ctx ended before agentio did.
// Unless Cancel was called or agentio's own context ended, agentio is
// still running. The start ctx is checked as well as runCtx because a
// parent's Done closes before its children are cancelled: a wait on the
// start ctx itself can wake before runCtx reports its end. h.mu must be held.
func (h *EventHandle) gaveUp(ctx context.Context) *Error {
	switch {
	case h.cancelled:
		return cancelledError(h.name)
	case h.runCtx.Err() != nil:
		return ctxError(h.runCtx, h.name)
	case h.startCtx.Err() != nil:
		return ctxError(h.startCtx, h.name)
	}
	code := "ABORTED"
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		code = "TIMEOUT"
	}
	return newError(code, "stopped waiting for "+h.name+"; it is still running, call Cancel to stop it")
}

func cancelledError(name string) *Error { return newError("CANCELLED", name+" was cancelled") }

func (h *EventHandle) notSent(name string) *Error {
	if h.stopped != nil {
		return h.stopped
	}
	return newError("EVENT_NOT_SENT", h.name+" ended without sending \""+name+"\"")
}

// Done waits for the outcome: the success event, nil when the command
// succeeds by exiting 0, or an *Error. When ctx ends first, Done fails with
// TIMEOUT or ABORTED and agentio keeps running.
func (h *EventHandle) Done(ctx context.Context) (Event, error) {
	select {
	case <-h.done:
		return h.result, h.err
	case <-ctx.Done():
		h.mu.Lock()
		defer h.mu.Unlock()
		if h.ended {
			return h.result, h.err
		}
		return nil, h.gaveUp(ctx)
	}
}

// Events is every event in order; the channel closes when agentio ends.
// Read it to the end, or call Cancel.
func (h *EventHandle) Events() <-chan Event {
	out := make(chan Event)
	go func() {
		defer close(out)
		i := 0
		for {
			h.mu.Lock()
			if i < len(h.seen) {
				e := h.seen[i]
				i++
				h.mu.Unlock()
				select {
				case out <- e:
				case <-h.quit:
					return
				}
				continue
			}
			if h.ended {
				h.mu.Unlock()
				return
			}
			changed := h.changed
			h.mu.Unlock()
			select {
			case <-changed:
			case <-h.quit:
				return
			}
		}
	}()
	return out
}

// Cancel stops agentio; Done then fails with CANCELLED.
func (h *EventHandle) Cancel() {
	h.mu.Lock()
	if !h.ended {
		h.cancelled = true
	}
	h.mu.Unlock()
	h.quitOnce.Do(func() { close(h.quit) })
	h.cancel()
}

func (h *EventHandle) publish(e Event) {
	h.mu.Lock()
	h.seen = append(h.seen, e)
	close(h.changed)
	h.changed = make(chan struct{})
	h.mu.Unlock()
}

func (r *runner) events(ctx context.Context, spec *commandSpec, params any, opts []CallOption) (*EventHandle, error) {
	argv, err := r.prepare(spec, params)
	if err != nil {
		return nil, err
	}
	env := r.env()
	if len(spec.Path) == 1 && spec.Path[0] == "login" {
		for _, kv := range env {
			if v, ok := strings.CutPrefix(kv, "AGENTIO_TOKEN="); ok && strings.TrimSpace(v) != "" {
				return nil, &Error{Code: "CONFIG_ERROR", Message: "AGENTIO_TOKEN is set, so agentio login would be refused", Suggestion: "Create the client without a token, or unset AGENTIO_TOKEN", ExitCode: -1}
			}
		}
	}
	r.checkVersion(ctx)
	c := callOptions(opts)
	name := "agentio " + strings.Join(spec.Path, " ")
	runCtx, cancel := r.callContext(ctx)
	if runCtx.Err() != nil {
		cancel()
		return nil, ctxError(runCtx, name)
	}
	cmd, dir := r.command(runCtx, argv, c)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, startFailure(err, r.s.bin, name, dir)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := startCmd(cmd, c.stdin); err != nil {
		cancel()
		return nil, startFailure(err, r.s.bin, name, dir)
	}
	h := &EventHandle{name: name, startCtx: ctx, runCtx: runCtx, changed: make(chan struct{}), cancel: cancel, done: make(chan struct{}), quit: make(chan struct{})}
	go h.follow(runCtx, spec, cmd, stdout, &stderr)
	return h, nil
}

func set(names []string) map[string]bool {
	m := map[string]bool{}
	for _, n := range names {
		m[n] = true
	}
	return m
}

func (h *EventHandle) follow(ctx context.Context, spec *commandSpec, cmd *exec.Cmd, stdout io.Reader, stderr *bytes.Buffer) {
	var events eventsSpec
	if spec.Events != nil {
		events = *spec.Events
	}
	success, failure := set(events.Success), set(events.Failure)
	var ok Event
	var failed *Error
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, min(64*1024, maxEventLine)), maxEventLine)
	for scanner.Scan() {
		parsed := parseLine(scanner.Text())
		if parsed == nil {
			continue
		}
		name, isEvent := parsed["event"].(string)
		if !isEvent {
			continue
		}
		delete(parsed, "v")
		e := Event(parsed)
		h.publish(e)
		if ok != nil || failed != nil {
			continue
		}
		if success[name] {
			ok = e
		} else if failure[name] || name == "error" {
			code, _ := e["code"].(string)
			if code == "" {
				code = strings.ToUpper(name)
			}
			message, _ := e["message"].(string)
			if message == "" {
				message = h.name + " ended with \"" + name + "\""
			}
			suggestion, _ := e["suggestion"].(string)
			failed = &Error{Code: code, Message: message, Suggestion: suggestion, ExitCode: -1}
		}
	}
	scanErr := scanner.Err()
	if scanErr != nil {
		// Keep reading so agentio is never blocked writing, and Wait returns.
		_, _ = io.Copy(io.Discard, stdout)
	}
	waitErr := cmd.Wait()
	exit, known := exitCode(cmd, waitErr)
	if !known {
		exit = -1
	}

	h.mu.Lock()
	switch {
	case h.cancelled:
		h.stopped = cancelledError(h.name)
	case ctx.Err() != nil:
		h.stopped = ctxError(ctx, h.name)
	}
	switch {
	case h.stopped != nil:
		h.err = h.stopped
	case failed != nil:
		failed.ExitCode, failed.Stderr = exit, stderr.String()
		h.err = failed
	case ok != nil:
		h.result = ok
	case scanErr != nil:
		h.err = &Error{Code: "UNEXPECTED_EXIT", Message: h.name + " wrote a line longer than " + strconv.Itoa(maxEventLine) + " bytes, so its events could not be read", ExitCode: exit, Stderr: stderr.String()}
	case exit == 0 && len(success) == 0:
	case exit == 0:
		h.err = &Error{Code: "UNEXPECTED_EXIT", Message: h.name + " ended without " + strings.Join(events.Success, " or "), ExitCode: 0, Stderr: stderr.String()}
	default:
		h.err = errorFromOutput("", stderr.String(), exit)
	}
	h.ended = true
	close(h.changed)
	h.changed = make(chan struct{})
	h.mu.Unlock()
	h.cancel()
	close(h.done)
}
