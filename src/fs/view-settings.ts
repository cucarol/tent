import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { SESSIONS_PATH, TEMP_DIR, VIEW_CANVAS_PATH } from "../core/base/paths.js";
import type { RemovedSessions } from "../core/sessions/sessions.js";
import { durableMkdir, durableReplace } from "./durable-file.js";

type ViewAddress = { port: number; token: string };

async function readSetting(filename: string) {
  try {
    return await fs.readFile(filename, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

const viewAddressPath = (systemRoot: string) =>
  path.join(systemRoot, TEMP_DIR, "view-address.json");

export async function readViewAddress(systemRoot: string): Promise<ViewAddress | undefined> {
  const raw = await readSetting(viewAddressPath(systemRoot));
  return raw === undefined ? undefined : (JSON.parse(raw) as ViewAddress);
}

export async function viewAddress(systemRoot: string) {
  const saved = await readViewAddress(systemRoot);
  const token = saved?.token ?? randomBytes(24).toString("base64url");
  return {
    port: saved?.port ?? 0,
    token,
    async save(port: number) {
      if (saved?.port === port) return;
      const filename = viewAddressPath(systemRoot);
      await durableMkdir(path.dirname(filename));
      await durableReplace(filename, JSON.stringify({ port, token }), "utf8");
    },
  };
}

export async function readViewCanvas(systemRoot: string) {
  return (await readSetting(path.join(systemRoot, VIEW_CANVAS_PATH))) ?? "{}";
}

export async function readRemovedSessions(systemRoot: string): Promise<RemovedSessions> {
  const raw = await readSetting(path.join(systemRoot, SESSIONS_PATH));
  return raw === undefined ? {} : ((JSON.parse(raw) as { removed: RemovedSessions }).removed ?? {});
}

export async function removeSession(systemRoot: string, key: string, time: string) {
  const removed = { ...(await readRemovedSessions(systemRoot)), [key]: time };
  await durableReplace(path.join(systemRoot, SESSIONS_PATH), JSON.stringify({ removed }), "utf8");
}
