import type { Definition, DocsCommand, DocsEvents, DocsOption } from './definition';
import { camel, pascal } from './names';

/** Meta commands the SDK offers; every other meta command is agentio administering itself. */
export const META_INCLUDED: ReadonlySet<string> = new Set(['login', 'logout', 'status', 'vault status']);

export interface ArgumentParam { kind: 'argument'; key: string; name: string; description: string; required: boolean; variadic: boolean; choices?: string[] }
export interface ValueParam { kind: 'value'; key: string; flag: string; description: string; required: boolean; variadic: boolean; optionalValue: boolean; choices?: string[]; defaultValue?: string }
export interface SwitchParam { kind: 'switch'; key: string; on?: string; off?: string; description: string }
export type ParamModel = ArgumentParam | ValueParam | SwitchParam;

export interface CommandModel {
  path: string[];
  typeName: string;
  description: string;
  output: 'json' | 'text' | 'events';
  events?: DocsEvents;
  params: ParamModel[];
}

export interface Model {
  version: string;
  errors: Record<string, number>;
  commands: CommandModel[];
}

export class ModelError extends Error {}

function commandPath(command: string): string[] {
  return command.split(/\s+/).slice(1).filter((w) => w !== '' && !/^[<[]/.test(w));
}

function flagOf(opt: DocsOption): string {
  return opt.long ?? opt.short ?? opt.flags.split(/[ ,]/)[0]!;
}

function paramsOf(cmd: DocsCommand, path: string[]): ParamModel[] {
  const params: ParamModel[] = [];
  const switches = new Map<string, SwitchParam>();
  for (const opt of cmd.options) {
    const flag = flagOf(opt);
    if (opt.takesValue === undefined) {
      // The output --json switch is the runtime's to add.
      if (flag === '--json' && cmd.output !== 'text') continue;
      const base = opt.negates ? flag.replace(/^--no-/, '') : flag.replace(/^-+/, '');
      const entry = switches.get(base) ?? { kind: 'switch', key: camel(base), description: '' };
      if (opt.negates) entry.off = flag;
      else entry.on = flag;
      entry.description = [entry.description, opt.description ?? ''].filter((d) => d !== '').join(' / ');
      switches.set(base, entry);
      continue;
    }
    params.push({
      kind: 'value',
      key: camel(flag.replace(/^-+/, '')),
      flag,
      description: opt.description ?? '',
      required: opt.required === true,
      variadic: opt.variadic === true || opt.repeatable === true,
      optionalValue: opt.takesValue === 'optional',
      ...(opt.choices ? { choices: [...opt.choices] } : {}),
      ...(opt.defaultValue !== undefined ? { defaultValue: opt.defaultValue } : {}),
    });
  }
  for (const entry of switches.values()) {
    params.push({ kind: 'switch', key: entry.key, ...(entry.on ? { on: entry.on } : {}), ...(entry.off ? { off: entry.off } : {}), description: entry.description });
  }
  for (const arg of cmd.argumentDetails) {
    params.push({
      kind: 'argument',
      key: camel(arg.name),
      name: arg.name,
      description: arg.description ?? '',
      required: arg.required,
      variadic: arg.variadic === true,
      ...(arg.choices ? { choices: [...arg.choices] } : {}),
    });
  }
  const seen = new Set<string>();
  for (const p of params) {
    if (seen.has(p.key)) throw new ModelError(`${['agentio', ...path].join(' ')}: two parameters map to "${p.key}"`);
    seen.add(p.key);
  }
  return params;
}

/** The commands the SDK offers, with their parameters in identifier form. */
export function buildModel(def: Definition): Model {
  const commands: CommandModel[] = [];
  const typeNames = new Map<string, string>();
  for (const cmd of def.commands) {
    const path = commandPath(cmd.command);
    if (path.length === 0) continue;
    if (cmd.group === 'meta' && !META_INCLUDED.has(path.join(' '))) continue;
    const typeName = pascal(path.join('-'));
    const taken = typeNames.get(typeName);
    if (taken) throw new ModelError(`"${taken}" and "${path.join(' ')}" both become ${typeName}`);
    typeNames.set(typeName, path.join(' '));
    commands.push({
      path,
      typeName,
      description: cmd.description ?? '',
      output: cmd.output,
      ...(cmd.events ? { events: cmd.events } : {}),
      params: paramsOf(cmd, path),
    });
  }
  return { version: def.version, errors: def.errors, commands };
}
