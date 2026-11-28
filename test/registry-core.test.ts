import { openTestFs, removeTestFixture } from "./node-fs.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { testScratchRoot } from "./scratch.js";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { NodeFs } from "../src/fs/node-fs.js";
import { loadTent } from "../src/core/store/tree.js";
import {
  NODE_FRONTMATTER_KEY_ORDER,
  parseFrontmatter,
  serializeFrontmatter,
} from "../src/core/base/frontmatter.js";
import { scaffoldInWorkspace } from "./scaffold.js";
import { scaffoldTent } from "../src/core/store/scaffold.js";
import { makeTent } from "./helpers.js";
import { editNode } from "./node-edit.js";

test("scaffoldTent:core 生成自包含帐骨架(.ignore,不进 SPEC/CLAUDE/AGENTS)", async (t) => {
  const dir = await fs.mkdtemp(path.join(testScratchRoot(), "tent-scaffold-"));
  t.after(() =>
    removeTestFixture(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  const fsa = openTestFs(dir);
  await scaffoldTent(fsa, {
    name: "demo",
    nodes: [
      { name: "aim", type: "goal", body: "# demo · aim" },
      { name: "out", type: "output" },
    ],
  });

  const tent = await loadTent(fsa);
  assert.deepEqual(tent.roots.map((box) => box.path).sort(), ["aim"]);
  assert.match(await fsa.readFile("aim/aim.md"), /# demo · aim/);
  assert.match(await fsa.readFile("out/out.md"), /^type: output$/m);
  assert.equal(parseFrontmatter(await fsa.readFile("out/out.md")).body, "");

  const workspace = await fs.mkdtemp(path.join(testScratchRoot(), "tent-scaffold-workspace-"));
  t.after(() =>
    removeTestFixture(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  const workspaceFs = openTestFs(workspace);
  await scaffoldInWorkspace(workspace, {
    name: "workspace",
    nodes: [{ name: "root", type: "goal" }],
  });
  assert.equal(parseFrontmatter(await workspaceFs.readFile(".tent/root/root.md")).body, "");
  assert.equal(await workspaceFs.exists(".gitignore"), false);
  assert.equal(await workspaceFs.exists(".tent/attachments"), false);
  assert.equal(await fsa.exists("attachments"), false);

  const emptyDir = await fs.mkdtemp(path.join(testScratchRoot(), "tent-scaffold-empty-"));
  t.after(() =>
    removeTestFixture(emptyDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  const emptyFs = openTestFs(emptyDir);
  await scaffoldTent(emptyFs, { name: "empty" });
  assert.deepEqual((await loadTent(emptyFs)).roots, []);
  assert.equal(await fsa.exists("temp/temp.md"), false);
  assert.equal(
    await fsa.readFile(".ignore"),
    "!*\n/history.sqlite\n/history.sqlite-journal\n/history.sqlite-wal\n/history.sqlite-shm\n",
  );
  assert.equal(await fsa.exists("index.md"), false);
  assert.equal(await fsa.exists("SPEC.md"), false);
  assert.equal(await fsa.exists("CLAUDE.md"), false);
  assert.equal(await fsa.exists("AGENTS.md"), false);
  assert.equal(await fsa.exists(".claude"), false);
  assert.equal(await fsa.exists("skills.json"), false);
  assert.equal(await fsa.exists(".tent/skills.json"), false);
  assert.equal(await fsa.exists("roles.json"), false);
  assert.equal(await workspaceFs.exists(".tent/roles.json"), false);
  assert.equal(await fsa.exists("tags.json"), false);
  assert.equal(await fsa.exists("types.json"), false);
  assert.equal(
    await fsa.exists(".gitignore"),
    false,
    "system-root scaffold 不写 workspace gitignore",
  );

  const invalidDir = await fs.mkdtemp(path.join(testScratchRoot(), "tent-scaffold-invalid-"));
  t.after(() =>
    removeTestFixture(invalidDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  await assert.rejects(
    () => scaffoldTent(openTestFs(invalidDir), { name: "" }),
    /Tent name cannot be empty\./,
  );
});

test("files frontmatter:数组往返且键序在 type 后", async () => {
  const body = "# 节点\n";
  const raw = serializeFrontmatter(
    {
      id: "node-tagged",
      type: "prompt",
      files: ["docs/", "needs,quote.md"],
      owner: "reviewer",
    },
    body,
    NODE_FRONTMATTER_KEY_ORDER,
  );

  assert.match(raw, /type: prompt\nfiles: \[docs\/, "needs,quote.md"\]\nowner: reviewer/);
  const parsed = parseFrontmatter(raw);
  assert.deepEqual(parsed.data.files, ["docs/", "needs,quote.md"]);
  assert.equal(parsed.data.owner, "reviewer");
  assert.equal(parsed.body, body);
});

test("frontmatter round-trip:quoted Windows path does not double escape", () => {
  let raw = String.raw`---
id: node-path
type: output
workspace: "C:\\example\\_code\\Tent"
---
# Workspace
`;

  for (let i = 0; i < 3; i++) {
    const parsed = parseFrontmatter(raw);
    assert.equal(parsed.data.workspace, String.raw`C:\example\_code\Tent`);
    raw = serializeFrontmatter(parsed.data, parsed.body, parsed.keyOrder);
  }

  assert.match(raw, /workspace: "C:\\\\example\\\\_code\\\\Tent"/);
  assert.doesNotMatch(raw, /workspace: "C:\\\\\\\\example/);
});

test("frontmatter round-trip: nested multiline and control strings are always quoted", () => {
  const objective = "第一行\n第二行\t继续\r第三行";
  const raw = serializeFrontmatter(
    {
      type: "task",
      contextCard: {
        schemaVersion: "v1",
        objective,
        acceptance: [objective],
      },
    },
    "# Task\n",
  );

  const frontmatter = raw.slice(0, raw.indexOf("\n---\n", 4));
  assert.doesNotMatch(frontmatter, /\n第二行/);
  assert.match(frontmatter, /objective: "第一行\\n第二行\\t继续\\r第三行"/);
  const parsed = parseFrontmatter(raw);
  const card = parsed.data.contextCard as {
    objective: string;
    acceptance: string[];
  };
  assert.equal(card.objective, objective);
  assert.deepEqual(card.acceptance, [objective]);
});

test("frontmatter round-trip: nested report hashes are not inline comments", () => {
  const report = "body { color: #fff; }\n# Final report";
  const raw = serializeFrontmatter(
    {
      type: "task",
      statusDetail: { kind: "failed", report, error: "marker missing" },
    },
    "# Task\n",
  );

  const parsed = parseFrontmatter(raw);
  assert.equal((parsed.data.statusDetail as { report: string }).report, report);
  assert.equal(parseFrontmatter("---\nlabel: value # comment\n---\n").data.label, "value");
});

test("frontmatter parse: incomplete flow mapping fails loud on the first line", () => {
  assert.throws(
    () =>
      parseFrontmatter(`---
type: task
contextCard: {schemaVersion: v1, objective: 没有闭合
state: queued
---
# Task
`),
    /unterminated flow mapping/,
  );
});

test("frontmatter parse: incomplete flow array fails loud on the first line", () => {
  assert.throws(
    () =>
      parseFrontmatter(`---
type: task
commits: [abc123
state: queued
---
# Task
`),
    /unterminated flow array/,
  );
});

test("frontmatter round-trip preserves block sequences as arrays", () => {
  const raw = String.raw`---
id: node-paths
type: output
paths:
  - test/a.ts
  - "C:\\example\\_code\\Tent\\src\\core\\frontmatter.ts"
custom: keep-me
---
# Paths
`;
  const parsed = parseFrontmatter(raw);
  assert.deepEqual(parsed.data.paths, [
    "test/a.ts",
    String.raw`C:\example\_code\Tent\src\core\frontmatter.ts`,
  ]);
  assert.equal(parsed.data.custom, "keep-me");

  const out = serializeFrontmatter(
    { ...parsed.data, type: "prompt" },
    parsed.body,
    parsed.keyOrder,
  );
  const reparsed = parseFrontmatter(out);
  assert.deepEqual(reparsed.data.paths, parsed.data.paths);
  assert.equal(reparsed.data.custom, "keep-me");
  assert.equal(reparsed.data.type, "prompt");
});

test("unknown workspace metadata preserves exact path characters", () => {
  const parsed = parseFrontmatter(String.raw`---
id: node-damaged
type: output
workspace: "C:\\\\example\\\\_code\\\\Tent"
---
`);
  assert.equal(parsed.data.workspace, String.raw`C:\\example\\_code\\Tent`);
});
