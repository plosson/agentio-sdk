/** How one agentio command is called. The generated code holds one per command. */
export type ParamSpec =
  | { kind: 'argument'; key: string; required: boolean; variadic: boolean }
  | { kind: 'value'; key: string; flag: string; required: boolean; variadic: boolean; optionalValue: boolean }
  | { kind: 'switch'; key: string; on?: string; off?: string };

export interface EventsSpec {
  progress: string[];
  /** Without success events, exiting 0 is the success. */
  success?: string[];
  failure?: string[];
}

export interface CommandSpec {
  path: string[];
  output: 'json' | 'text' | 'events';
  params: ParamSpec[];
  events?: EventsSpec;
}
