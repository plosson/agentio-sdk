package agentio

import (
	"errors"
	"os/exec"
	"strings"
	"testing"
)

func TestErrorFromOutput(t *testing.T) {
	e := errorFromOutput(`{"v":1,"event":"error","code":"VAULT_NOT_CONFIGURED","message":"No vault configured","suggestion":"Run: agentio vault init"}`+"\n", "", 2)
	if e.Code != "VAULT_NOT_CONFIGURED" || e.Message != "No vault configured" || e.Suggestion != "Run: agentio vault init" || e.ExitCode != 2 {
		t.Fatalf("json error event: %+v", e)
	}
	e = errorFromOutput("", "note\nError [NOT_FOUND]: No such message\nSuggestion: Check the id\n", 5)
	if e.Code != "NOT_FOUND" || e.Message != "No such message" || e.Suggestion != "Check the id" {
		t.Fatalf("stderr error: %+v", e)
	}
	if e := errorFromOutput("", "Error [BRAND_NEW]: Something new\n", 1); e.Code != "BRAND_NEW" {
		t.Fatalf("unknown code kept: %+v", e)
	}
	if e := errorFromOutput("", "progress\nError: boom\n", 3); e.Code != "UNKNOWN_ERROR" || e.Message != "boom" {
		t.Fatalf("plain stderr: %+v", e)
	}
	if e := errorFromOutput("not json", "", 7); e.Message != "agentio exited with code 7" {
		t.Fatalf("nothing at all: %+v", e)
	}
	// A line that merely mentions an error code is not one.
	if e := errorFromOutput("", "see the doc for Error [X]: y in the middle of text Error [REAL]: real one\n", 1); e.Code != "UNKNOWN_ERROR" {
		t.Fatalf("unanchored match: %+v", e)
	}
}

func TestErrorString(t *testing.T) {
	e := &Error{Code: "AUTH_FAILED", Message: "Token rejected", Suggestion: "Log in again"}
	if e.Error() != "AUTH_FAILED: Token rejected (Log in again)" {
		t.Fatal(e.Error())
	}
	var target *Error
	if !errors.As(error(e), &target) {
		t.Fatal("errors.As must find *Error")
	}
}

func TestStartFailure(t *testing.T) {
	if e := startFailure(exec.ErrNotFound, "agentio", "agentio gmail", ""); e.Code != "AGENTIO_NOT_FOUND" {
		t.Fatalf("missing binary: %+v", e)
	}
	_, err := exec.Command("/nonexistent/agentio").Output()
	if e := startFailure(err, "/nonexistent/agentio", "agentio gmail", ""); e.Code != "AGENTIO_NOT_FOUND" {
		t.Fatalf("missing absolute binary: %+v", e)
	}
	cmd := exec.Command("/bin/echo")
	cmd.Dir = "/nonexistent-dir-xyz"
	err = cmd.Run()
	if e := startFailure(err, "/bin/echo", "agentio gmail", "/nonexistent-dir-xyz"); e.Code != "SPAWN_FAILED" || !strings.Contains(e.Message, "/nonexistent-dir-xyz") {
		t.Fatalf("missing working directory: %+v", e)
	}
}
