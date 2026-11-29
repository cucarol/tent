const action = process.argv[1];
if (process.argv.length !== 2 || !["start", "stop"].includes(action))
  throw new Error("Invalid Tent hook action.");
let raw = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) raw += chunk;
try {
  const input = JSON.parse(raw);
  const event = {
    eventName: input.hook_event_name,
    cwd: input.cwd,
    sessionId: input.session_id,
  };
  if (action === "start") {
    const { runStartHook, writeHookOutput } = await import(
      new URL("../start-hook.mjs", import.meta.url).href
    );
    process.stdout.write(
      await runStartHook(event, (additionalContext) =>
        writeHookOutput(
          JSON.stringify({
            hookSpecificOutput: { hookEventName: "SessionStart", additionalContext },
          }) + "\n",
        ),
      ),
    );
  } else {
    const { runTurnHook, writeHookOutput } = await import(
      new URL("../turn-hook.mjs", import.meta.url).href
    );
    process.stdout.write(
      await runTurnHook(
        "codex",
        {
          ...event,
          stopHookActive: input.stop_hook_active,
          lastMessage:
            typeof input.last_assistant_message === "string"
              ? input.last_assistant_message
              : undefined,
        },
        (reason) => writeHookOutput(JSON.stringify({ decision: "block", reason }) + "\n"),
      ),
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.stdout.write("{}\n");
  process.exitCode = 1;
}
