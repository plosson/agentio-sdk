import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Agentio, AgentioError } from '../../typescript/src/index';

const installed = Bun.which('agentio') !== null;

describe.skipIf(!installed)('against the installed agentio', () => {
  const home = mkdtempSync(join(tmpdir(), 'agentio-sdk-real-'));
  const agentio = new Agentio({ home, versionCheck: false, env: { ...process.env, AGENTIO_TOKEN: undefined } });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  test('status with an empty home raises VAULT_NOT_CONFIGURED', async () => {
    const err = await agentio.status().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentioError);
    expect(err).toMatchObject({ code: 'VAULT_NOT_CONFIGURED' });
  });

  test('a login to an unreachable hub fails with NETWORK_ERROR and never sends a code', async () => {
    const login = agentio.login({ hubUrl: 'http://127.0.0.1:1' });
    await expect(login.done).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    await expect(login.code).rejects.toMatchObject({ code: 'EVENT_NOT_SENT' });
  });

  test('a text command reports its error from stderr', async () => {
    await expect(agentio.gmail.list({ limit: 1 })).rejects.toMatchObject({ code: 'VAULT_NOT_CONFIGURED' });
  });
});
