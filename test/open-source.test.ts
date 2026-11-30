import { testScratchRoot } from "./scratch.js";
import { removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

test("开源可移植性:发布源文件不含开发者机器绝对路径", async () => {
  const tracked = gitRecords("ls-files", "-z");
  assert.ok(!tracked.includes("AGENTS.md"), "AGENTS.md is local and must not be Git-tracked");
  for (const retiredRoot of [".tent/", "output/"]) {
    assert.equal(
      tracked.some((entry) => entry === retiredRoot.slice(0, -1) || entry.startsWith(retiredRoot)),
      false,
      `${retiredRoot} is machine-local output and must not be Git-tracked`,
    );
  }

  const worktrees = gitRecords("worktree", "list", "--porcelain", "-z")
    .filter((record) => record.startsWith("worktree "))
    .map((record) => record.slice("worktree ".length));
  const localRoots = new Set([repoRoot, os.homedir(), ...worktrees]);
  const forbidden = Array.from(
    localRoots,
    (entry) =>
      new RegExp(
        entry
          .split(/[\\/]+/)
          .map(escapeRegExp)
          .join("[\\\\/]+"),
        "i",
      ),
  );
  for (const entry of tracked) {
    const file = path.join(repoRoot, entry);
    if (!(await exists(file))) continue;
    const buffer = await fs.readFile(file);
    if (buffer.includes(0)) continue;
    const raw = buffer.toString("utf8");
    for (const pattern of forbidden) {
      assert.doesNotMatch(raw, pattern, `${entry} 包含本机绑定路径`);
    }
  }

  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, "package.json"), "utf8"));
  const lock = JSON.parse(await fs.readFile(path.join(repoRoot, "package-lock.json"), "utf8"));
  const releaseWorkflow = await fs.readFile(
    path.join(repoRoot, ".github", "workflows", "release.yml"),
    "utf8",
  );
  const readme = await fs.readFile(path.join(repoRoot, "README.md"), "utf8");
  const readmeZh = await fs.readFile(path.join(repoRoot, "README.zh-CN.md"), "utf8");
  const spec = await fs.readFile(path.join(repoRoot, "docs", "SPEC.md"), "utf8");
  await fs.readFile(path.join(repoRoot, "skills", "init", "SKILL.md"), "utf8");
  const graphSkill = await fs.readFile(path.join(repoRoot, "skills", "graph", "SKILL.md"), "utf8");
  assert.equal(pkg.bin.tent, "./cli.mjs");
  assert.equal(pkg.bin["tent-service"], undefined);
  assert.equal(pkg.bin["tent-mcp"], undefined);
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.author, "cucarol");
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.equal(pkg.repository.url, "git+https://github.com/cucarol/tent.git");
  assert.equal(pkg.bugs.url, "https://github.com/cucarol/tent/issues");
  assert.equal(pkg.homepage, "https://github.com/cucarol/tent#readme");
  assert.match(pkg.description, /^[\x20-\x7E]+\.$/, "npm description 使用完整英文句子");
  for (const keyword of ["cli", "okf", "coding-agents"]) {
    assert.ok(pkg.keywords.includes(keyword), `npm keywords 包含 ${keyword}`);
  }
  assert.match(releaseWorkflow, /npm pack --ignore-scripts/);
  assert.ok(pkg.files.includes("cli.mjs"), "npm 发布包包含 CLI bundle");
  assert.equal(await exists(path.join(repoRoot, "LICENSE")), true);
  const skillDirectories = (
    await fs.readdir(path.join(repoRoot, "skills"), { withFileTypes: true })
  ).filter((entry) => entry.isDirectory());
  const skillEntrypoints = await Promise.all(
    skillDirectories.map(async (entry) =>
      (await exists(path.join(repoRoot, "skills", entry.name, "SKILL.md")))
        ? entry.name
        : undefined,
    ),
  );
  assert.deepEqual(skillEntrypoints.filter((name) => name !== undefined).sort(), [
    "bot",
    "graph",
    "init",
  ]);
  // Both languages introduce each of the three Node types.
  for (const text of [readme, readmeZh]) {
    for (const type of ["Goal", "Prompt", "Output"])
      assert.ok(text.includes(`- **${type}**`), type);
    assert.match(text, /npm run plugin:build/);
    assert.match(text, /codex plugin add tent@tent-local/);
    assert.match(text, /https:\/\/github\.com\/cucarol\/tent\/releases\/latest/);
  }
  assert.ok(pkg.files.includes("README.zh-CN.md"), "npm package carries the linked Chinese README");
  assert.match(spec, /Without `--parent` it makes the top goal, and fails when there is one\./);
  // Installation metadata and resources are contracts; prose remains editable.
  const { parseFrontmatter } = await import("../src/core/base/frontmatter.js");
  for (const name of skillEntrypoints.filter((name): name is string => name !== undefined)) {
    const skill = await fs.readFile(path.join(repoRoot, "skills", name, "SKILL.md"), "utf8");
    const metadata = parseFrontmatter(skill).data;
    assert.equal(metadata.name, name);
    assert.equal(typeof metadata.description, "string");
    assert.ok((metadata.description as string).trim());
    assert.equal(
      await exists(
        path.join(repoRoot, "plugins", "codex", "tent", "skills", name, "agents", "openai.yaml"),
      ),
      true,
    );
  }
  assert.ok(graphSkill.trim(), "Node guidance must be included in its Skill");
});

test("SPEC describes a typed tree with one top goal", async () => {
  const spec = await fs.readFile(path.join(repoRoot, "docs", "SPEC.md"), "utf8");

  assert.match(spec, /`type` is exactly `goal`, `prompt` or `output`/);
  assert.match(spec, /Without `--parent` it makes the top goal, and fails when there is one\./);
});

test("OKF 0.3 validates YAML and reserved documents separately from link integrity", async (t) => {
  const scratch = testScratchRoot();
  await fs.mkdir(scratch, { recursive: true });
  const dir = await fs.mkdtemp(path.join(scratch, "okf-check-"));
  t.after(() => removeTestFixture(dir, { recursive: true, force: true }));
  const check = (...args: string[]) => {
    const result = spawnSync(
      process.execPath,
      [path.join(repoRoot, "scripts/okf-check.mjs"), dir, "--json", ...args],
      {
        cwd: repoRoot,
        encoding: "utf8",
        env: { ...process.env, TENT_OKF_BUNDLE: "" },
      },
    );
    assert.notEqual(result.status, 2, result.stderr);
    return { status: result.status, report: JSON.parse(result.stdout) };
  };
  await fs.writeFile(
    path.join(dir, "index.md"),
    '---\nokf_version: "0.3"\ntitle: Sample\ndescription: Demonstrates the format.\nlicense: MIT\nx-tent-example: true\n---\n# Index\n- [Entry](<space concept.md>)\n',
  );
  await fs.writeFile(
    path.join(dir, "space concept.md"),
    '---\ntype: CustomType\ncustom: {nested: [1, 2]}\nverified: {by: "human:test", at: "2026-09-18T00:00:00Z"}\n---\n[Root](/index.md)\n[Missing][m]\n\n[m]: missing.md\n\n`[Example](code.md)`\n',
  );
  await fs.writeFile(path.join(dir, "README.md"), "# Bundle documentation\n");
  await fs.writeFile(path.join(dir, "metadata.md"), "---\ncustom: {nested: [1, 2]}\n---\n");
  await fs.mkdir(path.join(dir, ".hidden"));
  await fs.writeFile(path.join(dir, ".hidden/ignored.md"), "---\n[not a mapping]\n---\n");
  let result = check();
  assert.equal(result.status, 0);
  assert.equal(result.report.conformant, true);
  assert.deepEqual(
    result.report.linkIntegrity.issues.map((issue: { target: string }) => issue.target),
    ["missing.md"],
  );
  result = check("--check-links");
  assert.equal(result.status, 1);
  assert.equal(result.report.conformant, true);
  await fs.writeFile(path.join(dir, "missing.md"), "---\ntype: comment\n---\n");
  assert.equal(check("--check-links").status, 0);
  for (const invalid of [
    "---\ntype: [broken\n---\n",
    "---\n[not a mapping]\n---\n",
    "---\ncustom: valid but unclosed\n",
  ]) {
    await fs.writeFile(path.join(dir, "missing.md"), invalid);
    assert.equal(check().report.conformant, false, invalid);
  }
  await fs.writeFile(path.join(dir, "missing.md"), "---\ntype: comment\n---\n");
  await fs.mkdir(path.join(dir, "nested"));
  const nestedIndex = path.join(dir, "nested/index.md");
  await fs.writeFile(nestedIndex, "---\ntitle: Nested\n---\n# Index\n");
  assert.equal(check().report.errors[0].rule, "§8");
  await fs.writeFile(nestedIndex, "# Index\n");
  await fs.writeFile(path.join(dir, "log.md"), "---\ncustom: value\n---\n# Updates\n");
  assert.equal(check().report.errors[0].rule, "§9");
  await fs.writeFile(path.join(dir, "log.md"), "# Updates\n\n## 2026-02-30\n- Impossible date\n");
  assert.equal(check().report.errors[0].rule, "§9");
});

test("OKF workspace validation skips runtime files but includes Role and Comment documents", async (t) => {
  const scratch = testScratchRoot();
  await fs.mkdir(scratch, { recursive: true });
  const dir = await fs.mkdtemp(path.join(scratch, "okf-workspace-"));
  t.after(() => removeTestFixture(dir, { recursive: true, force: true }));
  for (const folder of ["temp", "roles", "comments"])
    await fs.mkdir(path.join(dir, ".tent", folder), { recursive: true });
  await fs.writeFile(path.join(dir, ".tent/temp/trace.md"), "Runtime only");
  await fs.writeFile(path.join(dir, ".tent/roles/role-test.md"), "---\ntype: role\n---\n");
  await fs.writeFile(path.join(dir, ".tent/comments/comment-test.md"), "---\ntype: comment\n---\n");
  const result = spawnSync(
    process.execPath,
    [path.join(repoRoot, "scripts/okf-check.mjs"), "--workspace", dir, "--json"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).files, 2);
});

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

function gitRecords(...args: string[]): string[] {
  const result = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "buffer",
  });
  assert.equal(result.status, 0, result.stderr?.toString("utf8"));
  return result.stdout.toString("utf8").split("\0").filter(Boolean);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
