import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { get } from "node:http";
import { createServer, Server } from "node:net";
import { once } from "node:events";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { runExplainCommand } from "../src/cli/explain-command.js";
import { runTurnHook } from "../src/cli/turn-hook.js";
import { serveView } from "../src/cli/view-server.js";
import { workspaceRootInCheckout } from "../src/cli/workspace-path.js";
import { exportGraph } from "../src/fs/graph-export.js";
import { graphFixture } from "./graph-fixture.js";
import { fakeCrossAgent } from "./scratch.js";

const id = "node-chld01";
const liveSession = "thread-live";

type Send = { to: string; files: string[]; text: string };

async function setup(
  t: Parameters<typeof graphFixture>[0],
  prepare?: (fixture: Awaited<ReturnType<typeof graphFixture>>) => Promise<void>,
) {
  const f = await graphFixture(t);
  await fs.mkdir(path.join(f.systemRoot, "temp"), { recursive: true });
  const log = path.join(f.systemRoot, "temp", "cross-agent.jsonl");
  const held = path.join(f.systemRoot, "temp", "cross-agent.hold");
  fakeCrossAgent(t, {
    FAKE_CROSS_AGENT_LOG: log,
    FAKE_CROSS_AGENT_HOLD: held,
    FAKE_CROSS_AGENT_LIST: JSON.stringify([
      { id: liveSession, host: "codex", name: "Live name", state: "busy", native: {} },
    ]),
  });
  const sends = (): Send[] => {
    let raw = "";
    try {
      raw = readFileSync(log, "utf8");
    } catch {}
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const { args, input } = JSON.parse(line) as { args: string[]; input: string };
        const files = args.flatMap((arg, i) => (args[i - 1] === "--file" ? [arg] : []));
        return { to: args[0]!, files, text: input };
      });
  };
  let seen = 0;
  const nextSend = async () => {
    for (let i = 0; i < 500; i++) {
      const all = sends();
      if (all.length > seen) return all[seen++]!;
      await delay(20);
    }
    throw new Error("cross-agent was not asked to send");
  };
  const assets = path.join(f.workspace, "assets");
  await f.projectFile("assets/index.html", "<p>Page fixture</p>");
  await f.projectFile("assets/app.js", "console.log('hello')");
  await prepare?.(f);
  const opened: string[] = [];
  const errors: unknown[] = [];
  const view = await serveView({
    ...f,
    workspaceRoot: f.workspace,
    assets,
    open: async (file) => {
      opened.push(file);
    },
    reportError: (error) => errors.push(error),
  });
  const request = (relative: string, init?: RequestInit) =>
    fetch(new URL(relative, view.address), init);
  const settle = async () => {
    for (let i = 0; i < 500; i++) {
      const graph = await (await request("api/graph")).json();
      if (
        !graph.comments.some((c: { delivery: { state: string } }) => c.delivery.state === "sending")
      )
        return;
      await delay(20);
    }
    throw new Error("a comment is still being sent");
  };
  return {
    ...f,
    view,
    request,
    opened,
    errors,
    sends,
    nextSend,
    settle,
    hold: () => writeFileSync(held, ""),
    release: () => rmSync(held),
  };
}

async function events(response: Response) {
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const reader = response.body!.getReader();
  const decode = new TextDecoder();
  let pending = "";
  return {
    async next() {
      for (;;) {
        const split = pending.indexOf("\n\n");
        if (split >= 0) {
          const block = pending.slice(0, split);
          pending = pending.slice(split + 2);
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (data !== undefined) {
            const value = JSON.parse(data);
            if ("problems" in value) assert.match(block, /^event: problems$/m);
            if ("comments" in value) assert.match(block, /^event: comments$/m);
            if ("turns" in value) assert.match(block, /^event: turns$/m);
            if ("nodes" in value) {
              assert.match(block, /^event: touch$/m);
              assert.doesNotMatch(block, /^id:/m);
            }
            return value;
          }
        } else {
          const next = await reader.read();
          assert.equal(next.done, false, "SSE ended before an update arrived");
          pending += decode.decode(next.value, { stream: true });
        }
      }
    },
    close: () => reader.cancel(),
  };
}

async function readJson(response: Response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /application\/json; charset=utf-8/);
  return response.json();
}

test("view streams anonymous touches only for its checkout and never replays them", async (t) => {
  const f = await graphFixture(t);
  const top = "node-top000";
  const exact = "node-exact0";
  const prefix = "node-pref00";
  const broad = "node-broad0";
  const ignored = "node-ignor0";
  await f.node("Top/Top.md", { id: top, type: "goal" }, "Before.\n");
  await f.node("Top/Section/Section.md", {
    id: exact,
    type: "output",
    files: ["docs/guide.md#Intro"],
  });
  await f.node("Top/Prefix/Prefix.md", { id: prefix, type: "output", files: ["docs/gen-*"] });
  await f.node("Top/Docs/Docs.md", { id: broad, type: "output", files: ["docs/"] });
  await f.node("Top/Build/Build.md", { id: ignored, type: "output", files: ["build/"] });
  await f.projectFile(".gitignore", "/build/\n");
  await f.projectFile("docs/guide.md", "# Intro\nOriginal.\n");
  await f.projectFile("docs/gen-a.txt", "Original.\n");
  await f.projectFile("docs/gen-b.txt", "Original.\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", f.workspace, ...args], { windowsHide: true, stdio: "pipe" });
  git("add", ".gitignore", "docs");
  git("-c", "user.name=Tent", "-c", "user.email=tent@example.test", "commit", "-qm", "fixture");
  const linked = path.join(f.workspace, "linked");
  git("worktree", "add", "--detach", "--quiet", linked);
  const checkoutWorkspaceRoot = await workspaceRootInCheckout(
    f.workspace,
    path.join(linked, "docs"),
  );
  assert.equal(checkoutWorkspaceRoot, linked);
  const errors: unknown[] = [];
  const view = await serveView({
    ...f,
    workspaceRoot: f.workspace,
    checkoutWorkspaceRoot,
    assets: path.join(f.workspace, "assets"),
    reportError: (error) => errors.push(error),
  });
  const get = (route: string, init?: RequestInit) => fetch(new URL(route, view.address), init);
  const readTouches = async (stream: Awaited<ReturnType<typeof events>>, node?: string) => {
    for (;;) {
      const update = await stream.next();
      if ("nodes" in update && (node === undefined || update.nodes.includes(node))) return update;
    }
  };
  let stream: Awaited<ReturnType<typeof events>> | undefined;
  try {
    const start = await readJson(await get("api/graph"));
    stream = await events(await get("api/events", { signal: AbortSignal.timeout(10_000) }));
    const first = readTouches(stream);
    await f.projectFile("docs/gen-a.txt", "Wrong checkout.\n");
    await fs.mkdir(path.join(linked, "build"));
    await fs.writeFile(path.join(linked, "build", "generated.txt"), "Ignored.\n");
    assert.equal(await Promise.race([first.then(() => true), delay(550, false)]), false);

    await Promise.all([
      fs.writeFile(path.join(linked, "docs", "gen-a.txt"), "First.\n"),
      fs.writeFile(path.join(linked, "docs", "gen-b.txt"), "Second.\n"),
    ]);
    assert.deepEqual(await first, { nodes: [prefix] });
    const section = readTouches(stream, exact);
    await fs.writeFile(
      path.join(linked, "docs", "guide.md"),
      "# Intro\nOriginal.\n# Other\nEdit.\n",
    );
    assert.equal((await section).nodes.includes(broad), false);
    const document = readTouches(stream, top);
    await f.node("Top/Top.md", { id: top, type: "goal" }, "After.\n");
    assert.ok((await document).nodes.includes(top));
    // A save can generate several OS notifications. Let that live batch settle before reconnecting.
    await delay(450);
    await stream.close();

    stream = await events(
      await get("api/events", {
        headers: { "Last-Event-ID": start.event },
        signal: AbortSignal.timeout(10_000),
      }),
    );
    const replayed = await stream.next();
    assert.equal(replayed.changes[0].id, top);
    const next = readTouches(stream);
    assert.equal(await Promise.race([next.then(() => true), delay(550, false)]), false);
    await fs.writeFile(path.join(linked, "docs", "other.txt"), "New untracked file.\n");
    assert.deepEqual(await next, { nodes: [broad] });
    assert.deepEqual(errors, []);
  } finally {
    await stream?.close().catch(() => {});
    await view.close();
  }
});

test("view streams recorded turns, names their sessions and sends an explanation to the turn's session", async (t) => {
  const f = await setup(t, async (fixture) => {
    await fixture.node("Top/Edit/Edit.md", {
      id: "node-edit00",
      type: "output",
      files: ["edited.txt"],
    });
  });
  let stream: Awaited<ReturnType<typeof events>> | undefined;
  try {
    stream = await events(await f.request("api/events", { signal: AbortSignal.timeout(15_000) }));
    const nextTurns = async () => {
      for (;;) {
        const update = await stream!.next();
        if ("turns" in update) return update.turns;
      }
    };
    const stop = (sessionId: string, lastMessage?: string, title?: string) =>
      runTurnHook(
        "codex",
        { eventName: "Stop", cwd: f.workspace, sessionId, lastMessage, title },
        String,
      );
    const list = async () => readJson(await f.request("api/turns"));
    const ask = (turn: string, body?: object) =>
      f.request("api/turn/" + turn + "/ask", {
        method: "POST",
        ...(body
          ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
          : {}),
      });
    const detail = async (turn: string) => readJson(await f.request("api/turn/" + turn));
    assert.equal((await ask("missing")).status, 404);
    assert.equal((await f.request("api/turn/missing")).status, 404);
    assert.deepEqual(await list(), []);

    await stop(liveSession, undefined, "Title at that turn");
    const initial = await nextTurns();
    const [named] = initial;
    assert.deepEqual(await list(), initial);
    assert.equal(named.host, "codex");
    assert.equal(named.session, liveSession);
    assert.equal(named.title, "Title at that turn");
    assert.equal(named.request, null);
    const graph = await readJson(await f.request("api/graph"));
    assert.deepEqual(graph.sessions, [
      {
        key: "codex:" + liveSession,
        host: "codex",
        id: liveSession,
        name: "Live name",
        running: true,
        latestTurn: { id: named.id, time: named.time },
      },
    ]);

    f.hold();
    assert.equal((await ask(named.id)).status, 201);
    assert.equal((await nextTurns())[0].request.delivery.state, "sending");
    f.release();
    const asked = await f.nextSend();
    assert.equal(asked.to, liveSession);
    assert.match(asked.text, new RegExp("^The user asks what this turn did: " + named.id));
    assert.match(asked.text, /`tent explain turn-.* --message -`/);
    assert.equal((await nextTurns())[0].request.delivery.state, "delivered");

    for (const markdown of ["First [goal](node-top000).\n", "Revised.\n"]) {
      const result = await runExplainCommand(
        [named.id, "--message", "-", "--workspace", f.workspace],
        markdown,
      );
      assert.equal(result.exitCode, 0, result.stderr);
      assert.equal((await nextTurns())[0].hasExplanation, true);
      assert.equal((await detail(named.id)).explanation, markdown);
    }

    await f.projectFile("edited.txt", "new file");
    await stop("gone-session", "Last words.\n");
    const [gone] = await nextTurns();
    assert.equal(gone.title, null);
    assert.deepEqual(gone.files, [{ path: "edited.txt", nodes: ["node-edit00"] }]);
    assert.equal((await detail(gone.id)).lastMessage, "Last words.\n");
    assert.equal((await ask(gone.id)).status, 201);
    const failed = await f.nextSend();
    assert.ok(failed.text.includes(`${gone.id}, ${gone.time}\n- edited.txt\n`));
    let request;
    do request = (await nextTurns())[0].request;
    while (request.delivery.state === "sending");
    assert.equal(request.delivery.state, "failed");
    assert.equal(request.delivery.reason, "no-session");
    assert.match(request.delivery.detail, /^No session gone-session\./);
    assert.equal((await ask(gone.id, { to: "codex:" + liveSession })).status, 201);
    assert.equal((await f.nextSend()).to, liveSession);
    assert.equal((await ask(gone.id, { to: "not a session" })).status, 400);
    assert.equal((await list()).length, 2);
    assert.deepEqual(f.errors, []);
  } finally {
    await stream?.close().catch(() => {});
    await f.view.close();
  }
});

test("view lists sessions with turns, removes one until it makes a newer turn", async (t) => {
  const g = await setup(t);
  try {
    const stop = (sessionId: string) =>
      runTurnHook("codex", { eventName: "Stop", cwd: g.workspace, sessionId, title: null }, String);
    const sessions = async () => (await readJson(await g.request("api/graph"))).sessions;
    const remove = (key: unknown) =>
      g.request("api/session/remove", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key }),
      });
    await g.projectFile("one.txt", "1");
    await stop("quiet");
    await g.request("api/turns");
    const [quiet] = await sessions();
    assert.deepEqual(
      { key: quiet.key, name: quiet.name, running: quiet.running },
      { key: "codex:quiet", name: null, running: false },
    );
    assert.equal((await remove("nonsense")).status, 400);
    assert.equal((await remove("codex:quiet")).status, 204);
    assert.deepEqual(await sessions(), []);
    const saved = JSON.parse(await fs.readFile(path.join(g.systemRoot, "sessions.json"), "utf8"));
    assert.deepEqual(Object.keys(saved.removed), ["codex:quiet"]);
    await g.projectFile("one.txt", "2");
    await stop("quiet");
    await g.request("api/turns");
    assert.deepEqual(
      (await sessions()).map(({ key }: { key: string }) => key),
      ["codex:quiet"],
    );
    assert.deepEqual(g.errors, []);
  } finally {
    await g.view.close();
  }
});

test("view posts, lists, streams and withdraws user comments it could not deliver", async (t) => {
  const f = await setup(t);
  let stream: Awaited<ReturnType<typeof events>> | undefined;
  try {
    const initial = await readJson(await f.request("api/graph"));
    assert.deepEqual(initial.comments, []);
    stream = await events(await f.request("api/events", { signal: AbortSignal.timeout(15_000) }));
    const nextComments = async () => {
      for (;;) {
        const update = await stream!.next();
        if ("comments" in update) return update.comments;
      }
    };
    const post = (value: object) =>
      f.request("api/comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([value]),
      });
    const input = { node: "node-top000", quote: "Original text", text: "Correct this" };
    assert.equal((await post({ ...input, text: " " })).status, 400);
    assert.equal((await post({ ...input, node: "node-absent" })).status, 404);
    assert.equal((await post({ ...input, to: "nobody" })).status, 400);
    f.hold();
    const saved = await post({ ...input, to: "codex:gone-1" });
    assert.equal(saved.status, 201);
    const [comment] = await saved.json();
    assert.equal(typeof comment.id, "string");
    const sending = {
      id: comment.id,
      ...input,
      to: "codex:gone-1",
      delivery: { state: "sending" },
    };
    assert.deepEqual(comment, sending);
    assert.deepEqual(await nextComments(), [sending]);
    assert.deepEqual((await readJson(await f.request("api/graph"))).comments, [sending]);
    const remove = () => f.request("api/comment/" + comment.id, { method: "DELETE" });
    assert.equal((await remove()).status, 404, "a comment being sent cannot be withdrawn");
    f.release();
    const [failed] = await nextComments();
    assert.equal(failed.delivery.state, "failed");
    assert.equal(failed.delivery.reason, "no-session");
    assert.equal(failed.delivery.detail, "No session gone-1. Run: cross-agent list --all");

    assert.equal((await remove()).status, 204);
    assert.deepEqual(await nextComments(), []);
    assert.equal((await remove()).status, 404);
    const current = await readJson(await f.request("api/graph"));
    assert.deepEqual(current.comments, []);
    assert.equal(current.event, initial.event);
    assert.deepEqual(f.errors, []);
  } finally {
    await stream?.close().catch(() => {});
    await f.view.close();
  }
});

test("a comment that was not delivered can be sent to another session", async (t) => {
  const f = await setup(t);
  try {
    const send = (route: string, value: unknown) =>
      f.request(route, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(value),
      });
    const response = await send("api/comments", [
      { node: "node-top000", quote: null, text: "Try twice.", to: "codex:gone-2" },
    ]);
    const [comment] = await response.json();
    await f.nextSend();
    await f.settle();
    const [failed] = (await readJson(await f.request("api/graph"))).comments;
    assert.equal(failed.delivery.state, "failed");
    assert.equal((await send("api/comments/send", { ids: [comment.id], to: "bad" })).status, 400);
    assert.equal(
      (await send("api/comments/send", { ids: [comment.id], to: "codex:" + liveSession })).status,
      202,
    );
    const again = await f.nextSend();
    assert.equal(again.to, liveSession);
    assert.match(again.text, /Try twice\./);
    await f.settle();
    const delivered = async () =>
      (await readJson(await f.request("api/graph"))).comments.map(
        (one: { delivery: { state: string } }) => one.delivery.state,
      );
    assert.deepEqual(await delivered(), ["delivered"]);
    assert.equal(
      (await send("api/comments/send", { ids: [comment.id], to: "codex:" + liveSession })).status,
      404,
    );
    assert.equal((await send("api/opened", {})).status, 204);
    assert.deepEqual(await delivered(), ["delivered"], "a page opening shows it once");
    assert.equal((await send("api/comments/dismiss", { ids: "all" })).status, 400);
    assert.equal((await send("api/comments/dismiss", { ids: [comment.id] })).status, 204);
    assert.deepEqual(await delivered(), []);
  } finally {
    await f.view.close();
  }
});

test("a comment without a recipient goes to the session that last changed its Node", async (t) => {
  const f = await setup(t, async (fixture) => {
    await fixture.node("Top/Part/Part.md", { id, type: "output", files: ["part.txt"] });
  });
  try {
    const stop = (sessionId: string) =>
      runTurnHook("codex", { eventName: "Stop", cwd: f.workspace, sessionId, title: null }, String);
    await stop("first");
    await f.projectFile("part.txt", "changed");
    await stop("changer");
    await f.projectFile("other.txt", "elsewhere");
    await stop("latest");
    const post = (node: string) =>
      f.request("api/comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([{ node, quote: null, text: "Who gets this?" }]),
      });
    await f.request("api/turns");
    const [onPart] = await (await post(id)).json();
    assert.equal(onPart.to, "codex:changer");
    assert.equal((await f.nextSend()).to, "changer");
  } finally {
    await f.view.close();
  }
});

test("file comments preserve the place for the page and give the session the absolute file", async (t) => {
  const top = "node-top000";
  const f = await setup(t, async (fixture) => {
    await fixture.node("Top/Top.md", { id: top, type: "goal", files: ["media/"] });
    await fs.writeFile(path.join(fixture.systemRoot, "Top", "a picture.png"), "attachment");
    await fixture.projectFile("a picture.png", "same name in the Workspace");
    await fixture.projectFile("media/clip.mp4", "clip");
    await fixture.projectFile("media/lines.txt", "one\ntwo\nthree\n");
    await fixture.projectFile("media/guide.pdf", "%PDF-1.7\n");
    await fixture.projectFile("assets/another picture.png", "file outside the declared media/");
  });
  const picture = path.join(f.systemRoot, "Top", "a picture.png");
  const clip = path.join(f.workspace, "media", "clip.mp4");
  const lines = path.join(f.workspace, "media", "lines.txt");
  const pdf = path.join(f.workspace, "media", "guide.pdf");
  const cases = [
    [{ file: "a picture.png" }, null, picture],
    [
      { file: "assets/another picture.png" },
      null,
      path.join(f.workspace, "assets", "another picture.png"),
    ],
    [{ file: "a picture.png", x: 0, y: 100 }, null, `${picture}: the point 0% across, 100% down`],
    [
      { file: "a picture.png", left: 12, right: 37, top: 30, bottom: 48 },
      null,
      `${picture}: the area 12%–37% across, 30%–48% down`,
    ],
    [{ file: "media/clip.mp4", at: 83 }, null, `${clip}: at 0:01:23`],
    [
      { file: "media/lines.txt", first: 2, last: 3 },
      "two\r\nthree",
      `${lines}, lines 2–3:\n> two\n> three`,
    ],
    [{ file: "media/lines.txt", first: 1, last: 1 }, "one", `${lines}, line 1:\n> one`],
    [{ file: "media/guide.pdf" }, null, pdf],
    [{ file: "media/guide.pdf", page: 1 }, null, `${pdf}, page 1`],
  ] as const;
  const post = (value: object) =>
    f.request("api/comments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([{ to: "codex:" + liveSession, ...value }]),
    });
  const input = { node: top, quote: null, text: "Fix this.\nKeep the rest." };
  const expected = (line: string) =>
    `On Top (goal): ${path.join(f.systemRoot, "Top", "Top.md")}\n> ${line}\n${input.text}`;
  const block = (line: string) =>
    `The user left these comments on the graph:\n\n${expected(line)}\n\nDo what each asks: correct the Node or the work, and tell the user what you did.`;
  try {
    for (const place of [
      { file: "a picture.png", x: 10 },
      { file: "a picture.png", x: 10.5, y: 20 },
      { file: "a picture.png", x: -1, y: 101 },
      { file: "a picture.png", left: 12, right: 12, top: 30, bottom: 48 },
      { file: "media/clip.mp4", at: -1 },
      { file: "media/lines.txt", first: 4, last: 3 },
      { file: "media/guide.pdf", page: 0 },
      { file: "media/guide.pdf", page: 1.5 },
    ])
      assert.equal((await post({ ...input, place })).status, 400);
    assert.equal((await post({ ...input, quote: "quote", place: cases[0][0] })).status, 400);
    assert.equal(
      (await post({ ...input, quote: "PDF text", place: { file: "media/guide.pdf", page: 2 } }))
        .status,
      400,
    );
    assert.equal(
      (await post({ ...input, place: { file: "media/lines.txt", first: 1, last: 1 } })).status,
      400,
    );
    const elsewhere = await graphFixture(t, false);
    const outside = await elsewhere.projectFile("outside.txt", "outside the Workspace");
    await fs.symlink(elsewhere.workspace, path.join(f.workspace, "elsewhere"), "junction");
    for (const file of ["media/missing.png", "media", outside, "elsewhere/outside.txt"]) {
      const refused = await post({ ...input, place: { file } });
      assert.equal(refused.status, 400);
      assert.equal(await refused.text(), `${file} is not a file this Node shows.`);
    }
    assert.deepEqual((await readJson(await f.request("api/graph"))).comments, []);
    assert.deepEqual(f.sends(), []);

    for (const [place, quote, line] of cases) {
      const request = { ...input, quote, place };
      const response = await post(request);
      assert.equal(response.status, 201);
      const [comment] = await response.json();
      assert.deepEqual(comment, {
        id: comment.id,
        ...request,
        to: "codex:" + liveSession,
        delivery: { state: "sending" },
      });
      const sent = await f.nextSend();
      assert.equal(sent.text, block(line));
      await f.settle();
    }
    assert.ok(
      (await readJson(await f.request("api/graph"))).comments.every(
        (one: { delivery: { state: string } }) => one.delivery.state === "delivered",
      ),
    );
    assert.deepEqual(f.errors, []);
  } finally {
    await f.view.close();
  }
});

test("a comment on several Nodes preserves the submitted order and is sent once", async (t) => {
  const top = "node-top000";
  const f = await setup(t, async (fixture) => {
    await fixture.node("Top/Child/Child.md", { id, type: "goal" });
  });
  const input = {
    nodes: [id, top],
    quote: null,
    place: null,
    text: "Keep both.\nThank you.",
  };
  const post = (value: object) =>
    f.request("api/comments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([{ to: "codex:" + liveSession, ...value }]),
    });
  const formatted = [
    "On these Nodes:",
    `- Child (goal): ${path.join(f.systemRoot, "Top", "Child", "Child.md")}`,
    `- Top (goal): ${path.join(f.systemRoot, "Top", "Top.md")}`,
    input.text,
  ].join("\n");
  const block = `The user left these comments on the graph:\n\n${formatted}\n\nDo what each asks: correct the Node or the work, and tell the user what you did.`;
  try {
    for (const invalid of [
      { nodes: [top] },
      { nodes: [top, top] },
      { nodes: [top, "bad id"] },
      { node: top },
      { quote: "text" },
      { place: { file: "file.txt" } },
    ]) {
      assert.equal((await post({ ...input, ...invalid })).status, 400);
    }
    assert.equal((await post({ ...input, nodes: [top, "node-absent"] })).status, 404);
    assert.equal((await post(input)).status, 201);
    assert.equal((await f.nextSend()).text, block);
    await f.settle();
    assert.equal(f.sends().length, 1);
    assert.deepEqual(f.errors, []);
  } finally {
    await f.view.close();
  }
});

test("a comment picture goes with the package and expires a day after delivery", async (t) => {
  const top = "node-top000";
  const f = await setup(t, async (fixture) => {
    await fixture.node("Top/Child/Child.md", { id, type: "goal" });
    await fixture.projectFile("guide.pdf", "%PDF-1.7\n");
  });
  const picture =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=";
  const bytes = Buffer.from(picture, "base64");
  const oversized = Buffer.from(bytes);
  oversized.writeUInt32BE(1569, 16);
  const input = { node: top, quote: null, place: null, text: "Keep this drawing." };
  const post = (value: object | object[]) =>
    f.request("api/comments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        (Array.isArray(value) ? value : [value]).map((one) => ({
          to: "codex:" + liveSession,
          ...one,
        })),
      ),
    });
  const directory = path.join(f.systemRoot, "temp", "comment-pictures");
  const topPath = path.join(f.systemRoot, "Top", "Top.md");
  const childPath = path.join(f.systemRoot, "Top", "Child", "Child.md");
  const page = { file: "guide.pdf", page: 3 };
  try {
    for (const invalid of ["not PNG", oversized.toString("base64"), picture.slice(0, -16)]) {
      assert.equal((await post({ ...input, picture: invalid })).status, 400);
    }
    assert.equal((await post({ ...input, place: page, picture })).status, 400);
    assert.equal((await post({ ...input, place: page, placePicture: picture })).status, 400);
    assert.equal((await post({ ...input, place: { file: "guide.pdf" }, picture })).status, 400);
    await assert.rejects(fs.access(directory), { code: "ENOENT" });

    f.hold();
    const response = await post([
      { ...input, text: "Plain comment." },
      { ...input, picture },
      { nodes: [id, top], quote: null, place: null, picture, text: "On both." },
    ]);
    assert.equal(response.status, 201);
    const saved = await response.json();
    assert.deepEqual(Object.keys(saved[1]).sort(), [
      "delivery",
      "id",
      "node",
      "quote",
      "text",
      "to",
    ]);
    const stored = (await fs.readdir(directory)).map((name) => path.join(directory, name));
    assert.equal(stored.length, 2);
    for (const filename of stored) {
      assert.deepEqual(await fs.readFile(filename), bytes);
      assert.equal((await fs.stat(filename)).mtimeMs, 0);
    }
    f.release();
    const sent = await f.nextSend();
    assert.deepEqual([...sent.files].sort(), [...stored].sort());
    const line = (filename: string) =>
      `> ${filename}: this part of the page, with what the user drew`;
    const parts = sent.text.split("\n\n");
    assert.ok(parts.includes(`On Top (goal): ${topPath}\nPlain comment.`));
    assert.ok(
      parts.some((part) =>
        /^On Top \(goal\): .*\n> .*: this part of the page, with what the user drew\nKeep this drawing\.$/.test(
          part,
        ),
      ),
    );
    assert.ok(
      parts.some((part) =>
        stored.some(
          (filename) =>
            part ===
            `On these Nodes:\n- Child (goal): ${childPath}\n- Top (goal): ${topPath}\n${line(filename)}\nOn both.`,
        ),
      ),
    );
    await f.settle();
    // A comment shows as delivered just before its pictures are marked.
    for (const filename of stored) {
      for (let i = 0; i < 100 && (await fs.stat(filename)).mtimeMs === 0; i++) await delay(20);
      assert.ok((await fs.stat(filename)).mtimeMs > 0);
    }

    f.hold();
    const [removed] = await (await post({ ...input, picture, to: "codex:gone-3" })).json();
    f.release();
    await f.nextSend();
    await f.settle();
    const kept = (await fs.readdir(directory))
      .map((name) => path.join(directory, name))
      .filter((name) => !stored.includes(name));
    assert.equal(kept.length, 1);
    assert.equal((await fs.stat(kept[0]!)).mtimeMs, 0, "an undelivered comment keeps its picture");
    assert.equal((await f.request("api/comment/" + removed.id, { method: "DELETE" })).status, 204);
    await assert.rejects(fs.access(kept[0]!), { code: "ENOENT" });

    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    for (const filename of stored) await fs.utimes(filename, old, old);
    await f.view.close();
    const reopened = await serveView({
      ...f,
      workspaceRoot: f.workspace,
      assets: path.join(f.workspace, "assets"),
      reportError: (error) => f.errors.push(error),
    });
    await reopened.close();
    for (const filename of stored) await assert.rejects(fs.access(filename), { code: "ENOENT" });
    assert.deepEqual(f.errors, []);
  } finally {
    await f.view.close().catch(() => {});
  }
});

test("view sends a batch as one package per session and keeps picture and comment order", async (t) => {
  const f = await setup(t, async (fixture) => {
    await fixture.projectFile("photo.png", "image");
    await fixture.projectFile("movie.mp4", "video");
  });
  const directory = path.join(f.systemRoot, "temp", "comment-pictures");
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=";
  const jpeg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  const comment = { node: "node-top000", text: "", quote: null, to: "codex:" + liveSession };
  const post = (comments: object[]) =>
    f.request("api/comments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(comments),
    });
  try {
    const point = {
      ...comment,
      text: "First",
      place: { file: "photo.png", x: 12, y: 34 },
      placePicture: png,
      picture: png,
      attachments: [png, jpeg.toString("base64")],
    };
    const area = {
      ...comment,
      text: "Second",
      place: { file: "photo.png", left: 10, right: 20, top: 30, bottom: 40 },
      placePicture: png,
    };
    const video = {
      ...comment,
      text: "Third",
      place: { file: "movie.mp4", at: 12 },
      placePicture: png,
    };
    const elsewhere = { ...comment, text: "To Claude", to: "claude-code:other" };
    const last = { ...comment, text: "Fourth" };
    assert.equal((await post([])).status, 400);
    assert.equal((await post([point, { ...last, place: { file: "missing.txt" } }])).status, 400);
    assert.deepEqual((await readJson(await f.request("api/graph"))).comments, []);
    await assert.rejects(fs.access(directory), { code: "ENOENT" });

    const posted = await post([point, video, area, elsewhere, last]);
    assert.equal(posted.status, 201);
    const saved = await posted.json();
    assert.deepEqual(
      saved.map((entry: { text: string }) => entry.text),
      [point.text, video.text, area.text, elsewhere.text, last.text],
    );
    const packages = [await f.nextSend(), await f.nextSend()];
    const mine = packages.find(({ to }) => to === liveSession)!;
    assert.equal(packages.find(({ to }) => to === "other")?.text.includes("To Claude"), true);

    const top = path.join(f.systemRoot, "Top", "Top.md");
    const photo = path.join(f.workspace, "photo.png");
    const imagePaths: string[] = [];
    const text = mine.text.replace(
      /^> (.*\.(?:png|jpg)): (the image around that point, with the point marked|this part of the page, with what the user drew|a picture the user attached|that area|the frame at that time)$/gm,
      (_match, filename: string, description: string) => {
        imagePaths.push(filename);
        return `> <picture>: ${description}`;
      },
    );
    assert.ok(
      text.includes(
        [
          `On Top (goal): ${top}`,
          `> ${photo}: the point 12% across, 34% down`,
          "> <picture>: the image around that point, with the point marked",
          "> <picture>: this part of the page, with what the user drew",
          "> <picture>: a picture the user attached",
          "> <picture>: a picture the user attached",
          point.text,
          "",
          `On Top (goal): ${top}`,
          `> ${path.join(f.workspace, "movie.mp4")}: at 0:00:12`,
          "> <picture>: the frame at that time",
          video.text,
          "",
          `On Top (goal): ${top}`,
          `> ${photo}: the area 10%–20% across, 30%–40% down`,
          "> <picture>: that area",
          area.text,
          "",
          `On Top (goal): ${top}`,
          last.text,
        ].join("\n"),
      ),
      text,
    );
    assert.doesNotMatch(text, /To Claude/);
    assert.deepEqual(mine.files, imagePaths);
    assert.equal(imagePaths.length, 6);
    for (const [index, filename] of imagePaths.entries()) {
      assert.equal(path.dirname(filename), directory);
      assert.deepEqual(
        await fs.readFile(filename),
        index === 3 ? jpeg : Buffer.from(png, "base64"),
      );
    }
    await f.settle();
    assert.ok(
      (await readJson(await f.request("api/graph"))).comments.every(
        (one: { delivery: { state: string } }) => one.delivery.state === "delivered",
      ),
    );
    assert.deepEqual(f.errors, []);
  } finally {
    await f.view.close();
  }
});

test("view accepts five pasted pictures and rejects an oversized attachment", async (t) => {
  const f = await setup(t);
  const directory = path.join(f.systemRoot, "temp", "comment-pictures");
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=";
  const bytes = Buffer.from(png, "base64");
  const oversized = Buffer.concat([
    bytes.subarray(0, -12),
    Buffer.alloc(5 * 1024 * 1024),
    bytes.subarray(-12),
  ]);
  const post = (attachments: string[]) =>
    f.request("api/comments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([
        { node: "node-top000", text: "Five pictures.", attachments, to: "codex:" + liveSession },
      ]),
    });
  try {
    assert.equal((await post([oversized.toString("base64")])).status, 400);
    await assert.rejects(fs.access(directory), { code: "ENOENT" });
    assert.equal((await post(Array<string>(5).fill(png))).status, 201);
    const sent = await f.nextSend();
    const images = [...sent.text.matchAll(/^> (.*\.png): a picture the user attached$/gm)];
    assert.equal(images.length, 5);
    assert.equal(sent.files.length, 5);
    for (const [, filename] of images) assert.deepEqual(await fs.readFile(filename), bytes);
  } finally {
    await f.view.close();
  }
});

test("view scopes its routes to a token and workspace, and serves native files", async (t) => {
  const f = await setup(t);
  try {
    const elsewhere = await graphFixture(t, false);
    await elsewhere.projectFile("secret.txt", "outside");
    await fs.symlink(elsewhere.workspace, path.join(f.workspace, "outside"), "junction");
    await f.projectFile("material/preview.html", "<script>alert('isolated')</script>");
    await f.projectFile("material/audio.mp3", "0123456789");
    assert.equal(await (await f.request("")).text(), "<p>Page fixture</p>");
    assert.match((await f.request("app.js")).headers.get("content-type")!, /javascript/);
    assert.equal((await f.request("/wrong/api/graph")).status, 404);
    assert.equal((await f.request("/api/graph")).status, 404);
    const badHost = await new Promise<number | undefined>((resolve, reject) => {
      get(new URL("api/graph", f.view.address), { headers: { host: "example.org" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on("error", reject);
    });
    assert.equal(badHost, 404);
    const material = (file: string, init?: RequestInit) =>
      f.request("api/material?path=" + encodeURIComponent(file), init);
    assert.equal((await material("outside/secret.txt")).status, 404);
    assert.equal((await material("..\\secret.txt")).status, 404);
    assert.equal((await material(path.resolve(f.workspace, "material/preview.html"))).status, 404);
    assert.equal((await material("material")).status, 404);
    const html = await material("material/preview.html");
    assert.equal(html.status, 200);
    assert.equal(html.headers.get("content-security-policy"), "sandbox");
    assert.equal(await html.text(), "<script>alert('isolated')</script>");
    const range = await material("material/audio.mp3", { headers: { range: "bytes=2-5" } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get("content-type"), "audio/mpeg");
    assert.equal(range.headers.get("content-range"), "bytes 2-5/10");
    assert.equal(await range.text(), "2345");

    const open = (file: string) =>
      f.request("api/open", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: file }),
      });
    assert.equal((await open("outside/secret.txt")).status, 404);
    assert.equal((await open("outside/")).status, 404);
    assert.equal((await open("missing/")).status, 404);
    assert.equal((await open(".tent/Top/Top.md")).status, 204);
    assert.equal((await open("material/")).status, 204);
    assert.equal((await open("material")).status, 204);
    const directory = await fs.realpath(path.join(f.workspace, "material"));
    assert.deepEqual(f.opened, [
      await fs.realpath(path.join(f.systemRoot, "Top/Top.md")),
      directory,
      directory,
    ]);
    assert.deepEqual(f.errors, []);
  } finally {
    await f.view.close();
  }
});

test("view captures changes, replays renamed and deleted Nodes, and streams the timeline", async (t) => {
  const f = await setup(t);
  let stream: Awaited<ReturnType<typeof events>> | undefined;
  try {
    const initial = await readJson(await f.request("api/graph"));
    assert.deepEqual(
      initial.nodes.map((node: { id: string }) => node.id),
      ["node-top000"],
    );
    assert.deepEqual(initial.workspace, { name: path.basename(f.workspace), root: f.workspace });
    stream = await events(await f.request("api/events", { signal: AbortSignal.timeout(15_000) }));
    const child = await f.node(
      "Top/Branch/Branch.md",
      {
        id,
        type: "goal",
        files: ["material.txt"],
        description: "Legacy summary",
        tags: ["old-tag"],
      },
      "First body\n\nSecond paragraph, available only in the Node detail.\n",
    );
    await f.node("Top/Z-comment/Z-comment.md", { id: "node-pro001", type: "prompt" });
    await f.node("Top/Output/Output.md", { id: "node-out001", type: "output" });
    await fs.writeFile(path.join(path.dirname(child), "kept image.png"), "image");
    let added;
    for (;;) {
      const update = await stream.next();
      if (update.changes?.some((change: { id: string }) => change.id === id)) {
        added = update;
        break;
      }
    }
    const graph = await readJson(await f.request("api/graph"));
    assert.deepEqual(
      graph.nodes.map((node: { type: string }) => node.type),
      ["goal", "prompt", "goal", "output"],
    );
    const detail = await readJson(await f.request("api/node/" + id));
    assert.equal(
      detail.body,
      "First body\n\nSecond paragraph, available only in the Node detail.\n",
    );
    assert.deepEqual(detail.meta, {
      id,
      type: "goal",
      name: "Branch",
      parent: "node-top000",
      opening: "First body",
      files: ["material.txt"],
    });
    assert.deepEqual(
      graph.nodes.find((node: { id: string }) => node.id === id),
      detail.meta,
    );
    assert.equal(detail.path, ".tent/Top/Branch/Branch.md");
    assert.deepEqual(detail.files, [{ name: "kept image.png", size: 5, mediaType: "image/png" }]);
    for (const query of ["FIRST BODY", "branch"])
      assert.deepEqual(
        (await readJson(await f.request("api/search?q=" + encodeURIComponent(query)))).map(
          (item: { id: string }) => item.id,
        ),
        [id],
      );
    assert.deepEqual(await readJson(await f.request("api/search?q=old-tag")), []);
    assert.deepEqual(await readJson(await f.request("api/search?q=Legacy%20summary")), []);
    const attachment = await f.request("api/node/" + id + "/files/kept%20image.png");
    assert.equal(await attachment.text(), "image");
    assert.equal(attachment.headers.get("content-type"), "image/png");
    assert.equal((await f.request("api/node/" + id + "/files/Branch.md")).status, 404);
    const renamed = path.join(f.systemRoot, "Top", "Renamed");
    await fs.rename(path.dirname(child), renamed);
    let moved;
    for (;;) {
      const update = await stream.next();
      if (
        update.changes?.some(
          (change: { after?: { name: string } }) => change.after?.name === "Renamed",
        )
      ) {
        moved = update;
        break;
      }
    }
    const before = await readJson(await f.request("api/node/" + id + "?event=" + added.id));
    assert.equal(before.meta.name, "Branch");
    assert.equal(before.meta.opening, "First body");
    assert.equal(before.body, detail.body);
    assert.deepEqual(before.files, []);
    assert.equal(
      (await readJson(await f.request("api/node/" + id + "?event=" + moved.id))).meta.name,
      "Renamed",
    );
    assert.equal(
      (await readJson(await f.request("api/node/" + id))).path,
      ".tent/Top/Renamed/Branch.md",
    );
    assert.equal(
      moved.changes.find((change: { id?: string }) => change.id === id).edited,
      undefined,
    );
    const branch = path.join(renamed, "Branch.md");
    await fs.writeFile(
      branch,
      (await fs.readFile(branch, "utf8")).replace("First body", "New body"),
    );
    for (;;) {
      const update = await stream.next();
      if (
        update.changes?.some(
          (change: { id: string; edited?: true }) => change.id === id && change.edited,
        )
      )
        break;
    }
    const points = await readJson(await f.request("api/points"));
    assert.deepEqual(
      points.points
        .filter((point: { id: string }) => point.id === id)
        .map(({ kind, name }: { kind: string; name: string }) => ({ kind, name })),
      [{ kind: "add", name: "Renamed" }],
    );
    await fs.unlink(branch);
    for (;;) {
      const update = await stream.next();
      if (
        update.changes?.some(
          (change: { id: string; after: unknown }) => change.id === id && change.after === null,
        )
      )
        break;
    }
    assert.equal((await f.request("api/node/" + id)).status, 404);
    assert.ok(
      !(await readJson(await f.request("api/points"))).points.some(
        (point: { id: string }) => point.id === id,
      ),
    );
    const timeline = await readJson(await f.request("api/timeline"));
    assert.equal(timeline[0].id, initial.event);
    assert.deepEqual(
      timeline.find((event: { id: string }) => event.id === moved.id),
      moved,
    );
    assert.equal(
      timeline
        .find((event: { id: string }) => event.id === added.id)
        .changes.find((change: { id?: string }) => change.id === id).after.opening,
      "First body",
    );
    assert.ok(!JSON.stringify(timeline).includes("Second paragraph"));

    assert.deepEqual(f.errors, []);
  } finally {
    await stream?.close().catch(() => {});
    await f.view.close();
  }
});

test("view reports invalid edits without changing the retained tree or its searchable text", async (t) => {
  const f = await setup(t);
  let stream: Awaited<ReturnType<typeof events>> | undefined;
  try {
    const initial = await readJson(await f.request("api/graph"));
    stream = await events(await f.request("api/events", { signal: AbortSignal.timeout(15_000) }));
    const file = path.join(f.systemRoot, "Top/Top.md");
    const valid = await fs.readFile(file, "utf8");
    await fs.writeFile(file, "---\ntype: goal\n---\nInvalid text\n");
    const bad = await stream.next();
    assert.deepEqual(
      bad.problems.map(({ path, id }: { path: string; id: string }) => ({ path, id })),
      [{ path: ".tent/Top/Top.md", id: "node-top000" }],
    );
    const graph = await readJson(await f.request("api/graph"));
    assert.equal(graph.event, initial.event);
    assert.deepEqual(graph.nodes, initial.nodes);
    assert.deepEqual(graph.problems, bad.problems);
    assert.equal((await readJson(await f.request("api/node/node-top000"))).body, "");
    assert.deepEqual(await readJson(await f.request("api/search?q=Invalid")), []);
    await fs.writeFile(file, valid);
    let fixed;
    do {
      fixed = await stream.next();
    } while ("nodes" in fixed);
    assert.deepEqual(fixed, { problems: [] });
    assert.equal((await readJson(await f.request("api/graph"))).event, initial.event);
    assert.deepEqual(f.errors, []);
  } finally {
    await stream?.close().catch(() => {});
    await f.view.close();
  }
});

test("view classifies unfamiliar source files and ambiguous .ts files from their UTF-8 prefix", async (t) => {
  const f = await setup(t, async (fixture) => {
    await fixture.node("Top/Top.md", {
      id: "node-top000",
      type: "goal",
      files: ["build.py", "backup.sh", "script.ts", "transport.ts", "invalid.bin", "nul.bin"],
    });
    await fixture.projectFile("build.py", "print('站点')\n");
    await fixture.projectFile("backup.sh", "#!/bin/sh\necho backup\n");
    await fixture.projectFile("script.ts", " ".repeat(4095) + "站\n");
    await fixture.projectFile("transport.ts", "G\0video");
    await fixture.projectFile("nul.bin", "head\0tail");
    await fs.writeFile(path.join(fixture.workspace, "invalid.bin"), Buffer.from([0xc3]));
    await fs.writeFile(path.join(fixture.systemRoot, "Top", "attached.py"), "print('附件')\n");
  });
  const textType = "text/plain; charset=utf-8";
  try {
    const detail = await readJson(await f.request("api/node/node-top000"));
    const expected = [
      textType,
      textType,
      textType,
      "video/mp2t",
      "application/octet-stream",
      "application/octet-stream",
    ];
    assert.deepEqual(
      detail.materials.map((file: { mediaType: string }) => file.mediaType),
      expected,
    );
    assert.equal(
      detail.files.find((file: { name: string }) => file.name === "attached.py").mediaType,
      textType,
    );
    for (const [index, file] of detail.materials.entries()) {
      const url = "api/material?path=" + encodeURIComponent(file.path);
      const head = await f.request(url, { method: "HEAD" });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("content-type"), expected[index]);
      assert.equal(await head.text(), "");
      const response = await f.request(url);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), expected[index]);
      assert.deepEqual(
        Buffer.from(await response.arrayBuffer()),
        await fs.readFile(path.join(f.workspace, file.path)),
      );
    }
    const attachment = await f.request("api/node/node-top000/files/attached.py");
    assert.equal(attachment.headers.get("content-type"), textType);
    assert.equal(await attachment.text(), "print('附件')\n");
    assert.deepEqual(f.errors, []);
  } finally {
    await f.view.close();
  }
});

test("current Node detail describes its declared materials in order", async (t) => {
  const document = "# Plan\nDetails.\n";
  const f = await setup(t, async (fixture) => {
    await fixture.projectFile(".gitignore", "docs/ignored.txt\n");
    await fixture.projectFile("docs/design #comments.md", document);
    await fixture.projectFile("docs/nested/next.txt", "Next");
    await fixture.projectFile("docs/ignored.txt", "Ignored");
    await fixture.projectFile("source.txt", "Source");
    await fixture.node("Top/Branch/Branch.md", {
      id,
      type: "goal",
      files: [
        "source.txt",
        "docs/",
        "docs/design*",
        "docs/design%20%23comments.md#Plan",
        "missing.txt",
      ],
    });
  });
  try {
    const detail = await readJson(await f.request("api/node/" + id));
    assert.deepEqual(detail.materials, [
      { path: "source.txt", kind: "file", size: 6, mediaType: "text/plain; charset=utf-8" },
      { path: "docs/", kind: "directory", count: 2 },
      { path: "docs/design*", kind: "prefix" },
      {
        path: "docs/design%20%23comments.md#Plan",
        kind: "section",
        size: Buffer.byteLength(document),
        mediaType: "text/markdown; charset=utf-8",
      },
      { path: "missing.txt", kind: "file" },
    ]);
    const graph = await readJson(await f.request("api/graph"));
    const historical = await readJson(await f.request("api/node/" + id + "?event=" + graph.event));
    assert.equal("materials" in historical, false);
  } finally {
    await f.view.close();
  }
});

test("directory material counts keep Git members inside the workspace across junction changes", async (t) => {
  const external = await graphFixture(t, false);
  await external.projectFile("outside.txt", "Outside");
  const f = await setup(t, async (fixture) => {
    await fixture.projectFile("docs/tracked.txt", "Tracked");
    execFileSync("git", ["-C", fixture.workspace, "add", "docs/tracked.txt"], {
      windowsHide: true,
    });
    await fixture.projectFile(".gitignore", "docs/tracked.txt\ndocs/ignored.txt\n");
    await fixture.projectFile("docs/visible.txt", "Visible");
    await fixture.projectFile("docs/ignored.txt", "Ignored");
    await fs.symlink(external.workspace, path.join(fixture.workspace, "external"), "junction");
    await fs.symlink(external.workspace, path.join(fixture.workspace, "docs/linked"), "junction");
    await fixture.node("Top/Branch/Branch.md", {
      id,
      type: "goal",
      files: ["docs/", "external/"],
    });
  });
  try {
    const expected = [
      { path: "docs/", kind: "directory", count: 2 },
      { path: "external/", kind: "directory", count: 0 },
    ];
    assert.deepEqual((await readJson(await f.request("api/node/" + id))).materials, expected);
    await external.projectFile("another.txt", "Another outside file");
    assert.deepEqual((await readJson(await f.request("api/node/" + id))).materials, expected);
    assert.deepEqual(f.errors, []);
  } finally {
    await f.view.close();
  }
});

test("view retains canvas pictures for undo and delivers independent comment copies", async (t) => {
  const marker = '<script id="tent-snapshot" type="application/json">';
  const f = await setup(t, async (fixture) => {
    await fixture.projectFile("view-snapshot.html", marker + "</script>");
  });
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=";
  const jpeg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  const pictures = path.join(f.systemRoot, "canvas");
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
  const send = (route: string, method: string, value: unknown) =>
    f.request(route, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(value),
    });
  const upload = async (data: string) => {
    const response = await send("api/canvas/picture", "POST", { data });
    assert.equal(response.status, 201);
    const { file } = await response.json();
    assert.match(file, /^[0-9a-f]{64}\.(png|jpg)$/);
    return file as string;
  };
  const get = (name: string) => "api/canvas/picture/" + name;
  const item = (file: string) => ({ id: file, type: "picture", file, x: 5, y: 8 });
  const draw = async (...names: string[]) =>
    (await send("api/canvas", "PUT", { drawn: names.map(item) })).status;
  const age = (file: string) => fs.utimes(path.join(pictures, file), old, old);
  let active = f.view;
  const restart = async () => {
    await active.close();
    active = await serveView({
      ...f,
      workspaceRoot: f.workspace,
      assets: path.join(f.workspace, "assets"),
      reportError: (error) => f.errors.push(error),
    });
    return (route: string, init?: RequestInit) => fetch(new URL(route, active.address), init);
  };
  try {
    assert.equal((await send("api/canvas/picture", "POST", { data: "invalid" })).status, 400);
    const oversized = Buffer.concat([
      jpeg.subarray(0, -2),
      Buffer.alloc(5 * 1024 * 1024),
      jpeg.subarray(-2),
    ]);
    assert.equal(
      (await send("api/canvas/picture", "POST", { data: oversized.toString("base64") })).status,
      400,
    );
    const pngName = await upload(png);
    assert.equal(await upload(png), pngName);
    const jpegName = await upload(jpeg.toString("base64"));
    assert.deepEqual((await fs.readdir(pictures)).sort(), [pngName, jpegName].sort());
    assert.equal((await f.request(get("not-a-picture"))).status, 404);
    const absent = "0".repeat(64) + ".png";
    assert.equal(await draw(absent), 404);
    assert.equal(await draw(pngName, jpegName), 204);
    assert.deepEqual(await readJson(await f.request(get(pngName))), { data: png });

    await age(pngName);
    assert.equal(await draw(jpegName), 204);
    assert.ok((await fs.stat(path.join(pictures, pngName))).mtimeMs > old.getTime());
    assert.deepEqual(await readJson(await f.request(get(pngName))), { data: png });
    assert.equal(await draw(pngName), 204);
    const html = await (await f.request("api/snapshot")).text();
    assert.ok(html.startsWith(marker));
    const snapshot = JSON.parse(html.slice(marker.length, -"</script>".length)).responses;
    assert.deepEqual(snapshot["api/canvas"], { drawn: [item(pngName)] });
    assert.deepEqual(snapshot[get(pngName)], { data: png });
    assert.equal(snapshot[get(jpegName)], undefined);
    const { outputDir } = await exportGraph(
      { workspaceRoot: f.workspace, systemRoot: f.systemRoot },
      "copy",
    );
    const exported = path.join(outputDir, ".tent", "canvas");
    assert.deepEqual(await fs.readdir(exported), [pngName]);
    assert.deepEqual(await fs.readFile(path.join(exported, pngName)), Buffer.from(png, "base64"));

    const comment = {
      node: "node-top000",
      text: "Use these pictures.",
      picture: png,
      to: "codex:" + liveSession,
    };
    const post = (names: string[]) =>
      send("api/comments", "POST", [{ ...comment, canvasPictures: names }]);
    assert.equal((await post([absent])).status, 404);
    assert.equal((await post([pngName, jpegName])).status, 201);
    const sent = await f.nextSend();
    const firstReload = await restart();
    assert.deepEqual(await readJson(await firstReload("api/canvas")), { drawn: [item(pngName)] });
    assert.deepEqual(await readJson(await firstReload(get(pngName))), { data: png });
    const remove = await firstReload("api/canvas", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: '{"drawn":[]}',
    });
    assert.equal(remove.status, 204);
    await Promise.all([age(pngName), age(jpegName)]);
    const expired = await restart();
    assert.equal((await expired(get(pngName))).status, 404);
    assert.equal((await expired(get(jpegName))).status, 404);
    const copies = [...sent.text.matchAll(/^> (.*): a picture the user put on the page$/gm)].map(
      ([, filename]) => filename!,
    );
    assert.equal(copies.length, 2);
    assert.ok(sent.text.indexOf("this part of the page") < sent.text.indexOf(copies[0]!));
    assert.ok(sent.text.indexOf(copies[1]!) < sent.text.indexOf(comment.text));
    for (const [index, filename] of copies.entries()) {
      assert.equal(path.dirname(filename), path.join(f.systemRoot, "temp", "comment-pictures"));
      assert.deepEqual(
        await fs.readFile(filename),
        index === 0 ? Buffer.from(png, "base64") : jpeg,
      );
      assert.ok((await fs.stat(filename)).mtimeMs > 0);
      await fs.utimes(filename, old, old);
    }
    await restart();
    for (const filename of copies) await assert.rejects(fs.access(filename), { code: "ENOENT" });
    assert.deepEqual(f.errors, []);
  } finally {
    await active.close();
  }
});

test("view keeps a workspace address and canvas across restarts and handles port collisions", async (t) => {
  const f = await setup(t);
  const options = {
    workspaceRoot: f.workspace,
    systemRoot: f.systemRoot,
    assets: path.join(f.workspace, "assets"),
    reportError: (error: unknown) => f.errors.push(error),
  };
  const occupied = createServer();
  const timeline = await readJson(await f.request("api/timeline"));
  const drawing = '{ "comments": ["A comment on the canvas"], "strokes": [[0, 7]] }\n';
  try {
    assert.deepEqual(await readJson(await f.request("api/canvas")), {});
    assert.equal((await f.request("api/layout")).status, 404);
    const put = (body: string) =>
      f.request("api/canvas", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body,
      });
    assert.equal((await put("[]")).status, 400);
    assert.equal((await put(drawing)).status, 204);
    assert.equal(await (await f.request("api/canvas")).text(), drawing);
    assert.equal(await fs.readFile(path.join(f.systemRoot, "canvas.json"), "utf8"), drawing);
    assert.deepEqual(await readJson(await f.request("api/timeline")), timeline);
  } finally {
    await f.view.close();
  }
  const restarted = await serveView(options);
  try {
    assert.equal(restarted.address, f.view.address);
    assert.deepEqual(await readJson(await f.request("api/canvas")), JSON.parse(drawing));
  } finally {
    await restarted.close();
  }
  const original = new URL(f.view.address);
  occupied.listen(Number(original.port), "127.0.0.1");
  await once(occupied, "listening");
  try {
    const replacement = await serveView(options);
    try {
      assert.notEqual(new URL(replacement.address).port, original.port);
      assert.equal(new URL(replacement.address).pathname, original.pathname);
    } finally {
      await replacement.close();
    }
  } finally {
    await new Promise<void>((resolve) => occupied.close(() => resolve()));
  }
  assert.deepEqual(f.errors, []);
});

test("view replaces a remembered port when listen reports EACCES", async (t) => {
  const f = await setup(t);
  const original = new URL(f.view.address);
  const listen = Server.prototype.listen;
  t.mock.method(Server.prototype, "listen", function (this: Server, ...args: unknown[]) {
    if (args[0] !== Number(original.port)) return Reflect.apply(listen, this, args);
    process.nextTick(() => {
      this.emit("error", Object.assign(new Error("listen EACCES"), { code: "EACCES" }));
    });
    return this;
  });
  try {
    const replacement = await serveView({
      workspaceRoot: f.workspace,
      systemRoot: f.systemRoot,
      assets: path.join(f.workspace, "assets"),
      reportError: (error) => f.errors.push(error),
    });
    try {
      const address = new URL(replacement.address);
      assert.notEqual(address.port, original.port);
      assert.equal(address.pathname, original.pathname);
      const saved = JSON.parse(
        await fs.readFile(path.join(f.systemRoot, "temp", "view-address.json"), "utf8"),
      );
      assert.equal(saved.port, Number(address.port));
    } finally {
      await replacement.close();
    }
  } finally {
    await f.view.close();
  }
});
