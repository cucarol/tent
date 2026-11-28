import { openTestFs, removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { parseFrontmatter } from "../src/core/base/frontmatter.js";
import { type NodeWriteBatchInput } from "../src/core/write/node-write-batch.js";
import { createNode } from "../src/core/graph/ops.js";
import { scaffoldInWorkspace } from "./scaffold.js";
import { initializeFixtureHistory, testScratchRoot } from "./scratch.js";
import { readNodeFile, saveNodesBatch } from "./node-edit.js";

async function fixture(t: TestContext) {
  const workspace = await mkdtemp(path.join(testScratchRoot(), "node-write-batch-"));
  t.after(async () => {
    await fs.close();
    await removeTestFixture(workspace, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 200,
    });
  });
  await scaffoldInWorkspace(workspace, { name: "Batch" });
  const root = path.join(workspace, ".tent"),
    fs = openTestFs(root);
  await initializeFixtureHistory(root);

  const env = { fs };
  const id = await createNode(env, {
    name: "Existing",
    parentPath: "",
    type: "goal",
    body: "old body\n",
  });
  const existing = await readNodeFile(fs, id);
  return { env, fs, root, existing };
}

test("batch creates forward parents and mutual links and captures once and keeps Node links by id", async (t) => {
  const { env, fs, existing } = await fixture(t);
  const before = await fs.history.currentCommit();
  const capture = fs.history.capture.bind(fs.history);
  let captures = 0;
  fs.history.capture = async (changes, metadata) => {
    captures++;
    return capture(changes, metadata);
  };
  const result = await saveNodesBatch(env, {
    items: [
      {
        ref: "child",
        parent: "@parent",
        name: "Child",
        type: "prompt",
        body: "[parent](@parent)\n[peer][peer]\n\n[peer]: @peer\nCode `@missing`",
        files: ["docs/peer.md"],
      },
      {
        ref: "peer",
        parent: existing.nodeId,
        name: "Peer",
        type: "output",
        body: "[child](@child)",
        files: ["src/child.ts"],
      },
      { ref: "parent", parent: existing.nodeId, name: "Parent", type: "goal" },
    ],
  });
  assert.equal(captures, 1);
  assert.deepEqual(
    result.results.map((n) => n.path),
    ["Existing/Parent/Child", "Existing/Peer", "Existing/Parent"],
  );
  for (const node of result.results) {
    const name = node.path.split("/").at(-1)!;
    const raw = await fs.readFile(`${node.path}/${name}.md`);
    assert.equal("generated" in parseFrontmatter(raw).data, false);
  }
  const child = parseFrontmatter(await fs.readFile("Existing/Parent/Child/Child.md"));
  assert.ok(child.body.includes("[parent](" + result.results[2]!.nodeId + ")"));
  assert.ok(child.body.includes("[peer]: " + result.results[1]!.nodeId));
  assert.ok(child.body.includes("`@missing`"));
  assert.deepEqual(child.data.files, ["docs/peer.md"]);
  const commits = await fs.history.changesInRange({ from: before! });
  assert.equal(commits.length, 1);
  assert.equal(commits[0]!.commit, result.commit);
  assert.equal(commits[0]!.operation, "node.write-many");
  assert.equal(commits[0]!.changes.length, 3);
});

for (const failure of [
  "validation",
  "cycle",
  "unknown-parent",
  "unknown-link",
  "invalid-file",
  "duplicate-ref",
  "duplicate-path",
] as const) {
  test(`batch ${failure} preflight leaves files, directories and history untouched`, async (t) => {
    const { env, fs, existing } = await fixture(t);
    const initialHead = await fs.history.currentCommit();
    const create: NodeWriteBatchInput["items"][number] = {
      ref: "new",
      parent: existing.nodeId,
      name: "New",
      type: "output",
    };
    const items: NodeWriteBatchInput["items"] = [create];
    if (failure === "validation")
      items.push({
        ref: "invalid",
        parent: existing.nodeId,
        name: "Invalid",
        type: "output",
        files: [""],
      });
    if (failure === "cycle") {
      create.parent = "@later";
      items.push({ ref: "later", parent: "@new", name: "Later", type: "goal" });
    }
    if (failure === "unknown-parent") create.parent = "@missing";
    if (failure === "unknown-link") create.body = "[missing](@missing)";
    if (failure === "invalid-file") create.files = ["../missing"];
    if (failure === "duplicate-ref") items.push({ ...create, name: "Other" });
    if (failure === "duplicate-path") items.push({ ...create, ref: "other" });
    const write = fs.createFile.bind(fs),
      mkdir = fs.mkdir.bind(fs);
    let writes = 0;
    fs.createFile = async (...args) => {
      writes++;
      return write(...args);
    };
    fs.mkdir = async (...args) => {
      writes++;
      return mkdir(...args);
    };
    await assert.rejects(saveNodesBatch(env, { items }));
    assert.equal(writes, 0);
    assert.equal(await fs.exists("Existing/New"), false);
    assert.equal(await fs.readFile("Existing/Existing.md"), existing.raw);
    assert.equal(await fs.history.currentCommit(), initialHead);
  });
}

for (const body of [
  "[unknown](@missing/attachments/file)",
  "[unknown][ref]\n\n[ref]: @missing/attachments/file",
]) {
  test(`batch rejects unknown local references in canonical rewrite positions: ${body}`, async (t) => {
    const { env, fs, existing } = await fixture(t);
    const before = await fs.history.currentCommit();
    await assert.rejects(
      saveNodesBatch(env, {
        items: [{ ref: "new", parent: existing.nodeId, name: "New", type: "output", body }],
      }),
      { message: "No entry @missing/attachments/file." },
    );
    assert.equal(await fs.exists("Existing/New"), false);
    assert.equal(await fs.history.currentCommit(), before);
  });
}

test("batch follows shared canonical rules for images and unused definitions", async (t) => {
  const { env, fs, existing } = await fixture(t);
  const body =
    "![image](@missing)\n![image][image-ref]\n\n[image-ref]: @missing\n[unused]: @missing";
  await saveNodesBatch(env, {
    items: [{ ref: "new", parent: existing.nodeId, name: "New", type: "output", body }],
  });
  assert.equal(parseFrontmatter(await fs.readFile("Existing/New/New.md")).body, body);
});

test("a failed batch save keeps the original error", async (t) => {
  const { env, fs, existing } = await fixture(t);
  const failure = new Error("batch write failure");
  const write = fs.createFile.bind(fs);
  fs.createFile = async (file, raw) => {
    if (file === "Existing/New/New.md") throw failure;
    await write(file, raw);
  };
  await assert.rejects(
    saveNodesBatch(env, {
      items: [{ ref: "new", parent: existing.nodeId, name: "New", type: "output" }],
    }),
    (error) => error === failure,
  );
  assert.equal(await fs.exists("Existing/New"), false);
});
