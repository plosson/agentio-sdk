import { spawn } from 'node:child_process';
import { buildArgv, type ParamValue } from './argv.js';
import { AgentioError, errorFromOutput } from './errors.js';
import { startEvents, type EventHandle } from './events.js';
import { buildEnv, type AgentioOptions, type CallOptions } from './options.js';
import type { CommandSpec } from './spec.js';

/** What a command printed: `data` is its JSON for commands that print JSON. */
export interface Result {
  data?: unknown;
  text: string;
  stderr: string;
}

interface Finished {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/** JSON output: one document, or one per line; undefined when it is not JSON. */
export function parseJsonOutput(stdout: string): unknown {
  const text = stdout.trim();
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // One JSON value per line.
  }
  const values = text.split('\n').filter((l) => l.trim() !== '').map((l) => {
    try {
      return JSON.parse(l) as unknown;
    } catch {
      return undefined;
    }
  });
  return values.every((v) => v !== undefined) ? values : undefined;
}

/** The longest the version check may take before the call goes on without it. */
export const VERSION_CHECK_TIMEOUT_MS = 3000;

export class Runner {
  private versionChecked: Promise<void> | undefined;

  constructor(
    private readonly options: AgentioOptions,
    private readonly generatedVersion: string,
    private readonly warn: (message: string) => void = (message) => console.warn(message),
  ) {}

  get bin(): string {
    return this.options.bin ?? 'agentio';
  }

  env(): Record<string, string> {
    return buildEnv(this.options);
  }

  get defaults(): { profile?: string } {
    return this.options.profile !== undefined ? { profile: this.options.profile } : {};
  }

  cwdFor(call: CallOptions): string | undefined {
    return call.cwd ?? this.options.cwd;
  }

  timeoutFor(call: CallOptions): number | undefined {
    return call.timeoutMs ?? this.options.timeoutMs;
  }

  async run(spec: CommandSpec, params: Readonly<Record<string, ParamValue>> = {}, call: CallOptions = {}): Promise<Result> {
    const argv = buildArgv(spec, params, this.defaults);
    await this.checkVersion(call.signal);
    const done = await this.exec(argv, call);
    if (done.exitCode !== 0) throw errorFromOutput(done.stdout, done.stderr, done.exitCode);
    return { ...(spec.output === 'json' ? { data: parseJsonOutput(done.stdout) } : {}), text: done.stdout, stderr: done.stderr };
  }

  /**
   * Start an event command (login, for one). The handle has one getter per
   * progress event (`handle.code`), plus `done`, `events` and `cancel()`.
   * Invalid parameters throw here, before agentio starts.
   */
  events(spec: CommandSpec, params: Readonly<Record<string, ParamValue>> = {}, call: CallOptions = {}): EventHandle {
    const argv = buildArgv(spec, params, this.defaults);
    const env = this.env();
    if (spec.path.length === 1 && spec.path[0] === 'login' && env.AGENTIO_TOKEN) {
      throw new AgentioError('CONFIG_ERROR', 'AGENTIO_TOKEN is set, so agentio login would be refused', {
        suggestion: 'Create the client without a token, or unset AGENTIO_TOKEN',
      });
    }
    void this.checkVersion();
    const handle = startEvents({
      bin: this.bin,
      argv,
      env,
      ...(this.cwdFor(call) !== undefined ? { cwd: this.cwdFor(call) } : {}),
      ...(call.stdin !== undefined ? { stdin: call.stdin } : {}),
      ...(this.timeoutFor(call) !== undefined ? { timeoutMs: this.timeoutFor(call) } : {}),
      ...(call.signal ? { signal: call.signal } : {}),
      spec,
    });
    for (const eventName of spec.events?.progress ?? []) {
      Object.defineProperty(handle, eventName, { get: () => handle.next(eventName), enumerable: true });
    }
    return handle;
  }

  /** Once per client: warn when the installed agentio is not the version this SDK was generated from. Never fails a call. */
  checkVersion(signal?: AbortSignal): Promise<void> {
    if (this.options.versionCheck === false) return Promise.resolve();
    this.versionChecked ??= this.exec(['--version'], { timeoutMs: VERSION_CHECK_TIMEOUT_MS, ...(signal ? { signal } : {}) }).then(
      (r) => {
        const found = r.stdout.trim();
        if (r.exitCode === 0 && found !== this.generatedVersion) {
          this.warn(`agentio-sdk was generated for agentio ${this.generatedVersion}, but the installed agentio is ${found || 'unknown'}`);
        }
      },
      () => {
        // A missing agentio is reported by the call itself.
      },
    );
    return this.versionChecked;
  }

  private exec(argv: string[], call: CallOptions): Promise<Finished> {
    const name = `agentio ${argv[0] ?? ''}`.trim();
    if (call.signal?.aborted) return Promise.reject(new AgentioError('ABORTED', `${name} was cancelled`));
    return new Promise<Finished>((resolve, reject) => {
      const child = spawn(this.bin, argv, { env: this.env(), cwd: this.cwdFor(call), stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;
      const onAbort = () => {
        child.kill('SIGKILL');
        settle(() => reject(new AgentioError('ABORTED', `${name} was cancelled`)));
      };
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        call.signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const timeoutMs = this.timeoutFor(call);
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          child.kill('SIGKILL');
          settle(() => reject(new AgentioError('TIMEOUT', `${name} took longer than ${timeoutMs} ms and was stopped`)));
        }, timeoutMs);
      }
      call.signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
      child.on('error', (e: NodeJS.ErrnoException) => {
        settle(() => reject(e.code === 'ENOENT'
          ? new AgentioError('AGENTIO_NOT_FOUND', `${this.bin} was not found: install agentio, or give its path as { bin }`)
          : new AgentioError('SPAWN_FAILED', `${name} could not start: ${e.message}`)));
      });
      child.on('close', (code) => {
        settle(() => resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), exitCode: code }));
      });
      // agentio may exit before reading its input.
      child.stdin.on('error', () => {});
      if (call.stdin !== undefined) child.stdin.end(call.stdin);
      else child.stdin.end();
    });
  }
}
