import { openTestFs, removeTestFixture } from "./node-fs.js";
import { initializeFixtureRepository, testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { nodeHelpText, runNodeCommand } from "../src/cli/node-commands.js";
import { scaffoldInWorkspace } from "./scaffold.js";

test("Node help is offline and does not parse or read requested content", async () => {
  const globals = {
    workspace: path.resolve(testScratchRoot(), "missing-help-workspace"),
  };
  for (const [sub, args] of [
    ["help", []],
    ["--help", []],
    ["-h", []],
    ["create", ["-h", "--file", "missing.md#Heading"]],
    ["history", ["--help"]],
  ] as Array<[string, string[]]>) {
    const result = await runNodeCommand(sub, args, globals);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(result.stdout, nodeHelpText(sub) + "\n");
    assert.ok(!result.stdout.endsWith("\n\n"), sub);
  }
  assert.equal((await runNodeCommand("fork", ["node-unused"], globals)).exitCode, 1);
});

test("CLI validation errors name the command, argument and field instead of issue JSON", async (t) => {
  const scratch = path.resolve(testScratchRoot());
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(path.join(scratch, "cli-validation-"));
  t.after(() =>
    removeTestFixture(root, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 200,
    }),
  );
  const workspace = path.join(root, "workspace");
  initializeFixtureRepository(workspace);
  await scaffoldInWorkspace(workspace, { name: "Validation" });
  const globals = { workspace };
  const validItem = { ref: "ok", name: "Valid", type: "goal", body: "Purpose" };
  for (const [item, field, message] of [
    [{ name: "Missing ref", type: "prompt" }, "ref", "ref is required"],
    [{ ref: "bad", type: "prompt" }, "name", "name is required"],
    [{ ref: "bad", name: "Missing type" }, "type", "type is required"],
    [{ ref: 12, name: "Wrong type", type: "prompt" }, "ref", "expected string"],
    [{ ...validItem, ref: "bad", body: 12 }, "body", "expected string"],
    [{ ...validItem, ref: "bad", files: "input.md" }, "files", "files is a list of paths"],
  ] as const) {
    await writeFile(
      path.join(workspace, "invalid.json"),
      JSON.stringify({ items: [validItem, item] }),
    );
    const rejected = await runNodeCommand("create", ["--draft", "invalid.json"], globals);
    assert.equal(rejected.exitCode, 1);
    assert.equal(rejected.stdout, "");
    assert.ok(rejected.stderr.startsWith(`tent node create: items[1].${field}: `), rejected.stderr);
    assert.ok(rejected.stderr.includes(message), rejected.stderr);
    assert.equal(await openTestFs(path.join(workspace, ".tent")).exists("Valid"), false);
  }
});

test("Node help exposes retained creation and history syntax without removed commands", () => {
  assert.match(nodeHelpText("create"), /create --draft <file>/);
  assert.match(nodeHelpText("history"), /--version <version>/);
  assert.doesNotMatch(
    nodeHelpText(),
    /tent node (?:get|write|append|search|read-many|write-many|list|tags|link-output)\b/,
  );
});
