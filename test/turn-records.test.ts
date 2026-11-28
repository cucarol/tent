import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runExplainCommand } from "../src/cli/explain-command.js";
import { runHookCommand } from "../src/cli/hook.js";
import { runTurnHook } from "../src/cli/turn-hook.js";
import { captureNativeNodeEdits } from "../src/core/graph/node-native-capture.js";
import { requestTurnExplanation } from "../src/core/comments/user-comments.js";
import { SqliteDocumentHistory } from "../src/fs/sqlite-history.js";
import { DatabaseSync } from "../src/fs/sqlite-runtime.js";
import { graphFixture } from "./graph-fixture.js";
import { git } from "./helpers.js";
import { fakeCrossAgent } from "./scratch.js";

const first = "first-session";
const second = "second-session";

async function fixture(t: Parameters<typeof graphFixture>[0]) {
  const f = await graphFixture(t, false);
  const store = f.adapter.history;
  assert.ok(store instanceof SqliteDocumentHistory);
  fakeCrossAgent(t, {
    FAKE_CROSS_AGENT_LIST: JSON.stringify([{ id: first, host: "codex", name: "Builder" }]),
  });
  const stop = async (session_id: string, stop_hook_active = false, message?: string) => {
    const result = await runHookCommand("stop", ["--host", "codex"], {
      packageRoot: process.cwd(),
      stdin: JSON.stringify({
        hook_event_name: "Stop",
        cwd: f.workspace,
        session_id,
        stop_hook_active,
        last_assistant_message: message,
      }),
    });
    assert.equal(result.exitCode, 0, result.stderr);
    return result.stdout;
  };
  const turns = async () => (await store.turns.list()).map(({ turn }) => turn);
  return { ...f, store, stop, turns };
}

test("Stop records file coverage and graph events, and only merges the matching session's continuation", async (t) => {
  const f = await fixture(t);
  await f.projectFile("a.txt", "base");
  await f.projectFile("b.txt", "base");
  await git(f.workspace, "add", ".");
  await git(f.workspace, "commit", "-m", "baseline");
  await f.stop(first);
  assert.deepEqual(await f.turns(), []);

  await f.node("Top/Top.md", { id: "node-top000", type: "goal" });
  const child = await f.node("Top/Files/Files.md", {
    id: "node-cover0",
    type: "output",
    files: ["a.txt"],
  });
  await f.projectFile("a.txt", "changed by first");
  await f.stop(first, false, "first message\n原文");
  const [initial] = await f.turns();
  assert.equal(initial!.session, first);
  assert.equal(initial!.host, "codex");
  assert.equal(initial!.title, "Builder");
  assert.equal(initial!.checkout, await fs.realpath(f.workspace));
  assert.deepEqual(initial!.files, [{ path: "a.txt", nodes: ["node-cover0"] }]);
  assert.deepEqual(initial!.events, [await f.store.currentCommit()]);
  assert.equal((await f.store.turns.detail(initial!.id))?.lastMessage, "first message\n原文");

  await f.projectFile("b.txt", "changed by second");
  await f.stop(second);
  const [other] = await f.turns();
  assert.equal(other!.session, second);
  assert.equal(other!.title, null, "the title cross-agent gives belongs to another session");
  assert.deepEqual(other!.files, [{ path: "b.txt", nodes: [] }]);
  assert.deepEqual(other!.events, []);

  await fs.appendFile(child, "\nEdited during the continuation.\n");
  await f.projectFile("b.txt", "changed by first during continuation");
  assert.equal(await f.stop(first, true, "continued"), "{}\n");
  const [continued, unchanged] = await f.turns();
  assert.equal(continued!.id, initial!.id);
  assert.deepEqual(unchanged, other);
  assert.deepEqual(continued!.files, [...initial!.files, { path: "b.txt", nodes: [] }]);
  assert.deepEqual(continued!.events, [...initial!.events, await f.store.currentCommit()]);
  assert.equal(
    (await f.store.turns.detail(continued!.id))?.lastMessage,
    "first message\n原文",
    "a continuation keeps what the Agent told the user before Tent spoke",
  );

  await f.stop(first);
  assert.equal((await f.turns()).length, 2);
  await f.projectFile("a.txt", "later continuation after an empty stop");
  assert.equal(await f.stop(first, true), "{}\n");
  const turns = await f.turns();
  assert.equal(turns.length, 3);
  assert.notEqual(turns[0]!.id, initial!.id);
});

test("a follow-up Stop reports a Node it broke and keeps the turn's first message", async (t) => {
  const f = await fixture(t);
  await f.node("Top/Top.md", { id: "node-top000", type: "goal" });
  const child = await f.node("Top/Files/Files.md", {
    id: "node-cover0",
    type: "output",
    files: ["a.txt"],
  });
  await f.projectFile("a.txt", "base");
  await git(f.workspace, "add", ".");
  await git(f.workspace, "commit", "-m", "baseline");
  await f.stop(first);

  await f.projectFile("a.txt", "changed");
  assert.equal(await f.stop(first, false, "what the Agent told the user"), "{}\n");
  const [turn] = await f.turns();
  await fs.writeFile(
    child,
    (await fs.readFile(child, "utf8")).replace("type: output", "type: invalid"),
  );
  await f.projectFile("b.txt", "changed in the follow-up");
  assert.deepEqual(JSON.parse(await f.stop(first, true, "said after Tent spoke")), {
    decision: "block",
    reason: `These Tent files have problems:\n- ${child}: --type is goal, prompt or output.`,
  });
  const [continued] = await f.turns();
  assert.equal(continued!.id, turn!.id);
  assert.deepEqual(continued!.files, [
    { path: "a.txt", nodes: ["node-cover0"] },
    { path: "b.txt", nodes: [] },
  ]);
  assert.equal((await f.store.turns.detail(turn!.id))?.lastMessage, "what the Agent told the user");
});

test("a rejected turn write also rolls back the graph event and leaves both for the next Stop", async (t) => {
  const f = await fixture(t);
  await f.node("Top/Top.md", { id: "node-top000", type: "goal" });
  const db = new DatabaseSync(path.join(f.systemRoot, "history.sqlite"));
  try {
    db.exec(`CREATE TRIGGER reject_turn BEFORE INSERT ON turns
      BEGIN SELECT RAISE(ABORT, 'rejected turn'); END;`);
    await assert.rejects(
      runTurnHook("codex", { eventName: "Stop", cwd: f.workspace, sessionId: first }, String),
      /rejected turn/,
    );
    assert.equal(await f.store.currentCommit(), null);
    assert.deepEqual(await f.turns(), []);
    db.exec("DROP TRIGGER reject_turn");
    await f.stop(first);
    assert.deepEqual((await f.turns())[0]?.events, [await f.store.currentCommit()]);
  } finally {
    db.close();
  }
});

test("Stop adds turn storage to an existing graph history", async (t) => {
  const f = await fixture(t);
  const node = await f.node("Top/Top.md", { id: "node-top000", type: "goal" });
  const original = await f.store.capture([
    { path: "Top/Top.md", raw: await fs.readFile(node, "utf8") },
  ]);
  const db = new DatabaseSync(path.join(f.systemRoot, "history.sqlite"));
  try {
    db.exec("DROP TABLE stop_turns; DROP TABLE turns");
  } finally {
    db.close();
  }
  await fs.appendFile(node, "\nChanged after upgrade.\n");
  await f.stop(first);
  const [turn] = await f.turns();
  assert.ok(turn);
  assert.deepEqual(turn.events, [original.commit, await f.store.currentCommit()]);
  assert.equal((await f.store.changesInRange()).length, 2);
});

test("a turn whose edits the page captured first still records the session's title", async (t) => {
  const f = await fixture(t);
  await git(f.workspace, "commit", "--allow-empty", "-m", "baseline");
  await f.stop(first);
  await f.node("Top/Top.md", { id: "node-top000", type: "goal" });
  await captureNativeNodeEdits(f.adapter);
  await f.stop(first);
  const [turn] = await f.turns();
  assert.deepEqual(turn?.events, [await f.store.currentCommit()]);
  assert.equal(turn?.title, "Builder");
});

test("a goal-only turn stays quiet and its graph event is recorded once across checkouts", async (t) => {
  const f = await fixture(t);
  await git(f.workspace, "commit", "--allow-empty", "-m", "baseline");
  const checkout = path.join(f.workspace, "linked");
  await git(f.workspace, "worktree", "add", "--detach", checkout);
  const stopLinked = () =>
    runTurnHook("codex", { eventName: "Stop", cwd: checkout, sessionId: second }, String);
  assert.equal(await f.stop(first), "{}\n");
  assert.equal(await stopLinked(), "{}\n");
  await f.node("Top/Top.md", { id: "node-top000", type: "goal" });
  await captureNativeNodeEdits(f.adapter);
  const notices = await Promise.all([f.stop(first), stopLinked()]);
  const turns = await f.turns();
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0]?.files, []);
  assert.deepEqual(turns[0]?.events, [await f.store.currentCommit()]);
  assert.deepEqual(notices, ["{}\n", "{}\n"]);
  assert.equal(await f.stop(first), "{}\n");
  assert.equal(await stopLinked(), "{}\n");
  assert.deepEqual(await f.turns(), turns);
});

test("explain preserves Markdown bytes, replaces a saved explanation and uses the specified replies", async (t) => {
  const f = await fixture(t);
  await f.node("Top/Top.md", { id: "node-top000", type: "goal" });
  await f.stop(first);
  const [turn] = await f.turns();
  assert.ok(turn);
  const explain = (markdown: string, id = turn.id) =>
    runExplainCommand([id, "--message", "-", "--workspace", f.workspace], markdown);
  const blank = await explain("");
  assert.equal(blank.exitCode, 1);
  assert.equal(
    blank.stderr,
    "Nothing on stdin.\nNext: pipe the explanation in: tent explain <turn-id> --message -\n",
  );
  const missing = await explain("Markdown", "missing");
  assert.equal(missing.exitCode, 1);
  assert.equal(
    missing.stderr,
    'No turn missing.\nNext: copy the id from the request, after "The user asks what this turn did:"\n',
  );
  for (const markdown of ["First [goal](node-top000).\r\n", "  Revised.\n\n"]) {
    assert.deepEqual(await explain(markdown), {
      exitCode: 0,
      stdout: `Explained ${turn.id}.\n`,
      stderr: "",
    });
    assert.equal((await f.store.turns.detail(turn.id))?.explanation, markdown);
  }
});

test("an explanation request uses the SPEC wording and includes at most twenty paths", async () => {
  const spec = (await fs.readFile("docs/SPEC.md", "utf8")).replaceAll("\r\n", "\n");
  const block = /\x60{3}text\n(The user asks what this turn did:[\s\S]*?)\n\x60{3}/.exec(spec)?.[1];
  assert.ok(block);
  const turn = {
    id: "turn-sample",
    time: "2026-11-12T01:00:00.000Z",
    checkout: "checkout",
    host: null,
    session: null,
    title: null,
    files: Array.from({ length: 23 }, (_, i) => ({ path: "file-" + i, nodes: [] })),
    events: [],
  };
  const expected = block
    .replaceAll("<turn id>", turn.id)
    .replace("<time>", turn.time)
    .replace(
      "- <path>",
      turn.files
        .slice(0, 20)
        .map(({ path }) => "- " + path)
        .join("\n"),
    )
    .replace("<n>", "3");
  assert.equal(requestTurnExplanation(turn).text, expected);
  assert.doesNotMatch(
    requestTurnExplanation({ ...turn, files: turn.files.slice(0, 20) }).text,
    /- and \d+ more/,
  );
});
