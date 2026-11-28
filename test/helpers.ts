import { removeTestFixture } from "./node-fs.js";
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import { testScratchRoot } from "./scratch.js";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import type { TestContext } from "node:test";
import type { FsAdapter } from "../src/core/store/adapter.js";

export async function makeTent(t: TestContext): Promise<string> {
  const dir = await fs.mkdtemp(path.join(testScratchRoot(), "tent-"));
  t.after(() =>
    removeTestFixture(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }),
  );
  const box = (relativePath: string, frontmatter: string, body = "") => {
    const folderName = relativePath.split("/").pop() || relativePath;
    return fs
      .mkdir(path.join(dir, relativePath), { recursive: true })
      .then(() =>
        fs.writeFile(
          path.join(dir, relativePath, `${folderName}.md`),
          `---\n${frontmatter}\n---\n${body}\n`,
        ),
      );
  };
  await box("goal", "id: node-goal00\ntype: goal");
  await box("goal/找营地", "id: node-0000g1\ntype: goal");
  await box("goal/找营地/装车", "id: node-0000g2\ntype: goal");
  await box("goal/prompt", "id: node-prompt\ntype: goal");
  await box("goal/prompt/装车清单", "id: node-0000p1\ntype: prompt", "先放帐篷和睡袋");
  await box("goal/prompt/草稿", "id: node-0000p2\ntype: prompt");
  await box("goal/营地地图", "id: node-0000o1\ntype: output");
  await fs.mkdir(path.join(dir, "temp"), { recursive: true });
  await box("goal/prompt/路线资料", "id: node-0000a1\ntype: prompt");
  return dir;
}

/** Wrap FsAdapter and fail on the Nth writeFile call (1-based). */
export function injectWriteFailure(
  inner: FsAdapter,
  failOnWriteNumber: number,
): {
  fs: FsAdapter;
  writeCount: () => number;
} {
  let writes = 0;
  const fsAdapter = new Proxy(inner, {
    get(target, key) {
      if (key === "writeFile")
        return async (p: string, content: string) => {
          writes += 1;
          if (writes === failOnWriteNumber) {
            throw new Error(`injected write failure #${failOnWriteNumber} on ${p}`);
          }
          return target.writeFile(p, content);
        };
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { fs: fsAdapter, writeCount: () => writes };
}

export function git(dir: string, ...args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "The Tent Test",
        GIT_AUTHOR_EMAIL: "test@example.invalid",
        GIT_COMMITTER_NAME: "The Tent Test",
        GIT_COMMITTER_EMAIL: "test@example.invalid",
      },
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `git ${args.join(" ")} exit ${code}`));
    });
  });
}

export function cli(
  dir: string,
  ...args: string[]
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const tsxLoader = path.join(process.cwd(), "node_modules", "tsx", "dist", "loader.mjs");
    const cliPath = path.join(process.cwd(), "src", "cli", "tent.ts");
    const child = spawn(
      process.execPath,
      ["--import", pathToFileURL(tsxLoader).href, cliPath, ...args],
      {
        cwd: dir,
        env: {
          ...process.env,
          TENT_HOME: path.join(dir, ".tent-test-home"),
          TENT_SERVICE_DATA_DIR: path.join(dir, ".tent-test-home", "no-service"),
        },
        windowsHide: true,
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

export async function configureTestGitIdentity(dir: string): Promise<void> {
  await git(dir, "config", "user.name", "The Tent Test");
  await git(dir, "config", "user.email", "test@example.invalid");
}
