import assert from "node:assert/strict";
import test from "node:test";
import { byImportance, eventPoints, workStretches } from "../src/core/read/event-points.js";
import type { ViewEvent } from "../src/core/read/view-history.js";
import type { Turn } from "../src/core/return/turn-record.js";

type Meta = { name: string; type: "goal" | "prompt" | "output"; parent?: string | null };
const meta = (id: string, { name, type, parent = null }: Meta) => ({
  id,
  type,
  name,
  parent,
  opening: null,
  files: [],
});
const at = (minute: number) =>
  new Date(Date.UTC(2026, 10, 19, 5, 0) + minute * 60_000).toISOString();

let seq = 0;
function event(minute: number, ...changes: ViewEvent["changes"]): ViewEvent {
  return { id: "e" + ++seq, time: at(minute), changes };
}
const add = (id: string, m: Meta) => ({ id, before: null, after: meta(id, m) });
const drop = (id: string, m: Meta) => ({ id, before: meta(id, m), after: null });
const edit = (id: string, m: Meta, to: Meta = m) => ({
  id,
  before: meta(id, m),
  after: meta(id, to),
  edited: true as const,
});
const move = (id: string, m: Meta, to: Meta) => ({ id, before: meta(id, m), after: meta(id, to) });

function turn(id: string, minute: number, events: ViewEvent[], extra: Partial<Turn> = {}): Turn {
  return {
    id,
    time: at(minute),
    checkout: "/w",
    host: "codex",
    session: "s",
    title: "builder",
    files: [],
    events: events.map((e) => e.id),
    ...extra,
  };
}

const plan: Meta = { name: "Plan", type: "goal" };
const rule: Meta = { name: "Rule", type: "prompt" };
const part: Meta = { name: "Part", type: "output" };
const shape = (points: ReturnType<typeof eventPoints>["points"]) =>
  points.map(({ id, kind, name, edits, turn }) => ({ id, kind, name, edits, turn }));

test("a Node keeps one point per stretch with its net result", () => {
  const e1 = event(0, add("n-plan", plan), add("n-rule", rule));
  const e2 = event(5, edit("n-plan", plan), edit("n-rule", rule, { ...rule, name: "Rule two" }));
  const e3 = event(9, add("n-tmp", part));
  const e4 = event(12, drop("n-tmp", part), edit("n-rule", { ...rule, name: "Rule two" }));
  const turns = [
    turn("t1", 1, [e1]),
    turn("t2", 6, [e2]),
    turn("t3", 10, [e3]),
    turn("t4", 13, [e4]),
  ];
  assert.deepEqual(shape(eventPoints([e1, e2, e3, e4], turns).points), [
    { id: "n-plan", kind: "add", name: "Plan", edits: 0, turn: "t1" },
    { id: "n-rule", kind: "add", name: "Rule two", edits: 0, turn: "t1" },
  ]);
});

test("edits count once per turn and land on the last one", () => {
  const e0 = event(-120, add("n-part", part));
  const e1 = event(0, edit("n-part", part));
  const e2 = event(1, edit("n-part", part));
  const e3 = event(8, edit("n-part", part));
  const turns = [turn("t1", 2, [e1, e2]), turn("t2", 9, [e3])];
  const { points } = eventPoints([e0, e1, e2, e3], turns);
  assert.deepEqual(shape(points).at(-1), {
    id: "n-part",
    kind: "edit",
    name: "Part",
    edits: 2,
    turn: "t2",
  });
  assert.equal(points.at(-1)!.time, e3.time);
});

test("moves and renames make no point, files a Node covers make an edit", () => {
  const e0 = event(-120, add("n-part", part), add("n-plan", plan));
  const e1 = event(0, move("n-part", part, { ...part, name: "Piece", parent: "n-plan" }));
  const t1 = turn("t1", 1, [e1]);
  const t2 = turn("t2", 10, [], { files: [{ path: "src/a.ts", nodes: ["n-part", "n-gone"] }] });
  const { points } = eventPoints([e0, e1], [t1, t2]);
  assert.deepEqual(shape(points.filter((p) => p.time >= at(0))), [
    { id: "n-part", kind: "edit", name: "Piece", edits: 1, turn: "t2" },
  ]);
});

test("a point shows the name its Node has now", () => {
  const e1 = event(0, add("n-plan", plan));
  const e2 = event(90, move("n-plan", plan, { ...plan, name: "Vision" }));
  const e3 = event(95, add("n-gone", part));
  const e4 = event(180, drop("n-gone", { ...part, name: "Last part" }));
  const { points } = eventPoints([e1, e2, e3, e4], []);
  assert.deepEqual(
    points.map((p) => [p.id, p.kind, p.name]),
    [
      ["n-plan", "add", "Vision"],
      ["n-gone", "add", "Last part"],
      ["n-gone", "delete", "Last part"],
    ],
  );
});

test("a pause of more than thirty minutes starts a new stretch", () => {
  const e0 = event(-120, add("n-rule", rule));
  const e1 = event(0, edit("n-rule", rule));
  const e2 = event(31, edit("n-rule", rule));
  const e3 = event(62, drop("n-rule", rule));
  const { points, stretches } = eventPoints([e0, e1, e2, e3], []);
  assert.deepEqual(
    points.map((p) => p.kind),
    ["add", "edit", "edit", "delete"],
  );
  assert.equal(stretches.length, 4);
  assert.deepEqual(workStretches([at(0), at(30), at(61)]), [
    { start: at(0), end: at(30) },
    { start: at(61), end: at(61) },
  ]);
});

test("a turn that touches ten Nodes is one point named after its most important Node", () => {
  const goal: Meta = { name: "Vision", type: "goal" };
  const e0 = event(-120, add("n-goal", goal));
  const adds = Array.from({ length: 9 }, (_, i) =>
    add("n-o" + i, { name: "Out " + i, type: "output" }),
  );
  const e1 = event(0, ...adds, edit("n-goal", goal));
  const e2 = event(5, edit("n-o1", { name: "Out 1", type: "output" }));
  const turns = [turn("t1", 1, [e1]), turn("t2", 6, [e2])];
  const { points } = eventPoints([e0, e1, e2], turns);
  const bulk = points.find((p) => p.key === "t1")!;
  assert.equal(bulk.id, "n-o0");
  assert.equal(bulk.kind, "add");
  assert.equal(bulk.nodes.length, 10);
  assert.equal(bulk.nodes.at(-1)!.id, "n-goal");
  assert.deepEqual(
    points.filter((p) => p.time >= at(0) && p.key !== "t1").map((p) => [p.id, p.kind]),
    [["n-o1", "edit"]],
  );
});

test("a change outside any turn groups by its own event", () => {
  const adds = Array.from({ length: 12 }, (_, i) =>
    add("n-" + i, { name: "N" + i, type: "prompt" }),
  );
  const { points } = eventPoints([event(0, ...adds)], []);
  assert.equal(points.length, 1);
  assert.equal(points[0]!.nodes.length, 12);
  assert.equal(points[0]!.turn, null);
});

test("added comes before removed, then changes by how often, then Goal > Prompt > Output", () => {
  const w = (type: "goal" | "prompt" | "output", kind: "add" | "edit" | "delete", edits = 0) => ({
    type,
    kind,
    edits,
    name: type + " " + kind + " " + edits,
  });
  const list = [
    w("goal", "edit", 1),
    w("output", "edit", 5),
    w("output", "add"),
    w("goal", "delete"),
    w("prompt", "edit", 1),
    w("goal", "add"),
    w("prompt", "add"),
  ];
  assert.deepEqual(
    list.sort(byImportance).map((one) => one.name),
    [
      "goal add 0",
      "prompt add 0",
      "output add 0",
      "goal delete 0",
      "output edit 5",
      "goal edit 1",
      "prompt edit 1",
    ],
  );
});

test("rank orders every point by importance, newest first on a tie", () => {
  const e1 = event(0, add("n-part", part));
  const e2 = event(120, add("n-plan", plan));
  const e3 = event(240, add("n-other", { name: "Other", type: "output" }));
  const { points } = eventPoints([e1, e2, e3], []);
  assert.deepEqual(
    points.map((p) => [p.id, p.rank]),
    [
      ["n-part", 2],
      ["n-plan", 0],
      ["n-other", 1],
    ],
  );
});
