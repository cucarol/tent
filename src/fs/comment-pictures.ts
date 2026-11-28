import * as fs from "node:fs/promises";
import path from "node:path";
import { TEMP_DIR } from "../core/base/paths.js";
import { durableMkdir, durableReplace } from "./durable-file.js";
import { readDirectoryNames } from "./read-directory.js";
import type { UserComment } from "../core/comments/user-comments.js";

const directory = (systemRoot: string) => path.join(systemRoot, TEMP_DIR, "comment-pictures");
const oneDay = 24 * 60 * 60 * 1000;
const waiting = 0;
export const attachmentLimit = 5 * 1024 * 1024;

function readBase64(value: unknown) {
  if (typeof value !== "string") return;
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") === value) return bytes;
}

export function readCommentPicture(value: unknown): Buffer | undefined {
  const bytes = readBase64(value);
  if (!bytes || !isPng(bytes)) return;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width && height && Math.max(width, height) <= 1568) return bytes;
}

function isPng(bytes: Buffer) {
  return (
    bytes.length >= 45 &&
    bytes.subarray(0, 16).equals(Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")) &&
    bytes.subarray(-12).equals(Buffer.from("0000000049454e44ae426082", "hex"))
  );
}

export function readCommentAttachment(value: unknown) {
  const bytes = readBase64(value);
  if (!bytes || bytes.length > attachmentLimit) return;
  if (isPng(bytes)) return { bytes, extension: "png" };
  if (
    bytes.length >= 5 &&
    bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) &&
    bytes.subarray(-2).equals(Buffer.from("ffd9", "hex"))
  )
    return { bytes, extension: "jpg" };
}

export async function saveCommentPicture(
  systemRoot: string,
  id: string,
  bytes: Uint8Array,
  extension = "png",
) {
  const parent = directory(systemRoot);
  const filename = path.join(parent, `${id}.${extension}`);
  await durableMkdir(parent);
  try {
    await durableReplace(filename, bytes);
    await fs.utimes(filename, waiting, waiting);
    return filename;
  } catch (error) {
    await discardCommentPicture(filename);
    throw error;
  }
}

export async function discardCommentPicture(filename: string | undefined) {
  if (filename) await fs.rm(filename, { force: true });
}

export function commentPictures(comment: UserComment): string[] {
  return [
    comment.placePicturePath,
    comment.picturePath,
    ...(comment.canvasPicturePaths ?? []),
    ...(comment.attachmentPaths ?? []),
  ].filter((filename): filename is string => filename !== undefined);
}

export async function markCommentPictureDelivered(filename: string | undefined) {
  if (filename) {
    const now = new Date();
    await fs.utimes(filename, now, now);
  }
}

export async function pruneDeliveredCommentPictures(systemRoot: string) {
  const parent = directory(systemRoot);
  const cutoff = Date.now() - oneDay;
  for (const name of await readDirectoryNames(parent)) {
    if (!/^[a-f0-9-]{36}\.(png|jpg)$/.test(name)) continue;
    const filename = path.join(parent, name);
    const info = await fs.lstat(filename).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    // A queued or claimed comment has the sentinel mtime, regardless of how long it waits.
    if (info?.isFile() && info.mtimeMs > waiting && info.mtimeMs <= cutoff)
      await discardCommentPicture(filename);
  }
}
