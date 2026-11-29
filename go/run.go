package agentio

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// versionCheckTimeout bounds the one-time `agentio --version` check.
const versionCheckTimeout = 3 * time.Second

// Result is what a command printed. JSON holds its output for commands that print JSON.
type Result struct {
	JSON   json.RawMessage
	Text   string
	Stderr string
}

// Decode unmarshals the command's JSON output into v.
func (r *Result) Decode(v any) error {
	if len(r.JSON) == 0 {
		return newError("NO_JSON", "the command printed no JSON")
	}
	return json.Unmarshal(r.JSON, v)
}

type runner struct {
	s                settings
	generatedVersion string
	versionOnce      sync.Once
}

func newRunner(generatedVersion string, opts ...Option) *runner {
	s := defaultSettings()
	for _, o := range opts {
		o(&s)
	}
	return &runner{s: s, generatedVersion: generatedVersion}
}

// env is the inherited environment with home and token applied and auto-update always off.
func (r *runner) env() []string {
	base := r.s.env
	if base == nil {
		base = os.Environ()
	}
	out := make([]string, 0, len(base)+3)
	for _, kv := range base {
		key, _, _ := strings.Cut(kv, "=")
		if key == "AGENTIO_NO_AUTO_UPDATE" || (r.s.home != "" && key == "AGENTIO_HOME") || (r.s.token != "" && key == "AGENTIO_TOKEN") {
			continue
		}
		out = append(out, kv)
	}
	if r.s.home != "" {
		out = append(out, "AGENTIO_HOME="+r.s.home)
	}
	if r.s.token != "" {
		out = append(out, "AGENTIO_TOKEN="+r.s.token)
	}
	return append(out, "AGENTIO_NO_AUTO_UPDATE=1")
}

// callContext is ctx bounded by the client's timeout, when it has one.
func (r *runner) callContext(ctx context.Context) (context.Context, context.CancelFunc) {
	if r.s.timeout > 0 {
		return context.WithTimeout(ctx, r.s.timeout)
	}
	return context.WithCancel(ctx)
}

func ctxError(ctx context.Context, name string) *Error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return newError("TIMEOUT", name+" took too long and was stopped")
	}
	return newError("ABORTED", name+" was cancelled")
}

func (r *runner) prepare(spec *commandSpec, params any) ([]string, error) {
	values, err := paramValues(params)
	if err != nil {
		return nil, err
	}
	return buildArgv(spec, values, r.s.profile)
}

func (r *runner) run(ctx context.Context, spec *commandSpec, params any, opts []CallOption) (*Result, error) {
	argv, err := r.prepare(spec, params)
	if err != nil {
		return nil, err
	}
	r.checkVersion(ctx)
	stdout, stderr, code, err := r.exec(ctx, "agentio "+strings.Join(spec.Path, " "), argv, callOptions(opts))
	if err != nil {
		return nil, err
	}
	if code != 0 {
		return nil, errorFromOutput(stdout, stderr, code)
	}
	res := &Result{Text: stdout, Stderr: stderr}
	if spec.Output == "json" {
		res.JSON = jsonOutput(stdout)
	}
	return res, nil
}

// exec runs agentio with argv and returns its output and exit code; name is
// the command as errors call it ("agentio gmail list").
func (r *runner) exec(ctx context.Context, name string, argv []string, c callSettings) (string, string, int, error) {
	ctx, cancel := r.callContext(ctx)
	defer cancel()
	if ctx.Err() != nil {
		return "", "", -1, ctxError(ctx, name)
	}
	cmd, dir := r.command(ctx, argv, c)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := startCmd(cmd, c.stdin); err != nil {
		return "", "", -1, startFailure(err, r.s.bin, name, dir)
	}
	waitErr := cmd.Wait()
	if ctx.Err() != nil {
		return "", "", -1, ctxError(ctx, name)
	}
	code, ok := exitCode(cmd, waitErr)
	if !ok {
		return "", "", -1, startFailure(waitErr, r.s.bin, name, dir)
	}
	return stdout.String(), stderr.String(), code, nil
}

// command builds the agentio process: environment, working folder (the call's,
// else the client's) and a one-second grace for output pipes after it ends.
// It returns the folder it chose. Stdin, Stdout and Stderr are left to the caller.
func (r *runner) command(ctx context.Context, argv []string, c callSettings) (*exec.Cmd, string) {
	dir := c.dir
	if dir == "" {
		dir = r.s.dir
	}
	cmd := exec.CommandContext(ctx, r.s.bin, argv...)
	cmd.Env = r.env()
	cmd.Dir = dir
	cmd.WaitDelay = time.Second
	return cmd, dir
}

// startCmd wires stdin and starts cmd. A nil or *os.File stdin is handed to the
// process directly. Any other reader is copied by a goroutine the SDK owns, so
// Wait never waits for a reader that blocks.
func startCmd(cmd *exec.Cmd, stdin io.Reader) error {
	if f, isFile := stdin.(*os.File); stdin == nil || isFile {
		if isFile {
			cmd.Stdin = f
		}
		return cmd.Start()
	}
	pipe, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() {
		_, _ = io.Copy(pipe, stdin)
		_ = pipe.Close()
	}()
	return nil
}

// exitCode reads a finished process's exit code from the error Wait returned.
// A child that outlives agentio and holds its output open (exec.ErrWaitDelay)
// does not change how agentio itself exited.
func exitCode(cmd *exec.Cmd, waitErr error) (int, bool) {
	if waitErr == nil {
		return 0, true
	}
	var exitErr *exec.ExitError
	if errors.As(waitErr, &exitErr) || errors.Is(waitErr, exec.ErrWaitDelay) {
		return cmd.ProcessState.ExitCode(), true
	}
	return -1, false
}

// checkVersion warns once per client when the installed agentio is not the
// version this SDK was generated from. It never fails or blocks a call for
// longer than versionCheckTimeout.
func (r *runner) checkVersion(ctx context.Context) {
	if !r.s.versionCheck {
		return
	}
	r.versionOnce.Do(func() {
		vctx, cancel := context.WithTimeout(ctx, versionCheckTimeout)
		defer cancel()
		out, _, code, err := r.exec(vctx, "agentio --version", []string{"--version"}, callSettings{})
		if err != nil || code != 0 {
			return
		}
		if found := strings.TrimSpace(out); found != r.generatedVersion {
			r.s.warn(fmt.Sprintf("agentio-sdk was generated for agentio %s, but the installed agentio is %s", r.generatedVersion, found))
		}
	})
}

// jsonOutput is a command's JSON output: one document, or one per line
// (returned as an array); nil when the output is not JSON.
func jsonOutput(stdout string) json.RawMessage {
	text := strings.TrimSpace(stdout)
	if text == "" {
		return nil
	}
	if json.Valid([]byte(text)) {
		return json.RawMessage(text)
	}
	var parts []string
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if !json.Valid([]byte(line)) {
			return nil
		}
		parts = append(parts, line)
	}
	return json.RawMessage("[" + strings.Join(parts, ",") + "]")
}
