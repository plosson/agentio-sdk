/** How the client runs agentio. */
export interface AgentioOptions {
  /** The agentio executable (default: `agentio` on PATH). */
  bin?: string;
  /** AGENTIO_HOME for every call: its own config and hub login. */
  home?: string;
  /** AGENTIO_TOKEN for every call: use a hub without logging in. */
  token?: string;
  /** --profile for commands that take one, unless the call gives it. */
  profile?: string;
  /** Applies to event commands too, including a login waiting for someone to approve it. */
  timeoutMs?: number;
  cwd?: string;
  /** The environment agentio inherits (default: process.env). */
  env?: Record<string, string | undefined>;
  /** Warn once when the installed agentio is not the version this SDK was generated from (default: true). */
  versionCheck?: boolean;
}

/** Per call. */
export interface CallOptions {
  stdin?: string | Uint8Array;
  timeoutMs?: number;
  signal?: AbortSignal;
  cwd?: string;
}

/** The environment of an agentio run: inherited, with home and token applied, and auto-update always off. */
export function buildEnv(options: AgentioOptions): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(options.env ?? process.env)) {
    if (value !== undefined) env[key] = value;
  }
  if (options.home !== undefined) env.AGENTIO_HOME = options.home;
  if (options.token !== undefined) env.AGENTIO_TOKEN = options.token;
  env.AGENTIO_NO_AUTO_UPDATE = '1';
  return env;
}
