import assert from "node:assert/strict";
import fs from "node:fs/promises";
import fsPromises from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { syncBuiltinESMExports } from "node:module";
import { exportGraph } from "../src/fs/graph-export.js";
import { runWorkspaceCommand } from "../src/cli/workspace-commands.js";
import { runTurnHook } from "../src/cli/turn-hook.js";
import { SqliteDocumentHistory } from "../src/fs/sqlite-history.js";
import { historyPaths, initializeFixtureRepository, testScratchRoot } from "./scratch.js";
import { removeTestFixture } from "./node-fs.js";
import { scaffoldInWorkspace } from "./scaffold.js";
import { graphFixture } from "./graph-fixture.js";

test("export captures and copies graph bytes and history without resolving materials", async (t) => {
  const f = await graphFixture(t);
  await f.node(
    "Top/Output/Old filename.md",
    {
      id: "node-output",
      type: "output",
      files: ["missing/docs.md"],
    },
    "Still part of the graph.",
  );
  const malformed = await f.node("Top/Bad/Bad.md", { type: "output" });
  await f.adapter.writeFile("temp/message.md", "Message");
  await f.adapter.writeFile("canvas.json", '{ "comments": ["A comment on the canvas"] }\n');
  await f.adapter.writeFile("Top/ignore.txt", "Working file");
  const command = await runWorkspaceCommand("export", ["--output", "bundle"], {
    workspace: f.workspace,
    json: true,
  });
  assert.equal(command.exitCode, 0, command.stderr);
  const out = JSON.parse(command.stdout).outputDir;
  assert.equal(out, path.join(f.workspace, "bundle"));
  const copied = path.join(out, ".tent");
  assert.deepEqual(await fs.readdir(out), [".tent"]);
  for (const file of [malformed, path.join(f.systemRoot, "canvas.json")]) {
    const relative = path.relative(f.systemRoot, file);
    assert.deepEqual(await fs.readFile(path.join(copied, relative)), await fs.readFile(file));
  }
  assert.deepEqual(
    (await historyPaths(copied)).sort(),
    ["Top/Output/Old filename.md", "Top/Top.md"].sort(),
  );
  for (const file of ["temp", ".git", "Top/ignore.txt"])
    await assert.rejects(fs.access(path.join(copied, file)), { code: "ENOENT" });
  const existing = await runWorkspaceCommand("export", ["--output", "bundle"], {
    workspace: f.workspace,
  });
  assert.equal(existing.exitCode, 1);
  assert.equal(
    existing.stderr,
    `${out} is already there.\nNext: name a directory that does not exist yet\n`,
  );
  assert.deepEqual(await fs.readdir(out), [".tent"]);
});

test("export accepts an absolute destination outside the Workspace", async (t) => {
  const f = await graphFixture(t);
  const sibling = await fs.mkdtemp(path.join(testScratchRoot(), "export-target-"));
  t.after(() => removeTestFixture(sibling, { recursive: true, force: true }));
  const destination = path.join(sibling, "bundle");
  const result = await runWorkspaceCommand("export", ["--output", destination], {
    workspace: f.workspace,
    json: true,
  });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).outputDir, destination);
  assert.deepEqual(await historyPaths(path.join(destination, ".tent")), ["Top/Top.md"]);
});

test("export copies graph history, turns and explanations together", async (t) => {
  const f = await graphFixture(t);
  const source = f.adapter.history;
  assert.ok(source instanceof SqliteDocumentHistory);
  await runTurnHook(
    "codex",
    {
      eventName: "Stop",
      cwd: f.workspace,
      sessionId: "source-session",
      lastMessage: "Source reply",
    },
    String,
  );
  const [{ turn }] = await source.turns.list();
  const markdown = "Explanation to retain";
  assert.ok(await source.turns.explain(turn.id, markdown));
  const { outputDir } = await exportGraph(
    { workspaceRoot: f.workspace, systemRoot: f.systemRoot },
    "output/with-turns",
  );
  assert.ok((await fs.stat(path.join(outputDir, ".tent/history.sqlite"))).isFile());
  await assert.rejects(fs.access(path.join(outputDir, ".tent/.git")), { code: "ENOENT" });
  const copy = new SqliteDocumentHistory(path.join(outputDir, ".tent"));
  try {
    assert.deepEqual(await copy.changesInRange(), await source.changesInRange());
    assert.deepEqual(await copy.turns.list(), await source.turns.list());
    assert.deepEqual(await copy.turns.detail(turn.id), await source.turns.detail(turn.id));
    assert.equal((await copy.turns.detail(turn.id))?.explanation, markdown);
  } finally {
    await copy.close();
  }
});

test("a Workspace copied as a directory keeps its history and recorded turns", async (t) => {
  const f = await graphFixture(t);
  await runTurnHook(
    "codex",
    { eventName: "Stop", cwd: f.workspace, lastMessage: "Source reply" },
    String,
  );
  const source = f.adapter.history;
  assert.ok(source instanceof SqliteDocumentHistory);
  const [{ turn }] = await source.turns.list();
  assert.ok(await source.turns.explain(turn.id, "Explanation to retain"));
  const events = await source.changesInRange();
  const detail = await source.turns.detail(turn.id);
  await f.adapter.close();

  const relocated = await fs.mkdtemp(path.join(testScratchRoot(), "history-copy-"));
  t.after(() => removeTestFixture(relocated, { recursive: true, force: true }));
  await fs.cp(f.systemRoot, path.join(relocated, ".tent"), { recursive: true });
  initializeFixtureRepository(relocated);
  const copied = new SqliteDocumentHistory(path.join(relocated, ".tent"));
  try {
    assert.deepEqual(await copied.changesInRange(), events);
    assert.deepEqual(await copied.turns.detail(turn.id), detail);
    assert.equal(await runTurnHook("codex", { eventName: "Stop", cwd: relocated }, String), "{}\n");
    assert.equal((await copied.turns.list()).length, 1);
  } finally {
    await copied.close();
  }
});

for (const outcome of ["success", "failure"]) {
  test(
    `Windows export publication retries sharing errors with ${outcome} and leaves no staging directory`,
    { skip: process.platform !== "win32" },
    async (t) => {
      const scratch = path.resolve(testScratchRoot());
      await fs.mkdir(scratch, { recursive: true });
      const workspace = await fs.mkdtemp(path.join(scratch, "export-rename-"));
      t.after(() => removeTestFixture(workspace, { recursive: true, force: true }));
      await scaffoldInWorkspace(workspace, { name: "rename retry" });
      const systemRoot = path.join(workspace, ".tent"),
        destination = path.join(workspace, "output", "bundle"),
        mount = {
          workspaceRoot: workspace,
          systemRoot,
        },
        originalRename = fsPromises.rename,
        failure = Object.assign(new Error("export directory occupied"), { code: "EBUSY" });
      let attempts = 0;
      const mocked = t.mock.method(
        fsPromises,
        "rename",
        async (...args: Parameters<typeof originalRename>) => {
          const [from, to] = args;
          if (to === destination && (++attempts <= 2 || outcome === "failure")) throw failure;
          return originalRename(from, to);
        },
      );
      syncBuiltinESMExports();
      try {
        const publication = exportGraph(mount, "output/bundle");
        if (outcome === "failure") await assert.rejects(publication, (error) => error === failure);
        else assert.equal((await publication).outputDir, destination);
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.equal(attempts, outcome === "success" ? 3 : 10);
      assert.deepEqual(
        await fs.readdir(path.dirname(destination)),
        outcome === "success" ? ["bundle"] : [],
      );
      if (outcome === "failure") {
        await assert.rejects(fs.stat(destination), { code: "ENOENT" });
        await exportGraph(mount, "output/bundle");
      }
      assert.deepEqual(await fs.readdir(destination), [".tent"]);
      assert.deepEqual(await historyPaths(path.join(destination, ".tent")), []);
    },
  );
}
