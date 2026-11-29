package agentio

import (
	"reflect"
	"strings"
	"testing"
)

var putSpec = &commandSpec{
	Path:   []string{"gdrive", "put"},
	Output: "text",
	Params: []paramSpec{
		{Kind: kindValue, Key: "mode", Flag: "--mode"},
		{Kind: kindValue, Key: "title", Flag: "--title", OptionalValue: true},
		{Kind: kindValue, Key: "tag", Flag: "--tag", Variadic: true},
		{Kind: kindValue, Key: "profile", Flag: "--profile"},
		{Kind: kindSwitch, Key: "readOnly", On: "--read-only", Off: "--no-read-only"},
		{Kind: kindSwitch, Key: "dax", Off: "--no-dax"},
		{Kind: kindSwitch, Key: "fixHairline", On: "--fix-hairline"},
		{Kind: kindArgument, Key: "file", Required: true},
		{Kind: kindArgument, Key: "names", Variadic: true},
	},
}

type putParams struct {
	Mode        string   `agentio:"mode"`
	Title       *string  `agentio:"title"`
	Tag         []string `agentio:"tag"`
	Profile     string   `agentio:"profile"`
	ReadOnly    *bool    `agentio:"readOnly"`
	Dax         *bool    `agentio:"dax"`
	FixHairline *bool    `agentio:"fixHairline"`
	File        string   `agentio:"file"`
	Names       []string `agentio:"names"`
	Ignored     string
}

func argv(t *testing.T, spec *commandSpec, params any, profile string) []string {
	t.Helper()
	values, err := paramValues(params)
	if err != nil {
		t.Fatal(err)
	}
	out, err := buildArgv(spec, values, profile)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func argvErr(t *testing.T, spec *commandSpec, params any, want string) {
	t.Helper()
	values, err := paramValues(params)
	if err == nil {
		_, err = buildArgv(spec, values, "")
	}
	if err == nil {
		t.Fatalf("want an error containing %q", want)
	}
	if codeOf(t, err) != "INVALID_PARAMS" || !strings.Contains(err.Error(), want) {
		t.Fatalf("want INVALID_PARAMS containing %q, got %v", want, err)
	}
}

func TestBuildArgv(t *testing.T) {
	cases := []struct {
		name   string
		params any
		want   []string
	}{
		{"path, options in spec order, then -- and the arguments", putParams{File: "r.pdf", Mode: "move", Names: []string{"a", "b"}}, []string{"gdrive", "put", "--mode", "move", "--", "r.pdf", "a", "b"}},
		{"switches true, false and unset", putParams{File: "x", ReadOnly: Bool(true), Dax: Bool(false), FixHairline: Bool(true)}, []string{"gdrive", "put", "--read-only", "--no-dax", "--fix-hairline", "--", "x"}},
		{"switches with nothing to pass", putParams{File: "x", ReadOnly: Bool(false), Dax: Bool(true), FixHairline: Bool(false)}, []string{"gdrive", "put", "--no-read-only", "--", "x"}},
		{"an optional value alone", putParams{File: "x", Title: String("")}, []string{"gdrive", "put", "--title", "--", "x"}},
		{"an optional value with text", putParams{File: "x", Title: String("Q3")}, []string{"gdrive", "put", "--title", "Q3", "--", "x"}},
		{"a repeated option repeats its flag", putParams{File: "x", Tag: []string{"a", "b"}}, []string{"gdrive", "put", "--tag", "a", "--tag", "b", "--", "x"}},
		{"a value starting with - stays a value", putParams{File: "-draft", Tag: []string{"-x"}}, []string{"gdrive", "put", "--tag=-x", "--", "-draft"}},
		{"shell characters are plain text", putParams{File: "$(rm -rf /); `id` * \"q\""}, []string{"gdrive", "put", "--", "$(rm -rf /); `id` * \"q\""}},
		{"a pointer to the struct works too", &putParams{File: "x"}, []string{"gdrive", "put", "--", "x"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := argv(t, putSpec, c.params, ""); !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}

func TestBuildArgvJSONAndProfile(t *testing.T) {
	swap := &commandSpec{Path: []string{"picsi", "swap"}, Output: "json", Params: []paramSpec{{Kind: kindValue, Key: "output", Flag: "--output", Required: true}}}
	type swapParams struct {
		Output string `agentio:"output"`
	}
	if got := argv(t, swap, swapParams{Output: "--json"}, ""); !reflect.DeepEqual(got, []string{"picsi", "swap", "--output=--json", "--json"}) {
		t.Fatalf("json command: %q", got)
	}
	events := &commandSpec{Path: []string{"login"}, Output: "events"}
	if got := argv(t, events, nil, ""); !reflect.DeepEqual(got, []string{"login", "--json"}) {
		t.Fatalf("event command: %q", got)
	}
	if got := argv(t, putSpec, putParams{File: "x"}, "work"); !reflect.DeepEqual(got, []string{"gdrive", "put", "--profile", "work", "--", "x"}) {
		t.Fatalf("client profile: %q", got)
	}
	if got := argv(t, putSpec, putParams{File: "x", Profile: "home"}, "work"); !reflect.DeepEqual(got, []string{"gdrive", "put", "--profile", "home", "--", "x"}) {
		t.Fatalf("call profile wins: %q", got)
	}
}

func TestBuildArgvRefusals(t *testing.T) {
	argvErr(t, putSpec, putParams{}, "file is required")
	argvErr(t, putSpec, putParams{File: "a\x00b"}, "file must not contain a NUL character")
	argvErr(t, putSpec, putParams{File: "x", Tag: []string{"ok", "b\x00d"}}, "tag must not contain a NUL character")
	argvErr(t, putSpec, 42, "parameters must be a struct")
	argvErr(t, putSpec, "gdrive put x", "parameters must be a struct")
	type wrong struct {
		File int `agentio:"file"`
	}
	argvErr(t, putSpec, wrong{File: 3}, "file must be a string or a list of strings")
	type unknown struct {
		Nope string `agentio:"nope"`
	}
	argvErr(t, putSpec, unknown{Nope: "x"}, `has no parameter "nope"`)
	two := &commandSpec{Path: []string{"x"}, Output: "text", Params: []paramSpec{{Kind: kindArgument, Key: "a"}, {Kind: kindArgument, Key: "b"}}}
	type ab struct {
		A string `agentio:"a"`
		B string `agentio:"b"`
	}
	argvErr(t, two, ab{B: "2"}, "give a before b")
	single := &commandSpec{Path: []string{"x"}, Output: "text", Params: []paramSpec{{Kind: kindValue, Key: "mode", Flag: "--mode"}}}
	type many struct {
		Mode []string `agentio:"mode"`
	}
	argvErr(t, single, many{Mode: []string{"a", "b"}}, "mode takes one value")
}

func TestParamValuesNilAndEmpty(t *testing.T) {
	for _, p := range []any{nil, (*putParams)(nil), struct{}{}} {
		values, err := paramValues(p)
		if err != nil || len(values) != 0 {
			t.Fatalf("%T: want no values, got %v, %v", p, values, err)
		}
	}
}
