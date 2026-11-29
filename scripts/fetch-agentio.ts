// Download one agentio release binary, check it against the release's checksums.txt and its own --version.
// Usage: bun scripts/fetch-agentio.ts --version X.Y.Z --out <dir> [--asset agentio-linux-x64] [--base <url>]
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const RELEASES = 'https://github.com/plosson/agentio/releases/download';

export interface FetchOptions {
  version: string;
  out: string;
  asset?: string;
  base?: string;
}

async function download(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

// The sha256 that checksums.txt gives for exactly this file name ("<hex>  name" or "<hex> *name").
function listedSha(checksums: string, asset: string): string | undefined {
  for (const line of checksums.split(/\r?\n/)) {
    const m = line.match(/^([0-9a-f]{64}) [ *](.+)$/);
    if (m && m[2] === asset) return m[1];
  }
  return undefined;
}

export async function fetchAgentio({ version, out, asset = 'agentio-linux-x64', base = RELEASES }: FetchOptions): Promise<string> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`invalid version "${version}": expected X.Y.Z`);
  const url = `${base}/v${version}`;
  const checksums = new TextDecoder().decode(await download(`${url}/checksums.txt`));
  const want = listedSha(checksums, asset);
  if (!want) throw new Error(`${asset} is not listed in ${url}/checksums.txt`);
  const body = await download(`${url}/${asset}`);
  const got = new Bun.CryptoHasher('sha256').update(body).digest('hex');
  if (got !== want) throw new Error(`checksum mismatch for ${asset}: expected ${want}, got ${got}`);

  mkdirSync(out, { recursive: true });
  const bin = join(out, 'agentio');
  await Bun.write(bin, body);
  chmodSync(bin, 0o755);
  const run = Bun.spawnSync([bin, '--version'], { env: { ...process.env, AGENTIO_NO_AUTO_UPDATE: '1' } });
  const reported = run.stdout.toString().trim();
  if (run.exitCode !== 0 || reported !== version) {
    rmSync(bin, { force: true });
    throw new Error(`${asset} from v${version} reports version "${reported}" (exit ${run.exitCode})`);
  }
  return bin;
}

if (import.meta.main) {
  const arg = (name: string) => {
    const at = process.argv.indexOf(name);
    return at >= 0 ? process.argv[at + 1] : undefined;
  };
  try {
    console.log(await fetchAgentio({ version: arg('--version') ?? '', out: arg('--out') ?? 'bin', asset: arg('--asset'), base: arg('--base') }));
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
