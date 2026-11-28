import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { git } from "./helpers.js";
import { graphFixture } from "./graph-fixture.js";
import { runWorkspaceCommand } from "../src/cli/workspace-commands.js";

test("an existing graph scans only for uncovered files and oversized outputs", async (t) => {
  const f = await graphFixture(t);
  await f.projectFile("src/a.ts");
  await f.projectFile("src/b.ts");
  await f.projectFile("src/archive/old.ts");
  await f.projectFile("README.md");
  await git(f.workspace, "add", ".");
  await f.node("Top/Prompt/Prompt.md", {
    id: "node-prompt",
    type: "prompt",
    files: ["README.md"],
  });
  await f.node("Top/Part/Part.md", { id: "node-output", type: "output", files: ["src/a*"] });
  await f.node("Top/Archive/Archive.md", { id: "node-arch00", type: "goal", status: "deprecated" });
  await f.node("Top/Archive/Old/Old.md", {
    id: "node-arch01",
    type: "output",
    files: ["src/archive/"],
  });
  await f.node("Top/Bad/Bad.md", { id: "node-bad000", type: "not a Node", files: ["src/b.ts"] });
  const options = { workspace: f.workspace, json: true };
  const first = await runWorkspaceCommand("scan", ["--draft", "new-draft.json"], options);
  assert.equal(first.exitCode, 1, first.stderr);
  const result = JSON.parse(first.stdout);
  assert.deepEqual(
    result.issues
      .flatMap((issue: { code: string; facts: { files: string[] } }) => {
        assert.equal(issue.code, "map.uncovered");
        return issue.facts.files;
      })
      .sort(),
    ["src/b.ts"],
  );
  await assert.rejects(fs.access(path.join(f.workspace, "new-draft.json")), { code: "ENOENT" });
  await f.node("Top/Part/Part.md", { id: "node-output", type: "output", files: ["src/"] });
  const clean = await runWorkspaceCommand("scan", [], { workspace: f.workspace });
  assert.deepEqual(clean, { exitCode: 0, stdout: "", stderr: "" });
});

test("scan reads filenames and Git history without executing a configured clean filter", async (t) => {
  const f = await graphFixture(t, false);
  await f.projectFile("README.md", "docs");
  await git(f.workspace, "add", "README.md");
  await f.projectFile(".gitattributes", "*.md filter=blocked\n");
  await git(f.workspace, "config", "filter.blocked.clean", "exit 9");
  await git(f.workspace, "config", "filter.blocked.required", "true");
  const result = await runWorkspaceCommand("scan", ["--draft", "draft.json"], {
    workspace: f.workspace,
  });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /1 parts; 1 tracked files/);
});
