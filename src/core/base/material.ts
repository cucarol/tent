import path from "node:path";
import * as z from "zod/v4";
import { CommandDiagnostic } from "./validation-message.js";

export const filesSchema = z.array(z.string(), { error: "files is a list of paths" });

export function validateMaterialAddresses(files: readonly string[]): void {
  for (const [index, file] of files.entries()) {
    if (!file.trim()) throw new CommandDiagnostic("files: an entry cannot be empty");
    try {
      materialLocator(file);
    } catch (error) {
      throw new CommandDiagnostic(`files[${index}]: ${(error as Error).message}`);
    }
  }
}

export type MaterialLocator = { target: string; suffix: string; directory?: true; prefix?: true };

export class MissingMaterialError extends Error {}

export function materialLocator(file: string): MaterialLocator {
  const value = file.trim();
  const split = value.indexOf("#");
  const target = decodeURIComponent(split < 0 ? value : value.slice(0, split));
  const suffix = split < 0 ? "" : value.slice(split);
  if (suffix) {
    const heading = decodeURIComponent(suffix.slice(1));
    if (!heading.trim() || /[\r\n]/.test(heading))
      throw new Error("a section is named by its heading, on one line");
  }
  const directory = target.endsWith("/");
  const segments = (directory ? target.slice(0, -1) : target).split("/");
  if (
    /[\\\0]/.test(target) ||
    /^[a-z][a-z\d+.-]*:/i.test(target) ||
    segments.some((part) => !part || part === "." || part === "..")
  )
    throw new Error("an entry is a path from the Workspace root, with /");
  if (segments[0]!.toLowerCase() === ".tent")
    throw new Error("Files inside .tent cannot be covered");
  const star = target.indexOf("*");
  if (star >= 0 && star !== target.length - 1)
    throw new Error("a prefix ends in one *, in the last part of the path");
  if (suffix && (directory || star >= 0 || !/\.(?:md|mdx|markdown)$/i.test(target)))
    throw new Error("only a Markdown file has sections");
  return {
    target,
    suffix,
    ...(directory ? { directory: true } : {}),
    ...(star >= 0 ? { prefix: true } : {}),
  };
}

export function localMaterialPath(locator: MaterialLocator, workspaceRoot: string): string {
  return path.resolve(workspaceRoot, locator.target);
}
