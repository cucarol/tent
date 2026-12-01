import { testScratchRoot } from "./scratch.js";
import { removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import { exec, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { serveView } from "../src/cli/view-server.js";
import { SqliteDocumentHistory } from "../src/fs/sqlite-history.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const scratch = testScratchRoot();
const run = promisify(execFile);
let fixture: string;
let distribution: string;
const bundleFor = (host: string) => path.join(distribution, host, "plugins/tent");
async function initializeProject(workspace: string): Promise<void> {
  const options = { cwd: workspace, windowsHide: true };
  await run("git", ["init"], options);
  await fs.writeFile(path.join(workspace, "product.txt"), "before");
  await run("git", ["add", "product.txt"], options);
  await run(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "Add product baseline",
    ],
    options,
  );
}
before(
  async () => {
    await fs.mkdir(scratch, { recursive: true });
    fixture = await fs.mkdtemp(path.join(scratch, "plugin-packages-"));
    distribution = path.join(fixture, "distribution with spaces");
    if (process.env.TENT_TEST_PLUGIN_DISTRIBUTION) {
      await fs.cp(path.resolve(process.env.TENT_TEST_PLUGIN_DISTRIBUTION), distribution, {
        recursive: true,
      });
    } else {
      await run(process.execPath, ["scripts/build-plugin.mjs", distribution], {
        cwd: root,
        windowsHide: true,
        timeout: 60_000,
      });
    }
  },
  { timeout: 70_000 },
);
after(async () => {
  if (fixture)
    await removeTestFixture(fixture, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 200,
    });
});

test(
  "plugin bundle carries its marketplace and runtime without host restrictions",
  { timeout: 60_000 },
  async (t) => {
    const bundle = bundleFor("codex");
    const manifest = JSON.parse(await fs.readFile(path.join(bundle, "package.json"), "utf8"));
    assert.equal("os" in manifest, false);
    assert.equal("cpu" in manifest, false);
    assert.equal("libc" in manifest, false);
    await assert.rejects(fs.access(path.join(bundle, "node_modules")), { code: "ENOENT" });
    assert.ok((await fs.stat(path.join(bundle, "cli.mjs"))).size > 0);
    const catalogue = JSON.parse(
      await fs.readFile(path.join(distribution, "codex/.agents/plugins/marketplace.json"), "utf8"),
    );
    assert.equal(catalogue.plugins[0].source.path, "./plugins/tent");
  },
);

test("each plugin package carries the specification as its only document in docs", async () => {
  const { hosts } = await import(new URL("../scripts/validate-plugin.mjs", import.meta.url).href);
  const spec = await fs.readFile(path.join(root, "docs/SPEC.md"));
  for (const host of hosts) {
    const docs = path.join(bundleFor(host), "docs");
    assert.deepEqual(await fs.readdir(docs), ["SPEC.md"], host);
    assert.deepEqual(await fs.readFile(path.join(docs, "SPEC.md")), spec, host);
  }
});

test("both host packages carry the same common payload and separate native shells", async () => {
  const { hostDocuments, validateHostPackage } = await import(
    new URL("../scripts/validate-plugin.mjs", import.meta.url).href
  );
  const codex = bundleFor("codex"),
    claude = bundleFor("claude-code");
  const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
  for (const [host, manifestPath] of [
    ["codex", ".codex-plugin/plugin.json"],
    ["claude-code", ".claude-plugin/plugin.json"],
  ]) {
    const bundle = bundleFor(host!);
    await validateHostPackage(bundle, host);
    const manifest = JSON.parse(await fs.readFile(path.join(bundle, manifestPath!), "utf8"));
    const template = JSON.parse(
      await fs.readFile(path.join(root, "plugins", host!, "tent", manifestPath!), "utf8"),
    );
    assert.equal("version" in template, false);
    assert.deepEqual(manifest, { ...template, version: pkg.version });
    assert.equal(manifest.name, "tent");
    for (const [name, target] of Object.entries(hostDocuments as Record<string, string>)) {
      assert.deepEqual(
        await fs.readFile(path.join(bundle, target)),
        await fs.readFile(path.join(root, "plugins", host!, "tent", name)),
      );
      await assert.rejects(fs.access(path.join(bundle, name)), { code: "ENOENT" });
    }
  }
  for (const bundle of [codex, claude])
    await assert.rejects(fs.access(path.join(bundle, "wake.mjs")), { code: "ENOENT" });
  const commonFiles = [
    "cli.mjs",
    "cross-agent.mjs",
    "turn-hook.mjs",
    "start-hook.mjs",
    "package.json",
    "THIRD_PARTY_NOTICES.txt",
    "LICENSE",
  ];
  for (const dir of ["docs", "skill-resources", "skills", "web"]) {
    const codexFiles = (await fs.readdir(path.join(codex, dir), { recursive: true })).map(
      (f) => `${dir}/${f.replaceAll("\\", "/")}`,
    );
    for (const file of codexFiles) {
      if (file.includes("/agents") || Object.values(hostDocuments).includes(file)) continue;
      if ((await fs.stat(path.join(codex, file))).isFile()) commonFiles.push(file);
    }
  }
  for (const file of commonFiles)
    assert.deepEqual(
      await fs.readFile(path.join(codex, file)),
      await fs.readFile(path.join(claude, file)),
      file,
    );
  for (const skill of ["bot", "graph", "init"])
    await assert.rejects(fs.access(path.join(claude, "skills", skill, "agents")), {
      code: "ENOENT",
    });
  await assert.rejects(fs.access(path.join(claude, ".codex-plugin")), { code: "ENOENT" });
  await assert.rejects(fs.access(path.join(codex, ".claude-plugin")), { code: "ENOENT" });
  assert.deepEqual(
    await fs.readFile(path.join(codex, "hooks/hooks.json")),
    await fs.readFile(path.join(root, "plugins/codex/tent/hooks/hooks.json")),
  );
  const catalogue = JSON.parse(
    await fs.readFile(
      path.join(distribution, "claude-code/.claude-plugin/marketplace.json"),
      "utf8",
    ),
  );
  assert.equal(catalogue.owner.name, "cucarol");
  assert.equal(catalogue.plugins[0].source, "./plugins/tent");
  const { buildPlugin } = await import(
    new URL("../scripts/build-plugin.mjs", import.meta.url).href
  );
  await assert.rejects(buildPlugin(distribution), /EEXIST/);
});

test("DSH package-manager packing includes the CLI", async () => {
  const bundle = bundleFor("dsh");
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const { stdout } = await promisify(exec)(npm + " pack --dry-run --ignore-scripts --json", {
    cwd: bundle,
    windowsHide: true,
  });
  const [{ files }] = JSON.parse(stdout) as { files: { path: string }[] }[];
  assert.ok(files.some(({ path: file }) => file === "cli.mjs"));
});

test("the DSH bundle mounts its native entry and carries the shared runtime", async () => {
  const { validateHostPackage } = await import(
    new URL("../scripts/validate-plugin.mjs", import.meta.url).href
  );
  const bundle = bundleFor("dsh");
  await validateHostPackage(bundle, "dsh");
  const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
  const manifest = JSON.parse(await fs.readFile(path.join(bundle, "package.json"), "utf8"));
  const template = JSON.parse(
    await fs.readFile(path.join(root, "plugins/dsh/tent/package.json"), "utf8"),
  );
  assert.equal("version" in template, false);
  assert.deepEqual(manifest, { ...template, version: pkg.version, license: pkg.license });
  assert.equal(manifest.engines.dsh, "0.2.1-rc.2");
  assert.equal(manifest.dsh.client.platform, "web");
  assert.equal(manifest.exports["./client"], "./client.js");
  for (const file of ["client.js", "view.mjs", "tent-icon.svg", "web/index.html"])
    await fs.access(path.join(bundle, file));
  for (const file of [
    "cli.mjs",
    "cross-agent.mjs",
    "start-hook.mjs",
    "turn-hook.mjs",
    "skills/bot/SKILL.md",
    "skills/graph/SKILL.md",
  ]) {
    assert.deepEqual(
      await fs.readFile(path.join(bundle, file)),
      await fs.readFile(path.join(bundleFor("codex"), file)),
      file,
    );
  }
});

test("unloading the DSH view plugin closes all sessions sharing its graph service", async () => {
  const workspace = path.join(fixture, "dsh view workspace");
  await fs.mkdir(workspace);
  await run("git", ["init"], { cwd: workspace, windowsHide: true });
  const bundle = bundleFor("dsh");
  await run(process.execPath, [path.join(bundle, "cli.mjs"), "init", workspace], {
    windowsHide: true,
  });
  const { registerTentView } = await import(pathToFileURL(path.join(bundle, "view.mjs")).href);
  let handler!: RequestListener;
  let disposeSession!: (session: { id: string }) => Promise<void> | undefined;
  const cleanups: Array<() => void | Promise<void>> = [];
  const disposedObservations: string[] = [];
  registerTentView(
    {
      sessions: { get: (id: string) => (id === "first" ? { id } : undefined) },
      workingDirectory: { get: () => workspace },
      sessionQuery: {
        observeSession: async (id: string) => ({
          header: { cwd: workspace },
          [Symbol.dispose]: () => disposedObservations.push(id),
        }),
      },
      connection: { admit: () => ({ peer: { principal: { kind: "owner" } } }) },
      on: (_event: string, dispose: typeof disposeSession) => (disposeSession = dispose),
      effect: (effects: () => Iterable<(typeof cleanups)[number]>) => cleanups.push(...effects()),
      webServer: {
        register: (route: { handler: RequestListener }) => {
          handler = route.handler;
          return () => {};
        },
      },
    },
    (error: unknown) => assert.fail(String(error)),
  );
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const request = (session: string, route = "") =>
    fetch(`http://127.0.0.1:${port}/tent/${session}/${route}`, {
      signal: AbortSignal.timeout(5_000),
    });
  try {
    const icon = await request("first", "_icon");
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get("content-type"), "image/svg+xml");
    assert.equal(await icon.text(), await fs.readFile(path.join(bundle, "tent-icon.svg"), "utf8"));

    const streams = [];
    for (const session of ["first", "second"]) {
      const page = await request(session);
      assert.equal(page.status, 200);
      await page.arrayBuffer();
      const events = await request(session, "api/events");
      assert.equal(events.status, 200);
      const stream = events.body!.getReader();
      assert.match(Buffer.from((await stream.read()).value!).toString(), /connected/);
      streams.push(stream);
    }
    assert.deepEqual(disposedObservations, ["second"]);
    const address = JSON.parse(
      await fs.readFile(path.join(workspace, ".tent/temp/view-address.json"), "utf8"),
    );
    const upstream = `http://127.0.0.1:${address.port}/${address.token}/api/graph`;
    const graph = await fetch(upstream);
    assert.equal(graph.status, 200);
    await graph.arrayBuffer();

    await Promise.all(cleanups.map((cleanup) => cleanup()));

    for (const stream of streams) assert.equal((await stream.read()).done, true);
    assert.equal((await request("first", "api/graph")).status, 404);
    assert.equal((await request("second", "api/graph")).status, 404);
    await assert.rejects(
      fetch(upstream, { signal: AbortSignal.timeout(1_000) }),
      (error: { cause?: NodeJS.ErrnoException }) => error.cause?.code === "ECONNREFUSED",
    );
  } finally {
    await Promise.all(["first", "second"].map((id) => disposeSession({ id })));
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
});

/** A machine with no Agent sessions and no cross-agent of its own. */
async function emptyHome(name: string) {
  const home = path.join(fixture, name);
  await fs.mkdir(home);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
  for (const key of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "DSH_HOME", "TENT_CROSS_AGENT"])
    delete env[key];
  return { home, env };
}

test("each host package runs its own cross-agent and leaves the standalone one's entry alone", async () => {
  const { home, env } = await emptyHome("bare home");
  for (const host of ["codex", "claude-code", "dsh"]) {
    const { stdout, stderr } = await run(
      process.execPath,
      [path.join(bundleFor(host), "cross-agent.mjs"), "list", "--json"],
      { env, windowsHide: true },
    );
    assert.deepEqual(JSON.parse(stdout), [], host);
    assert.equal(stderr, "", host);
  }
  await assert.rejects(fs.access(path.join(home, ".cross-agent", "entry.json")), {
    code: "ENOENT",
  });
  const bundled = await fs.readFile(path.join(bundleFor("codex"), "cross-agent.mjs"), "utf8");
  assert.ok(!bundled.includes("entry.json"));
});

test("the DSH package carries cross-agent's inbox, and its tools run the package's cross-agent", async (t) => {
  const bundle = bundleFor("dsh");
  const inbox = await fs.readFile(path.join(bundle, "cross-agent-dsh.mjs"), "utf8");
  assert.ok(!inbox.includes("entry.json"));
  const { env } = await emptyHome("dsh home");
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
  Object.assign(process.env, env);
  const plugin = await import(pathToFileURL(path.join(bundle, "cross-agent-dsh.mjs")).href);
  const tools: { name: string; execute: (a: object, exec: object) => Promise<string> }[] = [];
  const effects: (() => void)[] = [];
  t.after(() =>
    effects
      .splice(0)
      .reverse()
      .forEach((stop) => stop()),
  );
  plugin.apply({
    tools: {
      register: (tool: (typeof tools)[number]) => (tools.push(tool), () => {}),
    },
    effect: (start: () => (() => void) | void) => {
      const stop = start();
      if (stop) effects.push(stop);
      return () => {};
    },
  });
  assert.deepEqual(
    tools.map(({ name }) => name),
    ["cross_agent_list", "cross_agent_send"],
  );
  assert.equal(await tools[0]!.execute({}, { agent: { id: "dsh-session" } }), "");
  const index = await fs.readFile(path.join(bundle, "index.mjs"), "utf8");
  assert.match(index, /ctx\.plugin\(crossAgentInbox\)/);
});

test("the bundled CLI serves its page from the installed package", async () => {
  const workspace = path.join(fixture, "page workspace");
  await fs.mkdir(workspace);
  const cli = path.join(bundleFor("claude-code"), "cli.mjs");
  await run(process.execPath, [cli, "init", workspace], { windowsHide: true });
  const processHandle = spawn(
    process.execPath,
    [cli, "view", "--no-open", "--workspace", workspace],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = once(processHandle, "close");
  const lines = createInterface({ input: processHandle.stdout });
  try {
    const [address] = await once(lines, "line", { signal: AbortSignal.timeout(15_000) });
    assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/$/);
    const page = await fetch(address);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") ?? "", /text\/html/);
    assert.ok((await page.text()).length > 0);
    const graph = await fetch(new URL("api/graph", address));
    assert.equal(graph.status, 200);
    assert.equal((await graph.json()).workspace.name, path.basename(workspace));
  } finally {
    lines.close();
    processHandle.kill();
    await exited;
  }
});

test(
  "Git distribution has two root catalogues and publishes a single root commit without source or index changes",
  { timeout: 60_000 },
  async () => {
    const { publishPluginDistribution } = await import(
      new URL("../scripts/publish-plugin-dist.mjs", import.meta.url).href
    );
    const remote = path.join(fixture, "distribution-remote.git");
    const git = async (...args: string[]) =>
      (await run("git", args, { cwd: root, windowsHide: true })).stdout.trim();
    await git("init", "--bare", remote);
    const head = await git("rev-parse", "HEAD");
    const emptyTree = await git("--git-dir", remote, "write-tree");
    const main = await git(
      "--git-dir",
      remote,
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit-tree",
      emptyTree,
      "-m",
      "Preserve this branch",
    );
    await git("--git-dir", remote, "update-ref", "refs/heads/main", main);
    const beforeIndex = await git("diff", "--cached", "--raw");
    const published = await publishPluginDistribution(
      path.join(root, ".scratch", path.relative(scratch, distribution)),
      remote,
    );
    assert.equal(await git("--git-dir", remote, "rev-list", "--count", "plugin-dist"), "1");
    assert.equal(await git("--git-dir", remote, "rev-parse", "main"), main);
    assert.equal(await git("rev-parse", "HEAD"), head);
    assert.equal(await git("diff", "--cached", "--raw"), beforeIndex);
    const paths = (
      await git("--git-dir", remote, "ls-tree", "-r", "--name-only", "plugin-dist")
    ).split("\n");
    assert.ok(
      paths.every((file) => /^(codex|claude-code|dsh|\.agents|\.claude-plugin)\//.test(file)),
    );
    assert.ok(paths.includes("dsh/plugins/tent/cordis.patch.yml"));
    for (const [host, cataloguePath] of [
      ["codex", ".agents/plugins/marketplace.json"],
      ["claude-code", ".claude-plugin/marketplace.json"],
    ]) {
      const catalogue = JSON.parse(
        await git("--git-dir", remote, "show", `plugin-dist:${cataloguePath}`),
      );
      assert.equal(catalogue.name, "tent");
      assert.deepEqual(
        catalogue.plugins[0].source,
        host === "codex"
          ? { source: "local", path: "./codex/plugins/tent" }
          : "./claude-code/plugins/tent",
      );
      assert.ok(paths.includes(`${host}/plugins/tent/cli.mjs`));
    }
    const republished = await publishPluginDistribution(
      path.join(root, ".scratch", path.relative(scratch, distribution)),
      remote,
    );
    assert.equal(republished.tree, published.tree);
    assert.equal(await git("--git-dir", remote, "rev-list", "--count", "plugin-dist"), "1");
    assert.equal(await git("--git-dir", remote, "rev-parse", "plugin-dist"), republished.commit);
    assert.equal(await git("--git-dir", remote, "rev-parse", "main"), main);
  },
);

test("Claude Code Stop uses its own bundle even when PLUGIN_ROOT points elsewhere", async () => {
  const bundle = bundleFor("claude-code"),
    workspace = path.join(fixture, "claude user project");
  await fs.mkdir(workspace);
  await initializeProject(workspace);
  const launcher = path.join(bundle, "skill-resources/scripts/tent.mjs");
  await run(process.execPath, [launcher, "init", workspace], { cwd: workspace, windowsHide: true });
  await run(
    process.execPath,
    [launcher, "node", "create", "Top", "--type", "goal", "--id", "node-top000"],
    {
      cwd: workspace,
      windowsHide: true,
    },
  );
  await run(
    process.execPath,
    [
      launcher,
      "node",
      "create",
      "Context",
      "--type",
      "prompt",
      "--id",
      "node-ctx000",
      "--parent",
      "node-top000",
      "--file",
      "product.txt",
      "--body",
      "private Node body",
    ],
    { cwd: workspace, windowsHide: true },
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CLAUDE_PLUGIN_ROOT: bundle,
    PLUGIN_ROOT: path.join(fixture, "wrong plugin"),
  };
  delete env.CLAUDE_PROJECT_DIR;
  const hooks = JSON.parse(await fs.readFile(path.join(bundle, "hooks/hooks.json"), "utf8")).hooks;
  assert.deepEqual(Object.keys(hooks).sort(), ["SessionStart", "Stop"]);
  const invoke = (extra: Record<string, unknown> = {}, cwd = workspace, projectDir?: string) =>
    new Promise<string>((resolve, reject) => {
      const child = exec(
        hooks.Stop[0].hooks[0].command,
        {
          cwd,
          env: { ...env, CLAUDE_PROJECT_DIR: projectDir },
          windowsHide: true,
          timeout: 30_000,
        },
        (error, stdout, stderr) =>
          error || stderr
            ? reject(new Error(`${error?.message ?? ""}\n${stderr}`))
            : resolve(stdout),
      );
      child.stdin!.end(JSON.stringify({ hook_event_name: "Stop", cwd, ...extra }));
    });
  assert.deepEqual(JSON.parse(await invoke()), {});
  await fs.writeFile(path.join(workspace, "product.txt"), "after a native file edit");
  assert.deepEqual(JSON.parse(await invoke()), {});
  assert.deepEqual(JSON.parse(await invoke({ stop_hook_active: true })), {});
  const linked = path.join(fixture, "claude linked checkout");
  await run("git", ["-C", workspace, "worktree", "add", "--detach", linked]);
  await fs.writeFile(path.join(workspace, "product.txt"), "another edit in the original checkout");
  await fs.writeFile(path.join(linked, "other.txt"), "edit in the linked checkout");
  assert.deepEqual(
    JSON.parse(await invoke({ session_id: "moved-session" }, linked, workspace)),
    {},
  );
  const store = new SqliteDocumentHistory(path.join(workspace, ".tent"));
  try {
    const turns = (await store.turns.list()).map(({ turn }) => turn);
    assert.deepEqual(turns.find((turn) => turn.session === null && turn.files.length)?.files, [
      { path: "product.txt", nodes: ["node-ctx000"] },
    ]);
    const moved = turns
      .filter((turn) => turn.session === "moved-session")
      .map((turn) => [turn.checkout, turn.files.map(({ path }) => path)]);
    assert.deepEqual(
      moved.sort(),
      [
        [await fs.realpath(linked), ["other.txt"]],
        [await fs.realpath(workspace), ["product.txt"]],
      ].sort(),
    );
  } finally {
    await store.close();
  }

  const { validateHostPackage } = await import(
    new URL("../scripts/validate-plugin.mjs", import.meta.url).href
  );
  const hookLauncher = path.join(bundle, "hooks/session.mjs");
  await fs.rename(hookLauncher, `${hookLauncher}.saved`);
  try {
    await assert.rejects(validateHostPackage(bundle, "claude-code"), /ENOENT/);
  } finally {
    await fs.rename(`${hookLauncher}.saved`, hookLauncher);
  }
});

test(
  "standalone plugin runs direct documents and advisory hooks without a Service",
  { timeout: 180_000 },
  async (t) => {
    const bundle = bundleFor("codex");
    const workspace = path.join(fixture, "user project"),
      dataDir = path.join(fixture, "absent service state");
    await fs.mkdir(workspace);
    await initializeProject(workspace);
    const expectedSkills = ["bot", "graph", "init"];
    assert.deepEqual((await fs.readdir(path.join(bundle, "skills"))).sort(), expectedSkills);
    for (const skill of expectedSkills) {
      assert.equal(
        await fs.readFile(path.join(bundle, "skills", skill, "SKILL.md"), "utf8"),
        await fs.readFile(path.join(root, "skills", skill, "SKILL.md"), "utf8"),
      );
      assert.ok(
        (
          await fs.readFile(path.join(bundle, "skills", skill, "agents/openai.yaml"), "utf8")
        ).includes(`$tent:${skill}`),
      );
    }
    const manifest = JSON.parse(
      await fs.readFile(path.join(bundle, ".codex-plugin/plugin.json"), "utf8"),
    );
    assert.equal(manifest.mcpServers, undefined);
    assert.equal(manifest.mcp, undefined);
    // Deliberately unavailable: none of these document/Hook operations can attach it.
    await assert.rejects(fs.access(path.join(bundle, "service.mjs")), { code: "ENOENT" });
    const trap = path.join(workspace, "wrong-runtime-used");
    await fs.writeFile(
      path.join(workspace, "service.mjs"),
      `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(trap)},'bad');process.exit(91);`,
    );
    const env = { ...process.env, TENT_SERVICE_DATA_DIR: dataDir, PLUGIN_ROOT: bundle };
    const launcher = path.join(bundle, "skill-resources/scripts/tent.mjs");
    const cli = async (args: string[], stdin?: string) => {
      const child = run(process.execPath, [launcher, ...args], {
        cwd: workspace,
        env,
        windowsHide: true,
        timeout: 30_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      child.child.stdin!.end(stdin);
      return child;
    };
    const json = async (args: string[], stdin?: string) =>
      JSON.parse((await cli([...args, "--json"], stdin)).stdout);
    await cli(["init", workspace]);
    await cli(["node", "create", "Top", "--type", "goal", "--id", "node-top000"]);
    const node = (
      await json([
        "node",
        "create",
        "context",
        "--type",
        "prompt",
        "--parent",
        "node-top000",
        "--file",
        "product.txt",
        "--body",
        "Original input",
      ])
    ).node;
    const nodeFile = path.join(workspace, ".tent/Top/context/context.md");
    const before = await fs.readFile(nodeFile, "utf8");
    const versions = await json(["node", "history", node.nodeId]);
    const version = versions.items.flatMap(
      (event: { changes: { after?: { commit: string; path: string } }[] }) =>
        event.changes.flatMap((change) => (change.after ? [change.after] : [])),
    )[0];
    assert.ok(version);
    await fs.writeFile(nodeFile, before.replace("Original input", "Live changed"));
    const historical = await cli([
      "node",
      "history",
      node.nodeId,
      "--version",
      JSON.stringify(version),
    ]);
    assert.equal(historical.stdout, before);
    const hooks = JSON.parse(
      await fs.readFile(path.join(bundle, "hooks/hooks.json"), "utf8"),
    ).hooks;
    assert.deepEqual(Object.keys(hooks).sort(), ["SessionStart", "Stop"]);
    await assert.rejects(fs.access(path.join(bundle, "tool-hook.mjs")), { code: "ENOENT" });
    const hook = (event: string, extra: Record<string, unknown> = {}) =>
      new Promise<string>((resolve, reject) => {
        const child = exec(
          hooks[event][0].hooks[0].command,
          { cwd: workspace, env, windowsHide: true, timeout: 30_000 },
          (error, stdout, stderr) =>
            error ? reject(new Error(`${error.message}\n${stderr}`)) : resolve(stdout),
        );
        child.stdin!.end(
          JSON.stringify({
            hook_event_name: event,
            session_id: "fixture-session",
            cwd: workspace,
            ...extra,
          }),
        );
      });
    const latestFiles = async () => {
      const store = new SqliteDocumentHistory(path.join(workspace, ".tent"));
      try {
        return (await store.turns.list())[0]?.turn.files;
      } finally {
        await store.close();
      }
    };
    // The trap service.mjs is a new file no Node covers.
    assert.deepEqual(JSON.parse(await hook("Stop")), {});
    assert.deepEqual(await latestFiles(), [{ path: "service.mjs", nodes: [] }]);
    assert.deepEqual(JSON.parse(await hook("Stop")), {});
    await fs.writeFile(path.join(workspace, "product.txt"), "after a native shell edit");
    assert.deepEqual(JSON.parse(await hook("Stop")), {});
    assert.deepEqual(await latestFiles(), [{ path: "product.txt", nodes: [node.nodeId] }]);
    assert.deepEqual(JSON.parse(await hook("Stop", { stop_hook_active: true })), {});
    await assert.rejects(fs.access(dataDir), { code: "ENOENT" });
    await assert.rejects(fs.access(trap), { code: "ENOENT" });
    // A broken CLI is not repaired with a cwd/global runtime.
    const runtime = path.join(bundle, "cli.mjs");
    const saved = path.join(bundle, "cli.saved.mjs");
    await fs.rename(runtime, saved);
    try {
      await assert.rejects(cli(["node", "history", node.nodeId]), /ENOENT/);
    } finally {
      await fs.rename(saved, runtime);
    }
  },
);

test("packaged SessionStart commands give both hosts the workspace context", async () => {
  const workspace = await fs.mkdtemp(path.join(fixture, "start workspace-"));
  await initializeProject(workspace);
  await run(process.execPath, [path.join(bundleFor("codex"), "cli.mjs"), "init", workspace]);
  await run(process.execPath, [
    path.join(bundleFor("codex"), "cli.mjs"),
    "node",
    "create",
    "Top",
    "--type",
    "goal",
    "--id",
    "node-top000",
    "--workspace",
    workspace,
    "--body",
    "PRIVATE TOP BODY",
  ]);
  const elsewhere = await fs.mkdtemp(path.join(fixture, "outside workspace-"));
  for (const host of ["codex", "claude-code"]) {
    const bundle = bundleFor(host);
    const config = JSON.parse(await fs.readFile(path.join(bundle, "hooks/hooks.json"), "utf8"));
    const command = config.hooks.SessionStart[0].hooks[0].command;
    const cwd = host === "claude-code" ? elsewhere : workspace;
    const env = {
      ...process.env,
      ...(host === "claude-code" && { CLAUDE_PROJECT_DIR: workspace }),
      [host === "codex" ? "PLUGIN_ROOT" : "CLAUDE_PLUGIN_ROOT"]: bundle,
    };
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = exec(command, { cwd, env, windowsHide: true }, (error, stdout) =>
        error ? reject(error) : resolve(stdout),
      );
      child.stdin!.end(
        JSON.stringify({
          hook_event_name: "SessionStart",
          cwd,
          source: "compact",
          session_id: "fixture",
        }),
      );
    });
    const result = JSON.parse(stdout).hookSpecificOutput;
    assert.equal(result.hookEventName, "SessionStart");
    assert.ok(
      result.additionalContext.includes(
        "Top goal: Top: " + path.join(workspace, ".tent", "Top", "Top.md"),
      ),
    );
    assert.doesNotMatch(result.additionalContext, /PRIVATE TOP BODY/);
  }
});

test("packaged view exports the same self-contained graph from the CLI and HTTP", async () => {
  const workspace = await fs.mkdtemp(path.join(fixture, "snapshot 测试 workspace-"));
  await initializeProject(workspace);
  const bundle = bundleFor("codex");
  const cli = path.join(bundle, "cli.mjs");
  const systemRoot = path.join(workspace, ".tent");
  const call = (...args: string[]) => run(process.execPath, [cli, ...args], { cwd: workspace });
  await call("init");
  const old = "Historical </script> content.";
  await call("node", "create", "Top", "--type", "goal", "--id", "node-top000", "--body", old);
  await fs.appendFile(path.join(systemRoot, "Top/Top.md"), "\n\nCurrent content.\n");
  const stop = call("hook", "stop", "--host", "codex");
  stop.child.stdin!.end(
    JSON.stringify({ hook_event_name: "Stop", cwd: workspace, session_id: "snapshot" }),
  );
  await stop;

  const filename = path.join(workspace, "saved.html");
  const { stdout } = await call("view", "--output", "saved.html");
  assert.equal(stdout, `Wrote ${filename}: 1 Nodes, 1 turns. It opens in a browser on its own.\n`);
  const html = await fs.readFile(filename, "utf8");
  const read = (page: string) => {
    const raw = /<script id="tent-snapshot" type="application\/json">([^<]+)<\/script>/.exec(
      page,
    )?.[1];
    assert.ok(raw);
    return JSON.parse(raw);
  };
  const { saved, responses } = read(html);
  assert.equal(new Date(saved).toISOString(), saved);
  assert.doesNotMatch(html, /<script[^>]+src=|href="styles\.css"|url\(["']?fonts\//);
  assert.match(html, /data:image\/svg\+xml;base64,/);
  assert.match(html, /data:font\/woff2;base64,/);
  assert.equal(responses["api/graph"].nodes.length, 1);
  assert.match(responses["api/node/node-top000"].body, /Current content/);
  const event = responses["api/timeline"][0].id;
  assert.equal(responses["api/node/node-top000?event=" + event].body.trim(), old);
  const timeline = responses["api/timeline"] as {
    id: string;
    changes: { id: string; after: unknown }[];
  }[];
  assert.deepEqual(
    Object.keys(responses).filter((key) => key.includes("?event=")),
    timeline.flatMap(({ id, changes }) =>
      changes.flatMap((change) =>
        "id" in change && change.after
          ? [`api/node/${encodeURIComponent(change.id)}?event=${encodeURIComponent(id)}`]
          : [],
      ),
    ),
  );
  const turn = responses["api/turns"][0].id;
  assert.equal(responses["api/turn/" + turn].id, turn);
  await assert.rejects(call("view", "--output", "saved.html"), (error: { stderr: string }) => {
    assert.equal(error.stderr, `${filename} is already there. Name a new file.\n`);
    return true;
  });
  assert.equal(await fs.readFile(filename, "utf8"), html);
  await assert.rejects(
    call("view", "--output", "unused.html", "--no-open"),
    (error: { stderr: string }) => {
      assert.equal(error.stderr, "--output writes a file and exits; drop --no-open.\n");
      return true;
    },
  );
  await assert.rejects(fs.access(path.join(systemRoot, "temp/view-address.json")), {
    code: "ENOENT",
  });

  const snapshotTemplate = path.join(workspace, "view-snapshot.html");
  await fs.copyFile(path.join(bundle, "view-snapshot.html"), snapshotTemplate);
  const errors: unknown[] = [];
  const view = await serveView({
    workspaceRoot: workspace,
    systemRoot,
    assets: path.join(bundle, "web"),
    snapshotTemplate,
    reportError: (error) => errors.push(error),
  });
  try {
    const url = new URL("api/snapshot", view.address);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    const data = read(await response.text());
    const localDate = new Date(data.saved).toLocaleDateString("sv-SE");
    const downloadName = `${path.basename(workspace)}-${localDate}.html`;
    const disposition = response.headers.get("content-disposition") ?? "";
    const encoded =
      /^attachment; filename="snapshot __ workspace-[\x20-\x7e]+"; filename\*=UTF-8''(.+)$/.exec(
        disposition,
      )?.[1];
    assert.ok(encoded, disposition);
    assert.equal(decodeURIComponent(encoded), downloadName);
    assert.deepEqual(data.responses, responses);
    await fs.writeFile(snapshotTemplate, "<p>Invalid template</p>");
    const failed = await fetch(url);
    assert.equal(failed.status, 500);
    assert.equal(failed.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(await failed.text(), "Invalid Tent page template");
    assert.equal(errors.length, 1);
  } finally {
    await view.close();
  }
});

test(
  "native Stops record the session and the title cross-agent gives",
  { timeout: 60_000 },
  async () => {
    const caseRoot = await fs.mkdtemp(path.join(fixture, "session-workspaces-"));
    const workspace = path.join(caseRoot, "Workspace");
    const linked = path.join(caseRoot, "Linked");
    const session = "session-fixture";
    const env = {
      ...process.env,
      TENT_CROSS_AGENT: path.resolve("test/fixtures/fake-cross-agent.mjs"),
    };
    const cli = path.join(bundleFor("claude-code"), "skill-resources", "scripts", "tent.mjs");
    await fs.mkdir(workspace);
    await initializeProject(workspace);
    await run(process.execPath, [cli, "init", workspace], {
      cwd: workspace,
      env,
      windowsHide: true,
    });
    await run("git", ["-C", workspace, "worktree", "add", "--detach", linked]);

    const invoke = (host: "codex" | "claude-code", cwd: string, title: string) => {
      const command = "import(require('node:url').pathToFileURL(process.env.TENT_TEST_HOOK).href)";
      const child = execFile(process.execPath, ["-e", command, "--", "stop"], {
        cwd,
        env: {
          ...env,
          TENT_TEST_HOOK: path.join(bundleFor(host), "hooks", "session.mjs"),
          FAKE_CROSS_AGENT_LIST: JSON.stringify([{ id: session, host, name: title }]),
        },
        windowsHide: true,
        timeout: 15_000,
      });
      child.stdin!.end(
        JSON.stringify({
          hook_event_name: "Stop",
          cwd,
          session_id: session,
          last_assistant_message: host + " fixture reply",
        }),
      );
      return new Promise<void>((resolve, reject) => {
        let stderr = "";
        child.stderr!.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
        child.stdout!.resume();
        child.on("error", reject);
        child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr))));
      });
    };
    const latest = async () => {
      const store = new SqliteDocumentHistory(path.join(workspace, ".tent"));
      try {
        return (await store.turns.list())[0]?.turn;
      } finally {
        await store.close();
      }
    };
    for (const [host, cwd, title] of [
      ["codex", workspace, "Codex thread title"],
      ["claude-code", linked, "Claude session title"],
    ] as const) {
      await fs.writeFile(path.join(cwd, "product.txt"), host + " changed this checkout");
      await invoke(host, cwd, title);
      const turn = await latest();
      assert.deepEqual(
        { host: turn?.host, session: turn?.session, title: turn?.title, checkout: turn?.checkout },
        { host, session, title, checkout: await fs.realpath(cwd) },
      );
    }
  },
);
