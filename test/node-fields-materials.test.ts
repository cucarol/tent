import assert from "node:assert/strict";
import test from "node:test";
import { materialCoverage } from "../src/core/base/material-coverage.js";
import { parseFrontmatter } from "../src/core/base/frontmatter.js";
import { createNode } from "../src/core/graph/ops.js";
import { writeNodesBatch } from "../src/core/write/node-write-batch.js";
import { loadTent } from "../src/core/store/tree.js";
import { graphFixture } from "./graph-fixture.js";

test("file and section coverage share the same file and directories and prefixes preserve boundaries", () => {
  const file = { kind: "file", prefix: "src/a.md" };
  assert.deepEqual(materialCoverage("src/a.md"), file);
  assert.deepEqual(materialCoverage("src/a.md#Part"), file);
  assert.deepEqual(materialCoverage("src/"), { kind: "directory", prefix: "src/" });
  assert.deepEqual(materialCoverage("src/a*"), { kind: "prefix", prefix: "src/a" });
  for (const resource of ["../src", ".tent/", "https://example.invalid/"])
    assert.equal(materialCoverage(resource), undefined);
});

test("single and batch creation preserve files and write only recognized fields", async (t) => {
  const { adapter } = await graphFixture(t);
  const first = await createNode(
    { fs: adapter },
    {
      parentId: "node-top000",
      name: "Single",
      type: "output",
      files: ["src/a.md", "src/"],
    },
  );
  const batch = await writeNodesBatch(
    { fs: adapter },
    {
      items: [
        {
          ref: "out",
          parent: "node-top000",
          name: "Batch",
          type: "output",
          files: ["docs/b.md#Part"],
        },
      ],
    },
  );
  const { byId } = await loadTent(adapter);
  for (const id of [first, batch.results[0]!.nodeId]) {
    const { data } = parseFrontmatter(await adapter.readFile(byId.get(id)!.file));
    assert.deepEqual(Object.keys(data), ["id", "type", "files"]);
  }
  assert.deepEqual(byId.get(first)?.files, ["src/a.md", "src/"]);
  assert.deepEqual(byId.get(batch.results[0]!.nodeId)?.files, ["docs/b.md#Part"]);
});
