package agentio

import (
	"fmt"
	"io"
	"os"
	"time"
)

type settings struct {
	bin, home, token, profile, dir string
	timeout                        time.Duration
	env                            []string
	versionCheck                   bool
	warn                           func(string)
}

// Option configures a Client.
type Option func(*settings)

// WithBin is the agentio executable (default: agentio on PATH).
func WithBin(path string) Option { return func(s *settings) { s.bin = path } }

// WithHome is AGENTIO_HOME for every call: its own configuration and hub login.
func WithHome(dir string) Option { return func(s *settings) { s.home = dir } }

// WithToken is AGENTIO_TOKEN for every call: use a hub without logging in.
func WithToken(token string) Option { return func(s *settings) { s.token = token } }

// WithProfile is --profile for commands that take one, unless the call gives it.
func WithProfile(name string) Option { return func(s *settings) { s.profile = name } }

// WithDir is the working folder: files a command writes by relative path land there.
func WithDir(dir string) Option { return func(s *settings) { s.dir = dir } }

// WithTimeout stops every call after d. It applies to event commands too,
// including a login waiting for someone to approve it.
func WithTimeout(d time.Duration) Option { return func(s *settings) { s.timeout = d } }

// WithEnv is the environment agentio inherits (default: os.Environ()).
func WithEnv(env []string) Option { return func(s *settings) { s.env = env } }

// WithVersionCheck turns the one-time warning about a different installed agentio on or off (default: on).
func WithVersionCheck(on bool) Option { return func(s *settings) { s.versionCheck = on } }

// WithWarn receives warnings (default, and when warn is nil: printed to stderr).
func WithWarn(warn func(string)) Option {
	return func(s *settings) {
		s.warn = warn
		if warn == nil {
			s.warn = printWarning
		}
	}
}

// printWarning is the default warning printer.
func printWarning(m string) { fmt.Fprintln(os.Stderr, m) }

func defaultSettings() settings {
	return settings{bin: "agentio", versionCheck: true, warn: printWarning}
}

type callSettings struct {
	stdin io.Reader
	dir   string
}

// CallOption configures one call.
type CallOption func(*callSettings)

// WithStdin is what agentio reads on its standard input (default: nothing).
// A reader that never returns may keep one goroutine alive after the call ends.
func WithStdin(r io.Reader) CallOption { return func(c *callSettings) { c.stdin = r } }

// WithCallDir is the working folder for this call.
func WithCallDir(dir string) CallOption { return func(c *callSettings) { c.dir = dir } }

func callOptions(opts []CallOption) callSettings {
	var c callSettings
	for _, o := range opts {
		o(&c)
	}
	return c
}
