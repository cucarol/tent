import { comparePaths, isTestSource } from "../base/source-kind.js";
import { isTentWorkspacePath } from "../base/material-coverage.js";
import { validateNodeName } from "../store/scaffold.js";
import type { NodeWriteBatchInput } from "../write/node-write-batch.js";
import { draftWorkspaceParts, PART_SIZE } from "./workspace-draft-groups.js";
import { eligibleDraftHistory } from "./workspace-draft-text.js";
import { checkModuleMap, type ModuleMapCommit, type ModuleMapNode } from "./module-map.js";
import { CommandDiagnostic } from "../base/validation-message.js";

export type WorkspaceScanRepository = {
  head: string | null;
  trackedFiles: string[];
  commits: ModuleMapCommit[];
};

export function draftWorkspaceModules(repository: WorkspaceScanRepository) {
  const files = [
    ...new Set(repository.trackedFiles.filter((file) => !isTentWorkspacePath(file))),
  ].sort(comparePaths);
  const names = new Set<string>();
  const nameOf = (value: string) => {
    let base =
      value
        .replace(/[<>:"/\\|?*\x00-\x1f\x7f\u2028\u2029]/g, " ")
        .replace(/^[. ]+|[. ]+$/g, "")
        .slice(0, 170)
        .trim() || "Part";
    try {
      validateNodeName(base);
    } catch {
      base = "Part " + base;
    }
    let name = base;
    for (let n = 2; names.has(name.toLowerCase()); n++) name = base + " " + n;
    names.add(name.toLowerCase());
    return name;
  };
  const history = eligibleDraftHistory(repository.commits);
  const { units, undivided } = draftWorkspaceParts(files, history);
  units.sort((a, b) => comparePaths(a.name, b.name));
  if (!units.length)
    throw new CommandDiagnostic(
      "Git tracks no files here, so there is nothing to map.",
      "git add the project's files, then tent scan --draft <file>",
    );
  const nodes: ModuleMapNode[] = [];
  const undividedRefs = new Set<string>();
  const batch: NodeWriteBatchInput = {
    items: units.map((unit, index) => {
      const ref = "m" + (index + 1);
      if (undivided.has(unit)) undividedRefs.add(ref);
      const name = nameOf(unit.name);
      const addresses = unit.materials.map(
        (material) =>
          material.path.split("/").map(encodeURIComponent).join("/") +
          (material.kind === "directory" ? "/" : material.kind === "prefix" ? "*" : ""),
      );
      nodes.push({
        id: ref,
        name,
        path: unit.name,
        body: "",
        type: "output",
        materials: unit.materials,
      });
      return {
        ref,
        name,
        type: "output",
        body: "",
        files: addresses,
      };
    }),
  };
  const check = checkModuleMap({ trackedFiles: files, nodes, commits: history });
  const parts = check.partFacts.map(({ id, path, name, files, productionFiles, textFiles }) => ({
    ref: id,
    path,
    name,
    files,
    tests: files.filter(isTestSource),
    productionFiles,
    textFiles,
  }));
  const warnings = parts
    .filter((part) => undividedRefs.has(part.ref) && part.textFiles > PART_SIZE)
    .map(
      (part) =>
        "Large part with no split Tent can see: " + part.path + " (" + part.textFiles + " files).",
    );
  return {
    batch,
    nodes,
    warnings,
    summary: {
      parts,
      guidanceFiles: files
        .filter((file) =>
          /(^|\/)(README(?:\.[^/]+)?|AGENTS\.md|CONTRIBUTING(?:\.[^/]+)?)$/i.test(file),
        )
        .sort(
          (a, b) => Number(!/^readme/i.test(a)) - Number(!/^readme/i.test(b)) || comparePaths(a, b),
        ),
      warnings,
      issues: check.issues.filter((issue) => issue.code === "map.uncovered"),
      inspectionErrors: [] as Array<{ node: string; reason: string }>,
      trackedFiles: files.length,
      historyCommits: history.length,
      head: repository.head,
      history,
    },
  };
}

export type WorkspaceDraftSummary = ReturnType<typeof draftWorkspaceModules>["summary"];
export {
  formatWorkspaceDraft,
  workspaceDraftReportPath,
  workspaceDraftExitCode,
} from "./workspace-draft-receipt.js";
