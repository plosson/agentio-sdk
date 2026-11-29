import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchAgentio } from '../../scripts/fetch-agentio';

// A fake release server: /v<version>/<file> serves files[`${version}/${file}`], everything else is 404.
let files: Record<string, string> = {};
let hits: string[] = [];
let server: ReturnType<typeof Bun.serve>;
let base: string;
const dirs: string[] = [];

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      hits.push(path);
      const m = path.match(/^\/v([^/]+)\/(.+)$/);
      const body = m ? files[`${m[1]}/${m[2]}`] : undefined;
      return body === undefined ? new Response('not found', { status: 404 }) : new Response(body);
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));
afterEach(() => {
  files = {};
  hits = [];
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function out(): string {
  const d = mkdtempSync(join(tmpdir(), 'fetch-agentio-'));
  dirs.push(d);
  return d;
}
const script = (version: string) => `#!/bin/sh\necho ${version}\n`;
const sha = (s: string) => new Bun.CryptoHasher('sha256').update(s).digest('hex');
function release(version: string, body = script(version), checksums?: string) {
  files[`${version}/agentio-linux-x64`] = body;
  files[`${version}/checksums.txt`] = checksums ?? `${sha(body)}  agentio-linux-x64\n${sha('x')}  agentio-darwin-arm64\n`;
}

test('downloads, checks and returns an executable binary', async () => {
  release('3.48.0');
  const dir = out();
  const bin = await fetchAgentio({ version: '3.48.0', out: dir, base });
  expect(bin).toBe(join(dir, 'agentio'));
  const run = Bun.spawnSync([bin, '--version']);
  expect(run.stdout.toString().trim()).toBe('3.48.0');
});

test('accepts binary-mode (*name) and CRLF checksum lines, and ignores look-alike names', async () => {
  const body = script('3.48.0');
  release('3.48.0', body, `${sha('other')}  agentio-linux-x64.sig\r\n${sha(body)} *agentio-linux-x64\r\n`);
  await fetchAgentio({ version: '3.48.0', out: out(), base });
});

test('refuses a binary whose sha256 does not match, and leaves nothing behind', async () => {
  release('3.48.0', script('3.48.0'), `${sha('tampered')}  agentio-linux-x64\n`);
  const dir = out();
  await expect(fetchAgentio({ version: '3.48.0', out: dir, base })).rejects.toThrow(/checksum/i);
  expect(existsSync(join(dir, 'agentio'))).toBe(false);
});

test('refuses when checksums.txt does not list the asset, even with a look-alike', async () => {
  release('3.48.0', script('3.48.0'), `${sha(script('3.48.0'))}  agentio-linux-x64.sig\n`);
  await expect(fetchAgentio({ version: '3.48.0', out: out(), base })).rejects.toThrow(/agentio-linux-x64.*checksums\.txt/);
});

test('refuses a binary that reports another version, and leaves nothing behind', async () => {
  release('3.48.0', script('3.47.0'));
  const dir = out();
  await expect(fetchAgentio({ version: '3.48.0', out: dir, base })).rejects.toThrow(/3\.47\.0/);
  expect(existsSync(join(dir, 'agentio'))).toBe(false);
});

test('refuses a binary that prints the right version but exits non-zero, and leaves nothing behind', async () => {
  release('3.48.0', '#!/bin/sh\necho 3.48.0\nexit 3\n');
  const dir = out();
  await expect(fetchAgentio({ version: '3.48.0', out: dir, base })).rejects.toThrow(/exit 3/);
  expect(existsSync(join(dir, 'agentio'))).toBe(false);
});

test('reports the URL of a missing release', async () => {
  await expect(fetchAgentio({ version: '9.9.9', out: out(), base })).rejects.toThrow(/404.*v9\.9\.9\/checksums\.txt/);
});

test('refuses a malformed version before any request', async () => {
  for (const v of ['3.48', 'v3.48.0', '3.48.0; rm -rf /', '3.48.0\n', '../3.48.0', '']) {
    await expect(fetchAgentio({ version: v, out: out(), base })).rejects.toThrow(/version/i);
  }
  expect(hits).toEqual([]);
});

test('removes a leftover binary from an earlier run when the download fails', async () => {
  release('3.48.0', script('3.48.0'), `${sha('tampered')}  agentio-linux-x64\n`);
  const dir = out();
  writeFileSync(join(dir, 'agentio'), 'stale');
  await expect(fetchAgentio({ version: '3.48.0', out: dir, base })).rejects.toThrow(/checksum/i);
  expect(existsSync(join(dir, 'agentio'))).toBe(false);
});

test('kills a binary that hangs on --version, removes it, and says it timed out', async () => {
  release('3.48.0', '#!/bin/sh\nsleep 30\n');
  const dir = out();
  const t0 = Date.now();
  await expect(fetchAgentio({ version: '3.48.0', out: dir, base, versionTimeoutMs: 500 })).rejects.toThrow(/timed out/);
  expect(Date.now() - t0).toBeLessThan(5000);
  expect(existsSync(join(dir, 'agentio'))).toBe(false);
});

test('includes the binary stderr in the version failure', async () => {
  release('3.48.0', '#!/bin/sh\necho "exec format error" >&2\nexit 126\n');
  await expect(fetchAgentio({ version: '3.48.0', out: out(), base })).rejects.toThrow(/exec format error/);
});

// Async spawn: spawnSync would block the event loop that serves the fake release.
async function cli(...args: string[]) {
  const proc = Bun.spawn(['bun', 'scripts/fetch-agentio.ts', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

test('the command line prints the path, and exits 1 with the message on error', async () => {
  release('3.48.0');
  const dir = out();
  const ok = await cli('--version', '3.48.0', '--out', dir, '--base', base);
  expect(ok.exitCode).toBe(0);
  expect(ok.stdout.trim()).toBe(join(dir, 'agentio'));
  const bad = await cli('--version', 'nope', '--out', dir, '--base', base);
  expect(bad.exitCode).toBe(1);
  expect(bad.stderr).toMatch(/version/i);
});
