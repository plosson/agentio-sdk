package agentio

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

var loginSpec = &commandSpec{
	Path:   []string{"login"},
	Output: "events",
	Params: []paramSpec{{Kind: kindArgument, Key: "hubUrl", Required: true}},
	Events: &eventsSpec{Progress: []string{"code"}, Success: []string{"approved"}, Failure: []string{"denied", "expired", "error"}},
}

type loginParams struct {
	HubURL string `agentio:"hubUrl"`
}

func startLogin(t *testing.T, how string, spec *commandSpec, extra ...string) *EventHandle {
	t.Helper()
	r := testRunner(t, WithEnv(append(append(os.Environ(), "FAKE_LOGIN="+how), extra...)))
	h, err := r.events(context.Background(), spec, loginParams{HubURL: "https://hub"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func TestEventsApprove(t *testing.T) {
	ctx := context.Background()
	h := startLogin(t, "approve", loginSpec)
	code, err := h.First(ctx, "code")
	if err != nil || code["userCode"] != "BCDF-2345" || code.Name() != "code" {
		t.Fatalf("code: %v %v", code, err)
	}
	if _, ok := code["v"]; ok {
		t.Fatal("the format version is dropped")
	}
	done, err := h.Done(ctx)
	if err != nil || done.Name() != "approved" || done["url"] != "https://hub" {
		t.Fatalf("done: %v %v", done, err)
	}
}

func TestEventsFirstKeepsTheFirstAndEventsHasTheRest(t *testing.T) {
	ctx := context.Background()
	h := startLogin(t, "rotate", loginSpec)
	ch := h.Events()
	first, err := h.First(ctx, "code")
	if err != nil || first["userCode"] != "BCDF-2345" {
		t.Fatalf("first: %v %v", first, err)
	}
	if _, err := h.Done(ctx); err != nil {
		t.Fatal(err)
	}
	if again, err := h.First(ctx, "code"); err != nil || again["userCode"] != "BCDF-2345" {
		t.Fatalf("after a rotation First still returns the first code: %v %v", again, err)
	}
	var codes []any
	for e := range ch {
		if e.Name() == "code" {
			codes = append(codes, e["userCode"])
		}
	}
	if len(codes) != 2 || codes[0] != "BCDF-2345" || codes[1] != "GHJK-6789" {
		t.Fatalf("every code arrives on Events: %v", codes)
	}
}

func TestEventsChannelClosesInOrder(t *testing.T) {
	var names []string
	for e := range startLogin(t, "approve", loginSpec).Events() {
		names = append(names, e.Name())
	}
	if len(names) != 2 || names[0] != "code" || names[1] != "approved" {
		t.Fatalf("events: %v", names)
	}
}

func TestEventsNoiseAndSplitLines(t *testing.T) {
	if done, err := startLogin(t, "noisy", loginSpec).Done(context.Background()); err != nil || done.Name() != "approved" {
		t.Fatalf("noisy: %v %v", done, err)
	}
}

func TestEventsFailures(t *testing.T) {
	ctx := context.Background()
	cases := map[string]string{"deny": "DENIED", "expire": "EXPIRED", "json-error": "NETWORK_ERROR"}
	for how, want := range cases {
		_, err := startLogin(t, how, loginSpec).Done(ctx)
		if codeOf(t, err) != want {
			t.Fatalf("%s: %v", how, err)
		}
	}
	_, err := startLogin(t, "deny", loginSpec).Done(ctx)
	if e := err.(*Error); e.Message != "Login denied" || e.Suggestion != "Run agentio login again" || e.ExitCode != 2 {
		t.Fatalf("denied details: %+v", e)
	}
}

func TestEventsCrashBeforeCode(t *testing.T) {
	ctx := context.Background()
	h := startLogin(t, "crash", loginSpec)
	waiting := make(chan error, 1)
	go func() { _, err := h.First(ctx, "code"); waiting <- err }()
	if _, err := h.Done(ctx); codeOf(t, err) != "NETWORK_ERROR" {
		t.Fatalf("done: %v", err)
	}
	select {
	case err := <-waiting:
		if codeOf(t, err) != "EVENT_NOT_SENT" {
			t.Fatalf("pending code: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("a pending wait for the code must end when agentio does")
	}
	if _, err := h.First(ctx, "code"); codeOf(t, err) != "EVENT_NOT_SENT" {
		t.Fatalf("after the end: %v", err)
	}
}

func TestEventsSuccessByExit(t *testing.T) {
	noSuccess := &commandSpec{Path: loginSpec.Path, Output: "events", Params: loginSpec.Params, Events: &eventsSpec{Progress: []string{"code"}, Failure: []string{"error"}}}
	if done, err := startLogin(t, "quiet-success", noSuccess).Done(context.Background()); err != nil || done != nil {
		t.Fatalf("exit 0 without success events: %v %v", done, err)
	}
	if _, err := startLogin(t, "quiet-success", loginSpec).Done(context.Background()); codeOf(t, err) != "UNEXPECTED_EXIT" {
		t.Fatalf("exit 0 without the declared success: %v", err)
	}
}

func TestEventsCancelTimeoutAbortKillAgentio(t *testing.T) {
	ctx := context.Background()
	pid := filepath.Join(t.TempDir(), "pid")
	h := startLogin(t, "wait", loginSpec, "FAKE_PID_FILE="+pid)
	if _, err := h.First(ctx, "code"); err != nil {
		t.Fatal(err)
	}
	pending := make(chan error, 1)
	go func() { _, err := h.First(ctx, "approved"); pending <- err }()
	time.Sleep(50 * time.Millisecond)
	h.Cancel()
	if _, err := h.Done(ctx); codeOf(t, err) != "CANCELLED" {
		t.Fatalf("cancel: %v", err)
	}
	if err := <-pending; codeOf(t, err) != "CANCELLED" {
		t.Fatalf("a wait pending at cancel: %v", err)
	}
	gone(t, pid)

	pid2 := filepath.Join(t.TempDir(), "pid")
	r := testRunner(t, WithTimeout(300*time.Millisecond), WithEnv(append(os.Environ(), "FAKE_LOGIN=wait", "FAKE_PID_FILE="+pid2)))
	h, _ = r.events(ctx, loginSpec, loginParams{HubURL: "https://hub"}, nil)
	if _, err := h.Done(ctx); codeOf(t, err) != "TIMEOUT" {
		t.Fatalf("timeout: %v", err)
	}
	gone(t, pid2)

	pid3 := filepath.Join(t.TempDir(), "pid")
	r = testRunner(t, WithEnv(append(os.Environ(), "FAKE_LOGIN=wait", "FAKE_PID_FILE="+pid3)))
	parent, cancel := context.WithCancel(ctx)
	h, _ = r.events(parent, loginSpec, loginParams{HubURL: "https://hub"}, nil)
	go func() { time.Sleep(300 * time.Millisecond); cancel() }()
	if _, err := h.Done(ctx); codeOf(t, err) != "ABORTED" {
		t.Fatalf("abort: %v", err)
	}
	gone(t, pid3)
}

func TestEventsDoneHonoursItsOwnContext(t *testing.T) {
	pid := filepath.Join(t.TempDir(), "pid")
	h := startLogin(t, "wait", loginSpec, "FAKE_PID_FILE="+pid)
	defer h.Cancel()
	const still = "stopped waiting for agentio login; it is still running, call Cancel to stop it"
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	_, err := h.Done(ctx)
	if codeOf(t, err) != "TIMEOUT" || err.(*Error).Message != still {
		t.Fatalf("waiting for done gives up with its context: %v", err)
	}
	alive(t, pid)
	cancelled, cancel2 := context.WithCancel(context.Background())
	cancel2()
	_, err = h.First(cancelled, "approved")
	if codeOf(t, err) != "ABORTED" || err.(*Error).Message != still {
		t.Fatalf("a cancelled wait for an event: %v", err)
	}
	alive(t, pid)
	if code, err := h.First(cancelled, "code"); err != nil || code.Name() != "code" {
		t.Fatalf("an event already seen is returned even with a done context: %v %v", code, err)
	}
	h.Cancel()
	if _, err := h.Done(context.Background()); codeOf(t, err) != "CANCELLED" {
		t.Fatalf("after Cancel: %v", err)
	}
	gone(t, pid)
}

func TestEventsWaitAfterStopSaysAgentioStopped(t *testing.T) {
	pid := filepath.Join(t.TempDir(), "pid")
	r := testRunner(t, WithEnv(append(os.Environ(), "FAKE_LOGIN=wait", "FAKE_PID_FILE="+pid)))
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	h, err := r.events(ctx, loginSpec, loginParams{HubURL: "https://hub"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	// The same ctx bounds agentio and the wait: agentio was stopped, so it is not "still running".
	_, err = h.Done(ctx)
	if codeOf(t, err) != "TIMEOUT" || err.(*Error).Message != "agentio login took too long and was stopped" {
		t.Fatalf("the start context ended: %v", err)
	}
	gone(t, pid)
}

func TestEventsDoneWithDoneContextAfterTheEnd(t *testing.T) {
	h := startLogin(t, "approve", loginSpec)
	if _, err := h.Done(context.Background()); err != nil {
		t.Fatal(err)
	}
	expired, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()
	for i := 0; i < 20; i++ {
		if done, err := h.Done(expired); err != nil || done.Name() != "approved" {
			t.Fatalf("an ended command gives its outcome, whatever the wait's context: %v %v", done, err)
		}
		if _, err := h.First(expired, "never"); codeOf(t, err) != "EVENT_NOT_SENT" {
			t.Fatalf("an ended command reports a missing event, not the wait's context: %v", err)
		}
	}
}

func TestEventsRefusals(t *testing.T) {
	r := newRunner("9.9.9", WithBin("/nonexistent/agentio"), WithVersionCheck(false), WithToken("agio1.t"))
	if _, err := r.events(context.Background(), loginSpec, loginParams{HubURL: "https://hub"}, nil); codeOf(t, err) != "CONFIG_ERROR" {
		t.Fatalf("login with a token: %v", err)
	}
	r = newRunner("9.9.9", WithBin("/nonexistent/agentio"), WithVersionCheck(false))
	if _, err := r.events(context.Background(), loginSpec, loginParams{HubURL: "https://hub"}, nil); codeOf(t, err) != "AGENTIO_NOT_FOUND" {
		t.Fatalf("missing agentio: %v", err)
	}
	if _, err := r.events(context.Background(), loginSpec, loginParams{}, nil); codeOf(t, err) != "INVALID_PARAMS" {
		t.Fatalf("missing hub: %v", err)
	}
}

func TestEventsContextAlreadyDone(t *testing.T) {
	r := testRunner(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := r.events(ctx, loginSpec, loginParams{HubURL: "https://hub"}, nil); codeOf(t, err) != "ABORTED" {
		t.Fatalf("cancelled context: %v", err)
	}
	expired, cancel2 := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel2()
	if _, err := r.events(expired, loginSpec, loginParams{HubURL: "https://hub"}, nil); codeOf(t, err) != "TIMEOUT" {
		t.Fatalf("expired context: %v", err)
	}
}

func TestEventsOversizedLineDoesNotHang(t *testing.T) {
	old := maxEventLine
	maxEventLine = 1024
	defer func() { maxEventLine = old }()
	pid := filepath.Join(t.TempDir(), "pid")
	h := startLogin(t, "long", loginSpec, "FAKE_PID_FILE="+pid)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	done, err := h.Done(ctx)
	if done != nil || codeOf(t, err) != "UNEXPECTED_EXIT" {
		t.Fatalf("oversized line: %v %v", done, err)
	}
	gone(t, pid)
}

func TestEventsAbandonedChannelIsFreedByCancel(t *testing.T) {
	pid := filepath.Join(t.TempDir(), "pid")
	h := startLogin(t, "wait", loginSpec, "FAKE_PID_FILE="+pid)
	ch := h.Events()
	<-ch
	h.Cancel()
	deadline := time.After(2 * time.Second)
	for open := true; open; {
		select {
		case _, open = <-ch:
		case <-deadline:
			t.Fatal("the feeder must end after Cancel")
		}
	}
	gone(t, pid)
}
