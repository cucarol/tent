import * as path from "node:path";
import { parseArgs } from "node:util";
import { isNodeId } from "../core/base/id.js";
import { cliErrorText } from "./error-text.js";

export const LOAD_HELP = `Usage: tent load <path>...  [--json]
       tent load <node-id> [--json]

Lists pointers, not contents: each Node's name, type, path and the opening of its body.
--workspace <path> picks the Workspace; --json prints JSON.`;

export async function runLoadCommand(
  args: string[],
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  let workspace: string | undefined;
  try {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        json: { type: "boolean" },
        workspace: { type: "string" },
      },
    });
    workspace = values.workspace;
    if (values.help) return { exitCode: 0, stdout: LOAD_HELP + "\n", stderr: "" };
    if (!positionals.length) return { exitCode: 1, stdout: "", stderr: LOAD_HELP + "\n" };
    const { resolveWorkspacePaths, workspaceRootInCheckout } = await import("./workspace-path.js");
    const { systemRoot, workspaceRoot } = await resolveWorkspacePaths({ workspace });
    const base = await workspaceRootInCheckout(workspaceRoot);
    const files: string[] = [];
    const id = positionals.length === 1 && isNodeId(positionals[0]!) ? positionals[0] : undefined;
    for (const value of id ? [] : positionals) {
      const relative = path
        .relative(base, path.resolve(workspace ? base : process.cwd(), value))
        .split(path.sep)
        .join("/");
      if (relative === ".." || relative.startsWith("../") || path.isAbsolute(relative))
        return {
          exitCode: 1,
          stdout: "",
          stderr: `${value} is outside the Workspace at ${base}.\n`,
        };
      files.push(relative);
    }
    const { NodeFs } = await import("../fs/node-fs.js");
    const fs = new NodeFs(systemRoot);
    try {
      const { captureNativeNodeEdits } = await import("../core/graph/node-native-capture.js");
      const { catalog } = await captureNativeNodeEdits(fs);
      const { selectLoadFiles, selectLoadNode, formatLoadFiles, formatLoadNode } =
        await import("../core/read/load-nodes.js");
      const readFile = fs.readFile.bind(fs);
      const json = (value: object) => JSON.stringify({ ...value, workspaceRoot }, null, 2);
      let output: string;
      if (id) {
        const result = await selectLoadNode(catalog.tree, systemRoot, id, readFile);
        output = values.json ? json(result) : formatLoadNode(result);
      } else {
        const { buildStopCoverageIndex } = await import("../core/return/stop-coverage.js");
        const { repositoryCommand } = await import("../fs/repository-command.js");
        const local = files.filter(Boolean);
        const key = (file: string) => (process.platform === "win32" ? file.toLowerCase() : file);
        const members = new Set(
          local.length
            ? (
                await repositoryCommand(base, [
                  "--literal-pathspecs",
                  "ls-files",
                  "-z",
                  "--cached",
                  "--others",
                  "--exclude-standard",
                  "--",
                  ...local,
                ])
              )
                .split("\0")
                .map(key)
            : [],
        );
        const result = await selectLoadFiles(
          catalog.tree,
          buildStopCoverageIndex(catalog, systemRoot),
          systemRoot,
          files.filter((file) => file && members.has(key(file))),
          readFile,
        );
        output = values.json ? json({ files, ...result }) : formatLoadFiles(files, result);
      }
      return { exitCode: 0, stdout: output + "\n", stderr: "" };
    } finally {
      await fs.close();
    }
  } catch (error) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: cliErrorText(error, "tent load", { workspace }) + "\n",
    };
  }
}
