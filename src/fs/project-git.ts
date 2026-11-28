import fs from "node:fs/promises";
import { repositoryCommand } from "./repository-command.js";
import { CommandDiagnostic, shellWord } from "../core/base/validation-message.js";

export async function initializeProjectGit(root: string): Promise<boolean> {
  await fs.mkdir(root, { recursive: true });
  try {
    if ((await repositoryCommand(root, ["rev-parse", "--is-inside-work-tree"])).trim() === "true")
      return false;
  } catch (error) {
    const code = (error as { code?: string | number }).code;
    if (code === "ENOENT")
      throw new CommandDiagnostic(
        `Tent needs Git; install Git, then run tent init ${shellWord(root)}`,
      );
    if (code !== 128) throw error;
  }
  await repositoryCommand(root, ["init", "--quiet"]);
  return true;
}
