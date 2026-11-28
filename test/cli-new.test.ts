import { removeTestFixture } from "./node-fs.js";
import { openTestFs } from "./node-fs.js";
import { initializeFixtureRepository, testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { scaffoldInWorkspace } from "./scaffold.js";
import { NodeFs } from "../src/fs/node-fs.js";
import { loadTent } from "../src/core/store/tree.js";

const execute = promisify(execFile);
const cli = path.resolve("src/cli/tent.ts");
const run = (...args: string[]) =>
  execute(process.execPath, ["--import", "tsx", cli, ...args], {
    windowsHide: true,
    env: {
      ...process.env,
      TENT_SERVICE_DATA_DIR: path.resolve(testScratchRoot(), "new-no-service"),
    },
  });

test("existing project Git ignore entries stay unchanged", async (t) => {
  const scratch = path.resolve(testScratchRoot());
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "scaffold-contract-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  const adapter = openTestFs(root);
  const raw = "# user rules\r\n.tent/\r\n";
  await adapter.writeFile(".gitignore", raw);
  await scaffoldInWorkspace(root, { name: "preserve project" });
  assert.equal(await adapter.readFile(".gitignore"), raw);
});

test("init's local ignore file is neither a Node nor a check issue", async (t) => {
  const workspace = await fs.mkdtemp(path.join(testScratchRoot(), "new-local-ignore-"));
  t.after(() => removeTestFixture(workspace, { recursive: true, force: true }));
  initializeFixtureRepository(workspace);
  await run("init", "--workspace", workspace);
  assert.equal(
    await fs.readFile(path.join(workspace, ".tent/.gitignore"), "utf8"),
    "*\n/history.sqlite\n/history.sqlite-journal\n/history.sqlite-wal\n/history.sqlite-shm\n",
  );
  assert.equal(
    await fs.readFile(path.join(workspace, ".tent/.ignore"), "utf8"),
    "!*\n/history.sqlite\n/history.sqlite-journal\n/history.sqlite-wal\n/history.sqlite-shm\n",
  );
  await assert.rejects(fs.access(path.join(workspace, ".tent/index.md")), { code: "ENOENT" });
  const created = JSON.parse(
    (
      await run(
        "node",
        "create",
        "Fact",
        "--type",
        "goal",
        "--body",
        "Kept",
        "--workspace",
        workspace,
        "--json",
      )
    ).stdout,
  );
  assert.match(await fs.readFile(path.join(workspace, created.node.path), "utf8"), /\nKept\s*$/);
  assert.equal((await loadTent(openTestFs(path.join(workspace, ".tent")))).byId.size, 1);
  const checked = JSON.parse((await run("check", "--workspace", workspace, "--json")).stdout);
  assert.deepEqual(checked.issues, []);
  assert.deepEqual(checked.errors, []);
});

test("init accepts workspace selection by flag or an equivalent positional path", async (t) => {
  const scratch = path.resolve(testScratchRoot());
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "new-workspace-option-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  for (const name of ["flag", "both"]) {
    const workspace = path.join(root, name);
    await fs.mkdir(workspace);
    initializeFixtureRepository(workspace);
    await fs.writeFile(path.join(workspace, "README.md"), "Keep project files\n");
    const args = ["init", "--workspace", workspace];
    if (name === "both") args.push(path.relative(process.cwd(), workspace) + "/.");
    const { stdout } = await run(...args);
    assert.match(stdout, /Created Tent:/);
    await assert.rejects(fs.access(path.join(workspace, ".tent/.git")), { code: "ENOENT" });
    assert.ok((await fs.stat(path.join(workspace, ".tent/history.sqlite"))).isFile());
    assert.equal(
      await fs.readFile(path.join(workspace, "README.md"), "utf8"),
      "Keep project files\n",
    );
    await assert.rejects(run("init", "--workspace", workspace), /already has a \.tent\//);
  }
  const { stdout } = await run("init", "--help");
  assert.match(stdout, /^Usage: tent init \[<path>\]$/m);
});

test("init without a path creates Tent in the current directory", async (t) => {
  const workspace = await fs.mkdtemp(path.join(testScratchRoot(), "init-cwd-"));
  t.after(() => removeTestFixture(workspace, { recursive: true, force: true }));
  initializeFixtureRepository(workspace);
  const { stdout } = await execute(
    process.execPath,
    ["--import", import.meta.resolve("tsx"), cli, "init"],
    { cwd: workspace, windowsHide: true },
  );
  assert.equal(stdout, "Created Tent: " + path.join(workspace, ".tent") + "\n");
  assert.ok((await fs.stat(path.join(workspace, ".tent/history.sqlite"))).isFile());
});

test("init rejects conflicting workspace selections before creating either Tent", async (t) => {
  const scratch = path.resolve(testScratchRoot());
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "new-conflicting-options-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  const positional = path.join(root, "positional");
  const flag = path.join(root, "flag");
  await assert.rejects(
    run("init", positional, "--workspace", flag),
    /must name the same directory/,
  );
  assert.deepEqual(await fs.readdir(root), []);
});

test("version accepts workspace without requiring or changing a Tent", async (t) => {
  const scratch = path.resolve(testScratchRoot());
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "version-workspace-option-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  const workspace = path.join(root, "not-created");
  const expected = (await run("--version")).stdout;
  for (const command of ["--version", "version", "-v"]) {
    const { stdout } = await run(command, "--workspace", workspace);
    assert.equal(stdout, expected);
  }
  const { stdout } = await run("version", "--json", "--workspace", workspace);
  assert.equal(JSON.parse(stdout).runtimePath, cli);
  assert.deepEqual(await fs.readdir(root), []);
});

test("init reuses a parent Git repository and reports a missing Git executable", async (t) => {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "new-project-git-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  const existing = path.join(root, "existing");
  const result = await run("init", existing);
  assert.doesNotMatch(result.stdout, /Initialized a Git repository/);
  await assert.rejects(fs.stat(path.join(existing, ".git")), { code: "ENOENT" });
  const missing = path.join(root, "missing Git's path");
  const quoted =
    process.platform === "win32" ? missing.replaceAll("'", "''") : missing.replaceAll("'", `'"'"'`);
  await assert.rejects(
    execute(process.execPath, ["--import", import.meta.resolve("tsx"), cli, "init", missing], {
      windowsHide: true,
      env: { ...process.env, PATH: "" },
    }),
    (error: unknown) => {
      assert.equal(
        (error as { stderr: string }).stderr.trim(),
        `Tent needs Git; install Git, then run tent init '${quoted}'`,
      );
      return true;
    },
  );
  await assert.rejects(fs.stat(path.join(missing, ".tent")), { code: "ENOENT" });
});
