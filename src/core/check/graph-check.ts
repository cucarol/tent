import { loadNodeCatalog, type NodeCatalog } from "../graph/node-catalog.js";
import { nodeLinkIds } from "../base/links.js";
import { parseFrontmatter } from "../base/frontmatter.js";
import { materialLocator, MissingMaterialError } from "../base/material.js";
import { markdownMaterialHeading } from "../base/material-section.js";
import { dirName } from "../store/tree.js";
import type { FsAdapter } from "../store/adapter.js";

export type GraphCheckIssue =
  | { kind: "unresolved-link"; path: string; target: string; reason: string }
  | {
      kind: "missing-material-file" | "missing-material-section";
      path: string;
      file: string;
      index: number;
      reason: string;
    };

export type GraphCheckResult = {
  documents: number;
  issues: GraphCheckIssue[];
  errors: { path: string; reason: string }[];
};

export function checkGraph(fs: FsAdapter, workspaceRoot: string, catalog?: NodeCatalog) {
  return check(fs, workspaceRoot, undefined, catalog);
}

export function checkSelectedNodes(
  fs: FsAdapter,
  workspaceRoot: string,
  paths: readonly string[],
  catalog?: NodeCatalog,
) {
  return check(fs, workspaceRoot, new Set(paths), catalog);
}

async function check(
  fs: FsAdapter,
  workspaceRoot: string,
  selected?: ReadonlySet<string>,
  observed?: NodeCatalog,
): Promise<GraphCheckResult> {
  return fs.observationScope(async () => {
    const { tree } = observed ?? (await loadNodeCatalog(fs));
    const files = [...tree.files];

    const result: GraphCheckResult = { documents: 0, issues: [], errors: [] };
    for (const path of files.sort()) {
      if (selected && !selected.has(path)) continue;
      result.documents++;
      try {
        const invalid = tree.problems.get(path);
        if (invalid) throw new Error(invalid);
        const raw = await fs.readFile(path);
        const { body } = parseFrontmatter(raw);
        for (const target of nodeLinkIds(body))
          if (!tree.byId.has(target))
            result.issues.push({
              kind: "unresolved-link",
              path,
              target,
              reason: `links to ${target}, which no Node has`,
            });
        for (const [index, file] of tree.byPath.get(dirName(path))!.files.entries()) {
          try {
            await fs.observeMaterial(file, workspaceRoot);
          } catch (error) {
            const kind =
              !(error instanceof MissingMaterialError) &&
              markdownMaterialHeading(materialLocator(file)) !== undefined
                ? "missing-material-section"
                : "missing-material-file";
            result.issues.push({ kind, path, file, index, reason: (error as Error).message });
          }
        }
      } catch (error) {
        result.errors.push({ path, reason: (error as Error).message });
      }
    }
    return result;
  });
}
