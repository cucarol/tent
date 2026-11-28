import { openTestFs, removeTestFixture } from "./node-fs.js";
import { testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { initializeFixtureWorkspace } from "./scratch.js";
import { parseFrontmatter } from "../src/core/base/frontmatter.js";
import { editNode, readNodeFile } from "./node-edit.js";
import { readNodeVersion } from "../src/core/read/node-version.js";

async function fixture(t: TestContext) {
  const scratch = path.resolve(testScratchRoot());
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "history-service-"));
  const workspace = path.join(root, "workspace");
  await initializeFixtureWorkspace(workspace);
  t.after(async () => {
    await adapter.close();
    await removeTestFixture(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  });
  const systemRoot = path.join(workspace, ".tent"),
    adapter = openTestFs(systemRoot);
  const mount = {
    systemRoot,
    env: {
      fs: adapter,
    },
  };
  // Editor-written files are deliberately outside a Tent mutation.
  await adapter.writeFile("Top/Top.md", "---\nid: node-top000\ntype: goal\n---\n");
  await adapter.writeFile("Top/A/A.md", "---\nid: node-alpha0\ntype: prompt\n---\nOriginal A\n");
  await adapter.writeFile("Top/B/B.md", "---\nid: node-bravo0\ntype: prompt\n---\nUnobserved B\n");
  return { root, workspace, mount, adapter };
}

test("Core history retains the last valid version when a native files edit is invalid", async (t) => {
  const h = await fixture(t),
    { adapter } = h;
  const files = ["src/main.ts", "design/comment.md#Decision", "examples/"];
  const saved = await editNode(adapter, "node-alpha0", { frontmatter: { files } });
  assert.deepEqual(parseFrontmatter(saved.raw).data.files, files);
  const raw = await adapter.readFile("Top/A/A.md");
  assert.ok(saved.version);
  assert.equal(await adapter.history.read(saved.version), raw);
  const head = await adapter.history.currentCommit();
  for (const frontmatter of [{ files: 42 }, { files: [{}] }, { files: ["../outside.md"] }]) {
    await assert.rejects(editNode(adapter, "node-alpha0", { frontmatter }));
    const invalid = await adapter.readFile("Top/A/A.md");
    assert.deepEqual(parseFrontmatter(invalid).data.files, frontmatter.files);
    assert.equal(await adapter.history.currentCommit(), head);
    await adapter.writeFile("Top/A/A.md", raw);
    const restored = await readNodeFile(adapter, "node-alpha0", { capture: true });
    assert.deepEqual(restored.version, saved.version);
  }
  assert.equal(await adapter.history.currentCommit(), head);
  assert.equal((await readNodeVersion(adapter, "node-alpha0", saved.version)).text, raw);
});

test("history failures leave native edits for the next capture", async (t) => {
  const h = await fixture(t),
    { adapter } = h;
  const original = await readNodeFile(adapter, "node-alpha0");
  const capture = adapter.history.capture.bind(adapter.history);
  adapter.history.capture = async (changes, metadata) => {
    if (changes.some((c) => c.raw?.includes("Capture failure")))
      throw new Error("injected history failure");
    return capture(changes, metadata);
  };
  await assert.rejects(
    editNode(adapter, original.nodeId, {
      body: "Capture failure",
    }),
    /injected history failure/,
  );
  adapter.history.capture = capture;
  assert.match(await adapter.readFile("Top/A/A.md"), /Capture failure/);
  const retry = await readNodeFile(adapter, original.nodeId, { capture: true });
  assert.ok(retry.version);
  assert.match(retry.raw, /Capture failure/);
  assert.equal(await adapter.history.read(retry.version), retry.raw);
});

test("material declarations and opaque metadata retain exact Node history without reading project bytes", async (t) => {
  const { adapter } = await fixture(t);
  const original = await readNodeFile(adapter, "node-alpha0");
  const generated = { imported: ["opaque", false], by: "not an actor", at: "not a timestamp" };
  const provenance = { arbitrary: ["leave", 17, false] };
  const readFile = adapter.readFile.bind(adapter);
  const reads: string[] = [];
  adapter.readFile = async (file) => {
    reads.push(file);
    return readFile(file);
  };
  const saved = await editNode(adapter, original.nodeId, {
    frontmatter: { files: ["not-present.txt"], generated, provenance },
  });
  assert.equal(parseFrontmatter(saved.raw).body, original.body);
  assert.deepEqual(parseFrontmatter(saved.raw).data.generated, generated);
  assert.deepEqual(parseFrontmatter(saved.raw).data.provenance, provenance);
  assert.equal(
    reads.some((file) => file.includes("not-present")),
    false,
  );
  assert.ok(saved.version);
  assert.equal(await adapter.history.read(saved.version), saved.raw);
  const changed = await editNode(adapter, original.nodeId, {
    body: "Changed body",
  });
  assert.deepEqual(parseFrontmatter(changed.raw).data.provenance, provenance);
  assert.deepEqual(parseFrontmatter(changed.raw).data.files, ["not-present.txt"]);
  adapter.readFile = readFile;
});

test("same-value metadata saves capture exact editor bytes with no document writes", async (t) => {
  const h = await fixture(t),
    { adapter } = h;
  const write = adapter.writeFile.bind(adapter);
  let documentWrites = 0;
  adapter.writeFile = async (file, raw) => {
    if (file === "Top/A/A.md") documentWrites++;
    return write(file, raw);
  };
  const saves = [
    { method: "type", frontmatter: { type: "prompt" } },
    { method: "files", frontmatter: { files: ["src/main.ts"] } },
    { method: "metadata", frontmatter: { extra: { stable: true } } },
  ];
  for (const save of saves) {
    const raw = `\uFEFF---\r\nid: node-alpha0\r\ntype: prompt # keep comment\r\nfiles: [src/main.ts]\r\nextra: {stable: true}\r\n---\r\nEditor ${save.method}\r\n`;
    await fs.writeFile(path.join(h.mount.systemRoot, "Top/A/A.md"), raw);
    const send = () => editNode(adapter, "node-alpha0", { frontmatter: save.frontmatter });
    const saved = await send();
    assert.ok(saved.version);
    assert.equal(await adapter.history.read(saved.version), raw, save.method);
    const head = await adapter.history.currentCommit();
    await send();
    assert.equal(await adapter.history.currentCommit(), head, save.method);
    assert.equal(await adapter.readFile("Top/A/A.md"), raw, save.method);
  }
  assert.equal(documentWrites, 0);
  const changed = await editNode(adapter, "node-alpha0", {
    frontmatter: { type: "output" },
  });
  assert.ok(changed.version);
  assert.equal(await adapter.history.read(changed.version), await adapter.readFile("Top/A/A.md"));
});
