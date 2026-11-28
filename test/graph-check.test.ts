import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { runWorkspaceCommand } from "../src/cli/workspace-commands.js";
import { graphFixture } from "./graph-fixture.js";

test("workspace check reports every invalid Markdown file and leaves its bytes in place", async (t) => {
  const f = await graphFixture(t);
  const check = () => runWorkspaceCommand("check", [], { workspace: f.workspace, json: true });
  assert.equal((await check()).exitCode, 0);
  const files = await Promise.all([
    f.node("Loose.md", { id: "node-loose0", type: "goal" }),
    f.node("Second/Second.md", { id: "node-second", type: "goal" }),
    f.node("Top/Prompt/Prompt.md", { id: "node-prompt", type: "prompt" }),
    f.node("Top/Prompt/Child/Child.md", { id: "node-child0", type: "output" }),
    f.node("Top/Unknown/Unknown.md", { id: "node-unk000", type: "comment" }),
    f.node("Top/No id/No id.md", { type: "goal" }),
    f.node("Top/Two/One.md", { id: "node-extra1", type: "output" }),
    f.node("Top/Two/Two.md", { id: "node-extra2", type: "output" }),
    f.node("Top/Double one/One.md", { id: "node-repeat", type: "output" }),
    f.node("Top/Double two/Two.md", { id: "node-repeat", type: "output" }),
  ]);
  const before = await Promise.all(files.map((file) => fs.readFile(file)));
  const result = await check();
  assert.equal(result.exitCode, 1, result.stderr);
  const errors = JSON.parse(result.stdout).errors as { path: string; reason: string }[];
  assert.deepEqual(
    errors.map(({ path }) => path).sort(),
    [
      ".tent/Loose.md",
      ".tent/Second/Second.md",
      ".tent/Top/Prompt/Child/Child.md",
      ".tent/Top/Unknown/Unknown.md",
      ".tent/Top/No id/No id.md",
      ".tent/Top/Two/One.md",
      ".tent/Top/Two/Two.md",
      ".tent/Top/Double one/One.md",
      ".tent/Top/Double two/Two.md",
    ].sort(),
  );
  assert.deepEqual(await Promise.all(files.map((file) => fs.readFile(file))), before);
});

test("workspace check checks only Node ids in links and reports missing paths and sections", async (t) => {
  const f = await graphFixture(t);
  await f.projectFile("docs/req file.md", "# Present\n\nText");
  await f.projectFile("docs/binary.md", "# Part\n\0");
  await fs.writeFile(await f.projectFile("docs/invalid UTF-8.md"), Buffer.from([0xff, 0xfe, 0xff]));
  await f.node(
    "Top/Output/Old filename.md",
    {
      id: "node-output",
      type: "output",
      files: [
        "docs/req file.md#Absent",
        "docs/missing.md",
        "docs/no-match*",
        "docs/binary.md#Part",
        "docs/invalid UTF-8.md#Part",
      ],
      resource: "legacy-missing.md",
      sources: { ignored: true },
    },
    [
      "Example: node-xxxxxx or `node-123456`.",
      "[missing](node-absent) [live](node-top000) [file](other/node-abcdef.md)",
      "![image](node-image0) [node-label0](https://example.invalid/)",
      "[reference][target]",
      "",
      "[target]: node-ref000",
      "[unused]: node-unused",
    ].join("\n"),
  );
  const check = await runWorkspaceCommand("check", [], { workspace: f.workspace, json: true });
  assert.equal(check.exitCode, 1);
  const result = JSON.parse(check.stdout);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.issues
      .map((item: { target?: string; file?: string }) => item.target ?? item.file)
      .sort(),
    [
      "node-absent",
      "node-ref000",
      "docs/req file.md#Absent",
      "docs/missing.md",
      "docs/no-match*",
      "docs/binary.md#Part",
      "docs/invalid UTF-8.md#Part",
    ].sort(),
  );
  for (const file of ["docs/binary.md", "docs/invalid UTF-8.md"]) {
    assert.equal(
      result.issues.find((issue: { file?: string }) => issue.file === `${file}#Part`)?.reason,
      `files names a section of ${file}, which is not text`,
    );
  }
});
