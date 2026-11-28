import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import {
  HISTORY_PATH,
  isNodeDocumentPath,
  VIEW_CANVAS_DIR,
  VIEW_CANVAS_PATH,
} from "../core/base/paths.js";
import { canvasPictureNames, readCanvasPicture } from "./canvas-pictures.js";
import { DatabaseSync, backup } from "./sqlite-runtime.js";
import { renameWithRetry } from "./rename-with-retry.js";
import { CommandDiagnostic } from "../core/base/validation-message.js";

export type GraphExportSource = { workspaceRoot: string; systemRoot: string };

async function copyHistory(source: string, destination: string) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=8000");
    await backup(db, destination);
  } finally {
    db.close();
  }
}

async function inventory(root: string) {
  const files: string[] = [HISTORY_PATH];
  async function walk(directory: string): Promise<void> {
    for (const entry of await fs.readdir(path.join(root, directory), { withFileTypes: true })) {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (![".git", "temp"].includes(relative)) await walk(relative);
      } else if (
        entry.isFile() &&
        (isNodeDocumentPath(relative) || relative === VIEW_CANVAS_PATH)
      ) {
        files.push(relative);
      }
    }
  }
  await walk("");
  return files.sort();
}

export async function exportGraph(mount: GraphExportSource, outputDir: string) {
  const destination = path.resolve(mount.workspaceRoot, outputDir);
  try {
    await fs.lstat(destination);
    throw new CommandDiagnostic(
      `${destination} is already there.`,
      "name a directory that does not exist yet",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const entries = await inventory(mount.systemRoot);
  let pictureCount = 0;
  const candidate = path.join(path.dirname(destination), `.tent-export-${randomUUID()}`);
  await fs.mkdir(path.join(candidate, ".tent"), { recursive: true });
  try {
    for (const file of entries) {
      const output = path.join(candidate, ".tent", file);
      await fs.mkdir(path.dirname(output), { recursive: true });
      if (file === HISTORY_PATH) await copyHistory(path.join(mount.systemRoot, file), output);
      else if (file === VIEW_CANVAS_PATH) {
        const bytes = await fs.readFile(path.join(mount.systemRoot, file));
        await fs.writeFile(output, bytes);
        for (const name of canvasPictureNames(JSON.parse(bytes.toString("utf8")))) {
          const picture = await readCanvasPicture(mount.systemRoot, name);
          if (!picture) continue;
          const directory = path.join(candidate, ".tent", VIEW_CANVAS_DIR);
          await fs.mkdir(directory, { recursive: true });
          await fs.writeFile(path.join(directory, name), picture.bytes);
          pictureCount++;
        }
      } else await fs.copyFile(path.join(mount.systemRoot, file), output);
    }
    await renameWithRetry(candidate, destination);
  } catch (error) {
    await fs.rm(candidate, { recursive: true, force: true });
    throw error;
  }
  return { outputDir: destination, fileCount: entries.length + pictureCount };
}
