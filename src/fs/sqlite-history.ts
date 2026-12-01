import { DatabaseSync, type SQLInputValue } from "./sqlite-runtime.js";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import * as fs from "node:fs/promises";
import { durableMkdir } from "./durable-file.js";
import { parseFrontmatter } from "../core/base/frontmatter.js";
import { isNodeId } from "../core/base/id.js";
import { HISTORY_PATH, isNodeDocumentPath } from "../core/base/paths.js";
import type { DocumentHistory } from "../core/store/history-port.js";
import type { TurnObservation } from "../core/return/turn-record.js";
import { recordStop, sqliteTurns, TURN_SCHEMA } from "./sqlite-turns.js";
import type {
  CaptureMetadata,
  CaptureResult,
  DocumentChange,
  DocumentVersion,
  HistoryCommit,
  HistoryChange,
} from "../core/store/history-port.js";
type Row = Record<string, string | number | null>;
type Event = { seq: number; id: string; parent: string | null; time: string; metadata: string };
export const HISTORY_SCHEMA = `PRAGMA journal_mode=DELETE;
  CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, parent TEXT, time TEXT NOT NULL, metadata TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS blobs(digest TEXT PRIMARY KEY, raw TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS changes(event INTEGER NOT NULL REFERENCES events(seq), path TEXT NOT NULL, before_digest TEXT REFERENCES blobs(digest), after_digest TEXT REFERENCES blobs(digest), PRIMARY KEY(event,path)) STRICT;
  CREATE INDEX IF NOT EXISTS changes_path ON changes(path,event);
  CREATE TABLE IF NOT EXISTS current(path TEXT PRIMARY KEY, digest TEXT NOT NULL REFERENCES blobs(digest), event INTEGER NOT NULL REFERENCES events(seq)) STRICT;
  CREATE TABLE IF NOT EXISTS objects(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE) STRICT;
  ${TURN_SCHEMA}
  PRAGMA user_version=4;`;

export function sqliteContentFingerprint(raw: string | Uint8Array): string {
  const bytes = Buffer.from(raw);
  return createHash("sha256").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}
function nodeObjectId(raw: string): string | undefined {
  try {
    const id = parseFrontmatter(raw).data.id;
    return typeof id === "string" && isNodeId(id) ? id : undefined;
  } catch {
    return undefined;
  }
}
function commitOf(
  event: Event,
  rows: readonly Row[],
  raws: ReadonlyMap<string, string>,
): HistoryCommit {
  const identity = (digest: Row[string]) =>
      digest === null ? undefined : nodeObjectId(raws.get(String(digest))!),
    changes: HistoryChange[] = [],
    byId = new Map<string, HistoryChange[]>(),
    objectIds = new Set<string>();
  for (const c of rows) {
    const file = String(c.path),
      before = c.before_digest === null ? undefined : { commit: event.parent!, path: file },
      after = c.after_digest === null ? undefined : { commit: event.id, path: file };
    const a = identity(c.before_digest),
      b = identity(c.after_digest);
    const add = (
      id: string | undefined,
      before: DocumentVersion | undefined,
      after: DocumentVersion | undefined,
    ) => {
      if (id) objectIds.add(id);
      const change = {
        ...(id ? { objectId: id } : {}),
        ...(before ? { before } : {}),
        ...(after ? { after } : {}),
      };
      if (!id) changes.push(change);
      else byId.set(id, [...(byId.get(id) ?? []), change]);
    };
    if (a && b && a !== b) {
      add(a, before, undefined);
      add(b, undefined, after);
    } else add(b ?? a, before, after);
  }
  for (const [objectId, entries] of byId) {
    const before = entries.flatMap((change) => (change.before ? [change.before] : []));
    const after = entries.flatMap((change) => (change.after ? [change.after] : []));
    // Coalesce a unique identity's move, never competing documents on either side.
    if (before.length <= 1 && after.length <= 1)
      changes.push({
        objectId,
        ...(before[0] ? { before: before[0] } : {}),
        ...(after[0] ? { after: after[0] } : {}),
      });
    else changes.push(...entries);
  }
  return {
    commit: event.id,
    time: event.time,
    ...(event.parent ? { parent: event.parent } : {}),
    operation: (JSON.parse(event.metadata) as CaptureMetadata).operation,
    objectIds: [...objectIds].sort(),
    changes,
  };
}
export class SqliteDocumentHistory implements DocumentHistory {
  private closed = false;
  private database?: DatabaseSync;
  private opening?: Promise<DatabaseSync>;
  readonly turns = sqliteTurns(() => this.db());
  constructor(readonly systemRoot: string) {}

  private async db(create = false): Promise<DatabaseSync> {
    if (this.closed) throw new Error("Tent history connection is closed");
    if (this.database) return this.database;
    if (this.opening) return this.opening;
    this.opening = (async () => {
      const file = path.join(this.systemRoot, HISTORY_PATH);
      if (!create)
        await fs.access(file).catch(() => {
          throw new Error(
            "This Tent has no history: .tent/history.sqlite is missing. Restore that file, or move .tent aside and run tent init.",
          );
        });
      await durableMkdir(path.dirname(file));
      const db = new DatabaseSync(file);
      try {
        // Even the first format read can race another connection's exclusive commit.
        db.exec("PRAGMA busy_timeout=8000");
        const version = db.prepare("PRAGMA user_version").get()?.user_version;
        if (version !== 4 && !(create && version === 0))
          throw new Error(
            `Unsupported Tent SQLite history format: ${version}. This .tent was made by another Tent version; move it aside and run tent init.`,
          );
        db.exec("PRAGMA synchronous=EXTRA; PRAGMA foreign_keys=ON");
        if (create) db.exec(HISTORY_SCHEMA);
        else if (
          db
            .prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('stop_turns','shown')")
            .get()?.n !== 2
        )
          db.exec(TURN_SCHEMA);
        this.database = db;
        return db;
      } catch (error) {
        db.close();
        throw error;
      }
    })();
    try {
      return await this.opening;
    } finally {
      this.opening = undefined;
    }
  }
  async initialize() {
    await this.db(true);
  }
  async close() {
    if (this.opening) await this.opening.catch(() => undefined);
    this.database?.close();
    this.database = undefined;
    this.closed = true;
  }
  private async all(sql: string, ...args: SQLInputValue[]): Promise<Row[]> {
    return (await this.db()).prepare(sql).all(...args) as Row[];
  }
  private async event(id: string): Promise<Event> {
    const row = (await this.all("SELECT * FROM events WHERE id=?", id))[0];
    if (!row) throw new Error(`Unknown SQLite event: ${id}`);
    return row as unknown as Event;
  }
  private async raws(digests: readonly string[]) {
    const read = (await this.db()).prepare("SELECT raw FROM blobs WHERE digest=?");
    const result = new Map<string, string>();
    for (const digest of digests) {
      if (result.has(digest)) continue;
      const raw = read.get(digest)?.raw;
      if (typeof raw !== "string" || sqliteContentFingerprint(raw) !== digest)
        throw new Error(`Damaged SQLite content: ${digest}`);
      result.set(digest, raw);
    }
    return result;
  }

  /** Whether some graph event, such as one the page captured, belongs to no turn yet. */
  async hasUnclaimedEvents(): Promise<boolean> {
    return (
      (
        await this.all(
          "SELECT 1 FROM events WHERE id NOT IN (SELECT value FROM turns, json_each(turns.events)) LIMIT 1",
        )
      ).length > 0
    );
  }

  async currentCommit(): Promise<string | null> {
    return (
      ((await this.all("SELECT id FROM events ORDER BY seq DESC LIMIT 1"))[0]?.id as string) ?? null
    );
  }
  async capture(
    changes: readonly DocumentChange[],
    metadata: CaptureMetadata = { operation: "document.capture" },
    stop?: TurnObservation,
  ): Promise<CaptureResult & ReturnType<typeof recordStop>> {
    const db = await this.db();
    // Keep the parent and preimages in the same transaction as the append.
    db.exec("BEGIN IMMEDIATE");
    try {
      const before =
        (db.prepare("SELECT id FROM events ORDER BY seq DESC LIMIT 1").get()?.id as
          string | undefined) ?? null;
      const current = new Map(
        db
          .prepare("SELECT path,digest FROM current")
          .all()
          .map((r) => [String(r.path), String(r.digest)]),
      );
      const selected = changes.map((c) => ({
        ...c,
        before: current.get(c.path) ?? null,
        digest: c.raw === null ? null : sqliteContentFingerprint(c.raw),
      }));
      const changed = selected.filter((c) => c.before !== c.digest);
      const time = new Date().toISOString();
      if (!changed.length) {
        const recording = recordStop(db, stop, time);
        db.exec("COMMIT");
        return {
          commit: before,
          created: false,
          ...recording,
          versions: selected
            .filter((c) => c.raw !== null)
            .map((c) => ({ commit: before!, path: c.path })),
        };
      }
      // Event occurrence, not just content, preserves A -> B -> A without reusing an old event id.
      const id = createHash("sha256")
        .update(randomUUID())
        .update(before ?? "")
        .digest("hex");
      const seq = Number(
        db
          .prepare("INSERT INTO events(id,parent,time,metadata) VALUES(?,?,?,?)")
          .run(id, before, time, JSON.stringify(metadata)).lastInsertRowid,
      );
      const insertObject = db.prepare("INSERT OR IGNORE INTO objects(id) VALUES(?)");
      for (const c of changed) {
        if (c.raw !== null) {
          db.prepare("INSERT OR IGNORE INTO blobs(digest,raw) VALUES(?,?)").run(c.digest!, c.raw);
          const object = nodeObjectId(c.raw);
          if (object) insertObject.run(object);
        }
        db.prepare(
          "INSERT INTO changes(event,path,before_digest,after_digest) VALUES(?,?,?,?)",
        ).run(seq, c.path, c.before, c.digest);
        if (c.digest === null) db.prepare("DELETE FROM current WHERE path=?").run(c.path);
        else
          db.prepare(
            "INSERT INTO current(path,digest,event) VALUES(?,?,?) ON CONFLICT(path) DO UPDATE SET digest=excluded.digest,event=excluded.event",
          ).run(c.path, c.digest, seq);
      }
      const recording = recordStop(db, stop, time);
      db.exec("COMMIT");
      return {
        commit: id,
        created: true,
        ...recording,
        versions: selected.filter((c) => c.raw !== null).map((c) => ({ commit: id, path: c.path })),
      };
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  async read(version: DocumentVersion) {
    return (await this.readVersions([version]))[0]!;
  }
  async readVersions(versions: readonly DocumentVersion[]) {
    const digestAt = (await this.db()).prepare(
      "SELECT after_digest AS digest FROM changes WHERE path=? AND event<=(SELECT seq FROM events WHERE id=?) ORDER BY event DESC LIMIT 1",
    );
    const digests = versions.map((version) => {
      const digest = digestAt.get(version.path, version.commit)?.digest;
      if (!digest) throw new Error(`Document absent at SQLite event: ${version.path}`);
      return String(digest);
    });
    const raws = await this.raws(digests);
    return digests.map((digest) => raws.get(digest)!);
  }
  async creationOrder() {
    return new Map(
      (await this.all("SELECT id,seq FROM objects")).map((row) => [
        String(row.id),
        Number(row.seq),
      ]),
    );
  }

  async currentDocuments() {
    const rows = await this.all(
      "SELECT c.path,c.digest,e.id FROM current c JOIN events e ON e.seq=c.event",
    );
    return new Map(
      rows.map((row) => {
        const path = String(row.path);
        return [
          path,
          { fingerprint: String(row.digest), version: { path, commit: String(row.id) } },
        ];
      }),
    );
  }

  async retainedPaths() {
    return (await this.all("SELECT path FROM current ORDER BY path")).map((r) => String(r.path));
  }

  async pathVersions(file: string) {
    const rows = await this.all(
      "SELECT e.id FROM changes c JOIN events e ON e.seq=c.event WHERE c.path=? ORDER BY c.event",
      file,
    );
    return rows.length
      ? {
          first: { commit: String(rows[0]!.id), path: file },
          latest: { commit: String(rows.at(-1)!.id), path: file },
        }
      : {};
  }

  private async commits(events: readonly Event[]) {
    const read = (await this.db()).prepare("SELECT * FROM changes WHERE event=? ORDER BY path");
    const rows = events.map((event) => read.all(event.seq) as Row[]);
    const raws = await this.raws(
      rows
        .flat()
        .flatMap((row) => [row.before_digest, row.after_digest])
        .filter((digest) => digest !== null)
        .map(String),
    );
    return events.map((event, index) => commitOf(event, rows[index]!, raws));
  }
  async changesForEvents(ids: readonly string[]): Promise<HistoryCommit[]> {
    if (!ids.length) return [];
    return this.commits(
      (await this.all(
        "SELECT * FROM events WHERE id IN (SELECT value FROM json_each(?)) ORDER BY seq",
        JSON.stringify(ids),
      )) as unknown as Event[],
    );
  }
  async changesInRange(range: { from?: string; to?: string } = {}): Promise<HistoryCommit[]> {
    const from = range.from ? (await this.event(range.from)).seq : 0,
      to = range.to ? (await this.event(range.to)).seq : Number.MAX_SAFE_INTEGER;
    return this.commits(
      (await this.all(
        "SELECT * FROM events WHERE seq>? AND seq<=? ORDER BY seq",
        from,
        to,
      )) as unknown as Event[],
    );
  }
  async nodeVersionPage(nodeId: string, start: number, limit: number) {
    // SQLite narrows by text and the frontmatter decides: other documents can mention the id.
    const digests = JSON.stringify(
      (await this.all("SELECT digest,raw FROM blobs WHERE instr(raw,?)", nodeId))
        .filter((row) => nodeObjectId(String(row.raw)) === nodeId)
        .map((row) => String(row.digest)),
    );
    const events = (await this.all(
      `SELECT * FROM events WHERE seq IN (SELECT event FROM changes
        WHERE (before_digest IN (SELECT value FROM json_each(?)) OR after_digest IN (SELECT value FROM json_each(?))))
      ORDER BY seq`,
      digests,
      digests,
    )) as unknown as Event[];
    return {
      total: events.length,
      items: (await this.commits(events.slice(start, start + limit))).map((commit) => ({
        ...commit,
        changes: commit.changes.filter(
          ({ objectId, before, after }) =>
            objectId === nodeId && isNodeDocumentPath((after ?? before)!.path),
        ),
      })),
    };
  }
}
