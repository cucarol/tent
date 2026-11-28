import * as path from "node:path";
import { findTentSystemRoot } from "../core/workspace/status.js";
import { createTurnPathResolver } from "../core/workspace/git-checkout.js";
import { workspaceRootFromSystemRoot } from "../core/base/paths.js";
import { CommandDiagnostic } from "../core/base/validation-message.js";
export async function resolveWorkspacePaths(options: {
  cwd?: string;
  workspace?: string;
}): Promise<{ workspaceRoot: string; systemRoot: string; gitRoot: string }> {
  const start = path.resolve(options.workspace || options.cwd || process.cwd());
  const systemRoot = await findTentSystemRoot(start, options.workspace ? start : undefined);
  if (!systemRoot) {
    if (options.workspace)
      throw new CommandDiagnostic(`No .tent/ in ${start}.`, { args: ["tent", "init", start] });
    throw new CommandDiagnostic(
      "No .tent/ here or in any folder above.",
      "tent init, or name the Workspace with --workspace <path>",
    );
  }
  const workspaceRoot = workspaceRootFromSystemRoot(systemRoot);
  if (!workspaceRoot) {
    throw new Error(
      `Tent system root is not an in-workspace .tent layout: ${systemRoot}. ` +
        `Expected <workspace>/.tent/.`,
    );
  }
  const { repositoryCommand } = await import("../fs/repository-command.js");
  const gitRoot = (
    await repositoryCommand(workspaceRoot, ["rev-parse", "--show-toplevel"])
  ).trimEnd();
  return {
    workspaceRoot: path.resolve(workspaceRoot),
    systemRoot: path.resolve(systemRoot),
    gitRoot,
  };
}

export async function workspaceRootInCheckout(workspaceRoot: string, cwd = process.cwd()) {
  const { checkoutWorkspaceRoot } = await createTurnPathResolver(workspaceRoot, cwd);
  return checkoutWorkspaceRoot ?? workspaceRoot;
}
