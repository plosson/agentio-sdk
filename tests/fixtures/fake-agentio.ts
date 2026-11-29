#!/usr/bin/env bun
// Stands in for agentio in tests. The first argument picks the behaviour.
const args = process.argv.slice(2);
const out = (text: string) => process.stdout.write(text);

switch (args[0]) {
  case '--version':
    if (process.env.FAKE_VERSION_HANG === '1') await new Promise(() => setInterval(() => {}, 1000));
    out(`${process.env.FAKE_VERSION ?? '9.9.9'}\n`);
    break;
  case 'echo':
    out(JSON.stringify({
      args: args.slice(1),
      env: { home: process.env.AGENTIO_HOME ?? null, token: process.env.AGENTIO_TOKEN ?? null, noUpdate: process.env.AGENTIO_NO_AUTO_UPDATE ?? null },
      cwd: process.cwd(),
    }) + '\n');
    break;
  case 'text':
    out('line one\nline two\n');
    process.stderr.write('a note\n');
    break;
  case 'lines':
    out('{"v":1,"a":1}\n{"v":1,"a":2}\n');
    break;
  case 'pretty':
    out(JSON.stringify({ items: [1, 2] }, null, 2) + '\n');
    break;
  case 'stdin':
    out(JSON.stringify({ stdin: await new Response(Bun.stdin.stream()).text() }) + '\n');
    break;
  case 'fail-json':
    out(JSON.stringify({ v: 1, event: 'error', code: 'AUTH_FAILED', message: 'Token rejected', suggestion: 'Log in again' }) + '\n');
    process.exit(2);
  case 'fail-text':
    process.stderr.write('Error [NOT_FOUND]: No such message\nSuggestion: Check the id\n');
    process.exit(5);
  case 'fail-new-code':
    process.stderr.write('Error [BRAND_NEW]: Something new\n');
    process.exit(1);
  case 'fail-bare':
    process.stderr.write('boom\n');
    process.exit(3);
  case 'hang':
    if (process.env.FAKE_PID_FILE) await Bun.write(process.env.FAKE_PID_FILE, String(process.pid));
    await new Promise(() => setInterval(() => {}, 1000));
    break;
  default:
    process.stderr.write(`fake-agentio: unknown mode ${args[0]}\n`);
    process.exit(64);
}

export {};
