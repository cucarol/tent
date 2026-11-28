import { openTestFs, removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { type TestContext } from "node:test";
import { scaffoldInWorkspace } from "./scaffold.js";
import { serializeFrontmatter } from "../src/core/base/frontmatter.js";
import { parseModuleMapGitLog, readWorkspaceScanRepository } from "../src/fs/workspace-scan.js";
import { testScratchRoot } from "./scratch.js";
import { git } from "./helpers.js";
import { runWorkspaceCommand } from "../src/cli/workspace-commands.js";

const materials = (file: string) => ({ files: [file] });

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "module-map-"));
  t.after(() =>
    removeTestFixture(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  await git(root, "init", "-b", "main");
  await scaffoldInWorkspace(root, { name: "Map" });
  await fs.writeFile(path.join(root, ".tent/.gitignore"), "*\n");
  const adapter = openTestFs(path.join(root, ".tent"));
  const write = async (file: string, body: string) => {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), body);
  };
  const node = (name: string, data: Record<string, unknown>, body = "") =>
    adapter.writeFile(
      `${name}/${name}.md`,
      serializeFrontmatter({ id: `node-${name}`, type: "goal", ...data }, body),
    );
  return { root, adapter, write, node };
}

async function snapshot(root: string, prefix = ""): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of (await fs.readdir(root, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const full = path.join(root, entry.name),
      relative = prefix + entry.name;
    if (entry.isDirectory()) Object.assign(result, await snapshot(full, relative + "/"));
    else
      result[relative] = createHash("sha256")
        .update(await fs.readFile(full))
        .digest("hex");
  }
  return result;
}

test("scan history follows first-parent, skips snapshots, and leaves Git unchanged", async (t) => {
  const { root, write } = await fixture(t);
  await write("base.md", "base");
  await git(root, "add", "base.md");
  await git(root, "commit", "-m", "base");
  await git(root, "checkout", "-b", "feature");
  await write("feature.md", "feature");
  await git(root, "add", "feature.md");
  await git(root, "commit", "-m", "feature");
  await git(root, "checkout", "main");
  await write("main.md", "main");
  await git(root, "add", "main.md");
  await git(root, "commit", "-m", "main");
  await git(root, "merge", "--no-ff", "feature", "-m", "merge");
  const before = await snapshot(root);
  const repository = await readWorkspaceScanRepository(root);
  assert.equal(repository.commits.length, 2);
  assert.deepEqual(repository.trackedFiles, ["base.md", "feature.md", "main.md"]);
  assert.deepEqual(repository.commits[0]!.files, ["feature.md"]);
  assert.deepEqual(await snapshot(root), before);

  const shallow = await fs.mkdtemp(path.join(testScratchRoot(), "scan-shallow-"));
  t.after(() => removeTestFixture(shallow, { recursive: true, force: true }));
  await git(root, "clone", "--depth=2", "--no-local", pathToFileURL(root).href, shallow);
  const shallowBefore = await snapshot(shallow);
  const boundary = await readWorkspaceScanRepository(shallow);
  assert.deepEqual(boundary.trackedFiles, repository.trackedFiles);
  assert.deepEqual(boundary.commits, [repository.commits[0]]);
  assert.deepEqual(await snapshot(shallow), shallowBefore);
});

test("module history preserves unborn/nested workspaces and newline-safe filenames", async (t) => {
  const { root, write } = await fixture(t);
  const unborn = await readWorkspaceScanRepository(root);
  assert.equal(unborn.head, null);
  assert.deepEqual(unborn.commits, []);
  await write("new.md", "new");
  await write("nested/source file.md", "source");
  await git(root, "add", ".");
  await git(root, "commit", "-m", "source");
  await git(root, "config", "log.showRoot", "false");
  await git(root, "config", "log.showSignature", "true");
  const initial = await readWorkspaceScanRepository(path.join(root, "nested"));
  assert.deepEqual(initial.trackedFiles, ["source file.md"]);
  assert.deepEqual(initial.commits, []);
  await write("new.md", "newer");
  await write("nested/source file.md", "changed source");
  await git(root, "add", ".");
  await git(root, "commit", "-m", "update both files");
  const nested = await readWorkspaceScanRepository(path.join(root, "nested"));
  assert.deepEqual(nested.trackedFiles, ["source file.md"]);
  assert.deepEqual(nested.commits[0]!.files, ["source file.md"]);
  assert.equal(nested.commits[0]!.changedFiles, 2);
  if (process.platform === "win32")
    assert.deepEqual(await readWorkspaceScanRepository(path.join(root, "NESTED")), nested);
  const sha = "a".repeat(40),
    next = "b".repeat(40);
  assert.deepEqual(parseModuleMapGitLog(`\0${sha}\0\n\nleading.md\0${next}\0\0${next}\0`), [
    { commit: sha, files: ["\nleading.md", next], changedFiles: 2 },
    { commit: next, files: [], changedFiles: 0 },
  ]);
});

test("module history counts gitlink changes even when Git is configured to ignore submodules", async (t) => {
  const { root, write } = await fixture(t);
  await write("doc.md", "doc");
  await git(root, "add", ".");
  await git(root, "commit", "-m", "source");
  const first = (await git(root, "rev-parse", "HEAD")).trim();
  await git(root, "update-index", "--add", "--cacheinfo", `160000,${first},vendor/mod`);
  await git(root, "commit", "-m", "add gitlink");
  const before = await readWorkspaceScanRepository(root);
  assert.deepEqual(before.commits[0]!.files, ["vendor/mod"]);
  await git(root, "config", "diff.ignoreSubmodules", "all");
  assert.deepEqual(await readWorkspaceScanRepository(root), before);
});

test("module history refuses missing partial-clone trees without fetching or writing Git state", async (t) => {
  const { root, write } = await fixture(t);
  await write("doc.md", "doc");
  await git(root, "add", ".");
  await git(root, "commit", "-m", "source");
  await write("doc.md", "changed");
  await git(root, "add", ".");
  await git(root, "commit", "-m", "edit file");
  await git(root, "config", "uploadpack.allowFilter", "true");
  const partial = await fs.mkdtemp(path.join(testScratchRoot(), "scan-partial-"));
  t.after(() =>
    removeTestFixture(partial, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  await git(
    root,
    "clone",
    "--filter=tree:0",
    "--no-checkout",
    "--no-local",
    pathToFileURL(root).href,
    partial,
  );
  const before = await snapshot(partial);
  await assert.rejects(
    readWorkspaceScanRepository(partial),
    /bad tree object|unable to read tree|could not read/i,
  );
  assert.deepEqual(await snapshot(partial), before);
});

test("scan reads the stored output body for the oversized allowance", async (t) => {
  const { root, adapter, write } = await fixture(t);
  for (const folder of ["source/a", "source/b"])
    for (let i = 0; i < 11; i++) await write(folder + "/item-" + i + ".ts", "export {};\n");
  await git(root, "add", "source");
  await git(root, "commit", "-m", "source files");
  await adapter.writeFile(
    "Top/Top.md",
    serializeFrontmatter({ id: "node-root00", type: "goal" }, ""),
  );
  const output = "Top/Source/Source.md";
  const outputFields = { id: "node-source", type: "output", files: ["source/"] };
  const scan = () => runWorkspaceCommand("scan", ["--json"], { cwd: root });
  await adapter.writeFile(
    output,
    serializeFrontmatter(outputFields, "Inline allow:part.oversized.\n"),
  );
  const before = await scan();
  assert.equal(before.exitCode, 1, before.stderr);
  assert.deepEqual(
    JSON.parse(before.stdout).issues.map(({ code }: { code: string }) => code),
    ["part.oversized"],
  );
  for (const body of [
    "allow:part.oversized\n",
    "Keep the source together.\r\n  allow:part.oversized \t\r\n",
  ]) {
    await adapter.writeFile(output, serializeFrontmatter(outputFields, body));
    const allowed = await scan();
    assert.equal(allowed.exitCode, 0, allowed.stderr);
    assert.deepEqual(JSON.parse(allowed.stdout).issues, []);
  }
  await adapter.close();
});
