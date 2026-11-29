import { describe, expect, test } from 'bun:test';
import { parseDefinition } from '../../generator/load';
import { buildModel, ModelError } from '../../generator/model';

const fixture = () => parseDefinition(JSON.parse(JSON.stringify(require('../fixtures/definition.json'))));
const model = () => buildModel(fixture());
const command = (path: string) => model().commands.find((c) => c.path.join(' ') === path)!;

describe('which commands', () => {
  test('services and profiles, plus login, logout, status and vault status; no other meta command', () => {
    const paths = model().commands.map((c) => c.path.join(' '));
    expect(paths).toContain('gmail profile update');
    expect(paths).toContain('login');
    expect(paths).toContain('logout');
    expect(paths).toContain('vault status');
    expect(paths).not.toContain('vault init');
    expect(paths).not.toContain('docs');
    expect(paths).not.toContain('daemon start');
  });

  test('placeholders are not part of the path; the type name is the PascalCase path', () => {
    expect(command('gmail draft delete').typeName).toBe('GmailDraftDelete');
    expect(command('gdrive put').path).toEqual(['gdrive', 'put']);
  });
});

describe('parameters', () => {
  test('a repeatable option is variadic', () => {
    expect(command('gmail draft').params.find((p) => p.key === 'cc')).toMatchObject({ kind: 'value', variadic: true });
    expect(command('gmail draft').params.find((p) => p.key === 'to')).toMatchObject({ variadic: false });
  });

  test('the output --json switch is left out; an input --json [file] stays', () => {
    expect(command('picsi swap').params.map((p) => p.key)).not.toContain('json');
    expect(command('slack send').params.find((p) => p.key === 'json')).toMatchObject({ kind: 'value', flag: '--json', optionalValue: true });
  });

  test('switches: --x is x, --no-x alone is x (false passes it), a pair is one boolean', () => {
    const swap = command('picsi swap').params;
    expect(swap.find((p) => p.key === 'dax')).toEqual({ kind: 'switch', key: 'dax', off: '--no-dax', description: 'Turn off Dax' });
    expect(swap.find((p) => p.key === 'fixHairline')).toEqual({ kind: 'switch', key: 'fixHairline', on: '--fix-hairline', description: 'Fix the hairline' });
    expect(command('gmail profile update').params).toEqual([
      { kind: 'switch', key: 'readOnly', on: '--read-only', off: '--no-read-only', description: 'Make it read-only / Allow writes' },
    ]);
  });

  test('values keep their flag, required, choices, default, repeat and optional value', () => {
    const put = command('gdrive put').params;
    expect(put.find((p) => p.key === 'mode')).toEqual({ kind: 'value', key: 'mode', flag: '--mode', description: 'How', required: false, variadic: false, optionalValue: false, choices: ['copy', 'move'], defaultValue: 'copy' });
    expect(put.find((p) => p.key === 'title')).toMatchObject({ optionalValue: true });
    expect(put.find((p) => p.key === 'tag')).toMatchObject({ variadic: true, flag: '--tag' });
    expect(command('picsi swap').params.find((p) => p.key === 'output')).toMatchObject({ flag: '--output', required: true });
  });

  test('arguments come last, in order, with their kebab name kept', () => {
    const put = command('gdrive put').params.filter((p) => p.kind === 'argument');
    expect(put).toEqual([
      { kind: 'argument', key: 'file', name: 'file', description: 'File to upload', required: true, variadic: false },
      { kind: 'argument', key: 'names', name: 'names', description: 'Other names', required: false, variadic: true },
    ]);
    expect(command('login').params.at(-1)).toMatchObject({ kind: 'argument', key: 'hubUrl', name: 'hub-url' });
  });

  test('event commands carry their events', () => {
    expect(command('login')).toMatchObject({ output: 'events', events: { progress: ['code'], success: ['approved'], failure: ['denied', 'expired', 'error'] } });
  });
});

describe('clashes stop the generator', () => {
  test('two parameters with one name', () => {
    const def = fixture();
    def.commands[0]!.options.push({ flags: '--Limit <n>', long: '--Limit', takesValue: 'required', valueName: 'n' });
    expect(() => buildModel(def)).toThrow(new ModelError('agentio gmail list: two parameters map to "limit"'));
  });

  test('an argument and an option with one name', () => {
    const def = fixture();
    def.commands[2]!.options.push({ flags: '--draft-id <id>', long: '--draft-id', takesValue: 'required', valueName: 'id' });
    expect(() => buildModel(def)).toThrow('two parameters map to "draftId"');
  });

  test('two commands with one type name', () => {
    const def = fixture();
    def.commands.push({ ...def.commands[0]!, command: 'agentio gmail-list' });
    expect(() => buildModel(def)).toThrow('both become GmailList');
  });
});
