import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AgentioEvent, EventHandle } from '../../typescript/src/runtime/events';
import { Runner } from '../../typescript/src/runtime/run';
import type { CommandSpec } from '../../typescript/src/runtime/spec';

const FAKE = resolve('tests/fixtures/fake-agentio.ts');
const LOGIN: CommandSpec = {
  path: ['login'],
  output: 'events',
  params: [{ kind: 'argument', key: 'hubUrl', required: true, variadic: false }],
  events: { progress: ['code'], success: ['approved'], failure: ['denied', 'expired', 'error'] },
};
type LoginHandle = EventHandle & { readonly code: Promise<AgentioEvent> };
const login = (how: string, extra: Record<string, string> = {}, spec: CommandSpec = LOGIN) =>
  new Runner({ bin: FAKE, versionCheck: false, env: { ...process.env, FAKE_LOGIN: how, ...extra } }, '9.9.9').events(spec, { hubUrl: 'https://hub' }) as LoginHandle;

describe('Runner.events', () => {
  test('the code arrives first, then done resolves with the approval; v is dropped', async () => {
    const handle = login('approve');
    expect(await handle.code).toEqual({ event: 'code', userCode: 'BCDF-2345', verifyUrl: 'https://hub/ui#authorize=BCDF-2345', expiresIn: 600 });
    expect(await handle.done).toEqual({ event: 'approved', url: 'https://hub', key: { id: 'k_1', name: 'sdk' } });
  });

  test('every event in order through the async iterator', async () => {
    const names: string[] = [];
    for await (const e of login('approve').events) names.push(e.event);
    expect(names).toEqual(['code', 'approved']);
  });

  test('noise lines and an event split across writes are handled', async () => {
    expect((await login('noisy').done)?.event).toBe('approved');
  });

  test('a failure event rejects done with its message and suggestion', async () => {
    await expect(login('deny').done).rejects.toMatchObject({ code: 'DENIED', message: 'Login denied', suggestion: 'Run agentio login again', exitCode: 2 });
    await expect(login('expire').done).rejects.toMatchObject({ code: 'EXPIRED' });
    await expect(login('json-error').done).rejects.toMatchObject({ code: 'NETWORK_ERROR', message: 'Hub unreachable' });
  });

  test('agentio dying before any event: done rejects from stderr, and the code never hangs', async () => {
    const handle = login('crash');
    await expect(handle.done).rejects.toMatchObject({ code: 'NETWORK_ERROR', message: 'Cannot reach the hub' });
    await expect(handle.code).rejects.toMatchObject({ code: 'EVENT_NOT_SENT' });
  });

  test('without success events, exiting 0 is the success; with them, exiting 0 without one is an error', async () => {
    const noSuccess: CommandSpec = { ...LOGIN, events: { progress: ['code'], failure: ['error'] } };
    expect(await login('quiet-success', {}, noSuccess).done).toBeUndefined();
    await expect(login('quiet-success').done).rejects.toMatchObject({ code: 'UNEXPECTED_EXIT' });
  });

  test('cancel stops a login that is waiting, and done says so', async () => {
    const file = join(realpathSync(mkdtempSync(join(tmpdir(), 'agentio-sdk-'))), 'pid');
    const handle = login('wait', { FAKE_PID_FILE: file });
    await handle.code;
    handle.cancel();
    await expect(handle.done).rejects.toMatchObject({ code: 'CANCELLED' });
    await new Promise((r) => setTimeout(r, 100));
    const pid = Number(readFileSync(file, 'utf8'));
    expect(pid).toBeGreaterThan(0);
    expect(() => process.kill(pid, 0)).toThrow();
  });

  test('a handle nobody awaits leaves no unhandled rejection', async () => {
    login('crash');
    await Bun.sleep(300);
  });

  test('a login is refused while a token is set, before agentio starts', () => {
    const runner = new Runner({ bin: '/nonexistent/agentio', versionCheck: false, token: 'agio1.t' }, '9.9.9');
    expect(() => runner.events(LOGIN, { hubUrl: 'https://hub' })).toThrow('AGENTIO_TOKEN is set');
  });

  test('a missing agentio rejects done with AGENTIO_NOT_FOUND', async () => {
    const handle = new Runner({ bin: '/nonexistent/agentio', versionCheck: false }, '9.9.9').events(LOGIN, { hubUrl: 'https://hub' });
    await expect(handle.done).rejects.toMatchObject({ code: 'AGENTIO_NOT_FOUND' });
  });
});
