import { openTestFs } from "./node-fs.js";
import assert from "node:assert/strict";
import test from "node:test";
import { readdir } from "node:fs/promises";
import { createNode } from "../src/core/graph/ops.js";
import { serializeFrontmatter } from "../src/core/base/frontmatter.js";
import { loadTent, nodeDocumentPath } from "../src/core/store/tree.js";
import { makeTent } from "./helpers.js";
import { editNode, readNodeFile } from "./node-edit.js";

test("Node creation rejects unindexable names before writing and allows nested system basenames", async (t) => {
  const root = await makeTent(t);
  const fs = openTestFs(root);
  const env = { fs };
  // Write the caches first, so the comparison below sees only product files.
  const before = await readdir(root, { recursive: true });
  for (const parentPath of ["", "goal/prompt"]) {
    const names = [".gitcomments", ".github", "temp", ".tent", "index", "log"];
    for (const name of names) {
      await assert.rejects(
        createNode(env, { parentPath, name, type: "prompt" }),
        /reserved or excluded/,
      );
    }
  }
  assert.deepEqual(await readdir(root, { recursive: true }), before);
  for (const name of ["index.md", "Index", "Log"]) {
    const id = await createNode(env, { parentPath: "goal/prompt", name, type: "prompt" });
    assert.equal((await loadTent(fs)).byId.get(id)?.path, "goal/prompt/" + name);
  }
});

test("Core loads and extends the typed Node tree", async (t) => {
  const root = await makeTent(t);
  const fs = openTestFs(root);
  const env = { fs };
  const before = await loadTent(fs);
  assert.equal(before.byId.get("node-0000p1")?.type, "prompt");

  const id = await createNode(env, {
    parentPath: "goal/prompt",
    name: "new-context",
    type: "prompt",
  });
  const created = (await loadTent(fs)).byId.get(id)!;
  assert.equal(created.parent?.id, "node-prompt");
  assert.equal(created.body, "");
  const edit = await readNodeFile(fs, id);
  await editNode(fs, id, { body: " \n\t" });
  assert.equal((await loadTent(fs)).byId.get(id)?.body, " \n\t");
});

test("Node creation rejects occupied paths without changing identities, descendants or files", async (t) => {
  const root = await makeTent(t);
  const fs = openTestFs(root);
  const env = { fs };
  const original = await fs.readFile(nodeDocumentPath("goal/prompt/装车清单"));
  await assert.rejects(
    createNode(env, {
      parentPath: "goal/prompt",
      name: "装车清单",
      type: "output",
    }),
    /"装车清单" is already the name of node-0000p1 under this goal/,
  );
  assert.equal(await fs.readFile(nodeDocumentPath("goal/prompt/装车清单")), original);
  const after = await loadTent(fs);
  assert.equal(after.byId.get("node-0000p1")?.type, "prompt");
  assert.equal(after.byId.get("node-0000p2")?.parent?.id, "node-prompt");

  await fs.mkdir("goal/prompt/occupied");
  await fs.writeFile("goal/prompt/occupied/keep.txt", "unrelated material");
  await assert.rejects(
    createNode(env, {
      parentPath: "goal/prompt",
      name: "occupied",
      type: "prompt",
    }),
    /is already there; Tent never replaces a file/,
  );
  assert.equal(await fs.readFile("goal/prompt/occupied/keep.txt"), "unrelated material");
  assert.equal(await fs.exists(nodeDocumentPath("goal/prompt/occupied")), false);
});

test("Node fallback order uses deterministic code-unit tie breakers", async (t) => {
  const root = await makeTent(t);
  const fs = openTestFs(root);
  await fs.writeFile(
    nodeDocumentPath("goal/e\u0301"),
    serializeFrontmatter({ id: "node-ord001", type: "goal" }, "# decomposed\n"),
  );
  await fs.writeFile(
    nodeDocumentPath("goal/é"),
    serializeFrontmatter({ id: "node-ord002", type: "goal" }, "# composed\n"),
  );
  // APFS treats the two spellings as one name, so only one directory exists there.
  const stored = (await fs.listDir("goal")).filter((e) => e.name.normalize("NFC") === "é");
  if (stored.length < 2) {
    t.skip("the filesystem stores both spellings under one name");
    return;
  }
  const names = (await loadTent(fs)).byId
    .get("node-goal00")!
    .children.map((node) => node.name)
    .filter((name) => name === "e\u0301" || name === "é");
  assert.deepEqual(names, ["e\u0301", "é"]);
});
