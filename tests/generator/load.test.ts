import { describe, expect, test } from 'bun:test';
import { DefinitionError, loadDefinition, parseDefinition } from '../../generator/load';

const valid = () => JSON.parse(JSON.stringify(require('../fixtures/definition.json')));

describe('parseDefinition', () => {
  test('accepts the fixture and keeps it as is', () => {
    const def = parseDefinition(valid());
    expect(def.version).toBe('9.9.9');
    expect(def.commands.length).toBe(14);
  });

  test('refuses another formatVersion, naming both', () => {
    for (const formatVersion of [0, 2, '1', undefined]) {
      expect(() => parseDefinition({ ...valid(), formatVersion })).toThrow('this generator reads 1');
    }
  });

  test('refuses what is not a definition', () => {
    for (const bad of [null, 42, 'x', [], {}]) expect(() => parseDefinition(bad)).toThrow(DefinitionError);
    expect(() => parseDefinition({ ...valid(), version: 'latest' })).toThrow('no agentio version');
    expect(() => parseDefinition({ ...valid(), errors: null })).toThrow('no error codes');
    expect(() => parseDefinition({ ...valid(), commands: [] })).toThrow('lists no commands');
  });

  test('refuses a command it could not generate correctly', () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ command: 'gmail list' }, 'has no "agentio …" name'],
      [{ output: 'yaml' }, 'unknown output'],
      [{ group: 'other' }, 'unknown group'],
      [{ output: 'events', events: { progress: [] } }, 'needs progress events'],
      [{ output: 'events', events: undefined }, 'needs progress events'],
      [{ options: undefined }, 'must be lists'],
    ];
    for (const [patch, message] of cases) {
      const def = valid();
      def.commands[0] = { ...def.commands[0], ...patch };
      expect(() => parseDefinition(def)).toThrow(message);
    }
  });
});

describe('loadDefinition', () => {
  test('a missing or broken file is a DefinitionError naming the path', async () => {
    await expect(loadDefinition('/nonexistent/agentio.json')).rejects.toThrow('/nonexistent/agentio.json');
    const path = `${import.meta.dir}/../.tmp-broken.json`;
    await Bun.write(path, '{ not json');
    try {
      await expect(loadDefinition(path)).rejects.toBeInstanceOf(DefinitionError);
    } finally {
      await Bun.file(path).delete();
    }
  });

  test('reads the committed definition', async () => {
    const def = await loadDefinition(`${import.meta.dir}/../../definition/agentio.json`);
    expect(def.formatVersion).toBe(1);
    const pkg = await Bun.file(`${import.meta.dir}/../../typescript/package.json`).json();
    expect(def.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(def.version).toBe(pkg.version);
  });
});
