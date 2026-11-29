package agentio

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"regexp"
	"strings"
)

// Error is a failed agentio call: agentio's own code (AUTH_FAILED, NOT_FOUND,
// …) or one of the SDK's (INVALID_PARAMS, TIMEOUT, ABORTED, CANCELLED,
// AGENTIO_NOT_FOUND, SPAWN_FAILED, EVENT_NOT_SENT, UNEXPECTED_EXIT,
// CONFIG_ERROR, NO_JSON). ExitCode is -1 when agentio did not exit on its own.
type Error struct {
	Code       string
	Message    string
	Suggestion string
	ExitCode   int
	Stderr     string
}

// Error is "CODE: message", followed by the suggestion in parentheses when there is one.
func (e *Error) Error() string {
	if e.Suggestion != "" {
		return fmt.Sprintf("%s: %s (%s)", e.Code, e.Message, e.Suggestion)
	}
	return e.Code + ": " + e.Message
}

func newError(code, message string) *Error {
	return &Error{Code: code, Message: message, ExitCode: -1}
}

func invalid(format string, a ...any) *Error {
	return newError("INVALID_PARAMS", fmt.Sprintf(format, a...))
}

// parseLine returns one line of agentio's output as a JSON object, or nil.
func parseLine(line string) map[string]any {
	text := strings.TrimSpace(line)
	if !strings.HasPrefix(text, "{") {
		return nil
	}
	var v map[string]any
	if json.Unmarshal([]byte(text), &v) != nil {
		return nil
	}
	return v
}

var (
	errorLine      = regexp.MustCompile(`(?m)^Error \[([A-Z][A-Z0-9_]*)\]: (.+)$`)
	suggestionLine = regexp.MustCompile(`(?m)^Suggestion: (.+)$`)
)

// errorFromOutput is the error agentio reported: its JSON error event on
// stdout, else the last `Error [CODE]: …` line on stderr.
func errorFromOutput(stdout, stderr string, exitCode int) *Error {
	lines := strings.Split(stdout, "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		ev := parseLine(lines[i])
		if ev == nil || ev["event"] != "error" {
			continue
		}
		message, ok := ev["message"].(string)
		if !ok {
			continue
		}
		code, _ := ev["code"].(string)
		if code == "" {
			code = "UNKNOWN_ERROR"
		}
		suggestion, _ := ev["suggestion"].(string)
		return &Error{Code: code, Message: message, Suggestion: suggestion, ExitCode: exitCode, Stderr: stderr}
	}
	if m := errorLine.FindAllStringSubmatch(stderr, -1); len(m) > 0 {
		last := m[len(m)-1]
		e := &Error{Code: last[1], Message: strings.TrimSpace(last[2]), ExitCode: exitCode, Stderr: stderr}
		if s := suggestionLine.FindAllStringSubmatch(stderr, -1); len(s) > 0 {
			e.Suggestion = strings.TrimSpace(s[len(s)-1][1])
		}
		return e
	}
	message := fmt.Sprintf("agentio exited with code %d", exitCode)
	if trimmed := strings.TrimSpace(stderr); trimmed != "" {
		parts := strings.Split(trimmed, "\n")
		message = strings.TrimSpace(strings.TrimPrefix(parts[len(parts)-1], "Error: "))
	}
	return &Error{Code: "UNKNOWN_ERROR", Message: message, ExitCode: exitCode, Stderr: stderr}
}

// startFailure explains why agentio could not start: a missing working
// directory, a missing agentio, or anything else.
func startFailure(err error, bin, name, dir string) *Error {
	var pathErr *fs.PathError
	if errors.As(err, &pathErr) && pathErr.Op == "chdir" {
		return newError("SPAWN_FAILED", fmt.Sprintf("%s could not start in %s: %v", name, dir, pathErr.Err))
	}
	if dir != "" {
		if _, statErr := os.Stat(dir); statErr != nil {
			return newError("SPAWN_FAILED", fmt.Sprintf("%s could not start in %s: %v", name, dir, statErr))
		}
	}
	if errors.Is(err, exec.ErrNotFound) || errors.Is(err, fs.ErrNotExist) {
		return newError("AGENTIO_NOT_FOUND", fmt.Sprintf("%s was not found: install agentio, or give its path with WithBin", bin))
	}
	return newError("SPAWN_FAILED", fmt.Sprintf("%s could not start: %v", name, err))
}
