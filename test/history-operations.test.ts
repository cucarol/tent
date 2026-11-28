import { openTestFs, removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import test from "node:test";
import * as fs from "node:fs/promises";
import path from "node:path";
import { initializeFixtureWorkspace } from "./scratch.js";
import { createNode } from "../src/core/graph/ops.js";
import { testScratchRoot } from "./scratch.js";
import { captureNativeNodeEdits } from "../src/core/graph/node-native-capture.js";
import { editNode, readNodeFile } from "./node-edit.js";

test("observed edits, renames and deletes retain their history operations across locations", async (t) => {
  const workspace = await fs.mkdtemp(path.join(testScratchRoot(), "history-operations-"));
  t.after(() =>
    removeTestFixture(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  await initializeFixtureWorkspace(workspace);
  const adapter = openTestFs(path.join(workspace, ".tent"));
  const env = {
    fs: adapter,
  };
  const parentId = await createNode(env, { name: "Purpose", type: "goal", parentPath: "" });
  const id = await createNode(env, {
    parentId,
    name: "Alpha",
    type: "prompt",
    body: "Initial",
  });
  const first = (await adapter.history.nodeVersionPage(id, 0, 100)).items[0]!;
  assert.equal(first.operation, "node.create");

  const original = await adapter.readFile("Purpose/Alpha/Alpha.md");
  await fs.writeFile(
    path.join(workspace, ".tent/Purpose/Alpha/Alpha.md"),
    original.replace("Initial", "Editor input"),
  );
  await readNodeFile(adapter, id);
  assert.equal((await adapter.history.nodeVersionPage(id, 0, 100)).total, 1);
  await readNodeFile(adapter, id, { capture: true });
  await editNode(adapter, id, { body: "Saved fact" });
  const root = path.join(workspace, ".tent");
  await fs.rename(path.join(root, "Purpose/Alpha"), path.join(root, "Purpose/Beta"));
  await fs.rename(
    path.join(root, "Purpose/Beta/Alpha.md"),
    path.join(root, "Purpose/Beta/Beta.md"),
  );
  await captureNativeNodeEdits(adapter);
  await fs.unlink(path.join(root, "Purpose/Beta/Beta.md"));
  await captureNativeNodeEdits(adapter);
  const rows = (await adapter.history.nodeVersionPage(id, 0, 100)).items;
  assert.deepEqual(
    rows.map((row) => row.operation),
    ["node.create", "document.capture", "document.capture", "document.capture", "document.capture"],
  );
  assert.ok(rows.every((row) => row.objectIds.includes(id)));
  assert.equal(rows[3]!.changes[0]!.before!.path, "Purpose/Alpha/Alpha.md");
  assert.equal(rows[3]!.changes[0]!.after!.path, "Purpose/Beta/Beta.md");
  assert.equal(rows.at(-1)!.changes[0]!.before!.path, "Purpose/Beta/Beta.md");
  assert.equal(rows.at(-1)!.changes[0]!.after, undefined);

  const changes = await adapter.history.changesInRange({ from: first.commit });
  assert.deepEqual(
    changes.map((change) => change.operation),
    ["document.capture", "document.capture", "document.capture", "document.capture"],
  );
});
