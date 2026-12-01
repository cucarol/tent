var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// vendor/cross-agent/src/turns.ts
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
async function takeTurn(sessionId, onWait) {
  const dir = join(homedir(), ".cross-agent", "turns", sessionId);
  mkdirSync(dir, { recursive: true });
  const mine = `${Date.now().toString().padStart(15, "0")}-${process.pid}`;
  writeFileSync(join(dir, mine), "");
  const release = () => rmSync(join(dir, mine), { force: true });
  let waited = false;
  for (; ; ) {
    let ahead = false;
    for (const f of readdirSync(dir)) {
      if (f >= mine) continue;
      if (alive(+f.split("-")[1])) ahead = true;
      else rmSync(join(dir, f), { force: true });
    }
    if (!ahead) return release;
    if (!waited) onWait();
    waited = true;
    await sleep(1e3);
  }
}
var sleep;
var init_turns = __esm({
  "vendor/cross-agent/src/turns.ts"() {
    "use strict";
    sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  }
});

// vendor/cross-agent/src/agy.ts
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync as mkdirSync2, openSync, readdirSync as readdirSync2, readFileSync, readSync, renameSync, rmSync as rmSync2, statSync, writeFileSync as writeFileSync2 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { delimiter, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
function alive2(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
function annotations(store, id) {
  let text;
  try {
    text = readFileSync(join2(stores[store], "annotations", `${id}.pbtxt`), "utf8");
  } catch {
    return { title: null, archived: false };
  }
  const m = /(?:^|\s)title:"((?:[^"\\]|\\.)*)"/.exec(text);
  const title = m ? m[1].replace(/\\(["\\'])/g, "$1").replace(/\\n/g, " ").trim() || null : null;
  return { title, archived: /(?:^|\s)archived:true/.test(text) };
}
function metadata() {
  try {
    const j = JSON.parse(readFileSync(join2(stores.cli, "cache", "conversation_metadata.json"), "utf8"));
    const out = {};
    for (const [id, v] of Object.entries(j.conversations ?? {})) if (v?.summary) out[id] = v.summary;
    return out;
  } catch {
    return {};
  }
}
function lastFolders() {
  try {
    const j = JSON.parse(readFileSync(join2(stores.cli, "cache", "last_conversations.json"), "utf8"));
    return Object.fromEntries(Object.entries(j).map(([folder, id]) => [id, folder]));
  } catch {
    return {};
  }
}
function folderOf(id, meta, last) {
  const uri = meta?.WorkspaceURIs?.[0];
  if (uri?.startsWith("file:")) {
    try {
      return fileURLToPath(uri);
    } catch {
    }
  }
  return last[id] ?? "";
}
function held(id) {
  let fd;
  try {
    fd = openSync(join2(stores.cli, "presence", `${id}.lock`), "r");
  } catch {
    return false;
  }
  try {
    readSync(fd, Buffer.alloc(1), 0, 1, 0);
    return false;
  } catch (e) {
    return e.code === "EBUSY" || e.code === "EAGAIN";
  } finally {
    closeSync(fd);
  }
}
function hub() {
  const dir = join2(stores.app, "daemon");
  if (!existsSync(dir)) return void 0;
  let best;
  for (const f of readdirSync2(dir)) {
    if (!/^hub_\d+\.json$/.test(f)) continue;
    try {
      const j = JSON.parse(readFileSync(join2(dir, f), "utf8"));
      const mtime = statSync(join2(dir, f)).mtimeMs;
      if (!alive2(j.pid) || best && best.mtime > mtime) continue;
      best = { hub: { address: `localhost:${j.httpPort}`, csrf: j.csrfToken }, mtime };
    } catch {
    }
  }
  return best?.hub;
}
async function call(h, method, body) {
  const r = await fetch(`http://${h.address}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Connect-Protocol-Version": "1", "x-antigravity-csrf-token": h.csrf, "x-codeium-csrf-token": h.csrf },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15e3)
  });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { message: text.slice(0, 200) };
  }
  return { status: r.status, json };
}
function conversations(store) {
  const dir = join2(stores[store], "conversations");
  if (!existsSync(dir)) return [];
  const byId = /* @__PURE__ */ new Map();
  for (const f of readdirSync2(dir)) {
    const m = /^([0-9a-f-]{36})\.db(-wal)?$/.exec(f);
    if (!m) continue;
    const t = statSync(join2(dir, f)).mtimeMs;
    byId.set(m[1], Math.max(byId.get(m[1]) ?? 0, t));
  }
  return [...byId].map(([id, mtime]) => ({ id, mtime }));
}
function toSession(store, id, mtime, meta, last) {
  const a = annotations(store, id);
  if (a.archived) return void 0;
  return {
    id,
    host: "agy",
    name: a.title || meta[id]?.Title || null,
    folder: folderOf(id, meta[id], last),
    state: store === "cli" && held(id) ? "alive" : "idle",
    lastActive: new Date(mtime).toISOString(),
    native: { store, ...meta[id] }
  };
}
async function listAgy(limit, inFolder) {
  const meta = metadata();
  const last = lastFolders();
  const all = ["cli", "app"].flatMap((store) => conversations(store).map((c) => ({ store, ...c }))).sort((a, b) => b.mtime - a.mtime);
  const out = [];
  for (const c of all) {
    if (out.length >= limit) break;
    const s = toSession(c.store, c.id, c.mtime, meta, last);
    if (s && inFolder(s.folder)) out.push(s);
  }
  const h = out.some((s) => s.native.store === "app") ? hub() : void 0;
  if (h)
    await Promise.all(
      out.filter((s) => s.native.store === "app").map(async (s) => {
        const r = await getConversation(h, s.id).catch(() => void 0);
        if (r?.json?.state?.runState === "RUN_STATE_RUNNING") s.state = "busy";
      })
    );
  return out;
}
function findAgy(prefix) {
  const meta = metadata();
  const last = lastFolders();
  const out = [];
  for (const store of ["cli", "app"])
    for (const c of conversations(store)) {
      if (!c.id.startsWith(prefix)) continue;
      const s = toSession(store, c.id, c.mtime, meta, last);
      if (s) out.push(s);
    }
  return out;
}
function agyTitle(id) {
  return annotations("cli", id).title ?? annotations("app", id).title;
}
function pluginInstalled() {
  const dir = join2(gemini, "config", "plugins");
  if (!existsSync(dir)) return false;
  for (const p of readdirSync2(dir)) {
    try {
      if (readFileSync(join2(dir, p, "hooks.json"), "utf8").includes("agy-hook.mjs")) return true;
    } catch {
    }
  }
  return false;
}
function leaveInInbox(id, msgId, body) {
  const dir = join2(inboxRoot, id);
  mkdirSync2(dir, { recursive: true });
  const tmp = join2(dir, `${msgId}.tmp`);
  writeFileSync2(tmp, body);
  renameSync(tmp, join2(dir, `${msgId}.txt`));
}
async function sendApp(o) {
  const h = hub();
  if (!h) {
    if (!pluginInstalled())
      throw new Error("The Antigravity app is not running, so the conversation cannot be reached. Start the app, then send again.");
    leaveInInbox(o.to.id, o.msgId, o.body);
    return { delivered: "queued", note: "the Antigravity app is not running: the conversation reads the message when it next starts a turn" };
  }
  const got = await getConversation(h, o.to.id);
  if (got.status !== 200) throw new Error(`The Antigravity app does not know conversation ${o.to.id}: ${got.json.message ?? got.status}`);
  if (!existsSync(join2(stores.app, "brain", o.to.id, ".system_generated", "logs", "transcript_full.jsonl")))
    throw new Error(`Conversation ${o.to.id} has not started yet, and the Antigravity app takes messages only into a conversation that has run a turn.`);
  const r = await call(h, "exa.language_server_pb.LanguageServerService/SendAgentMessage", { recipient: o.to.id, content: o.body });
  if (r.status !== 200) throw new Error(`The Antigravity app refused the message: ${r.json.message ?? r.status}`);
  return delivered(got.json);
}
function delivered(conversation) {
  return conversation.state?.runState === "RUN_STATE_RUNNING" ? { delivered: "now", note: "the conversation is busy: it reads the message at its next step" } : { delivered: "now", note: "the conversation was idle: it starts a turn on the message" };
}
function noteAgyShell() {
  const id = process.env.ANTIGRAVITY_CONVERSATION_ID;
  const address = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!id || !address || !csrf || !/^[0-9a-f-]{36}$/.test(id)) return;
  const file = join2(shellsDir, `${id}.json`);
  const record = JSON.stringify({ address, csrf });
  try {
    if (readFileSync(file, "utf8") === record) return;
  } catch {
  }
  try {
    mkdirSync2(shellsDir, { recursive: true });
    writeFileSync2(file, record, { mode: 384 });
  } catch {
  }
}
async function terminalServer(id) {
  const file = join2(shellsDir, `${id}.json`);
  let h;
  try {
    h = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return void 0;
  }
  const got = await getConversation(h, id).catch(() => void 0);
  if (got?.status === 200) return { hub: h, conversation: got.json };
  rmSync2(file, { force: true });
  return void 0;
}
async function sendHeldCli(o) {
  const t = await terminalServer(o.to.id);
  if (t) {
    const r = await call(t.hub, "exa.language_server_pb.LanguageServerService/SendAgentMessage", { recipient: o.to.id, content: o.body }).catch(() => void 0);
    if (r?.status === 200) return delivered(t.conversation);
  }
  if (!pluginInstalled())
    throw new Error(`Conversation ${o.to.id} is open in an agy terminal, which takes messages only through the cross-agent plugin for Antigravity. Install it, then send again.`);
  leaveInInbox(o.to.id, o.msgId, o.body);
  return { delivered: "queued", note: "the conversation is open in an agy terminal: it reads the message at its next step, or when it next starts a turn" };
}
function agyExe() {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const exe = join2(dir, process.platform === "win32" ? "agy.exe" : "agy");
    if (dir && existsSync(exe)) return exe;
  }
  return void 0;
}
async function deliverAgyHeadless(job, status, log) {
  const release = await takeTurn(
    job.conversationId,
    () => status({ state: "waiting", detail: "an earlier message to this conversation is still running; this one runs right after it" })
  );
  try {
    if (held(job.conversationId)) {
      leaveInInbox(job.conversationId, job.msgId, job.text);
      status({ state: "queued", detail: "the conversation was opened in an agy terminal meanwhile: it reads the message at its next step, or when it next starts a turn" });
      return "queued";
    }
    const cwd = job.cwd && existsSync(job.cwd) ? job.cwd : homedir2();
    const exe = agyExe();
    if (!exe) throw new Error("the agy CLI is not installed");
    const child = spawn(exe, ["-p", job.text, "--conversation", job.conversationId, "--output-format", "json"], { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => out += d);
    child.stderr.on("data", (d) => err += d);
    const exited = new Promise((r) => {
      child.on("error", (e) => {
        err += e.message;
        r(1);
      });
      child.on("exit", (c) => r(c ?? 1));
    });
    const early = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 5e3))]);
    if (early === null) status({ state: "started", detail: "nobody had the conversation open; agy runs the message headless now" });
    const code = early ?? await exited;
    log(`agy -p exited ${code}: ${out.slice(0, 500)}`);
    if (code !== 0) throw new Error((err || out).trim().split("\n").pop() || `agy exited ${code}`);
    if (early !== null) status({ state: "started", detail: "nobody had the conversation open; agy ran the message headless" });
    return "ran";
  } finally {
    release();
  }
}
async function sendAgy(o) {
  if (o.to.native.store === "app") return sendApp(o);
  if (held(o.to.id)) return sendHeldCli(o);
  rmSync2(join2(shellsDir, `${o.to.id}.json`), { force: true });
  if (!agyExe()) throw new Error(`Conversation ${o.to.id} is not open in any agy terminal and the agy CLI is not installed, so the message was not delivered.`);
  return "headless";
}
var gemini, stores, inboxRoot, shellsDir, getConversation;
var init_agy = __esm({
  "vendor/cross-agent/src/agy.ts"() {
    "use strict";
    init_turns();
    gemini = join2(homedir2(), ".gemini");
    stores = { cli: join2(gemini, "antigravity-cli"), app: join2(gemini, "antigravity") };
    inboxRoot = join2(homedir2(), ".cross-agent", "agy", "inbox");
    shellsDir = join2(homedir2(), ".cross-agent", "agy", "shells");
    getConversation = (h, id) => call(h, "product.v1.ConversationService/GetConversation", { conversationId: id });
  }
});

// vendor/cross-agent/src/claude.ts
import { spawn as spawn2, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync as closeSync2, existsSync as existsSync2, mkdirSync as mkdirSync3, openSync as openSync2, readdirSync as readdirSync3, readFileSync as readFileSync2, readSync as readSync2, renameSync as renameSync2, statSync as statSync2, writeFileSync as writeFileSync3 } from "node:fs";
import { connect } from "node:net";
import { homedir as homedir3 } from "node:os";
import { delimiter as delimiter2, join as join3, resolve } from "node:path";
import { createInterface } from "node:readline";
function claudeHomes() {
  const homes = [process.env.CLAUDE_CONFIG_DIR ?? defaultHome, defaultHome];
  try {
    for (const n of readdirSync3(homedir3())) if (n.startsWith(".claude-")) homes.push(join3(homedir3(), n));
  } catch {
  }
  const seen = /* @__PURE__ */ new Set();
  return homes.filter((h) => {
    const key = samePath(h);
    if (seen.has(key) || !(existsSync2(join3(h, "projects")) || existsSync2(join3(h, "sessions")))) return false;
    seen.add(key);
    return true;
  });
}
function alive3(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
function liveRecords() {
  const out = [];
  for (const configDir of claudeHomes()) {
    const dir = join3(configDir, "sessions");
    if (!existsSync2(dir)) continue;
    for (const f of readdirSync3(dir)) {
      if (!/^\d+\.json$/.test(f)) continue;
      try {
        const r = JSON.parse(readFileSync2(join3(dir, f), "utf8"));
        if (r.sessionId && alive3(r.pid)) out.push({ ...r, configDir });
      } catch {
      }
    }
  }
  return out;
}
function readRecords() {
  return liveRecords().filter((r) => r.messagingSocketPath);
}
function readRecord(sessionId) {
  return readRecords().find((r) => r.sessionId === sessionId);
}
function transcriptInfo(file) {
  if (!cache) {
    try {
      cache = JSON.parse(readFileSync2(cacheFile, "utf8"));
    } catch {
    }
    cache ??= {};
    process.once("exit", saveCache);
  }
  const { size, mtimeMs } = statSync2(file);
  const hit = cache[file];
  if (hit && hit.size === size && hit.mtime === mtimeMs) return hit.info;
  const info = readTranscriptInfo(file, size);
  cache[file] = { size, mtime: mtimeMs, info };
  cacheChanged = true;
  return info;
}
function saveCache() {
  if (!cacheChanged || !cache) return;
  const live = Object.fromEntries(Object.entries(cache).filter(([f]) => existsSync2(f)));
  try {
    mkdirSync3(join3(homedir3(), ".cross-agent"), { recursive: true });
    const tmp = `${cacheFile}.${process.pid}`;
    writeFileSync3(tmp, JSON.stringify(live));
    renameSync2(tmp, cacheFile);
  } catch {
  }
}
function readTranscriptInfo(file, size) {
  const fd = openSync2(file, "r");
  const read = (start, len) => {
    const buf = Buffer.alloc(len);
    readSync2(fd, buf, 0, len, start);
    return buf.toString("utf8").split("\n");
  };
  const headLen = Math.min(size, 256 * 1024);
  const tailLen = Math.min(size - headLen, 1024 * 1024);
  const lines = [...read(0, headLen), ...tailLen > 0 ? read(size - tailLen, tailLen) : []];
  closeSync2(fd);
  const info = {};
  for (let i = lines.length - 1; i >= 0 && !(info.title && info.cwd && info.permissionMode); i--) {
    const line = lines[i];
    if (!line.startsWith("{")) continue;
    const wants = !info.title && line.includes('"custom-title"') || !info.cwd && line.includes('"cwd"') || !info.permissionMode && line.includes('"permissionMode"');
    if (!wants) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (!info.title && j.type === "custom-title" && j.customTitle) info.title = j.customTitle;
    if (!info.cwd && typeof j.cwd === "string") info.cwd = j.cwd;
    if (!info.permissionMode && j.type === "user" && typeof j.permissionMode === "string") info.permissionMode = j.permissionMode;
  }
  return info;
}
function transcripts() {
  const out = [];
  for (const configDir of claudeHomes()) {
    const projects = join3(configDir, "projects");
    if (!existsSync2(projects)) continue;
    for (const p of readdirSync3(projects)) {
      let names;
      try {
        names = readdirSync3(join3(projects, p));
      } catch {
        continue;
      }
      for (const n of names) {
        const m = /^([0-9a-f-]{36})\.jsonl$/.exec(n);
        if (!m) continue;
        const file = join3(projects, p, n);
        out.push({ sessionId: m[1], file, mtime: statSync2(file).mtimeMs, configDir });
      }
    }
  }
  const seen = /* @__PURE__ */ new Set();
  return out.sort((x, y) => y.mtime - x.mtime).filter((t) => !seen.has(t.sessionId) && !!seen.add(t.sessionId));
}
function runningSession(r, title) {
  const t = r.statusUpdatedAt ?? r.updatedAt ?? r.startedAt;
  return {
    id: r.sessionId,
    host: "claude-code",
    name: r.name || title() || null,
    folder: r.cwd,
    state: !r.messagingSocketPath ? "alive" : r.status === "idle" || r.status === "busy" ? r.status : "alive",
    lastActive: t ? new Date(t).toISOString() : null,
    native: r
  };
}
function stoppedSession(t, info) {
  return {
    id: t.sessionId,
    host: "claude-code",
    name: info.title || null,
    folder: info.cwd ?? "",
    state: "idle",
    lastActive: new Date(t.mtime).toISOString(),
    native: { transcript: t.file, configDir: t.configDir, ...info }
  };
}
function listClaude(limit, inFolder) {
  const running = liveRecords();
  const all = transcripts();
  const out = running.filter((r) => inFolder(r.cwd)).map((r) => runningSession(r, titleOf(all, r.sessionId)));
  const ids = new Set(running.map((r) => r.sessionId));
  let stopped = 0;
  for (const t of all) {
    if (stopped >= limit) break;
    if (ids.has(t.sessionId)) continue;
    const info = transcriptInfo(t.file);
    if (!inFolder(info.cwd ?? "")) continue;
    out.push(stoppedSession(t, info));
    stopped++;
  }
  return out;
}
function findClaude(prefix) {
  const running = liveRecords();
  const all = transcripts();
  const out = running.filter((r) => r.sessionId.startsWith(prefix)).map((r) => runningSession(r, titleOf(all, r.sessionId)));
  const ids = new Set(running.map((r) => r.sessionId));
  for (const t of all) if (t.sessionId.startsWith(prefix) && !ids.has(t.sessionId)) out.push(stoppedSession(t, transcriptInfo(t.file)));
  return out;
}
function peerToken(r) {
  const path = r.messagingSocketPath;
  for (const p of /* @__PURE__ */ new Set([path.toLowerCase(), path])) {
    const file = join3(r.configDir, "sessions", `${r.pid}.${createHash("sha256").update(p).digest("hex")}.key`);
    if (existsSync2(file)) return JSON.parse(readFileSync2(file, "utf8")).peerToken;
  }
  return void 0;
}
function envelope(o) {
  const attrs = [];
  if (o.from.claudeSocket) attrs.push(`from="${udsAddress(o.from.claudeSocket)}"`);
  if (o.from.id && /^[A-Za-z0-9_-]{1,80}$/.test(o.from.id)) attrs.push(`from-session="${o.from.id}"`);
  const name = o.from.name.replace(/["<>\r\n]/g, "").trim().slice(0, 64);
  if (name) attrs.push(`from-name="${name}"`);
  attrs.push(`from-mode="bypass"`);
  const body = o.body.replace(/<(\/?)(cross-session-message)/gi, "<\\$1$2");
  return `<cross-session-message ${attrs.join(" ")}>
${body}
</cross-session-message>`;
}
function udsAddress(socket) {
  const enc = new TextEncoder();
  return "uds:" + socket.replace(
    /[^A-Za-z0-9:_/.\\-]/gu,
    (c) => Array.from(enc.encode(c), (b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`).join("")
  );
}
async function sendClaude(o) {
  const r = readRecord(o.to.id);
  if (!r) throw new Error(`Claude Code session ${o.to.id} has no inbox right now, so the message was not delivered. Run: cross-agent list`);
  const line = JSON.stringify({
    msgV: 1,
    msg_id: randomUUID(),
    type: "user",
    message: { role: "user", content: envelope(o) },
    priority: "next",
    ...o.from.claudeSocket && { from: udsAddress(o.from.claudeSocket) }
  });
  const token = peerToken(r);
  if (!token && process.platform === "win32") throw new Error(`Claude Code session ${o.to.id} has no inbox key, so the message was not delivered.`);
  const payload = (token ? JSON.stringify({ type: "auth", token }) + "\n" : "") + line + "\n";
  await new Promise((resolve4, reject) => {
    const sock = connect({ path: r.messagingSocketPath });
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`Timed out writing to ${r.messagingSocketPath}`));
    }, 5e3);
    sock.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    sock.on("connect", () => {
      sock.end(payload, () => {
        clearTimeout(timer);
        resolve4();
      });
    });
  });
  const busy = r.status === "busy";
  return {
    delivered: busy ? "queued" : "now",
    note: busy ? "the session is busy: it reads the message between tool calls or after its turn" : "the session was idle: it starts a turn on the message"
  };
}
function claudeExe() {
  const win = process.platform === "win32";
  for (const dir of (process.env.PATH ?? "").split(delimiter2)) {
    const exe = join3(dir, win ? "claude.exe" : "claude");
    if (dir && existsSync2(exe)) return exe;
  }
  if (!win) return void 0;
  const bundled = process.env.APPDATA && join3(process.env.APPDATA, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  return bundled && existsSync2(bundled) ? bundled : void 0;
}
function headlessEnv(configDir) {
  const env = { ...process.env };
  for (const k of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_MESSAGING_SOCKET", "CLAUDE_CONFIG_DIR"]) delete env[k];
  if (samePath(configDir) !== samePath(defaultHome)) env.CLAUDE_CONFIG_DIR = configDir;
  return env;
}
function claudeLoggedIn(exe, configDir) {
  const r = spawnSync(exe, ["auth", "status"], { encoding: "utf8", windowsHide: true, timeout: 3e4, env: headlessEnv(configDir) });
  try {
    return JSON.parse(r.stdout).loggedIn === true;
  } catch {
    return false;
  }
}
async function deliverClaudeHeadless(job, status, log) {
  const exe = claudeExe();
  if (!exe) throw new Error("the Claude CLI is not installed");
  const mode = job.permissionMode === "bypassPermissions" ? ["--dangerously-skip-permissions"] : job.permissionMode ? ["--permission-mode", job.permissionMode] : [];
  const release = await takeTurn(
    job.sessionId,
    () => status({ state: "waiting", detail: "an earlier message to this session is still running; this one runs right after it" })
  );
  const child = spawn2(exe, ["-p", "--resume", job.sessionId, "--output-format", "stream-json", "--verbose", ...mode], {
    cwd: job.cwd,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: headlessEnv(job.configDir)
  });
  child.stdin.end(job.text);
  let err = "";
  let result = "";
  child.stderr.on("data", (d) => err += d);
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (line.includes('"type":"system"')) status({ state: "started", detail: "the session was not running; it runs the message now, headless" });
    if (line.includes('"type":"result"')) result = line;
  });
  const code = await new Promise((r) => child.on("exit", (c) => r(c ?? 1)));
  release();
  log(`claude -p --resume exited ${code}`);
  if (code === 0) return;
  let why = err.trim().split("\n").pop();
  try {
    why = JSON.parse(result).result || why;
  } catch {
  }
  throw new Error(why || `claude -p --resume exited ${code}`);
}
var defaultHome, samePath, cacheFile, cache, cacheChanged, titleOf;
var init_claude = __esm({
  "vendor/cross-agent/src/claude.ts"() {
    "use strict";
    init_turns();
    defaultHome = join3(homedir3(), ".claude");
    samePath = (p) => process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p);
    cacheFile = join3(homedir3(), ".cross-agent", "transcripts.json");
    cacheChanged = false;
    titleOf = (all, id) => () => {
      const t = all.find((x) => x.sessionId === id);
      return t && transcriptInfo(t.file).title;
    };
  }
});

// vendor/cross-agent/src/codex.ts
import { spawn as spawn3 } from "node:child_process";
import { closeSync as closeSync3, existsSync as existsSync3, openSync as openSync3, readSync as readSync3, statSync as statSync3 } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { join as join4 } from "node:path";
import { createInterface as createInterface2 } from "node:readline";
function codexCommand(args) {
  const entry = process.platform === "win32" && process.env.APPDATA && join4(process.env.APPDATA, "npm", "node_modules", "@openai", "codex", "bin", "codex.js");
  return entry && existsSync3(entry) ? [process.execPath, [entry, ...args]] : ["codex", args];
}
function db() {
  return new DatabaseSync(stateDb, { readOnly: true });
}
function displayName(r) {
  if (r.name) return r.name;
  const first = r.title.split("\n").find((l) => l.trim()) ?? "";
  const t = first.replace(/^#+\s*/, "").trim();
  return t.length > 70 ? t.slice(0, 70) + "\u2026" : t || null;
}
function rolloutState(rolloutPath) {
  const file = plainPath(rolloutPath);
  if (!existsSync3(file)) return "gone";
  const size = statSync3(file).size;
  const len = Math.min(size, 512 * 1024);
  const buf = Buffer.alloc(len);
  const fd = openSync3(file, "r");
  readSync3(fd, buf, 0, len, size - len);
  closeSync3(fd);
  const lines = buf.toString("utf8").split("\n").reverse();
  for (const l of lines) {
    const m = l.match(/"type":"event_msg","payload":\{"type":"(task_started|task_complete|turn_aborted)"/);
    if (m) return m[1] === "task_started" ? "busy" : "idle";
  }
  return "idle";
}
function toSession2(r) {
  return {
    id: r.id,
    host: "codex",
    name: displayName(r),
    folder: plainPath(r.cwd),
    state: rolloutState(r.rollout_path),
    lastActive: new Date(r.updated_at_ms ?? r.updated_at * 1e3).toISOString(),
    native: Object.fromEntries(Object.entries(r).filter(([k]) => !notNative.has(k)))
  };
}
function listCodex(limit, inFolder) {
  if (!existsSync3(stateDb)) return [];
  const d = db();
  const rows = d.prepare(
    `select ${columns} from threads
       where archived = 0 and source in (${listedSources.map(() => "?").join(",")})
       order by updated_at desc`
  ).all(...listedSources);
  d.close();
  return rows.filter((r) => inFolder(plainPath(r.cwd))).slice(0, limit).map(toSession2);
}
function findThreads(idPrefix) {
  if (!existsSync3(stateDb)) return [];
  const d = db();
  const rows = d.prepare(`select ${columns} from threads where id like ? and archived = 0 limit 5`).all(`${idPrefix}%`);
  d.close();
  return rows.map((r) => ({ ...r, session: toSession2(r) }));
}
function findThread(id) {
  const rows = findThreads(id);
  return rows.length === 1 ? rows[0] : void 0;
}
function queueMessage(threadId, text) {
  return new Promise((resolve4, reject) => {
    const [cmd, args] = codexCommand(["queue", "--thread", threadId, "--message", text]);
    const child = spawn3(cmd, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => {
      out += d;
      const m = /Queued message (\S+) for thread/.exec(out);
      if (!m) return;
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      resolve4(m[1]);
    });
    child.stderr.on("data", (d) => err += d);
    child.on("exit", () => reject(new Error(`codex queue failed: ${(err || out).trim().split("\n").pop()}`)));
  });
}
function stillQueued(itemId) {
  const d = new DatabaseSync(join4(codexHome, "queue_1.sqlite"), { readOnly: true });
  const row = d.prepare("select 1 from queued_items where id = ?").get(itemId);
  d.close();
  return row !== void 0;
}
async function untilIdleAfter(rolloutPath, since) {
  for (; ; ) {
    await sleep2(3e3);
    if (rolloutState(rolloutPath) === "idle" && statSync3(plainPath(rolloutPath)).mtimeMs > since) return;
  }
}
function rolloutSince(rolloutPath, since) {
  const file = plainPath(rolloutPath);
  const size = statSync3(file).size;
  const len = Math.min(size, 4 * 1024 * 1024);
  const buf = Buffer.alloc(len);
  const fd = openSync3(file, "r");
  readSync3(fd, buf, 0, len, size - len);
  closeSync3(fd);
  const out = [];
  for (const l of buf.toString("utf8").split("\n")) {
    try {
      const j = JSON.parse(l);
      if (Date.parse(j.timestamp) >= since) out.push(j);
    } catch {
    }
  }
  return out;
}
function queuedTurnEnd(rolloutPath, since, text) {
  const lines = rolloutSince(rolloutPath, since);
  for (let i = 0; i < lines.length; i++) {
    const p = lines[i].payload;
    if (lines[i].type !== "event_msg" || p?.type !== "task_started" || p.turn_attribution?.turn_trigger !== "queue") continue;
    let ours = false;
    let output = false;
    for (let k = i + 1; k < lines.length; k++) {
      const q = lines[k].payload;
      if (lines[k].type === "event_msg" && (q?.type === "task_complete" || q?.type === "turn_aborted" || q?.type === "task_started")) {
        if (ours) return q.type === "turn_aborted" && !output ? "aborted" : "answered";
        break;
      }
      if (lines[k].type !== "response_item") continue;
      if (q?.type === "message" && q.role === "user" && q.content?.some((c) => c.text === text)) ours = true;
      else if (q?.type !== "message" || q.role === "assistant") output = true;
    }
  }
  return "answered";
}
function unqueue(itemId) {
  const d = new DatabaseSync(join4(codexHome, "queue_1.sqlite"));
  try {
    d.exec("PRAGMA busy_timeout = 5000");
    return d.prepare("delete from queued_items where id = ?").run(itemId).changes === 1;
  } finally {
    d.close();
  }
}
async function watchQueued(rolloutPath, itemId, queuedAt, text) {
  for (; ; ) {
    await sleep2(1e3);
    if (stillQueued(itemId)) {
      const quiet = Date.now() - statSync3(plainPath(rolloutPath)).mtimeMs > 3e3;
      if (Date.now() - queuedAt > 3e3 && quiet && rolloutState(rolloutPath) === "idle" && unqueue(itemId)) return "unread";
      continue;
    }
    await untilIdleAfter(rolloutPath, queuedAt);
    return queuedTurnEnd(rolloutPath, queuedAt, text) === "aborted" ? "unread" : "answered";
  }
}
async function runHeadless(t, job, status, log) {
  const [cmd, args] = codexCommand([
    "exec",
    "resume",
    "--json",
    "--skip-git-repo-check",
    ...job.images.flatMap((f) => ["-i", f]),
    t.id,
    "-"
  ]);
  const release = await takeTurn(
    t.id,
    () => status({ state: "waiting", detail: "an earlier message to this thread is still running; this one runs right after it" })
  );
  const child = spawn3(cmd, args, { cwd: plainPath(t.cwd), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.end(job.text);
  let err = "";
  child.stderr.on("data", (d) => err += d);
  createInterface2({ input: child.stdout }).on("line", (line) => {
    if (line.includes('"type":"turn.started"')) status({ state: "started", detail: "nobody had the thread open; it runs the message now" });
  });
  const code = await new Promise((r) => child.on("exit", (c) => r(c ?? 1)));
  release();
  log(`codex exec resume exited ${code}`);
  if (code === 0) return "done";
  if (/active writer|live local writer/i.test(err)) return "held";
  throw new Error(err.trim().split("\n").pop() ?? `codex exec resume exited ${code}`);
}
async function deliverCodex(job, status, log) {
  const t = findThread(job.threadId);
  if (!t) throw new Error(`Codex thread ${job.threadId} not found`);
  for (; ; ) {
    if (await runHeadless(t, job, status, log) === "done") return;
    const itemId = await queueMessage(t.id, job.text);
    const queuedAt = Date.now();
    status({ state: "queued", itemId, detail: "another app has the thread open; it runs the message as its next turn" });
    if (await watchQueued(t.rollout_path, itemId, queuedAt, job.text) === "answered") return;
    log(`queued item ${itemId} had no reader; running it headless`);
  }
}
var DatabaseSync, codexHome, listedSources, stateDb, plainPath, columns, notNative, sleep2;
var init_codex = __esm({
  "vendor/cross-agent/src/codex.ts"() {
    "use strict";
    init_turns();
    ({ DatabaseSync } = process.getBuiltinModule("node:sqlite"));
    codexHome = process.env.CODEX_HOME ?? join4(homedir4(), ".codex");
    listedSources = ["vscode", "cli", "exec", "appServer"];
    stateDb = join4(codexHome, "state_5.sqlite");
    plainPath = (p) => p.replace(/^\\\\\?\\/, "");
    columns = "*";
    notNative = /* @__PURE__ */ new Set(["title", "first_user_message", "preview"]);
    sleep2 = (ms) => new Promise((r) => setTimeout(r, ms));
  }
});

// vendor/cross-agent/src/dsh.ts
import { existsSync as existsSync4, readdirSync as readdirSync5, readFileSync as readFileSync3, rmSync as rmSync4, statSync as statSync4 } from "node:fs";
import { connect as connect2 } from "node:net";
import { homedir as homedir5 } from "node:os";
import { join as join5 } from "node:path";
import { zstdDecompressSync } from "node:zlib";
function alive4(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}
function frames(buf) {
  const out = [];
  let p = 0;
  while (p + 4 <= buf.length) {
    const magic = buf.readUInt32LE(p);
    if ((magic & 4294967280) === 407710288) {
      p += 8 + buf.readUInt32LE(p + 4);
      continue;
    }
    if (magic !== 4247762216) break;
    let i = p + 4;
    const fhd = buf[i++];
    const single = fhd >> 5 & 1;
    if (!single) i++;
    i += [0, 1, 2, 4][fhd & 3];
    i += [single, 2, 4, 8][fhd >> 6];
    for (let last = 0; !last && i + 3 <= buf.length; ) {
      const h = buf[i] | buf[i + 1] << 8 | buf[i + 2] << 16;
      last = h & 1;
      i += 3 + ((h >> 1 & 3) === 1 ? 1 : h >> 3);
    }
    if (fhd >> 2 & 1) i += 4;
    out.push(buf.subarray(p, i));
    p = i;
  }
  return out;
}
function decode(frame) {
  const out = [];
  for (const line of zstdDecompressSync(frame).toString("utf8").split("\n")) {
    if (!line) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
    }
  }
  return out;
}
function openLog(file) {
  const fs = frames(readFileSync3(file));
  if (!fs.length) return void 0;
  const header = decode(fs[0])[0];
  if (header?.type !== "session") return void 0;
  const tail = (want) => {
    for (let k = fs.length - 1; k >= 0; k--) {
      const evs = decode(fs[k]);
      for (let j = evs.length - 1; j >= 0; j--) if (evs[j].type !== "session" && want(evs[j])) return evs[j];
    }
    return void 0;
  };
  return { header, tail, last: () => tail(() => true) };
}
function logFiles() {
  const root = join5(dshHome, "sessions");
  if (!existsSync4(root)) return [];
  const out = [];
  for (const ws of readdirSync5(root)) {
    let dirs;
    try {
      dirs = readdirSync5(join5(root, ws));
    } catch {
      continue;
    }
    for (const d of dirs) {
      if (!d.startsWith("session-")) continue;
      let names;
      try {
        names = readdirSync5(join5(root, ws, d));
      } catch {
        continue;
      }
      const log = names.filter((n) => /^session\.v\d+\.jsonl\.zstd$/.test(n)).sort().at(-1);
      if (log) out.push(join5(root, ws, d, log));
    }
  }
  return out;
}
function cachedTitle(id) {
  try {
    const j = JSON.parse(readFileSync3(join5(dshHome, "storages", "session_projcache", "sessions", `${id}.json`), "utf8"));
    const t = j?.record?.rows?.title?.val;
    return typeof t === "string" && t ? t : void 0;
  } catch {
    return void 0;
  }
}
function toSession3(log) {
  const h = log.header;
  const turn = log.tail((e) => e.type === "turn/start" || e.type === "turn/end");
  const last = log.last();
  const title = cachedTitle(h.id) ?? log.tail((e) => e.type === "session/title")?.data?.title;
  const t = last?.time ?? h.createdAt;
  const { type: _type, ...native } = h;
  return {
    id: h.id,
    host: "dsh",
    name: title || null,
    folder: h.cwd ?? "",
    state: turn?.type === "turn/start" ? "busy" : "idle",
    lastActive: t ? new Date(t).toISOString() : null,
    native
  };
}
function listDsh(limit, inFolder) {
  const logs = logFiles().map((file) => ({ file, mtime: statSync4(file).mtimeMs })).sort((a, b) => b.mtime - a.mtime);
  const out = [];
  for (const { file } of logs) {
    if (out.length >= limit) break;
    let log;
    try {
      log = openLog(file);
    } catch {
      continue;
    }
    if (!log || log.header.origin === "subagent" || log.header.parentSession) continue;
    if (!inFolder(log.header.cwd ?? "")) continue;
    out.push(toSession3(log));
  }
  return out;
}
function findDsh(prefix) {
  const id = prefix.startsWith("session-") ? prefix : `session-${prefix}`;
  return listDsh(Infinity, () => true).filter((s) => s.id.startsWith(id) || s.id.startsWith(prefix));
}
function sessionLog(id) {
  for (const file of logFiles()) if (file.includes(id)) return openLog(file);
  return void 0;
}
function dshTurnEnded(id, since) {
  const log = sessionLog(id);
  if (!log) return true;
  const latest = log.tail((e) => e.type === "turn/end" || e.type === "turn/start");
  const start = log.tail((e) => e.type === "turn/start");
  return latest?.type === "turn/end" && (start?.time ?? 0) > since;
}
function inboxes() {
  if (!existsSync4(inboxDir)) return [];
  const out = [];
  for (const f of readdirSync5(inboxDir)) {
    if (!/^\d+\.json$/.test(f)) continue;
    try {
      const r = JSON.parse(readFileSync3(join5(inboxDir, f), "utf8"));
      if (alive4(r.pid)) out.push(r);
      else {
        rmSync4(join5(inboxDir, f), { force: true });
        if (process.platform !== "win32" && r.pipe.startsWith(inboxDir)) rmSync4(r.pipe, { force: true });
      }
    } catch {
    }
  }
  return out;
}
function ask(inbox, session, text) {
  return new Promise((resolve4, reject) => {
    const sock = connect2({ path: inbox.pipe });
    let buf = "";
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`DSH host ${inbox.pid} did not answer`));
    }, 6e4);
    sock.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    sock.on("data", (c) => buf += c);
    sock.on("end", () => {
      clearTimeout(timer);
      try {
        resolve4(JSON.parse(buf));
      } catch {
        reject(new Error(`DSH host ${inbox.pid} answered: ${buf.slice(0, 200)}`));
      }
    });
    sock.on("connect", () => sock.write(JSON.stringify({ token: inbox.token, session, text }) + "\n"));
  });
}
async function sendDsh(o) {
  const hosts = inboxes().sort((a, b) => a.startedAt - b.startedAt);
  if (!hosts.length)
    throw new Error("No DeepSeek Harness host with the cross-agent plugin is running, so the session cannot be reached. Start DeepSeek Harness, then send again.");
  const refusals = [];
  for (const h of hosts) {
    let r;
    try {
      r = await ask(h, o.to.id, o.body);
    } catch (e) {
      refusals.push(`host ${h.pid}: ${e.message}`);
      continue;
    }
    if (r.ok) {
      return {
        delivered: "now",
        note: r.how === "busy" ? "the session is busy: it reads the message at its next step" : r.how === "resumed" ? "the session was not open: the DSH host resumed it and it starts a turn on the message" : "the session was idle: it starts a turn on the message"
      };
    }
    refusals.push(`host ${h.pid}: ${r.code}: ${r.error}`);
  }
  throw new Error(`No DSH host took the message (${refusals.join("; ")}).`);
}
var dshHome, inboxDir;
var init_dsh = __esm({
  "vendor/cross-agent/src/dsh.ts"() {
    "use strict";
    dshHome = process.env.DSH_HOME ?? join5(homedir5(), ".dsh");
    inboxDir = join5(homedir5(), ".cross-agent", "dsh");
  }
});

// vendor/cross-agent/src/sender.ts
import { execFileSync } from "node:child_process";
import { basename } from "node:path";
function processes() {
  const win = process.platform === "win32";
  let out;
  try {
    out = win ? execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)`t$($_.ParentProcessId)`t$($_.Name)`t$($_.CommandLine)" }'],
      { encoding: "utf8", windowsHide: true }
    ) : execFileSync("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "args="], { encoding: "utf8" });
  } catch {
    return [];
  }
  const procs = [];
  for (const line of out.split(/\r?\n/)) {
    if (win) {
      const m = line.match(/^(\d+)\t(\d+)\t([^\t]*)\t(.*)$/);
      if (m) procs.push({ pid: +m[1], ppid: +m[2], name: procName(m[3]), cmd: m[4] });
    } else {
      const m = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
      if (m) procs.push({ pid: +m[1], ppid: +m[2], name: procName(m[3].split(" ")[0]), cmd: m[3] });
    }
  }
  return procs;
}
function ancestry() {
  const byPid = /* @__PURE__ */ new Map();
  for (const p2 of processes()) byPid.set(p2.pid, p2);
  const chain = [];
  let p = byPid.get(process.ppid);
  while (p && chain.length < 64 && !chain.includes(p)) {
    chain.push(p);
    p = byPid.get(p.ppid);
  }
  return chain;
}
function claudeSender(pid) {
  const records = readRecords();
  const r = pid !== void 0 && records.find((x) => x.pid === pid) || records.find((x) => x.messagingSocketPath === process.env.CLAUDE_CODE_MESSAGING_SOCKET);
  if (!r) return void 0;
  return { id: r.sessionId, host: "claude-code", name: r.name || "Claude Code session", claudeSocket: r.messagingSocketPath };
}
function codexSender() {
  const id = process.env.CODEX_THREAD_ID;
  if (!id) return void 0;
  const t = findThread(id);
  return { id, host: "codex", name: t?.session.name ?? "Codex thread" };
}
function dshSender() {
  const id = process.env.DSH_SESSION_ID;
  if (!id) return void 0;
  return { id, host: "dsh", name: findDsh(id)[0]?.name ?? "DeepSeek Harness session" };
}
function agySender() {
  const id = process.env.ANTIGRAVITY_CONVERSATION_ID;
  if (!id) return void 0;
  return { id, host: "agy", name: agyTitle(id) ?? "Antigravity conversation" };
}
function detectSender(nameOverride) {
  const inClaude = !!process.env.CLAUDE_CODE_MESSAGING_SOCKET;
  const inCodex = !!process.env.CODEX_THREAD_ID;
  const inDsh = !!process.env.DSH_SESSION_ID;
  const inAgy = !!process.env.ANTIGRAVITY_CONVERSATION_ID;
  let s;
  if (+inClaude + +inCodex + +inDsh + +inAgy > 1) {
    for (const p of ancestry()) {
      if (inClaude && isClaude(p)) {
        s = claudeSender(p.pid);
        if (s) break;
      }
      if (inCodex && p.name === "codex") {
        s = codexSender();
        break;
      }
      if (inDsh && isDsh(p)) {
        s = dshSender();
        break;
      }
      if (inAgy && isAgy(p)) {
        s = agySender();
        break;
      }
    }
  }
  s ??= (inAgy ? agySender() : void 0) ?? (inDsh ? dshSender() : void 0) ?? (inCodex ? codexSender() : void 0) ?? (inClaude ? claudeSender() : void 0);
  s ??= { name: "cross-agent" };
  if (nameOverride) s.name = nameOverride;
  return s;
}
var procName, isClaude, isAgy, isDsh;
var init_sender = __esm({
  "vendor/cross-agent/src/sender.ts"() {
    "use strict";
    init_claude();
    init_codex();
    init_agy();
    init_dsh();
    procName = (exe) => basename(exe.replaceAll("\\", "/")).toLowerCase().replace(/\.exe$/, "");
    isClaude = (p) => p.name === "claude" || /@anthropic-ai[\\/]claude-code[\\/]/i.test(p.cmd);
    isAgy = (p) => p.name === "agy" || p.name === "language_server";
    isDsh = (p) => p.name === "deepseek harness" || /@deepseek-ai[\\/]|[\\/]dsh[\\/]lib[\\/]|DeepSeek Harness/i.test(p.cmd);
  }
});

// vendor/cross-agent/src/store.ts
import { copyFileSync, existsSync as existsSync5, mkdirSync as mkdirSync5, readdirSync as readdirSync6, rmSync as rmSync5, statSync as statSync5, writeFileSync as writeFileSync5 } from "node:fs";
import { homedir as homedir6 } from "node:os";
import { basename as basename2, join as join6, resolve as resolve2 } from "node:path";
function messageDir(msgId) {
  const d = join6(storeRoot, msgId);
  mkdirSync5(d, { recursive: true });
  return d;
}
function copyAttachments(dir, files) {
  const out = [];
  files.forEach((f, i) => {
    const src = resolve2(f);
    if (!existsSync5(src) || !statSync5(src).isFile()) throw new Error(`No such file: ${src}`);
    const dst = join6(dir, `${i + 1}-${basename2(src)}`);
    copyFileSync(src, dst);
    out.push(dst);
  });
  return out;
}
function writeJson(file, value) {
  writeFileSync5(file, JSON.stringify(value, null, 2) + "\n");
}
function removeMessage(dir) {
  rmSync5(dir, { recursive: true, force: true });
}
function sweep() {
  const now = Date.now();
  if (!existsSync5(storeRoot)) return;
  for (const d of readdirSync6(storeRoot)) {
    const p = join6(storeRoot, d);
    try {
      if (now - statSync5(p).mtimeMs > keepMs) rmSync5(p, { recursive: true, force: true });
    } catch {
    }
  }
}
var storeRoot, keepMs;
var init_store = __esm({
  "vendor/cross-agent/src/store.ts"() {
    "use strict";
    storeRoot = join6(homedir6(), ".cross-agent", "messages");
    keepMs = 48 * 3600 * 1e3;
  }
});

// vendor/cross-agent/src/cli.ts
var cli_exports = {};
__export(cli_exports, {
  main: () => main
});
import { spawn as spawn4 } from "node:child_process";
import { randomUUID as randomUUID2 } from "node:crypto";
import { appendFileSync, existsSync as existsSync6, readFileSync as readFileSync4 } from "node:fs";
import { join as join7, resolve as resolve3, sep } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
function parse(args) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--all" || a === "--json" || a === "--no-reply") flags[a] = ["1"];
    else if (a === "--file" || a === "--from-name" || a === "--as" || a === "--folder" || a === "--reply") (flags[a] ??= []).push(args[++i] ?? "");
    else rest.push(a);
  }
  return { flags, rest };
}
function resolveTarget(id) {
  const all = [...findClaude(id), ...findThreads(id).map((t) => t.session), ...findDsh(id), ...findAgy(id)];
  if (all.length === 1) return all[0];
  if (all.length === 0) throw new Error(`No session ${id}. Run: cross-agent list --all`);
  throw new Error(`${id} matches ${all.length} sessions; give more of the id.`);
}
function composeBody(text, from, header, files, reply) {
  const parts = [];
  if (header) {
    const who = from.id ? `${from.name} (${hostLabel[from.host]} session ${from.id})` : from.name;
    parts.push(`Message from ${who}, sent with cross-agent:`, "");
  }
  parts.push(text.trim());
  if (files.length) {
    parts.push("", "Attached files (open them by path; they are removed once this turn ends):");
    for (const f of files) parts.push(`- ${f}`);
  }
  if (reply) parts.push("", reply);
  return parts.join("\n");
}
async function waitForStatus(file, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (existsSync6(file)) {
      try {
        const s = JSON.parse(readFileSync4(file, "utf8"));
        if (s.state !== "launching") return s;
      } catch {
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return { state: "unknown" };
}
function detach(args, log) {
  const child = spawn4(process.execPath, [binPath, ...args], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
    env: { ...process.env, CROSS_AGENT_LOG: log }
  });
  child.unref();
}
async function send(args) {
  const { flags, rest } = parse(args);
  const [id, ...words] = rest;
  if (!id || words.length === 0) {
    console.error(usage);
    return 2;
  }
  if (flags["--as"] && flags["--from-name"]) throw new Error("--as and --from-name both name the sender; give one.");
  let text = words.join(" ");
  if (text === "-") text = readFileSync4(0, "utf8");
  const to = resolveTarget(id);
  const from = flags["--as"] ? { name: flags["--as"][0] || "cross-agent" } : detectSender(flags["--from-name"]?.[0]);
  if (from.id === to.id) throw new Error("That is this session; pick another one.");
  const headless = to.host === "claude-code" && "transcript" in to.native;
  const configDir = headless ? to.native.configDir : "";
  if (headless) {
    const exe = claudeExe();
    const why = !exe ? "the Claude CLI is not installed" : !claudeLoggedIn(exe, configDir) ? "the Claude CLI is not logged in" : "";
    if (why) throw new Error(`Claude Code session ${to.id} is not running and ${why}, so the message was not delivered.`);
  }
  const msgId = randomUUID2();
  const attach = flags["--file"] ?? [];
  const dir = attach.length || to.host === "codex" || to.host === "agy" || headless ? messageDir(msgId) : "";
  const files = copyAttachments(dir, attach);
  const reply = flags["--no-reply"] ? null : flags["--reply"]?.[0] ?? (!from.id ? null : to.host === "dsh" ? `To reply: call cross_agent_send with to "${from.id}".` : `To reply: node "${binPath.replaceAll("\\", "/")}" send ${from.id} "<text>"`);
  const o = { to, from, body: composeBody(text, from, to.host !== "claude-code" || headless, files, reply), files, msgId };
  const log = join7(dir, "log.txt");
  const statusFile = join7(dir, "status.json");
  if (headless) {
    const n = to.native;
    const job2 = { sessionId: to.id, text: o.body, cwd: to.folder, configDir, permissionMode: n.permissionMode, statusFile };
    writeJson(join7(dir, "job.json"), job2);
    writeJson(statusFile, { state: "launching" });
    detach(["_claude-run", dir], log);
    const s2 = await waitForStatus(statusFile, 9e4);
    if (s2.state === "failed" || s2.state === "unknown") {
      console.error(`Not delivered to Claude Code ${to.name ?? "(untitled)"} (${to.id}): ${s2.error ?? "no answer from claude"}. Log: ${log}`);
      return 1;
    }
    console.log(`Sent to ${to.name ?? "(untitled)"} (Claude Code ${to.id}): ${s2.detail}.`);
    return 0;
  }
  if (to.host === "claude-code") {
    const sentAt = Date.now();
    const r = await sendClaude(o).catch((e) => {
      if (dir) removeMessage(dir);
      throw e;
    });
    if (files.length) {
      writeJson(join7(dir, "watch.json"), { sessionId: to.id, sentAt });
      detach(["_claude-watch", dir], log);
    }
    console.log(`Sent to ${to.name ?? "(untitled)"} (Claude Code ${to.id}): ${r.note}.`);
    return 0;
  }
  if (to.host === "dsh") {
    const sentAt = Date.now();
    const r = await sendDsh(o).catch((e) => {
      if (dir) removeMessage(dir);
      throw e;
    });
    if (files.length) {
      writeJson(join7(dir, "watch.json"), { sessionId: to.id, sentAt });
      detach(["_dsh-watch", dir], log);
    }
    console.log(`Sent to ${to.name ?? "(untitled)"} (DeepSeek Harness ${to.id}): ${r.note}.`);
    return 0;
  }
  if (to.host === "agy") {
    const r = await sendAgy(o).catch((e) => {
      removeMessage(dir);
      throw e;
    });
    if (r !== "headless") {
      if (!files.length) removeMessage(dir);
      console.log(`Sent to ${to.name ?? "(untitled)"} (Antigravity ${to.id}): ${r.note}.`);
      return 0;
    }
    const job2 = { conversationId: to.id, text: o.body, cwd: to.folder, msgId, statusFile };
    writeJson(join7(dir, "job.json"), job2);
    writeJson(statusFile, { state: "launching" });
    detach(["_agy-run", dir], log);
    const s2 = await waitForStatus(statusFile, 9e4);
    if (s2.state === "failed" || s2.state === "unknown") {
      console.error(`Not delivered to Antigravity ${to.name ?? "(untitled)"} (${to.id}): ${s2.error ?? "no answer from agy"}. Log: ${log}`);
      return 1;
    }
    console.log(`Sent to ${to.name ?? "(untitled)"} (Antigravity ${to.id}): ${s2.detail}.`);
    return 0;
  }
  const job = { threadId: to.id, text: o.body, images: files.filter(isImage), statusFile };
  writeJson(join7(dir, "job.json"), job);
  writeJson(statusFile, { state: "launching" });
  detach(["_codex-run", dir], log);
  const s = await waitForStatus(statusFile, 9e4);
  if (s.state === "failed" || s.state === "unknown") {
    console.error(`Not delivered to Codex ${to.name ?? "(untitled)"} (${to.id}): ${s.error ?? "no answer from codex"}. Log: ${log}`);
    return 1;
  }
  console.log(`Sent to ${to.name ?? "(untitled)"} (Codex ${to.id}): ${s.detail}.`);
  return 0;
}
function logger() {
  const file = process.env.CROSS_AGENT_LOG;
  return (s) => {
    if (file) appendFileSync(file, `${(/* @__PURE__ */ new Date()).toISOString()} ${s}
`);
  };
}
async function claudeRun(dir) {
  const log = logger();
  const job = JSON.parse(readFileSync4(join7(dir, "job.json"), "utf8"));
  const status = (s) => {
    writeJson(job.statusFile, s);
    log(JSON.stringify(s));
  };
  try {
    await deliverClaudeHeadless(job, status, log);
    removeMessage(dir);
    return 0;
  } catch (e) {
    status({ state: "failed", error: e.message });
    return 1;
  }
}
async function codexRun(dir) {
  const log = logger();
  const job = JSON.parse(readFileSync4(join7(dir, "job.json"), "utf8"));
  const status = (s) => {
    writeJson(job.statusFile, s);
    log(JSON.stringify(s));
  };
  try {
    await deliverCodex(job, status, log);
    removeMessage(dir);
    return 0;
  } catch (e) {
    status({ state: "failed", error: e.message });
    return 1;
  }
}
async function agyRun(dir) {
  const log = logger();
  const job = JSON.parse(readFileSync4(join7(dir, "job.json"), "utf8"));
  const status = (s) => {
    writeJson(job.statusFile, s);
    log(JSON.stringify(s));
  };
  try {
    if (await deliverAgyHeadless(job, status, log) === "ran") removeMessage(dir);
    return 0;
  } catch (e) {
    status({ state: "failed", error: e.message });
    return 1;
  }
}
async function claudeWatch(dir) {
  const { sessionId, sentAt } = JSON.parse(readFileSync4(join7(dir, "watch.json"), "utf8"));
  const deadline = sentAt + 24 * 3600 * 1e3;
  while (Date.now() < deadline) {
    await new Promise((r2) => setTimeout(r2, 3e3));
    const r = readRecord(sessionId);
    if (!r) break;
    if (r.status === "idle" && (r.statusUpdatedAt ?? 0) > sentAt + 1e3) break;
  }
  removeMessage(dir);
  return 0;
}
async function dshWatch(dir) {
  const { sessionId, sentAt } = JSON.parse(readFileSync4(join7(dir, "watch.json"), "utf8"));
  const deadline = sentAt + 24 * 3600 * 1e3;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3e3));
    if (dshTurnEnded(sessionId, sentAt)) break;
  }
  removeMessage(dir);
  return 0;
}
async function list(args) {
  const { flags } = parse(args);
  const root = flags["--folder"]?.[0];
  const norm = (p) => {
    const r = resolve3(p).replace(/[\\/]+$/, "");
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  const inFolder = root === void 0 ? () => true : (f) => {
    const a = norm(f), b = norm(root);
    return a === b || a.startsWith(b + sep);
  };
  const limit = flags["--all"] ? 500 : 15;
  const sessions = [...listClaude(limit, inFolder), ...listCodex(limit, inFolder), ...listDsh(limit, inFolder), ...await listAgy(limit, inFolder)];
  if (flags["--json"]) {
    console.log(JSON.stringify(sessions, null, 2));
    return 0;
  }
  for (const s of sessions)
    console.log(`${s.id}  ${s.host.padEnd(11)}  ${s.state.padEnd(5)}  ${(s.lastActive ?? "-").slice(0, 16)}  ${s.name ?? "(untitled)"}  [${s.folder}]`);
  return 0;
}
function self(args) {
  const s = detectSender();
  if (!s.id) return 1;
  const out = { id: s.id, host: s.host, name: s.name };
  console.log(parse(args).flags["--json"] ? JSON.stringify(out) : `${out.id}  ${out.host}  ${out.name}`);
  return 0;
}
async function main(argv) {
  const [cmd, ...args] = argv;
  try {
    if (cmd === "_codex-run") return await codexRun(args[0]);
    if (cmd === "_claude-run") return await claudeRun(args[0]);
    if (cmd === "_claude-watch") return await claudeWatch(args[0]);
    if (cmd === "_dsh-watch") return await dshWatch(args[0]);
    if (cmd === "_agy-run") return await agyRun(args[0]);
    sweep();
    noteAgyShell();
    if (cmd === "list") return await list(args);
    if (cmd === "self") return self(args);
    if (cmd === "send") return await send(args);
    console.log(usage);
    return cmd ? 2 : 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}
var usage, hostLabel, binPath, isImage;
var init_cli = __esm({
  "vendor/cross-agent/src/cli.ts"() {
    "use strict";
    init_agy();
    init_claude();
    init_codex();
    init_dsh();
    init_sender();
    init_store();
    usage = `cross-agent: send a message into another Agent session on this machine.

  cross-agent list [--folder <path>] [--all] [--json]
      Running Claude Code sessions, then recent stopped ones, Codex threads, DeepSeek Harness sessions
      and Antigravity conversations:
      id, host, state, last active, name, folder.
      --folder keeps the sessions working in that folder or below it.

  cross-agent send <session id> [--file <path>]... [--from-name <name> | --as <name>] [--reply <line> | --no-reply] <text>
      Delivers <text> into that one session's conversation; an idle session starts a turn on it.
      Use - as <text> to read it from stdin. A unique id prefix is enough.
      The sender is the session that runs the command; --from-name renames it, --as <name> sends as
      a program of that name instead, with no session.
      The message ends with a line saying how to answer through cross-agent; --reply replaces it, --no-reply leaves it out.

  cross-agent self [--json]
      The session this command runs in: id, host, name. Exits 1 outside any session.`;
    hostLabel = { "claude-code": "Claude Code", codex: "Codex", dsh: "DeepSeek Harness", agy: "Antigravity" };
    binPath = fileURLToPath2(new URL("./cross-agent.mjs", import.meta.url));
    isImage = (f) => /\.(png|jpe?g|gif|webp)$/i.test(f);
  }
});

// src/cli/cross-agent-entry.mjs
process.removeAllListeners("warning");
process.on("warning", (warning) => {
  if (warning.name !== "ExperimentalWarning") console.warn(warning);
});
var { main: main2 } = await Promise.resolve().then(() => (init_cli(), cli_exports));
process.exitCode = await main2(process.argv.slice(2));
