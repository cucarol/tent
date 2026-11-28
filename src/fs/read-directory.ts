import * as fs from "node:fs/promises";

export async function readDirectoryNames(directory: string): Promise<string[]> {
  return fs.readdir(directory).catch((error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
}
