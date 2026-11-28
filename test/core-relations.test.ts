import { openTestFs, removeTestFixture } from "./node-fs.js";
/**
 * Legacy `relations` frontmatter is preserved as opaque bytes only.
 * It no longer projects as a first-class Node feature.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { testScratchRoot } from "./scratch.js";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { parseFrontmatter, serializeFrontmatter } from "../src/core/base/frontmatter.js";
import { scaffoldInWorkspace } from "./scaffold.js";
import { loadTent, nodeDocumentPath } from "../src/core/store/tree.js";
import { NodeFs } from "../src/fs/node-fs.js";
import { editNode, readNodeFile } from "./node-edit.js";

async function makeSystemRoot(t: TestContext): Promise<{ systemFs: NodeFs }> {
  const workspace = await fs.mkdtemp(path.join(testScratchRoot(), "tent-core-rel-ws-"));
  t.after(() =>
    removeTestFixture(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  await scaffoldInWorkspace(workspace, {
    name: "rel-core",
    nodes: [{ name: "Alpha", type: "goal", body: "# Alpha\n" }],
  });
  return { systemFs: openTestFs(path.join(workspace, ".tent")) };
}

async function plantLegacyRelations(systemFs: NodeFs, nodePath: string): Promise<unknown[]> {
  const documentPath = nodeDocumentPath(nodePath);
  const raw = await systemFs.readFile(documentPath);
  const parsed = parseFrontmatter(raw);
  const relations = [
    {
      id: "role-11111111",
      kind: "related",
      direction: "directed",
      nodeId: "node-bbbbbb",
    },
    {
      id: "role-22222222",
      kind: "blocks",
      direction: "bidirectional",
      label: "maybe",
      unresolved: "Ghost",
    },
  ];
  parsed.data.relations = relations;
  await systemFs.writeFile(
    documentPath,
    serializeFrontmatter(parsed.data, parsed.body, parsed.keyOrder),
  );
  return relations;
}

test("frontmatter round-trips legacy object-array fields", () => {
  const raw = `---
id: node-aaaaaa
type: prompt
relations:
  - {id: role-11111111, kind: related, direction: directed, nodeId: node-bbbbbb}
  - {id: role-22222222, kind: blocks, direction: bidirectional, label: maybe, unresolved: Ghost}
---
# Body
`;
  const parsed = parseFrontmatter(raw);
  assert.ok(Array.isArray(parsed.data.relations));
  const out = serializeFrontmatter(parsed.data, parsed.body, parsed.keyOrder);
  const reparsed = parseFrontmatter(out);
  assert.deepEqual(reparsed.data.relations, parsed.data.relations);
});

test("loadTent ignores legacy relations and leaves the document unchanged", async (t) => {
  const { systemFs } = await makeSystemRoot(t);
  let tent = await loadTent(systemFs);
  const alpha = [...tent.byId.values()].find((node) => node.name === "Alpha")!;
  const expected = await plantLegacyRelations(systemFs, alpha.path);

  tent = await loadTent(systemFs);
  const loaded = tent.byId.get(alpha.id)!;
  assert.equal(Object.prototype.hasOwnProperty.call(loaded, "relations"), false);
  assert.deepEqual((await readNodeFile(systemFs, alpha.id)).frontmatter.relations, expected);
});

test("ordinary body and property writes preserve legacy relations bytes", async (t) => {
  const { systemFs } = await makeSystemRoot(t);
  let tent = await loadTent(systemFs);
  const alpha = [...tent.byId.values()].find((node) => node.name === "Alpha")!;
  const expected = await plantLegacyRelations(systemFs, alpha.path);

  let edit = await readNodeFile(systemFs, alpha.id);
  await editNode(systemFs, alpha.id, { body: "# Updated body\n" });
  edit = await readNodeFile(systemFs, alpha.id);
  await editNode(systemFs, alpha.id, {
    frontmatter: { custom: "value" },
  });

  const afterRaw = await systemFs.readFile(nodeDocumentPath(alpha.path));
  const after = parseFrontmatter(afterRaw);
  assert.deepEqual(after.data.relations, expected);
  assert.equal(after.data.custom, "value");
  assert.equal(after.body, "# Updated body\n");
});
