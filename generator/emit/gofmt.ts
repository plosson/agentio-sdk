/** Format Go source with gofmt; invalid Go is an error with gofmt's message. */
export function formatGo(source: string): string {
  const res = Bun.spawnSync(['gofmt'], { stdin: Buffer.from(source), stdout: 'pipe', stderr: 'pipe' });
  if (res.exitCode !== 0) throw new Error(`gofmt refused the generated code: ${res.stderr.toString().trim()}`);
  return res.stdout.toString();
}
