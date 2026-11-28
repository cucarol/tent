import { filesSchema, validateMaterialAddresses } from "../base/material.js";
import type { FsAdapter } from "./adapter.js";
import type { DocumentHistory } from "./history-port.js";
import type { Node } from "../base/types.js";
import { parseFrontmatter } from "../base/frontmatter.js";
import { isNodeType, normalizeOptionalNodeType } from "../base/node-type.js";
import { isNodeDocumentPath, isOperationalPath } from "../base/paths.js";
import { invalidNodeIdText, isNodeId } from "../base/id.js";
import { validationIssueText } from "../base/validation-message.js";
import { validateNodeName } from "./scaffold.js";

export { nodeDocumentPath } from "../base/paths.js";

export interface LoadedTent {
  roots: Node[];
  byId: Map<string, Node>;
  byPath: Map<string, Node>;
  duplicateIds: Set<string>;
  problems: Map<string, string>;
  files: Set<string>;
}

const typeOrder = { prompt: 0, goal: 1, output: 2 };
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type TreeSource = Pick<FsAdapter, "listDir" | "readFile" | "invalidNodeEdits"> & {
  history: Pick<DocumentHistory, "creationOrder">;
};

export async function loadTent(fs: TreeSource): Promise<LoadedTent> {
  const byId = new Map<string, Node>();
  const byPath = new Map<string, Node>();
  const problems = new Map<string, string>();
  const files = new Set<string>();
  const counts = new Map<string, number>();
  const order = await fs.history.creationOrder();
  const byCreation = (a: Node, b: Node) =>
    (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || compareText(a.path, b.path);
  const pending = [""];
  const active = new Set<Promise<void>>();
  const observed = new Map<string, Node[]>();
  let failure: unknown;
  while (pending.length || active.size) {
    while (pending.length && active.size < 16 && !failure) {
      const directory = pending.shift()!;
      const task = (async () => {
        const candidates: string[] = [];
        const entries = (await fs.listDir(directory)).sort((a, b) => compareText(a.name, b.name));
        for (const entry of entries) {
          const file = join(directory, entry.name);
          if (isOperationalPath(file)) continue;
          if (entry.isDir) pending.push(file);
          else if (isNodeDocumentPath(file)) candidates.push(file);
        }
        observed.set(
          directory,
          await Promise.all(candidates.map((file) => readNode(fs, directory, file))),
        );
      })()
        .catch((error) => {
          failure ??= error;
        })
        .finally(() => {
          active.delete(task);
        });
      active.add(task);
    }
    if (active.size) await Promise.race(active);
    if (failure) {
      await Promise.all(active);
      throw failure;
    }
  }
  // A parent path sorts before its descendants, independently of I/O completion.
  for (const [directory, nodes] of [...observed].sort(([a], [b]) => compareText(a, b))) {
    for (const node of nodes) {
      files.add(node.file);
      if (isNodeId(node.id)) counts.set(node.id, (counts.get(node.id) ?? 0) + 1);
      const reason = !directory
        ? "a Node is a directory holding one Markdown file; this file has no directory of its own"
        : nodes.length > 1
          ? "a Node's directory holds one Markdown file; this is a second"
          : node.invalidReason;
      if (reason) problems.set(node.file, reason);
    }
    if (directory && nodes.length) byPath.set(directory, nodes[0]!);
  }

  const duplicateIds = new Set([...counts].filter(([, count]) => count > 1).map(([id]) => id));
  const rootNodes = [...byPath.values()]
    .filter((node) => !node.path.includes("/"))
    .sort(byCreation);
  const top = rootNodes.find(
    (node) => node.type === "goal" && !problems.has(node.file) && !duplicateIds.has(node.id),
  );

  for (const node of byPath.values()) {
    const split = node.path.lastIndexOf("/");
    const parent = split < 0 ? undefined : byPath.get(node.path.slice(0, split));
    const reason =
      problems.get(node.file) ??
      (duplicateIds.has(node.id) ? `another Node has the id ${node.id}` : undefined) ??
      (split < 0
        ? node.type !== "goal"
          ? "The top Node must be a goal"
          : node !== top
            ? "Only one goal is allowed at the top level"
            : undefined
        : !parent || parent.invalid
          ? "a Node sits in the directory of a goal; the Node above this one is not a goal"
          : parent.type !== "goal"
            ? "Only a goal may have child Nodes"
            : undefined);
    node.parent = parent ?? null;
    node.invalid = reason !== undefined;
    if (reason) {
      node.invalidReason = reason;
      problems.set(node.file, reason);
    } else byId.set(node.id, node);
    parent?.children.push(node);
  }
  for (const node of byPath.values())
    node.children.sort(
      (a, b) =>
        (a.type ? typeOrder[a.type] : 3) - (b.type ? typeOrder[b.type] : 3) || byCreation(a, b),
    );
  return { roots: top ? [top] : [], byId, byPath, duplicateIds, problems, files };
}

async function readNode(fs: TreeSource, directory: string, file: string): Promise<Node> {
  let data: Record<string, unknown> = {};
  let body = "";
  let problem: string | undefined;
  const name = baseName(directory);
  try {
    ({ data, body } = parseFrontmatter(await fs.readFile(file)));
    if (directory && validateNodeName(name) !== name)
      throw new Error("Node directory name has leading or trailing whitespace");
    problem = fs.invalidNodeEdits?.get(file) ?? canonicalIdentityError(data);
  } catch (error) {
    problem = (error as Error).message;
  }
  return {
    id: typeof data.id === "string" ? data.id : "",
    type: isNodeType(data.type) ? data.type : undefined,
    files: !problem && data.files !== undefined ? (data.files as string[]) : [],
    invalid: problem !== undefined,
    invalidReason: problem,
    path: directory,
    file,
    name,
    body,
    children: [],
    parent: null,
  };
}

export function canonicalIdentityError(data: Record<string, unknown>): string | undefined {
  if (data.id === undefined) return "frontmatter needs id";
  if (typeof data.id !== "string" || !isNodeId(data.id)) {
    return invalidNodeIdText(data.id);
  }
  if (data.type === undefined) return "frontmatter needs type";
  try {
    normalizeOptionalNodeType(data.type);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  try {
    if (data.files !== undefined) validateMaterialAddresses(filesSchema.parse(data.files));
  } catch (error) {
    return (
      validationIssueText(error, ["files"]) ??
      (error instanceof Error ? error.message : String(error))
    );
  }
  return undefined;
}

export function isUsableNode(node: Node): boolean {
  return !node.invalid;
}

export function join(...parts: string[]): string {
  return parts.filter((p) => p !== "").join("/");
}

export function baseName(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? path : path.slice(i + 1);
}

export function dirName(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}
