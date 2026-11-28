import { testScratchRoot } from "./scratch.js";
import { removeTestFixture } from "./node-fs.js";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { initializeFixtureRepository } from "./scratch.js";

async function fixture(t: TestContext) {
  const scratch = testScratchRoot();
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, "cli-native-options-"));
  t.after(() => removeTestFixture(root, { recursive: true, force: true }));
  return root;
}

function cli(cwd: string, args: string[], stdin = "") {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        fileURLToPath(new URL("../src/cli/tent.ts", import.meta.url)),
        ...args,
      ],
      {
        cwd,
        windowsHide: true,
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(
              ([key]) =>
                !key.startsWith("TENT_") && !["CODEX_THREAD_ID", "CLAUDE_SESSION_ID"].includes(key),
            ),
          ),
          TENT_SERVICE_DATA_DIR: path.join(cwd, "absent-service"),
        },
      },
    );
    let stdout = "",
      stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

test("init parses only its own options in isolated directories", async (t) => {
  const root = await fixture(t);
  initializeFixtureRepository(root);
  const created = await cli(root, ["init", "--", "--workspace-name"]);
  assert.equal(created.code, 0, created.stderr);
  await fs.stat(path.join(root, "--workspace-name", ".tent"));
  const rejected = await cli(root, ["init", "untouched", "--unknown"]);
  assert.equal(rejected.code, 1);
  assert.match(rejected.stderr, /Unknown option|argument/);
  await assert.rejects(fs.stat(path.join(root, "untouched")), { code: "ENOENT" });
});
