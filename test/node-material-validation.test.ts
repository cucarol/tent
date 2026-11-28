import assert from "node:assert/strict";
import test from "node:test";
import { graphFixture } from "./graph-fixture.js";
import { createNode } from "../src/core/graph/ops.js";
import { loadTent } from "../src/core/store/tree.js";

test("a malformed material address leaves the proposed Node unwritten", async (t) => {
  const { adapter } = await graphFixture(t);
  for (const file of [
    "/README.md",
    "docs/%ZZ.md",
    "./docs/review.md",
    ".tent/Top/Top.md",
    "https://example.test/",
  ]) {
    await assert.rejects(
      createNode(
        { fs: adapter },
        { files: [file], parentId: "node-top000", type: "output", name: "Proposed" },
      ),
    );
    assert.equal(await adapter.exists("Top/Proposed"), false);
  }
});

test("a native material error removes the Node from coverage while leaving its file alone", async (t) => {
  const { adapter, node } = await graphFixture(t);
  const file = "Top/Output/Output.md";
  await node(file, { id: "node-output", type: "output", files: ["keep.md", "../retired.md"] });
  const tree = await loadTent(adapter);
  assert.equal(tree.byId.has("node-output"), false);
  assert.equal(
    tree.problems.get(file),
    "files[1]: an entry is a path from the Workspace root, with /",
  );
  assert.match(await adapter.readFile(file), /\.\.\/retired\.md/);
  await node(file, { id: "node-output", type: "output", files: "keep.md" });
  assert.equal((await loadTent(adapter)).problems.get(file), "files is a list of paths");
});
