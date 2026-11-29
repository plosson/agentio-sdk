import { expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { emitGo } from '../../generator/emit/go';
import { formatGo } from '../../generator/emit/gofmt';
import { emitTypeScript } from '../../generator/emit/typescript';
import { loadDefinition } from '../../generator/load';
import { buildModel } from '../../generator/model';

const root = `${import.meta.dir}/../..`;

test('the committed generated code is what the generator emits from the committed definition', async () => {
  const files = emitTypeScript(buildModel(await loadDefinition(`${root}/definition/agentio.json`)));
  const dir = `${root}/typescript/src/generated`;
  expect(readdirSync(dir).sort()).toEqual([...files.keys()].sort());
  for (const [name, content] of files) expect(await Bun.file(`${dir}/${name}`).text()).toBe(content);
});

test('the committed Go files are what the generator produces now', async () => {
  const expected = emitGo(buildModel(await loadDefinition(`${root}/definition/agentio.json`)));
  const committed = readdirSync(`${root}/go`).filter((f) => f.startsWith('zz_generated_')).sort();
  expect(committed).toEqual([...expected.keys()].sort());
  for (const [file, source] of expected) expect(await Bun.file(`${root}/go/${file}`).text()).toBe(formatGo(source));
});
