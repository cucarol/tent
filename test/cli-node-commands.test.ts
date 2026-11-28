import { openTestFs, removeTestFixture } from "./node-fs.js";
import { initializeFixtureHistory, testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { nodeHelpText, runNodeCommand } from "../src/cli/node-commands.js";
import { scaffoldInWorkspace } from "./scaffold.js";
import { parseFrontmatter } from "../src/core/base/frontmatter.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "node-cli-"));
  t.after(() =>
    removeTestFixture(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  await scaffoldInWorkspace(root, {
    name: "Node commands",
    nodes: [{ id: "node-parent", name: "Parent", type: "goal", body: "Parent body" }],
  });
  const tent = openTestFs(path.join(root, ".tent"));
  await initializeFixtureHistory(path.join(root, ".tent"));
  const cli = async (sub: string, args: string[], stdin?: string) => {
    const result = await runNodeCommand(sub, args, { workspace: root, json: true, stdin });
    assert.equal(result.exitCode, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const read = async (file: string) =>
    parseFrontmatter(await fs.readFile(path.join(root, file), "utf8"));
  return { root, tent, cli, read };
}

test("create stores repeated Workspace files and stdin under the selected parent", async (t) => {
  const { root, cli, read } = await fixture(t);
  await fs.mkdir(path.join(root, "docs"));
  await fs.writeFile(path.join(root, "docs/spec.md"), "# Part\nFacts");
  await fs.writeFile(path.join(root, "docs/comments.md"), "# Comments");
  const created = (
    await cli(
      "create",
      [
        "Child",
        "--id",
        "node-child0",
        "--parent",
        "node-parent",
        "--type",
        "output",
        "--body",
        "-",
        "--file",
        "docs/spec.md#Part",
        "--file",
        "docs/comments.md",
      ],
      "Exact body\n",
    )
  ).node;
  assert.equal(created.nodeId, "node-child0");
  assert.equal(created.path, ".tent/Parent/Child/Child.md");
  const saved = await read(created.path);
  assert.equal(saved.body, "Exact body\n");
  assert.deepEqual(saved.data.files, ["docs/spec.md#Part", "docs/comments.md"]);
});

test("create validates identity, parent and safe names before publishing a Node", async (t) => {
  const { root, cli, read } = await fixture(t);
  await cli("create", [
    "Existing",
    "--id",
    "node-exist0",
    "--type",
    "prompt",
    "--parent",
    "node-parent",
  ]);
  for (const [args, message] of [
    [
      ["Duplicate", "--id", "node-exist0", "--type", "goal", "--parent", "node-parent"],
      /node-exist0 already exists/,
    ],
    [["Missing parent", "--parent", "node-missng", "--type", "prompt"], /No Node node-missng/],
    [
      ["../Escape", "--type", "prompt", "--parent", "node-parent"],
      /Node name cannot contain path separators/,
    ],
    [
      ["Invalid type", "--type", "output-asset", "--parent", "node-parent"],
      /--type is goal, prompt or output/,
    ],
    [["Missing type", "--parent", "node-parent"], /requires --type/],
    [["Second top", "--type", "goal"], /already a top goal/],
  ] as const) {
    const result = await runNodeCommand("create", [...args], { workspace: root });
    assert.equal(result.exitCode, 1, JSON.stringify(args));
    assert.match(result.stderr, message);
  }
  assert.equal((await read(".tent/Parent/Existing/Existing.md")).data.id, "node-exist0");
  assert.deepEqual((await fs.readdir(path.join(root, ".tent/Parent"))).sort(), [
    "Existing",
    "Parent.md",
  ]);
  assert.equal((await fs.readdir(path.join(root, ".tent"))).includes("Second top"), false);
});

test("all three Node types use the same explicit material creation path", async (t) => {
  const { root, cli, read } = await fixture(t);
  await fs.mkdir(path.join(root, "src"));
  for (const type of ["goal", "prompt", "output"]) {
    const created = (
      await cli("create", [
        type,
        "--type",
        type,
        "--parent",
        "node-parent",
        "--file",
        "src/",
        "--body",
        "Facts",
      ])
    ).node;
    const saved = await read(created.path);
    assert.equal(saved.data.type, type);
    assert.deepEqual(saved.data.files, ["src/"]);
    assert.equal(saved.body, "Facts");
  }
});

test("removed Node commands and creation flags reject without capturing or rewriting native edits", async (t) => {
  const { root, tent, cli } = await fixture(t);
  const created = (
    await cli("create", [
      "Kept",
      "--id",
      "node-kept00",
      "--type",
      "prompt",
      "--parent",
      "node-parent",
      "--body",
      "Before",
    ])
  ).node;
  const filename = path.join(root, created.path);
  await fs.writeFile(
    filename,
    (await fs.readFile(filename, "utf8")).replace("Before", "Native edit awaiting capture"),
  );
  const before = await fs.readFile(filename, "utf8");
  const head = await tent.history.currentCommit();
  const calls: Array<[string, string[]]> = [
    ...[
      "get",
      "list",
      "read-many",
      "search",
      "tags",
      "write",
      "write-many",
      "append",
      "create-many",
      "link-output",
      "get-section",
      "write-section",
      "type",
      "diff",
    ].map((command): [string, string[]] => [command, ["node-kept00"]]),
    ...[
      "--description",
      "--resource",
      "--source",
      "--sources-json",
      "--tags",
      "--card",
      "--role",
    ].map((flag): [string, string[]] => [
      "create",
      ["Rejected", "--type", "output", "--parent", "node-parent", flag, "{}"],
    ]),
  ];
  for (const [command, args] of calls) {
    const result = await runNodeCommand(command, args, { workspace: root });
    assert.equal(result.exitCode, 1, command);
    assert.equal(result.stdout, "", command);
    assert.match(result.stderr, command === "create" ? /Unknown option/ : /Unknown command/);
    assert.equal(await fs.readFile(filename, "utf8"), before, command);
    assert.equal(await tent.history.currentCommit(), head, command);
  }
  await assert.rejects(fs.stat(path.join(root, ".tent/Parent/Rejected")), { code: "ENOENT" });
  assert.doesNotMatch(
    nodeHelpText(),
    /tent node (?:get|list|write|append|search|tags|link-output)\b/,
  );
});

test("history --version prints exact complete bytes after moves and deletion and rejects missing paths", async (t) => {
  const { root, tent, cli } = await fixture(t);
  const body = "A full retained paragraph.\r\n".repeat(6000) + "trailing spaces  \r\n\r\n";
  const created = (
    await cli("create", [
      "Historical",
      "--type",
      "output",
      "--parent",
      "node-parent",
      "--body",
      body,
    ])
  ).node;
  const raw = await fs.readFile(path.join(root, created.path), "utf8");
  const listing = await cli("history", [created.nodeId]);
  const original = listing.items.find(
    (item: { operation: string }) => item.operation === "node.create",
  ).changes[0].after;
  const selector = JSON.stringify(original);
  const moved = path.join(root, ".tent/Parent/Renamed");
  await fs.rename(path.dirname(path.join(root, created.path)), moved);
  const result = await runNodeCommand("history", [created.nodeId, "--version", selector], {
    workspace: root,
  });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout, raw);
  const json = await cli("history", [created.nodeId, "--version", selector]);
  assert.equal(json.text, raw);
  await fs.unlink(path.join(moved, "Historical.md"));
  const deleted = (await cli("history", [created.nodeId])).items.find(
    (item: { changes: { after?: unknown }[] }) => item.changes.every((change) => !change.after),
  ).commit;
  const missing = await runNodeCommand(
    "history",
    [created.nodeId, "--version", JSON.stringify({ ...original, commit: deleted })],
    { workspace: root },
  );
  assert.equal(missing.exitCode, 1);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /Document absent at SQLite event/);
  assert.equal(
    (await runNodeCommand("history", [created.nodeId, "--version", selector], { workspace: root }))
      .stdout,
    raw,
  );
  const head = await tent.history.currentCommit();
  for (const args of [
    [created.nodeId, "--version", "f".repeat(64)],
    [created.nodeId, "--version", original.commit],
    [created.nodeId, "--version", JSON.stringify({ commit: original.commit })],
    [created.nodeId, "--version", JSON.stringify({ ...original, path: "Absent/Absent.md" })],
    [created.nodeId, "--version", selector, "--limit", "1"],
  ]) {
    assert.equal((await runNodeCommand("history", args, { workspace: root })).exitCode, 1);
    assert.equal(await tent.history.currentCommit(), head);
  }
});

test("history --version reads an unchanged Node in another event and verifies its identity", async (t) => {
  const { root, cli } = await fixture(t);
  const created = (
    await cli("create", [
      "Original",
      "--type",
      "prompt",
      "--parent",
      "node-parent",
      "--body",
      "Facts",
    ])
  ).node;
  const original = (await cli("history", [created.nodeId])).items[0].changes[0].after;
  const raw = await fs.readFile(path.join(root, created.path), "utf8");
  const other = (
    await cli("create", [
      "Other",
      "--type",
      "goal",
      "--parent",
      "node-parent",
      "--body",
      "Other facts",
    ])
  ).node;
  const otherVersion = (await cli("history", [other.nodeId])).items[0].changes[0].after;
  assert.equal(
    (
      await cli("history", [
        created.nodeId,
        "--version",
        JSON.stringify({
          ...original,
          commit: otherVersion.commit,
        }),
      ])
    ).text,
    raw,
  );
  const wrong = await runNodeCommand(
    "history",
    [created.nodeId, "--version", JSON.stringify(otherVersion)],
    { workspace: root },
  );
  assert.equal(wrong.exitCode, 1);
  assert.equal(wrong.stdout, "");
  assert.match(wrong.stderr, /belongs to another Node/);
});

test("history --version returns exact bytes, retired fields included", async (t) => {
  const { tent, cli } = await fixture(t);
  const created = (
    await cli("create", [
      "Old",
      "--id",
      "node-old000",
      "--type",
      "prompt",
      "--parent",
      "node-parent",
    ])
  ).node;
  const historical =
    "---\r\nid: node-old000\r\ntype: custom\r\ncustom: true\r\n---\r\nHistorical bytes  \r\n\r\n";
  const saved = await tent.history.capture([{ path: "Parent/Old/Old.md", raw: historical }], {
    operation: "test.old-document",
  });
  assert.equal(
    (await cli("history", [created.nodeId, "--version", JSON.stringify(saved.versions[0])])).text,
    historical,
  );
});
