import * as fs from "node:fs/promises";
import path from "node:path";

const mediaTypes = new Map([
  [".avif", "image/avif"],
  [".bmp", "image/bmp"],
  [".css", "text/css; charset=utf-8"],
  [".csv", "text/csv; charset=utf-8"],
  [".flac", "audio/flac"],
  [".gif", "image/gif"],
  [".htm", "text/html; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".m4a", "audio/mp4"],
  [".markdown", "text/markdown; charset=utf-8"],
  [".md", "text/markdown; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".mov", "video/quicktime"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".oga", "audio/ogg"],
  [".ogg", "audio/ogg"],
  [".ogv", "video/ogg"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".ts", "video/mp2t"],
  [".txt", "text/plain; charset=utf-8"],
  [".wav", "audio/wav"],
  [".webm", "video/webm"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".xhtml", "application/xhtml+xml"],
  [".xml", "application/xml"],
  [".zip", "application/zip"],
]);

export function mediaType(filename: string): string {
  return mediaTypes.get(path.extname(filename).toLowerCase()) ?? "application/octet-stream";
}

export async function viewMediaType(file: ViewFile): Promise<string> {
  const type = mediaType(file.filename);
  if (type !== "application/octet-stream" && type !== "video/mp2t") return type;
  const sample = Buffer.alloc(Math.min(file.size, 4096));
  const handle = await fs.open(file.filename, "r");
  try {
    const { bytesRead } = await handle.read(sample, 0, sample.length, 0);
    const prefix = sample.subarray(0, bytesRead);
    if (prefix.includes(0)) return type;
    try {
      // Leave a code point cut by the sample boundary to the next chunk.
      new TextDecoder("utf-8", { fatal: true }).decode(prefix, { stream: bytesRead < file.size });
      return "text/plain; charset=utf-8";
    } catch {
      return type;
    }
  } finally {
    await handle.close();
  }
}

function inside(root: string, filename: string): boolean {
  const relative = path.relative(root, filename);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

export type ViewFile = { filename: string; size: number };

async function resolveViewPath(root: string, relative: string, directory = root) {
  const portable = relative.replaceAll("\\", "/");
  if (
    !portable ||
    path.posix.isAbsolute(portable) ||
    /^[a-z]:/i.test(portable) ||
    portable.includes("\0") ||
    (process.platform === "win32" && portable.includes(":"))
  )
    return;
  const named = path.resolve(directory, portable);
  if (!inside(directory, named) || !inside(root, named)) return;
  try {
    const realRoot = await fs.realpath(root);
    const realDirectory = directory === root ? realRoot : await fs.realpath(directory);
    const filename = await fs.realpath(named);
    if (!inside(realRoot, filename) || !inside(realDirectory, filename)) return;
    return { filename, stat: await fs.stat(filename) };
  } catch (error) {
    if (!["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? ""))
      throw error;
  }
}

export async function viewFile(
  root: string,
  relative: string,
  directory = root,
): Promise<ViewFile | undefined> {
  const target = await resolveViewPath(root, relative, directory);
  if (target?.stat.isFile()) return { filename: target.filename, size: target.stat.size };
}

export async function viewOpenTarget(root: string, relative: string): Promise<string | undefined> {
  const target = await resolveViewPath(root, relative);
  if (target && (target.stat.isFile() || target.stat.isDirectory())) return target.filename;
}
