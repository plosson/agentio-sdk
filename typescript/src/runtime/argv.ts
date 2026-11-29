import { AgentioError } from './errors.js';
import type { CommandSpec } from './spec.js';

export type ParamValue = string | number | boolean | Array<string | number> | null | undefined;

const invalid = (message: string) => new AgentioError('INVALID_PARAMS', message);

function text(key: string, value: unknown): string {
  if (typeof value === 'string') {
    if (value.includes('\0')) throw invalid(`${key} must not contain a NUL character`);
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  throw invalid(`${key} must be a string or a number`);
}

/** --flag value, or --flag=value when the value could pass for an option. */
function withValue(flag: string, value: string): string[] {
  return value.startsWith('-') && flag.startsWith('--') ? [`${flag}=${value}`] : [flag, value];
}

/**
 * The command line for `spec` called with `params`: the path, the options in
 * spec order, --json when the command prints JSON or events, then -- and the
 * arguments. Never run through a shell, so no value needs quoting.
 */
export function buildArgv(spec: CommandSpec, params: Readonly<Record<string, ParamValue>>, defaults: { profile?: string } = {}): string[] {
  const known = new Set(spec.params.map((p) => p.key));
  for (const key of Object.keys(params)) {
    if (!known.has(key)) throw invalid(`agentio ${spec.path.join(' ')} has no parameter "${key}"`);
  }
  const options: string[] = [];
  const positional: string[] = [];
  let skipped: string | undefined;
  for (const p of spec.params) {
    let value = params[p.key];
    if (value === undefined && p.kind === 'value' && p.key === 'profile' && defaults.profile !== undefined) value = defaults.profile;
    if (p.kind === 'switch') {
      if (value === undefined || value === null) continue;
      if (typeof value !== 'boolean') throw invalid(`${p.key} must be true or false`);
      const flag = value ? p.on : p.off;
      if (flag) options.push(flag);
      continue;
    }
    if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
      if (p.required) throw invalid(`${p.key} is required`);
      if (p.kind === 'argument') skipped ??= p.key;
      continue;
    }
    if (p.kind === 'value' && p.optionalValue && typeof value === 'boolean') {
      if (value) options.push(p.flag);
      continue;
    }
    const values = Array.isArray(value) ? value : [value];
    if (values.length > 1 && !p.variadic) throw invalid(`${p.key} takes one value`);
    if (p.kind === 'value') {
      for (const v of values) options.push(...withValue(p.flag, text(p.key, v)));
      continue;
    }
    if (skipped) throw invalid(`give ${skipped} before ${p.key}: arguments are taken in order`);
    positional.push(...values.map((v) => text(p.key, v)));
  }
  const json = spec.output === 'text' ? [] : ['--json'];
  return [...spec.path, ...options, ...json, ...(positional.length > 0 ? ['--', ...positional] : [])];
}
