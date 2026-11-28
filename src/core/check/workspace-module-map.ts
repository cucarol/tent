import type { LoadedTent } from "../store/tree.js";
import { isUsableNode } from "../store/tree.js";
import { materialCoverage } from "../base/material-coverage.js";
import type { FsAdapter } from "../store/adapter.js";
import { parseFrontmatter } from "../base/frontmatter.js";
import { allowsModuleMapRule, checkModuleMap } from "./module-map.js";
import type { WorkspaceScanRepository } from "./workspace-draft.js";

export async function checkWorkspaceModules(
  tent: LoadedTent,
  repository: WorkspaceScanRepository,
  fs: Pick<FsAdapter, "readFile">,
) {
  const nodes = [...tent.byId.values()].filter(isUsableNode).map((node) => ({
    id: node.id,
    path: node.file,
    name: node.name,
    body: node.body,
    type: node.type,
    materials: node.files.flatMap((address) => {
      const coverage = materialCoverage(address);
      return coverage
        ? [
            {
              kind: coverage.kind,
              path: coverage.kind === "directory" ? coverage.prefix.slice(0, -1) : coverage.prefix,
            },
          ]
        : [];
    }),
  }));
  const checked = checkModuleMap({ ...repository, nodes });
  const issues: typeof checked.issues = [];
  for (const issue of checked.issues) {
    if (issue.code === "part.oversized") {
      const { body } = parseFrontmatter(await fs.readFile(issue.object));
      if (allowsModuleMapRule(body, issue.code)) continue;
    }
    issues.push(issue);
  }
  return { head: repository.head, ...checked, issues };
}

export type WorkspaceModuleMapResult = Awaited<ReturnType<typeof checkWorkspaceModules>>;

export function formatWorkspaceModules(result: WorkspaceModuleMapResult) {
  return result.issues
    .map(
      (issue) =>
        issue.code +
        " " +
        JSON.stringify(issue.object) +
        "\n  facts: " +
        JSON.stringify(issue.facts) +
        "\n  fix: " +
        issue.fix +
        "\n",
    )
    .join("");
}
