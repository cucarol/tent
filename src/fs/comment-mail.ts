import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { TEMP_DIR } from "../core/base/paths.js";
import {
  pendingComment,
  type CommentInput,
  type TurnRequest,
  type TurnRequestInput,
  type UserComment,
} from "../core/comments/user-comments.js";
import { sessionKey, type SessionRef } from "../core/sessions/sessions.js";
import { durableReplace } from "./durable-file.js";
import { readDirectoryNames } from "./read-directory.js";
import {
  commentPictures,
  discardCommentPicture,
  markCommentPictureDelivered,
  pruneDeliveredCommentPictures,
  readCommentAttachment,
  saveCommentPicture,
} from "./comment-pictures.js";
import type { CrossAgent, NotSent } from "./cross-agent.js";

export type CommentOptions = {
  filePath?: string;
  picture?: Uint8Array;
  placePicture?: Uint8Array;
  canvasPictures?: NonNullable<ReturnType<typeof readCommentAttachment>>[];
  attachments?: NonNullable<ReturnType<typeof readCommentAttachment>>[];
};

export type Delivery =
  | { state: "sending" }
  | { state: "delivered"; at: string; seen?: true }
  | { state: "failed"; at: string; reason: NotSent; detail: string };
type Addressed = { to: SessionRef | null; delivery: Delivery };
export type StoredComment = UserComment & Addressed;
export type StoredRequest = TurnRequest & Addressed;
type Stored = StoredComment | StoredRequest;

const NO_RECIPIENT = { reason: "no-recipient", detail: "No session to send it to." } as const;
const STOPPED = { reason: "stopped", detail: "Tent stopped before cross-agent answered." } as const;
const oneDay = 24 * 60 * 60 * 1000;

const isRequest = (record: Stored): record is StoredRequest => "turn" in record;
const shown = ({ to, delivery, ...comment }: StoredComment) => ({
  ...pendingComment(comment),
  to: to && sessionKey(to),
  delivery,
});
/** Ids sort in the order the records were made. */
const recordId = (now: number, index = 0) =>
  now.toString().padStart(15, "0") + "-" + index.toString().padStart(4, "0") + "-" + randomUUID();

export function commentMail(
  systemRoot: string,
  deps: {
    send: CrossAgent["send"];
    format: (comments: UserComment[]) => Promise<string>;
    /** Whether a page is open, so a delivery shows there now. */
    watched?: () => boolean;
  },
) {
  const directory = path.join(systemRoot, TEMP_DIR, "comments");
  const file = (id: string) => path.join(directory, id + ".json");
  const lines = new Map<string, Promise<void>>();
  const inFlight = new Set<Promise<void>>();

  async function write(record: Stored) {
    await fs.mkdir(directory, { recursive: true });
    await durableReplace(file(record.id), JSON.stringify(record), "utf8");
  }

  async function all(): Promise<Stored[]> {
    const records: Stored[] = [];
    for (const name of await readDirectoryNames(directory)) {
      if (!name.endsWith(".json")) continue;
      const raw = await fs.readFile(path.join(directory, name), "utf8").catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (raw) records.push(JSON.parse(raw) as Stored);
    }
    return records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async function settle(records: Stored[], result: Awaited<ReturnType<CrossAgent["send"]>>) {
    const at = new Date().toISOString();
    for (const record of records) {
      record.delivery = !result.delivered
        ? { state: "failed", at, reason: result.reason, detail: result.detail }
        : deps.watched?.()
          ? { state: "delivered", at, seen: true }
          : { state: "delivered", at };
      await write(record);
      if (result.delivered && !isRequest(record))
        await Promise.all(commentPictures(record).map(markCommentPictureDelivered));
    }
  }

  async function deliverPackage(to: SessionRef, records: Stored[]) {
    const comments = records.filter((record): record is StoredComment => !isRequest(record));
    const requests = records.filter(isRequest);
    const text = [
      comments.length ? await deps.format(comments) : "",
      ...requests.map((r) => r.text),
    ]
      .filter(Boolean)
      .join("\n\n");
    const files = comments.flatMap(commentPictures);
    await settle(records, await deps.send(to, text, files));
  }

  /** One package per recipient; packages to one session go out in order. */
  function deliver(records: Stored[]) {
    const groups = new Map<string, { to: SessionRef; records: Stored[] }>();
    const orphans: Stored[] = [];
    for (const record of records) {
      if (!record.to) {
        orphans.push(record);
        continue;
      }
      const key = sessionKey(record.to);
      const group = groups.get(key) ?? { to: record.to, records: [] };
      group.records.push(record);
      groups.set(key, group);
    }
    const jobs: Promise<void>[] = [];
    if (orphans.length) jobs.push(settle(orphans, { delivered: false, ...NO_RECIPIENT }));
    for (const [key, { to, records }] of groups) {
      const next = (lines.get(key) ?? Promise.resolve())
        .then(() => deliverPackage(to, records))
        .catch(async (error: unknown) => {
          await settle(records, {
            delivered: false,
            reason: "other",
            detail: String((error as Error)?.message ?? error),
          });
        });
      lines.set(key, next);
      jobs.push(next);
    }
    const job = Promise.all(jobs).then(() => {});
    inFlight.add(job);
    void job.finally(() => inFlight.delete(job));
  }

  return {
    async postBatch(
      entries: { input: CommentInput; options?: CommentOptions; to: SessionRef | null }[],
    ) {
      const time = new Date().toISOString();
      const records: StoredComment[] = [];
      const pictures: string[] = [];
      const save = async (bytes: Uint8Array, extension?: string) => {
        const filename = await saveCommentPicture(systemRoot, randomUUID(), bytes, extension);
        pictures.push(filename);
        return filename;
      };
      try {
        const now = Date.now();
        for (const [index, { input, options = {}, to }] of entries.entries()) {
          const comment: StoredComment = {
            id: recordId(now, index),
            ...input,
            time,
            to,
            delivery: { state: "sending" },
          };
          if (options.filePath !== undefined) comment.filePath = options.filePath;
          if (options.picture) comment.picturePath = await save(options.picture);
          if (options.placePicture) comment.placePicturePath = await save(options.placePicture);
          if (options.canvasPictures?.length) {
            comment.canvasPicturePaths = [];
            for (const { bytes, extension } of options.canvasPictures)
              comment.canvasPicturePaths.push(await save(bytes, extension));
          }
          if (options.attachments?.length) {
            comment.attachmentPaths = [];
            for (const { bytes, extension } of options.attachments)
              comment.attachmentPaths.push(await save(bytes, extension));
          }
          records.push(comment);
        }
        for (const record of records) await write(record);
      } catch (error) {
        await Promise.allSettled(records.map((record) => fs.rm(file(record.id), { force: true })));
        await Promise.allSettled(pictures.map(discardCommentPicture));
        throw error;
      }
      const posted = records.map(shown);
      deliver(records);
      return posted;
    },
    async ask(input: TurnRequestInput, to: SessionRef | null) {
      const request: StoredRequest = {
        id: recordId(Date.now()),
        ...input,
        time: new Date().toISOString(),
        to,
        delivery: { state: "sending" },
      };
      await write(request);
      deliver([request]);
      return { id: request.id, turn: request.turn };
    },
    /** Sends what was not delivered to another session, as one package. */
    async resend(ids: readonly string[], to: SessionRef) {
      const records = (await all()).filter(
        (record) => ids.includes(record.id) && record.delivery.state === "failed",
      );
      for (const record of records) {
        record.to = to;
        record.delivery = { state: "sending" };
        await write(record);
      }
      if (records.length) deliver(records);
      return records.length;
    },
    async withdraw(id: string) {
      const record = (await all()).find((one) => one.id === id && !isRequest(one));
      if (!record || record.delivery.state === "sending") return false;
      await fs.rm(file(id), { force: true });
      await Promise.all(commentPictures(record as StoredComment).map(discardCommentPicture));
      return true;
    },
    /** The user has seen these delivered comments. */
    async dismiss(ids: readonly string[]) {
      for (const record of await all())
        if (ids.includes(record.id) && !isRequest(record) && record.delivery.state === "delivered")
          await fs.rm(file(record.id), { force: true });
    },
    /** A page opens: what a page has shown delivered goes, and the rest shows this once. */
    async opened() {
      for (const record of await all()) {
        if (isRequest(record) || record.delivery.state !== "delivered") continue;
        if (record.delivery.seen) await fs.rm(file(record.id), { force: true });
        else {
          record.delivery.seen = true;
          await write(record);
        }
      }
    },
    /** What the page shows: comments until their delivery is seen, and each turn's latest request. */
    async waiting() {
      const records = await all();
      const comments = records
        .filter((record): record is StoredComment => !isRequest(record))
        .map(shown);
      const requests = new Map<string, { id: string; to: string | null; delivery: Delivery }>();
      for (const record of records.filter(isRequest))
        requests.set(record.turn, {
          id: record.id,
          to: record.to && sessionKey(record.to),
          delivery: record.delivery,
        });
      return { comments, requests };
    },
    /** A send this process started and did not finish cannot be finished now. */
    async open() {
      const cutoff = Date.now() - oneDay;
      for (const record of await all()) {
        if (record.delivery.state === "sending") {
          record.delivery = { state: "failed", at: new Date().toISOString(), ...STOPPED };
          await write(record);
        } else if (record.delivery.state === "delivered" && Date.parse(record.delivery.at) < cutoff)
          await fs.rm(file(record.id), { force: true });
      }
      await pruneDeliveredCommentPictures(systemRoot);
    },
    async settled() {
      while (inFlight.size) await Promise.all([...inFlight]);
    },
  };
}

export type CommentMail = ReturnType<typeof commentMail>;
