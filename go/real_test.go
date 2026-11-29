package agentio

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"
)

// Against the installed agentio, in an empty temporary home; skipped when agentio is not installed,
// unless AGENTIO_SDK_REQUIRE_REAL=1 (the release workflow sets it), which makes that a failure.
func TestRealAgentio(t *testing.T) {
	if _, err := exec.LookPath("agentio"); err != nil {
		if os.Getenv("AGENTIO_SDK_REQUIRE_REAL") == "1" {
			t.Fatal("agentio is not on PATH, and AGENTIO_SDK_REQUIRE_REAL=1 requires it")
		}
		t.Skip("agentio is not installed")
	}
	var env []string
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, "AGENTIO_TOKEN=") && !strings.HasPrefix(kv, "AGENTIO_HOME=") {
			env = append(env, kv)
		}
	}
	c := New(WithHome(t.TempDir()), WithVersionCheck(false), WithEnv(env))
	ctx := context.Background()

	if _, err := c.Status(ctx, StatusParams{}); codeOf(t, err) != "VAULT_NOT_CONFIGURED" {
		t.Fatalf("status: %v", err)
	}
	if _, err := c.Gmail.List(ctx, GmailListParams{Limit: "1"}); codeOf(t, err) != "VAULT_NOT_CONFIGURED" {
		t.Fatalf("gmail list: %v", err)
	}
	h, err := c.Login(ctx, LoginParams{HubURL: "http://127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := h.Done(ctx); codeOf(t, err) != "NETWORK_ERROR" {
		t.Fatalf("login done: %v", err)
	}
	if _, err := h.Code(ctx); codeOf(t, err) != "EVENT_NOT_SENT" {
		t.Fatalf("login code: %v", err)
	}
}
