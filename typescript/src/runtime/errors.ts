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
