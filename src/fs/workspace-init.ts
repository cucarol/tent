import * as fs from "node:fs/promises";
import * as path from "node:path";
import { scaffoldTent } from "../core/store/scaffold.js";
import { HISTORY_FILES, TENT_SYSTEM_DIR } from "../core/base/paths.js";
import { CommandDiagnostic } from "../core/base/validation-message.js";
import { NodeFs } from "./node-fs.js";
import { renameWithRetry } from "./rename-with-retry.js";
import { SqliteDocumentHistory } from "./sqlite-history.js";

export async function initializeTentWorkspace(workspaceRoot: string): Promise<void> {
  const root = path.resolve(workspaceRoot);
  const systemRoot = path.join(root, TENT_SYSTEM_DIR);
  try {
    await fs.lstat(systemRoot);
    throw new CommandDiagnostic(
      `${root} already has a .tent/.`,
      "use it as it is; tent load <file> reads it",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await fs.mkdir(root, { recursive: true });
  const staging = await fs.mkdtemp(path.join(root, ".tent-init-"));
  try {
    const adapter = new NodeFs(staging);
    try {
      await (adapter.history as SqliteDocumentHistory).initialize();
      await scaffoldTent(adapter, { name: path.basename(root) });
    } finally {
      await adapter.close();
    }
    await fs.writeFile(
      path.join(staging, ".gitignore"),
      ["*", ...HISTORY_FILES.map((file) => "/" + file), ""].join("\n"),
    );
    // Publish a complete, verified Tent. Failed preparation never creates a ready marker.
    await renameWithRetry(staging, systemRoot);
  } catch (error) {
    if (path.dirname(staging) !== root || !path.basename(staging).startsWith(".tent-init-"))
      throw error;
    await fs.rm(staging, { recursive: true, force: true });
    throw error;
  }
}
