// Write definition/agentio.json from `agentio docs --format json`.
// Usage: bun scripts/sync.ts [--bin /path/to/agentio]
import { parseDefinition } from '../generator/load';

const at = process.argv.indexOf('--bin');
const bin = at >= 0 && process.argv[at + 1] ? process.argv[at + 1]! : 'agentio';
const proc = Bun.spawn([bin, 'docs', '--format', 'json'], {
  env: { ...process.env, AGENTIO_NO_AUTO_UPDATE: '1' },
  stdout: 'pipe',
  stderr: 'pipe',
});
const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
if (code !== 0) {
  console.error(`${bin} docs failed (exit ${code}): ${err.trim()}`);
  process.exit(1);
}
const definition = parseDefinition(JSON.parse(out));
await Bun.write('definition/agentio.json', JSON.stringify(definition, null, 2) + '\n');
console.log(`definition/agentio.json: agentio ${definition.version}, ${definition.commands.length} commands`);
