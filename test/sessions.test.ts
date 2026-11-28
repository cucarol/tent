import assert from "node:assert/strict";
import test from "node:test";
import type { TurnSummary } from "../src/core/return/turn-record.js";
import { defaultRecipient, isRunning, sessionList } from "../src/core/sessions/sessions.js";

function turn(id: string, time: string, extra: Partial<TurnSummary> = {}): TurnSummary {
  return {
    id,
    time,
    checkout: "/w",
    host: "codex",
    session: "a",
    title: null,
    files: [],
    events: [],
    hasExplanation: false,
    ...extra,
  };
}

test("the session list names sessions live and falls back to the title of their last turn", () => {
  const turns = [
    turn("t3", "2026-11-28T03:00:00Z", { session: "b", title: null }),
    turn("t2", "2026-11-28T02:00:00Z", { session: "a", title: "Latest title" }),
    turn("t1", "2026-11-28T01:00:00Z", { session: "b", title: "Older title" }),
    turn("t0", "2026-11-28T00:00:00Z", { host: null, session: null }),
  ];
  const live = [{ id: "a", host: "codex", name: "Renamed", state: "busy" }];
  assert.deepEqual(sessionList(turns, live, {}), [
    {
      key: "codex:b",
      host: "codex",
      id: "b",
      name: "Older title",
      running: false,
      latestTurn: { id: "t3", time: "2026-11-28T03:00:00Z" },
    },
    {
      key: "codex:a",
      host: "codex",
      id: "a",
      name: "Renamed",
      running: true,
      latestTurn: { id: "t2", time: "2026-11-28T02:00:00Z" },
    },
  ]);
});

test("a removed session stays away until it makes a newer turn", () => {
  const turns = [turn("t1", "2026-11-28T01:00:00Z")];
  assert.deepEqual(sessionList(turns, [], { "codex:a": "2026-11-28T01:30:00Z" }), []);
  const newer = [turn("t2", "2026-11-28T02:00:00Z"), ...turns];
  assert.equal(sessionList(newer, [], { "codex:a": "2026-11-28T01:30:00Z" }).length, 1);
});

test("running means in a turn, or a Claude Code session whose process runs", () => {
  assert.equal(isRunning({ id: "a", host: "codex", name: "", state: "busy" }), true);
  assert.equal(isRunning({ id: "a", host: "codex", name: "", state: "idle" }), false);
  assert.equal(isRunning({ id: "a", host: "claude-code", name: "", state: "idle" }), true);
  assert.equal(
    isRunning({
      id: "a",
      host: "claude-code",
      name: "",
      state: "idle",
      native: { transcript: "x" },
    }),
    false,
  );
});

test("a comment goes by default to the session that last changed its Node", () => {
  const turns = [
    turn("t2", "2026-11-28T02:00:00Z", { session: "late" }),
    turn("t1", "2026-11-28T01:00:00Z", {
      session: "changer",
      files: [{ path: "a.ts", nodes: ["node-aaaaaa"] }],
    }),
    turn("t0", "2026-11-28T00:00:00Z", { session: "creator", events: ["e1"] }),
  ];
  const events = (event: string) => (event === "e1" ? ["node-bbbbbb"] : []);
  assert.deepEqual(defaultRecipient(["node-aaaaaa"], turns, events), {
    host: "codex",
    id: "changer",
  });
  assert.deepEqual(defaultRecipient(["node-bbbbbb"], turns, events), {
    host: "codex",
    id: "creator",
  });
  assert.deepEqual(defaultRecipient(["node-cccccc"], turns, events), { host: "codex", id: "late" });
  assert.equal(defaultRecipient(["node-cccccc"], [], events), null);
});
