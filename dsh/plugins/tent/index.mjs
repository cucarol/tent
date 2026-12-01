import { fileURLToPath } from "node:url";
import { apply as registerSkills } from "@deepseek-ai/dsh-skill-filesystem";
import { prepareStartHook } from "./start-hook.mjs";
import { runTurnHook } from "./turn-hook.mjs";
import { tentSession, tentMessage } from "./session.mjs";
import { registerTentView } from "./view.mjs";
import * as crossAgentInbox from "./cross-agent-dsh.mjs";

export const name = "tent";
export const inject = ["sessions", "skills", "systemPrompt", "tools", "workingDirectory"];

export function apply(ctx) {
  const states = new Map();
  const logger = ctx.logger;
  const report = (error) => logger.warn(error instanceof Error ? error.message : String(error));
  const cwd = (agent) => ctx.workingDirectory.get(agent.session);

  registerSkills(ctx, {
    providerName: "tent",
    includeDefaultRoots: false,
    customSkillDirs: [fileURLToPath(new URL("./skills/", import.meta.url))],
    watch: false,
  });

  async function start(agent, state, signal) {
    const context = await prepareStartHook({
      eventName: "SessionStart",
      cwd: cwd(agent),
      sessionId: tentSession(agent).id,
    });
    if (signal.aborted || states.get(agent.session) !== state) return;
    state.context = context ?? "";
    state.refresh = false;
  }

  ctx.systemPrompt.context({
    name: "tent",
    order: ctx.systemPrompt.getContextOrder("WORKING_DIRECTORY") + 1,
    required: true,
    interpolate: false,
    text: ({ agent }) => states.get(agent?.session)?.context ?? "",
  });

  ctx.on("agent/created", ({ agent }) => {
    if (agent.session.header.origin === "subagent") return;
    states.set(agent.session, { context: "", refresh: true });
  });

  ctx.on("agent/disposed", ({ agent }) => {
    states.delete(agent.session);
  });

  ctx.effect(() => () => states.clear());

  ctx.on("agent/request", async ({ agent, signal }, next) => {
    const config = await next();
    const state = states.get(agent.session);
    if (state?.refresh && !signal.aborted)
      await start(agent, state, signal).catch(report);
    return config;
  });

  ctx.on("session/event", (session, event) => {
    const state = states.get(session);
    if (!state) return;
    if (event.type === "compaction/end" && event.data.error === undefined) state.refresh = true;
    if (event.type === "session/title" && typeof event.data?.title === "string")
      state.title = event.data.title;
    if (event.type === "turn/start") {
      state.turn = { number: event.data.turn, stopped: false, lastMessage: undefined };
    }
    if (event.type === "assistant/message" && state.turn?.number === event.data.turn) {
      const text = event.data.message.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("");
      if (text.trim()) state.turn.lastMessage = text;
    }
    if (event.type === "turn/end") state.turn = undefined;
  });

  ctx.on("agent/turn-stopping", async ({ agent, turn, signal }) => {
    const state = states.get(agent.session);
    const current = state?.turn;
    if (current?.number !== turn) return;
    const { host, id: sessionId } = tentSession(agent);
    try {
      await runTurnHook(
        host,
        {
          eventName: "Stop",
          cwd: cwd(agent),
          sessionId,
          stopHookActive: current.stopped,
          lastMessage: current.lastMessage,
          title: state.title ?? agent.session.header.title ?? null,
        },
        (reason) => {
          signal.throwIfAborted();
          agent.steer(tentMessage(reason));
          return reason;
        },
      );
      current.stopped = true;
    } catch (error) {
      report(error);
    }
  });

  ctx.inject(["webServer", "connection", "sessionQuery"], (webCtx) => {
    registerTentView(webCtx, report);
  });

  ctx.plugin(crossAgentInbox);
}
