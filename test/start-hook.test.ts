import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runHookCommand } from "../src/cli/hook.js";
import { graphFixture } from "./graph-fixture.js";
import { initializeFixtureRepository } from "./scratch.js";

test("Start reads the top goal's pointer and matches the SPEC on both hosts", async (t) => {
  const f = await graphFixture(t, false);
  const spec = await fs.readFile(path.resolve("docs/SPEC.md"), "utf8");
  const template = /### Start[\s\S]*?```text\r?\n([\s\S]*?)\r?\n```/
    .exec(spec)?.[1]
    ?.replaceAll("\r\n", "\n");
  assert.ok(template);
  const start = async (host: string, source: string, cwd = f.workspace) => {
    const result = await runHookCommand("start", ["--host", host], {
      packageRoot: process.cwd(),
      stdin: JSON.stringify({
        hook_event_name: "SessionStart",
        cwd,
        session_id: "unbound",
        source,
      }),
    });
    assert.equal(result.exitCode, 0, result.stderr);
    if (!result.stdout) return "";
    const envelope = JSON.parse(result.stdout).hookSpecificOutput;
    assert.equal(envelope.hookEventName, "SessionStart");
    return envelope.additionalContext as string;
  };
  const expected = template.replace("<root>/.tent/", f.systemRoot + path.sep);
  assert.equal(
    await start("codex", "startup"),
    expected.replace("Top goal: <name>: <absolute path>", "No Nodes yet."),
  );
  const top = await f.node(
    "Renamed/Original.md",
    { id: "node-top000", type: "goal" },
    "PRIVATE BODY",
  );
  await f.adapter.writeFile("Renamed/Child/Child.md", "unparseable child");
  for (const host of ["codex", "claude-code"])
    for (const source of ["startup", "resume", "clear", "compact"])
      assert.equal(
        await start(host, source),
        expected.replace("<name>", "Renamed").replace("<absolute path>", top),
      );
  const separate = path.join(f.workspace, "independent checkout");
  await fs.mkdir(separate);
  initializeFixtureRepository(separate);
  assert.equal(await start("codex", "startup", separate), "");
  assert.equal(await f.adapter.history.currentCommit(), null);
});
