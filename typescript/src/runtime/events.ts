import { spawn } from 'node:child_process';
import { AgentioError, errorFromOutput, parseLine } from './errors.js';
import type { CommandSpec } from './spec.js';

export interface AgentioEvent {
  event: string;
  [key: string]: unknown;
}

export interface EventHandle {
  /** Every event, in order, as agentio prints them. */
  readonly events: AsyncIterable<AgentioEvent>;
  /** The first event with this name; rejects with EVENT_NOT_SENT if agentio ends without it. */
  next(name: string): Promise<AgentioEvent>;
  /** The success event (undefined when the command succeeds by exiting 0); rejects with AgentioError on a failure. */
  readonly done: Promise<AgentioEvent | undefined>;
  /** Stop agentio; done rejects with CANCELLED. */
  cancel(): void;
}

interface Start {
  bin: string;
  argv: string[];
  env: Record<string, string>;
  cwd?: string;
  stdin?: string | Uint8Array;
  timeoutMs?: number;
  signal?: AbortSignal;
  spec: CommandSpec;
}

/** Run an event command and follow its events, one JSON object per line. */
export function startEvents(start: Start): EventHandle {
  const name = `agentio ${start.spec.path.join(' ')}`;
  const success = new Set(start.spec.events?.success ?? []);
  const failure = new Set(start.spec.events?.failure ?? []);
  const seen: AgentioEvent[] = [];
  const waiters = new Map<string, { resolve: (e: AgentioEvent) => void; reject: (e: AgentioError) => void }[]>();
  let wake: (() => void)[] = [];
  let outcome: { ok: AgentioEvent } | { err: AgentioError } | undefined;
  let stopped: AgentioError | undefined;
  let ended = false;
  let stderr = '';
  let buffer = '';

  let resolveDone!: (e: AgentioEvent | undefined) => void;
  let rejectDone!: (e: AgentioError) => void;
  const done = new Promise<AgentioEvent | undefined>((res, rej) => {
    resolveDone = res;
    rejectDone = rej;
  });
  // A caller who only reads progress events gets no unhandled rejection.
  done.catch(() => {});

  const notify = () => {
    const pending = wake;
    wake = [];
    for (const w of pending) w();
  };

  const handle = (line: string) => {
    const parsed = parseLine(line);
    if (!parsed || typeof parsed.event !== 'string') return;
    const { v: _version, ...rest } = parsed;
    const event = rest as AgentioEvent;
    seen.push(event);
    for (const w of waiters.get(event.event) ?? []) w.resolve(event);
    waiters.delete(event.event);
    if (!outcome && success.has(event.event)) outcome = { ok: event };
    else if (!outcome && (failure.has(event.event) || event.event === 'error')) {
      outcome = {
        err: new AgentioError(
          typeof event.code === 'string' ? event.code : event.event.toUpperCase(),
          typeof event.message === 'string' ? event.message : `${name} ended with "${event.event}"`,
          typeof event.suggestion === 'string' ? { suggestion: event.suggestion } : {},
        ),
      };
    }
    notify();
  };

  const finish = (exitCode: number | null, spawnError?: AgentioError) => {
    if (ended) return;
    ended = true;
    if (timer) clearTimeout(timer);
    start.signal?.removeEventListener('abort', onAbort);
    if (stopped) rejectDone(stopped);
    else if (spawnError) rejectDone(spawnError);
    else if (outcome && 'err' in outcome) {
      const e = outcome.err;
      rejectDone(new AgentioError(e.code, e.message, { ...(e.suggestion !== undefined ? { suggestion: e.suggestion } : {}), exitCode, stderr }));
    } else if (outcome) resolveDone(outcome.ok);
    else if (exitCode === 0 && success.size === 0) resolveDone(undefined);
    else if (exitCode === 0) rejectDone(new AgentioError('UNEXPECTED_EXIT', `${name} ended without ${[...success].join(' or ')}`, { exitCode, stderr }));
    else rejectDone(errorFromOutput('', stderr, exitCode));
    for (const [eventName, ws] of waiters) {
      for (const w of ws) w.reject(new AgentioError('EVENT_NOT_SENT', `${name} ended without sending "${eventName}"`));
    }
    waiters.clear();
    notify();
  };

  const child = spawn(start.bin, start.argv, { env: start.env, cwd: start.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const stop = (error: AgentioError) => {
    if (ended || stopped) return;
    stopped = error;
    child.kill('SIGKILL');
  };
  const onAbort = () => stop(new AgentioError('ABORTED', `${name} was cancelled`));
  const timer = start.timeoutMs !== undefined ? setTimeout(() => stop(new AgentioError('TIMEOUT', `${name} took longer than ${start.timeoutMs} ms and was stopped`)), start.timeoutMs) : undefined;
  if (start.signal?.aborted) onAbort();
  else start.signal?.addEventListener('abort', onAbort, { once: true });

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    let at: number;
    while ((at = buffer.indexOf('\n')) !== -1) {
      handle(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  child.on('error', (e: NodeJS.ErrnoException) => {
    finish(null, e.code === 'ENOENT'
      ? new AgentioError('AGENTIO_NOT_FOUND', `${start.bin} was not found: install agentio, or give its path as { bin }`)
      : new AgentioError('SPAWN_FAILED', `${name} could not start: ${e.message}`));
  });
  child.on('close', (code) => {
    if (buffer.trim() !== '') handle(buffer);
    buffer = '';
    finish(code);
  });
  child.stdin.on('error', () => {});
  if (start.stdin !== undefined) child.stdin.end(start.stdin);
  else child.stdin.end();

  return {
    events: {
      async *[Symbol.asyncIterator]() {
        let i = 0;
        for (;;) {
          while (i < seen.length) yield seen[i++]!;
          if (ended) return;
          await new Promise<void>((resolve) => wake.push(resolve));
        }
      },
    },
    next(eventName: string): Promise<AgentioEvent> {
      const found = seen.find((e) => e.event === eventName);
      if (found) return Promise.resolve(found);
      if (ended) return Promise.reject(new AgentioError('EVENT_NOT_SENT', `${name} ended without sending "${eventName}"`));
      return new Promise((resolve, reject) => {
        waiters.set(eventName, [...(waiters.get(eventName) ?? []), { resolve, reject }]);
      });
    },
    done,
    cancel() {
      stop(new AgentioError('CANCELLED', `${name} was cancelled`));
    },
  };
}
