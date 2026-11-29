package agentio

// ParamKind says how a parameter reaches the command line.
type ParamKind int

const (
	// Argument is positional; arguments follow -- on the command line.
	Argument ParamKind = iota
	// Value is an option with a value: --flag value.
	Value
	// Switch is an option without a value: On for true, Off for false.
	Switch
)

// ParamSpec describes one parameter of an agentio command; Key matches the
// `agentio:"key"` tag of the command's parameters struct.
type ParamSpec struct {
	Kind          ParamKind
	Key           string
	Flag          string
	Required      bool
	Variadic      bool
	OptionalValue bool
	On, Off       string
}

// EventsSpec names the events an event command prints, one JSON object per line.
// Without Success events, exiting 0 is the success.
type EventsSpec struct {
	Progress, Success, Failure []string
}

// CommandSpec describes how one agentio command is called. The generated
// code holds one per command.
type CommandSpec struct {
	Path   []string
	Output string // "json", "text" or "events"
	Params []ParamSpec
	Events *EventsSpec
}
