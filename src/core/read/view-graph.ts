import type { Node } from "../base/types.js";
import { documentHeader } from "../graph/node-catalog.js";
import type { LoadedTent } from "../store/tree.js";

export function viewNodes(tree: LoadedTent): Node[] {
  const nodes: Node[] = [];
  const pending = [...tree.roots].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (node.invalid) continue;
    nodes.push(node);
    for (let i = node.children.length - 1; i >= 0; i--) pending.push(node.children[i]!);
  }
  return nodes;
}

export function viewMeta(node: Node, opening: string) {
  return {
    id: node.id,
    type: node.type!,
    name: node.name,
    parent: node.parent?.id ?? null,
    opening: opening || null,
    files: node.files,
  };
}

export type ViewMeta = ReturnType<typeof viewMeta>;

export function viewBody(raw: string): string {
  return raw.slice(documentHeader(raw).length);
}

export function viewSearch(nodes: readonly ViewMeta[], raws: readonly string[], query: string) {
  const term = query.toLowerCase();
  return nodes.flatMap((meta, index) => {
    for (const value of [viewBody(raws[index]!), meta.name]) {
      const match = value.toLowerCase().indexOf(term);
      if (match < 0) continue;
      const start = Math.max(0, match - 40);
      const end = Math.min(value.length, match + query.length + 60);
      const snippet =
        (start ? "…" : "") +
        value.slice(start, end).replace(/\s+/g, " ").trim() +
        (end < value.length ? "…" : "");
      return [{ id: meta.id, snippet }];
    }
    return [];
  });
}
