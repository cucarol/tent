import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { loadNodeCatalog } from "../src/core/graph/node-catalog.js";
import { graphFixture } from "./graph-fixture.js";

test("catalog indexes a renamed Node by its directory and keeps actual file pointers", async (t) => {
  const { adapter, node } = await graphFixture(t);
  await node("Top/New name/Old name.md", {
    id: "node-ren000",
    type: "output",
    description: "Its description.",
  });
  const catalog = await loadNodeCatalog(adapter);
  const entry = catalog.byId.get("node-ren000")!;
  assert.equal(entry.name, "New name");
  assert.equal(entry.file, "Top/New name/Old name.md");
  assert.equal(entry.parentNodeId, "node-top000");
  assert.match(entry.header, /Its description/);
});

test("one failed header is reported without hiding valid siblings", async (t) => {
  const { adapter, node } = await graphFixture(t);
  await node("Top/A/A.md", { id: "node-aaaaaa", type: "output" });
  await node("Top/B/B.md", { id: "node-bbbbbb", type: "output" });
  const original = adapter.readFrontmatter.bind(adapter);
  adapter.readFrontmatter = async (file) => {
    if (file === "Top/A/A.md") throw new Error("Cannot read A");
    return original(file);
  };
  const catalog = await loadNodeCatalog(adapter);
  assert.match(catalog.tree.problems.get("Top/A/A.md")!, /Cannot read A/);
  assert.ok(catalog.byId.has("node-bbbbbb"));
});

test("catalog refills the bounded directory pool while one earlier header is blocked", async (t) => {
  const { adapter, node } = await graphFixture(t);
  const directories = Array.from(
    { length: 24 },
    (_, index) => "D" + String(index).padStart(2, "0"),
  );
  for (const name of directories)
    await node("Top/" + name + "/" + name + ".md", {
      id: "node-" + name.toLowerCase() + "000",
      type: "output",
    });
  const original = adapter.readFrontmatter.bind(adapter);
  let unblock!: () => void;
  const blocked = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  let observed!: () => void;
  const refilled = new Promise<void>((resolve) => {
    observed = resolve;
  });
  adapter.readFrontmatter = async (file) => {
    if (file === "Top/D00/D00.md") await blocked;
    if (file === "Top/D23/D23.md") observed();
    return original(file);
  };
  const pending = loadNodeCatalog(adapter);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      refilled,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("directory pool did not refill")), 3000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    unblock();
    const catalog = await pending;
    assert.equal(catalog.byId.size, 25);
  }
});
