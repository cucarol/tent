import { fixtureFile } from "./node-fs.js";
import { removeTestFixture } from "./node-fs.js";
import { openTestFs } from "./node-fs.js";
import { testScratchRoot } from "./scratch.js";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { test } from "node:test";
import { contentEtag } from "../src/core/base/etag.js";
import {
  extractOutLinksDetailed as extractOutLinks,
  extractOutLinksDetailed,
} from "../src/core/base/links.js";

test("contentEtag: stable hash slice", () => {
  assert.equal(contentEtag("abc"), contentEtag("abc"));
  assert.notEqual(contentEtag("abc"), contentEtag("abd"));
  assert.equal(contentEtag("x").length, 24);
});

test("extractOutLinks: Markdown and external references", () => {
  const links = extractOutLinks(
    "See [[Alpha]] and [Beta](beta/beta.md) plus https skip [ext](https://x.test)",
  );
  assert.equal(
    links.some((l) => l.raw === "Alpha"),
    false,
  );
  assert.equal(
    links.some((l) => l.kind === "md" && l.raw.includes("beta")),
    true,
  );
  assert.equal(
    links.some((l) => l.kind === "artifact"),
    true,
  );
});

test("NodeFs binary read/write: exact bytes including NUL and non-UTF8", async (t) => {
  const scratch = path.resolve(testScratchRoot());
  await fs.mkdir(scratch, { recursive: true });
  const dir = await fs.mkdtemp(path.join(scratch, "tent-bin-"));
  t.after(() => removeTestFixture(dir, { recursive: true, force: true }));
  const fsa = openTestFs(dir);
  const bytes = new Uint8Array([0x00, 0xff, 0xfe, 0x01, 0x00, 0x80, 0x7f]);
  await fs.mkdir(path.dirname(fixtureFile(fsa, "attachments/node-x/raw.bin")), { recursive: true });
  await fs.writeFile(fixtureFile(fsa, "attachments/node-x/raw.bin"), bytes);
  const round = await fsa.readBinary("attachments/node-x/raw.bin");
  assert.deepEqual([...round], [...bytes]);
  // No path escape
  await assert.rejects(
    () => fsa.readBinary("..\\..\\windows\\system32\\drivers\\etc\\hosts"),
    /escapes Tent root/i,
  );
});

test("historical attachment links are ordinary links while images remain separate", () => {
  const targets = [
    "../attachments/node-x/draft..final.png",
    "../attachments/node-x/my shot.png",
    "../attachments/node-x/file(1).bin",
  ];
  const body =
    targets.map((target) => `![](<${target}>)`).join("\n") + "\nSee [RealConcept](RealConcept)\n";
  assert.deepEqual(
    extractOutLinks(body).map((link) => link.raw),
    ["RealConcept"],
  );
  assert.deepEqual(
    extractOutLinksDetailed(targets.map((target) => `[file](<${target}>)`).join("\n")).map(
      (link) => link.raw,
    ),
    targets,
  );
});
