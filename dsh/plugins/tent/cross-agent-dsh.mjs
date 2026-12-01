// vendor/cross-agent/dsh/index.js
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
var name = "cross-agent";
var inject = ["agents", "tools"];
var DIR = join(homedir(), ".cross-agent", "dsh");
var MAX_LINE = 4 * 1024 * 1024;
var BIN = fileURLToPath(new URL("./cross-agent.mjs", import.meta.url));
var slot = globalThis[/* @__PURE__ */ Symbol.for("cross-agent.dsh-inbox")] ??= { owner: void 0, waiting: [] };
function take(copy) {
  const close = copy.open();
  if (!close) return;
  copy.close = close;
  slot.owner = copy;
}
function leave(copy) {
  const i = slot.waiting.indexOf(copy);
  if (i >= 0) slot.waiting.splice(i, 1);
  if (slot.owner !== copy) return;
  slot.owner = void 0;
  copy.close();
  while (!slot.owner && slot.waiting.length) take(slot.waiting.shift());
}
function runCli(session, args) {
  const env = { ...process.env, DSH_SESSION_ID: session };
  delete env.CLAUDE_CODE_MESSAGING_SOCKET;
  delete env.CODEX_THREAD_ID;
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [BIN, ...args], { env, windowsHide: true, timeout: 12e4, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || stdout || err.message).trim()));
      else resolve(stdout.trim());
    });
  });
}
var str = (description) => ({ type: "string", description });
var textOutput = { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] };
function tools() {
  const caller = (exec) => {
    const session = exec?.agent?.id;
    if (!session) throw new Error("cross-agent: this tool needs the calling agent session");
    return session;
  };
  return [
    {
      name: "cross_agent_list",
      description: "List the Agent sessions on this machine that cross_agent_send can reach: Claude Code sessions, Codex threads and DeepSeek Harness sessions, with id, host, state, last activity, name and working folder.",
      parameters: { type: "object", properties: { folder: str("Optional: keep only sessions working in this folder or below it."), all: { type: "boolean", description: "Include older Codex and DeepSeek Harness sessions." } } },
      output: textOutput,
      execute: (a, exec) => runCli(caller(exec), ["list", ...a.folder ? ["--folder", a.folder] : [], ...a.all ? ["--all"] : []])
    },
    {
      name: "cross_agent_send",
      description: "Send a message, with files if needed, into one other Agent session on this machine, where an idle session starts a turn on it and a busy one reads it at its next step. The message names you as its sender and says how to answer you.",
      parameters: {
        type: "object",
        properties: {
          to: str("The receiving session id from cross_agent_list; a unique prefix is enough."),
          text: str("The message."),
          files: { type: "array", items: { type: "string" }, description: "Optional: absolute paths of files to attach; the receiver gets copies." },
          reply: str("Optional: the line that ends the message, telling the receiver how to answer, in place of the default one."),
          noReply: { type: "boolean", description: "End the message without any line on how to answer." }
        },
        required: ["to", "text"]
      },
      output: textOutput,
      execute: (a, exec) => runCli(caller(exec), [
        "send",
        a.to,
        ...(a.files ?? []).flatMap((f) => ["--file", f]),
        ...a.noReply ? ["--no-reply"] : a.reply ? ["--reply", a.reply] : [],
        a.text
      ])
    }
  ];
}
function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}
function userMessage(text) {
  return deepFreeze({ role: "user", content: [{ type: "text", text }], source: { kind: "cross-agent" }, id: randomUUID() });
}
function apply(ctx) {
  const warn = (msg) => {
    try {
      ctx.logger?.warn ? ctx.logger.warn(msg) : console.warn(msg);
    } catch {
    }
  };
  const service = (key) => {
    try {
      return ctx.get(key);
    } catch {
      return void 0;
    }
  };
  async function deliver(sessionId, text) {
    let agent = ctx.agents.get(sessionId);
    let how = "live";
    if (!agent) {
      const controller = service("sessionController");
      if (!controller) return { ok: false, code: "host/no-resume", error: "this DSH host runs only the sessions open in it" };
      const found = await controller.resolveAgent(sessionId);
      if (!found || "error" in found) {
        const e = found?.error;
        return { ok: false, code: e?.code ?? "session/not-found", error: e?.message ?? `session ${sessionId} not found` };
      }
      agent = found.agent;
      how = "resumed";
    }
    const busy = agent.status === "running";
    agent.steer(userMessage(text));
    return { ok: true, how: busy ? "busy" : how };
  }
  function open() {
    const undo = [];
    const close = () => {
      for (const fn of undo.splice(0).reverse()) {
        try {
          fn();
        } catch {
        }
      }
    };
    try {
      for (const tool of tools()) undo.push(ctx.tools.register(tool));
      undo.push(ctx.effect(inbox));
      return close;
    } catch (err) {
      close();
      warn(`cross-agent: this copy's inbox stays off: ${err?.message ?? err}`);
      return void 0;
    }
  }
  const copy = { open };
  ctx.effect(() => {
    if (slot.owner) slot.waiting.push(copy);
    else take(copy);
    return () => leave(copy);
  });
  function inbox() {
    const token = randomBytes(32).toString("base64url");
    const name2 = `${process.pid}-${randomBytes(6).toString("hex")}`;
    const pipe = process.platform === "win32" ? `\\\\.\\pipe\\cross-agent-dsh-${name2}` : join(DIR, `${name2}.sock`);
    const record = join(DIR, `${process.pid}.json`);
    const server = createServer((sock) => {
      let buf = "";
      let taken = false;
      const answer = (reply) => {
        taken = true;
        try {
          sock.end(JSON.stringify(reply) + "\n");
        } catch {
        }
      };
      sock.on("error", () => {
      });
      sock.on("data", (chunk) => {
        if (taken) return;
        buf += chunk;
        if (buf.length > MAX_LINE) return answer({ ok: false, code: "request/too-large", error: "message too large" });
        const nl = buf.indexOf("\n");
        if (nl < 0) return;
        taken = true;
        let req;
        try {
          req = JSON.parse(buf.slice(0, nl));
        } catch {
          return answer({ ok: false, code: "request/invalid", error: "not JSON" });
        }
        if (req.token !== token) return answer({ ok: false, code: "request/unauthorized", error: "wrong token" });
        if (typeof req.session !== "string" || typeof req.text !== "string")
          return answer({ ok: false, code: "request/invalid", error: "session and text are required" });
        deliver(req.session, req.text).then(answer).catch((err) => answer({ ok: false, code: "host/failed", error: String(err?.message ?? err) }));
      });
    });
    server.on("error", (err) => warn(`cross-agent: inbox failed: ${err?.message ?? err}`));
    try {
      mkdirSync(DIR, { recursive: true, mode: 448 });
    } catch (err) {
      warn(`cross-agent: could not create ${DIR}: ${err?.message ?? err}`);
    }
    let closed = false;
    server.listen(pipe, () => {
      if (closed) return;
      try {
        writeFileSync(`${record}.tmp`, JSON.stringify({ pid: process.pid, pipe, token, startedAt: Date.now() }), { mode: 384 });
        renameSync(`${record}.tmp`, record);
      } catch (err) {
        warn(`cross-agent: could not write ${record}: ${err?.message ?? err}`);
      }
    });
    return () => {
      closed = true;
      try {
        server.close();
        rmSync(record, { force: true });
        if (process.platform !== "win32") rmSync(pipe, { force: true });
      } catch {
      }
    };
  }
}
export {
  apply,
  inject,
  name
};
