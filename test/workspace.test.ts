import { removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { testScratchRoot } from "./scratch.js";
import * as path from "node:path";
import { test } from "node:test";
import { findTentSystemRoot } from "../src/core/workspace/status.js";
import { workspaceRootFromSystemRoot } from "../src/core/base/paths.js";
import { resolveWorkspacePaths } from "../src/cli/workspace-path.js";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { git } from "./helpers.js";

test("a .tent at a filesystem root derives that root, keeping its separator", () => {
  assert.equal(workspaceRootFromSystemRoot("/.tent"), "/");
  assert.equal(workspaceRootFromSystemRoot("/.tent/"), "/");
  assert.equal(workspaceRootFromSystemRoot("C:\\.tent"), "C:\\");
  assert.equal(workspaceRootFromSystemRoot("C:/.tent"), "C:/");
  assert.equal(workspaceRootFromSystemRoot("C:\\work\\.tent"), "C:\\work");
  assert.equal(workspaceRootFromSystemRoot("/work/.tent"), "/work");
  assert.equal(workspaceRootFromSystemRoot("/work/comments"), undefined);
  const hostRoot = workspaceRootFromSystemRoot(path.join(path.parse(process.cwd()).root, ".tent"));
  assert.equal(hostRoot, path.parse(process.cwd()).root);
  assert.ok(path.isAbsolute(hostRoot!));
});

test("workspace discovery skips ordinary index.md files and respects explicit boundaries", async (t) => {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "tent-workspace-discovery-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  const systemRoot = path.join(root, ".tent");
  const child = path.join(root, "docs");
  await fs.mkdir(systemRoot);
  await git(root, "init", "--quiet");
  await fs.mkdir(child);
  await fs.writeFile(path.join(root, "index.md"), "# Project home\n");
  await fs.writeFile(path.join(child, "index.md"), "---\ntype: concept\n---\n# Documentation\n");
  const expected = {
    workspaceRoot: root,
    systemRoot,
    gitRoot: (await git(root, "rev-parse", "--show-toplevel")).trimEnd(),
  };
  assert.deepEqual(await resolveWorkspacePaths({ workspace: root }), expected);
  assert.deepEqual(await resolveWorkspacePaths({ cwd: child }), expected);
  assert.deepEqual(await resolveWorkspacePaths({ cwd: systemRoot }), expected);
  await assert.rejects(resolveWorkspacePaths({ workspace: child }), {
    message: `No .tent/ in ${child}.`,
  });
});

test("workspace discovery stops at Git checkout and linked-worktree roots", async (t) => {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "tent-git-boundary-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  const outer = path.join(root, ".tent");
  await fs.mkdir(outer);
  for (const kind of ["checkout", "worktree"]) {
    const nested = path.join(root, ".scratch", kind);
    const child = path.join(nested, "src", "deep");
    await fs.mkdir(child, { recursive: true });
    if (kind === "checkout") await fs.mkdir(path.join(nested, ".git"));
    else
      await fs.writeFile(
        path.join(nested, ".git"),
        "gitdir: ../repository/.git/worktrees/example\n",
      );
    assert.equal(await findTentSystemRoot(child), undefined);
    await assert.rejects(resolveWorkspacePaths({ cwd: child }), {
      message: "No .tent/ here or in any folder above.",
    });
    const own = path.join(nested, ".tent");
    await fs.mkdir(own);
    assert.equal(await findTentSystemRoot(child), own);
  }
});

test("CLI mutation in a nested Git clone cannot reach the outer Tent", async (t) => {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "tent-clone-boundary-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  const systemRoot = path.join(root, ".tent");
  await fs.mkdir(systemRoot);
  const marker = "!*\n.git/\n";
  await fs.writeFile(path.join(systemRoot, ".ignore"), marker);
  await git(root, "init", "--quiet");
  await fs.writeFile(path.join(root, "README.md"), "Nested clone fixture\n");
  await git(root, "add", "README.md");
  await git(root, "commit", "--quiet", "-m", "test: clone source");
  const nested = path.join(root, ".scratch", "clone");
  await git(root, "clone", "--quiet", "--no-hardlinks", root, nested);
  const child = path.join(nested, "src");
  await fs.mkdir(child);
  const result = await runNodeCommand("create", ["Accidental", "--type", "goal"], {
    cwd: child,
    json: true,
  });
  assert.equal(result.exitCode, 1);
  assert.equal(
    result.stderr,
    "No .tent/ here or in any folder above.\nNext: tent init, or name the Workspace with --workspace <path>\n",
  );
  assert.deepEqual(await fs.readdir(systemRoot), [".ignore"]);
  assert.equal(await fs.readFile(path.join(systemRoot, ".ignore"), "utf8"), marker);
});

test("a bare repository never inherits the outer graph", async (t) => {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "tent-bare-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  await git(root, "init", "--quiet");
  await fs.mkdir(path.join(root, ".tent"));
  const bare = path.join(root, "bare.git");
  await git(root, "init", "--quiet", "--bare", bare);
  assert.equal(await findTentSystemRoot(bare), undefined);
  assert.equal(await findTentSystemRoot(path.join(bare, "objects")), undefined);
});

test("linked checkouts use the main graph even if a local .tent directory exists", async (t) => {
  const fixture = await fs.mkdtemp(path.join(testScratchRoot(), "tent-linked-"));
  t.after(() => removeTestFixture(fixture, { recursive: true, force: true }));
  const main = path.join(fixture, "main"),
    linked = path.join(fixture, "linked");
  await fs.mkdir(main);
  await git(main, "init", "--quiet");
  await git(main, "commit", "--quiet", "--allow-empty", "-m", "root");
  await git(main, "worktree", "add", "--quiet", "--detach", linked);
  await fs.mkdir(path.join(linked, ".tent"));
  assert.equal(await findTentSystemRoot(linked), undefined);
  await fs.mkdir(path.join(main, ".tent"));
  assert.equal(await findTentSystemRoot(linked), path.join(main, ".tent"));
  assert.deepEqual(await resolveWorkspacePaths({ workspace: linked }), {
    workspaceRoot: main,
    systemRoot: path.join(main, ".tent"),
    gitRoot: (await git(main, "rev-parse", "--show-toplevel")).trimEnd(),
  });
});
