import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  materialLocator,
  localMaterialPath,
  MissingMaterialError,
  type MaterialLocator,
} from "../core/base/material.js";
import { markdownMaterialHeading, materialContent } from "../core/base/material-section.js";
import { createTurnPathResolver } from "../core/workspace/git-checkout.js";
import { scopedRead } from "./file-state-cache.js";
import { repositoryCommand } from "./repository-command.js";

/** A device or pipe would never finish reading, so a material must be a regular file. */
async function requireRegularFile(filename: string, address = filename) {
  if (!(await stat(filename)).isFile())
    throw new MissingMaterialError(`files names ${address}, which is not there`);
}

export async function readStructureSource(filename: string, file = filename) {
  await requireRegularFile(filename, file);
  const bytes = await scopedRead(`source-bytes:${filename}`, () => readFile(filename));
  const notText = `files names a section of ${file}, which is not text`;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(notText);
  }
  if (text.includes("\0")) throw new Error(notText);
  return text;
}

async function observeInCheckout(workspaceRoot: string, address: string, locator: MaterialLocator) {
  const filename = localMaterialPath(locator, workspaceRoot);
  try {
    if (locator.prefix) {
      const prefix = path.basename(filename).slice(0, -1);
      const entries = await readdir(path.dirname(filename), { withFileTypes: true });
      const key = (value: string) => (process.platform === "win32" ? value.toLowerCase() : value);
      if (!entries.some((entry) => entry.isFile() && key(entry.name).startsWith(key(prefix))))
        throw new MissingMaterialError(`files names ${address}, which matches nothing`);
      return;
    }
    if (locator.directory) {
      if (!(await stat(filename)).isDirectory())
        throw new MissingMaterialError(`files names ${address}, which is not there`);
      return;
    }
    if (markdownMaterialHeading(locator) !== undefined)
      materialContent(await readStructureSource(filename, locator.target), locator);
    else await requireRegularFile(filename, address);
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? ""))
      throw new MissingMaterialError(`files names ${address}, which is not there`);
    throw error;
  }
}

function otherWorkspaceRoots(workspaceRoot: string): Promise<string[]> {
  return scopedRead(`worktree-workspaces:${workspaceRoot}`, async () => {
    const { checkoutRoot, workspacePrefix } = await createTurnPathResolver(
      workspaceRoot,
      workspaceRoot,
    );
    if (!checkoutRoot) return [];
    const output = await repositoryCommand(checkoutRoot, ["worktree", "list", "--porcelain", "-z"]);
    return output.split("\0\0").flatMap((record) => {
      const [header, ...fields] = record.split("\0");
      if (
        !header?.startsWith("worktree ") ||
        fields.includes("bare") ||
        fields.some((field) => field === "prunable" || field.startsWith("prunable "))
      )
        return [];
      const root = header.slice("worktree ".length);
      return path.relative(root, checkoutRoot) ? [path.join(root, workspacePrefix)] : [];
    });
  });
}

export async function observeWorkspaceMaterial(
  workspaceRoot: string,
  address: string,
): Promise<void> {
  const locator = materialLocator(address);
  try {
    return await observeInCheckout(workspaceRoot, address, locator);
  } catch (error) {
    if (!(error instanceof MissingMaterialError)) throw error;
    let alternativeProblem: unknown;
    for (const root of await otherWorkspaceRoots(workspaceRoot)) {
      try {
        return await observeInCheckout(root, address, locator);
      } catch (problem) {
        if (!(problem instanceof MissingMaterialError)) alternativeProblem ??= problem;
      }
    }
    throw alternativeProblem ?? error;
  }
}
