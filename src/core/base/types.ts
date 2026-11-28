import type { NodeType } from "./node-type.js";

export interface Node {
  id: string;
  /** Canonical direct semantic marker; invalid path-only projections may omit it. */
  type?: NodeType;
  files: string[];
  invalid: boolean;
  invalidReason?: string;
  /** 相对帐根(system root)的路径,如 "goal/找营地"。 */
  path: string;
  name: string;
  file: string;
  body: string;
  children: Node[];
  parent: Node | null;
}
