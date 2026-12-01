import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { LiveSession, SessionRef } from "../core/sessions/sessions.js";

declare const __TENT_BUILD_IDENTITY_JSON__: string | undefined;

/** The cross-agent.mjs built beside Tent's own bundle; from source, the one `npm run build` writes at the root. */
export function crossAgentScript(env = process.env): string {
  if (env.TENT_CROSS_AGENT) return env.TENT_CROSS_AGENT;
  const bundled = typeof __TENT_BUILD_IDENTITY_JSON__ !== "undefined";
  return fileURLToPath(
    new URL(bundled ? "./cross-agent.mjs" : "../../cross-agent.mjs", import.meta.url),
  );
}

type Run = { code: number; out: string; err: string };

function run(script: string, args: string[], input = "", signal?: AbortSignal): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      signal,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // Inside an Electron host, its executable runs scripts only as Node.
      env: process.versions.electron ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env,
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

export function crossAgent(script = crossAgentScript()) {
  return {
    async list(folder: string, signal?: AbortSignal): Promise<LiveSession[] | null> {
      const { code, out } = await run(script, ["list", "--folder", folder, "--json"], "", signal);
      if (code !== 0) return null;
      try {
        return JSON.parse(out) as LiveSession[];
      } catch {
        return null;
      }
    },
    /** The agent session this process runs in, as cross-agent tells it from the process tree. */
    async self(): Promise<SessionRef | null> {
      const { code, out } = await run(script, ["self", "--json"]);
      if (code !== 0) return null;
      try {
        const { host, id } = JSON.parse(out) as Partial<SessionRef>;
        return host && id ? { host, id } : null;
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
