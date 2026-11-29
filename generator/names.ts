/** Identifier forms of agentio's kebab-case names. */

function words(name: string): string[] {
  return name.split(/[^A-Za-z0-9]+/).filter((w) => w !== '');
}

/** fix-hairline → fixHairline; a name that would start with a digit gets a leading _. */
export function camel(name: string): string {
  const [first, ...rest] = words(name);
  if (first === undefined) return '_';
  const id = first.toLowerCase() + rest.map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase()).join('');
  return /^[0-9]/.test(id) ? `_${id}` : id;
}

/** picsi-swap → PicsiSwap. */
export function pascal(name: string): string {
  const id = camel(name);
  return id.startsWith('_') ? id : id[0]!.toUpperCase() + id.slice(1);
}
