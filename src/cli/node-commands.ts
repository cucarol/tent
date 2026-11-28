import { parseArgs } from "node:util";
import { adapterResult } from "./adapter-result.js";
import { workspaceReadPaths } from "./read-paths.js";
import { formatCliTime } from "./time-text.js";
import { pageBounds, pageItems } from "./reader-page.js";
import { cliErrorText, unknownCommandError, type ErrorContext } from "./error-text.js";
import { invalidNodeIdText, isNodeId, nodeNotFound } from "../core/base/id.js";
import { CommandDiagnostic } from "../core/base/validation-message.js";
import { isNodeDocumentPath } from "../core/base/paths.js";
import { formatNodeWriteProblems } from "../core/check/node-write-problems.js";
import type { NodeFs } from "../fs/node-fs.js";
export type NodeCommandOptions = {
  workspace?: string;
  cwd?: string;
  json?: boolean;
  stdin?: string;
};
export type NodeCommandResult = { exitCode: number; stdout: string; stderr: string };
const HELP: Record<string, string> = {
  create:
    "tent node create <name> --type goal|prompt|output [--parent <node-id>] [--body <text>|-] [--file <path>]... [--id <node-id>] [--json]\n       tent node create --draft <file> [--json]",
  history:
    "tent node history <node-id> [--limit <n>] [--start <n>] [--json]\n       tent node history <node-id> --version <version> [--json]",
};
const HELP_DESCRIPTION: Record<string, string> = {
  create:
    "create: adds one Node under --parent, or every filled entry of a draft that tent scan wrote; the entries left empty stay in the draft.",
  history: "history: lists a Node's versions, oldest first; --version prints that version in full.",
};
const draftPathRequired = () =>
  new CommandDiagnostic(
    "--draft takes the path of a draft file.",
    "tent node create --draft <file>",
  );
export function nodeHelpText(sub?: string): string {
  const commands =
    sub && Object.prototype.hasOwnProperty.call(HELP, sub) ? [sub] : Object.keys(HELP);
  return `Usage: ${commands.map((command) => HELP[command]).join("\n       ")}

${commands.map((command) => HELP_DESCRIPTION[command]).join("\n")}
--workspace <path> picks the Workspace; --json prints JSON.`;
}
export function runNodeCommand(
  sub: string,
  args: string[],
  globals: NodeCommandOptions = {},
): Promise<NodeCommandResult> {
  return adapterResult((opened) => runNodeCommandOpened(sub, args, globals, opened));
}
async function runNodeCommandOpened(
  sub: string,
  args: string[],
  globals: NodeCommandOptions,
  opened: (fs: NodeFs) => void,
): Promise<NodeCommandResult> {
  const errorContext: ErrorContext = { workspace: globals.workspace };
  try {
    const { positionals, flags, files } = parseFlags(args);
    errorContext.workspace = flags.workspace ?? globals.workspace;
    if (flags.help === "true" || ["help", "--help", "-h"].includes(sub)) return printHelp(sub);
    if (!Object.prototype.hasOwnProperty.call(HELP, sub))
      throw unknownCommandError("tent node", sub, Object.keys(HELP));
    const allowed: Record<string, string[]> = {
      create: ["id", "type", "parent", "body", "draft"],
      history: ["limit", "start", "version"],
    };
    if (
      Object.keys(flags).some((key) => !["json", "workspace", ...allowed[sub]!].includes(key)) ||
      (files.length && sub !== "create")
    )
      return usage(nodeHelpText(sub));
    if (
      flags.draft !== undefined &&
      (positionals.length ||
        files.length ||
        Object.keys(flags).some((key) => !["draft", "json", "workspace"].includes(key)))
    )
      return usage(nodeHelpText("create"));
    if (flags.draft !== undefined && !flags.draft.trim()) throw draftPathRequired();
    if (flags.version !== undefined && (flags.limit !== undefined || flags.start !== undefined))
      return usage("--version cannot be combined with --limit or --start");
    const json = globals.json === true || flags.json === "true";
    const { resolveWorkspacePaths, workspaceRootInCheckout } = await import("./workspace-path.js");
    const { systemRoot, workspaceRoot } = await resolveWorkspacePaths({
      cwd: globals.cwd,
      workspace: flags.workspace ?? globals.workspace,
    });
    const { NodeFs } = await import("../fs/node-fs.js");
    const fs = new NodeFs(systemRoot);
    opened(fs);
    await (await import("../core/graph/node-native-capture.js")).captureNativeNodeEdits(fs);
    const writtenNodePaths = new Set<string>();
    const createFile = fs.createFile.bind(fs);
    fs.createFile = async (file, content) => {
      await createFile(file, content);
      if (isNodeDocumentPath(file)) writtenNodePaths.add(file);
    };
    const env = { fs };
    switch (sub) {
      case "history": {
        const target = oneTarget(positionals, nodeHelpText("history"));
        if (typeof target !== "string") return target;
        const nodeId = nodeRef(target);
        if (flags.version !== undefined) {
          const { readNodeVersion } = await import("../core/read/node-version.js");
          const node = await readNodeVersion(fs, nodeId, JSON.parse(flags.version));
          return {
            exitCode: 0,
            stdout: json ? JSON.stringify(node) + "\n" : node.text,
            stderr: "",
          };
        }
        const { start, limit } = pageBounds(numberFlag(flags, "start"), numberFlag(flags, "limit"));
        const { items, total } = await fs.history.nodeVersionPage(nodeId, start, limit);
        if (!total) throw nodeNotFound(nodeId);
        const result = pageItems(items, start, total);
        return print(workspaceReadPaths(result), json, formatReader);
      }
      case "create": {
        const checkoutWorkspace = await workspaceRootInCheckout(workspaceRoot, globals.cwd);
        const mutationPrint = async <T>(result: T, format: (value: T) => string) => {
          const readable = workspaceReadPaths(result);
          const { checkNodeWriteProblems } = await import("../fs/node-write-problems.js");
          const problems = await checkNodeWriteProblems(fs, checkoutWorkspace, [
            ...writtenNodePaths,
          ]);
          return print({ ...readable, workspaceRoot, problems }, json, () =>
            [format(readable), formatNodeWriteProblems(problems), `Workspace: ${workspaceRoot}`]
              .filter(Boolean)
              .join("\n"),
          );
        };
        if (flags.draft !== undefined) {
          const path = await import("node:path");
          const { openNodeDraft } = await import("../fs/node-draft-consumption.js");
          const { writeNodesDraft } = await import("../core/write/node-write-draft.js");
          const draft = await openNodeDraft(path.resolve(workspaceRoot, flags.draft), systemRoot);
          const result = await writeNodesDraft(env, draft.input, draft.store);
          return mutationPrint(result, (value) =>
            value.results.map((item) => `${item.nodeId}  ${item.path}`).join("\n"),
          );
        }
        const { createNode } = await import("../core/graph/ops.js");
        const { loadNodeCatalog } = await import("../core/graph/node-catalog.js");
        const name = oneTarget(positionals, nodeHelpText(sub));
        if (typeof name !== "string") return name;
        if (!flags.type)
          throw new CommandDiagnostic(
            "tent node create requires --type <type>",
            "tent node create --help",
          );
        let body = flags.body;
        if (body === "-") body = globals.stdin ?? (await readStdin());
        const nodeId = await createNode(env, {
          id: flags.id,
          name,
          type: flags.type,
          parentId: flags.parent ? nodeRef(flags.parent) : null,
          ...(body === undefined ? {} : { body }),
          files,
        });
        const node = (await loadNodeCatalog(fs)).byId.get(nodeId)!;
        return mutationPrint(
          { node: { nodeId, type: node.type, path: `.tent/${node.file}` } },
          (value) => `Created ${formatNode(value)}`,
        );
      }
    }
    return usage(nodeHelpText(sub));
  } catch (error) {
    const diagnostic =
      sub === "create" &&
      (error as NodeJS.ErrnoException).code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" &&
      /^Option '--draft(?: <value>)?' argument (?:missing|is ambiguous)/.test(
        (error as Error).message,
      )
        ? draftPathRequired()
        : error;
    return {
      exitCode: 1,
      stdout: "",
      stderr: cliErrorText(diagnostic, `tent node ${sub}`, errorContext) + "\n",
    };
  }
}
function printHelp(sub: string): NodeCommandResult {
  return { exitCode: 0, stdout: nodeHelpText(sub) + "\n", stderr: "" };
}
function parseFlags(args: string[]) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      file: { type: "string", multiple: true },
      ...Object.fromEntries(
        ["workspace", "id", "type", "parent", "body", "limit", "start", "draft", "version"].map(
          (key) => [key, { type: "string" as const }],
        ),
      ),
    },
  });
  const { file, ...rest } = values;
  return {
    positionals,
    flags: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)])),
    files: file ?? [],
  };
}
function nodeRef(value: string): string {
  if (!isNodeId(value)) throw new CommandDiagnostic(invalidNodeIdText(value));
  return value;
}

function oneTarget(positionals: string[], help: string): string | NodeCommandResult {
  return positionals.length === 1 ? positionals[0] : usage(help);
}

function numberFlag(flags: Record<string, string>, key: string) {
  return flags[key] === undefined ? undefined : Number(flags[key]);
}
function formatReader(value: unknown) {
  const result = value as {
    items: Record<string, unknown>[];
    page?: { hasMore: boolean; next?: number };
  };
  return (
    result.items
      .map((item) =>
        [
          item.commit,
          item.time ? formatCliTime(String(item.time)) : undefined,
          item.operation,
          (item.changes as { after?: { path: string }; before?: { path: string } }[] | undefined)
            ?.map((x) => x.after?.path ?? x.before?.path)
            .join(", "),
        ]
          .filter(Boolean)
          .join("  "),
      )
      .join("\n") + (result.page?.hasMore ? `\nNext: --start ${result.page.next}` : "")
  );
}
function formatNode(value: unknown) {
  const node = (value as { node?: { nodeId?: string; type?: string; path?: string } }).node;
  return node
    ? [node.nodeId, node.type, node.path].filter(Boolean).join("  ")
    : JSON.stringify(value);
}
function print(
  value: unknown,
  json: boolean,
  format: (value: unknown) => string,
): NodeCommandResult {
  return {
    exitCode: 0,
    stdout: (json ? JSON.stringify(value) : format(value)).trimEnd() + "\n",
    stderr: "",
  };
}
function usage(text: string): NodeCommandResult {
  return {
    exitCode: 1,
    stdout: "",
    stderr: cliErrorText(new Error(text.trimEnd()), "tent node") + "\n",
  };
}
async function readStdin() {
  let text = "";
  for await (const chunk of process.stdin) text += chunk.toString();
  return text;
}
