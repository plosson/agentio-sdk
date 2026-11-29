import { existsSync } from 'node:fs';

/** A failure of an agentio call: agentio's own error code, or one of the SDK's (INVALID_PARAMS, TIMEOUT, ABORTED, CANCELLED, AGENTIO_NOT_FOUND, …). */
export class AgentioError extends Error {
  readonly code: string;
  readonly suggestion?: string;
  readonly exitCode: number | null;
  readonly stderr: string;

  constructor(code: string, message: string, details: { suggestion?: string; exitCode?: number | null; stderr?: string } = {}) {
    super(message);
    this.name = 'AgentioError';
    this.code = code;
    if (details.suggestion !== undefined) this.suggestion = details.suggestion;
    this.exitCode = details.exitCode ?? null;
    this.stderr = details.stderr ?? '';
  }
}

/**
 * The error for a spawn that failed: agentio is not installed, or could not start.
 * ENOENT also reports a missing working directory, with the binary's own path
 * in `error.path`, so the directory is checked before blaming the binary.
 */
export function spawnFailure(error: { code?: string; path?: string; message: string }, bin: string, name: string, cwd?: string): AgentioError {
  if (error.code === 'ENOENT' && cwd !== undefined && !existsSync(cwd)) {
    return new AgentioError('SPAWN_FAILED', `${name} could not start: the working directory ${cwd} does not exist`);
  }
  return error.code === 'ENOENT' && (error.path === undefined || error.path === bin)
    ? new AgentioError('AGENTIO_NOT_FOUND', `${bin} was not found: install agentio, or give its path as { bin }`)
    : new AgentioError('SPAWN_FAILED', `${name} could not start: ${error.message}${cwd !== undefined ? ` (working directory ${cwd})` : ''}`);
}

export function timeoutError(name: string, ms: number): AgentioError {
  return new AgentioError('TIMEOUT', `${name} took longer than ${ms} ms and was stopped`);
}

export function abortedError(name: string): AgentioError {
  return new AgentioError('ABORTED', `${name} was cancelled`);
}

/** One line of agentio's output as a JSON object, or null. */
export function parseLine(line: string): Record<string, unknown> | null {
  const text = line.trim();
  if (!text.startsWith('{')) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The error agentio reported: its JSON error event on stdout, else `Error [CODE]: …` on stderr. */
export function errorFromOutput(stdout: string, stderr: string, exitCode: number | null): AgentioError {
  for (const line of stdout.split('\n').reverse()) {
    const event = parseLine(line);
    if (event?.event === 'error' && typeof event.message === 'string') {
      return new AgentioError(typeof event.code === 'string' ? event.code : 'UNKNOWN_ERROR', event.message, {
        ...(typeof event.suggestion === 'string' ? { suggestion: event.suggestion } : {}),
        exitCode,
        stderr,
      });
    }
  }
  const match = /Error \[([A-Z][A-Z0-9_]*)\]: (.+)/.exec(stderr);
  if (match) {
    const suggestion = /Suggestion: (.+)/.exec(stderr)?.[1]?.trim();
    return new AgentioError(match[1]!, match[2]!.trim(), { ...(suggestion ? { suggestion } : {}), exitCode, stderr });
  }
  const last = stderr.trim().split('\n').at(-1)?.replace(/^Error: /, '').trim();
  return new AgentioError('UNKNOWN_ERROR', last || `agentio exited with code ${exitCode}`, { exitCode, stderr });
}
