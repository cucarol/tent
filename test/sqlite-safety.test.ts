import { openTestFs, removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { scaffoldInWorkspace } from "./scaffold.js";
import { testScratchRoot } from "./scratch.js";
import { captureNativeNodeEdits } from "../src/core/graph/node-native-capture.js";
import { editNode, readNodeFile, saveNodesBatch } from "./node-edit.js";
import { readNodeVersion } from "../src/core/read/node-version.js";

async function fixture(t: TestContext) {
  const workspace = await fs.mkdtemp(path.join(testScratchRoot(), "sqlite-safety-"));
  t.after(() => removeTestFixture(workspace, { recursive: true, force: true }));
  await scaffoldInWorkspace(workspace, {
    name: "Safety",
    nodes: [{ name: "Top", id: "node-topp00", type: "goal" }],
  });
  const root = path.join(workspace, ".tent");
  const adapter = openTestFs(root);
  const env = { fs: adapter };
  await Promise.all(
    Array.from({ length: 112 }, (_, i) => {
      const suffix = String(i).padStart(3, "0");
      return adapter.writeFile(
        "Top/N" + suffix + "/N" + suffix + ".md",
        "---\nid: node-nod" + suffix + "\ntype: prompt\n---\nold " + i + "\n",
      );
    }),
  );
  assert.deepEqual((await captureNativeNodeEdits(adapter)).invalidNodes, []);
  return { workspace, root, adapter, env };
}
function batchInput() {
  return {
    items: Array.from({ length: 112 }, (_, i) => ({
      parent: "node-topp00",
      ref: `m${i}`,
      id: `node-new${String(i).padStart(3, "0")}`,
      name: `M${String(i).padStart(3, "0")}`,
      type: "prompt",
      body: `new ${i}\n`,
    })),
  };
}

test("SQLite retains native Markdown edits exactly and keeps unchanged peer versions", async (t) => {
  const { adapter, root } = await fixture(t),
    before = (await adapter.history.pathVersions("Top/N000/N000.md")).latest!,
    peer = await adapter.history.pathVersions("Top/N001/N001.md");
  const raw = (await adapter.readFile("Top/N000/N000.md")) + "NATIVE\n";
  await fs.writeFile(path.join(root, "Top/N000/N000.md"), raw);
  assert.deepEqual((await captureNativeNodeEdits(adapter)).invalidNodes, []);
  const selected = await readNodeFile(adapter, "node-nod000", { capture: true });
  assert.equal(selected.raw, raw);
  assert.equal(await adapter.history.read(selected.version!), raw);
  assert.match(await adapter.history.read(before), /old 0/);
  assert.deepEqual(await adapter.history.pathVersions("Top/N001/N001.md"), peer);
});

test("SQLite retains all 112 documents from a Core batch save in one event", async (t) => {
  const { adapter, env } = await fixture(t),
    result = await saveNodesBatch(env, batchInput());
  assert.equal(result.results.length, 112);
  const event = (await adapter.history.changesInRange({ to: result.commit })).at(-1)!;
  assert.equal(event.operation, "node.write-many");
  assert.equal(event.changes.length, 112);
  const versions = result.results.map((r) => ({
    commit: result.commit!,
    path: `${r.path}/${path.posix.basename(r.path)}.md`,
  }));
  const retained = await adapter.history.readVersions(versions);
  for (let i = 0; i < versions.length; i++)
    assert.equal(retained[i], await adapter.readFile(versions[i]!.path));
});

test("SQLite reads retained historical bytes and records ABA edits as new versions", async (t) => {
  const { adapter, root, env } = await fixture(t);
  const source = { version: (await adapter.history.pathVersions("Top/N000/N000.md")).latest! },
    old = { raw: await adapter.history.read(source.version) };
  await editNode(adapter, "node-nod000", { body: "CURRENT\n" });
  assert.match((await readNodeFile(adapter, "node-nod000")).body, /CURRENT/);
  assert.equal(await adapter.history.read(source.version), old.raw);
  assert.equal((await readNodeVersion(adapter, "node-nod000", source.version)).text, old.raw);
  await fs.writeFile(path.join(root, "Top/N000/N000.md"), old.raw);
  assert.deepEqual((await captureNativeNodeEdits(adapter)).invalidNodes, []);
  assert.notEqual(
    (await adapter.history.pathVersions("Top/N000/N000.md")).latest!.commit,
    source.version.commit,
  );
  const archived = await editNode(adapter, "node-nod002", {
      frontmatter: { status: "deprecated" },
    }),
    archivedRaw = await readNodeFile(adapter, "node-nod002");
  await editNode(adapter, "node-nod002", {
    body: "intervening",
  });
  await fs.writeFile(path.join(root, "Top/N002/N002.md"), archivedRaw.raw);
  await captureNativeNodeEdits(adapter);
  assert.notEqual(
    (await adapter.history.pathVersions("Top/N002/N002.md")).latest!.commit,
    archived.version?.commit,
  );
  assert.equal(
    await adapter.history.read({ commit: archived.version?.commit!, path: "Top/N002/N002.md" }),
    archivedRaw.raw,
  );
  const reactivated = await editNode(adapter, "node-nod002", {
    frontmatter: { status: "stable" },
  });
  assert.match(reactivated.raw, /status: stable/);
});

test("competing SQLite captures use the committed parent and preimage", async (t) => {
  const { adapter, root } = await fixture(t);
  const other = openTestFs(root);
  t.after(() => other.close());
  const file = "Top/N000/N000.md";
  const first = await adapter.history.currentCommit();
  const raw = await adapter.readFile(file);
  await Promise.all([
    adapter.history.capture([{ path: file, raw: raw + "A" }]),
    other.history.capture([{ path: file, raw: raw + "B" }]),
  ]);
  const [a, b] = await adapter.history.changesInRange({ from: first! });
  assert.equal(a!.parent, first);
  assert.equal(b!.parent, a!.commit);
  assert.equal(
    await adapter.history.read(b!.changes[0]!.before!),
    await adapter.history.read(a!.changes[0]!.after!),
  );
});
