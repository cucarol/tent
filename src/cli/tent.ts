#!/usr/bin/env node

import * as path from "node:path";
import * as fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { workspaceRootFromSystemRoot } from "../core/base/paths.js";
import { readBuildIdentity, formatBuildIdentity } from "./build-identity.js";
import { cliErrorText, unknownCommandError } from "./error-text.js";
import { CommandDiagnostic } from "../core/base/validation-message.js";

const initUsage = "Usage: tent init [<path>]";
const initHelp = `${initUsage}

Creates an empty graph in <path>/.tent with its own history, and starts a Git repository there when the folder is in none.`;

export function isInWorkspaceSystemRoot(systemRoot: string): boolean {
  return workspaceRootFromSystemRoot(systemRoot) !== undefined;
}

export async function loadViewRuntime() {
  const [{ findTentSystemRoot }, { workspaceRootInCheckout }, { serveView }] = await Promise.all([
    import("../core/workspace/status.js"),
    import("./workspace-path.js"),
    import("./view-server.js"),
  ]);
  return { findTentSystemRoot, workspaceRootInCheckout, serveView };
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);

  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(helpText());
    return;
  }
  if (cmd === "version" || cmd === "--version" || cmd === "-v") {
    const { values } = parseArgs({
      args,
      options: {
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        workspace: { type: "string" },
      },
    });
    if (values.help) {
      console.log(
        "Usage: tent version [--json] [--workspace <path>]\nShow the local build identity and runtime path.",
      );
      return;
    }
    const identity = await readBuildIdentity(packageRoot());
    console.log(
      values.json
        ? JSON.stringify({ ...identity, runtimePath: fileURLToPath(import.meta.url) })
        : formatBuildIdentity(identity),
    );
    return;
  }

  if (cmd === "node" && (!args[0] || ["help", "--help", "-h"].includes(args[0]))) {
    console.log((await import("./node-commands.js")).nodeHelpText());
    return;
  }

  if (cmd === "hook") {
    const { runHookCommand } = await import("./hook.js");
    const { writeHookOutput } = await import("./stdout.js");
    const [sub, ...rest] = args;
    const result = await runHookCommand(sub ?? "help", rest, {
      packageRoot: packageRoot(),
      emit: writeHookOutput,
    });
    process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    process.exitCode = result.exitCode;
    return;
  }
  if (cmd === "init") {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: { help: { type: "boolean", short: "h" }, workspace: { type: "string" } },
    });
    if (values.help) {
      console.log(initHelp);
      return;
    }
    const target = values.workspace ?? positionals[0] ?? process.cwd();
    if (positionals.length > 1 || !target) return fail(initUsage);
    if (
      positionals[0] !== undefined &&
      values.workspace !== undefined &&
      path.relative(path.resolve(positionals[0]), path.resolve(values.workspace)) !== ""
    )
      return fail("The workspace path and --workspace must name the same directory.");
    await initTent(target);
    return;
  }
  if (cmd === "check" || cmd === "scan" || cmd === "export") {
    const { runWorkspaceCommand } = await import("./workspace-commands.js");
    const result = await runWorkspaceCommand(cmd, args);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
    return;
  }
  if (cmd === "load") {
    const { runLoadCommand } = await import("./load-command.js");
    const result = await runLoadCommand(args);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
    return;
  }

  if (cmd === "view") {
    await (await import("./view-command.js")).runViewCommand(args, packageRoot());
    return;
  }

  if (cmd === "explain") {
    const { runExplainCommand } = await import("./explain-command.js");
    const result = await runExplainCommand(args);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
    return;
  }

  if (cmd === "show") {
    const { runShowCommand } = await import("./show-command.js");
    const result = await runShowCommand(args);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
    return;
  }

  if (cmd === "node") {
    const { runNodeCommand } = await import("./node-commands.js");
    const [sub, ...rest] = args;
    const result = await runNodeCommand(sub, rest);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
    return;
  }

  return fail(
    cliErrorText(
      unknownCommandError("tent", cmd, [
        "init",
        "scan",
        "load",
        "check",
        "explain",
        "show",
        "view",
        "export",
        "node",
        "hook",
      ]),
      "tent",
    ),
  );
}

function fail(msg: string) {
  console.error(msg);
  process.exitCode = 1;
}

function packageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  if (path.basename(here) === "cli" && path.basename(path.dirname(here)) === "src") {
    return path.resolve(here, "../..");
  }
  return here;
}

function helpText(): string {
  return `Tent keeps a project's context as a graph in .tent/: the results the user wants, the inputs given to the work on them, and what that work has produced.

Run it inside a Workspace, or name one with --workspace <path>.

Set up
  tent init [<path>]                 Create an empty graph in <path>/.tent; the current folder when no path is given.
  tent scan [--draft <file>]         Draft a map of the project's parts with --draft; otherwise report what the map misses.

Read and record
  tent load <path>...                The Nodes covering these files, then each goal above them and its prompts.
  tent load <node-id>                The Node, what is under it, and the goals and prompts above it.
  tent node create <name> --type goal|prompt|output
                                     Add a Node.
  tent node history <node-id>        A Node's earlier versions.
  tent check                         Nodes that are not valid, and ids and files a Node names that are gone.
  tent explain <turn-id> --message -
                                     Tell the user what a turn did, when they ask.
  tent show <node-id>...             Ask the user to look at these Nodes; with no ids, stop asking.

Show
  tent view [--no-open]              Show the graph to the user in a browser.
  tent view --output <new-file>      Write the page with the graph as it stands into one HTML file.
  tent export --output <directory>   Copy the graph and its history to a new directory.

More
  tent hook start|stop --host codex|claude-code
                                     Run by the host's hooks, not by hand.
  tent <command> --help              Every option of that command.
  tent --version                     Version, commit and build time; tent version --json adds the runtime path.`;
}

async function initTent(target: string): Promise<void> {
  const { initializeTentWorkspace } = await import("../fs/workspace-init.js");
  const requestedRoot = path.resolve(target);
  const { initializeProjectGit } = await import("../fs/project-git.js");
  if (await initializeProjectGit(requestedRoot))
    console.log(`Initialized a Git repository in ${requestedRoot}`);
  const { repositoryCommand } = await import("../fs/repository-command.js");
  const { mainWorkspaceDirectory } = await import("../core/workspace/root-discovery.js");
  const checkoutRoot = (
    await repositoryCommand(requestedRoot, ["rev-parse", "--show-toplevel"])
  ).trim();
  const workspaceRoot = await mainWorkspaceDirectory(requestedRoot, checkoutRoot);
  if (await fs.lstat(path.join(workspaceRoot, ".tent")).catch(() => null))
    throw new CommandDiagnostic(
      `${workspaceRoot} already has a .tent/.`,
      "use it as it is; tent load <file> reads it",
    );
  await initializeTentWorkspace(workspaceRoot);
  console.log(`Created Tent: ${path.join(workspaceRoot, ".tent")}`);
}

// Resolve through realpath so Windows junctions / global-style symlink entries still match.
// Async IIFE (not top-level await): esbuild CLI target is es2021.
const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
const thisFile = path.resolve(fileURLToPath(import.meta.url));
const normalizeEntryPath = (value: string) =>
  process.platform === "win32" ? value.toLowerCase() : value;

void (async () => {
  if (!entry) return;
  const realEntry = await fs.realpath(entry).catch(() => entry);
  const realThisFile = await fs.realpath(thisFile).catch(() => thisFile);
  const isDirectEntry =
    normalizeEntryPath(realEntry) === normalizeEntryPath(realThisFile) ||
    normalizeEntryPath(realEntry) === normalizeEntryPath(realThisFile.replace(/\.ts$/i, ".js"));
  if (!isDirectEntry) return;
  await main();
})().catch((e) => {
  console.error(
    e instanceof CommandDiagnostic ? cliErrorText(e, "tent") : e instanceof Error ? e.message : e,
  );
  process.exit(1);
});
