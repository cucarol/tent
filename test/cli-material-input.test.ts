import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { runLoadCommand } from "../src/cli/load-command.js";
import { runWorkspaceCommand } from "../src/cli/workspace-commands.js";
import { parseFrontmatter } from "../src/core/base/frontmatter.js";
import { graphFixture } from "./graph-fixture.js";

test("repeatable --file declarations are Workspace-relative when invoked from a nested directory", async (t) => {
  const f = await graphFixture(t);
  await f.projectFile("docs/req.md", "# Requirements\n\nFirst.\n");
  await f.projectFile("docs/proof.txt", "Proof.\n");
  const cwd = path.join(f.workspace, "nested", "deeper");
  await fs.mkdir(cwd, { recursive: true });
  const args = ["--type", "output", "--parent", "node-top000"];
  const files = ["docs/req.md#Requirements", "docs/proof.txt", "docs/"];
  const result = await runNodeCommand(
    "create",
    ["Evidence", ...args, ...files.flatMap((file) => ["--file", file])],
    { cwd, json: true },
  );
  assert.equal(result.exitCode, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.workspaceRoot, f.workspace);
  assert.deepEqual(receipt.problems, []);
  const raw = await fs.readFile(path.join(f.workspace, receipt.node.path), "utf8");
  assert.deepEqual(parseFrontmatter(raw).data, { id: receipt.node.nodeId, type: "output", files });

  const text = await runNodeCommand("create", ["Human output", ...args], { cwd });
  assert.equal(text.exitCode, 0, text.stderr);
  assert.ok(text.stdout.endsWith("Workspace: " + f.workspace + "\n"));
});

test("node create rejects each removed option and rejects URLs in --file", async (t) => {
  const f = await graphFixture(t);
  const args = ["Never written", "--type", "output", "--parent", "node-top000"];
  for (const [option, value] of [
    ["--resource", "docs/"],
    ["--source", "docs/"],
    ["--description", "Summary"],
    ["--tags", "example"],
    ["--file", "https://example.test/file"],
  ]) {
    const result = await runNodeCommand("create", [...args, option, value], {
      workspace: f.workspace,
    });
    assert.equal(result.exitCode, 1, result.stdout);
  }
  await assert.rejects(fs.access(path.join(f.systemRoot, "Top", "Never written")), {
    code: "ENOENT",
  });
});

test("help and Node creation use the exact files and type diagnostics", async (t) => {
  const load = await runLoadCommand(["--help"]);
  assert.equal(
    load.stdout.split("\n")[3],
    "Lists pointers, not contents: each Node's name, type, path and the opening of its body.",
  );
  const check = await runWorkspaceCommand("check", ["--help"]);
  assert.equal(
    check.stdout.split("\n")[2],
    "Reports Nodes that are not valid, ids no Node has, and files entries that match nothing. Exits 1 when it finds any.",
  );
  const { workspace } = await graphFixture(t);
  const args = ["Proposed", "--parent", "node-top000"];
  for (const [flags, stderr] of [
    [["--type", "output", "--file", " "], "files: an entry cannot be empty\n"],
    [
      ["--type", "output", "--file", "first.md", "--file", "https://example.test/file"],
      "files[1]: an entry is a path from the Workspace root, with /\n",
    ],
    [["--type", "unknown"], "--type is goal, prompt or output.\nNext: tent node create --help\n"],
  ] as const) {
    assert.deepEqual(await runNodeCommand("create", [...args, ...flags], { workspace }), {
      exitCode: 1,
      stdout: "",
      stderr,
    });
  }
});
