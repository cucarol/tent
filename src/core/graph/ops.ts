import { isNodeCreateTemporary } from "../base/paths.js";
import type { FsAdapter } from "../store/adapter.js";
import type { Node } from "../base/types.js";
import { validateMaterialAddresses } from "../base/material.js";
import { loadTent, join, nodeDocumentPath, LoadedTent } from "../store/tree.js";
import { invalidNodeIdText, isNodeId, makeUniqueNodeId, nodeNotFound } from "../base/id.js";
import { CommandDiagnostic } from "../base/validation-message.js";
import { NODE_FRONTMATTER_KEY_ORDER, serializeFrontmatter } from "../base/frontmatter.js";
import { normalizeOptionalNodeType, type NodeType } from "../base/node-type.js";
import { validateNodeName } from "../store/scaffold.js";
import type { OpsEnv } from "./ops-context.js";

export type { OpsEnv } from "./ops-context.js";

export type NewNodeInput = {
  id?: string;
  name: string;
  /** Validated as goal, prompt or output. */
  type: string;
  body?: string;
  files?: string[];
} & ({ parentPath: string; parentId?: never } | { parentId: string | null; parentPath?: never });

export async function createNode(env: OpsEnv, input: NewNodeInput): Promise<string> {
  const files = input.files ?? [];
  validateMaterialAddresses(files);
  const tent = await loadTent(env.fs);
  const parentPath =
    input.parentId === undefined
      ? input.parentPath
      : input.parentId === null
        ? ""
        : requireNodeById(tent, input.parentId).path;
  const name = validateNodeName(input.name);
  const type = normalizeOptionalNodeType(input.type);
  const parent = parentPath ? tent.byPath.get(parentPath) : undefined;
  assertNodePlacement(
    type,
    parent?.invalid ? undefined : parent,
    !!parentPath,
    tent.roots.length > 0,
    true,
  );
  const history = await env.fs.history.creationOrder();
  const currentIds = new Set([
    ...tent.duplicateIds,
    ...[...tent.byPath.values()].map((node) => node.id),
  ]);
  const id = input.id ?? makeUniqueNodeId(new Set([...history.keys(), ...currentIds]), env.rand);
  if (!isNodeId(id)) throw new CommandDiagnostic(invalidNodeIdText(id));
  if (currentIds.has(id))
    throw new CommandDiagnostic(`${id} already exists.`, {
      args: ["tent", "load", id],
      inWorkspace: true,
    });
  if (history.has(id))
    throw new CommandDiagnostic(
      `${id} was the id of a Node that has been deleted; an id is used once.`,
      {
        args: ["tent", "node", "history", id],
        inWorkspace: true,
        before: "leave out --id, or see that Node with ",
      },
    );
  const path = join(parentPath, name);
  const fm = { id, type, ...(files.length ? { files } : {}) };
  const documentPath = nodeDocumentPath(path);
  const content = serializeFrontmatter(fm, input.body ?? "", NODE_FRONTMATTER_KEY_ORDER);
  if (await nodeDirectoryOccupied(env.fs, path)) {
    const current = tent.byPath.get(path);
    if (current)
      throw new CommandDiagnostic(
        `${JSON.stringify(name)} is already the name of ${current.id} under this goal.`,
        "edit that Node, or give this one another name",
      );
    throw new CommandDiagnostic(
      `${path} is already there; Tent never replaces a file.`,
      "give the Node another name",
    );
  }
  await env.fs.createFile(documentPath, content);
  await env.fs.history.capture([{ path: documentPath, raw: content }], {
    operation: "node.create",
  });
  return id;
}

/** An interrupted create may leave a directory and an unpublished temporary file. */
export async function nodeDirectoryOccupied(fs: FsAdapter, path: string): Promise<boolean> {
  if (!(await fs.exists(path))) return false;
  try {
    const entries = await fs.listDir(path);
    return entries.some((entry) => entry.isDir || !isNodeCreateTemporary(entry.name));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTDIR") return true;
    if (code === "ENOENT") return false;
    throw error;
  }
}

function requireNodeById(tent: LoadedTent, nodeId: string): Node {
  if (tent.duplicateIds.has(nodeId)) {
    throw new Error(
      `Duplicate node id '${nodeId}' found; give independent Nodes unique ids before using this id.`,
    );
  }
  const node = tent.byId.get(nodeId);
  if (!node) throw nodeNotFound(nodeId);
  return node;
}

export function assertNodePlacement(
  type: NodeType,
  parent: { type?: string } | undefined,
  hasParent: boolean,
  hasTop: boolean,
  direct = false,
): void {
  if (hasParent) {
    if (!parent?.type) throw new Error("Only a goal may have child Nodes");
    if (parent.type !== "goal")
      throw new CommandDiagnostic(
        `Only a goal has Nodes under it; the parent given is a ${parent.type}.`,
        direct ? "pass the goal it belongs under as --parent" : undefined,
      );
  } else {
    if (type !== "goal")
      throw new CommandDiagnostic(
        "The top Node is the goal the project exists for.",
        "add --type goal, or --parent <node-id>",
      );
    if (hasTop)
      throw new CommandDiagnostic(
        "There is already a top goal.",
        direct ? "add --parent <node-id>" : undefined,
      );
  }
}
