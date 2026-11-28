import { rewriteMarkdownDestinations } from "../base/links.js";
import { makeUniqueNodeId } from "../base/id.js";
import type { OpsEnv } from "../graph/ops-context.js";
import { loadNodeCatalog } from "../graph/node-catalog.js";
import { CommandDiagnostic } from "../base/validation-message.js";
import {
  nodeWriteBatchInputSchema,
  writeNodesBatch,
  type NodeWriteBatchInput,
  type NodeWriteBatchResult,
} from "./node-write-batch.js";

export interface NodeDraftStore {
  publish(remaining: NodeWriteBatchInput): Promise<void>;
}
type DraftCreate = NodeWriteBatchInput["items"][number];

function replaceReferences(items: DraftCreate[], ids: ReadonlyMap<string, string>) {
  for (const item of items) {
    if (item.parent) item.parent = ids.get(item.parent) ?? item.parent;
    if (item.body !== undefined)
      item.body = rewriteMarkdownDestinations(item.body, (target) => ids.get(target));
  }
}

export async function writeNodesDraft(
  env: OpsEnv,
  supplied: unknown,
  store: NodeDraftStore,
): Promise<NodeWriteBatchResult> {
  const parsed = nodeWriteBatchInputSchema.parse(supplied);
  const items = parsed.items;
  const catalog = await loadNodeCatalog(env.fs);
  const refs = new Map<string, DraftCreate>();
  const reserved = new Set([
    ...(await env.fs.history.creationOrder()).keys(),
    ...catalog.tree.duplicateIds,
    ...[...catalog.byPath.values()].map((node) => node.nodeId),
  ]);
  const draftIds = new Set<string>();
  for (const item of items) {
    if (refs.has(item.ref)) throw new CommandDiagnostic(`Two entries share @${item.ref}.`);
    refs.set(item.ref, item);
    if (item.id) {
      if (draftIds.has(item.id))
        throw new CommandDiagnostic(`Two entries share the id ${item.id}.`);
      draftIds.add(item.id);
      reserved.add(item.id);
    }
  }
  const saved = new Map<DraftCreate, NodeWriteBatchResult["results"][number]>();
  for (const item of items) {
    if (!item.id) continue;
    const live = catalog.byId.get(item.id);
    if (!live) continue;
    saved.set(item, { nodeId: live.nodeId, path: live.path });
  }
  const eligible = new Map<DraftCreate, boolean>();
  function ready(item: DraftCreate): boolean {
    if (eligible.has(item)) return eligible.get(item)!;
    if (saved.has(item)) return true;
    eligible.set(item, false);
    if (!item.body?.trim()) return false;
    const parent = item.parent;
    const parentReady = !parent
      ? item.type === "goal"
      : parent.startsWith("@")
        ? !!refs.get(parent.slice(1)) && ready(refs.get(parent.slice(1))!)
        : catalog.byId.has(parent);
    eligible.set(item, parentReady);
    return parentReady;
  }
  const selected = items.filter(ready);
  if (!selected.length) return { results: [] };
  const selectedSet = new Set(selected);
  let allocated = false;
  function allocate(item: DraftCreate) {
    if (item.id) return;
    item.id = makeUniqueNodeId(reserved, env.rand);
    reserved.add(item.id);
    allocated = true;
  }
  const links = new Map<string, string>();
  for (const item of selected) {
    allocate(item);
    if (saved.has(item)) continue;
    rewriteMarkdownDestinations(item.body!, (target) => {
      if (!target.startsWith("@")) return;
      const linked = refs.get(target.slice(1));
      if (!linked) throw new CommandDiagnostic(`No entry ${target}.`);
      allocate(linked);
      links.set(target, linked.id!);
      return undefined;
    });
  }
  const savedRefs = new Map([...saved].map(([item, result]) => ["@" + item.ref, result.nodeId]));
  const pending = structuredClone(selected.filter((item) => !saved.has(item)));
  replaceReferences(pending, savedRefs);
  for (const item of pending)
    item.body = rewriteMarkdownDestinations(item.body!, (target) => links.get(target));
  const written = pending.length
    ? await writeNodesBatch(
        env,
        { items: pending },
        allocated ? () => store.publish({ items }) : undefined,
      )
    : { results: [] };
  const resultsById = new Map(written.results.map((result) => [result.nodeId, result]));
  const results = selected.map((item) => saved.get(item) ?? resultsById.get(item.id!)!);
  const completeRefs = new Map(selected.map((item) => [`@${item.ref}`, item.id!]));
  const remaining = structuredClone(items.filter((item) => !selectedSet.has(item)));
  replaceReferences(remaining, completeRefs);
  // Capture has committed. A failed consume retains the ID checkpoint for a safe retry.
  await store.publish({ items: remaining });
  return { ...written, results };
}
