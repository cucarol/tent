import { nodeDocumentPath } from "../core/base/paths.js";

export function workspaceReadPaths<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => workspaceReadPaths(item)) as T;
  if (!value || typeof value !== "object") return value;
  const item = { ...value } as Record<string, unknown>;
  const originalPath = typeof item.path === "string" ? item.path : undefined;
  const owner = originalPath?.replace(/^\.tent\//, "");
  // Node summaries carry nodeId and a directory; bare DocumentRefs already name a file.
  const nodeDirectory =
    typeof item.nodeId === "string" ||
    (item.kind !== "node" && typeof item.id === "string" && item.id.startsWith("node-"));
  const nodeOwner = nodeDirectory || item.kind === "node";
  const document =
    owner && nodeDirectory && !originalPath?.startsWith(".tent/") ? nodeDocumentPath(owner) : owner;
  if (owner && nodeOwner) item.path = `.tent/${document}`;
  for (const key of [
    "items",
    "node",
    "nodes",
    "results",
    "readBack",
    "children",
    "from",
    "target",
    "currentReferences",
  ])
    if (key in item) item[key] = workspaceReadPaths(item[key]);
  return item as T;
}
