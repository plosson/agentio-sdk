package agentio

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// fakeBin is the fake agentio the tests run (tests/fixtures/fake-agentio.ts, a bun script).
func fakeBin(t *testing.T) string {
	t.Helper()
	p, err := filepath.Abs("../tests/fixtures/fake-agentio.ts")
	if err != nil {
		t.Fatal(err)
	}
	return p
}

// testSpec is a command whose first word picks the fake's behaviour.
func testSpec(mode, output string, params ...ParamSpec) *CommandSpec {
	return &CommandSpec{Path: []string{mode}, Output: output, Params: params}
}

func codeOf(t *testing.T, err error) string {
	t.Helper()
	var e *Error
	if !errors.As(err, &e) {
		t.Fatalf("want *agentio.Error, got %T: %v", err, err)
	}
	return e.Code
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
