// Stands in for cross-agent: logs each send to FAKE_CROSS_AGENT_LOG and answers from the environment.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

const [command, ...args] = process.argv.slice(2);
const input = args.at(-1) === "-" ? readFileSync(0, "utf8") : "";
if (process.env.FAKE_CROSS_AGENT_LOG && command === "send")
  appendFileSync(process.env.FAKE_CROSS_AGENT_LOG, JSON.stringify({ command, args, input }) + "\n");
if (command === "list") console.log(process.env.FAKE_CROSS_AGENT_LIST ?? "[]");
else if (command === "self") {
  if (!process.env.FAKE_CROSS_AGENT_SELF) process.exit(1);
  console.log(process.env.FAKE_CROSS_AGENT_SELF);
} else if (command === "send") {
  // A test holds the answer while FAKE_CROSS_AGENT_HOLD names a file that exists.
  const hold = process.env.FAKE_CROSS_AGENT_HOLD;
  while (hold && existsSync(hold)) await setTimeout(20);
  if (args[0].startsWith("gone")) {
    console.error(`No session ${args[0]}. Run: cross-agent list --all`);
    process.exit(1);
  }
  console.log(`Sent to ${args[0]}: it starts a turn on it now.`);
}
