import { parseArgs } from "node:util";
import { cliErrorText, unknownCommandError } from "./error-text.js";
export const hookHelp = `Usage: tent hook start --host codex|claude-code
       tent hook stop --host codex|claude-code

Run by the host's hooks with the hook's JSON on stdin, not by hand.
`;
export async function runHookCommand(
  sub: string,
  args: string[],
  options: { packageRoot: string; stdin?: string; emit?: (output: string) => Promise<string> },
) {
  const silent = { exitCode: 0, stdout: sub === "start" ? "" : "{}\n", stderr: "" };
  try {
    if (["help", "--help", "-h"].includes(sub)) return { ...silent, stdout: hookHelp };
    if (sub !== "start" && sub !== "stop")
      throw unknownCommandError("tent hook", sub, ["start", "stop"]);
    const { values } = parseArgs({
      args,
      options: {
        host: { type: "string" },
        workspace: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help) return { ...silent, stdout: hookHelp };
    if (values.host !== "codex" && values.host !== "claude-code")
      throw new Error("Hook host must be codex or claude-code");
    let raw = options.stdin;
    if (raw === undefined) {
      raw = "";
      if (!process.stdin.isTTY) {
        process.stdin.setEncoding("utf8");
        for await (const chunk of process.stdin) raw += chunk;
      }
    }
    const input = JSON.parse(raw || "{}");
    const event = {
      eventName: input.hook_event_name,
      cwd: values.workspace ?? input.cwd,
      sessionId: input.session_id,
    };
    const emit = options.emit ?? ((output: string) => output);
    if (sub === "start") {
      const { runStartHook } = await import("./start-hook.js");
      return {
        ...silent,
        stdout: await runStartHook(event, (additionalContext) =>
          emit(
            JSON.stringify({
              hookSpecificOutput: { hookEventName: "SessionStart", additionalContext },
            }) + "\n",
          ),
        ),
      };
    }
    const { runTurnHook } = await import("./turn-hook.js");
    return {
      ...silent,
      stdout: await runTurnHook(
        values.host,
        {
          ...event,
          workspace: values.workspace,
          stopHookActive: input.stop_hook_active,
          lastMessage:
            typeof input.last_assistant_message === "string"
              ? input.last_assistant_message
              : undefined,
        },
        (reason) => emit(JSON.stringify({ decision: "block", reason }) + "\n"),
      ),
    };
  } catch (error) {
    return { ...silent, exitCode: 1, stderr: cliErrorText(error, "tent hook") + "\n" };
  }
}
