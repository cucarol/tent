import * as fs from "node:fs/promises";
import * as path from "node:path";
import { discoverTentSystemRoot } from "./root-discovery.js";

export function findTentSystemRoot(
  cwd = process.cwd(),
  stopAt?: string,
): Promise<string | undefined> {
  return discoverTentSystemRoot(
    cwd,
    async (root) => {
      if (path.basename(root) !== ".tent") return false;
      return (
        (
          await fs.stat(root).catch((error) => {
            if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
            return undefined;
          })
        )?.isDirectory() === true
      );
    },
    stopAt,
  );
}
