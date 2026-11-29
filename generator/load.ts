import type { Definition } from './definition';

export const SUPPORTED_FORMAT_VERSION = 1;

export class DefinitionError extends Error {}

const OUTPUTS = new Set(['json', 'text', 'events']);
const GROUPS = new Set(['service', 'profile', 'meta']);

/** Check that `value` is a definition this generator can read; return it typed. */
export function parseDefinition(value: unknown): Definition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new DefinitionError('The definition is not a JSON object');
  const d = value as Partial<Definition>;
  if (d.formatVersion !== SUPPORTED_FORMAT_VERSION) {
    throw new DefinitionError(`Unsupported formatVersion ${JSON.stringify(d.formatVersion)}: this generator reads ${SUPPORTED_FORMAT_VERSION}`);
  }
  if (typeof d.version !== 'string' || !/^\d+\.\d+\.\d+/.test(d.version)) throw new DefinitionError('The definition has no agentio version');
  if (typeof d.errors !== 'object' || d.errors === null) throw new DefinitionError('The definition has no error codes');
  if (!Array.isArray(d.commands) || d.commands.length === 0) throw new DefinitionError('The definition lists no commands');
  for (const [i, c] of d.commands.entries()) {
    if (typeof c?.command !== 'string' || !c.command.startsWith('agentio ')) throw new DefinitionError(`Command ${i} has no "agentio …" name`);
    if (!OUTPUTS.has(c.output)) throw new DefinitionError(`${c.command}: unknown output ${JSON.stringify(c.output)}`);
    if (!GROUPS.has(c.group)) throw new DefinitionError(`${c.command}: unknown group ${JSON.stringify(c.group)}`);
    if (c.output === 'events' && !(c.events && Array.isArray(c.events.progress) && c.events.progress.length > 0)) {
      throw new DefinitionError(`${c.command}: an event command needs progress events`);
    }
    if (!Array.isArray(c.options) || !Array.isArray(c.argumentDetails)) throw new DefinitionError(`${c.command}: options and argumentDetails must be lists`);
  }
  return d as Definition;
}

export async function loadDefinition(path: string): Promise<Definition> {
  let json: unknown;
  try {
    json = JSON.parse(await Bun.file(path).text());
  } catch (err) {
    throw new DefinitionError(`Cannot read ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return parseDefinition(json);
}
