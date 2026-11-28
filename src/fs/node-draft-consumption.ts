import * as fs from "node:fs/promises";
import * as path from "node:path";
import { workspaceDraftReportPath } from "../core/check/workspace-draft.js";
import type { NodeDraftStore } from "../core/write/node-write-draft.js";
import type { NodeWriteBatchInput } from "../core/write/node-write-batch.js";
import { durableReplace } from "./durable-file.js";
import { CommandDiagnostic } from "../core/base/validation-message.js";

export async function openNodeDraft(
  filename: string,
  systemRoot: string,
): Promise<{
  input: unknown;
  store: NodeDraftStore;
}> {
  const parent = await fs.realpath(path.dirname(filename));
  const system = await fs.realpath(systemRoot);
  const relative = path.relative(system, parent);
  if (
    !relative ||
    (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative))
  )
    throw new CommandDiagnostic(
      "A draft cannot be inside .tent/.",
      "name a file elsewhere, such as tent-draft.json",
    );
  const raw = await fs.readFile(filename, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT")
      throw new CommandDiagnostic(`No draft at ${filename}.`, {
        args: ["tent", "scan", "--draft", filename],
        inWorkspace: true,
      });
    throw error;
  });
  return {
    input: JSON.parse(raw),
    store: {
      async publish(remaining: NodeWriteBatchInput) {
        if (remaining.items.length) {
          await durableReplace(filename, JSON.stringify(remaining, null, 2) + "\n", "utf8");
          return;
        }
        await fs.rm(workspaceDraftReportPath(filename), { force: true });
        await fs.rm(filename, { force: true });
      },
    },
  };
}
