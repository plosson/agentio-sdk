import { afterAll, expect, test } from 'bun:test';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '../..');
const dir = mkdtempSync(join(tmpdir(), 'agentio-sdk-build-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('the package builds, and its declarations do not mention Node', () => {
  cpSync(join(root, 'typescript'), join(dir, 'pkg'), { recursive: true, filter: (s) => !s.endsWith('/dist') });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  const tsc = Bun.spawnSync([join(root, 'node_modules/.bin/tsc'), '-p', join(dir, 'pkg')], { stdout: 'pipe', stderr: 'pipe' });
  expect(tsc.stdout.toString() + tsc.stderr.toString()).toBe('');
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  const decls = walk(join(dir, 'pkg', 'dist')).filter((f) => f.endsWith('.d.ts'));
  expect(decls.length).toBeGreaterThan(0);
  for (const f of decls) expect(readFileSync(f, 'utf8')).not.toContain('NodeJS');
}, 60000);
