import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { captureNativeNodeEdits } from "../src/core/graph/node-native-capture.js";
import { initializeFixtureWorkspace } from "./scratch.js";
import { openTestFs, removeTestFixture } from "./node-fs.js";

const scratch = fileURLToPath(new URL("../.scratch/native-node-capture/", import.meta.url));
const top = "Top/Top.md";
const nativeId = "node-native";
const rawNode = (id: string, body = "Native body") =>
  `---\nid: ${id}\ntype: prompt\ndescription: Native Node\nprovenance: [keep, {from: native}]\n---\n${body}\n`;

async function fixture(t: TestContext) {
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "case-"));
  t.after(() =>
    removeTestFixture(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }),
  );
  await initializeFixtureWorkspace(root);
  const systemRoot = path.join(root, ".tent");
  const adapter = openTestFs(systemRoot);
  await adapter.writeFile(top, "---\nid: node-root00\ntype: goal\n---\nRoot goal\n");
  await captureNativeNodeEdits(adapter);
  const baseline = (await adapter.history.currentCommit())!;
  async function write(file: string, raw: string) {
    await fs.mkdir(path.dirname(path.join(systemRoot, file)), { recursive: true });
    await fs.writeFile(path.join(systemRoot, file), raw);
  }
  return { root, systemRoot, adapter, write, baseline };
}

test("a new native Node becomes exact readable history without rewriting their bytes", async (t) => {
  const f = await fixture(t);
  const raw = rawNode(nativeId);
  await f.write("Top/New Node/New Node.md", raw);
  const observed = await captureNativeNodeEdits(f.adapter);
  assert.deepEqual(observed.changedNodePaths, ["Top/New Node/New Node.md"]);
  assert.deepEqual(observed.invalidNodes, []);
  assert.equal(observed.catalog.byId.get(nativeId)?.nodeId, nativeId);
  const head = await f.adapter.history.currentCommit();
  assert.ok(head);
  assert.equal(
    await f.adapter.history.read({ commit: head, path: "Top/New Node/New Node.md" }),
    raw,
  );
  assert.equal(await f.adapter.readFile("Top/New Node/New Node.md"), raw);
  assert.deepEqual(await f.adapter.history.retainedPaths(), ["Top/New Node/New Node.md", top]);
});

test("two new Nodes share one event and native edit plus deletion share the next event", async (t) => {
  const f = await fixture(t);
  const first = rawNode("node-first0"),
    second = rawNode("node-sec000");
  await f.write("Top/First/First.md", first);
  await f.write("Top/Second/Second.md", second);
  const added = await captureNativeNodeEdits(f.adapter);
  assert.deepEqual(added.changedNodePaths, ["Top/First/First.md", "Top/Second/Second.md"]);
  assert.equal((await f.adapter.history.changesInRange({ from: f.baseline })).length, 1);
  const before = (await f.adapter.history.currentCommit())!;
  const edited = first + "\nEdited with native tools.\n";
  await f.write("Top/First/First.md", edited);
  await fs.rm(path.join(f.systemRoot, "Top/Second"), { recursive: true });
  const observed = await captureNativeNodeEdits(f.adapter);
  assert.deepEqual(observed.changedNodePaths, ["Top/First/First.md", "Top/Second/Second.md"]);
  const head = (await f.adapter.history.currentCommit())!;
  assert.equal((await f.adapter.history.changesInRange({ from: before })).length, 1);
  assert.equal(await f.adapter.history.read({ commit: head, path: "Top/First/First.md" }), edited);
  assert.equal(
    await f.adapter.history.read({ commit: before, path: "Top/Second/Second.md" }),
    second,
  );
  await assert.rejects(
    f.adapter.history.read({ commit: head, path: "Top/Second/Second.md" }),
    /absent/,
  );
  assert.deepEqual(await f.adapter.history.retainedPaths(), ["Top/First/First.md", top]);
});

test("native move records actual delete and add paths in one event without changing content", async (t) => {
  const f = await fixture(t);
  const raw = rawNode("node-moved0");
  await f.write("Top/Before/Before.md", raw);
  await captureNativeNodeEdits(f.adapter);
  const before = (await f.adapter.history.currentCommit())!;
  await fs.rename(path.join(f.systemRoot, "Top/Before"), path.join(f.systemRoot, "Top/After"));
  await fs.rename(
    path.join(f.systemRoot, "Top/After/Before.md"),
    path.join(f.systemRoot, "Top/After/After.md"),
  );
  const observed = await captureNativeNodeEdits(f.adapter);
  assert.deepEqual(observed.changedNodePaths, ["Top/After/After.md", "Top/Before/Before.md"]);
  assert.deepEqual(observed.invalidNodes, []);
  const head = (await f.adapter.history.currentCommit())!;
  const moved = await f.adapter.history.changesInRange({ from: before });
  assert.equal(moved.length, 1);
  assert.deepEqual(moved[0]!.changes, [
    {
      objectId: "node-moved0",
      before: { commit: before, path: "Top/Before/Before.md" },
      after: { commit: head, path: "Top/After/After.md" },
    },
  ]);
  assert.equal(await f.adapter.readFile("Top/After/After.md"), raw);
});

for (const [label, change, reason] of [
  ["id", (raw: string) => raw.replace("node-native", "wrong-id"), /is not a Node id/],
  ["type", (raw: string) => raw.replace("type: prompt", "type: unknown"), /type/i],
  ["YAML", (raw: string) => raw.replace("type: prompt", "type: ["), /frontmatter/i],
] as const) {
  test(`invalid native new ${label} stays unretained and keeps its original bytes`, async (t) => {
    const f = await fixture(t);
    const raw = change(rawNode(nativeId));
    await f.write("Top/Invalid/Invalid.md", raw);
    const before = await f.adapter.history.currentCommit();
    const observed = await captureNativeNodeEdits(f.adapter);
    assert.deepEqual(observed.changedNodePaths, []);
    assert.equal(observed.invalidNodes[0]?.path, ".tent/Top/Invalid/Invalid.md");
    assert.equal(observed.invalidNodes.length, 1);
    assert.match(observed.invalidNodes[0]!.reason, reason);
    assert.equal(await f.adapter.history.currentCommit(), before);
    assert.deepEqual(await f.adapter.history.retainedPaths(), [top]);
    assert.equal(await f.adapter.readFile("Top/Invalid/Invalid.md"), raw);
  });
}

for (const [label, change, reason] of [
  ["id change", (raw: string) => raw.replace("node-native", "node-rename"), /id cannot change/],
  ["type", (raw: string) => raw.replace("type: prompt", "type: unknown"), /type/i],
] as const) {
  test(`invalid existing native ${label} preserves the retained version and reports its path`, async (t) => {
    const f = await fixture(t);
    const original = rawNode(nativeId);
    await f.write("Top/Existing/Existing.md", original);
    await captureNativeNodeEdits(f.adapter);
    const before = (await f.adapter.history.currentCommit())!;
    const raw = change(original);
    await f.write("Top/Existing/Existing.md", raw);
    const observed = await captureNativeNodeEdits(f.adapter);
    assert.deepEqual(observed.changedNodePaths, []);
    assert.equal(observed.invalidNodes[0]?.path, ".tent/Top/Existing/Existing.md");
    assert.equal(observed.invalidNodes.length, 1);
    assert.match(observed.invalidNodes[0]!.reason, reason);
    assert.equal(await f.adapter.history.currentCommit(), before);
    assert.equal(
      await f.adapter.history.read({ commit: before, path: "Top/Existing/Existing.md" }),
      original,
    );
    assert.equal(await f.adapter.readFile("Top/Existing/Existing.md"), raw);
  });
}

test("duplicate native IDs never enter history", async (t) => {
  const f = await fixture(t);
  const raw = rawNode("node-duplic");
  await f.write("Top/Original/Original.md", raw);
  await captureNativeNodeEdits(f.adapter);
  const before = await f.adapter.history.currentCommit();
  await f.write("Top/Duplicate/Duplicate.md", raw);
  const observed = await captureNativeNodeEdits(f.adapter);
  assert.deepEqual(observed.changedNodePaths, []);
  assert.equal(observed.invalidNodes.length, 2);
  assert.ok(observed.invalidNodes.every((node) => /another Node has the id/.test(node.reason)));
  assert.equal(await f.adapter.history.currentCommit(), before);
  assert.deepEqual(await f.adapter.history.retainedPaths(), ["Top/Original/Original.md", top]);
});

for (const existing of [false, true]) {
  test(`native ${existing ? "edited" : "new"} legacy fields keep their exact bytes`, async (t) => {
    const f = await fixture(t);
    const filename = "Top/Legacy/Legacy.md";
    const original = rawNode(nativeId);
    if (existing) {
      await f.write(filename, original);
      await captureNativeNodeEdits(f.adapter);
    }
    const raw = original.replace("description: Native Node", "description: 12");
    await f.write(filename, raw);
    const observed = await captureNativeNodeEdits(f.adapter);
    assert.deepEqual(observed.changedNodePaths, [filename]);
    assert.deepEqual(observed.invalidNodes, []);
    const head = (await f.adapter.history.currentCommit())!;
    assert.equal(await f.adapter.history.read({ commit: head, path: filename }), raw);
    assert.equal(await f.adapter.readFile(filename), raw);
  });
}

test("invalid native move rejects both paths while independent valid Node creation is captured", async (t) => {
  const f = await fixture(t);
  const raw = rawNode("node-moving");
  await f.write("Top/Before/Before.md", raw);
  await captureNativeNodeEdits(f.adapter);
  const before = (await f.adapter.history.currentCommit())!;
  await fs.rm(path.join(f.systemRoot, "Top/Before"), { recursive: true });
  const invalid = raw.replace("type: prompt", "type: unknown");
  await f.write("Top/After/After.md", invalid);
  const valid = rawNode("node-indep0");
  await f.write("Top/Independent/Independent.md", valid);
  const observed = await captureNativeNodeEdits(f.adapter);
  assert.equal(observed.invalidNodes.length, 1);
  assert.equal(observed.invalidNodes[0]?.path, ".tent/Top/After/After.md");
  assert.equal(await f.adapter.readFile("Top/After/After.md"), invalid);
  const head = (await f.adapter.history.currentCommit())!;
  assert.equal(
    await f.adapter.history.read({ commit: head, path: "Top/Independent/Independent.md" }),
    valid,
  );
  assert.equal(await f.adapter.history.read({ commit: before, path: "Top/Before/Before.md" }), raw);
  assert.deepEqual(await f.adapter.history.retainedPaths(), [
    "Top/Before/Before.md",
    "Top/Independent/Independent.md",
    top,
  ]);
});

test("unchanged native capture writes no history or Node files", async (t) => {
  const f = await fixture(t);
  await f.write("Top/Stable/Stable.md", rawNode("node-stable"));
  await captureNativeNodeEdits(f.adapter);
  const before = await f.adapter.history.currentCommit();
  t.mock.method(f.adapter.history, "capture", () => {
    throw new Error("Unexpected history write");
  });
  t.mock.method(f.adapter, "writeFile", () => {
    throw new Error("Unexpected Node write");
  });
  const observed = await captureNativeNodeEdits(f.adapter);
  assert.deepEqual(observed.changedNodePaths, []);
  assert.deepEqual(observed.invalidNodes, []);
  assert.equal(await f.adapter.history.currentCommit(), before);
});

for (const failure of ["capture", "deleted history read"] as const) {
  test(`native capture propagates original ${failure} errors`, async (t) => {
    const f = await fixture(t);
    const raw = rawNode("node-error0");
    await f.write("Top/Node/Node.md", raw);
    await captureNativeNodeEdits(f.adapter);
    const before = await f.adapter.history.currentCommit();
    const error = Object.assign(new Error("Controlled original storage failure"), {
      code: "EACCES",
    });
    if (failure === "capture") {
      await f.write("Top/Node/Node.md", raw + "\nEdit");
      t.mock.method(f.adapter.history, "capture", async () => {
        throw error;
      });
    } else {
      await fs.rm(path.join(f.systemRoot, "Top/Node"), { recursive: true });
      t.mock.method(f.adapter.history, "readVersions", async () => {
        throw error;
      });
    }
    await assert.rejects(captureNativeNodeEdits(f.adapter), (caught) => caught === error);
    assert.equal(await f.adapter.history.currentCommit(), before);
  });
}
