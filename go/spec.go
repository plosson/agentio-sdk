package agentio

// paramKind says how a parameter reaches the command line.
type paramKind int

const (
	// kindArgument is positional; arguments follow -- on the command line.
	kindArgument paramKind = iota
	// kindValue is an option with a value: --flag value.
	kindValue
	// kindSwitch is an option without a value: On for true, Off for false.
	kindSwitch
)

// paramSpec describes one parameter of an agentio command; Key matches the
// `agentio:"key"` tag of the command's parameters struct.
type paramSpec struct {
	Kind          paramKind
	Key           string
	Flag          string
	Required      bool
	Variadic      bool
	OptionalValue bool
	On, Off       string
}

// eventsSpec names the events an event command prints, one JSON object per line.
// Without Success events, exiting 0 is the success.
type eventsSpec struct {
	Progress, Success, Failure []string
}

// commandSpec describes how one agentio command is called. The generated
// code holds one per command.
type commandSpec struct {
	Path   []string
	Output string // "json", "text" or "events"
	Params []paramSpec
	Events *eventsSpec
}
