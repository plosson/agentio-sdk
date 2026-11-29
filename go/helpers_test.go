package agentio

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// fakeBin is the fake agentio the tests run (tests/fixtures/fake-agentio.ts, a bun script).
// The test is skipped where the fake cannot run, as in `go test all` outside this repository.
func fakeBin(t *testing.T) string {
	t.Helper()
	p, err := filepath.Abs("../tests/fixtures/fake-agentio.ts")
	if err != nil {
		t.Fatal(err)
	}
	if why := fakeUnavailable(p); why != "" {
		t.Skip(why)
	}
	return p
}

// fakeUnavailable says why the fake agentio at path cannot run here, or "" when it can.
func fakeUnavailable(path string) string {
	if _, err := os.Stat(path); err != nil {
		return "the fake agentio " + path + " is missing: run these tests from the agentio-sdk repository"
	}
	if _, err := exec.LookPath("bun"); err != nil {
		return "the fake agentio needs bun, which is not on PATH"
	}
	return ""
}

// testSpec is a command whose first word picks the fake's behaviour.
func testSpec(mode, output string, params ...paramSpec) *commandSpec {
	return &commandSpec{Path: []string{mode}, Output: output, Params: params}
}

func codeOf(t *testing.T, err error) string {
	t.Helper()
	var e *Error
	if !errors.As(err, &e) {
		t.Fatalf("want *agentio.Error, got %T: %v", err, err)
	}
	return e.Code
}

// alive fails the test if the process whose pid the fake wrote is not running.
func alive(t *testing.T, pidFile string) {
	t.Helper()
	b, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatalf("the fake never wrote its pid: %v", err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil {
		t.Fatal(err)
	}
	if err := syscall.Kill(pid, 0); err != nil {
		t.Fatalf("process %d is not running: %v", pid, err)
	}
}

// gone fails the test if the process whose pid the fake wrote is still running.
func gone(t *testing.T, pidFile string) {
	t.Helper()
	time.Sleep(150 * time.Millisecond)
	b, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatalf("the fake never wrote its pid: %v", err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil {
		t.Fatal(err)
	}
	if syscall.Kill(pid, 0) == nil {
		t.Fatalf("process %d is still running", pid)
	}
}

func TestFakeUnavailable(t *testing.T) {
	p := filepath.Join(t.TempDir(), "fake-agentio.ts")
	if err := os.WriteFile(p, nil, 0o755); err != nil {
		t.Fatal(err)
	}
	if why := fakeUnavailable("/nonexistent/fake-agentio.ts"); !strings.Contains(why, "missing") {
		t.Fatalf("a missing fake: %q", why)
	}
	t.Setenv("PATH", t.TempDir())
	if why := fakeUnavailable(p); !strings.Contains(why, "bun") {
		t.Fatalf("no bun on PATH: %q", why)
	}
}
