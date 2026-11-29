import { turnSessionKey, type Turn, type TurnSummary } from "../return/turn-record.js";

export type SessionRef = { host: string; id: string };

export type LiveSession = {
  id: string;
  host: string;
  name: string | null;
  state: string;
  native?: Record<string, unknown>;
};

export type SessionEntry = {
  key: string;
  host: string;
  id: string;
  name: string | null;
  running: boolean;
  latestTurn: { id: string; time: string };
};

export type RemovedSessions = Record<string, string>;

export function sessionKey({ host, id }: SessionRef): string {
  return host + ":" + id;
}

export function parseSessionKey(key: unknown): SessionRef | undefined {
  if (typeof key !== "string") return;
  const at = key.indexOf(":");
  if (at > 0 && at < key.length - 1) return { host: key.slice(0, at), id: key.slice(at + 1) };
}

/** A stopped Claude Code session is listed from its transcript; one whose process runs is not. */
export function isRunning(session: LiveSession): boolean {
  if (session.state === "busy" || session.state === "alive") return true;
  return session.host === "claude-code" && session.state === "idle" && !session.native?.transcript;
}

/** Turns come newest first, as the history lists them. */
export function sessionList(
  turns: readonly TurnSummary[],
  live: readonly LiveSession[],
  removed: RemovedSessions,
): SessionEntry[] {
  const listed = new Map(live.map((session) => [sessionKey(session), session]));
  const entries = new Map<string, SessionEntry>();
  const hidden = new Set<string>();
  for (const turn of turns) {
    const key = turnSessionKey(turn);
    if (!key || hidden.has(key)) continue;
    const entry = entries.get(key);
    if (entry) {
      entry.name ??= turn.title;
      continue;
    }
    const removedAt = removed[key];
    if (removedAt && removedAt >= turn.time) {
      hidden.add(key);
      continue;
    }
    const now = listed.get(key);
    entries.set(key, {
      key,
      host: turn.host!,
      id: turn.session!,
      name: now?.name ?? turn.title,
      running: now ? isRunning(now) : false,
      latestTurn: { id: turn.id, time: turn.time },
    });
  }
  return [...entries.values()];
}

export function turnNodes(turn: Turn, eventNodes: (event: string) => readonly string[]) {
  const nodes = new Set(turn.files.flatMap((file) => file.nodes));
  for (const event of turn.events) for (const id of eventNodes(event)) nodes.add(id);
  return nodes;
}

/** The session that last changed one of these Nodes, else the one that made the latest turn. */
export function defaultRecipient(
  nodes: readonly string[],
  turns: readonly Turn[],
  eventNodes: (event: string) => readonly string[],
): SessionRef | null {
  let latest: SessionRef | null = null;
  for (const turn of turns) {
    if (!turn.host || !turn.session) continue;
    const ref = { host: turn.host, id: turn.session };
    latest ??= ref;
    const touched = turnNodes(turn, eventNodes);
    if (nodes.some((id) => touched.has(id))) return ref;
  }
  return latest;
}
