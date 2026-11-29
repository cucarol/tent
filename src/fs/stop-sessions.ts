import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/** When a session began and where, so its Stops can find the other checkouts it works in. */
export type SessionMark = { since: number; checkout: string };

const directory = (systemRoot: string) => path.join(systemRoot, "temp", "stop-sessions");
const filename = (systemRoot: string, session: string) =>
  path.join(directory(systemRoot), `${createHash("sha256").update(session).digest("hex")}.json`);
const absent = (error: NodeJS.ErrnoException) => {
  if (error.code !== "ENOENT") throw error;
  return undefined;
};
const load = async (file: string): Promise<SessionMark | undefined> => {
  const raw = await fs.readFile(file, "utf8").catch(absent);
  return raw ? (JSON.parse(raw) as SessionMark) : undefined;
};

export const readSessionMark = (systemRoot: string, session: string) =>
  load(filename(systemRoot, session));

/** The first mark stays: a host starts the same session again after compacting or resuming it. */
export async function markSessionStart(systemRoot: string, session: string, mark: SessionMark) {
  await fs.mkdir(directory(systemRoot), { recursive: true });
  await fs
    .writeFile(filename(systemRoot, session), JSON.stringify(mark), { flag: "wx" })
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
}

/** The checkouts sessions of this Workspace started in. */
export async function startedCheckouts(systemRoot: string) {
  const names = (await fs.readdir(directory(systemRoot)).catch(absent)) ?? [];
  const marks = await Promise.all(
    names.map((name) => load(path.join(directory(systemRoot), name))),
  );
  return marks.flatMap((mark) => (mark ? [mark.checkout] : []));
}
