import type { RemovedSessions } from "../sessions/sessions.js";

/** The Nodes one session last asked the user to look at. */
export type Shown = { host: string; session: string; time: string; nodes: string[] };

/** Each id once, in the order given; the first id that names no Node stops the request. */
export function showRequest(
  ids: readonly string[],
  isNode: (id: string) => boolean,
): { nodes: string[] } | { unknown: string } {
  const nodes: string[] = [];
  for (const id of ids) {
    if (!isNode(id)) return { unknown: id };
    if (!nodes.includes(id)) nodes.push(id);
  }
  return { nodes };
}

/** By session key; a session the user removed after it showed them shows nothing. */
export function shownBySession(rows: readonly Shown[], removed: RemovedSessions) {
  const out: Record<string, { time: string; nodes: string[] }> = {};
  for (const { host, session, time, nodes } of rows) {
    const key = host + ":" + session;
    const removedAt = removed[key];
    if (removedAt && removedAt >= time) continue;
    out[key] = { time, nodes };
  }
  return out;
}
