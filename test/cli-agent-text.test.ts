import { captureFixtureDocuments } from "./scratch.js";
import { openTestFs, removeTestFixture } from "./node-fs.js";
import { initializeFixtureHistory } from "./scratch.js";
import { testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runNodeCommand, nodeHelpText } from "../src/cli/node-commands.js";
import { runLoadCommand } from "../src/cli/load-command.js";
import { scaffoldInWorkspace } from "./scaffold.js";

type Result = { exitCode: number; stdout: string; stderr: string };
const ok = (result: Result) => {
  assert.equal(result.exitCode, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /undefined|\[object Object\]/);
  return result.stdout;
};
const etag = (text: string) => {
  const value = /^ETag: (\S+)$/m.exec(text)?.[1];
  assert.ok(value, text);
  return value;
};

async function fixture(t: TestContext) {
  const scratch = path.resolve(testScratchRoot());
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "agent's text-"));
  t.after(async () => {
    assert.equal(path.dirname(root), scratch);
    await removeTestFixture(root, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 200,
    });
  });
  await scaffoldInWorkspace(root, {
    name: "Text",
    nodes: [{ id: "node-goal00", name: "Goal", type: "goal", body: "Goal body\n" }],
  });
  await fs.writeFile(path.join(root, "peer.txt"), "peer material");
  const peerFile = path.join(root, ".tent/Goal/Peer/Peer.md");
  await fs.mkdir(path.dirname(peerFile), { recursive: true });
  await fs.writeFile(
    peerFile,
    "---\nid: node-peer00\ntype: prompt\nresource: peer.txt\n---\nPeer body\n",
  );
  await initializeFixtureHistory(path.join(root, ".tent"));
  await captureFixtureDocuments(path.join(root, ".tent"));
  const globals = { workspace: root };
  const node = (sub: string, args: string[]) => runNodeCommand(sub, args, globals);
  const next = async (failure: Result, expected: RegExp) => {
    assert.equal(failure.exitCode, 1);
    assert.equal(failure.stdout, "");
    const lines = failure.stderr.trimEnd().split("\n");
    const last = lines.at(-1)!;
    assert.match(last, /^Next: tent /);
    assert.match(last, expected, failure.stderr);
    assert.equal(lines.filter((line) => line.startsWith("Next:")).length, 1);
    // Decode the host shell's single-quoted arguments and execute the suggested command.
    const tokens =
      process.platform === "win32"
        ? last.slice(6).match(/'(?:[^']|'')*'|[^\s]+/g)!
        : last
            .slice(6)
            .replaceAll(`'"'"'`, "\u0000")
            .match(/'[^']*'|[^\s]+/g)!;
    const comment = tokens.indexOf("#");
    const words = (comment < 0 ? tokens : tokens.slice(0, comment)).map((word) =>
      process.platform === "win32"
        ? word.startsWith("'")
          ? word.slice(1, -1).replaceAll("''", "'")
          : word
        : (word.startsWith("'") ? word.slice(1, -1) : word).replaceAll("\u0000", "'"),
    );
    assert.equal(words.shift(), "tent");
    const command = words.shift();
    assert.equal(command, "load", last);
    return ok(await runLoadCommand(words));
  };
  return {
    root,
    node,
    next,
    adapter: openTestFs(path.join(root, ".tent")),
  };
}

test("fixed-id creation refuses name/id collisions without overwriting and points to the existing Node", async (t) => {
  const { node, next, adapter } = await fixture(t);
  const args = [
    "Fixed",
    "--id",
    "node-fixed0",
    "--parent",
    "node-goal00",
    "--type",
    "prompt",
    "--body",
    "Original",
  ];
  assert.match(ok(await node("create", args)), /node-fixed0/);
  const before = await adapter.readFile("Goal/Fixed/Fixed.md"),
    head = await adapter.history.currentCommit();
  await next(await node("create", args), /tent load node-fixed0/);
  const duplicateName = await node("create", [
    "Fixed",
    "--id",
    "node-other0",
    "--parent",
    "node-goal00",
    "--type",
    "prompt",
    "--body",
    "Overwrite",
  ]);
  assert.equal(duplicateName.exitCode, 1);
  assert.equal(
    duplicateName.stderr,
    '"Fixed" is already the name of node-fixed0 under this goal.\nNext: edit that Node, or give this one another name\n',
  );
  await next(
    await node("create", [
      "Other",
      "--id",
      "node-fixed0",
      "--type",
      "prompt",
      "--parent",
      "node-goal00",
    ]),
    /tent load node-fixed0/,
  );
  assert.equal(await adapter.readFile("Goal/Fixed/Fixed.md"), before);
  assert.equal(await adapter.exists("Goal/Other"), false);
  assert.equal(await adapter.history.currentCommit(), head);
  ok(
    await node("create", [
      "Nested",
      "--id",
      "node-parent",
      "--type",
      "goal",
      "--parent",
      "node-goal00",
    ]),
  );
  ok(
    await node("create", [
      "Fixed",
      "--id",
      "node-nested",
      "--type",
      "prompt",
      "--parent",
      "node-parent",
    ]),
  );
});

test("unknown and removed top-level commands show one command list and runnable help", async () => {
  for (const args of [
    ["frob"],
    ["new", "--help"],
    ["workspace", "--help"],
    ["workspace", "check"],
    ["workspace", "scan"],
    ["workspace", "export"],
    ["workspace", "drift"],
    ["turn", "explain"],
    ["role", "desk"],
  ]) {
    const error = await promisify(execFile)(
      process.execPath,
      ["--import", "tsx", "src/cli/tent.ts", ...args],
      { windowsHide: true },
    ).then(
      () => assert.fail("Unknown command succeeded"),
      (error: { code: number; stdout: string; stderr: string }) => error,
    );
    assert.equal(error.code, 1);
    assert.equal(error.stdout, "");
    assert.equal(
      error.stderr.trimEnd(),
      `Unknown command: tent ${args[0]}\nCommands: init scan load check explain show view export node hook\nNext: tent --help`,
    );
  }
  const help = await promisify(execFile)(
    process.execPath,
    ["--import", "tsx", "src/cli/tent.ts", "--help"],
    {
      windowsHide: true,
    },
  );
  assert.equal(
    help.stdout.split("\n")[0],
    "Tent keeps a project's context as a graph in .tent/: the results the user wants, the inputs given to the work on them, and what that work has produced.",
  );
});

test("missing Nodes say where to find the id without writing", async (t) => {
  const { node, adapter } = await fixture(t);
  const head = await adapter.history.currentCommit();
  const failed = await node("create", ["Missing", "--type", "prompt", "--parent", "node-miss00"]);
  assert.equal(failed.exitCode, 1);
  assert.equal(
    failed.stderr,
    "No Node node-miss00.\nNext: copy the id from the Node's file, on its id: line\n",
  );
  assert.deepEqual(await node("history", ["node-miss00"]), failed);
  assert.equal(await adapter.history.currentCommit(), head);
});

test("create diagnostics distinguish invalid placement, missing draft paths and deleted ids", async (t) => {
  const { node, root } = await fixture(t);
  const cases = [
    [
      ["Under a prompt", "--type", "output", "--parent", "node-peer00"],
      "Only a goal has Nodes under it; the parent given is a prompt.\nNext: pass the goal it belongs under as --parent\n",
    ],
    [
      ["Second top", "--type", "goal"],
      "There is already a top goal.\nNext: add --parent <node-id>\n",
    ],
    [
      ["--draft"],
      "--draft takes the path of a draft file.\nNext: tent node create --draft <file>\n",
    ],
  ] as const;
  for (const [args, stderr] of cases)
    assert.deepEqual(await node("create", [...args]), { exitCode: 1, stdout: "", stderr });

  await fs.unlink(path.join(root, ".tent/Goal/Peer/Peer.md"));
  const deleted = await node("create", [
    "Reused",
    "--type",
    "output",
    "--parent",
    "node-goal00",
    "--id",
    "node-peer00",
  ]);
  assert.equal(deleted.exitCode, 1);
  assert.match(
    deleted.stderr,
    /^node-peer00 was the id of a Node that has been deleted; an id is used once\.\nNext: leave out --id, or see that Node with tent node history node-peer00 --workspace /,
  );
  assert.match(ok(await node("history", ["node-peer00"])), /Peer/);
});

test("Node help exposes creation and historical reads", () => {
  const help = nodeHelpText();
  for (const sub of ["create", "history"]) assert.match(help, new RegExp(`tent node ${sub} `));
  assert.match(nodeHelpText("create"), /\[--file <path>\]\.\.\./);
  assert.doesNotMatch(help, /--(?:description|tags|resource|source)\b/);
  assert.match(nodeHelpText("create"), /--draft/);
  assert.match(nodeHelpText("history"), /--version/);
  assert.doesNotMatch(
    help,
    /tent node (?:get|list|read-many|search|relations|tags|append|write|write-many|link-output)(?: |$)/,
  );
});

test("Next is directly executable by the host shell when the workspace contains spaces and an apostrophe", async (t) => {
  const { node } = await fixture(t);
  const create = ["Fixed", "--type", "prompt", "--parent", "node-goal00", "--id", "node-fixed0"];
  ok(await node("create", create));
  const failure = await node("create", create);
  const next = failure.stderr
    .trimEnd()
    .split("\n")
    .at(-1)!
    .replace(/^Next: /, "");
  const windows = process.platform === "win32";
  const define = windows
    ? "function tent { & $env:TENT_TEST_NODE --import tsx $env:TENT_TEST_ENTRY @args }; "
    : 'tent() { "$TENT_TEST_NODE" --import tsx "$TENT_TEST_ENTRY" "$@"; }; ';
  const { stdout, stderr } = await promisify(execFile)(
    windows ? "pwsh" : "/bin/sh",
    windows ? ["-NoProfile", "-NonInteractive", "-Command", define + next] : ["-c", define + next],
    {
      windowsHide: true,
      env: {
        ...process.env,
        TENT_TEST_NODE: process.execPath,
        TENT_TEST_ENTRY: path.resolve("src/cli/tent.ts"),
      },
    },
  );
  assert.equal(stderr, "");
  assert.match(stdout, /^Fixed \(prompt\): /);
});
