import { lstat, open, realpath, unlink } from "node:fs/promises";
import path from "node:path";
import { isTentWorkspacePath } from "../core/base/material-coverage.js";
import type { WorkspaceScanRepository } from "../core/check/workspace-draft.js";
import { MODULE_MAP_HISTORY_LIMIT, type ModuleMapCommit } from "../core/check/module-map.js";
import { repositoryCommand as git } from "./repository-command.js";
import {
  workspaceDraftReportPath,
  type WorkspaceDraftSummary,
} from "../core/check/workspace-draft.js";
import { workspaceDraftReportLines } from "../core/check/workspace-draft-report.js";
import { CommandDiagnostic } from "../core/base/validation-message.js";

/**
 * The report publishes first, so a draft always has its report; ordinary errors remove only
 * this call's files, and a crash between the two leaves at most the report.
 */
export async function writeWorkspaceDraft(
  workspaceRoot: string,
  destination: string,
  batch: unknown,
  summary: WorkspaceDraftSummary,
) {
  const filename = path.resolve(workspaceRoot, destination);
  const parent = await realpath(path.dirname(filename));
  const system = await realpath(path.join(workspaceRoot, ".tent"));
  const relative = path.relative(system, parent);
  if (
    !relative ||
    (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative))
  )
    throw new CommandDiagnostic(
      "A draft cannot be inside .tent/.",
      "name a file elsewhere, such as tent-draft.json",
    );
  const report = workspaceDraftReportPath(filename);
  const draftPath = path.join(parent, path.basename(filename));
  const files = [
    {
      filename: report,
      content: workspaceDraftReportLines(summary, { draft: filename, report }),
    },
    { filename, content: [JSON.stringify(batch, null, 2) + "\n"] },
  ];
  const created: string[] = [];
  try {
    for (const file of files) {
      const target = path.join(parent, path.basename(file.filename));
      const handle = await open(target, "wx").catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
        const draftExists =
          file.filename === filename ||
          (await lstat(draftPath).then(
            () => true,
            (cause: NodeJS.ErrnoException) => {
              if (cause.code !== "ENOENT") throw cause;
              return false;
            },
          ));
        if (draftExists)
          throw Object.assign(
            new CommandDiagnostic(`${draftPath} is already there.`, {
              args: ["tent", "node", "create", "--draft", draftPath],
              inWorkspace: true,
              before: "continue from it with ",
              after: ", or name a new file",
            }),
            { code: "EEXIST" },
          );
        throw Object.assign(
          new CommandDiagnostic(`${target} is already there.`, "name another file for --draft"),
          {
            code: "EEXIST",
          },
        );
      });
      created.push(target);
      try {
        for (const chunk of file.content) await handle.writeFile(chunk, "utf8");
      } finally {
        await handle.close();
      }
    }
  } catch (error) {
    const cleanup = await Promise.allSettled(created.map((file) => unlink(file)));
    const failures = cleanup.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (failures.length)
      throw new AggregateError(
        [error, ...failures],
        "Draft publication failed; could not remove newly created files",
      );
    throw error;
  }
  return { draft: filename, report };
}

/** NUL-prefixed commit headers are distinct from even SHA-shaped or newline filenames. */
export function parseModuleMapGitLog(raw: string): ModuleMapCommit[] {
  const fields = raw.split("\0");
  const commits: ModuleMapCommit[] = [];
  let index = 0;
  while (index < fields.length) {
    if (fields[index] !== "" || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(fields[index + 1] ?? "")) {
      index++;
      continue;
    }
    const commit = fields[++index]!;
    index++;
    const files: string[] = [];
    if (fields[index]?.startsWith("\n")) fields[index] = fields[index]!.slice(1);
    while (index < fields.length && fields[index] !== "") files.push(fields[index++]!);
    commits.push({ commit, files: [...new Set(files)], changedFiles: new Set(files).size });
  }
  return commits;
}

async function readRepositoryFiles(workspaceRoot: string) {
  const root = (await git(workspaceRoot, ["rev-parse", "--show-toplevel"])).trim();
  const prefix = path.relative(root, workspaceRoot).split(path.sep).join("/");
  const workspacePrefix = process.platform === "win32" ? prefix.toLowerCase() : prefix;
  const workspaceFile = (file: string) => {
    if (!prefix) return isTentWorkspacePath(file) ? undefined : file;
    const candidate = process.platform === "win32" ? file.toLowerCase() : file;
    const relative = candidate.startsWith(`${workspacePrefix}/`)
      ? file.slice(prefix.length + 1)
      : undefined;
    return relative !== undefined && !isTentWorkspacePath(relative) ? relative : undefined;
  };
  const list = (raw: string) =>
    raw
      .split("\0")
      .filter(Boolean)
      .flatMap((file) => {
        const relative = workspaceFile(file);
        return relative === undefined ? [] : [relative];
      });
  const heads = await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]).catch(
    (error: Error & { code?: number | string }) => {
      if (error.code !== 1) throw error;
      return "";
    },
  );
  const head = heads.trim() || null;
  const trackedFiles = list(await git(root, ["ls-files", "--cached", "-z"]));
  return { root, head, trackedFiles, workspaceFile };
}

export async function readWorkspaceScanRepository(
  workspaceRoot: string,
): Promise<WorkspaceScanRepository> {
  const { root, head, trackedFiles, workspaceFile } = await readRepositoryFiles(workspaceRoot);
  const log = head
    ? await git(root, [
        "log",
        "--first-parent",
        "-" + MODULE_MAP_HISTORY_LIMIT,
        "--format=%x00%H",
        "-z",
        "--name-only",
        "--min-parents=1",
        "--no-renames",
        "--no-show-signature",
        "--no-ext-diff",
        "--no-textconv",
        "--ignore-submodules=none",
        "--diff-merges=first-parent",
        head,
      ])
    : "";
  return {
    head,
    trackedFiles,
    commits: parseModuleMapGitLog(log).map((commit) => ({
      ...commit,
      files: commit.files.flatMap((file) => {
        const relative = workspaceFile(file);
        return relative === undefined ? [] : [relative];
      }),
    })),
  };
}
