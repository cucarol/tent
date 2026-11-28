import { adapterResult } from "./adapter-result.js";
import { parseArgs } from "node:util";
import type { NodeFs } from "../fs/node-fs.js";
import { cliErrorText, type ErrorContext } from "./error-text.js";
import { CommandDiagnostic } from "../core/base/validation-message.js";
import type { NodeCommandResult, NodeCommandOptions } from "./node-commands.js";

const help = {
  check: `Usage: tent check [--json]

Reports Nodes that are not valid, ids no Node has, and files entries that match nothing. Exits 1 when it finds any.
--workspace <path> picks the Workspace; --json prints JSON.`,
  scan: `Usage: tent scan [--draft <new-file>] [--json]

With --draft and no Nodes yet: writes a draft map of the project's parts for tent node create --draft.
Otherwise: reports files no Node covers and outputs that have grown too large.
--workspace <path> picks the Workspace; --json prints JSON.`,
  export: `Usage: tent export --output <new-directory>

Copies the graph and its history to a new directory.
--workspace <path> picks the Workspace.`,
};

type WorkspaceCommand = keyof typeof help;

export async function runWorkspaceCommand(
  sub: WorkspaceCommand,
  args: string[],
  globals: NodeCommandOptions = {},
): Promise<NodeCommandResult> {
  return adapterResult((opened) => runWorkspaceCommandOpened(sub, args, globals, opened));
}

async function runWorkspaceCommandOpened(
  sub: WorkspaceCommand,
  args: string[],
  globals: NodeCommandOptions,
  opened: (fs: NodeFs) => void,
): Promise<NodeCommandResult> {
  const errorContext: ErrorContext = { workspace: globals.workspace };
  try {
    const helpText = help[sub];
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        output: { type: "string" },
        draft: { type: "string" },
        help: { type: "boolean", short: "h" },
        workspace: { type: "string" },
        json: { type: "boolean" },
      },
    });
    errorContext.workspace = values.workspace ?? globals.workspace;
    if (values.help || positionals[0] === "help")
      return { exitCode: 0, stdout: helpText + "\n", stderr: "" };
    if (positionals.length) throw new Error(helpText);
    if (values.draft !== undefined && sub !== "scan")
      throw new Error("--draft is only valid for scan");
    if (sub === "export" ? !values.output : values.output !== undefined) throw new Error(helpText);
    const [{ resolveWorkspacePaths, workspaceRootInCheckout }, { NodeFs }] = await Promise.all([
      import("./workspace-path.js"),
      import("../fs/node-fs.js"),
    ]);
    const roots = await resolveWorkspacePaths({
      cwd: globals.cwd,
      workspace: values.workspace ?? globals.workspace,
    });
    const fs = new NodeFs(roots.systemRoot);
    opened(fs);
    const { captureNativeNodeEdits } = await import("../core/graph/node-native-capture.js");
    const { catalog } = await captureNativeNodeEdits(fs);
    if (sub === "scan") {
      const { readWorkspaceScanRepository, writeWorkspaceDraft } =
        await import("../fs/workspace-scan.js");
      const checkoutWorkspace = await workspaceRootInCheckout(roots.workspaceRoot, globals.cwd);
      const repository = await readWorkspaceScanRepository(checkoutWorkspace);
      if (!catalog.tree.files.size && values.draft !== undefined) {
        if (!values.draft.trim())
          throw new CommandDiagnostic("--draft takes the path of a file to write.");
        const { draftWorkspaceModules, formatWorkspaceDraft, workspaceDraftExitCode } =
          await import("../core/check/workspace-draft.js");
        const { batch, summary } = draftWorkspaceModules(repository);
        const locations = await writeWorkspaceDraft(
          roots.workspaceRoot,
          values.draft,
          batch,
          summary,
        );
        return {
          exitCode: workspaceDraftExitCode(summary),
          stdout: formatWorkspaceDraft(
            summary,
            { workspaceRoot: roots.workspaceRoot, ...locations },
            values.json || globals.json,
          ),
          stderr: "",
        };
      }
      const { checkWorkspaceModules, formatWorkspaceModules } =
        await import("../core/check/workspace-module-map.js");
      const result = await checkWorkspaceModules(catalog.tree, repository, fs);
      return {
        exitCode: result.issues.length ? 1 : 0,
        stdout:
          values.json || globals.json
            ? JSON.stringify(result) + "\n"
            : formatWorkspaceModules(result),
        stderr: "",
      };
    }
    if (sub === "check") {
      const checkoutWorkspace = await workspaceRootInCheckout(roots.workspaceRoot, globals.cwd);
      const { checkGraph } = await import("../core/check/graph-check.js");
      return await fs.observationScope(async () => {
        const checked = await checkGraph(fs, checkoutWorkspace, catalog);
        const result = {
          ...checked,
          issues: checked.issues.map((issue) => ({ ...issue, path: `.tent/${issue.path}` })),
          errors: checked.errors.map((error) => ({ ...error, path: `.tent/${error.path}` })),
        };
        const output =
          values.json || globals.json
            ? JSON.stringify(result)
            : [
                `${result.documents} documents; ${result.issues.length} issues; ${result.errors.length} inspection errors.`,
                ...result.issues.map(
                  (issue) =>
                    `${issue.path}: ${issue.kind}: ${"target" in issue ? issue.target : issue.file} — ${issue.reason}`,
                ),
                ...result.errors.map((error) => `${error.path}: ${error.reason}`),
              ].join("\n");
        return {
          exitCode: result.issues.length || result.errors.length ? 1 : 0,
          stdout: output + "\n",
          stderr: "",
        };
      });
    }
    const { exportGraph } = await import("../fs/graph-export.js");
    const result = await exportGraph(roots, values.output!);
    return {
      exitCode: 0,
      stdout:
        (values.json || globals.json
          ? JSON.stringify(result)
          : `Exported Tent to ${values.output}`) + "\n",
      stderr: "",
    };
  } catch (error) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: `${cliErrorText(error, `tent ${sub}`, errorContext)}\n`,
    };
  }
}
