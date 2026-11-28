import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { runWorkspaceCommand } from "../src/cli/workspace-commands.js";
import { type NodeWriteBatchInput } from "../src/core/write/node-write-batch.js";
import { git } from "./helpers.js";
import { graphFixture } from "./graph-fixture.js";

test("scan writes an editable draft with full evidence; finishing the draft cleans the scan", async (t) => {
  const f = await graphFixture(t, false);
  await f.projectFile("README.md", "# Product");
  await f.projectFile("src/source file.ts", "export {};");
  await f.projectFile("test/a.test.ts", "test();");
  await git(f.workspace, "add", ".");
  await git(f.workspace, "commit", "-m", "initial");
  const filename = path.join(f.workspace, "draft.json");
  const report = path.join(f.workspace, "draft.report.json");
  const options = { workspace: f.workspace, json: true };
  const scan = () => runWorkspaceCommand("scan", ["--draft", "draft.json"], options);
  assert.equal((await scan()).exitCode, 0);
  const original = await fs.readFile(filename, "utf8");
  const batch = JSON.parse(original) as NodeWriteBatchInput;
  assert.deepEqual(
    batch.items.map((entry) => entry.type),
    ["output", "output", "output"],
  );
  assert.ok(batch.items.some((entry) => entry.files?.includes("src/")));
  const lines = (await fs.readFile(report, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.ok(
    lines
      .find((line) => line.part?.files.includes("test/a.test.ts"))
      ?.part.tests.includes("test/a.test.ts"),
  );
  assert.equal((await scan()).exitCode, 1);
  assert.equal(await fs.readFile(filename, "utf8"), original);

  batch.items.unshift({ ref: "top", name: "Product", type: "goal", body: "Why it exists." });
  for (const entry of batch.items.slice(1)) entry.parent = "@top";
  await fs.writeFile(filename, JSON.stringify(batch));
  const save = () => runNodeCommand("create", ["--draft", filename], options);
  const top = await save();
  assert.equal(top.exitCode, 0, top.stderr);
  assert.equal(JSON.parse(top.stdout).results.length, 1);
  assert.equal((await runWorkspaceCommand("scan", [], options)).exitCode, 1);
  const remaining = JSON.parse(await fs.readFile(filename, "utf8")) as NodeWriteBatchInput;
  for (const entry of remaining.items) entry.body = "What this part does.";
  await fs.writeFile(filename, JSON.stringify(remaining));
  const saved = await save();
  assert.equal(saved.exitCode, 0, saved.stderr);
  assert.equal(JSON.parse(saved.stdout).results.length, 3);
  for (const file of [filename, report]) await assert.rejects(fs.access(file), { code: "ENOENT" });
  assert.deepEqual(await runWorkspaceCommand("scan", [], { workspace: f.workspace }), {
    exitCode: 0,
    stdout: "",
    stderr: "",
  });
});
