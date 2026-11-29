package agentio

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func testRunner(t *testing.T, opts ...Option) *runner {
	t.Helper()
	return newRunner("9.9.9", append([]Option{WithBin(fakeBin(t)), WithVersionCheck(false)}, opts...)...)
}

func TestRunTextAndJSON(t *testing.T) {
	ctx := context.Background()
	r := testRunner(t)
	res, err := r.run(ctx, testSpec("text", "text"), nil, nil)
	if err != nil || res.Text != "line one\nline two\n" || res.Stderr != "a note\n" || res.JSON != nil {
		t.Fatalf("text: %+v %v", res, err)
	}
	res, err = r.run(ctx, testSpec("pretty", "json"), nil, nil)
	var pretty struct{ Items []int }
	if err != nil || res.Decode(&pretty) != nil || !reflect.DeepEqual(pretty.Items, []int{1, 2}) {
		t.Fatalf("json: %+v %v", res, err)
	}
	res, err = r.run(ctx, testSpec("lines", "json"), nil, nil)
	var lines []map[string]int
	if err != nil || res.Decode(&lines) != nil || len(lines) != 2 || lines[1]["a"] != 2 {
		t.Fatalf("one JSON document per line: %s %v", res.JSON, err)
	}
	res, _ = r.run(ctx, testSpec("text", "text"), nil, nil)
	if err := res.Decode(&lines); codeOf(t, err) != "NO_JSON" {
		t.Fatal("decoding a text result must fail with NO_JSON")
	}
}

func TestRunArgumentsEnvAndDir(t *testing.T) {
	ctx := context.Background()
	dir, _ := filepath.EvalSymlinks(t.TempDir())
	r := testRunner(t, WithHome("/h"), WithToken("agio1.t"), WithDir(dir), WithEnv([]string{"PATH=" + os.Getenv("PATH"), "AGENTIO_NO_AUTO_UPDATE=0", "AGENTIO_HOME=/old"}))
	type p struct {
		A string `agentio:"a"`
	}
	spec := testSpec("echo", "text", paramSpec{Kind: kindArgument, Key: "a", Required: true})
	res, err := r.run(ctx, spec, p{A: "$(touch pwned); `id` * ~"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var echo struct {
		Args []string
		Env  map[string]*string
		Cwd  string
	}
	if err := json.Unmarshal([]byte(res.Text), &echo); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(echo.Args, []string{"--", "$(touch pwned); `id` * ~"}) {
		t.Fatalf("args: %q", echo.Args)
	}
	if *echo.Env["home"] != "/h" || *echo.Env["token"] != "agio1.t" || *echo.Env["noUpdate"] != "1" || echo.Cwd != dir {
		t.Fatalf("env/cwd: %+v %s", echo.Env, echo.Cwd)
	}
}

func TestRunCallDirBeatsClientDir(t *testing.T) {
	ctx := context.Background()
	clientDir, _ := filepath.EvalSymlinks(t.TempDir())
	callDir, _ := filepath.EvalSymlinks(t.TempDir())
	r := testRunner(t, WithDir(clientDir))
	cwd := func(opts ...CallOption) string {
		t.Helper()
		res, err := r.run(ctx, testSpec("echo", "text"), nil, opts)
		if err != nil {
			t.Fatal(err)
		}
		var echo struct{ Cwd string }
		if err := json.Unmarshal([]byte(res.Text), &echo); err != nil {
			t.Fatal(err)
		}
		return echo.Cwd
	}
	if got := cwd(WithCallDir(callDir)); got != callDir {
		t.Fatalf("the call's folder wins: %s, want %s", got, callDir)
	}
	if got := cwd(); got != clientDir {
		t.Fatalf("without one, the client's: %s, want %s", got, clientDir)
	}
	if got := cwd(WithCallDir("")); got != clientDir {
		t.Fatalf("an empty call folder is no folder: %s, want %s", got, clientDir)
	}
	if got := cwd(WithCallDir("/nonexistent-dir-xyz"), WithCallDir(callDir)); got != callDir {
		t.Fatalf("the last call option wins: %s", got)
	}
	_, err := r.run(ctx, testSpec("echo", "text"), nil, []CallOption{WithCallDir("/nonexistent-call-dir")})
	if codeOf(t, err) != "SPAWN_FAILED" || !strings.Contains(err.Error(), "/nonexistent-call-dir") {
		t.Fatalf("a missing call folder is named, not the client's: %v", err)
	}
}

func TestRunErrorsNameTheWholeCommand(t *testing.T) {
	r := testRunner(t, WithTimeout(300*time.Millisecond))
	spec := &commandSpec{Path: []string{"hang", "deeper"}, Output: "text"}
	if _, err := r.run(context.Background(), spec, nil, nil); codeOf(t, err) != "TIMEOUT" || err.(*Error).Message != "agentio hang deeper took too long and was stopped" {
		t.Fatalf("timeout: %v", err)
	}
	_, err := testRunner(t, WithDir("/nonexistent-dir-xyz")).run(context.Background(), &commandSpec{Path: []string{"echo", "deeper"}, Output: "text"}, nil, nil)
	if codeOf(t, err) != "SPAWN_FAILED" || !strings.HasPrefix(err.(*Error).Message, "agentio echo deeper could not start in /nonexistent-dir-xyz") {
		t.Fatalf("missing dir: %v", err)
	}
}

func TestRunStdin(t *testing.T) {
	r := testRunner(t)
	res, err := r.run(context.Background(), testSpec("stdin", "text"), nil, []CallOption{WithStdin(strings.NewReader("mail body\n"))})
	if err != nil || res.Text != `{"stdin":"mail body\n"}`+"\n" {
		t.Fatalf("stdin: %q %v", res.Text, err)
	}
	res, err = r.run(context.Background(), testSpec("stdin", "text"), nil, nil)
	if err != nil || res.Text != `{"stdin":""}`+"\n" {
		t.Fatalf("no stdin: %q %v", res.Text, err)
	}
}

func TestRunErrors(t *testing.T) {
	ctx := context.Background()
	r := testRunner(t)
	cases := map[string]struct {
		output, code string
		exit         int
	}{
		"fail-json":     {"json", "AUTH_FAILED", 2},
		"fail-text":     {"text", "NOT_FOUND", 5},
		"fail-new-code": {"text", "BRAND_NEW", 1},
		"fail-bare":     {"text", "UNKNOWN_ERROR", 3},
	}
	for mode, want := range cases {
		_, err := r.run(ctx, testSpec(mode, want.output), nil, nil)
		if code := codeOf(t, err); code != want.code {
			t.Fatalf("%s: code %s", mode, code)
		}
		if err.(*Error).ExitCode != want.exit {
			t.Fatalf("%s: exit %d", mode, err.(*Error).ExitCode)
		}
	}
}

func TestRunTimeoutAndCancelKillAgentio(t *testing.T) {
	pidFile := filepath.Join(t.TempDir(), "pid")
	r := testRunner(t, WithEnv(append(os.Environ(), "FAKE_PID_FILE="+pidFile)))
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	started := time.Now()
	_, err := r.run(ctx, testSpec("hang", "text"), nil, nil)
	if codeOf(t, err) != "TIMEOUT" || time.Since(started) > 5*time.Second {
		t.Fatalf("timeout: %v after %s", err, time.Since(started))
	}
	gone(t, pidFile)

	pidFile2 := filepath.Join(t.TempDir(), "pid")
	r = testRunner(t, WithEnv(append(os.Environ(), "FAKE_PID_FILE="+pidFile2)))
	ctx2, cancel2 := context.WithCancel(context.Background())
	go func() { time.Sleep(500 * time.Millisecond); cancel2() }()
	if _, err := r.run(ctx2, testSpec("hang", "text"), nil, nil); codeOf(t, err) != "ABORTED" {
		t.Fatalf("cancel: %v", err)
	}
	gone(t, pidFile2)

	done, cancel3 := context.WithCancel(context.Background())
	cancel3()
	if _, err := r.run(done, testSpec("echo", "text"), nil, nil); codeOf(t, err) != "ABORTED" {
		t.Fatalf("already cancelled: %v", err)
	}
	r = testRunner(t, WithTimeout(300*time.Millisecond))
	if _, err := r.run(context.Background(), testSpec("hang", "text"), nil, nil); codeOf(t, err) != "TIMEOUT" {
		t.Fatalf("client timeout: %v", err)
	}
}

func TestRunMissingBinaryAndDir(t *testing.T) {
	if _, err := newRunner("9.9.9", WithBin("/nonexistent/agentio"), WithVersionCheck(false)).run(context.Background(), testSpec("echo", "text"), nil, nil); codeOf(t, err) != "AGENTIO_NOT_FOUND" {
		t.Fatalf("missing binary: %v", err)
	}
	_, err := testRunner(t, WithDir("/nonexistent-dir-xyz")).run(context.Background(), testSpec("echo", "text"), nil, nil)
	if codeOf(t, err) != "SPAWN_FAILED" || !strings.Contains(err.Error(), "/nonexistent-dir-xyz") {
		t.Fatalf("missing dir: %v", err)
	}
	if _, err := newRunner("9.9.9", WithBin("/nonexistent/agentio"), WithVersionCheck(false)).run(context.Background(), testSpec("echo", "text"), 42, nil); codeOf(t, err) != "INVALID_PARAMS" {
		t.Fatalf("invalid params before start: %v", err)
	}
}

func TestVersionCheck(t *testing.T) {
	var warnings []string
	warn := func(m string) { warnings = append(warnings, m) }
	r := newRunner("9.9.9", WithBin(fakeBin(t)), WithWarn(warn), WithEnv(append(os.Environ(), "FAKE_VERSION=9.9.8")))
	for i := 0; i < 2; i++ {
		if _, err := r.run(context.Background(), testSpec("text", "text"), nil, nil); err != nil {
			t.Fatal(err)
		}
	}
	if len(warnings) != 1 || warnings[0] != "agentio-sdk was generated for agentio 9.9.9, but the installed agentio is 9.9.8" {
		t.Fatalf("warnings: %q", warnings)
	}
	warnings = nil
	_, _ = newRunner("9.9.9", WithBin(fakeBin(t)), WithWarn(warn)).run(context.Background(), testSpec("text", "text"), nil, nil)
	_, _ = newRunner("9.9.9", WithBin(fakeBin(t)), WithWarn(warn), WithVersionCheck(false), WithEnv(append(os.Environ(), "FAKE_VERSION=1.0.0"))).run(context.Background(), testSpec("text", "text"), nil, nil)
	if len(warnings) != 0 {
		t.Fatalf("no warning expected: %q", warnings)
	}
	hung := newRunner("9.9.9", WithBin(fakeBin(t)), WithWarn(warn), WithEnv(append(os.Environ(), "FAKE_VERSION_HANG=1")))
	started := time.Now()
	if _, err := hung.run(context.Background(), testSpec("text", "text"), nil, nil); err != nil || time.Since(started) > versionCheckTimeout+3*time.Second {
		t.Fatalf("a hanging --version must not block the call: %v after %s", err, time.Since(started))
	}
}

func TestWithWarnNilKeepsTheDefaultPrinter(t *testing.T) {
	read, write, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	stderr := os.Stderr
	os.Stderr = write
	defer func() { os.Stderr = stderr }()
	called := false
	r := newRunner("9.9.9", WithBin(fakeBin(t)), WithWarn(func(string) { called = true }), WithWarn(nil), WithEnv(append(os.Environ(), "FAKE_VERSION=9.9.8")))
	if _, err := r.run(context.Background(), testSpec("text", "text"), nil, nil); err != nil {
		t.Fatal(err)
	}
	os.Stderr = stderr
	_ = write.Close()
	printed, _ := io.ReadAll(read)
	if called || string(printed) != "agentio-sdk was generated for agentio 9.9.9, but the installed agentio is 9.9.8\n" {
		t.Fatalf("WithWarn(nil) prints to stderr: called=%v printed=%q", called, printed)
	}
}

func TestJSONOutput(t *testing.T) {
	if jsonOutput("") != nil || jsonOutput("{\"a\":1}\nnot json\n") != nil {
		t.Fatal("empty or mixed output is not JSON")
	}
	if string(jsonOutput(" [1,2] ")) != "[1,2]" {
		t.Fatal(string(jsonOutput(" [1,2] ")))
	}
}

func TestRunSuccessWithLeakedChildKeepsOutput(t *testing.T) {
	pidFile := filepath.Join(t.TempDir(), "pid")
	r := testRunner(t, WithEnv(append(os.Environ(), "FAKE_PID_FILE="+pidFile)))
	t.Cleanup(func() {
		if b, err := os.ReadFile(pidFile); err == nil {
			if pid, err := strconv.Atoi(strings.TrimSpace(string(b))); err == nil {
				_ = syscall.Kill(pid, syscall.SIGKILL)
			}
		}
	})
	res, err := r.run(context.Background(), testSpec("leak", "text"), nil, nil)
	if err != nil || res.Text != "done\n" {
		t.Fatalf("a child holding stdout open must not turn exit 0 into an error: %+v %v", res, err)
	}
}

func TestRunTimeoutWithBlockedStdin(t *testing.T) {
	pidFile := filepath.Join(t.TempDir(), "pid")
	r := testRunner(t, WithEnv(append(os.Environ(), "FAKE_PID_FILE="+pidFile)))
	pr, pw := io.Pipe()
	defer pw.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	started := time.Now()
	_, err := r.run(ctx, testSpec("hang", "text"), nil, []CallOption{WithStdin(pr)})
	if codeOf(t, err) != "TIMEOUT" || time.Since(started) > 2*time.Second {
		t.Fatalf("blocked stdin must not hang the call: %v after %s", err, time.Since(started))
	}
	gone(t, pidFile)
}
