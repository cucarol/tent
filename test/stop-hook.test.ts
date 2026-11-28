import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { runTurnHook } from "../src/cli/turn-hook.js";
import { runWorkspaceCommand } from "../src/cli/workspace-commands.js";
import { loadNodeCatalog } from "../src/core/graph/node-catalog.js";
import { captureNativeNodeEdits } from "../src/core/graph/node-native-capture.js";
import { NodeFs } from "../src/fs/node-fs.js";
import { SqliteDocumentHistory } from "../src/fs/sqlite-history.js";
import { initializeTentWorkspace } from "../src/fs/workspace-init.js";
import { openTestFs, removeTestFixture } from "./node-fs.js";

const execute = promisify(execFile);
const scratch = fileURLToPath(new URL("../.scratch/stop-integration/", import.meta.url));
const serialize = (reason: string) => JSON.stringify({ decision: "block", reason }) + "\n";

async function git(root: string, ...args: string[]) {
  return (
    await execute("git", ["-C", root, ...args], {
      windowsHide: true,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("GIT_")),
      ),
    })
  ).stdout;
}

async function fixture(t: TestContext, repository = true) {
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "case-"));
  t.after(() =>
    removeTestFixture(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }),
  );
  const checkout = path.join(root, "main checkout");
  await fs.mkdir(checkout);
  if (repository) {
    await git(checkout, "init", "--quiet", "-b", "main");
    await git(checkout, "config", "user.name", "Stop Integration");
    await git(checkout, "config", "user.email", "stop@example.invalid");
    await git(checkout, "config", "commit.gpgsign", "false");
    await git(checkout, "config", "core.autocrlf", "false");
    await git(checkout, "config", "core.longpaths", "true");
  }
  await initializeTentWorkspace(checkout);
  await fs.writeFile(path.join(checkout, ".gitignore"), ".tent/\n.worktrees/\n");
  const systemRoot = path.join(checkout, ".tent");
  const adapter = openTestFs(systemRoot);
  const initialized = new Set<string>();
  let nextId = 0;
  async function write(file: string, raw: string, target = checkout) {
    await fs.mkdir(path.dirname(path.join(target, file)), { recursive: true });
    await fs.writeFile(path.join(target, file), raw);
  }
  async function top(target = systemRoot) {
    if (initialized.has(target)) return;
    await write("Top/Top.md", "---\nid: node-top000\ntype: goal\n---\n", target);
    initialized.add(target);
  }
  async function node(
    name: string,
    metadata: string,
    body = "SECRET_NODE_BODY",
    target = systemRoot,
  ) {
    await top(target);
    const file = `Top/${name}/${name}.md`;
    const id = `node-${(++nextId).toString(36).padStart(6, "0")}`;
    const raw = `---\nid: ${id}\ntype: prompt\n${metadata}\n---\n${body}\n`;
    await write(file, raw, target);
    return { file, raw, absolute: path.join(target, file) };
  }
  async function seal(target = adapter, pending = false) {
    assert.deepEqual((await captureNativeNodeEdits(target)).invalidNodes, []);
    if (pending) return;
    assert.ok(target.history instanceof SqliteDocumentHistory);
    // Keep setup graph events outside the project changes this test will observe.
    await target.history.capture(
      [],
      { operation: "document.capture" },
      {
        checkout,
        host: "codex",
        session: null,
        title: null,
        followsStop: false,
        files: [],
      },
    );
  }
  async function commit() {
    await git(checkout, "add", "-A");
    await git(checkout, "commit", "--quiet", "-m", "fixture");
  }
  async function stop(cwd = checkout, stopHookActive = false, host = "codex") {
    const output = await runTurnHook(host, { eventName: "Stop", cwd, stopHookActive }, serialize);
    if (output === "{}\n") return undefined;
    const result = JSON.parse(output);
    assert.equal(result.decision, "block");
    assert.equal(typeof result.reason, "string");
    return result.reason as string;
  }
  async function stopTurn(cwd = checkout, stopHookActive = false, target = adapter) {
    assert.ok(target.history instanceof SqliteDocumentHistory);
    const revisions = new Map(
      (await target.history.turns.list()).map(({ turn, revision }) => [turn.id, revision]),
    );
    const said = await stop(cwd, stopHookActive);
    const recorded = (await target.history.turns.list()).find(
      ({ turn, revision }) => revisions.get(turn.id) !== revision,
    )?.turn;
    if (!recorded?.files.length) return { said, files: undefined };
    const { byId } = await loadNodeCatalog(target);
    const files = Object.fromEntries(
      recorded.files.map(({ path, nodes }) => [
        path,
        nodes.map((id) => byId.get(id)?.name ?? id).sort(),
      ]),
    );
    return { said, files };
  }
  /** A quiet Stop: each changed file it recorded with its covering Node names, or undefined for none. */
  async function turn(cwd = checkout, stopHookActive = false, target = adapter) {
    const { said, files } = await stopTurn(cwd, stopHookActive, target);
    assert.equal(said, undefined);
    return files;
  }
  return {
    root,
    checkout,
    systemRoot,
    adapter,
    write,
    top,
    node,
    seal,
    commit,
    stop,
    stopTurn,
    turn,
  };
}

test("Git Stop starts from current dirty content and records nothing after repeats or committing those bytes", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base\n");
  await f.node("Exact", "files: [src/a.ts]");
  await f.seal();
  await f.commit();
  await f.write("src/a.ts", "first dirty save\n");
  assert.deepEqual(await f.turn(), { "src/a.ts": ["Exact"] });
  assert.equal(await f.turn(), undefined);
  await f.commit();
  assert.equal(await f.turn(), undefined);
  await f.write("src/a.ts", "new committed save\n");
  await f.commit();
  assert.deepEqual(await f.turn(), { "src/a.ts": ["Exact"] });
  assert.equal(await f.turn(), undefined);
});

for (const initial of ["Rules", "Other"] as const) {
  test(`first Git Stop compares sections to HEAD when ${initial} changes, then prefers only actual sections`, async (t) => {
    const f = await fixture(t);
    const original = "# Rules\nbase rules\n# Other\nbase other\n";
    await f.write("docs/spec.md", original);
    await f.write("docs/whole.md", "whole baseline\n");
    await f.node("Directory", "files: [docs/]");
    await f.node("Section", 'files: ["docs/spec.md#Rules"]');
    await f.node("Whole", "files: [docs/whole.md]");
    await f.seal();
    await f.commit();
    const first =
      initial === "Rules"
        ? original.replace("base rules", "new rules")
        : original.replace("base other", "new other");
    await f.write("docs/spec.md", first);
    await f.write("docs/whole.md", "whole changed\n");
    assert.deepEqual(await f.turn(), {
      "docs/spec.md": [initial === "Rules" ? "Section" : "Directory"],
      "docs/whole.md": ["Whole"],
    });
    const second = first.replace(/(?:base|new) rules/, "later rules");
    await f.write("docs/spec.md", second);
    assert.deepEqual(await f.turn(), { "docs/spec.md": ["Section"] });
    await f.write("docs/spec.md", second.replace(/(?:base|new) other/, "later other"));
    assert.deepEqual(await f.turn(), { "docs/spec.md": ["Directory"] });
    assert.equal(await f.turn(), undefined);
  });
}

test("clean Stops do not open linked section bodies; the first later edit compares the previous HEAD", async (t) => {
  const f = await fixture(t);
  const original = "# Rules\nOriginal rules\n# Other\nOriginal other\n";
  await f.write("docs/spec.md", original);
  await f.node("Directory", "files: [docs/]");
  await f.node("Section", 'files: ["docs/spec.md#Rules"]');
  await f.seal();
  await f.commit();
  const linked = path.join(f.root, "clean linked checkout");
  await git(f.checkout, "worktree", "add", "--quiet", "-b", "clean-linked", linked);
  const sources = [f.checkout, linked].map((root) => path.join(root, "docs/spec.md"));
  const denied = Object.assign(new Error("Clean section body must not be opened"), {
    code: "EACCES",
  });
  const readFile = fs.readFile;
  let reads = 0;
  const mocked = t.mock.method(fs, "readFile", (...args: Parameters<typeof readFile>) => {
    if (sources.some((file) => path.relative(file, String(args[0])) === "")) {
      reads++;
      throw denied;
    }
    return readFile(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(await f.turn(), undefined);
    assert.equal(await f.turn(linked), undefined);
    assert.equal(reads, 0, "clean source bodies are outside the Stop observation");
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  const edited = original.replace("Original rules", "New committed rules");
  await f.write("docs/spec.md", edited);
  await f.commit();
  assert.deepEqual(await f.turn(), { "docs/spec.md": ["Section"] });
  await f.write("docs/spec.md", edited, linked);
  assert.deepEqual(await f.turn(linked), { "docs/spec.md": ["Section"] });
  assert.equal(await f.turn(), undefined);
});

test("a newly linked section stays unknown when its preceding Stop observed dirty file bytes", async (t) => {
  const f = await fixture(t);
  await f.write("docs/spec.md", "# Rules\nOriginal rules\n# Other\nOriginal other\n");
  await f.node("Directory", "files: [docs/]");
  await f.seal();
  await f.commit();
  await f.write(
    "docs/spec.md",
    "# Rules\nPreviously observed dirty rules\n# Other\nOriginal other\n",
  );
  assert.deepEqual(await f.turn(), { "docs/spec.md": ["Directory"] });
  await f.node("Section", 'files: ["docs/spec.md#Rules"]');
  await f.seal();
  await f.write(
    "docs/spec.md",
    "# Rules\nPreviously observed dirty rules\n# Other\nChanged other\n",
  );
  assert.deepEqual(await f.turn(), { "docs/spec.md": ["Directory"] });
  await f.write("docs/spec.md", "# Rules\nLater rules with a recorded fingerprint\n");
  assert.deepEqual(await f.turn(), { "docs/spec.md": ["Section"] });
});

test("Stop without a Git checkout stays silent, retains no native Node edits and creates no snapshot", async (t) => {
  const f = await fixture(t, false);
  await f.write("docs/spec.md", "# Rules\nOriginal section\n");
  const node = await f.node("Section", 'files: ["docs/spec.md#Rules"]');
  const head = await f.adapter.history.currentCommit();
  const temp = path.join(f.systemRoot, "temp");
  const before = await fs.readdir(temp, { recursive: true });
  // Scratch lives inside this task's Git checkout. Hide only its unrelated
  // ancestor markers so this fixture represents a genuinely non-Git directory.
  const outsideMarker = (filename: unknown) => {
    const value = String(filename);
    const relative = path.relative(f.root, value);
    return (
      path.basename(value) === ".git" &&
      (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    );
  };
  const absent = () =>
    Promise.reject(Object.assign(new Error("No fixture Git owner"), { code: "ENOENT" }));
  const stat = fs.stat,
    lstat = fs.lstat;
  const statMock = t.mock.method(fs, "stat", (...args: Parameters<typeof stat>) =>
    outsideMarker(args[0]) ? absent() : stat(...args),
  );
  const lstatMock = t.mock.method(fs, "lstat", (...args: Parameters<typeof lstat>) =>
    outsideMarker(args[0]) ? absent() : lstat(...args),
  );
  syncBuiltinESMExports();
  try {
    assert.equal(await f.stop(), undefined);
    await f.write("docs/spec.md", "# Rules\nChanged section\n");
    const edited = node.raw + "\nUncaptured native edit.\n";
    await f.write(node.file, edited, f.systemRoot);
    assert.equal(await f.stop(), undefined);
    assert.equal(await f.adapter.history.currentCommit(), head);
    assert.deepEqual(await f.adapter.history.retainedPaths(), []);
    assert.equal(await f.adapter.readFile(node.file), edited);
    assert.deepEqual(await fs.readdir(temp, { recursive: true }), before);
    for (const directory of ["stop-snapshots", "stop-checkouts", "section-fingerprints"])
      await assert.rejects(fs.access(path.join(temp, directory)), { code: "ENOENT" });
  } finally {
    statMock.mock.restore();
    lstatMock.mock.restore();
    syncBuiltinESMExports();
  }
});

test("Stop maps a nested Git Workspace and its linked checkout to the same Nodes", async (t) => {
  const f = await fixture(t);
  const prefix = "packages/app";
  const workspace = path.join(f.checkout, prefix);
  await fs.mkdir(workspace, { recursive: true });
  await initializeTentWorkspace(workspace);
  const system = path.join(workspace, ".tent");
  const adapter = openTestFs(system);
  const original = "# Rules\nbase\n# Other\nbase\n";
  await f.write(`${prefix}/docs/spec.md`, original);
  await f.write("docs/spec.md", original);
  await f.node("Directory", "files: [docs/]", "NESTED_BODY", system);
  await f.node("Section", 'files: ["docs/spec.md#Rules"]', "NESTED_BODY", system);
  await f.seal(adapter);
  await f.commit();
  await f.write("docs/spec.md", original.replace("base", "outside Workspace"));
  assert.equal(
    await f.turn(workspace, false, adapter),
    undefined,
    "repository paths outside the Workspace are not this Workspace's changes",
  );
  const changed = original.replace("# Rules\nbase", "# Rules\nshared change");
  await f.write(`${prefix}/docs/spec.md`, changed);
  assert.deepEqual(await f.turn(workspace, false, adapter), { "docs/spec.md": ["Section"] });
  const linked = path.join(f.root, "linked nested checkout");
  await git(f.checkout, "worktree", "add", "--quiet", "-b", "nested-linked", linked);
  const linkedWorkspace = path.join(linked, prefix);
  assert.equal(await f.turn(linkedWorkspace, false, adapter), undefined);
  await f.write(`${prefix}/docs/spec.md`, changed, linked);
  assert.deepEqual(await f.turn(linkedWorkspace, false, adapter), {
    "docs/spec.md": ["Section"],
  });
  await f.write(
    `${prefix}/docs/spec.md`,
    changed.replace("# Other\nbase", "# Other\nlinked other"),
    linked,
  );
  assert.deepEqual(await f.turn(linkedWorkspace, false, adapter), {
    "docs/spec.md": ["Directory"],
  });
  assert.equal(await f.turn(workspace, false, adapter), undefined);
  const foreign = path.join(linkedWorkspace, "foreign repository");
  await fs.mkdir(foreign);
  await git(foreign, "init", "--quiet", "-b", "foreign");
  await f.write("src/foreign.ts", "unrelated nested repository", foreign);
  assert.equal(
    await f.stop(foreign),
    undefined,
    "an independent nested Git boundary cannot borrow the parent Tent",
  );
});

test("Stop propagates real Git failures instead of silently treating a checkout as absent", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  await f.node("Exact", "files: [src/a.ts]");
  await f.seal();
  await f.commit();
  await f.write("src/a.ts", "changed");
  await fs.writeFile(path.join(f.checkout, ".git/config"), "[broken");
  let serialized = 0;
  await assert.rejects(
    runTurnHook("codex", { eventName: "Stop", cwd: f.checkout }, (reason) => {
      serialized++;
      return serialize(reason);
    }),
    /bad config|fatal/i,
  );
  assert.equal(serialized, 0);
  await assert.rejects(fs.access(path.join(f.systemRoot, "temp/stop-snapshots")), {
    code: "ENOENT",
  });
});

test("linked worktrees share the main Nodes while snapshots and section records stay isolated", async (t) => {
  const f = await fixture(t);
  const original = "# Rules\nbase\n# Other\nbase\n";
  await f.write("docs/spec.md", original);
  await f.adapter.writeFile("Top/Top.md", "---\nid: node-top000\ntype: goal\n---\n");
  await f.adapter.writeFile(
    "Top/Directory/Directory.md",
    "---\nid: node-dir000\ntype: prompt\nfiles: [docs/]\n---\n",
  );
  await f.adapter.writeFile(
    "Top/Section/Section.md",
    '---\nid: node-sec000\ntype: prompt\nfiles: ["docs/spec.md#Rules"]\n---\n',
  );
  const covered = (name: string) => ({ "docs/spec.md": [name] });
  await f.seal(f.adapter, true);
  await f.commit();
  const linked = path.join(f.root, "linked checkout");
  await git(f.checkout, "worktree", "add", "--quiet", "-b", "linked", linked);
  assert.equal(await f.turn(), undefined);
  assert.equal(await f.turn(linked), undefined);
  const common = original.replace("# Rules\nbase", "# Rules\ncommon change");
  await f.write("docs/spec.md", common);
  assert.deepEqual(await f.turn(), covered("Section"));
  await f.write("docs/spec.md", common, linked);
  assert.deepEqual(
    await f.turn(linked),
    covered("Section"),
    "identical bytes are still a change in the other checkout",
  );
  const linkedOnly = common.replace("common change", "linked-only rules");
  await f.write("docs/spec.md", linkedOnly, linked);
  assert.deepEqual(await f.turn(linked), covered("Section"));
  await f.write("docs/spec.md", common.replace("# Other\nbase", "# Other\nmain-only other"));
  assert.deepEqual(
    await f.turn(),
    covered("Directory"),
    "linked Rules cannot replace the main section baseline",
  );
  await f.write(
    "docs/spec.md",
    linkedOnly.replace("# Other\nbase", "# Other\nlinked-only other"),
    linked,
  );
  assert.deepEqual(await f.turn(linked), covered("Directory"));
  assert.equal(await f.turn(), undefined);
  assert.equal(await f.turn(linked), undefined);
});

test("check and Stop look for missing materials in the repository's other worktrees", async (t) => {
  const f = await fixture(t);
  await f.top();
  await f.seal();
  await f.write("main-only.txt", "main\n");
  await f.commit();

  const linked = path.join(f.root, "linked checkout");
  await git(f.checkout, "worktree", "add", "--quiet", "--detach", linked);
  await git(linked, "rm", "main-only.txt");
  await f.write("linked-only.txt", "linked\n", linked);
  await git(linked, "add", "linked-only.txt");
  await git(linked, "commit", "--quiet", "-m", "linked files");
  assert.equal(await f.turn(linked), undefined);

  await f.write("docs/worktree.md", "# Scope\nNew worktree content\n", linked);
  const options = { cwd: linked, workspace: f.checkout, json: true };
  const created = await runNodeCommand(
    "create",
    [
      "Worktree output",
      "--type",
      "output",
      "--parent",
      "node-top000",
      "--file",
      "docs/worktree.md",
      "--file",
      "docs/",
      "--file",
      "docs/work*",
      "--file",
      "docs/worktree.md#Scope",
    ],
    options,
  );
  assert.equal(created.exitCode, 0, created.stderr);
  assert.deepEqual(await f.turn(linked), { "docs/worktree.md": ["Worktree output"] });
  assert.deepEqual(JSON.parse(created.stdout).problems, []);

  const linkedCheck = await runWorkspaceCommand("check", [], options);
  assert.equal(linkedCheck.exitCode, 0, linkedCheck.stdout + linkedCheck.stderr);
  const mainOptions = { ...options, cwd: f.checkout };
  const mainCheck = await runWorkspaceCommand("check", [], mainOptions);
  assert.equal(mainCheck.exitCode, 0, mainCheck.stderr + mainCheck.stdout);

  await f.write("reports/main-only.md", "# Untracked report\n");
  await f.node("Main material", "files: [reports/main-only.md]");
  assert.equal(await f.turn(linked), undefined);
  const reverseCheck = await runWorkspaceCommand("check", [], options);
  assert.equal(reverseCheck.exitCode, 0, reverseCheck.stderr + reverseCheck.stdout);

  await f.write("docs/worktree.md", "# Different heading\n");
  const wrongSection = await runWorkspaceCommand("check", [], mainOptions);
  assert.equal(wrongSection.exitCode, 1);
  assert.deepEqual(
    JSON.parse(wrongSection.stdout).issues.map(
      ({ kind, file }: { kind: string; file: string }) => ({
        kind,
        file,
      }),
    ),
    [{ kind: "missing-material-section", file: "docs/worktree.md#Scope" }],
  );

  await f.node("Missing", "files: [missing-in-all-checkouts.md]");
  const problems = await f.stop(linked);
  assert.match(problems ?? "", /files names missing-in-all-checkouts\.md, which is not there/);
  assert.doesNotMatch(problems ?? "", /main-only\.md/);
  const linkedScan = await runWorkspaceCommand("scan", [], options);
  assert.equal(linkedScan.exitCode, 1);
  assert.match(linkedScan.stdout, /linked-only\.txt/);
  assert.doesNotMatch(linkedScan.stdout, /main-only\.txt/);
  const mainScan = await runWorkspaceCommand("scan", [], mainOptions);
  assert.equal(mainScan.exitCode, 1);
  assert.match(mainScan.stdout, /main-only\.txt/);
  assert.doesNotMatch(mainScan.stdout, /linked-only\.txt/);
});

test("Stop captures valid native edits, records their coverage and lists problems without bodies", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base a");
  await f.write("src/z.ts", "base z");
  const secret = "SECRET_BODY_NOT_OUTPUT_" + "汉".repeat(2000);
  const alpha = await f.node(
    "Alpha",
    "files: [src/a.ts]\nprovenance: [opaque, {by: native}]",
    secret,
  );
  const zulu = await f.node("Zulu", "files: [src/z.ts]", secret);
  const badZ = await f.node("BadZ", "", secret);
  const badA = await f.node("BadA", "", secret);
  const missing = await f.node("Missing", "", secret);
  await f.seal();
  await f.commit();
  const before = (await f.adapter.history.currentCommit())!;
  const native = alpha.raw + "\nNative edit stays exact.\n";
  await f.write(alpha.file, native, f.systemRoot);
  await f.write(badZ.file, badZ.raw.replace("type: prompt", "type: invalid"), f.systemRoot);
  await f.write(badA.file, badA.raw.replace("type: prompt", "type: invalid"), f.systemRoot);
  const missingRaw = missing.raw.replace("type: prompt", "type: prompt\nfiles: [missing.txt]");
  await f.write(missing.file, missingRaw, f.systemRoot);
  await f.write("src/a.ts", "changed a");
  await f.write("src/z.ts", "changed z");
  const { said: output, files } = await f.stopTurn();
  assert.deepEqual(files, { "src/a.ts": ["Alpha"], "src/z.ts": ["Zulu"] });
  assert.equal(
    output,
    "These Tent files have problems:\n" +
      ["BadA", "BadZ"]
        .map(
          (name) =>
            `- ${path.join(f.systemRoot, "Top", name, `${name}.md`)}: --type is goal, prompt or output.`,
        )
        .join("\n") +
      `\n- ${missing.absolute}: files names missing.txt, which is not there`,
  );
  assert.ok(!output?.includes("SECRET_BODY_NOT_OUTPUT_"));
  assert.ok(!output?.includes("Native edit stays exact"));
  const head = (await f.adapter.history.currentCommit())!;
  assert.notEqual(head, before);
  assert.equal(await f.adapter.history.read({ commit: head, path: alpha.file }), native);
  assert.equal(await f.adapter.history.read({ commit: head, path: badA.file }), badA.raw);
  assert.equal(await f.adapter.history.read({ commit: head, path: badZ.file }), badZ.raw);
  assert.equal(await f.adapter.history.read({ commit: head, path: missing.file }), missingRaw);
  assert.equal(await f.adapter.readFile(zulu.file), zulu.raw);
  assert.equal(await f.adapter.readFile(alpha.file), native);
});

test("invalid Node reminders track changed bytes, recursive Stops, repair and checkout independently", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  const node = await f.node("Bad", "");
  await f.seal();
  await f.commit();
  const linked = path.join(f.root, "invalid linked checkout");
  await git(f.checkout, "worktree", "add", "--quiet", "-b", "invalid-linked", linked);
  const invalid = node.raw.replace("type: prompt", "type: invalid");
  const problem = `These Tent files have problems:\n- ${node.absolute}: --type is goal, prompt or output.`;
  await f.write(node.file, invalid, f.systemRoot);
  assert.equal(await f.stop(), problem);
  assert.equal(await f.stop(), undefined);
  assert.equal(
    await f.stop(linked),
    problem,
    "each checkout observes the shared invalid Node once",
  );
  assert.equal(await f.stop(linked), undefined);
  assert.equal(await f.stop(f.checkout, true), undefined);
  assert.equal(await f.stop(), undefined);
  const nextInvalid = invalid + "\nChanged body with the same metadata error.\n";
  await f.write(node.file, nextInvalid, f.systemRoot);
  assert.equal(await f.stop(), problem, "body changes must renew the same format diagnostic");
  const recursiveInvalid = nextInvalid + "\nAnother native body edit.\n";
  await f.write(node.file, recursiveInvalid, f.systemRoot);
  assert.equal(
    await f.stop(f.checkout, true),
    problem,
    "a recursive Stop reports new problem bytes",
  );
  assert.equal(await f.stop(), undefined);
  await f.write(node.file, node.raw + "\nRepaired native Node.\n", f.systemRoot);
  assert.equal(await f.stop(), undefined);
  const retained = (await f.adapter.history.currentCommit())!;
  await f.write(node.file, recursiveInvalid, f.systemRoot);
  assert.equal(await f.stop(), problem, "repair clears the old problem observation");
  assert.equal(
    await f.adapter.history.currentCommit(),
    retained,
    "invalid bytes never enter history",
  );
});

test("a failed snapshot save does not consume the first invalid native Node reminder", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  await f.top();
  await f.seal();
  await f.commit();
  const node = await f.node("NewBad", "");
  await f.write(node.file, node.raw.replace("type: prompt", "type: invalid"), f.systemRoot);
  const before = await f.adapter.history.currentCommit();
  const error = Object.assign(new Error("Controlled Stop snapshot publication failure"), {
    code: "EIO",
  });
  const snapshotDirectory = path.join(f.systemRoot, "temp/stop-snapshots");
  const rename = fs.rename;
  let failedSaves = 0;
  let serialized = 0;
  const mocked = t.mock.method(fs, "rename", (...args: Parameters<typeof rename>) => {
    if (path.relative(snapshotDirectory, path.dirname(String(args[1]))) === "") {
      failedSaves++;
      throw error;
    }
    return rename(...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      runTurnHook("codex", { eventName: "Stop", cwd: f.checkout }, (reason) => {
        serialized++;
        return serialize(reason);
      }),
      (caught) => caught === error,
    );
    assert.ok(failedSaves > 0);
    assert.equal(serialized, 0);
    assert.equal(await f.adapter.history.currentCommit(), before);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(
    await f.stop(),
    `These Tent files have problems:\n- ${node.absolute}: --type is goal, prompt or output.`,
  );
  assert.equal(await f.stop(), undefined);
  assert.deepEqual(await f.adapter.history.retainedPaths(), ["Top/Top.md"]);
});

test("Stop records every equally specific Node covering a file", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  const names = Array.from({ length: 80 }, (_, index) => `Node${String(index).padStart(3, "0")}`);
  for (const name of names) await f.node(name, "files: [src/a.ts]");
  await f.seal();
  await f.commit();
  await f.write("src/a.ts", "changed");
  assert.deepEqual(await f.turn(), { "src/a.ts": names });
});

test("active Stop remains silent while capturing native edits and settling the current source snapshot", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  const node = await f.node("Exact", "files: [src/a.ts]");
  await f.seal();
  await f.commit();
  await f.write("src/a.ts", "first save");
  assert.deepEqual(await f.turn(), { "src/a.ts": ["Exact"] });
  const raw = node.raw + "\nNative edit during active Stop.\n";
  await f.write(node.file, raw, f.systemRoot);
  await f.write("src/a.ts", "active save");
  assert.deepEqual(await f.turn(f.checkout, true), { "src/a.ts": ["Exact"] });
  const head = (await f.adapter.history.currentCommit())!;
  assert.equal(await f.adapter.history.read({ commit: head, path: node.file }), raw);
  assert.equal(await f.turn(), undefined);
});

test("Stop Node read failures propagate and leave the source change available to retry", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  const node = await f.node("Exact", "files: [src/a.ts]");
  await f.seal();
  await f.commit();
  const before = await f.adapter.history.currentCommit();
  const raw = node.raw + "\nPending valid native edit.\n";
  await f.write(node.file, raw, f.systemRoot);
  await f.write("src/a.ts", "changed");
  let serialized = 0;
  const emit = (reason: string) => {
    serialized++;
    return serialize(reason);
  };
  const error = Object.assign(new Error("Controlled native Node read failure"), {
    code: "EACCES",
  });
  const read = NodeFs.prototype.readFile;
  const mocked = t.mock.method(NodeFs.prototype, "readFile", function (this: NodeFs, file: string) {
    if (file === node.file) throw error;
    return read.call(this, file);
  });
  try {
    await assert.rejects(
      runTurnHook("codex", { eventName: "Stop", cwd: f.checkout }, emit),
      (caught) => caught === error,
    );
    assert.equal(await f.adapter.history.currentCommit(), before);
  } finally {
    mocked.mock.restore();
  }
  assert.equal(serialized, 0, "a failed Stop cannot serialize a success reminder");
  assert.deepEqual(await f.turn(), { "src/a.ts": ["Exact"] });
  const head = (await f.adapter.history.currentCommit())!;
  assert.equal(await f.adapter.history.read({ commit: head, path: node.file }), raw);
});

/** Fails one Stop while reading the graph root. */
async function failOneStop(t: TestContext, checkout: string) {
  const read = NodeFs.prototype.listDir;
  const mocked = t.mock.method(
    NodeFs.prototype,
    "listDir",
    function (this: NodeFs, directory: string) {
      if (directory === "") throw new Error("Controlled graph read failure");
      return read.call(this, directory);
    },
  );
  try {
    await assert.rejects(
      runTurnHook("codex", { eventName: "Stop", cwd: checkout }, serialize),
      /Controlled graph read failure/,
    );
  } finally {
    mocked.mock.restore();
  }
}

test("a failed first Git Stop preserves the HEAD section difference for its successful retry", async (t) => {
  const f = await fixture(t);
  await f.write("docs/spec.md", "# Rules\nbase rules\n# Other\nbase other\n");
  await f.node("Directory", "files: [docs/]");
  await f.node("Section", 'files: ["docs/spec.md#Rules"]');
  await f.seal();
  await f.commit();
  await f.write("docs/spec.md", "# Rules\nchanged rules\n# Other\nbase other\n");
  await failOneStop(t, f.checkout);
  assert.deepEqual(await f.turn(), { "docs/spec.md": ["Section"] });
  assert.equal(await f.turn(), undefined);
});

test("missing section files do not block first Stop coverage; later creation and deletion are each recorded once", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  await f.node("Exact", "files: [src/a.ts]");
  await f.node("Directory", "files: [docs/]");
  await f.node("Missing", 'files: ["docs/missing.md#Rules"]');
  await f.seal();
  await f.commit();
  await f.write("src/a.ts", "changed");
  assert.deepEqual(await f.turn(), { "src/a.ts": ["Exact"] });
  assert.equal(await f.turn(), undefined);
  await f.write("docs/missing.md", "# Rules\nCreated section\n# Other\nUnchanged\n");
  assert.deepEqual(await f.turn(), { "docs/missing.md": ["Directory"] });
  assert.equal(await f.turn(), undefined);
  await f.write("docs/missing.md", "# Rules\nChanged section\n# Other\nUnchanged\n");
  assert.deepEqual(await f.turn(), { "docs/missing.md": ["Missing"] });
  assert.equal(await f.turn(), undefined);
  await fs.unlink(path.join(f.checkout, "docs/missing.md"));
  assert.deepEqual(await f.turn(), { "docs/missing.md": ["Missing"] });
  assert.equal(await f.turn(), undefined);
});

test("a Node reference problem is reported only for a new graph edit", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  await f.write("docs/material.md", "# Needed\nText\n");
  const node = await f.node("Watch", "files: [src/a.ts, docs/material.md]");
  await f.seal();
  await f.commit();
  const problem =
    "These Tent files have problems:\n" +
    `- ${node.absolute}: files names docs/material.md, which is not there`;
  const watched = (...files: string[]) =>
    Object.fromEntries(files.map((file) => [file, ["Watch"]]));
  await fs.unlink(path.join(f.checkout, "docs/material.md"));
  await f.write("src/a.ts", "changed");
  assert.deepEqual(await f.turn(), watched("src/a.ts", "docs/material.md"));
  await f.write(node.file, node.raw + "\nAn edit with a missing reference.\n", f.systemRoot);
  assert.equal(await f.stop(), problem);
  assert.equal(await f.stop(), undefined);
  await f.write("src/a.ts", "changed again");
  assert.deepEqual(await f.turn(), watched("src/a.ts"));
  await f.write("docs/material.md", "# Needed\nBack\n");
  await f.write(node.file, node.raw + "\nAn edit with an intact reference.\n", f.systemRoot);
  await f.write("src/a.ts", "third");
  assert.deepEqual(await f.turn(), watched("src/a.ts", "docs/material.md"));
  await fs.unlink(path.join(f.checkout, "docs/material.md"));
  await f.write(node.file, node.raw + "\nA new edit with a missing reference.\n", f.systemRoot);
  await f.write("src/a.ts", "fourth");
  assert.deepEqual(await f.stopTurn(), {
    said: problem,
    files: watched("src/a.ts", "docs/material.md"),
  });
});

test("a change outside a linked section is uncovered; changing the linked section is covered by its Node", async (t) => {
  const f = await fixture(t);
  await f.write("src/a.ts", "base");
  await f.write("docs/guide.md", "# Rules\nrules\n# Other\nother\n");
  await f.node("Rules", 'files: ["docs/guide.md#Rules"]');
  await f.seal();
  await f.commit();
  await f.write("src/a.ts", "changed");
  assert.deepEqual(await f.turn(), { "src/a.ts": [] });
  assert.equal(await f.turn(), undefined);
  await f.write("docs/guide.md", "# Rules\nrules\n# Other\nchanged\n");
  assert.deepEqual(await f.turn(), { "docs/guide.md": [] });
  assert.equal(await f.turn(), undefined);
  await f.write("docs/guide.md", "# Rules\nchanged\n# Other\nchanged\n");
  assert.deepEqual(await f.turn(), { "docs/guide.md": ["Rules"] });
});

test("missing section files do not consume the HEAD baseline when the first Stop must retry", async (t) => {
  const f = await fixture(t);
  await f.write("docs/current.md", "# Rules\nOriginal section\n");
  await f.node("Directory", "files: [docs/]");
  await f.node("Current", 'files: ["docs/current.md#Rules"]');
  await f.node("Missing", 'files: ["docs/missing.md#Rules"]');
  await f.seal();
  await f.commit();
  await f.write("docs/current.md", "# Rules\nChanged section\n");
  await failOneStop(t, f.checkout);
  assert.deepEqual(await f.turn(), { "docs/current.md": ["Current"] });
  assert.equal(await f.turn(), undefined);
});

test("section source ENOTDIR observes absence and still detects a later readable section", async (t) => {
  const f = await fixture(t);
  await f.write("docs/spec.md", "# Rules\nOriginal section\n");
  await f.node("Section", 'files: ["docs/spec.md#Rules"]');
  await f.seal();
  await f.commit();
  await f.write("docs/spec.md", "# Rules\nChanged section before disappearing\n");
  const error = Object.assign(new Error("Controlled source disappears during open"), {
    code: "ENOTDIR",
  });
  const filename = path.join(f.checkout, "docs/spec.md");
  const readFile = fs.readFile;
  let blocked = 0;
  const mocked = t.mock.method(fs, "readFile", (...args: Parameters<typeof readFile>) => {
    if (path.relative(filename, String(args[0])) === "") {
      blocked++;
      throw error;
    }
    return readFile(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await f.turn(), { "docs/spec.md": ["Section"] });
    assert.ok(blocked > 0);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  await f.write("docs/spec.md", "# Rules\nNew readable section\n");
  assert.deepEqual(await f.turn(), { "docs/spec.md": ["Section"] });
  assert.equal(await f.turn(), undefined);
});

test("a section source behind a link is read through it", async (t) => {
  const f = await fixture(t);
  await f.write("docs/spec.md", "# Rules\nOriginal section\n");
  await f.node("Section", 'files: ["docs/spec.md#Rules"]');
  await f.seal();
  await f.commit();
  const external = path.join(f.root, "external");
  await fs.mkdir(external);
  await fs.writeFile(path.join(external, "spec.md"), "# Rules\nChanged behind the link\n");
  await fs.rm(path.join(f.checkout, "docs"), { recursive: true });
  await fs.symlink(
    external,
    path.join(f.checkout, "docs"),
    process.platform === "win32" ? "junction" : "dir",
  );
  const coverage = { "docs/spec.md": ["Section"] };
  assert.deepEqual(
    await f.turn(),
    process.platform === "win32" ? coverage : { ...coverage, docs: [] },
  );
});

for (const failure of ["EACCES", "invalid UTF-8"] as const) {
  test(`section source ${failure} remains a Stop failure rather than an absent section`, async (t) => {
    const f = await fixture(t);
    await f.write("docs/spec.md", "# Rules\nOriginal section\n");
    await f.node("Section", 'files: ["docs/spec.md#Rules"]');
    await f.seal();
    await f.commit();
    let serialized = 0;
    const emit = (reason: string) => {
      serialized++;
      return serialize(reason);
    };
    if (failure === "EACCES") {
      await f.write("docs/spec.md", "# Rules\nChanged section\n");
      const error = Object.assign(new Error("Controlled section read failure"), { code: "EACCES" });
      const readFile = fs.readFile;
      const filename = path.join(f.checkout, "docs/spec.md");
      const mocked = t.mock.method(fs, "readFile", (...args: Parameters<typeof readFile>) => {
        if (path.relative(filename, String(args[0])) === "") throw error;
        return readFile(...args);
      });
      syncBuiltinESMExports();
      try {
        await assert.rejects(
          runTurnHook("codex", { eventName: "Stop", cwd: f.checkout }, emit),
          (caught) => caught === error,
        );
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
    } else {
      await fs.writeFile(path.join(f.checkout, "docs/spec.md"), Buffer.from([0xff]));
      await assert.rejects(runTurnHook("codex", { eventName: "Stop", cwd: f.checkout }, emit), {
        message: "files names a section of docs/spec.md, which is not text",
      });
    }
    assert.equal(serialized, 0);
    await assert.rejects(fs.access(path.join(f.systemRoot, "temp/stop-snapshots")), {
      code: "ENOENT",
    });
  });
}
