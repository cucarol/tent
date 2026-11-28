import path from "node:path";
import type { NodeCatalog } from "../graph/node-catalog.js";
import { materialCoverage } from "../base/material-coverage.js";
import {
  normalizedMaterialWorkspacePath,
  normalizedMaterialCoverageContains,
  type MaterialCoverage,
} from "../base/material-coverage-match.js";
import { materialLocator } from "../base/material.js";
import { markdownMaterialHeading } from "../base/material-section.js";
import { isUsableNode } from "../store/tree.js";
import { sectionKey } from "./section-fingerprint.js";

export type StopNodePointer = { nodeId: string; name: string; path: string; type?: string };
export type StopCoverageMaterial =
  | { kind: "file"; path: string; heading?: string }
  | { kind: "directory" | "prefix"; prefix: string };
export type StopCoverageIndex = {
  nodes: Array<StopNodePointer & { materials: StopCoverageMaterial[] }>;
};
export type StopNodeProblem = { path: string; problem: string };
const compare = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
const fileKey = (value: string) => (process.platform === "win32" ? value.toLowerCase() : value);

export function buildStopCoverageIndex(
  catalog: NodeCatalog,
  systemRoot: string,
): StopCoverageIndex {
  const nodes = [];
  const pending = [...catalog.tree.roots].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (!isUsableNode(node)) continue;
    pending.push(...[...node.children].reverse());
    const materials = new Map<string, StopCoverageMaterial>();
    for (const address of node.files) {
      const coverage = materialCoverage(address);
      if (!coverage) continue;
      let material: StopCoverageMaterial;
      if (coverage.kind === "file") {
        const heading = markdownMaterialHeading(materialLocator(address));
        material = {
          kind: "file",
          path: coverage.prefix,
          ...(heading === undefined ? {} : { heading }),
        };
      } else material = { kind: coverage.kind, prefix: coverage.prefix };
      materials.set(JSON.stringify(material), material);
    }
    nodes.push({
      nodeId: node.id,
      name: node.name,
      path: path.resolve(systemRoot, node.file),
      type: node.type,
      materials: [...materials.values()],
    });
  }
  return { nodes };
}

export function stopCoverageSections(
  index: StopCoverageIndex,
  changedFiles: readonly string[],
): Map<string, { path: string; heading: string }> {
  const changed = new Set(changedFiles.map(fileKey));
  const sections = new Map<string, { path: string; heading: string }>();
  for (const node of index.nodes)
    for (const material of node.materials)
      if (
        material.kind === "file" &&
        material.heading !== undefined &&
        changed.has(fileKey(material.path))
      )
        sections.set(sectionKey(material.path, material.heading), {
          path: material.path,
          heading: material.heading,
        });
  return sections;
}

export function selectStopCoverage(
  index: StopCoverageIndex,
  changedFiles: readonly string[],
  changedSectionKeys: ReadonlySet<string> | "all" = new Set(),
): StopNodePointer[] {
  const byFile = stopCoverageByFile(index, changedFiles, changedSectionKeys);
  return stopCoveragePointers(
    index,
    [...byFile.values()].flatMap((nodes) => nodes.map((node) => node.nodeId)),
  );
}

export function stopCoveragePointers(
  index: StopCoverageIndex,
  nodeIds: readonly string[],
): StopNodePointer[] {
  const covering = new Set(nodeIds);
  return index.nodes
    .filter((node) => covering.has(node.nodeId))
    .map(({ nodeId, name, path, type }) => ({ nodeId, name, path, ...(type ? { type } : {}) }));
}

export function stopCoverageByFile(
  index: StopCoverageIndex,
  changedFiles: readonly string[],
  changedSectionKeys: ReadonlySet<string> | "all",
): Map<string, StopNodePointer[]> {
  const selected = new Map<string, StopNodePointer[]>();
  if (!changedFiles.length) return selected;
  const prepared = index.nodes.map((node) => ({
    node,
    materials: node.materials.flatMap((material) => {
      if (
        material.kind === "file" &&
        material.heading !== undefined &&
        changedSectionKeys !== "all" &&
        !changedSectionKeys.has(sectionKey(material.path, material.heading))
      )
        return [];
      const coverage: MaterialCoverage = {
        kind: material.kind,
        prefix: fileKey(material.kind === "file" ? material.path : material.prefix),
      };
      return [{ coverage, rank: material.kind === "file" ? Infinity : material.prefix.length }];
    }),
  }));
  for (const filename of changedFiles) {
    const normalized = normalizedMaterialWorkspacePath(filename);
    if (normalized === undefined) continue;
    let best = -1;
    let matches: StopNodePointer[] = [];
    for (const { node, materials } of prepared) {
      let rank = -1;
      for (const material of materials)
        if (
          material.rank > rank &&
          normalizedMaterialCoverageContains(material.coverage, normalized)
        )
          rank = material.rank;
      if (rank < 0 || rank < best) continue;
      if (rank > best) {
        best = rank;
        matches = [];
      }
      matches.push(node);
    }
    selected.set(filename, matches);
  }
  return selected;
}

export function formatStopProblems(problems: readonly StopNodeProblem[]): string {
  if (!problems.length) return "";
  return (
    "These Tent files have problems:\n" +
    [...problems]
      .sort((a, b) => compare(a.path, b.path) || compare(a.problem, b.problem))
      .map((item) => `- ${item.path}: ${item.problem}`)
      .join("\n")
  );
}
