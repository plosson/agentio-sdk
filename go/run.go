package agentio

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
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

func (r *runner) bin() string            { return r.s.bin }
func (r *runner) timeout() time.Duration { return r.s.timeout }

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

func ctxError(ctx context.Context, name string) *Error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return newError("TIMEOUT", name+" took too long and was stopped")
	}
	return newError("ABORTED", name+" was cancelled")
}

func (r *runner) prepare(spec *CommandSpec, params any) ([]string, error) {
	values, err := paramValues(params)
	if err != nil {
		return nil, err
	}
	return buildArgv(spec, values, r.s.profile)
}

func (r *runner) run(ctx context.Context, spec *CommandSpec, params any, opts []CallOption) (*Result, error) {
	argv, err := r.prepare(spec, params)
	if err != nil {
		return nil, err
	}
	r.checkVersion(ctx)
	stdout, stderr, code, err := r.exec(ctx, argv, callOptions(opts))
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

func (r *runner) exec(ctx context.Context, argv []string, c callSettings) (string, string, int, error) {
	name := "agentio " + argv[0]
	if r.s.timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, r.s.timeout)
		defer cancel()
	}
	if ctx.Err() != nil {
		return "", "", -1, ctxError(ctx, name)
	}
	dir := c.dir
	if dir == "" {
		dir = r.s.dir
	}
	cmd := exec.CommandContext(ctx, r.s.bin, argv...)
	cmd.Env = r.env()
	cmd.Dir = dir
	cmd.Stdin = c.stdin
	cmd.WaitDelay = time.Second
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	runErr := cmd.Run()
	if ctx.Err() != nil {
		return "", "", -1, ctxError(ctx, name)
	}
	if runErr != nil {
		var exitErr *exec.ExitError
		if errors.As(runErr, &exitErr) {
			return stdout.String(), stderr.String(), exitErr.ExitCode(), nil
		}
		return "", "", -1, startFailure(runErr, r.s.bin, name, dir)
	}
	return stdout.String(), stderr.String(), 0, nil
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
		out, _, code, err := r.exec(vctx, []string{"--version"}, callSettings{})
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
