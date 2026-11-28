import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { TEMP_DIR, VIEW_CANVAS_DIR, VIEW_CANVAS_PATH } from "../core/base/paths.js";
import { durableMkdir, durableReplace } from "./durable-file.js";
import { readDirectoryNames } from "./read-directory.js";
import { withFileLock } from "./file-lock.js";
import type { readCommentAttachment } from "./comment-pictures.js";
import { readViewCanvas } from "./view-settings.js";

const day = 24 * 60 * 60 * 1000;
const directory = (systemRoot: string) => path.join(systemRoot, VIEW_CANVAS_DIR);

export const canvasPictureName = (name: unknown): name is string =>
  typeof name === "string" && /^[0-9a-f]{64}\.(?:png|jpg)$/.test(name);

export function canvasPictureNames(canvas: unknown): Set<string> {
  const drawn = (canvas as { drawn?: { type?: unknown; file?: unknown }[] } | null)?.drawn;
  const names = new Set<string>();
  if (Array.isArray(drawn)) {
    for (const item of drawn)
      if (item?.type === "picture" && canvasPictureName(item.file)) names.add(item.file);
  }
  return names;
}

export async function readCanvasPicture(systemRoot: string, name: string) {
  if (!canvasPictureName(name)) return;
  const filename = path.join(directory(systemRoot), name);
  const bytes = await fs.readFile(filename).catch(missing);
  if (bytes) return { bytes, extension: path.extname(name).slice(1) };
}

export async function storeCanvasPicture(
  systemRoot: string,
  { bytes, extension }: NonNullable<ReturnType<typeof readCommentAttachment>>,
) {
  const name = createHash("sha256").update(bytes).digest("hex") + "." + extension;
  const parent = directory(systemRoot);
  return withCanvasLock(systemRoot, async () => {
    await durableMkdir(parent);
    const filename = path.join(parent, name);
    // Give an upload a day to reach canvas.json, including a repeated upload of an old picture.
    if (!(await touch(filename))) await durableReplace(filename, bytes);
    return name;
  });
}

export async function saveViewCanvas(systemRoot: string, json: string, canvas: unknown) {
  const parent = directory(systemRoot);
  return withCanvasLock(systemRoot, async () => {
    const previous = canvasPictureNames(JSON.parse(await readViewCanvas(systemRoot)));
    const next = canvasPictureNames(canvas);
    for (const name of next)
      if (!previous.has(name) && !(await touch(path.join(parent, name)))) return false;
    for (const name of previous) if (!next.has(name)) await touch(path.join(parent, name));
    // Mark removals before publishing so interruption cannot shorten their undo window.
    await durableReplace(path.join(systemRoot, VIEW_CANVAS_PATH), json, "utf8");
    return true;
  });
}

export async function pruneCanvasPictures(systemRoot: string) {
  const parent = directory(systemRoot);
  const names = (await readDirectoryNames(parent)).filter(canvasPictureName);
  if (!names.length) return;
  await withCanvasLock(systemRoot, async () => {
    const used = canvasPictureNames(JSON.parse(await readViewCanvas(systemRoot)));
    const cutoff = Date.now() - day;
    for (const name of names) {
      if (used.has(name)) continue;
      const filename = path.join(parent, name);
      const info = await fs.lstat(filename).catch(missing);
      if (info?.isFile() && info.mtimeMs <= cutoff) await fs.rm(filename, { force: true });
    }
  });
}

async function withCanvasLock<T>(systemRoot: string, action: () => Promise<T>) {
  const parent = path.join(systemRoot, TEMP_DIR);
  await fs.mkdir(parent, { recursive: true });
  // Upload, canvas save, and expiry can come from different view processes.
  return withFileLock(path.join(parent, "canvas.lock"), action, { flush: false });
}

async function touch(filename: string) {
  const now = new Date();
  return fs.utimes(filename, now, now).then(() => true, missing);
}

function missing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== "ENOENT") throw error;
}
