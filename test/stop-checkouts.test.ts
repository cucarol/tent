import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runStartHook } from "../src/cli/start-hook.js";
import { runTurnHook } from "../src/cli/turn-hook.js";
import { SqliteDocumentHistory } from "../src/fs/sqlite-history.js";
import { initializeTentWorkspace } from "../src/fs/workspace-init.js";
import { removeTestFixture } from "./node-fs.js";

const execute = promisify(execFile);
const scratch = fileURLToPath(new URL("../.scratch/stop-checkouts/", import.meta.url));
// The Start hook writes the user's ~/.tent; tests keep theirs in .scratch.
process.env.TENT_HOME ||= path.join(scratch, "tent-home");
// Setup commits are dated before any session, as work already there when one starts.
const earlier = { GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z" };

async function git(root: string, args: string[], env: Record<string, string> = {}) {
  const inherited = Object.entries(process.env).filter(
    ([key]) => !key.toUpperCase().startsWith("GIT_"),
  );
  return (
    await execute("git", ["-C", root, ...args], {
      windowsHide: true,
      env: { ...Object.fromEntries(inherited), ...env },
    })
  ).stdout;
}

async function fixture(t: TestContext) {
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.realpath(await fs.mkdtemp(path.join(scratch, "case-")));
  t.after(() =>
    removeTestFixture(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }),
  );
  const write = (checkout: string, file: string, contents: string) =>
    fs.writeFile(path.join(checkout, file), contents);
  async function commit(checkout: string, env?: Record<string, string>) {
    await git(checkout, ["add", "-A"]);
    await git(checkout, ["commit", "--quiet", "-m", "fixture"], env);
  }
  /** A repository with a Tent Workspace and one commit made before any session. */
  async function project(name: string) {
    const checkout = path.join(root, name);
    await fs.mkdir(checkout);
    await git(checkout, ["init", "--quiet", "-b", "main"]);
    for (const [key, value] of [
      ["user.name", "Checkout Test"],
      ["user.email", "checkout@example.invalid"],
      ["commit.gpgsign", "false"],
      ["core.autocrlf", "false"],
    ])
      await git(checkout, ["config", key!, value!]);
    await initializeTentWorkspace(checkout);
    await write(checkout, ".gitignore", ".tent/\n");
    await write(checkout, "file.txt", "base\n");
    await commit(checkout, earlier);
    return checkout;
  }
  async function worktree(checkout: string, name: string) {
    const linked = path.join(root, name);
    await git(checkout, ["worktree", "add", "--quiet", "-b", name, linked], earlier);
    return linked;
  }
  const start = (cwd: string, sessionId: string) =>
    runStartHook({ eventName: "SessionStart", cwd, sessionId }, (context) => context);
  const stop = (sessionId: string, cwd: string, current?: string, stopHookActive = false) =>
    runTurnHook(
      "codex",
      { eventName: "Stop", cwd, current, sessionId, stopHookActive, title: sessionId },
      (reason) => reason,
    );
  /** Each turn kept in a Workspace, oldest first, as its session, checkout folder and files. */
  async function turns(workspace: string) {
    const store = new SqliteDocumentHistory(path.join(workspace, ".tent"));
    try {
      return (await store.turns.list())
        .map(({ turn }) => ({
          session: turn.session,
          checkout: path.basename(turn.checkout),
          files: turn.files.map((file) => file.path),
        }))
        .filter((turn) => turn.files.length)
        .reverse()
        .sort((a, b) => a.checkout.localeCompare(b.checkout));
    } finally {
      await store.close();
    }
  }
  return { root, write, commit, project, worktree, start, stop, turns };
}

test("work committed in a new worktree and merged back is recorded in the worktree", async (t) => {
  const f = await fixture(t);
  const main = await f.project("main");
  await f.start(main, "one");
  const linked = path.join(f.root, "feature");
  await git(main, ["worktree", "add", "--quiet", "-b", "feature", linked]);
  await f.write(linked, "feature.txt", "feature\n");
  await f.commit(linked);
  await git(main, ["merge", "--quiet", "--no-ff", "--no-edit", "feature"]);
  assert.equal(await f.stop("one", main), "{}\n");
  const expected = [{ session: "one", checkout: "feature", files: ["feature.txt"] }];
  assert.deepEqual(await f.turns(main), expected);
  await f.stop("one", main);
  assert.deepEqual(await f.turns(main), expected, "nothing is recorded twice");
});

test("a session records in the checkout it started in and the one it moved to", async (t) => {
  const f = await fixture(t);
  const main = await f.project("main");
  const linked = await f.worktree(main, "linked");
  await f.start(main, "one");
  await f.write(main, "here.txt", "start\n");
  await f.write(linked, "there.txt", "moved\n");
  await f.stop("one", main, linked);
  assert.deepEqual(await f.turns(main), [
    { session: "one", checkout: "linked", files: ["there.txt"] },
    { session: "one", checkout: "main", files: ["here.txt"] },
  ]);
});

test("a host that gives only the current folder still records the starting checkout", async (t) => {
  const f = await fixture(t);
  const main = await f.project("main");
  const linked = await f.worktree(main, "linked");
  await f.start(main, "one");
  await f.write(main, "here.txt", "start\n");
  await f.write(linked, "there.txt", "moved\n");
  await f.stop("one", linked);
  assert.deepEqual(
    (await f.turns(main)).map((turn) => turn.checkout),
    ["linked", "main"],
  );
});

test("another Workspace records what the session did there since it started", async (t) => {
  const f = await fixture(t);
  const main = await f.project("main");
  const second = await f.project("second");
  const old = new Date("2001-01-01T00:00:00Z");
  await f.write(second, "stale.txt", "left by someone before\n");
  await fs.utimes(path.join(second, "stale.txt"), old, old);
  await f.start(main, "one");
  await f.write(second, "committed.txt", "session\n");
  await git(second, ["add", "committed.txt"]);
  await git(second, ["commit", "--quiet", "-m", "session"]);
  await f.write(second, "dirty.txt", "session\n");
  await fs.rm(path.join(second, "file.txt"));
  await f.stop("one", main, second);
  assert.deepEqual(await f.turns(second), [
    { session: "one", checkout: "second", files: ["committed.txt", "dirty.txt", "file.txt"] },
  ]);
  assert.deepEqual(await f.turns(main), []);
});

test("a worktree another session started in keeps its work for that session", async (t) => {
  const f = await fixture(t);
  const main = await f.project("main");
  const linked = await f.worktree(main, "linked");
  await f.start(main, "one");
  await f.start(linked, "two");
  await f.write(main, "one.txt", "one\n");
  await f.commit(main);
  await f.write(linked, "two.txt", "two\n");
  await f.commit(linked);
  await git(main, ["merge", "--quiet", "--no-edit", "linked"]);
  await f.stop("one", main);
  assert.deepEqual(await f.turns(main), [{ session: "one", checkout: "main", files: ["one.txt"] }]);
  await f.stop("two", linked);
  assert.deepEqual(await f.turns(main), [
    { session: "two", checkout: "linked", files: ["two.txt"] },
    { session: "one", checkout: "main", files: ["one.txt"] },
  ]);
});

test("worktrees that have not moved during the session are left alone", async (t) => {
  const f = await fixture(t);
  const main = await f.project("main");
  const idle = await f.worktree(main, "idle");
  await f.write(idle, "left.txt", "uncommitted before\n");
  await f.start(main, "one");
  await f.write(main, "here.txt", "start\n");
  await f.stop("one", main);
  assert.deepEqual(
    (await f.turns(main)).map((turn) => turn.checkout),
    ["main"],
  );
  assert.equal(
    (await fs.readdir(path.join(main, ".tent/temp/stop-snapshots"))).length,
    1,
    "no other worktree is even read",
  );
});

test("a Node problem is reported once for all of a Workspace's checkouts", async (t) => {
  const f = await fixture(t);
  const main = await f.project("main");
  const linked = await f.worktree(main, "linked");
  await f.start(main, "one");
  await fs.mkdir(path.join(main, ".tent/Broken"));
  await fs.writeFile(path.join(main, ".tent/Broken/Broken.md"), "---\nid: node-bad000\n---\n");
  const said = await f.stop("one", main, linked);
  assert.equal(said.match(/Broken\.md/g)?.length, 1);
  assert.equal(await f.stop("one", main, linked), "{}\n");
  assert.equal(await f.stop("one", main), "{}\n");
});
