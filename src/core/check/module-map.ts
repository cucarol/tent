import path from "node:path";
import { comparePaths, isGeneratedSource } from "../base/source-kind.js";
import { isTentWorkspacePath, materialCoverageContains } from "../base/material-coverage.js";
import { isModuleProductionSource, isPartTextSource } from "../base/source-kind.js";

import { dividePart, PART_LIMIT, PART_SIZE } from "./workspace-draft-groups.js";

export const MODULE_MAP_HISTORY_LIMIT = 300;

export type ModuleMapCode = "map.uncovered" | "part.oversized";
export type ModuleMapMaterial = {
  path: string;
  kind: "file" | "directory" | "prefix";
};
/** Valid, active Nodes; parentId names the nearest module ancestor, if any. */
export type ModuleMapNode = {
  id: string;
  path: string;
  name: string;
  type?: string;
  body: string;
  materials: readonly ModuleMapMaterial[];
};
export type ModuleMapIssue = {
  code: ModuleMapCode;
  object: string;
  facts: Record<string, unknown>;
  fix: string;
};
export type ModuleMapModuleFacts = {
  id: string;
  path: string;
  name: string;
  files: string[];
  productionFiles: number;
  textFiles: number;
  generatedFiles: number;
};
export type ModuleMapCommit = { commit: string; files: string[]; changedFiles: number };
export type ModuleMapInput = {
  trackedFiles: readonly string[];
  nodes: readonly ModuleMapNode[];
  /** Observed text paths; path classes suffice for callers that supply no filesystem facts. */
  textFiles?: readonly string[];
  commits?: readonly ModuleMapCommit[];
};

const ordered = (items: Iterable<string>) => [...new Set(items)].sort(comparePaths);
export { isModuleProductionSource };
const production = isModuleProductionSource;

function coverage(material: ModuleMapMaterial) {
  return {
    kind: material.kind,
    prefix: material.kind === "directory" ? material.path + "/" : material.path,
  };
}

function specificity(material: ModuleMapMaterial): number {
  return material.kind === "file" ? Infinity : coverage(material).prefix.length;
}

export const allowsModuleMapRule = (body: string, code: ModuleMapCode) =>
  body.split(/\r?\n/).some((line) => line.trim() === "allow:" + code);

export function checkModuleMap(input: ModuleMapInput) {
  const trackedFiles = ordered(input.trackedFiles.filter((file) => !isTentWorkspacePath(file)));
  const textFiles = new Set(input.textFiles ?? trackedFiles.filter(isPartTextSource));
  const readable = (file: string) => textFiles.has(file);
  const nodes = [...input.nodes].sort(
    (a, b) => comparePaths(a.path, b.path) || comparePaths(a.id, b.id),
  );
  const modules = nodes.filter((node) => node.materials.length > 0);
  const ownership = modules.flatMap((node) =>
    node.materials.map((material) => ({
      node,
      coverage: coverage(material),
      rank: specificity(material),
    })),
  );
  const members = new Map(modules.map((node) => [node.id, [] as string[]]));
  const uncovered = new Map<string, string[]>();
  for (const file of trackedFiles) {
    let rank = -1;
    const matches = new Set<string>();
    for (const owner of ownership) {
      if (owner.rank < rank || !materialCoverageContains(owner.coverage, file)) continue;
      if (owner.rank > rank) matches.clear();
      rank = owner.rank;
      matches.add(owner.node.id);
    }
    for (const id of matches) members.get(id)!.push(file);
    if (!matches.size) {
      const directory = path.posix.dirname(file);
      const files = uncovered.get(directory) ?? [];
      files.push(file);
      uncovered.set(directory, files);
    }
  }
  const outputs = modules.filter((node) => node.type === "output");
  const moduleFacts: ModuleMapModuleFacts[] = outputs.map((node) => {
    const files = members.get(node.id)!;
    return {
      id: node.id,
      path: node.path,
      name: node.name,
      files,
      productionFiles: files.filter(production).length,
      textFiles: files.filter(readable).length,
      generatedFiles: files.filter(isGeneratedSource).length,
    };
  });
  const factsById = new Map(moduleFacts.map((facts) => [facts.id, facts]));
  const outputsWithFiles = moduleFacts.filter(({ files }) => files.length > 0).length;
  const issues: ModuleMapIssue[] = [];
  for (const [directory, files] of [...uncovered].sort(([a], [b]) => comparePaths(a, b)))
    issues.push({
      code: "map.uncovered",
      object: directory,
      facts: { directory, count: files.length, files },
      fix: "No Node covers these files. List them, their directory or a file-name prefix in the files of the output they belong to, or add an output.",
    });

  for (const node of outputs) {
    const facts = factsById.get(node.id)!;
    if (
      facts.textFiles <= PART_SIZE ||
      outputsWithFiles >= PART_LIMIT ||
      allowsModuleMapRule(node.body, "part.oversized")
    )
      continue;
    const directories = new Set(
      facts.files.filter(readable).map((file) => path.posix.dirname(file)),
    );
    let common = [...directories][0] ?? ".";
    while (
      common !== "." &&
      [...directories].some((dir) => dir !== common && !dir.startsWith(common + "/"))
    )
      common = path.posix.dirname(common);
    const scoped = facts.files.filter((file) => common === "." || file.startsWith(common + "/"));
    const groups = dividePart(common, scoped, input.commits ?? [], readable);
    const splitCount =
      groups.dirs.size +
      groups.groups.length +
      Number(groups.remainder.length > 0 || scoped.length < facts.files.length);
    if (outputsWithFiles + Math.max(1, splitCount - 1) > PART_LIMIT) continue;
    const candidates = [...groups.dirs]
      .map(([path, files]) => ({ path: path + "/", files: files.length }))
      .concat(groups.groups.map((group) => ({ path: group.name, files: group.files.length })));
    issues.push({
      code: "part.oversized",
      object: node.path,
      facts: { nodeIds: [node.id], textFiles: facts.textFiles, groups: candidates },
      fix: candidates.length
        ? "Split this output along the listed groups."
        : "Split this output along the units the project uses, or add allow:part.oversized.",
    });
  }

  const codes: ModuleMapCode[] = ["map.uncovered", "part.oversized"];
  issues.sort(
    (a, b) =>
      codes.indexOf(a.code) - codes.indexOf(b.code) ||
      comparePaths(a.object, b.object) ||
      comparePaths(JSON.stringify(a.facts), JSON.stringify(b.facts)),
  );
  return {
    issues,
    partFacts: moduleFacts,
    trackedFiles: trackedFiles.length,
  };
}
