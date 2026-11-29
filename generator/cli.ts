// Regenerate typescript/src/generated from definition/agentio.json.
import { mkdir, rm } from 'node:fs/promises';
import { emitTypeScript } from './emit/typescript';
import { loadDefinition } from './load';
import { buildModel } from './model';

const model = buildModel(await loadDefinition('definition/agentio.json'));
const out = 'typescript/src/generated';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const [file, content] of emitTypeScript(model)) await Bun.write(`${out}/${file}`, content);

// The package version follows agentio's.
const pkgPath = 'typescript/package.json';
const pkg = await Bun.file(pkgPath).json();
pkg.version = model.version;
await Bun.write(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
console.log(`${out}: ${model.commands.length} commands from agentio ${model.version}`);
