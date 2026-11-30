import { testScratchRoot } from "./scratch.js";
import { removeTestFixture } from "./node-fs.js";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { initializeFixtureRepository } from "./scratch.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const cliSource = path.join(repoRoot, "src", "cli", "tent.ts");
const tsxImport = import.meta.resolve("tsx");
const scratchRoot = testScratchRoot();
const temporaryRoots: string[] = [];
async function temporaryDirectory(prefix: string): Promise<string> {
  await fs.mkdir(scratchRoot, { recursive: true });
  const root = await fs.realpath(await fs.mkdtemp(path.join(scratchRoot, prefix)));
  temporaryRoots.push(root);
  return root;
}
after(async () => {
  for (const root of temporaryRoots) {
    assert.equal(path.dirname(root), await fs.realpath(scratchRoot));
    await removeTestFixture(root, { recursive: true, force: true });
  }
});
const gitIdentity = {
  GIT_AUTHOR_NAME: "The Tent Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "The Tent Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function run(
  command: string,
  args: string[],
  cwd: string,
  envExtra: Record<string, string> = {},
  timeoutMs?: number,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: {
        ...process.env,
        TENT_SERVICE_DATA_DIR: path.join(scratchRoot, "package-no-service"),
        ...gitIdentity,
        ...envExtra,
      },
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timeout =
      timeoutMs == null
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            child.kill();
          }, timeoutMs);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      if (timeout != null) clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code) => {
      if (timeout != null) clearTimeout(timeout);
      resolve({
        code,
        stdout,
        stderr: timedOut ? `${stderr}\nTimed out after ${timeoutMs}ms.` : stderr,
        timedOut,
      });
    });
  });
}

async function runOk(
  command: string,
  args: string[],
  cwd: string,
  envExtra: Record<string, string> = {},
): Promise<RunResult> {
  const result = await run(command, args, cwd, envExtra);
  assert.equal(
    result.code,
    0,
    `${command} ${args.join(" ")} failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  return result;
}

function runCli(cwd: string, ...args: string[]): Promise<RunResult> {
  return run(process.execPath, ["--import", tsxImport, cliSource, ...args], cwd);
}

async function runCliOk(cwd: string, ...args: string[]): Promise<RunResult> {
  return runOk(process.execPath, ["--import", tsxImport, cliSource, ...args], cwd);
}

test("tent init adopts an existing project without touching project files", async () => {
  const fixture = await temporaryDirectory("tent-adopt-");
  initializeFixtureRepository(fixture);
  const workspace = path.join(fixture, "project");
  await fs.mkdir(workspace);
  const readme = path.join(workspace, "README.md");
  const agents = path.join(workspace, "AGENTS.md");
  await fs.writeFile(readme, "# Existing project\n", "utf8");
  await fs.writeFile(agents, "# Existing rules\n", "utf8");

  await runCliOk(workspace, "init", ".");

  assert.equal(await fs.readFile(readme, "utf8"), "# Existing project\n");
  assert.equal(await fs.readFile(agents, "utf8"), "# Existing rules\n");
  assert.equal(
    await fs.readFile(path.join(workspace, ".tent", ".ignore"), "utf8"),
    "!*\n/history.sqlite\n/history.sqlite-journal\n/history.sqlite-wal\n/history.sqlite-shm\n",
  );
  assert.equal(await exists(path.join(workspace, ".tent", "types.json")), false);
  assert.equal(await exists(path.join(workspace, ".tent", "temp")), true);
  assert.equal(await exists(path.join(workspace, ".git")), false);
  assert.equal(await exists(path.join(workspace, ".gitignore")), false);
  assert.equal(await exists(path.join(workspace, ".tent", "attachments")), false);

  const repeated = await runCli(workspace, "init", ".");
  assert.notEqual(repeated.code, 0);
  assert.match(repeated.stderr, /already has a \.tent\//);
});

test("CLI help and version", async () => {
  const help = await runCliOk(repoRoot, "--help");
  assert.match(help.stdout, /tent node/);
  assert.match(help.stdout, /tent init \[<path>\]/);
  const initHelp = await runCliOk(repoRoot, "init", "--help");
  assert.match(initHelp.stdout, /with its own history/);

  const pkg = JSON.parse(await fs.readFile(path.join(repoRoot, "package.json"), "utf8"));
  assert.ok(
    (await runCliOk(repoRoot, "--version")).stdout.startsWith(`Tent ${pkg.version} (commit `),
  );
  assert.equal(
    (await runCliOk(repoRoot, "-v")).stdout,
    (await runCliOk(repoRoot, "--version")).stdout,
  );
});

test("packed npm runtime installs current dependencies and only the direct CLI", async (t) => {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) {
    t.skip("package smoke runs under npm test");
    return;
  }
  const sourcePackage = JSON.parse(await fs.readFile(path.join(repoRoot, "package.json"), "utf8"));
  const expectedDependencies = {
    "mdast-util-from-markdown": "^2.0.3",
    yaml: "2.9.0",
    zod: "4.6.7",
  };
  assert.deepEqual(sourcePackage.dependencies ?? {}, expectedDependencies);
  const packDir = await temporaryDirectory("tent-pack-");
  const packSource = await temporaryDirectory("tent-pack-source-");
  const excluded = new Set([".git", ".tent", "node_modules", ".scratch", ".worktrees", "output"]);
  for (const entry of await fs.readdir(repoRoot)) {
    if (!excluded.has(entry))
      await fs.cp(path.join(repoRoot, entry), path.join(packSource, entry), { recursive: true });
  }
  const packed = await runOk(
    process.execPath,
    [
      npmCli,
      "pack",
      "--ignore-scripts",
      "--dry-run=false",
      "--json",
      "--pack-destination",
      packDir,
    ],
    packSource,
  );
  const packageInfo = JSON.parse(packed.stdout)[0];
  const packedPaths = packageInfo.files.map((entry: { path: string }) => entry.path);
  const topLevelPaths = new Set(packedPaths.map((file: string) => file.split("/")[0]));
  assert.deepEqual([...topLevelPaths].sort(), [
    "LICENSE",
    "README.md",
    "README.zh-CN.md",
    "THIRD_PARTY_NOTICES.md",
    "cli.mjs",
    "cross-agent.mjs",
    "docs",
    "package.json",
    "view-snapshot.html",
    "web",
  ]);
  assert.deepEqual(
    packedPaths.filter((file: string) => file.startsWith("docs/")),
    ["docs/SPEC.md"],
  );
  assert.ok(packedPaths.includes("web/index.html"));
  const tarball = path.join(packDir, packageInfo.filename);
  const parent = await temporaryDirectory("tent-package-");
  const prefix = path.join(parent, "install");
  const workspace = path.join(parent, "workspace");
  const npmLogs = path.join(parent, "npm-logs");

  try {
    await fs.mkdir(prefix, { recursive: true });
    await fs.mkdir(npmLogs, { recursive: true });
    const install = await run(
      process.execPath,
      [npmCli, "install", "--ignore-scripts", "--dry-run=false", "--prefix", prefix, tarball],
      repoRoot,
      { npm_config_logs_dir: npmLogs },
      180_000,
    );
    const npmDebugLogs = install.code === 0 ? "" : await readNpmDebugLogs(npmLogs);
    assert.equal(
      install.code,
      0,
      `ordinary bounded npm install failed${install.timedOut ? " (timed out)" : ""}\nstdout:\n${install.stdout}\nstderr:\n${install.stderr}\nnpm debug logs:\n${npmDebugLogs}`,
    );
    const installed = path.join(prefix, "node_modules", packageInfo.name);
    const cli = path.join(installed, "cli.mjs");
    const installedPackage = JSON.parse(
      await fs.readFile(path.join(installed, "package.json"), "utf8"),
    );
    assert.deepEqual(installedPackage.dependencies ?? {}, expectedDependencies);
    const version = await runOk(process.execPath, [cli, "version", "--json"], prefix);
    assert.equal(installedPackage.version, sourcePackage.version);
    assert.equal(JSON.parse(version.stdout).version, sourcePackage.version);
    initializeFixtureRepository(workspace);
    await fs.writeFile(path.join(workspace, "README.md"), "# keep\n", "utf8");
    await runOk(process.execPath, [cli, "init", "."], workspace);
    assert.equal(await fs.readFile(path.join(workspace, "README.md"), "utf8"), "# keep\n");
    assert.equal(await exists(path.join(workspace, ".tent", "history.sqlite")), true);
    const help = await runOk(process.execPath, [cli, "--help"], workspace);
    assert.match(help.stdout, /tent node/);
    assert.doesNotMatch(help.stdout, /new-box|tent migrate\b/);
    assert.deepEqual(installedPackage.bin, { tent: "./cli.mjs" });
    await runOk(process.execPath, [cli, "view", "--output", "snapshot.html"], workspace);
    const snapshot = await fs.readFile(path.join(workspace, "snapshot.html"), "utf8");
    assert.match(snapshot, /<script id="tent-snapshot" type="application\/json">\{/);
    assert.equal(await exists(path.join(installed, "LICENSE")), true);
    assert.equal(await exists(path.join(installed, "cross-agent.mjs")), true);
    assert.equal(await exists(path.join(installed, "docs", "SPEC.md")), true);
  } finally {
    assert.equal(path.dirname(parent), await fs.realpath(scratchRoot));
    assert.equal(path.dirname(packDir), await fs.realpath(scratchRoot));
    await removeTestFixture(parent, { recursive: true, force: true });
    await removeTestFixture(packDir, { recursive: true, force: true });
  }
});

async function readNpmDebugLogs(root: string): Promise<string> {
  try {
    const entries = (await fs.readdir(root)).filter((entry) => entry.endsWith(".log"));
    const candidates = await Promise.all(
      entries.map(async (entry) => ({ entry, stat: await fs.stat(path.join(root, entry)) })),
    );
    candidates.sort(
      (left, right) =>
        right.stat.mtimeMs - left.stat.mtimeMs || left.entry.localeCompare(right.entry),
    );

    let remainingBytes = 64 * 1024;
    const logs: string[] = [];
    for (const { entry, stat } of candidates.slice(0, 3)) {
      if (remainingBytes === 0) break;
      const bytesToRead = Math.min(stat.size, remainingBytes);
      const buffer = Buffer.alloc(bytesToRead);
      const handle = await fs.open(path.join(root, entry), "r");
      let bytesRead = 0;
      try {
        ({ bytesRead } = await handle.read(
          buffer,
          0,
          bytesToRead,
          Math.max(0, stat.size - bytesToRead),
        ));
      } finally {
        await handle.close();
      }
      remainingBytes -= bytesRead;
      const truncated = stat.size > bytesRead ? ` (tail ${bytesRead}/${stat.size} bytes)` : "";
      logs.push(`--- ${entry}${truncated} ---\n${buffer.subarray(0, bytesRead).toString("utf8")}`);
    }
    return logs.join("\n") || "<none>";
  } catch {
    return "<unavailable>";
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}
