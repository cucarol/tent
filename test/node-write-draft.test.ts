import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadNodeCatalog } from "../src/core/graph/node-catalog.js";
import { test, type TestContext } from "node:test";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { parseFrontmatter } from "../src/core/base/frontmatter.js";
import { type NodeWriteBatchInput } from "../src/core/write/node-write-batch.js";
import { writeNodesDraft } from "../src/core/write/node-write-draft.js";
import { openNodeDraft } from "../src/fs/node-draft-consumption.js";
import { openTestFs, removeTestFixture } from "./node-fs.js";
import { scaffoldInWorkspace } from "./scaffold.js";
import {
  initializeFixtureRepository,
  initializeFixtureHistory,
  testScratchRoot,
} from "./scratch.js";
import { editNode, readNodeFile, saveNodesBatch } from "./node-edit.js";

async function fixture(t: TestContext, items: NodeWriteBatchInput["items"]) {
  const workspace = await fs.mkdtemp(path.join(testScratchRoot(), "node-write-draft-"));
  t.after(() =>
    removeTestFixture(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  initializeFixtureRepository(workspace);
  await scaffoldInWorkspace(workspace, { name: "Draft" });
  const root = path.join(workspace, ".tent");
  await initializeFixtureHistory(root);
  const adapter = openTestFs(root);
  const filename = path.join(workspace, "draft.json");
  const report = path.join(workspace, "draft.report.json");
  await fs.writeFile(filename, JSON.stringify({ items }, null, 2));
  await fs.writeFile(report, "complete scan snapshot\n");
  const env = { fs: adapter };
  const save = async () => {
    const draft = await openNodeDraft(filename, root);
    return writeNodesDraft(env, draft.input, draft.store);
  };
  return { workspace, root, adapter, filename, report, env, save };
}

test("draft saves ready entries and waits for parents; link ids survive a later save", async (t) => {
  const f = await fixture(t, [
    { ref: "top", name: "Top", type: "goal", body: "Why [output](@later)" },
    { ref: "goal", name: "Goal", type: "goal", parent: "@top", body: "" },
    {
      ref: "later",
      name: "Later",
      type: "output",
      parent: "@goal",
      body: "Ready when the goal is.",
    },
    { ref: "unassigned", name: "Unassigned", type: "output", body: "Needs a parent." },
  ]);
  const first = await f.save();
  assert.equal(first.results.length, 1);
  const top = first.results[0]!;
  const remaining = JSON.parse(await fs.readFile(f.filename, "utf8")) as NodeWriteBatchInput;
  assert.deepEqual(
    remaining.items.map((item) => item.ref),
    ["goal", "later", "unassigned"],
  );
  const [goal, later, unassigned] = remaining.items;
  assert.equal(goal!.parent, top.nodeId);
  assert.match(later!.id!, /^node-[a-z0-9]{6}$/);
  assert.ok(
    (await readNodeFile(f.adapter, top.nodeId)).body.includes("[output](" + later!.id + ")"),
  );
  goal!.body = "A settled goal.";
  unassigned!.parent = "@goal";
  await fs.writeFile(f.filename, JSON.stringify(remaining));
  const second = await f.save();
  assert.equal(second.results.length, 3);
  assert.ok(second.results.some((item) => item.nodeId === later!.id));
  for (const file of [f.filename, f.report])
    await assert.rejects(fs.access(file), { code: "ENOENT" });
});

test("a failed draft capture keeps the ids and allows replay without rewriting the saved files", async (t) => {
  const f = await fixture(t, [{ ref: "top", name: "Top", type: "goal", body: "A goal." }]);
  const capture = f.adapter.history.capture.bind(f.adapter.history);
  f.adapter.history.capture = async () => {
    throw new Error("Injected history failure");
  };
  await assert.rejects(f.save(), /Injected history failure/);
  f.adapter.history.capture = capture;
  const checkpoint = JSON.parse(await fs.readFile(f.filename, "utf8")) as NodeWriteBatchInput;
  const id = checkpoint.items[0]!.id!;
  const raw = await f.adapter.readFile("Top/Top.md");
  const result = await runNodeCommand("create", ["--draft", "draft.json"], {
    workspace: f.workspace,
    json: true,
  });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).results[0].nodeId, id);
  assert.equal(await f.adapter.readFile("Top/Top.md"), raw);
  assert.equal((await f.adapter.history.nodeVersionPage(id, 0, 5)).total, 1);
});

function childProcess(args: string[], ipc = false) {
  const worker = spawn(process.execPath, args, {
    windowsHide: true,
    stdio: ipc ? ["ignore", "pipe", "pipe", "ipc"] : ["ignore", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "";
  worker.stdout!.on("data", (bytes) => {
    stdout += bytes;
  });
  worker.stderr!.on("data", (bytes) => {
    stderr += bytes;
  });
  const done = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    stdout: string;
    stderr: string;
  }>((resolve) => {
    worker.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  return { worker, done };
}

for (const cut of ["ids-checkpointed", "partial-file", "node-written", "captured"] as const) {
  test(`hard interruption at ${cut} resumes the same CLI command with exactly one of each identity`, async (t) => {
    const parentBody =
      cut === "partial-file"
        ? "Parent body [child](@child)\n\n" + "Full body line.\n".repeat(65_536) + "UNIQUE-END"
        : "Parent body [child](@child)";
    const f = await fixture(t, [
      {
        ref: "parent",
        name: "Parent",
        type: "goal",
        body: parentBody,
      },
      {
        ref: "child",
        parent: "@parent",
        name: "Child",
        type: "prompt",
        body: "Child body [parent](@parent)",
        files: ["docs/parent.md"],
      },
    ]);
    const head = await f.adapter.history.currentCommit();
    await f.adapter.close();
    const harness = fileURLToPath(new URL("./fixtures/node-write-draft-child.ts", import.meta.url));
    const worker = childProcess(["--import", "tsx", harness, f.workspace, cut], true);
    let ids: string[] = [];
    let writePath: string | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Timed out at ${cut}`)), 60_000);
        worker.worker.once("message", (value) => {
          clearTimeout(timeout);
          const message = value as { point: string; writePath?: string };
          assert.equal(message.point, cut);
          writePath = message.writePath;
          resolve();
        });
        worker.worker.once("close", async () => {
          clearTimeout(timeout);
          reject(new Error(`Child exited before checkpoint: ${JSON.stringify(await worker.done)}`));
        });
      });
      const checkpoint = JSON.parse(await fs.readFile(f.filename, "utf8"));
      ids = checkpoint.items.map((item: { id: string }) => item.id);
      assert.equal(new Set(ids).size, 2);
      assert.ok(ids.every((id) => /^node-[a-z0-9]+$/i.test(id)));
      assert.deepEqual(
        checkpoint.items.map((item: { body: string }) => item.body),
        [parentBody, "Child body [parent](@parent)"],
      );
      assert.equal(await fs.readFile(f.report, "utf8"), "complete scan snapshot\n");
      if (cut === "node-written") {
        assert.equal(
          await fs.stat(path.join(f.root, "Parent/Parent.md")).then(
            () => true,
            () => false,
          ),
          true,
        );
      }
      if (cut === "partial-file") {
        assert.ok(writePath);
        const partial = parseFrontmatter(await fs.readFile(writePath, "utf8"));
        const expected = parentBody.replace("@child", ids[1]!);
        assert.equal(partial.data.id, ids[0]);
        assert.ok(partial.body.length > 0 && partial.body.length < expected.length);
        assert.ok(expected.startsWith(partial.body));
        assert.doesNotMatch(partial.body, /UNIQUE-END/);
      }
      worker.worker.kill("SIGKILL");
      const killed = await worker.done;
      assert.equal(killed.signal, "SIGKILL");
      if (cut === "partial-file")
        await assert.rejects(fs.access(path.join(f.root, "Parent/Parent.md")), { code: "ENOENT" });
      t.diagnostic(
        JSON.stringify({
          cut,
          pid: worker.worker.pid,
          signal: killed.signal,
          checkpointIds: ids,
          retainedDraftBodies: checkpoint.items.length,
        }),
      );
    } finally {
      if (worker.worker.exitCode === null && worker.worker.signalCode === null)
        worker.worker.kill("SIGKILL");
      await worker.done;
    }
    // Fresh process executes the identical user command; the command captures published Node files first.
    const cli = fileURLToPath(new URL("../src/cli/tent.ts", import.meta.url));
    const resumed = await childProcess([
      "--import",
      "tsx",
      cli,
      "node",
      "create",
      "--draft",
      "draft.json",
      "--json",
      "--workspace",
      f.workspace,
    ]).done;
    assert.equal(resumed.code, 0, JSON.stringify(resumed));
    assert.deepEqual(
      JSON.parse(resumed.stdout).results.map((item: { nodeId: string }) => item.nodeId),
      ids,
    );
    const reopened = openTestFs(f.root);
    const catalog = await loadNodeCatalog(reopened);
    assert.equal(catalog.byPath.size, 2);
    assert.deepEqual([...catalog.byId.keys()].sort(), [...ids].sort());
    const parent = await readNodeFile(reopened, ids[0]!);
    const child = await readNodeFile(reopened, ids[1]!);
    assert.equal(parent.body, parentBody.replace("@child", ids[1]!));
    if (cut === "partial-file") {
      const version = (await reopened.history.pathVersions(parent.path)).latest!;
      assert.equal(await reopened.history.read(version), parent.raw);
    }
    assert.equal(child.body, "Child body [parent](" + ids[0] + ")");
    assert.equal((child.frontmatter.files as string[])[0], "docs/parent.md");
    const events = await reopened.history.changesInRange({ from: head ?? undefined });
    assert.ok(events.length >= 1 && events.length <= 2);
    for (const id of ids) {
      const { items: versions } = await reopened.history.nodeVersionPage(id, 0, 100);
      assert.equal(versions.length, 1);
    }
    assert.equal(
      await fs.stat(f.filename).then(
        () => true,
        () => false,
      ),
      false,
    );
    assert.equal(
      await fs.stat(f.report).then(
        () => true,
        () => false,
      ),
      false,
    );
  });
}

test("draft CLI rejects direct-create options without consuming artifacts", async (t) => {
  const f = await fixture(t, [
    { ref: "ready", name: "Ready", type: "prompt", body: "Ready facts" },
  ]);
  const before = await fs.readFile(f.filename, "utf8");
  const report = await fs.readFile(f.report, "utf8");
  const head = await f.adapter.history.currentCommit();
  for (const [command, args] of [
    ["create", ["Name", "--draft", "draft.json"]],
    ["create", ["--draft", "draft.json", "--description", "Wrong mode"]],
    ["create", ["--draft", "draft.json", "--source", "src/"]],
  ] as Array<[string, string[]]>) {
    const result = await runNodeCommand(command, args, { workspace: f.workspace });
    assert.equal(result.exitCode, 1);
    assert.equal(result.stdout, "");
    assert.equal(await fs.readFile(f.filename, "utf8"), before);
    assert.equal(await fs.readFile(f.report, "utf8"), report);
    assert.equal(await f.adapter.history.currentCommit(), head);
    assert.equal(await f.adapter.exists("Ready"), false);
  }
});
