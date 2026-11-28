import { CommandDiagnostic } from "./validation-message.js";

export type RandomSource = () => number;

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"; // 去掉易混字符 i l o u

export const NODE_ID_PREFIX = "node-";

function makePrefixedId(prefix: string, rand: RandomSource = Math.random, len = 6): string {
  let s = "";
  for (let i = 0; i < len; i++) {
    s += ALPHABET[Math.floor(rand() * ALPHABET.length)];
  }
  return prefix + s;
}

function makeUniquePrefixedId(
  prefix: string,
  existing: Set<string>,
  rand: RandomSource = Math.random,
): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    const id = makePrefixedId(prefix, rand);
    if (!existing.has(id)) return id;
  }
  throw new Error(`Cannot allocate a unique ${prefix} identity.`);
}

export function makeUniqueNodeId(existing: Set<string>, rand: RandomSource = Math.random): string {
  return makeUniquePrefixedId(NODE_ID_PREFIX, existing, rand);
}

export function isNodeId(id: string): boolean {
  return /^node-[a-z0-9]{6}$/.test(id);
}

export function invalidNodeIdText(value: unknown): string {
  return `${String(value)} is not a Node id; an id is node- and six characters.`;
}

export function nodeNotFound(id: string): CommandDiagnostic {
  return new CommandDiagnostic(
    `No Node ${id}.`,
    "copy the id from the Node's file, on its id: line",
  );
}
