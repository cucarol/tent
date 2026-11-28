import { materialLocator } from "../core/base/material.js";
import { materialCoverageContains } from "../core/base/material-coverage.js";
import { repositoryCommand } from "./repository-command.js";
import { viewFile, viewMediaType } from "./view-files.js";

export async function viewMaterials(workspaceRoot: string, files: readonly string[]) {
  const locators = files.map((address) => ({ address, locator: materialLocator(address) }));
  const directories = locators.flatMap(({ locator }) =>
    locator.directory ? [locator.target] : [],
  );
  // Use the same Git file domain as load, with one query for all directories in this Node.
  const members = directories.length
    ? new Set(
        (
          await repositoryCommand(workspaceRoot, [
            "--literal-pathspecs",
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
            "--",
            ...directories,
          ])
        )
          .split("\0")
          .filter(Boolean),
      )
    : new Set<string>();

  return Promise.all(
    locators.map(async ({ address, locator }) => {
      if (locator.directory) {
        const coverage = { kind: "directory" as const, prefix: locator.target };
        const files = await Promise.all(
          [...members]
            .filter((file) => materialCoverageContains(coverage, file))
            .map((file) => viewFile(workspaceRoot, file)),
        );
        const count = files.filter((file) => file !== undefined).length;
        return { path: locator.target, kind: "directory", count };
      }
      if (locator.prefix) return { path: locator.target, kind: "prefix" };
      const file = await viewFile(workspaceRoot, locator.target);
      return {
        path: locator.suffix ? address.trim() : locator.target,
        kind: locator.suffix ? "section" : "file",
        ...(file ? { size: file.size, mediaType: await viewMediaType(file) } : {}),
      };
    }),
  );
}
