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
  case 'leak': {
    // Exits 0 while a detached child keeps stdout open.
    const child = Bun.spawn(['sleep', '3'], { stdout: Bun.stdout, stderr: 'ignore', stdin: 'ignore' });
    if (process.env.FAKE_PID_FILE) await Bun.write(process.env.FAKE_PID_FILE, String(child.pid));
    child.unref();
    out('done\n');
    break;
  }
  case 'login': {
    if (process.env.FAKE_PID_FILE) await Bun.write(process.env.FAKE_PID_FILE, String(process.pid));
    // FAKE_LOGIN picks the hub's answer.
    const how = process.env.FAKE_LOGIN ?? 'approve';
    const event = (e: Record<string, unknown>) => out(JSON.stringify({ v: 1, ...e }) + '\n');
    if (how === 'crash') {
      process.stderr.write('Error [NETWORK_ERROR]: Cannot reach the hub\n');
      process.exit(4);
    }
    if (how === 'noisy') out('Warning: not an event\n');
    event({ event: 'code', userCode: 'BCDF-2345', verifyUrl: 'https://hub/ui#authorize=BCDF-2345', expiresIn: 600 });
    await Bun.sleep(30);
    if (how === 'long') {
      out('x'.repeat(4096) + '\n');
      event({ event: 'approved', url: 'https://hub' });
      break;
    }
    if (how === 'rotate') {
      event({ event: 'code', userCode: 'GHJK-6789', verifyUrl: 'https://hub/ui#authorize=GHJK-6789', expiresIn: 600 });
      await Bun.sleep(30);
      event({ event: 'approved', url: 'https://hub' });
      break;
    }
    if (how === 'wait') await new Promise(() => setInterval(() => {}, 1000));
    if (how === 'approve' || how === 'noisy') {
      if (how === 'noisy') out('not json\n\n');
      const line = JSON.stringify({ v: 1, event: 'approved', url: 'https://hub', key: { id: 'k_1', name: 'sdk' } }) + '\n';
      out(line.slice(0, 15));
      await Bun.sleep(20);
      out(line.slice(15));
      break;
    }
    if (how === 'quiet-success') break;
    if (how === 'json-error') {
      event({ event: 'error', code: 'NETWORK_ERROR', message: 'Hub unreachable' });
      process.exit(4);
    }
    event({ event: how === 'deny' ? 'denied' : 'expired', message: `Login ${how === 'deny' ? 'denied' : 'expired'}`, suggestion: 'Run agentio login again' });
    process.exit(2);
  }
  default:
    process.stderr.write(`fake-agentio: unknown mode ${args[0]}\n`);
    process.exit(64);
}

export {};
