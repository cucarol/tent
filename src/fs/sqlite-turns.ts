import { randomUUID } from "node:crypto";
import { type DatabaseSync } from "./sqlite-runtime.js";
import {
  mergeTurnFiles,
  type Turn,
  type TurnDetail,
  type TurnFile,
  type TurnObservation,
} from "../core/return/turn-record.js";

export const TURN_SCHEMA = `
  CREATE TABLE IF NOT EXISTS turns(
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, time TEXT NOT NULL,
    checkout TEXT NOT NULL, host TEXT, session TEXT, title TEXT, files TEXT NOT NULL,
    events TEXT NOT NULL, last_message TEXT, explanation TEXT, revision INTEGER NOT NULL DEFAULT 1
  ) STRICT;
  CREATE TABLE IF NOT EXISTS stop_turns(
    checkout TEXT NOT NULL, host TEXT NOT NULL, session TEXT NOT NULL,
    turn TEXT NOT NULL REFERENCES turns(id), PRIMARY KEY(checkout,host,session)
  ) STRICT;`;

type TurnRow = Omit<Turn, "files" | "events"> & {
  files: string;
  events: string;
};

function turnOf({ id, time, checkout, host, session, title, files, events }: TurnRow): Turn {
  return {
    id,
    time,
    checkout,
    host,
    session,
    title,
    files: JSON.parse(files) as TurnFile[],
    events: JSON.parse(events) as string[],
  };
}

/** Claim graph events before recording this Stop in the same transaction. */
export function recordStop(db: DatabaseSync, stop: TurnObservation | undefined, time: string) {
  if (!stop) return { assignedEvents: [] };
  const events = db
    .prepare(
      `SELECT id FROM events
       WHERE id NOT IN (SELECT value FROM turns, json_each(turns.events))
       ORDER BY seq`,
    )
    .all()
    .map((row) => String(row.id));
  const { checkout, host, session, title, followsStop, files, lastMessage } = stop;
  const recording = { assignedEvents: events };
  const key = [checkout, host, session];
  const previous =
    followsStop && session
      ? (db
          .prepare(
            `SELECT t.* FROM stop_turns s JOIN turns t ON s.turn=t.id
         WHERE s.checkout=? AND s.host=? AND s.session=?`,
          )
          .get(...key) as (TurnRow & { last_message: string | null }) | undefined)
      : undefined;
  if (!files.length && !events.length) {
    if (!followsStop && session)
      db.prepare("DELETE FROM stop_turns WHERE checkout=? AND host=? AND session=?").run(...key);
    return recording;
  }
  if (previous) {
    const original = turnOf(previous);
    db.prepare(
      `UPDATE turns SET time=?,title=?,files=?,events=?,last_message=?,revision=revision+1
       WHERE id=?`,
    ).run(
      time,
      title ?? original.title,
      JSON.stringify(mergeTurnFiles(original.files, files)),
      JSON.stringify([...original.events, ...events]),
      previous.last_message ?? lastMessage ?? null,
      original.id,
    );
    return recording;
  }
  const id = "turn-" + randomUUID();
  db.prepare(
    `INSERT INTO turns(id,time,checkout,host,session,title,files,events,last_message)
     VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    time,
    checkout,
    session ? host : null,
    session,
    title,
    JSON.stringify(files),
    JSON.stringify(events),
    lastMessage ?? null,
  );
  if (session)
    db.prepare(
      `INSERT INTO stop_turns(checkout,host,session,turn) VALUES(?,?,?,?)
       ON CONFLICT(checkout,host,session) DO UPDATE SET turn=excluded.turn`,
    ).run(...key, id);
  return recording;
}

export function sqliteTurns(open: () => Promise<DatabaseSync>) {
  return {
    async list() {
      const rows = (await open())
        .prepare(
          `SELECT id,time,checkout,host,session,title,files,events,revision,
                explanation IS NOT NULL AS explained
         FROM turns ORDER BY time DESC,seq DESC`,
        )
        .all() as (TurnRow & { revision: number; explained: number })[];
      return rows.map((row) => ({
        turn: { ...turnOf(row), hasExplanation: !!row.explained },
        revision: row.revision,
      }));
    },
    async detail(id: string): Promise<TurnDetail | undefined> {
      const row = (await open()).prepare("SELECT * FROM turns WHERE id=?").get(id) as
        (TurnRow & { last_message: string | null; explanation: string | null }) | undefined;
      if (row)
        return { ...turnOf(row), lastMessage: row.last_message, explanation: row.explanation };
    },
    async explain(id: string, markdown: string) {
      return !!(await open())
        .prepare("UPDATE turns SET explanation=?,revision=revision+1 WHERE id=?")
        .run(markdown, id).changes;
    },
  };
}
