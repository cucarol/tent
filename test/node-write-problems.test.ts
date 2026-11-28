import assert from "node:assert/strict";
import test from "node:test";
import { checkNodeWriteProblems } from "../src/fs/node-write-problems.js";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { graphFixture } from "./graph-fixture.js";

test("write receipts report only documents saved in this command", async (t) => {
  const f = await graphFixture(t);
  await f.node("Top/Old/Old.md", { id: "node-old000", type: "output", files: ["old-missing.md"] });
  const result = await runNodeCommand(
    "create",
    [
      "New",
      "--type",
      "output",
      "--parent",
      "node-top000",
      "--body",
      "[link](node-absent)",
      "--file",
      "missing.md",
    ],
    { workspace: f.workspace, json: true },
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(result.stdout).problems.map(({ kind }: { kind: string }) => kind),
    ["unresolved-link", "missing-material-file"],
  );
  assert.doesNotMatch(result.stdout, /old-missing/);
});

test("selected checks use the shared catalog but read only selected bodies", async (t) => {
  const f = await graphFixture(t);
  await f.node("Top/A/A.md", { id: "node-aaaaaa", type: "output" }, "[missing](node-absent)");
  await f.node("Top/B/B.md", { id: "node-bbbbbb", type: "output" }, "[missing](node-absent)");
  const read = f.adapter.readFile.bind(f.adapter);
  const reads: string[] = [];
  f.adapter.readFile = async (file) => {
    reads.push(file);
    return read(file);
  };
  const problems = await checkNodeWriteProblems(f.adapter, f.workspace, ["Top/A/A.md"]);
  assert.deepEqual(reads, ["Top/A/A.md"]);
  assert.deepEqual(
    problems.map(({ path }) => path),
    [".tent/Top/A/A.md"],
  );
});
