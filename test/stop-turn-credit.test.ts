import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { observeStopChanges, settleStartBaseline } from "../src/fs/stop-snapshot.js";

const execute = promisify(execFile);
const scratch = fileURLToPath(new URL("../.scratch/stop-turn-credit/", import.meta.url));

/** Two files of nine lines, so edits at both ends merge without a conflict. */
const lines = (first = "1", last = "9") => [first, 2, 3, 4, 5, 6, 7, 8, last, ""].join("\n");

async function fixture(t: TestContext) {
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "case-"));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }));
  const checkout = path.join(root, "checkout");
  const system = path.join(root, "system");
  await fs.mkdir(checkout);

  async function run(cwd: string, args: string[], env: Record<string, string> = {}) {
    const inherited = Object.entries(process.env).filter(
      ([key]) => !key.toUpperCase().startsWith("GIT_"),
    );
    return (
      await execute("git", ["-C", cwd, ...args], {
        windowsHide: true,
        env: { ...Object.fromEntries(inherited), GIT_EDITOR: "true", ...env },
      })
    ).stdout;
  }
  const git = (...args: string[]) => run(checkout, args);
  /** For commands expected to stop on a conflict. */
  const conflict = (...args: string[]) => assert.rejects(git(...args));
  await git("init", "-b", "main", "--quiet");
  await git("config", "user.name", "Credit Test");
  await git("config", "user.email", "credit@example.invalid");
  await git("config", "commit.gpgsign", "false");
  await git("config", "core.autocrlf", "false");

  const write = (file: string, contents: string, cwd = checkout) =>
    fs.writeFile(path.join(cwd, file), contents);
  async function commit(message: string, cwd = checkout, env?: Record<string, string>) {
    await run(cwd, ["add", "-A"]);
    await run(cwd, ["commit", "--quiet", "-m", message], env);
  }
  async function change(file: string, contents: string, message = `change ${file}`) {
    await write(file, contents);
    await commit(message);
  }
  /** Commits made on another branch, leaving the checkout back on main. */
  async function elsewhere(branch: string, files: Record<string, string>) {
    await git("switch", "--quiet", "-c", branch);
    for (const [file, contents] of Object.entries(files))
      await change(file, contents, `${branch} ${file}`);
    await git("switch", "--quiet", "main");
  }
  async function stop(at = checkout) {
    const observed = await observeStopChanges(system, at);
    await observed.settle();
    return observed.files;
  }

  for (const file of ["a.txt", "b.txt", "c.txt", "shared.txt"]) await write(file, lines());
  await commit("base");
  return { root, checkout, system, git, run, conflict, write, commit, change, elsewhere, stop };
}

/** `main` and `other` each changed the same line of shared.txt; `other` also changed b.txt. */
async function diverged(t: TestContext) {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": lines("other"), "shared.txt": lines("other") });
  await f.change("shared.txt", lines("main"));
  await f.stop();
  return f;
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function scenario(name: string, body: (t: TestContext) => Promise<void>) {
  test(`turn credit: ${name}`, body);
}

async function credited(f: Fixture, expected: string[]) {
  assert.deepEqual(await f.stop(), expected);
  assert.deepEqual(await f.stop(), [], "the next turn repeats nothing");
}

async function prepared(t: TestContext) {
  const f = await fixture(t);
  await f.stop();
  return f;
}

scenario("a plain commit", async (t) => {
  const f = await prepared(t);
  await f.change("a.txt", "turn\n");
  await credited(f, ["a.txt"]);
});

scenario("a commit with an uncommitted edit and an untracked file", async (t) => {
  const f = await prepared(t);
  await f.change("a.txt", "turn\n");
  await f.write("b.txt", "uncommitted\n");
  await f.write("new.txt", "untracked\n");
  await credited(f, ["a.txt", "b.txt", "new.txt"]);
});

scenario("an amend credits what it added", async (t) => {
  const f = await fixture(t);
  await f.change("a.txt", "earlier turn\n");
  await f.stop();
  await f.write("b.txt", "amended in\n");
  await f.git("add", "-A");
  await f.git("commit", "--quiet", "--amend", "--no-edit");
  await f.write("c.txt", "uncommitted\n");
  await credited(f, ["b.txt", "c.txt"]);
});

scenario("a fast-forward merge brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("merge", "--quiet", "other");
  await f.write("a.txt", "uncommitted\n");
  await credited(f, ["a.txt"]);
});

scenario("an edit on top of a fast-forward is credited", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n", "c.txt": "other\n" });
  await f.stop();
  await f.git("merge", "--quiet", "other");
  await f.change("b.txt", "turn\n");
  await f.write("c.txt", "turn, uncommitted\n");
  await credited(f, ["b.txt", "c.txt"]);
});

scenario("an edit that restores the old content after a fast-forward is credited", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n", "c.txt": "other\n" });
  await f.stop();
  await f.git("merge", "--quiet", "other");
  await f.change("b.txt", lines());
  await f.write("c.txt", lines());
  await credited(f, ["b.txt", "c.txt"]);
});

scenario("a merge --no-ff brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("merge", "--quiet", "--no-ff", "--no-edit", "other");
  await credited(f, []);
});

scenario("a clean merge of two histories brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n", "shared.txt": lines("other") });
  await f.change("shared.txt", lines("1", "main"));
  await f.stop();
  await f.change("a.txt", "turn\n");
  await f.git("merge", "--quiet", "--no-edit", "other");
  await f.write("c.txt", "uncommitted\n");
  await credited(f, ["a.txt", "c.txt"]);
});

for (const [side, resolution] of [
  ["a new text", lines("resolved")],
  ["our side", lines("main")],
  ["their side", lines("other")],
] as const) {
  scenario(`a merge conflict resolved by hand with ${side}`, async (t) => {
    const f = await diverged(t);
    await f.conflict("merge", "--no-edit", "other");
    await f.write("shared.txt", resolution);
    await f.commit("resolved");
    await credited(f, ["shared.txt"]);
  });
}

scenario("an extra edit made inside a merge commit", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("merge", "--quiet", "--no-ff", "--no-commit", "other");
  await f.write("c.txt", "edited during the merge\n");
  await f.commit("merge with an edit");
  await credited(f, ["c.txt"]);
});

scenario("a merge left in conflict, resolved in the next turn", async (t) => {
  const f = await diverged(t);
  await f.conflict("merge", "--no-edit", "other");
  // Mid-merge the brought files are uncommitted, and Git records nothing that tells them apart.
  assert.deepEqual(await f.stop(), ["b.txt", "shared.txt"]);
  await f.write("shared.txt", lines("resolved"));
  await f.commit("resolved");
  await credited(f, ["shared.txt"]);
});

scenario("a rebase onto a moved main brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.git("switch", "--quiet", "-c", "work");
  await f.change("a.txt", "earlier turn\n");
  await f.change("shared.txt", lines("work"));
  await f.git("switch", "--quiet", "main");
  await f.change("b.txt", "main\n");
  await f.change("shared.txt", lines("1", "main"));
  await f.git("switch", "--quiet", "work");
  await f.stop();
  await f.git("rebase", "--quiet", "main");
  await f.write("c.txt", "uncommitted\n");
  await credited(f, ["c.txt"]);
});

scenario("the apply backend's rebase brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.git("switch", "--quiet", "-c", "work");
  await f.change("a.txt", "earlier turn\n");
  await f.git("switch", "--quiet", "main");
  await f.change("b.txt", "main\n");
  await f.git("switch", "--quiet", "work");
  await f.stop();
  await f.git("rebase", "--quiet", "--apply", "main");
  await credited(f, []);
});

scenario("a commit made and then rebased in the same turn", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.git("switch", "--quiet", "-c", "work");
  await f.stop();
  await f.change("a.txt", "turn\n");
  await f.git("rebase", "--quiet", "other");
  await credited(f, ["a.txt"]);
});

for (const [side, resolution] of [
  ["a new text", lines("resolved")],
  ["the replayed side", lines("main")],
] as const) {
  scenario(`a rebase conflict resolved by hand with ${side}`, async (t) => {
    const f = await diverged(t);
    // Replays main's change of shared.txt onto other.
    await f.conflict("rebase", "other");
    await f.write("shared.txt", resolution);
    await f.git("add", "-A");
    await f.git("rebase", "--continue");
    await credited(f, ["shared.txt"]);
  });
}

scenario("a rebase conflict resolved to the upstream side, which drops the commit", async (t) => {
  const f = await diverged(t);
  await f.conflict("rebase", "other");
  await f.write("shared.txt", lines("other"));
  await f.git("add", "-A");
  await f.git("rebase", "--continue");
  await credited(f, ["shared.txt"]);
});

scenario("a rebase conflict continued in a later turn", async (t) => {
  const f = await diverged(t);
  await f.conflict("rebase", "other");
  await f.stop();
  await f.write("shared.txt", lines("resolved"));
  await f.git("add", "-A");
  await f.git("rebase", "--continue");
  await credited(f, ["shared.txt"]);
});

scenario("an edit made while an interactive rebase waits", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.git("switch", "--quiet", "-c", "work");
  await f.change("a.txt", "earlier turn\n");
  await f.stop();
  await f.run(f.checkout, ["rebase", "--quiet", "-i", "other"], {
    GIT_SEQUENCE_EDITOR: "sed -i.bak s/^pick/edit/",
  });
  await f.write("c.txt", "amended during the rebase\n");
  await f.git("add", "-A");
  await f.git("commit", "--quiet", "--amend", "--no-edit");
  await f.git("rebase", "--continue");
  await credited(f, ["c.txt"]);
});

scenario("squashing earlier commits during a rebase brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.git("switch", "--quiet", "-c", "work");
  await f.change("a.txt", "one\n");
  await f.change("c.txt", "two\n");
  await f.stop();
  await f.run(f.checkout, ["rebase", "--quiet", "-i", "other"], {
    GIT_SEQUENCE_EDITOR: "sed -i.bak 2s/^pick/fixup/",
  });
  await credited(f, []);
});

scenario("a cherry-pick brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n", "shared.txt": lines("other") });
  await f.change("shared.txt", lines("1", "main"));
  await f.stop();
  await f.git("cherry-pick", "other~1", "other");
  await f.write("c.txt", "uncommitted\n");
  await credited(f, ["c.txt"]);
});

scenario("a commit made and then cherry-picked in the same turn", async (t) => {
  const f = await prepared(t);
  await f.git("switch", "--quiet", "-c", "work");
  await f.change("a.txt", "turn\n");
  await f.git("switch", "--quiet", "main");
  await f.git("cherry-pick", "work");
  await credited(f, ["a.txt"]);
});

for (const [side, resolution, finish] of [
  ["--continue", lines("resolved"), ["cherry-pick", "--continue"]],
  ["git commit", lines("resolved"), ["commit", "--quiet", "--no-edit"]],
] as const) {
  scenario(`a cherry-pick conflict resolved by hand, finished with ${side}`, async (t) => {
    const f = await diverged(t);
    await f.conflict("cherry-pick", "other");
    await f.write("shared.txt", resolution);
    await f.git("add", "-A");
    await f.git(...finish);
    await credited(f, ["shared.txt"]);
  });
}

async function remote(t: TestContext) {
  const f = await fixture(t);
  const clone = path.join(f.root, "clone");
  await f.run(f.root, ["clone", "--quiet", "-c", "core.autocrlf=false", f.checkout, clone]);
  for (const [key, value] of [
    ["user.name", "Elsewhere"],
    ["user.email", "elsewhere@example.invalid"],
    ["commit.gpgsign", "false"],
    ["core.autocrlf", "false"],
  ])
    await f.run(clone, ["config", key!, value!]);
  const pull = (...args: string[]) => f.run(clone, ["pull", "--quiet", ...args]);
  return { ...f, clone, pull };
}

for (const mode of ["--ff-only", "--no-rebase", "--rebase"] as const) {
  scenario(`a pull ${mode} brings nothing of its own`, async (t) => {
    const f = await remote(t);
    if (mode !== "--ff-only") {
      await f.write("a.txt", "earlier turn\n", f.clone);
      await f.commit("local", f.clone);
    }
    await f.stop(f.clone);
    await f.change("b.txt", "remote\n");
    await f.pull(mode, "--no-edit");
    await f.write("c.txt", "uncommitted\n", f.clone);
    assert.deepEqual(await f.stop(f.clone), ["c.txt"]);
  });
}

scenario("a reset back credits the files it took back", async (t) => {
  const f = await fixture(t);
  await f.change("a.txt", "earlier turn\n");
  await f.stop();
  await f.git("reset", "--quiet", "--hard", "HEAD~1");
  await f.write("b.txt", "uncommitted\n");
  await credited(f, ["a.txt", "b.txt"]);
});

scenario("a soft reset changes no content", async (t) => {
  const f = await fixture(t);
  await f.change("a.txt", "earlier turn\n");
  await f.stop();
  await f.git("reset", "--quiet", "--soft", "HEAD~1");
  await credited(f, []);
});

scenario("squashing earlier commits by reset changes no content", async (t) => {
  const f = await fixture(t);
  await f.change("a.txt", "one\n");
  await f.change("b.txt", "two\n");
  await f.stop();
  await f.git("reset", "--quiet", "--soft", "HEAD~2");
  await f.git("commit", "--quiet", "-m", "squashed");
  await credited(f, []);
});

scenario("a commit pulled in and reset away leaves nothing", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("merge", "--quiet", "other");
  await f.git("reset", "--quiet", "--hard", "HEAD~1");
  await credited(f, []);
});

scenario("switching branches brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("switch", "--quiet", "other");
  await credited(f, []);
});

scenario("two sessions in two worktrees each keep their own work", async (t) => {
  const f = await fixture(t);
  const linked = path.join(f.root, "linked");
  await f.git("worktree", "add", "--quiet", "-b", "linked", linked);
  await settleStartBaseline(f.system, f.checkout);
  await settleStartBaseline(f.system, linked);
  await f.change("a.txt", "main session\n");
  await f.write("b.txt", "linked session\n", linked);
  await f.commit("linked", linked);
  assert.deepEqual(await f.stop(), ["a.txt"]);
  assert.deepEqual(await f.stop(linked), ["b.txt"]);
  await f.git("merge", "--quiet", "--no-edit", "linked");
  assert.deepEqual(await f.stop(), []);
  await f.run(linked, ["rebase", "--quiet", "main"]);
  await f.write("c.txt", "linked, uncommitted\n", linked);
  assert.deepEqual(await f.stop(linked), ["c.txt"]);
});

scenario("backdated committer times change nothing", async (t) => {
  const f = await fixture(t);
  const past = { GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z" };
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.write("a.txt", "turn\n");
  await f.commit("backdated", f.checkout, past);
  await f.run(f.checkout, ["merge", "--quiet", "--no-edit", "other"], past);
  await credited(f, ["a.txt"]);
});

scenario("a branch moved without HEAD's log falls back to every changed path", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("update-ref", "refs/heads/main", "other");
  await f.git("reset", "--quiet", "--hard");
  assert.deepEqual(await f.stop(), ["b.txt"]);
});

scenario("without a reflog every changed path counts", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("merge", "--quiet", "other");
  await fs.rm(path.join(f.checkout, ".git/logs/HEAD"));
  await credited(f, ["b.txt"]);
});

scenario("a stash of earlier uncommitted work is credited as taken away", async (t) => {
  const f = await prepared(t);
  await f.write("a.txt", "earlier turn\n");
  await f.stop();
  await f.git("stash", "--quiet");
  await credited(f, ["a.txt"]);
});

scenario("a cherry-pick without committing counts what it left uncommitted", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("cherry-pick", "--no-commit", "other");
  await credited(f, ["b.txt"]);
});

scenario("a squash merge committed counts the squashed files", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.stop();
  await f.git("merge", "--quiet", "--squash", "other");
  await f.git("commit", "--quiet", "-m", "squashed");
  await credited(f, ["b.txt"]);
});

scenario("a revert is credited", async (t) => {
  const f = await fixture(t);
  await f.change("a.txt", "earlier turn\n");
  await f.stop();
  await f.git("revert", "--no-edit", "HEAD");
  await credited(f, ["a.txt"]);
});

scenario("a rebase that keeps merges brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("onto", { "c.txt": "onto\n" });
  await f.git("switch", "--quiet", "-c", "work");
  await f.change("a.txt", "one\n");
  await f.git("switch", "--quiet", "-c", "side");
  await f.change("b.txt", "two\n");
  await f.git("switch", "--quiet", "work");
  await f.git("merge", "--quiet", "--no-ff", "--no-edit", "side");
  await f.stop();
  await f.git("rebase", "--quiet", "--rebase-merges", "onto");
  await credited(f, []);
});

scenario("a rebase skipping commits already upstream brings nothing of its own", async (t) => {
  const f = await fixture(t);
  await f.git("switch", "--quiet", "-c", "work");
  await f.change("shared.txt", lines("work"));
  await f.change("a.txt", "work\n");
  await f.git("switch", "--quiet", "main");
  await f.git("cherry-pick", "work~1");
  await f.change("shared.txt", lines("main, afterwards"));
  await f.git("switch", "--quiet", "work");
  await f.stop();
  await f.git("rebase", "--quiet", "main");
  await credited(f, []);
});

scenario("an aborted merge leaves nothing", async (t) => {
  const f = await diverged(t);
  await f.conflict("merge", "--no-edit", "other");
  await f.git("merge", "--abort");
  await credited(f, []);
});

scenario("a commit dropped by an interactive rebase is credited as taken back", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  await f.git("switch", "--quiet", "-c", "work");
  await f.change("a.txt", "one\n");
  await f.change("c.txt", "two\n");
  await f.stop();
  await f.run(f.checkout, ["rebase", "--quiet", "-i", "other"], {
    GIT_SEQUENCE_EDITOR: "sed -i.bak 2s/^pick/drop/",
  });
  await credited(f, ["c.txt"]);
});

scenario("a skipped commit is credited as taken back", async (t) => {
  const f = await diverged(t);
  await f.conflict("rebase", "other");
  await f.git("rebase", "--skip");
  await credited(f, ["shared.txt"]);
});

scenario("redoing merges leaves the project's object store as it was", async (t) => {
  const f = await diverged(t);
  await f.conflict("merge", "--no-edit", "other");
  await f.write("shared.txt", lines("resolved"));
  await f.commit("resolved");
  const before = await f.git("count-objects", "-v");
  assert.deepEqual(await f.stop(), ["shared.txt"]);
  assert.equal(await f.git("count-objects", "-v"), before);
  assert.deepEqual(
    (await fs.readdir(path.join(f.system, "temp"))).sort(),
    ["stop-snapshots"],
    "the redone merges' objects are removed",
  );
});

scenario("a cherry-pick of a commit no branch holds any more brings nothing", async (t) => {
  const f = await fixture(t);
  await f.elsewhere("other", { "b.txt": "other\n" });
  const source = (await f.git("rev-parse", "other")).trim();
  await f.git("branch", "--quiet", "-D", "other");
  await f.stop();
  // A later committer time, so the pick is a new commit even within the source's second.
  await f.run(f.checkout, ["cherry-pick", source], { GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z" });
  await credited(f, []);
});

scenario("a cherry-pick that reproduces its source brings nothing", async (t) => {
  const f = await fixture(t);
  const env = { GIT_COMMITTER_DATE: "2001-01-01T00:00:00Z" };
  await f.git("switch", "--quiet", "-c", "other");
  await f.write("b.txt", "other\n");
  await f.commit("other", f.checkout, env);
  await f.git("switch", "--quiet", "main");
  await f.stop();
  await f.run(f.checkout, ["cherry-pick", "other"], env);
  assert.equal(await f.git("rev-parse", "HEAD"), await f.git("rev-parse", "other"));
  await credited(f, []);
});
