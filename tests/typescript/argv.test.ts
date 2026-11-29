import { describe, expect, test } from 'bun:test';
import { buildArgv } from '../../typescript/src/runtime/argv';
import { AgentioError } from '../../typescript/src/runtime/errors';
import type { CommandSpec } from '../../typescript/src/runtime/spec';

const put: CommandSpec = {
  path: ['gdrive', 'put'],
  output: 'text',
  params: [
    { kind: 'value', key: 'mode', flag: '--mode', required: false, variadic: false, optionalValue: false },
    { kind: 'value', key: 'title', flag: '--title', required: false, variadic: false, optionalValue: true },
    { kind: 'value', key: 'tag', flag: '--tag', required: false, variadic: true, optionalValue: false },
    { kind: 'value', key: 'profile', flag: '--profile', required: false, variadic: false, optionalValue: false },
    { kind: 'switch', key: 'readOnly', on: '--read-only', off: '--no-read-only' },
    { kind: 'switch', key: 'dax', off: '--no-dax' },
    { kind: 'switch', key: 'fixHairline', on: '--fix-hairline' },
    { kind: 'argument', key: 'file', required: true, variadic: false },
    { kind: 'argument', key: 'names', required: false, variadic: true },
  ],
};
const swap: CommandSpec = {
  path: ['picsi', 'swap'],
  output: 'json',
  params: [{ kind: 'value', key: 'output', flag: '--output', required: true, variadic: false, optionalValue: false }],
};
const fails = (fn: () => unknown, message: string) => {
  let thrown: unknown;
  try { fn(); } catch (err) { thrown = err; }
  expect(thrown).toBeInstanceOf(AgentioError);
  expect(thrown).toMatchObject({ code: 'INVALID_PARAMS' });
  expect((thrown as Error).message).toContain(message);
};

describe('buildArgv', () => {
  test('path, then options in spec order, then -- and the arguments', () => {
    expect(buildArgv(put, { file: 'r.pdf', mode: 'move', names: ['a', 'b'] })).toEqual(['gdrive', 'put', '--mode', 'move', '--', 'r.pdf', 'a', 'b']);
  });

  test('an events command gets --json', () => {
    expect(buildArgv({ path: ['login'], output: 'events', params: [] }, {})).toEqual(['login', '--json']);
  });

  test('a NUL character is refused', () => {
    fails(() => buildArgv(swap, { output: 'a\0b' }), 'output must not contain a NUL character');
    fails(() => buildArgv(put, { file: 'x\0' }), 'file must not contain a NUL character');
  });

  test('a JSON command gets --json, a text command never does', () => {
    expect(buildArgv(swap, { output: 'o.png' })).toEqual(['picsi', 'swap', '--output', 'o.png', '--json']);
    expect(buildArgv(put, { file: 'x' })).not.toContain('--json');
  });

  test('switches: true passes on, false passes off, a missing flag passes nothing', () => {
    expect(buildArgv(put, { file: 'x', readOnly: true, dax: false, fixHairline: true })).toEqual(['gdrive', 'put', '--read-only', '--no-dax', '--fix-hairline', '--', 'x']);
    expect(buildArgv(put, { file: 'x', readOnly: false, dax: true, fixHairline: false })).toEqual(['gdrive', 'put', '--no-read-only', '--', 'x']);
  });

  test('an optional value: true is the flag alone, false nothing, text the flag and value', () => {
    expect(buildArgv(put, { file: 'x', title: true })).toEqual(['gdrive', 'put', '--title', '--', 'x']);
    expect(buildArgv(put, { file: 'x', title: false })).toEqual(['gdrive', 'put', '--', 'x']);
    expect(buildArgv(put, { file: 'x', title: 'Q3' })).toEqual(['gdrive', 'put', '--title', 'Q3', '--', 'x']);
  });

  test('a repeated option repeats its flag; numbers become text', () => {
    expect(buildArgv(put, { file: 'x', tag: ['a', 2] })).toEqual(['gdrive', 'put', '--tag', 'a', '--tag', '2', '--', 'x']);
    expect(buildArgv(put, { file: 'x', tag: 'solo' })).toEqual(['gdrive', 'put', '--tag', 'solo', '--', 'x']);
  });

  test('a value starting with "-" stays a value; arguments after -- are never options', () => {
    expect(buildArgv(swap, { output: '--json' })).toEqual(['picsi', 'swap', '--output=--json', '--json']);
    expect(buildArgv(put, { file: '-draft', tag: ['-x'] })).toEqual(['gdrive', 'put', '--tag=-x', '--', '-draft']);
  });

  test('shell characters reach agentio as plain text', () => {
    expect(buildArgv(put, { file: '$(rm -rf /); `id` * "q"' })).toEqual(['gdrive', 'put', '--', '$(rm -rf /); `id` * "q"']);
  });

  test('the client profile is used when the call gives none, and the call wins', () => {
    expect(buildArgv(put, { file: 'x' }, { profile: 'work' })).toEqual(['gdrive', 'put', '--profile', 'work', '--', 'x']);
    expect(buildArgv(put, { file: 'x', profile: 'home' }, { profile: 'work' })).toEqual(['gdrive', 'put', '--profile', 'home', '--', 'x']);
    expect(buildArgv(swap, { output: 'o' }, { profile: 'work' })).not.toContain('--profile');
  });

  test('wrong parameters are refused before agentio runs', () => {
    fails(() => buildArgv(put, { file: 'x', limt: 5 } as never), 'has no parameter "limt"');
    fails(() => buildArgv(swap, {}), 'output is required');
    fails(() => buildArgv(swap, { output: null }), 'output is required');
    fails(() => buildArgv(put, { file: [] }), 'file is required');
    fails(() => buildArgv(put, { file: 'x', readOnly: 'yes' as never }), 'readOnly must be true or false');
    fails(() => buildArgv(put, { file: 'x', mode: ['a', 'b'] }), 'mode takes one value');
    fails(() => buildArgv(put, { file: { a: 1 } as never }), 'file must be a string or a number');
    fails(() => buildArgv(put, { file: 'x', mode: Number.NaN }), 'mode must be a string or a number');
  });

  test('an optional argument left out before a later one is refused, since arguments are positional', () => {
    const two: CommandSpec = { path: ['x'], output: 'text', params: [{ kind: 'argument', key: 'a', required: false, variadic: false }, { kind: 'argument', key: 'b', required: false, variadic: false }] };
    fails(() => buildArgv(two, { b: '2' }), 'give a before b');
    expect(buildArgv(two, {})).toEqual(['x']);
  });
});
