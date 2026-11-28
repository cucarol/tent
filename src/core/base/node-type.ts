import { CommandDiagnostic } from "./validation-message.js";

export const NODE_TYPES = ["goal", "prompt", "output"] as const;

export type NodeType = (typeof NODE_TYPES)[number];

export function isNodeType(value: unknown): value is NodeType {
  return typeof value === "string" && (NODE_TYPES as readonly string[]).includes(value);
}

export function normalizeOptionalNodeType(value: unknown): NodeType {
  if (!isNodeType(value))
    throw new CommandDiagnostic("--type is goal, prompt or output.", "tent node create --help");
  return value;
}
