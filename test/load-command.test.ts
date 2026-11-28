import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import path from "node:path";
import { runLoadCommand } from "../src/cli/load-command.js";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { graphFixture } from "./graph-fixture.js";

test("load uses the actual Node file and lists the nearest goal and its prompts first", async (t) => {
  const f = await graphFixture(t);
  const top = path.join(f.systemRoot, "Top/Top.md");
  const ways = await f.node("Top/Ways/Ways.md", { id: "node-ways00", type: "prompt" });
  const auth = await f.node("Top/Auth/Auth.md", {
    id: "node-auth00",
    type: "goal",
    files: ["src/"],
  });
  const codes = await f.node("Top/Auth/Codes/Codes.md", { id: "node-codes0", type: "prompt" });
  const login = await f.node(
    "Top/Auth/Login/Before rename.md",
    { id: "node-login0", type: "output", files: ["src/login.ts"], description: 42 },
    "\r\nThe sign-in\r\npage.\r\n  \r\nThe rest stays in the file.",
  );
  await f.projectFile("src/login.ts", "code");
  await f.projectFile("src/ignored.ts", "ignored");
  await f.projectFile(".gitignore", "src/ignored.ts\n");
  const load = (...args: string[]) => runLoadCommand(["--workspace", f.workspace, ...args]);
  const result = await load("src/login.ts");
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(
    result.stdout,
    [
      "These Tent Nodes cover src/login.ts:",
      "- Login (output): " + login + " — The sign-in page.",
      "",
      "Above them, nearest first:",
      "- Auth (goal): " + auth,
      "- Codes (prompt): " + codes,
      "- Top (goal): " + top,
      "- Ways (prompt): " + ways,
      "",
    ].join("\n"),
  );
  const none = await load("src/ignored.ts");
  assert.equal(
    none.stdout,
    [
      "No Tent Node covers src/ignored.ts.",
      "",
      "Above them, nearest first:",
      "- Top (goal): " + top,
      "- Ways (prompt): " + ways,
      "",
    ].join("\n"),
  );
  const outside = path.join(path.dirname(f.workspace), "elsewhere.ts");
  assert.equal(
    (await load(outside)).stderr,
    outside + " is outside the Workspace at " + f.workspace + ".\n",
  );
});

test("load by id uses type and creation order and ignores legacy status", async (t) => {
  const f = await graphFixture(t);
  const create = async (name: string, type: string, id: string, parent = "node-top000") => {
    const made = await runNodeCommand(
      "create",
      [name, "--type", type, "--id", id, "--parent", parent],
      { workspace: f.workspace, json: true },
    );
    assert.equal(made.exitCode, 0, made.stderr);
  };
  await create("Last type", "output", "node-out000");
  await create("Z prompt", "prompt", "node-prompt");
  await create("A prompt", "prompt", "node-apr000");
  await create("Goal", "goal", "node-goal00");
  await f.node("Top/Retired/Retired.md", { id: "node-retire", type: "goal", status: "deprecated" });
  await f.node(
    "Top/Retired/Child/Child.md",
    {
      id: "node-child0",
      type: "output",
      files: ["retired.md"],
      resource: "legacy.md",
      sources: { ignored: true },
      tags: 42,
    },
    "𠮷".repeat(201),
  );
  await f.projectFile("retired.md");
  const load = (...args: string[]) => runLoadCommand(["--workspace", f.workspace, ...args]);
  const actual = await load("node-top000");
  assert.match(
    actual.stdout,
    /Top \(goal\):[^\n]+\n\nUnder it:\n- Z prompt \(prompt\):[^\n]+\n- A prompt \(prompt\):[^\n]+\n- Goal \(goal\):[^\n]+\n- Retired \(goal\):[^\n]+\n- Last type \(output\):/,
  );
  const child = await load("node-child0");
  assert.equal(child.exitCode, 0, child.stderr);
  assert.ok(child.stdout.split("\n")[0]?.endsWith(" — " + "𠮷".repeat(200) + "…"));
  assert.match((await load("retired.md")).stdout, /^These Tent Nodes cover retired.md:/);
  await f.projectFile("legacy.md");
  assert.match((await load("legacy.md")).stdout, /^No Tent Node covers legacy.md\./);
  const goal = await load("node-goal00");
  assert.match(goal.stdout, /^Goal \(goal\):[^\n]+\n\nAbove it, nearest first:\n- Top \(goal\):/);
  await fs.rename(
    path.join(f.systemRoot, "Top/Z prompt"),
    path.join(f.systemRoot, "Top/Z renamed"),
  );
  const renamed = await load("node-top000");
  assert.match(renamed.stdout, /Under it:\n- Z renamed[^\n]+Z prompt\.md\n- A prompt/);
});
