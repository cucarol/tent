import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { LiveSession, SessionRef } from "../core/sessions/sessions.js";

export const CROSS_AGENT_MISSING =
  "cross-agent is not installed, so comments and explain requests cannot be sent; install the plugin cross-agent@cucai.";

/** TENT_CROSS_AGENT names the script, or is empty for none; else the entry cross-agent records, else PATH. */
export function locateCrossAgent(env = process.env, home = homedir()): string | null {
  const given = env.TENT_CROSS_AGENT;
  if (given !== undefined) return given && existsSync(given) ? given : null;
  try {
    const { script } = JSON.parse(
      readFileSync(path.join(home, ".cross-agent", "entry.json"), "utf8"),
    ) as { script?: unknown };
    if (typeof script === "string" && existsSync(script)) return script;
  } catch {}
  for (const dir of (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean)) {
    if (existsSync(path.join(dir, "cross-agent.mjs"))) return path.join(dir, "cross-agent.mjs");
    const npm = path.join(dir, "node_modules", "cross-agent", "bin", "cross-agent.mjs");
    if (existsSync(path.join(dir, "cross-agent.cmd")) && existsSync(npm)) return npm;
    const link = path.join(dir, "cross-agent");
    if (existsSync(link)) {
      try {
        const real = realpathSync(link);
        if (real.endsWith(".mjs")) return real;
      } catch {}
    }
  }
  return null;
}

// cross-agent runs its TypeScript directly, which needs Node 24 or later.
function nodeFor() {
  return Number(process.versions.node.split(".")[0]) >= 24 && !process.versions.electron
    ? process.execPath
    : "node";
}

type Run = { code: number; out: string; err: string };

function run(script: string, args: string[], input = "", signal?: AbortSignal): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(nodeFor(), [script, ...args], {
      signal,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", (error) => resolve({ code: -1, out, err: error.message }));
    child.on("close", (code) => resolve({ code: code ?? -1, out, err }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** Why a send failed, as the page names it to the user; the raw text stays as the detail. */
export type NotSent =
  | "no-session"
  | "claude-missing"
  | "claude-signed-out"
  | "no-dsh"
  | "no-inbox"
  | "no-cross-agent"
  | "stopped"
  | "no-recipient"
  | "other";

const KNOWN: [RegExp, NotSent][] = [
  [/^No session /, "no-session"],
  [/Claude CLI is not logged in/, "claude-signed-out"],
  [/Claude CLI is not installed/, "claude-missing"],
  [/^No (DeepSeek Harness|DSH) host/, "no-dsh"],
  [/has no inbox/, "no-inbox"],
];

export function notSent(detail: string): NotSent {
  return KNOWN.find(([pattern]) => pattern.test(detail))?.[1] ?? "other";
}

export function crossAgent(script = locateCrossAgent()) {
  return {
    installed: script !== null,
    async list(folder: string, signal?: AbortSignal): Promise<LiveSession[] | null> {
      if (!script) return null;
      const { code, out } = await run(script, ["list", "--folder", folder, "--json"], "", signal);
      if (code !== 0) return null;
      try {
        return JSON.parse(out) as LiveSession[];
      } catch {
        return null;
      }
    },
    async send(
      to: SessionRef,
      text: string,
      files: readonly string[] = [],
    ): Promise<
      { delivered: true; detail: string } | { delivered: false; reason: NotSent; detail: string }
    > {
      if (!script)
        return { delivered: false, reason: "no-cross-agent", detail: CROSS_AGENT_MISSING };
      const args = ["send", to.id, "--as", "Tent", "--no-reply"];
      for (const file of files) args.push("--file", file);
      const { code, out, err } = await run(script, [...args, "-"], text);
      if (code === 0) return { delivered: true, detail: oneLine(out) };
      const detail = oneLine(err || out) || "cross-agent exited with " + code;
      return { delivered: false, reason: notSent(detail), detail };
    },
  };
}

export type CrossAgent = ReturnType<typeof crossAgent>;
