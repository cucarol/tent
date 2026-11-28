import type { FsAdapter } from "../core/store/adapter.js";
import { checkSelectedNodes } from "../core/check/graph-check.js";
import type { GraphCheckResult } from "../core/check/graph-check.js";
import type { NodeWriteProblem } from "../core/check/node-write-problems.js";
import type { NodeCatalog } from "../core/graph/node-catalog.js";

export async function checkNodeWriteProblems(
  fs: FsAdapter,
  workspaceRoot: string,
  paths: readonly string[],
  catalog?: NodeCatalog,
): Promise<NodeWriteProblem[]> {
  const selected = [...new Set(paths)];
  if (!selected.length) return [];
  let checked: GraphCheckResult;
  try {
    checked = await checkSelectedNodes(fs, workspaceRoot, selected, catalog);
  } catch (cause) {
    // Diagnostics are advisory after the save has succeeded. Keep an observation
    // failure attached to its written documents instead of reporting a failed save.
    const reason = cause instanceof Error ? cause.message : String(cause);
    return selected.map((file) => ({ category: "error", path: `.tent/${file}`, reason }));
  }
  return [
    ...checked.issues.map((issue) => ({
      ...issue,
      category: "issue" as const,
      path: `.tent/${issue.path}`,
    })),
    ...checked.errors.map((error) => ({
      ...error,
      category: "error" as const,
      path: `.tent/${error.path}`,
    })),
  ];
}
