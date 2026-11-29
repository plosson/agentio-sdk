package agentio

import (
	"reflect"
	"strings"
)

// Bool returns a pointer to b, for switch parameters: FixHairline: agentio.Bool(true).
func Bool(b bool) *bool { return &b }

// String returns a pointer to s, for options whose value may be left out:
// agentio.String("") passes the flag alone.
func String(s string) *string { return &s }

// paramValues reads the `agentio:"key"` fields of a parameters struct (or a
// pointer to one). Empty strings, empty lists and nil pointers are not given.
func paramValues(params any) (map[string]any, error) {
	values := map[string]any{}
	if params == nil {
		return values, nil
	}
	v := reflect.ValueOf(params)
	if v.Kind() == reflect.Pointer {
		if v.IsNil() {
			return values, nil
		}
		v = v.Elem()
	}
	if v.Kind() != reflect.Struct {
		return nil, invalid("parameters must be a struct, not %s", v.Kind())
	}
	t := v.Type()
	for i := 0; i < t.NumField(); i++ {
		key := t.Field(i).Tag.Get("agentio")
		if key == "" {
			continue
		}
		f := v.Field(i)
		switch {
		case f.Kind() == reflect.String:
			if s := f.String(); s != "" {
				values[key] = s
			}
		case f.Kind() == reflect.Slice && f.Type().Elem().Kind() == reflect.String:
			if f.Len() > 0 {
				values[key] = f.Interface()
			}
		case f.Kind() == reflect.Pointer:
			if !f.IsNil() {
				values[key] = f.Elem().Interface()
			}
		default:
			values[key] = f.Interface()
		}
	}
	return values, nil
}

// withValue is --flag value, or --flag=value when the value could pass for an option.
func withValue(flag, value string) []string {
	if strings.HasPrefix(value, "-") && strings.HasPrefix(flag, "--") {
		return []string{flag + "=" + value}
	}
	return []string{flag, value}
}

func asList(key string, v any) ([]string, error) {
	switch t := v.(type) {
	case string:
		return []string{t}, nil
	case []string:
		return t, nil
	default:
		return nil, invalid("%s must be a string or a list of strings", key)
	}
}

// buildArgv is the command line for spec called with values: the path, the
// options in spec order, --json when the command prints JSON or events, then
// -- and the arguments. agentio is never run through a shell.
func buildArgv(spec *commandSpec, values map[string]any, defaultProfile string) ([]string, error) {
	known := map[string]bool{}
	for _, p := range spec.Params {
		known[p.Key] = true
	}
	for key := range values {
		if !known[key] {
			return nil, invalid("agentio %s has no parameter %q", strings.Join(spec.Path, " "), key)
		}
	}
	var options, positional []string
	skipped := ""
	for _, p := range spec.Params {
		v, given := values[p.Key]
		if !given && p.Kind == kindValue && p.Key == "profile" && defaultProfile != "" {
			v, given = defaultProfile, true
		}
		if p.Kind == kindSwitch {
			if !given {
				continue
			}
			b, ok := v.(bool)
			if !ok {
				return nil, invalid("%s must be true or false", p.Key)
			}
			if b && p.On != "" {
				options = append(options, p.On)
			}
			if !b && p.Off != "" {
				options = append(options, p.Off)
			}
			continue
		}
		var list []string
		if given {
			var err error
			if list, err = asList(p.Key, v); err != nil {
				return nil, err
			}
		}
		if len(list) == 0 {
			if p.Required {
				return nil, invalid("%s is required", p.Key)
			}
			if p.Kind == kindArgument && skipped == "" {
				skipped = p.Key
			}
			continue
		}
		if len(list) > 1 && !p.Variadic {
			return nil, invalid("%s takes one value", p.Key)
		}
		for _, s := range list {
			if strings.ContainsRune(s, 0) {
				return nil, invalid("%s must not contain a NUL character", p.Key)
			}
		}
		if p.Kind == kindValue {
			if p.OptionalValue && len(list) == 1 && list[0] == "" {
				options = append(options, p.Flag)
				continue
			}
			for _, s := range list {
				options = append(options, withValue(p.Flag, s)...)
			}
			continue
		}
		if skipped != "" {
			return nil, invalid("give %s before %s: arguments are taken in order", skipped, p.Key)
		}
		positional = append(positional, list...)
	}
	argv := append(append([]string{}, spec.Path...), options...)
	if spec.Output != "text" {
		argv = append(argv, "--json")
	}
	if len(positional) > 0 {
		argv = append(append(argv, "--"), positional...)
	}
	return argv, nil
}
