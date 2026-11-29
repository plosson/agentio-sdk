/** The shape of `agentio docs --format json` (formatVersion 1). */

export interface DocsOption {
  flags: string;
  description?: string;
  defaultValue?: string;
  long?: string;
  short?: string;
  /** Absent for a switch. */
  takesValue?: 'required' | 'optional';
  valueName?: string;
  required?: boolean;
  variadic?: boolean;
  /** An option given several times, each value collected. */
  repeatable?: boolean;
  negates?: boolean;
  choices?: string[];
}

export interface DocsArgument {
  name: string;
  description?: string;
  required: boolean;
  variadic?: boolean;
  choices?: string[];
}

export interface DocsEvents {
  progress: string[];
  success?: string[];
  failure?: string[];
}

export interface DocsCommand {
  command: string;
  description?: string;
  group: 'service' | 'profile' | 'meta';
  output: 'json' | 'text' | 'events';
  events?: DocsEvents;
  arguments: string[];
  argumentDetails: DocsArgument[];
  options: DocsOption[];
}

export interface Definition {
  formatVersion: number;
  version: string;
  errors: Record<string, number>;
  commands: DocsCommand[];
}
