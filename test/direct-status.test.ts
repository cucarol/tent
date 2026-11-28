import { removeTestFixture } from "./node-fs.js";
import { openTestFs } from "./node-fs.js";
import { testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { test } from "node:test";
import { scaffoldInWorkspace } from "./scaffold.js";
import { loadNodeCatalog } from "../src/core/graph/node-catalog.js";

test("Node discovery reads headers without bodies or Git capture", async (t) => {
  const scratch = path.resolve(testScratchRoot());
  await fs.mkdir(scratch, { recursive: true });
  const workspace = await fs.mkdtemp(path.join(scratch, "direct-status-"));
  t.after(() => removeTestFixture(workspace, { recursive: true, force: true }));
  await scaffoldInWorkspace(workspace, {
    name: "status",
    nodes: [{ id: "node-fact00", name: "Fact", type: "goal", body: "unread body" }],
  });
  const adapter = openTestFs(path.join(workspace, ".tent"));
  await adapter.writeFile("roles.json", "broken retired registry");
  await adapter.writeFile(
    "roles/role-own.md",
    "---\ntype: role\nid: role-own\ntitle: Own\n---\nunread role body",
  );
  const read = adapter.readFile.bind(adapter);
  adapter.readFile = async (name) => {
    assert.notEqual(name, "roles.json");
    assert.equal(name.endsWith(".md"), false, `Full document read: ${name}`);
    return read(name);
  };
  adapter.writeFile = async () => {
    throw new Error("status wrote state");
  };
  adapter.history.capture = async () => {
    throw new Error("status captured history");
  };
  const nodes = await loadNodeCatalog(adapter);
  assert.equal(nodes.byId.size, 1);
});
