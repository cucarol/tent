import * as z from "zod/v4";
import { NODE_FRONTMATTER_KEY_ORDER, serializeFrontmatter } from "../base/frontmatter.js";
import { invalidNodeIdText, isNodeId, makeUniqueNodeId } from "../base/id.js";
import { filesSchema, validateMaterialAddresses } from "../base/material.js";
import { loadNodeCatalog } from "../graph/node-catalog.js";
import { CommandDiagnostic } from "../base/validation-message.js";
import { normalizeOptionalNodeType, type NodeType } from "../base/node-type.js";
import type { OpsEnv } from "../graph/ops-context.js";
import { nodeDocumentPath } from "../base/paths.js";
import { validateNodeName } from "../store/scaffold.js";
import { rewriteMarkdownDestinations } from "../base/links.js";
import { assertNodePlacement, nodeDirectoryOccupied } from "../graph/ops.js";
const requiredString = (field: string) =>
  z.string({ error: (issue) => (issue.input === undefined ? `${field} is required` : undefined) });
const localRef = requiredString("ref").regex(/^[A-Za-z][A-Za-z0-9_-]*$/);
const nodeId = requiredString("nodeId").refine(isNodeId, {
  error: (issue) => invalidNodeIdText(issue.input),
});
const createItem = z.strictObject({
  ref: localRef,
  id: nodeId.optional(),
  parent: z
    .union([nodeId, z.string().regex(/^@[A-Za-z][A-Za-z0-9_-]*$/)])
    .nullable()
    .optional(),
  name: requiredString("name"),
  type: requiredString("type"),
  body: z.string().optional(),
  files: filesSchema.optional(),
});
export const nodeWriteBatchInputSchema = z.strictObject({ items: z.array(createItem).min(1) });
export type NodeWriteBatchInput = z.infer<typeof nodeWriteBatchInputSchema>;
export type NodeWriteBatchResult = {
  results: { nodeId: string; path: string }[];
  commit?: string;
};
type PlannedNode = { nodeId: string; path: string; raw: string };

export function validateBatchItemName(ref: string, name: string): string {
  try {
    return validateNodeName(name);
  } catch (error) {
    const message = `Entry @${ref}: ${(error as Error).message}`;
    if (error instanceof CommandDiagnostic) throw new CommandDiagnostic(message, error.next);
    throw new Error(message);
  }
}

export async function writeNodesBatch(
  env: OpsEnv,
  input: NodeWriteBatchInput,
  beforeWrite?: () => Promise<void>,
): Promise<NodeWriteBatchResult> {
  const { items } = nodeWriteBatchInputSchema.parse(input),
    fs = env.fs;
  const catalog = await loadNodeCatalog(fs);
  const ids = new Set([
    ...(await fs.history.creationOrder()).keys(),
    ...catalog.tree.duplicateIds,
    ...[...catalog.byPath.values()].map((n) => n.nodeId),
  ]);
  const creates = new Map<
    string,
    { item: z.infer<typeof createItem>; nodeId: string; type: NodeType; path?: string }
  >();
  for (const item of items) {
    if (creates.has(item.ref)) throw new CommandDiagnostic(`Two entries share @${item.ref}.`);
    const id = item.id ?? makeUniqueNodeId(ids, env.rand);
    if (ids.has(id))
      throw new CommandDiagnostic(`${id} already exists.`, {
        args: ["tent", "load", id],
        inWorkspace: true,
      });
    ids.add(id);
    creates.set(item.ref, { item, nodeId: id, type: normalizeOptionalNodeType(item.type) });
  }
  const visiting = new Set<string>();
  const createdPaths = new Set<string>();
  const plannedOrder: string[] = [];
  let hasTop = catalog.tree.roots.length > 0;
  async function locate(ref: string): Promise<string> {
    const entry = creates.get(ref);
    if (!entry) throw new CommandDiagnostic(`No entry @${ref}.`);
    if (entry.path !== undefined) return entry.path;
    if (visiting.has(ref)) throw new CommandDiagnostic(`@${ref} is its own ancestor.`);
    visiting.add(ref);
    const parent = entry.item.parent;
    let parentPath = "";
    let parentType: string | undefined;
    if (parent?.startsWith("@")) {
      parentPath = await locate(parent.slice(1));
      parentType = creates.get(parent.slice(1))!.type;
    } else if (parent) {
      const node = catalog.byId.get(parent);
      if (!node) throw new CommandDiagnostic(`No Node ${parent} to put it under.`);
      parentPath = node.path;
      parentType = node.type;
    }
    const name = validateBatchItemName(ref, entry.item.name);
    assertNodePlacement(entry.type, { type: parentType }, !!parent, hasTop);
    if (!parent) hasTop = true;
    const path = parentPath ? parentPath + "/" + name : name;
    const key = process.platform === "win32" ? path.toLowerCase() : path;
    if (createdPaths.has(key) || (await nodeDirectoryOccupied(fs, path)))
      throw new CommandDiagnostic(
        `${path} is already there; Tent never replaces a file.`,
        "give the Node another name",
      );
    createdPaths.add(key);
    entry.path = path;
    plannedOrder.push(ref);
    visiting.delete(ref);
    return path;
  }
  for (const ref of creates.keys()) await locate(ref);
  const planned: PlannedNode[] = [];
  for (const ref of plannedOrder) {
    const item = creates.get(ref)!.item;
    const entry = creates.get(ref)!,
      path = entry.path!;
    const files = item.files ?? [];
    validateMaterialAddresses(files);
    const data = {
      id: entry.nodeId,
      type: entry.type,
      ...(files.length ? { files } : {}),
    };
    const body = rewriteMarkdownDestinations(item.body ?? "", (target) => {
      if (!target.startsWith("@")) return;
      const linked = creates.get(target.slice(1));
      if (!linked) throw new CommandDiagnostic(`No entry ${target}.`);
      return linked.nodeId;
    });
    planned.push({
      nodeId: entry.nodeId,
      path,
      raw: serializeFrontmatter(data, body, NODE_FRONTMATTER_KEY_ORDER),
    });
  }
  await beforeWrite?.();
  for (const node of planned) await fs.createFile(nodeDocumentPath(node.path), node.raw);
  const captured = await fs.history.capture(
    planned.map((n) => ({ path: nodeDocumentPath(n.path), raw: n.raw })),
    { operation: "node.write-many" },
  );
  return {
    results: items.map(({ ref }) => ({
      nodeId: creates.get(ref)!.nodeId,
      path: creates.get(ref)!.path!,
    })),
    ...(captured.commit ? { commit: captured.commit } : {}),
  };
}
