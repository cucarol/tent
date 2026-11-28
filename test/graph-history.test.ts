import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { runLoadCommand } from "../src/cli/load-command.js";
import { runTurnHook } from "../src/cli/turn-hook.js";
import { git } from "./helpers.js";
import { graphFixture } from "./graph-fixture.js";

test("history follows one id through directory rename, move, edit and deletion", async (t) => {
  const f = await graphFixture(t);
  await f.node("Top/Target/Target.md", { id: "node-target", type: "goal" });
  const output = await f.node(
    "Top/Output/Output.md",
    {
      id: "node-output",
      type: "output",
      files: ["src/current.ts"],
    },
    "[Target](node-target)",
  );
  await f.projectFile("src/current.ts", "source");
  const original = await fs.readFile(output, "utf8");
  const history = (extra: string[] = []) =>
    runNodeCommand("history", ["node-output", ...extra], {
      workspace: f.workspace,
      json: extra.length === 0,
    });
  const before = await history();
  assert.equal(before.exitCode, 0, before.stderr);
  const oldVersion = JSON.parse(before.stdout).items[0].changes[0].after;
  const destination = path.join(f.systemRoot, "Top/Target/Retitled");
  await fs.rename(path.dirname(output), destination);
  const load = await runLoadCommand(["src/current.ts", "--workspace", f.workspace]);
  assert.match(load.stdout, /Retitled \(output\):/);
  assert.match(load.stdout, /Output\.md/);
  await fs.appendFile(path.join(destination, "Output.md"), "\nEdited.\n");
  assert.equal((await history()).exitCode, 0);
  await fs.unlink(path.join(destination, "Output.md"));
  const versions = await history();
  assert.equal(versions.exitCode, 0, versions.stderr);
  const rows = JSON.parse(versions.stdout).items;
  assert.equal(rows.length, 4);
  const move = rows[1].changes[0];
  assert.deepEqual(
    [move.before.path, move.after.path],
    ["Top/Output/Output.md", "Top/Target/Retitled/Output.md"],
  );
  assert.equal(rows[3].changes[0].after, undefined);
  assert.equal((await history(["--version", JSON.stringify(oldVersion)])).stdout, original);
});

test("Stop reports invalid documents once and sees edits captured elsewhere", async (t) => {
  const f = await graphFixture(t);
  const stop = (active = false) =>
    runTurnHook(
      "codex",
      {
        eventName: "Stop",
        cwd: f.workspace,
        stopHookActive: active,
      },
      (reason) => reason,
    );
  await f.projectFile("src/login.ts", "original\n");
  await git(f.workspace, "add", ".");
  await git(f.workspace, "commit", "-m", "baseline");
  await stop();

  const bad = await f.node("Top/Bad/Bad.md", { type: "output" }, "No identity.");
  assert.match(await stop(), /These Tent files have problems:[\s\S]+frontmatter needs id/);
  assert.equal(await stop(), "{}\n");
  await fs.appendFile(bad, "\nChanged invalid document.\n");
  assert.match(await stop(), /These Tent files have problems:/);
  await f.node("Top/Top.md", { id: "node-top000", type: "goal" }, "Updated goal.");
  await runLoadCommand(["node-top000", "--workspace", f.workspace]);
  assert.equal(await stop(), "{}\n");
  assert.equal(await stop(true), "{}\n");
  const versions = await f.adapter.history.nodeVersionPage("node-top000", 0, 100);
  assert.equal(versions.total, 2);
  assert.ok(
    versions.items.every(
      ({ changes }) => changes.length === 1 && changes[0]?.after?.path === "Top/Top.md",
    ),
  );
});
