import path from "node:path";
import { readdir } from "node:fs/promises";
import { findTentSystemRoot } from "../core/workspace/status.js";
import { formatStart, topGoal } from "../core/read/top-goal.js";
import { readMarkdownHeader } from "../fs/markdown-header.js";
import { workspaceRootFromSystemRoot } from "../core/base/paths.js";
import { createTurnPathResolver } from "../core/workspace/git-checkout.js";
import { settleStartBaseline } from "../fs/stop-snapshot.js";

export { writeHookOutput } from "./stdout.js";

type StartInput = { eventName: unknown; cwd: unknown };

export async function prepareStartHook(input: StartInput) {
  if (input.eventName !== "SessionStart" || typeof input.cwd !== "string") return;
  const systemRoot = await findTentSystemRoot(input.cwd);
  if (!systemRoot) return;
  const baseline = startBaseline(systemRoot, input.cwd);

  const root = await topGoal({
    listDir: async (directory) =>
      (await readdir(path.join(systemRoot, directory), { withFileTypes: true })).map((entry) => ({
        name: entry.name,
        isDir: entry.isDirectory(),
      })),
    readFrontmatter: (file) => readMarkdownHeader(path.join(systemRoot, file)),
  });
  await baseline;
  return formatStart(
    systemRoot + path.sep,
    root ? { name: root.name, absolutePath: path.resolve(systemRoot, root.file) } : undefined,
  );
}

// Without a baseline the turn still records; it only misses what was committed before it ended.
async function startBaseline(systemRoot: string, cwd: string) {
  try {
    const { checkoutRoot } = await createTurnPathResolver(
      workspaceRootFromSystemRoot(systemRoot),
      cwd,
    );
    if (checkoutRoot) await settleStartBaseline(systemRoot, checkoutRoot);
  } catch {}
}

export async function runStartHook(
  input: StartInput,
  serialize: (context: string) => string | Promise<string>,
): Promise<string> {
  const context = await prepareStartHook(input);
  return context === undefined ? "" : serialize(context);
}
