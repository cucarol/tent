import type { NodeType } from "../base/node-type.js";
import { turnSessionKey, type Turn } from "../return/turn-record.js";
import type { ViewEvent } from "./view-history.js";

export const WORK_GAP_MS = 30 * 60 * 1000;
export const BULK_NODES = 10;

export type PointKind = "add" | "edit" | "delete";
export type PointNode = { id: string; name: string; type: NodeType; kind: PointKind };
export type EventPoint = PointNode & {
  key: string;
  time: string;
  edits: number;
  rank: number;
  turn: string | null;
  session: string | null;
  nodes: PointNode[];
};
export type WorkStretch = { start: string; end: string };

type Act = {
  node: string;
  kind: PointKind;
  time: string;
  unit: string;
  turn: Turn | null;
  name: string;
  type: NodeType;
};

type Weighed = { type: NodeType; kind: PointKind; edits: number };
const KINDS: PointKind[] = ["add", "delete", "edit"];
const TYPES: NodeType[] = ["goal", "prompt", "output"];

/** Added before removed before changed; among changes the most edited first; then Goal > Prompt > Output. */
export function byImportance(a: Weighed, b: Weighed): number {
  return (
    KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
    (a.kind === "edit" ? b.edits - a.edits : 0) ||
    TYPES.indexOf(a.type) - TYPES.indexOf(b.type)
  );
}

export function workStretches(times: readonly string[]): WorkStretch[] {
  const sorted = [...times].sort();
  const result: WorkStretch[] = [];
  for (const time of sorted) {
    const last = result.at(-1);
    if (last && Date.parse(time) - Date.parse(last.end) <= WORK_GAP_MS) last.end = time;
    else result.push({ start: time, end: time });
  }
  return result;
}

function acts(events: readonly ViewEvent[], turns: readonly Turn[]) {
  const turnOf = new Map<string, Turn>();
  for (const turn of turns) for (const event of turn.events) turnOf.set(event, turn);
  const steps: ({ at: string; event: ViewEvent } | { at: string; turn: Turn })[] = [
    ...events.map((event) => ({ at: event.time, event })),
    ...turns.map((turn) => ({ at: turn.time, turn })),
  ].sort((a, b) => a.at.localeCompare(b.at) || ("turn" in a ? 1 : 0) - ("turn" in b ? 1 : 0));
  const known = new Map<string, { name: string; type: NodeType }>();
  const result: Act[] = [];
  for (const step of steps) {
    if ("event" in step) {
      const turn = turnOf.get(step.event.id) ?? null;
      const unit = turn ? turn.id : "event:" + step.event.id;
      for (const change of step.event.changes) {
        if (!("id" in change)) continue;
        const meta = change.after ?? change.before!;
        const kind: PointKind | null = !change.before
          ? "add"
          : !change.after
            ? "delete"
            : change.edited
              ? "edit"
              : null;
        known.set(change.id, { name: meta.name, type: meta.type });
        if (kind)
          result.push({
            node: change.id,
            kind,
            time: step.at,
            unit,
            turn,
            name: meta.name,
            type: meta.type,
          });
      }
      continue;
    }
    const nodes = new Set(step.turn.files.flatMap((file) => file.nodes));
    for (const node of nodes) {
      const meta = known.get(node);
      if (meta)
        result.push({
          node,
          kind: "edit",
          time: step.at,
          unit: step.turn.id,
          turn: step.turn,
          ...meta,
        });
    }
  }
  return { acts: result, latest: known };
}

/** One Node's acts within a stretch, reduced to what is left at its end. */
function net(list: readonly Act[]): { kind: PointKind; at: Act; edits: number } | null {
  const first = list[0]!;
  const last = list.at(-1)!;
  if (first.kind === "add")
    return last.kind === "delete" ? null : { kind: "add", at: first, edits: 0 };
  if (last.kind === "delete") return { kind: "delete", at: last, edits: 0 };
  const edits = list.filter((act) => act.kind === "edit");
  return { kind: "edit", at: edits.at(-1)!, edits: new Set(edits.map((act) => act.unit)).size };
}

function byNode(list: readonly Act[]) {
  const result = new Map<string, Act[]>();
  for (const act of list) {
    const own = result.get(act.node);
    if (own) own.push(act);
    else result.set(act.node, [act]);
  }
  return result;
}

export function eventPoints(
  events: readonly ViewEvent[],
  turns: readonly Turn[],
): { points: EventPoint[]; stretches: WorkStretch[] } {
  const stretches = workStretches([...events.map((e) => e.time), ...turns.map((t) => t.time)]);
  const { acts: all, latest } = acts(events, turns);
  const now = (act: Act) => latest.get(act.node) ?? act;
  const units = new Map<string, Act[]>();
  for (const act of all) {
    const own = units.get(act.unit);
    if (own) own.push(act);
    else units.set(act.unit, [act]);
  }
  const bulk = new Set(
    [...units]
      .filter(([, list]) => new Set(list.map((a) => a.node)).size >= BULK_NODES)
      .map(([unit]) => unit),
  );
  const points: EventPoint[] = [];
  let s = 0;
  const inStretch = new Map<number, Act[]>();
  for (const act of all) {
    while (s < stretches.length - 1 && act.time > stretches[s]!.end) s++;
    const own = inStretch.get(s);
    if (own) own.push(act);
    else inStretch.set(s, [act]);
  }
  for (const [index, list] of inStretch) {
    const start = stretches[index]!.start;
    for (const [node, own] of byNode(list.filter((act) => !bulk.has(act.unit)))) {
      const result = net(own);
      if (!result) continue;
      const shown = now(result.at);
      points.push({
        key: node + "@" + start,
        id: node,
        name: shown.name,
        type: shown.type,
        kind: result.kind,
        time: result.at.time,
        edits: result.edits,
        rank: 0,
        turn: result.at.turn?.id ?? null,
        session: result.at.turn ? turnSessionKey(result.at.turn) : null,
        nodes: [],
      });
    }
  }
  for (const unit of bulk) {
    const list = units.get(unit)!;
    const nodes: (PointNode & { edits: number })[] = [];
    for (const [node, own] of byNode(list)) {
      const result = net(own);
      if (!result) continue;
      const shown = now(result.at);
      nodes.push({
        id: node,
        name: shown.name,
        type: shown.type,
        kind: result.kind,
        edits: result.edits,
      });
    }
    if (!nodes.length) continue;
    nodes.sort(byImportance);
    const top = nodes[0]!;
    const turn = list[0]!.turn;
    points.push({
      key: unit,
      id: top.id,
      name: top.name,
      type: top.type,
      kind: top.kind,
      time: list.at(-1)!.time,
      edits: top.edits,
      rank: 0,
      turn: turn?.id ?? null,
      session: turn ? turnSessionKey(turn) : null,
      nodes: nodes.map(({ id, name, type, kind }) => ({ id, name, type, kind })),
    });
  }
  [...points]
    .sort((a, b) => byImportance(a, b) || b.time.localeCompare(a.time))
    .forEach((point, i) => (point.rank = i));
  points.sort((a, b) => a.time.localeCompare(b.time) || a.rank - b.rank);
  return { points, stretches };
}
