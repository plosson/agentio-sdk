import { createServices, GENERATED_VERSION, type Services } from './generated/index.js';
import { Runner, type AgentioOptions } from './runtime/index.js';

export * from './runtime/index.js';
export type * from './generated/index.js';
export { GENERATED_VERSION } from './generated/index.js';

/** Every agentio service as methods: `new Agentio().gmail.list({ limit: 5 })`. */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface Agentio extends Services {}
export class Agentio {
  constructor(options: AgentioOptions = {}) {
    Object.assign(this, createServices(new Runner(options, GENERATED_VERSION)));
  }
}
