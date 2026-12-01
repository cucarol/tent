import assert from "node:assert/strict";
import test from "node:test";
import { runShowCommand } from "../src/cli/show-command.js";
import { shownBySession } from "../src/core/return/shown.js";
import { SqliteDocumentHistory } from "../src/fs/sqlite-history.js";
import { graphFixture } from "./graph-fixture.js";
import { fakeCrossAgent } from "./scratch.js";

const as = (id: string) => JSON.stringify({ id, host: "codex", name: id });

test("show keeps one set per session, replaces it, clears it and names what went wrong", async (t) => {
  const f = await graphFixture(t, false);
  const store = f.adapter.history;
  assert.ok(store instanceof SqliteDocumentHistory);
  await f.node("Top/Top.md", { id: "node-top000", type: "goal" });
  await f.node("Top/Part/Part.md", { id: "node-part00", type: "output" });
  const show = (...ids: string[]) => runShowCommand([...ids, "--workspace", f.workspace]);
  const rows = async () =>
    (await store.turns.shown()).map(({ session, nodes }) => ({ session, nodes }));

  fakeCrossAgent(t);
  assert.deepEqual(await show("node-top000"), {
    exitCode: 1,
    stdout: "",
    stderr:
      "Can't tell which session is running this.\nNext: run tent show from inside an agent session.\n",
  });

  fakeCrossAgent(t, { FAKE_CROSS_AGENT_SELF: as("first") });
  assert.deepEqual(await show("node-top000", "node-gone00"), {
    exitCode: 1,
    stdout: "",
    stderr:
      "No Node node-gone00.\nNext: copy the id from the id: line of the Node's file, or from a [name](id) link.\n",
  });
  assert.deepEqual(await rows(), []);

  assert.equal(
    (await show("node-top000", "node-part00", "node-top000")).stdout,
    "Showing 2 Nodes to the user.\n",
  );
  assert.deepEqual(await rows(), [{ session: "first", nodes: ["node-top000", "node-part00"] }]);

  fakeCrossAgent(t, { FAKE_CROSS_AGENT_SELF: as("second") });
  await show("node-part00");
  fakeCrossAgent(t, { FAKE_CROSS_AGENT_SELF: as("first") });
  assert.equal((await show("node-part00")).stdout, "Showing 1 Node to the user.\n");
  assert.deepEqual(await rows(), [
    { session: "second", nodes: ["node-part00"] },
    { session: "first", nodes: ["node-part00"] },
  ]);

  assert.deepEqual(await show(), { exitCode: 0, stdout: "Cleared what you showed.\n", stderr: "" });
  assert.deepEqual(await rows(), [{ session: "second", nodes: ["node-part00"] }]);

  assert.match((await runShowCommand(["--help"])).stdout, /^Usage: tent show <node-id>\.\.\./);
});

test("a session the user removed after it showed Nodes shows nothing", () => {
  const rows = [
    { host: "codex", session: "a", time: "2026-12-01T01:00:00.000Z", nodes: ["node-top000"] },
    { host: "codex", session: "b", time: "2026-12-01T03:00:00.000Z", nodes: ["node-part00"] },
  ];
  const removed = { "codex:a": "2026-12-01T02:00:00.000Z", "codex:b": "2026-12-01T02:00:00.000Z" };
  assert.deepEqual(shownBySession(rows, removed), {
    "codex:b": { time: "2026-12-01T03:00:00.000Z", nodes: ["node-part00"] },
  });
});
