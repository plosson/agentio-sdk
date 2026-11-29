import type { CommandModel } from './model';

export interface Node {
  segment: string;
  path: string[];
  command?: CommandModel;
  children: Map<string, Node>;
}

const SAFE_SEGMENT = /^[A-Za-z0-9-]+$/;

/**
 * The commands as a tree of their path segments. A node can be a command, a group, or both.
 * `nameOf` is the language's identifier form of a segment: two segments with the same one clash.
 * `check` runs on each command before its segments are placed.
 */
export function buildTree(commands: CommandModel[], nameOf: (segment: string) => string, check?: (cmd: CommandModel) => void): Map<string, Node> {
  const top = new Map<string, Node>();
  for (const cmd of commands) {
    check?.(cmd);
    let level = top;
    let node: Node | undefined;
    for (const [i, segment] of cmd.path.entries()) {
      if (!SAFE_SEGMENT.test(segment)) throw new Error(`unsafe command name "${segment}"`);
      for (const other of level.keys()) {
        if (other !== segment && nameOf(other) === nameOf(segment)) {
          throw new Error(`${cmd.path.slice(0, i).join(' ') || 'agentio'}: "${other}" and "${segment}" both become ${nameOf(segment)}`);
        }
      }
      node = level.get(segment) ?? { segment, path: cmd.path.slice(0, i + 1), children: new Map() };
      level.set(segment, node);
      level = node.children;
    }
    node!.command = cmd;
  }
  return top;
}

/** The commands of a node and everything under it. */
export function collect(node: Node): CommandModel[] {
  return [...(node.command ? [node.command] : []), ...[...node.children.values()].flatMap(collect)];
}
