import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { runHookCommand } from "../src/cli/hook.js";
import { formatCommentPackage } from "../src/fs/comment-delivery.js";
import { commentMail } from "../src/fs/comment-mail.js";
import { crossAgent, crossAgentScript, notSent } from "../src/fs/cross-agent.js";
import type { SessionRef } from "../src/core/sessions/sessions.js";
import { graphFixture } from "./graph-fixture.js";

const top = "node-top000";
const child = "node-cmt001";
const spec = fs.readFile("docs/SPEC.md", "utf8");
const fake = path.resolve("test/fixtures/fake-cross-agent.mjs");
const codex: SessionRef = { host: "codex", id: "thread-a" };
const claude: SessionRef = { host: "claude-code", id: "session-b" };

async function specBlock(firstLine: string) {
  const blocks = [...(await spec).replaceAll("\r\n", "\n").matchAll(/```text\n([\s\S]*?)\n```/g)];
  const block = blocks.find(([, body]) => body!.startsWith(firstLine))?.[1];
  assert.ok(block, firstLine);
  return block;
}

async function expectedComments(...comments: string[]) {
  return (await specBlock("The user left these comments on the graph:")).replace(
    "<comment>\n\n<comment>",
    comments.join("\n\n"),
  );
}

function recorder(fail = new Set<string>()) {
  const sent: { to: SessionRef; text: string; files: readonly string[] }[] = [];
  return {
    sent,
    async send(to: SessionRef, text: string, files: readonly string[] = []) {
      sent.push({ to, text, files });
      return fail.has(to.id)
        ? {
            delivered: false as const,
            reason: "no-session" as const,
            detail: `No session ${to.id}.`,
          }
        : { delivered: true as const, detail: "Sent." };
    },
  };
}

function hook(workspace: string, sub: "start" | "stop") {
  return runHookCommand(sub, ["--host", "codex"], {
    packageRoot: process.cwd(),
    stdin: JSON.stringify({
      hook_event_name: sub === "start" ? "SessionStart" : "Stop",
      cwd: workspace,
      session_id: "thread-a",
    }),
  });
}

test("one package per recipient carries the SPEC block and the comments' pictures", async (t) => {
  const f = await graphFixture(t);
  await f.node("Top/Part/Part.md", { id: child, type: "output" });
  const agent = recorder();
  const mail = commentMail(f.systemRoot, {
    send: agent.send,
    format: (comments) => formatCommentPackage(f.systemRoot, comments),
  });
  const png = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
      "1f15c4890000000d49444154789c636000000000050001a5f645400000000049454e44ae426082",
    "hex",
  );
  await mail.postBatch([
    { input: { node: child, quote: "one\r\ntwo", text: "Fix this." }, to: codex },
    { input: { node: top, quote: null, text: "Ask Claude." }, to: claude },
    {
      input: { node: top, quote: null, text: "Keep this goal." },
      options: { attachments: [{ bytes: png, extension: "png" }] },
      to: codex,
    },
  ]);
  await mail.settled();
  assert.deepEqual(agent.sent.map(({ to }) => to.id).sort(), ["session-b", "thread-a"]);
  const first = agent.sent.find(({ to }) => to.id === "thread-a");
  assert.equal(first!.files.length, 1);
  assert.equal(
    first!.text,
    await expectedComments(
      "On Part (output): " +
        path.join(f.systemRoot, "Top", "Part", "Part.md") +
        "\n> one\n> two\nFix this.",
      "On Top (goal): " +
        path.join(f.systemRoot, "Top", "Top.md") +
        `\n> ${first!.files[0]}: a picture the user attached\nKeep this goal.`,
    ),
  );
  assert.deepEqual(
    (await mail.waiting()).comments.map(({ delivery }) => delivery.state),
    ["delivered", "delivered", "delivered"],
  );
});

test("a delivered comment shows until the user has seen it", async (t) => {
  const f = await graphFixture(t);
  let watched = false;
  const mail = commentMail(f.systemRoot, {
    send: recorder().send,
    format: async () => "",
    watched: () => watched,
  });
  const delivered = async () =>
    (await mail.waiting()).comments
      .filter(({ delivery }) => delivery.state === "delivered")
      .map(({ text }) => text);
  const [closed] = await mail.postBatch([
    { input: { node: top, quote: null, text: "While closed." }, to: codex },
  ]);
  await mail.settled();
  watched = true;
  await mail.postBatch([{ input: { node: top, quote: null, text: "While open." }, to: codex }]);
  await mail.settled();
  assert.deepEqual(await delivered(), ["While closed.", "While open."]);
  await mail.opened();
  assert.deepEqual(await delivered(), ["While closed."]);
  await mail.opened();
  assert.deepEqual(await delivered(), []);
  await mail.postBatch([{ input: { node: top, quote: null, text: "Closed panel." }, to: codex }]);
  await mail.settled();
  await mail.dismiss([closed!.id]);
  assert.deepEqual(await delivered(), ["Closed panel."]);
  await mail.dismiss((await mail.waiting()).comments.map(({ id }) => id));
  assert.deepEqual(await delivered(), []);
});

test("cross-agent's failures reach the page as a reason it can name", () => {
  assert.equal(notSent("No session gone-1. Run: cross-agent list --all"), "no-session");
  assert.equal(
    notSent(
      "Claude Code session s-1 is not running and the Claude CLI is not logged in, so the message was not delivered.",
    ),
    "claude-signed-out",
  );
  assert.equal(
    notSent(
      "Claude Code session s-1 is not running and the Claude CLI is not installed, so the message was not delivered.",
    ),
    "claude-missing",
  );
  assert.equal(
    notSent(
      "No DeepSeek Harness host with the cross-agent plugin is running, so the session cannot be reached. Start DeepSeek Harness, then send again.",
    ),
    "no-dsh",
  );
  assert.equal(notSent("No DSH host took the message (busy)."), "no-dsh");
  assert.equal(
    notSent(
      "Claude Code session s-1 has no inbox right now, so the message was not delivered. Run: cross-agent list",
    ),
    "no-inbox",
  );
  assert.equal(notSent("Not delivered to Codex a (t-1): rate limited. Log: x"), "other");
});

test("a comment that cannot be delivered keeps the reason and can go to another session", async (t) => {
  const f = await graphFixture(t);
  const gone: SessionRef = { host: "codex", id: "gone" };
  const agent = recorder(new Set(["gone"]));
  const mail = commentMail(f.systemRoot, {
    send: agent.send,
    format: (comments) => formatCommentPackage(f.systemRoot, comments),
  });
  const [comment] = await mail.postBatch([
    { input: { node: top, quote: null, text: "Where did this go?" }, to: gone },
    { input: { node: top, quote: null, text: "Nobody to ask." }, to: null },
  ]);
  await mail.settled();
  const waiting = (await mail.waiting()).comments;
  assert.deepEqual(
    waiting.map(({ text, to, delivery }) => ({
      text,
      to,
      state: delivery.state,
      reason: "reason" in delivery ? delivery.reason : null,
    })),
    [
      { text: "Where did this go?", to: "codex:gone", state: "failed", reason: "no-session" },
      { text: "Nobody to ask.", to: null, state: "failed", reason: "no-recipient" },
    ],
  );
  assert.equal(await mail.resend([comment!.id], codex), 1);
  await mail.settled();
  assert.deepEqual(
    agent.sent.map(({ to }) => to.id),
    ["gone", "thread-a"],
  );
  assert.deepEqual(
    (await mail.waiting()).comments.map(({ text, delivery }) => [text, delivery.state]),
    [
      ["Where did this go?", "delivered"],
      ["Nobody to ask.", "failed"],
    ],
  );
  assert.equal(await mail.withdraw(waiting[1]!.id), true);
  assert.deepEqual(
    (await mail.waiting()).comments.map(({ text }) => text),
    ["Where did this go?"],
  );
});

test("an explain request goes to its session and reports its delivery on the turn", async (t) => {
  const f = await graphFixture(t);
  const agent = recorder(new Set(["gone"]));
  const mail = commentMail(f.systemRoot, { send: agent.send, format: async () => "" });
  await mail.ask({ turn: "turn-1", text: "The user asks what this turn did: turn-1" }, codex);
  await mail.ask(
    { turn: "turn-2", text: "The user asks what this turn did: turn-2" },
    {
      host: "codex",
      id: "gone",
    },
  );
  await mail.settled();
  const { requests } = await mail.waiting();
  assert.equal(requests.get("turn-1")?.delivery.state, "delivered");
  assert.equal(requests.get("turn-2")?.delivery.state, "failed");
  assert.equal(agent.sent[0]!.text, "The user asks what this turn did: turn-1");
});

test("a send the server did not finish is not delivered when the page opens again", async (t) => {
  const f = await graphFixture(t);
  const mail = commentMail(f.systemRoot, {
    send: () => new Promise(() => {}),
    format: async () => "",
  });
  await mail.postBatch([{ input: { node: top, quote: null, text: "Cut off." }, to: codex }]);
  const reopened = commentMail(f.systemRoot, { send: recorder().send, format: async () => "" });
  await reopened.open();
  const [comment] = (await reopened.waiting()).comments;
  assert.equal(comment?.delivery.state, "failed");
  assert.equal(comment?.delivery.state === "failed" && comment.delivery.reason, "stopped");
});

test("cross-agent gets the text on stdin, the files and Tent as the sender", async (t) => {
  const f = await graphFixture(t, false);
  const log = path.join(f.workspace, "calls.jsonl");
  const attachment = await f.projectFile("picture.png", "png");
  process.env.FAKE_CROSS_AGENT_LOG = log;
  t.after(() => delete process.env.FAKE_CROSS_AGENT_LOG);
  const agent = crossAgent(fake);
  assert.deepEqual(await agent.send(codex, "Hello.", [attachment]), {
    delivered: true,
    detail: "Sent to thread-a: it starts a turn on it now.",
  });
  assert.deepEqual(await agent.send({ host: "codex", id: "gone-1" }, "Hello."), {
    delivered: false,
    reason: "no-session",
    detail: "No session gone-1. Run: cross-agent list --all",
  });
  const [call] = (await fs.readFile(log, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(call, {
    command: "send",
    args: ["thread-a", "--as", "Tent", "--no-reply", "--file", attachment, "-"],
    input: "Hello.",
  });
});

test("Tent runs the cross-agent built beside it, or the one TENT_CROSS_AGENT names", () => {
  assert.equal(crossAgentScript({ TENT_CROSS_AGENT: fake }), fake);
  assert.equal(crossAgentScript({}), path.resolve("cross-agent.mjs"));
});

test("Start and Stop carry no comments", async (t) => {
  const f = await graphFixture(t);
  const mail = commentMail(f.systemRoot, { send: recorder().send, format: async () => "" });
  await mail.postBatch([{ input: { node: top, quote: null, text: "Not for hooks." }, to: null }]);
  const intro = (await specBlock("This project keeps its context in Tent"))
    .replace("<root>/.tent/", f.systemRoot + path.sep)
    .replace("<name>", "Top")
    .replace("<absolute path>", path.join(f.systemRoot, "Top", "Top.md"));
  const start = await hook(f.workspace, "start");
  assert.equal(start.exitCode, 0, start.stderr);
  assert.equal(
    JSON.parse(start.stdout).hookSpecificOutput.additionalContext,
    intro.split("\n").slice(0, 3).join("\n"),
  );
  const stop = await hook(f.workspace, "stop");
  assert.equal(stop.exitCode, 0, stop.stderr);
  assert.equal(stop.stdout, "{}\n");
});
