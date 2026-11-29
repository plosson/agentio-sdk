import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs real-agentio.test.ts with a PATH that holds no agentio, as on a runner where the fetch went wrong.
const emptyPath = mkdtempSync(join(tmpdir(), 'agentio-sdk-nopath-'));
afterAll(() => rmSync(emptyPath, { recursive: true, force: true }));

async function realTests(required: string | undefined) {
  const env: Record<string, string | undefined> = { ...process.env, PATH: emptyPath, AGENTIO_SDK_REQUIRE_REAL: required };
  if (required === undefined) delete env.AGENTIO_SDK_REQUIRE_REAL;
  const proc = Bun.spawn([process.execPath, 'test', './tests/typescript/real-agentio.test.ts'], { env, stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { exitCode, output: stdout + stderr };
}

test('AGENTIO_SDK_REQUIRE_REAL=1 turns a missing agentio into a failure', async () => {
  const run = await realTests('1');
  expect(run.exitCode).not.toBe(0);
  expect(run.output).toMatch(/agentio is not on PATH, and AGENTIO_SDK_REQUIRE_REAL=1 requires it/);
  expect(run.output).toMatch(/1 fail/);
});

test('without the variable, a missing agentio skips the real tests', async () => {
  const run = await realTests(undefined);
  expect(run.exitCode).toBe(0);
  expect(run.output).toMatch(/0 fail/);
  expect(run.output).not.toMatch(/[1-9]\d* pass/);
});

test('only the exact value 1 requires agentio', async () => {
  for (const value of ['', '0', 'true', ' 1']) {
    const run = await realTests(value);
    expect({ value, exitCode: run.exitCode }).toEqual({ value, exitCode: 0 });
  }
});
