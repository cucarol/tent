import { removeTestFixture } from "./node-fs.js";
import { openTestFs } from "./node-fs.js";
import { testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createNode } from "../src/core/graph/ops.js";
import { loadTent } from "../src/core/store/tree.js";
import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import { scaffoldInWorkspace } from "./scaffold.js";
import { initializeFixtureHistory } from "./scratch.js";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const scratch = path.resolve(testScratchRoot());
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(path.join(scratch, "node-create-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  await scaffoldInWorkspace(root, { name: "Create fixture" });
  return openTestFs(path.join(root, ".tent"));
}

test("invalid initial references never publish a partial Node", async (t) => {
  const adapter = await fixture(t);
  const env = { fs: adapter };
  await assert.rejects(
    createNode(env, {
      parentPath: "",
      name: "invalid",
      type: "output",
      body: "fact",
      files: [""],
    }),
  );
  assert.equal(await adapter.exists("invalid"), false);
  assert.equal((await loadTent(adapter)).byPath.has("invalid"), false);
});

for (const state of ["missing", "duplicate", "invalid"] as const) {
  test(`creation by parent ID rejects a ${state} parent without writing`, async (t) => {
    const adapter = await fixture(t);
    await initializeFixtureHistory(path.join(adapter.workspaceRoot!, ".tent"));
    const env = { fs: adapter };
    if (state !== "missing") {
      await adapter.writeFile(
        "Parent/Parent.md",
        `---\nid: node-parent\ntype: ${state === "invalid" ? "unknown" : "goal"}\n---\nParent\n`,
      );
    }
    if (state === "duplicate")
      await adapter.writeFile("Copy/Copy.md", "---\nid: node-parent\ntype: goal\n---\nCopy\n");
    const head = await adapter.history.currentCommit();
    const writes: string[] = [];
    const write = adapter.createFile.bind(adapter);
    t.mock.method(adapter, "createFile", async (file: string, raw: string) => {
      writes.push(file);
      await write(file, raw);
    });
    await assert.rejects(
      createNode(env, { parentId: "node-parent", name: "Child", type: "prompt" }),
      state === "duplicate" ? /Duplicate node id/ : { message: "No Node node-parent." },
    );
    assert.deepEqual(writes, []);
    assert.equal(await adapter.history.currentCommit(), head);
    assert.equal(await adapter.exists("Parent/Child"), false);
  });
}

test("a host save between create preflight and publication is never overwritten", async (t) => {
  const adapter = await fixture(t);
  const create = adapter.createFile.bind(adapter);
  const prior = "---\nid: node-other0\ntype: output\n---\nUser content\n";
  t.mock.method(adapter, "createFile", async (file: string, raw: string) => {
    await adapter.writeFile(file, prior);
    await create(file, raw);
  });
  await assert.rejects(
    createNode(
      { fs: adapter },
      { parentPath: "", name: "New", type: "goal", body: "Other content" },
    ),
    { code: "EEXIST" },
  );
  assert.equal(await adapter.readFile("New/New.md"), prior);
  assert.equal(await adapter.history.currentCommit(), null);
});
