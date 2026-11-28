import { openTestFs, removeTestFixture } from "./node-fs.js";
import { historyHead } from "./scratch.js";
import { initializeFixtureHistory, initializeFixtureRepository } from "./scratch.js";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { scaffoldInWorkspace } from "./scaffold.js";
import { isOperationalPath } from "../src/core/base/paths.js";
import { validateNodeName } from "../src/core/store/scaffold.js";
import { createNode } from "../src/core/graph/ops.js";
import { checkGraph } from "../src/core/check/graph-check.js";
import { runNodeCommand } from "../src/cli/node-commands.js";
import { runWorkspaceCommand } from "../src/cli/workspace-commands.js";
import { testScratchRoot } from "./scratch.js";

const RAW_FAILURE = /ENOENT|update-index|Path escapes|Invalid input|"code"|\[\s*\{/;

async function fixture(t: TestContext, withHistory = true) {
  const root = await fs.mkdtemp(path.join(testScratchRoot(), "node-name-rules-"));
  t.after(() =>
    removeTestFixture(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  await scaffoldInWorkspace(root, { name: "Name rules" });
  initializeFixtureRepository(root);
  const systemRoot = path.join(root, ".tent");
  if (withHistory) await initializeFixtureHistory(systemRoot);
  const adapter = openTestFs(systemRoot);
  const env = { fs: adapter };
  const fileExists = async (filename: string) => {
    try {
      return (await fs.stat(filename)).isFile();
    } catch {
      return false;
    }
  };
  return { root, systemRoot, adapter, env, fileExists };
}

/** Files outside the history database and temporary state. */
async function snapshot(systemRoot: string) {
  const files: Record<string, string> = {};
  for (const entry of await fs.readdir(systemRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path
      .relative(systemRoot, path.join(entry.parentPath, entry.name))
      .split(path.sep)
      .join("/");
    if (isOperationalPath(file)) continue;
    files[file] = await fs.readFile(path.join(systemRoot, file), "utf8");
  }
  return files;
}

async function invalidNameDraft(root: string, name: string) {
  const filename = path.join(root, "invalid-name.draft.json");
  const raw = JSON.stringify({
    items: [
      {
        ref: "x",
        id: "node-prefl0",
        name,
        type: "goal",
        body: "Validate this name before writing",
      },
    ],
  });
  await fs.writeFile(filename, raw);
  const result = await runNodeCommand("create", ["--draft", filename], { workspace: root });
  assert.equal(
    await fs.readFile(filename, "utf8"),
    raw,
    "name preflight leaves the draft unchanged",
  );
  return result;
}

test("Node names follow Windows file-name rules on every platform", () => {
  for (const character of ["<", ">", ":", '"', "|", "?", "*"])
    assert.throws(
      () => validateNodeName(`a${character}b`),
      (error: Error) =>
        error.message.includes(`the character ${character} `) && !RAW_FAILURE.test(error.message),
      character,
    );
  for (const name of ["a/b", "a\\b"])
    assert.throws(() => validateNodeName(name), /cannot contain path separators/);
  assert.throws(() => validateNodeName("a\tb"), /cannot contain a tab/);
  // The raw input is checked, so trimming cannot hide these characters at either end.
  for (const name of ["Name\t", "\tName", " \tName "])
    assert.throws(() => validateNodeName(name), /cannot contain a tab/, JSON.stringify(name));
  for (const name of ["Name\r\n", "Name\n", "\rName", `Name${String.fromCharCode(0x2028)}`])
    assert.throws(() => validateNodeName(name), /cannot contain newlines/, JSON.stringify(name));
  for (const name of ["Name\x01", "\x1fName", "Name\x7f"])
    assert.throws(
      () => validateNodeName(name),
      /cannot contain control characters/,
      JSON.stringify(name),
    );
  assert.throws(() => validateNodeName("a\u0001b"), /cannot contain control characters/);
  for (const name of [
    "CON",
    "con",
    "Prn",
    "AUX",
    "NUL",
    "NUL.txt",
    "aux.md",
    "COM1",
    "com9.md",
    "LPT1",
    "lpt9.tar.gz",
    "CON .txt",
    // Windows also reserves COM and LPT followed by superscript 1, 2 and 3.
    "COM¹",
    "com²",
    "COM³",
    "LPT¹",
    "lpt²",
    "LPT³",
    "COM².txt",
    "lpt¹.tar.gz",
    " COM³ .md ",
  ])
    assert.throws(
      () => validateNodeName(name),
      (error: Error) => error.message === `${name.trim()} is a reserved file name on Windows.`,
      name,
    );
  for (const name of ["trail.", "a..", "dots. ."])
    assert.throws(() => validateNodeName(name), /cannot end with a dot/, name);
  for (const name of [
    "CONSOLE",
    "COM10",
    "LPT0",
    "COM",
    "NULL",
    "con-comments",
    "auxiliary.md",
    "COM⁴",
    "LPT⁰",
    "COM¹²",
    "COM¹x",
  ])
    assert.equal(validateNodeName(name), name);
  assert.equal(validateNodeName("  spaced  "), "spaced");
  assert.throws(() => validateNodeName(".."), /reserved or excluded/);
});

test("create and create draft reject invalid names with one diagnostic and a Next command before writing", async (t) => {
  const { root, systemRoot } = await fixture(t);
  const globals = { workspace: root };
  const created = await runNodeCommand("create", ["Goal", "--type", "goal", "--json"], globals);
  assert.equal(created.exitCode, 0, created.stderr);
  const before = await snapshot(systemRoot);
  const invalid = [
    "a:b",
    "a?b",
    "a|b",
    "a\tb",
    "TrailingTab\t",
    "\tLeadingTab",
    "TrailingNewline\r\n",
    "CON",
    "nul.txt",
    "trail.",
  ];
  for (const name of invalid) {
    const results = [
      await runNodeCommand("create", [name, "--type", "goal"], globals),
      await invalidNameDraft(root, name),
    ];
    assert.match(results[1]!.stderr, /^Entry @x: /, name);
    for (const result of results) {
      assert.equal(result.exitCode, 1, name);
      if (name === "CON" || name === "nul.txt") {
        assert.match(
          result.stderr,
          /^(?:Entry @x: )?.+ is a reserved file name on Windows\.\n$/,
          name,
        );
      } else {
        assert.match(result.stderr, /^(?:Entry @x: )?Node name /, name);
        assert.equal(result.stderr.trim().split("\n").length, 2, name);
        assert.match(result.stderr.trim().split("\n")[1]!, /^Next: tent node /);
      }
      assert.doesNotMatch(result.stderr, RAW_FAILURE, name);
    }
  }
  assert.deepEqual(await snapshot(systemRoot), before);
});

test("create and create draft reject superscript COM and LPT device names without writing or committing", async (t) => {
  const { root, systemRoot } = await fixture(t);
  const globals = { workspace: root };
  const created = await runNodeCommand("create", ["Goal", "--type", "goal", "--json"], globals);
  assert.equal(created.exitCode, 0, created.stderr);
  const head = async () => (await historyHead(systemRoot)).trim();
  const before = await snapshot(systemRoot);
  const headBefore = await head();
  for (const name of ["COM¹", "LPT³", "COM².txt"]) {
    const results = [
      await runNodeCommand("create", [name, "--type", "goal"], globals),
      await invalidNameDraft(root, name),
    ];
    assert.match(results[1]!.stderr, /^Entry @x: /, name);
    for (const result of results) {
      assert.equal(result.exitCode, 1, name);
      assert.match(
        result.stderr,
        /^(?:Entry @x: )?.+ is a reserved file name on Windows\.\n$/,
        name,
      );
      assert.doesNotMatch(result.stderr, RAW_FAILURE, name);
    }
    assert.deepEqual(await snapshot(systemRoot), before, name);
    assert.equal(await head(), headBefore, name);
  }
  // COM10 is not a device name and stays an ordinary Node.
  const parent = JSON.parse(created.stdout).node.nodeId;
  const control = await runNodeCommand(
    "create",
    ["COM10", "--type", "goal", "--parent", parent, "--json"],
    globals,
  );
  assert.equal(control.exitCode, 0, control.stderr);
  assert.equal(JSON.parse(control.stdout).node.path, ".tent/Goal/COM10/COM10.md");
  assert.notEqual(await head(), headBefore);
});
