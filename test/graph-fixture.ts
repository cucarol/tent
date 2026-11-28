import fs from "node:fs/promises";
import path from "node:path";
import type { TestContext } from "node:test";
import { serializeFrontmatter } from "../src/core/base/frontmatter.js";
import { initializeFixtureWorkspace, testScratchRoot } from "./scratch.js";
import { openTestFs, removeTestFixture } from "./node-fs.js";

export async function graphFixture(t: TestContext, top = true) {
  const workspace = await fs.mkdtemp(path.join(testScratchRoot(), "graph-"));
  t.after(() =>
    removeTestFixture(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }),
  );
  await initializeFixtureWorkspace(workspace);
  const systemRoot = path.join(workspace, ".tent");
  const adapter = openTestFs(systemRoot);
  const node = async (file: string, data: Record<string, unknown>, body = "") => {
    await adapter.writeFile(file, serializeFrontmatter(data, body));
    return path.join(systemRoot, file);
  };
  const projectFile = async (file: string, body = "") => {
    const full = path.join(workspace, file);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, body);
    return full;
  };
  if (top) await node("Top/Top.md", { id: "node-top000", type: "goal" });
  return { workspace, systemRoot, adapter, node, projectFile };
}
