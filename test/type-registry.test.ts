import { openTestFs, removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { testScratchRoot } from "./scratch.js";
import * as path from "node:path";
import { test } from "node:test";
import { NODE_TYPES, isNodeType, normalizeOptionalNodeType } from "../src/core/base/node-type.js";
import { scaffoldTent } from "../src/core/store/scaffold.js";
import { loadTent } from "../src/core/store/tree.js";

test("Node type accepts exactly goal, prompt and output", () => {
  assert.deepEqual(NODE_TYPES, ["goal", "prompt", "output"]);
  for (const type of NODE_TYPES) {
    assert.equal(normalizeOptionalNodeType(type), type);
    assert.equal(isNodeType(type), true);
  }
  for (const value of [
    "output-evidence",
    "goal-requirement",
    "prompt-decision",
    "output-",
    " goal",
    "goal ",
    "Goal",
    "reference",
    "",
    "   ",
    undefined,
    null,
    ["goal"],
  ]) {
    assert.equal(isNodeType(value), false, String(value));
    assert.throws(
      () => normalizeOptionalNodeType(value),
      /^Error: --type is goal, prompt or output\.$/,
    );
  }
});

test("Node loading rejects missing type and accepts exact type without registry authority", async (t) => {
  const dir = await fs.mkdtemp(path.join(testScratchRoot(), "tent-node-type-"));
  t.after(() =>
    removeTestFixture(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  const adapter = openTestFs(dir);
  await adapter.mkdir("MissingType");
  await adapter.writeFile("MissingType/MissingType.md", "---\nid: node-untyp0\n---\n# Untyped\n");
  await adapter.mkdir("Typed");
  await adapter.writeFile("Typed/Typed.md", "---\nid: node-typed0\ntype: goal\n---\n# Typed\n");
  // A retired registry file is inert user/system-root inventory, not authority.
  await adapter.writeFile("types.json", "{ this is not valid json }");

  const tent = await loadTent(adapter);
  assert.equal(tent.byId.has("node-untyp0"), false);
  assert.equal(tent.byPath.get("MissingType")?.invalid, true);
  assert.equal(tent.byPath.get("MissingType")?.invalidReason, "frontmatter needs type");
  assert.equal(tent.byId.get("node-typed0")?.type, "goal");
  assert.equal(tent.byId.get("node-typed0")?.invalid, false);
  assert.equal("type" + "Registry" in tent, false);
});

test("suffixed, padded, empty or non-string Node types are invalid and repairable by path", async (t) => {
  const dir = await fs.mkdtemp(path.join(testScratchRoot(), "tent-node-type-invalid-"));
  t.after(() =>
    removeTestFixture(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  const adapter = openTestFs(dir);
  const cases = [
    ["Suffixed", "node-suff00", "type: output-evidence"],
    ["Padded", "node-padded", 'type: "  prompt  "'],
    ["Empty", "node-empty0", 'type: "   "'],
    ["InvalidPrimary", "node-inval0", "type: reference"],
    ["Array", "node-array0", "type: [goal]"],
  ] as const;
  for (const [name, id, line] of cases) {
    await adapter.mkdir(name);
    await adapter.writeFile(`${name}/${name}.md`, `---\nid: ${id}\n${line}\n---\n`);
  }
  await adapter.mkdir("Suffixed/Child");
  await adapter.writeFile("Suffixed/Child/Child.md", "---\nid: node-child0\ntype: output\n---\n");

  const tent = await loadTent(adapter);
  for (const [nodePath, id] of cases) {
    const node = tent.byPath.get(nodePath);
    assert.ok(node);
    assert.equal(node.invalid, true);
    assert.equal(node.type, undefined);
    assert.equal(tent.byId.has(id), false);
    assert.equal(node.invalidReason, "--type is goal, prompt or output.");
  }
  // The invalid document is not converted; its subtree leaves ordinary operations.
  assert.match(await adapter.readFile("Suffixed/Suffixed.md"), /^type: output-evidence$/m);
  assert.equal(tent.byPath.get("Suffixed/Child")?.invalid, true);
});

test("scaffold writes exact types and rejects former labels", async (t) => {
  const dir = await fs.mkdtemp(path.join(testScratchRoot(), "tent-node-type-scaffold-"));
  t.after(() =>
    removeTestFixture(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  const adapter = openTestFs(dir);
  await scaffoldTent(adapter, {
    name: "single-type",
    nodes: [{ name: "Prompt", type: "prompt" }],
  });

  assert.equal(await adapter.exists("types.json"), false);
  const tent = await loadTent(adapter);
  assert.equal(tent.byPath.get("Prompt")?.type, "prompt");
  assert.match(await adapter.readFile("Prompt/Prompt.md"), /^type:\s*prompt$/m);

  const rejected = await fs.mkdtemp(path.join(testScratchRoot(), "tent-node-type-scaffold-"));
  t.after(() =>
    removeTestFixture(rejected, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  await assert.rejects(
    scaffoldTent(openTestFs(rejected), {
      name: "single-type",
      nodes: [{ name: "Typed", type: "prompt-experiment" }],
    }),
    /^Error: --type is goal, prompt or output\.$/,
  );
});
