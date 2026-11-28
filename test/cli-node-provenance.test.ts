import { removeTestFixture } from "./node-fs.js";
import { initializeFixtureRepository, testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { runNodeCommand, nodeHelpText } from "../src/cli/node-commands.js";
import { scaffoldInWorkspace } from "./scaffold.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "cli-provenance-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  initializeFixtureRepository(root);
  const id = "node-decide";
  await scaffoldInWorkspace(root, {
    name: "Actors",
    nodes: [{ id, name: "Decision", type: "goal", body: "## Choice\nFirst.\n" }],
  });
  const document = path.join(root, ".tent/Decision/Decision.md");
  return { globals: { workspace: root }, document, id };
}

test("CLI restore has no command or help entry", async (t) => {
  const f = await fixture(t);
  const before = await fs.readFile(f.document, "utf8");
  const result = await runNodeCommand("restore", [f.id], f.globals);
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /Unknown command/);
  assert.doesNotMatch(nodeHelpText(), /\brestore\b/);
  assert.doesNotMatch(nodeHelpText("restore"), /\brestore\b/);
  assert.equal(await fs.readFile(f.document, "utf8"), before);
});
