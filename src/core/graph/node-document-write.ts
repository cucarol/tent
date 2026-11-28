import { parseFrontmatter } from "../base/frontmatter.js";

export class NodeWriteError extends Error {
  constructor(
    readonly code: "INVALID_EDIT" | "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "NodeWriteError";
  }
}

export function assertNodeEdit(previousRaw: string, raw: string): void {
  if (parseFrontmatter(raw).data.id !== parseFrontmatter(previousRaw).data.id)
    throw new NodeWriteError("INVALID_EDIT", "A Node's id cannot change.");
}
