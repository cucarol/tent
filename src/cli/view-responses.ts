import * as fs from "node:fs/promises";
import path from "node:path";
import { isNodeCreateTemporary, isNodeDocumentPath } from "../core/base/paths.js";
import { viewBody } from "../core/read/view-graph.js";
import { dirName } from "../core/store/tree.js";
import { viewFile, viewMediaType } from "../fs/view-files.js";
import { viewMaterials } from "../fs/view-materials.js";
import type { ViewState } from "./view-state.js";

export type ViewRoots = { workspaceRoot: string; systemRoot: string };

export function attachmentName(name: string): boolean {
  return (
    name.length > 0 &&
    !/[\\/]/.test(name) &&
    !isNodeDocumentPath(name) &&
    !isNodeCreateTemporary(name)
  );
}

export async function nodeDetail(
  state: ViewState,
  options: ViewRoots,
  id: string,
  event: string | null,
) {
  const node = event === null ? state.history.current().get(id) : state.history.node(id, event);
  if (!node) return;
  const body = viewBody(await state.readVersion(node.version));
  if (event !== null) return { meta: node.meta, body, files: [] };
  const { workspaceRoot, systemRoot } = options;
  const directory = path.join(systemRoot, dirName(node.version.path));
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  });
  const files = await Promise.all(
    entries
      .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && attachmentName(entry.name))
      .map(async ({ name }) => {
        const file = await viewFile(workspaceRoot, name, directory);
        return file && { name, size: file.size, mediaType: await viewMediaType(file) };
      }),
  );
  return {
    meta: node.meta,
    body,
    files: files.filter((file) => file !== undefined).sort((a, b) => (a.name < b.name ? -1 : 1)),
    path: ".tent/" + node.version.path,
    materials: await viewMaterials(workspaceRoot, node.meta.files),
  };
}
