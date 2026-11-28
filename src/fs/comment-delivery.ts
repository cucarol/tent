import path from "node:path";
import { parseFrontmatter } from "../core/base/frontmatter.js";
import { loadNodeCatalog, type NodeCatalog } from "../core/graph/node-catalog.js";
import {
  formatCommentsBlock,
  formatUserComment,
  commentNodeIds,
  type CommentTarget,
  type UserComment,
} from "../core/comments/user-comments.js";
import type { DocumentHistory } from "../core/store/history-port.js";
import { baseName, dirName } from "../core/store/tree.js";
import { NodeFs } from "./node-fs.js";

type Observation = { catalog: NodeCatalog; history: DocumentHistory };

export async function formatCommentPackage(systemRoot: string, comments: UserComment[]) {
  return formatCommentsBlock(await formatWaitingComments(systemRoot, comments));
}

async function lastNodeVersion(history: DocumentHistory, id: string) {
  const first = await history.nodeVersionPage(id, 0, 1);
  const last = first.total > 1 ? await history.nodeVersionPage(id, first.total - 1, 1) : first;
  const change = last.items[0]?.changes[0];
  const version = change?.after ?? change?.before;
  if (!version) throw new Error("No retained version for commented Node " + id);
  return version;
}

export async function formatWaitingComments(
  systemRoot: string,
  comments: UserComment[],
  observed?: Observation,
): Promise<string[]> {
  if (!comments.length) return [];
  const fs = observed ? undefined : new NodeFs(systemRoot);
  try {
    const { catalog, history } = observed ?? {
      catalog: await loadNodeCatalog(fs!),
      history: fs!.history,
    };
    const targets = new Map<string, CommentTarget>();
    for (const id of new Set(comments.flatMap(commentNodeIds))) {
      const current = catalog.byId.get(id);
      if (current?.type) {
        targets.set(id, {
          name: current.name,
          type: current.type,
          path: path.resolve(systemRoot, current.file),
        });
      } else {
        const version = await lastNodeVersion(history, id);
        const { data } = parseFrontmatter(await history.read(version));
        targets.set(id, {
          name: baseName(dirName(version.path)),
          type: data.type as string,
          path: "(deleted)",
        });
      }
    }
    return comments.map((comment) => formatUserComment(comment, targets));
  } finally {
    await fs?.close();
  }
}
