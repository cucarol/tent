import path from "node:path";
import type { LoadedTent } from "../store/tree.js";
import { isUsableNode } from "../store/tree.js";
import type { Node } from "../base/types.js";
import { selectStopCoverage, type StopCoverageIndex } from "../return/stop-coverage.js";
import { documentHeader } from "../graph/node-catalog.js";
import { nodeOpening } from "./node-opening.js";
import { nodeNotFound } from "../base/id.js";

export type LoadedNode = {
  nodeId: string;
  name: string;
  path: string;
  type?: string;
  opening?: string;
};

type ReadFile = (file: string) => Promise<string>;

async function loaded(node: Node, systemRoot: string, readFile: ReadFile): Promise<LoadedNode> {
  const raw = await readFile(node.file);
  const opening = nodeOpening(raw.slice(documentHeader(raw).length));
  return {
    nodeId: node.id,
    name: node.name,
    type: node.type,
    path: path.resolve(systemRoot, node.file),
    ...(opening ? { opening } : {}),
  };
}

export function nodesAbove(nearest: readonly Node[], seen = new Set<string>()) {
  const nodes: Node[] = [];
  const add = (node: Node) => {
    if (seen.has(node.id) || !isUsableNode(node)) return;
    seen.add(node.id);
    nodes.push(node);
  };
  let level = [...nearest];
  const visited = new Set<Node>();
  while (level.length) {
    const next: Node[] = [];
    for (const goal of level) {
      if (visited.has(goal)) continue;
      visited.add(goal);
      add(goal);
      for (const child of goal.children) if (child.type === "prompt") add(child);
      if (goal.parent) next.push(goal.parent);
    }
    level = next;
  }
  return nodes;
}

export function nodesAboveCovering(covering: readonly Node[], seen?: Set<string>) {
  const nearest = covering.flatMap((node) => {
    const goal = node.type === "goal" ? node : node.parent;
    return goal ? [goal] : [];
  });
  return nodesAbove(nearest, seen);
}

export async function selectLoadFiles(
  tree: LoadedTent,
  index: StopCoverageIndex,
  systemRoot: string,
  files: readonly string[],
  readFile: ReadFile,
) {
  const covering = selectStopCoverage(index, files, "all").map((node) =>
    tree.byId.get(node.nodeId)!,
  );
  const seen = new Set(covering.map((node) => node.id));
  const ancestors = covering.length ? nodesAboveCovering(covering, seen) : nodesAbove(tree.roots);
  const [loadedCovering, loadedAbove] = await Promise.all([
    Promise.all(covering.map((node) => loaded(node, systemRoot, readFile))),
    Promise.all(ancestors.map((node) => loaded(node, systemRoot, readFile))),
  ]);
  return { covering: loadedCovering, above: loadedAbove };
}

export async function selectLoadNode(
  tree: LoadedTent,
  systemRoot: string,
  id: string,
  readFile: ReadFile,
) {
  const node = tree.byId.get(id);
  if (!node || !isUsableNode(node)) throw nodeNotFound(id);
  const under = node.children.filter(isUsableNode);
  const ancestors = nodesAbove(
    node.parent ? [node.parent] : [],
    new Set([id, ...under.map((child) => child.id)]),
  );
  const [loadedNode, loadedUnder, loadedAbove] = await Promise.all([
    loaded(node, systemRoot, readFile),
    Promise.all(under.map((child) => loaded(child, systemRoot, readFile))),
    Promise.all(ancestors.map((parent) => loaded(parent, systemRoot, readFile))),
  ]);
  return { node: loadedNode, under: loadedUnder, above: loadedAbove };
}

function line(node: LoadedNode): string {
  return (
    node.name + " (" + node.type + "): " + node.path + (node.opening ? " — " + node.opening : "")
  );
}

function block(heading: string, nodes: readonly LoadedNode[]) {
  return nodes.length ? [heading + "\n" + nodes.map((node) => "- " + line(node)).join("\n")] : [];
}

export function formatLoadFiles(
  files: readonly string[],
  result: Awaited<ReturnType<typeof selectLoadFiles>>,
) {
  const names = files.join(", ");
  return [
    ...(result.covering.length
      ? block("These Tent Nodes cover " + names + ":", result.covering)
      : ["No Tent Node covers " + names + "."]),
    ...block("Above them, nearest first:", result.above),
  ].join("\n\n");
}

export function formatLoadNode(result: Awaited<ReturnType<typeof selectLoadNode>>) {
  return [
    line(result.node),
    ...block("Under it:", result.under),
    ...block("Above it, nearest first:", result.above),
  ].join("\n\n");
}
