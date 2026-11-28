import fs from "node:fs/promises";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { NodeFs } from "../../src/fs/node-fs.js";
import { SqliteDocumentHistory } from "../../src/fs/sqlite-history.js";

const [workspace, cut] = process.argv.slice(2) as [string, string];
const filename = path.join(workspace, "draft.json");
async function checkpoint(point: string, writePath?: string) {
  if (cut !== point) return;
  process.send?.({ point, pid: process.pid, writePath });
  await new Promise<void>(() => setInterval(() => {}, 1000));
}
if (cut === "ids-checkpointed") {
  const rename = fs.rename;
  fs.rename = async (...args) => {
    await rename(...args);
    if (String(args[1]) === filename) await checkpoint(cut);
  };
  syncBuiltinESMExports();
}
if (cut === "partial-file") {
  const open = fs.open;
  fs.open = async (...args) => {
    const handle = await open(...args);
    const writePath = String(args[0]);
    if (args[1] === "wx" && path.dirname(writePath) === path.join(workspace, ".tent", "Parent")) {
      const write = handle.writeFile.bind(handle);
      handle.writeFile = async (data) => {
        if (typeof data !== "string") throw new Error("Expected a Node document");
        const bytes = Buffer.from(data);
        await write(bytes.subarray(0, Math.floor(bytes.length / 2)));
        await handle.sync();
        await checkpoint(cut, writePath);
      };
    }
    return handle;
  };
  syncBuiltinESMExports();
}
if (cut === "node-written") {
  const write = NodeFs.prototype.createFile;
  NodeFs.prototype.createFile = async function (file, raw) {
    await write.call(this, file, raw);
    if (file === "Parent/Parent.md") await checkpoint(cut);
  };
}
if (cut === "captured") {
  const capture = SqliteDocumentHistory.prototype.capture;
  SqliteDocumentHistory.prototype.capture = async function (...args) {
    const result = await capture.apply(this, args);
    if (args[1]?.operation === "node.write-many") await checkpoint(cut);
    return result;
  };
}
const { runNodeCommand } = await import("../../src/cli/node-commands.js");
const result = await runNodeCommand("create", ["--draft", "draft.json", "--json"], {
  workspace,
});
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.exitCode;
