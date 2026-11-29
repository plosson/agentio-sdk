import { expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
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
