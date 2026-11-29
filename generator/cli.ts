// Regenerate typescript/src/generated and go/zz_generated_*.go from definition/agentio.json.
import { readdirSync, unlinkSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { emitGo } from './emit/go';
import { formatGo } from './emit/gofmt';
import { emitTypeScript } from './emit/typescript';
import { loadDefinition } from './load';
import { buildModel } from './model';

const model = buildModel(await loadDefinition('definition/agentio.json'));
const out = 'typescript/src/generated';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const [file, content] of emitTypeScript(model)) await Bun.write(`${out}/${file}`, content);

// Go: regenerate go/zz_generated_*.go, formatted by gofmt.
// Everything is emitted and formatted before the old files go, so a generator error leaves go/ as it was.
const goFiles = new Map([...emitGo(model)].map(([file, source]) => [file, formatGo(source)]));
for (const f of readdirSync('go')) if (f.startsWith('zz_generated_') && f.endsWith('.go')) unlinkSync(`go/${f}`);
for (const [file, source] of goFiles) await Bun.write(`go/${file}`, source);
console.log(`go: ${model.commands.length} commands from agentio ${model.version}`);

// The package version follows agentio's.
const pkgPath = 'typescript/package.json';
const pkg = await Bun.file(pkgPath).json();
pkg.version = model.version;
await Bun.write(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
console.log(`${out}: ${model.commands.length} commands from agentio ${model.version}`);
