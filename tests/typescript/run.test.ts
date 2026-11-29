import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AgentioError } from '../../typescript/src/runtime/errors';
import { parseJsonOutput, Runner } from '../../typescript/src/runtime/run';
import type { CommandSpec } from '../../typescript/src/runtime/spec';

const FAKE = resolve('tests/fixtures/fake-agentio.ts');
const spec = (mode: string, output: CommandSpec['output'] = 'text', params: CommandSpec['params'] = []): CommandSpec => ({ path: [mode], output, params });
const gone = async (pidFile: string) => {
  await new Promise((r) => setTimeout(r, 100));
  const pid = Number(readFileSync(pidFile, 'utf8'));
  expect(pid).toBeGreaterThan(0);
  expect(() => process.kill(pid, 0)).toThrow();
};
const pidFile = () => join(realpathSync(mkdtempSync(join(tmpdir(), 'agentio-sdk-'))), 'pid');
const runner = (options: ConstructorParameters<typeof Runner>[0] = {}, warn?: (m: string) => void) => new Runner({ bin: FAKE, ...options }, '9.9.9', warn);

describe('Runner.run', () => {
  test('text: the output and stderr as they are, no data', async () => {
    expect(await runner().run(spec('text'))).toEqual({ text: 'line one\nline two\n', stderr: 'a note\n' });
  });

  test('json: one document, or one per line, becomes data; --json is passed', async () => {
    expect((await runner().run(spec('pretty', 'json'))).data).toEqual({ items: [1, 2] });
    expect((await runner().run(spec('lines', 'json'))).data).toEqual([{ v: 1, a: 1 }, { v: 1, a: 2 }]);
    const echo = await runner().run(spec('echo', 'json'));
    expect((echo.data as { args: string[] }).args).toEqual(['--json']);
  });

  test('arguments arrive verbatim, without a shell', async () => {
    const withArg = spec('echo', 'text', [{ kind: 'argument', key: 'a', required: true, variadic: false }]);
    const res = await runner().run(withArg, { a: '$(touch pwned); `id` * ~' });
    expect(JSON.parse(res.text).args).toEqual(['--', '$(touch pwned); `id` * ~']);
  });

  test('home, token and AGENTIO_NO_AUTO_UPDATE reach agentio; cwd is applied', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agentio-sdk-')));
    const res = await runner({ home: '/h', token: 'agio1.t', cwd: dir }).run(spec('echo'));
    expect(JSON.parse(res.text)).toMatchObject({ env: { home: '/h', token: 'agio1.t', noUpdate: '1' }, cwd: dir });
  });

  test('stdin is passed when given, and closed otherwise', async () => {
    expect(JSON.parse((await runner().run(spec('stdin'), {}, { stdin: 'mail body\n' })).text)).toEqual({ stdin: 'mail body\n' });
    expect(JSON.parse((await runner({ timeoutMs: 5000 }).run(spec('stdin'))).text)).toEqual({ stdin: '' });
  });

  test("agentio's errors become AgentioError with code, message, suggestion and exit code", async () => {
    await expect(runner().run(spec('fail-json', 'json'))).rejects.toMatchObject({ code: 'AUTH_FAILED', message: 'Token rejected', suggestion: 'Log in again', exitCode: 2 });
    await expect(runner().run(spec('fail-text'))).rejects.toMatchObject({ code: 'NOT_FOUND', suggestion: 'Check the id', exitCode: 5 });
    await expect(runner().run(spec('fail-new-code'))).rejects.toMatchObject({ code: 'BRAND_NEW' });
    await expect(runner().run(spec('fail-bare'))).rejects.toMatchObject({ code: 'UNKNOWN_ERROR', message: 'boom', exitCode: 3 });
  });

  test('a call that runs too long is stopped with TIMEOUT', async () => {
    const started = Date.now();
    const file = pidFile();
    await expect(runner({ env: { ...process.env, FAKE_PID_FILE: file } }).run(spec('hang'), {}, { timeoutMs: 500 })).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(5000);
    await gone(file);
  });

  test('an abort signal stops the call with ABORTED, even one aborted before the start', async () => {
    const controller = new AbortController();
    const file = pidFile();
    const pending = runner({ env: { ...process.env, FAKE_PID_FILE: file } }).run(spec('hang'), {}, { signal: controller.signal });
    setTimeout(() => controller.abort(), 500);
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' });
    await gone(file);
    await expect(runner().run(spec('echo'), {}, { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'ABORTED' });
  });

  test('a missing agentio is AGENTIO_NOT_FOUND', async () => {
    const err = await runner({ bin: '/nonexistent/agentio' }).run(spec('echo')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentioError);
    expect(err).toMatchObject({ code: 'AGENTIO_NOT_FOUND' });
  });

  test('a missing working directory is SPAWN_FAILED naming it, not AGENTIO_NOT_FOUND', async () => {
    const err = await runner({ cwd: '/nonexistent-dir-xyz', versionCheck: false }).run(spec('echo')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentioError);
    expect(err).toMatchObject({ code: 'SPAWN_FAILED' });
    expect((err as Error).message).toContain('/nonexistent-dir-xyz');
  });

  test('invalid parameters fail before agentio starts', async () => {
    await expect(runner({ bin: '/nonexistent/agentio' }).run(spec('echo'), { nope: 1 })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});

describe('version check', () => {
  test('a different agentio version warns once, a matching one never', async () => {
    const warnings: string[] = [];
    const r = runner({ env: { ...process.env, FAKE_VERSION: '9.9.8' } }, (m) => warnings.push(m));
    await r.run(spec('text'));
    await r.run(spec('text'));
    expect(warnings).toEqual(['agentio-sdk was generated for agentio 9.9.9, but the installed agentio is 9.9.8']);
    const quiet: string[] = [];
    await runner({}, (m) => quiet.push(m)).run(spec('text'));
    await runner({ versionCheck: false, env: { ...process.env, FAKE_VERSION: '1.0.0' } }, (m) => quiet.push(m)).run(spec('text'));
    expect(quiet).toEqual([]);
  });
});

describe('a version check that hangs', () => {
  const hanging = { ...process.env, FAKE_VERSION_HANG: '1' };

  test('is bounded: the call still completes, without a warning', async () => {
    const warnings: string[] = [];
    const res = await runner({ env: hanging }, (m) => warnings.push(m)).run(spec('text'));
    expect(res.text).toBe('line one\nline two\n');
    expect(warnings).toEqual([]);
  }, 10000);

  test('does not hold back an abort', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    await expect(runner({ env: hanging }).run(spec('text'), {}, { signal: controller.signal })).rejects.toMatchObject({ code: 'ABORTED' });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('parseJsonOutput', () => {
  test('empty is undefined; mixed text is undefined rather than half-parsed', () => {
    expect(parseJsonOutput('')).toBeUndefined();
    expect(parseJsonOutput('{"a":1}\nnot json\n')).toBeUndefined();
    expect(parseJsonOutput(' [1,2] ')).toEqual([1, 2]);
  });
});
