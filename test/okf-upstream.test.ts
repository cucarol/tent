import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scriptUrl = (name: string) => new URL(`../scripts/${name}`, import.meta.url).href;

async function readPinned() {
  const { parsePinned } = await import(scriptUrl("okf-upstream.mjs"));
  const raw = await fs.readFile(path.join(repoRoot, "docs", "upstream", "okf-SPEC.md"), "utf8");
  return parsePinned(raw) as { fields: Record<string, string>; body: string };
}

test("SPEC declares the same OKF version as the pinned upstream text", async () => {
  const { fields } = await readPinned();
  const spec = await fs.readFile(path.join(repoRoot, "docs/SPEC.md"), "utf8");
  const section = spec.slice(spec.indexOf("## 1."), spec.indexOf("## 2.")).trim();
  assert.ok(
    section.endsWith(
      "The graph is an Open Knowledge Format v" +
        fields["okf-version"] +
        " bundle: every Markdown document under `.tent/` has YAML frontmatter with a `type`.",
    ),
  );
});

test("pinned OKF spec is unmodified upstream text that drives okf-check", async () => {
  const { fields, body } = await readPinned();
  assert.equal(createHash("sha256").update(body).digest("hex"), fields.sha256);
  assert.equal(Buffer.byteLength(body), Number(fields.bytes));
  assert.ok(body.includes(`\n**Version ${fields["okf-version"]}**\n`));
  const { pinnedOkfSpec } = await import(scriptUrl("okf-check.mjs"));
  assert.deepEqual(pinnedOkfSpec(), { version: fields["okf-version"], source: fields.source });

  const { parsePinned, renderPinned, diffLines, SOURCE } = await import(
    scriptUrl("okf-upstream.mjs")
  );
  assert.equal(fields.source, SOURCE);
  const rendered = parsePinned(
    renderPinned({ commit: "abc", date: "2026-01-01T00:00:00Z", fetchedAt: "now", body }),
  );
  assert.equal(rendered.body, body);
  assert.equal(rendered.fields.sha256, fields.sha256);
  assert.deepEqual(diffLines(body, body), { changed: 0, added: 0, removed: 0, lines: [] });
  const drift = diffLines("a\nb\nc\nd", "a\nB\nc\nd\ne");
  assert.deepEqual(
    { changed: drift.changed, added: drift.added, removed: drift.removed },
    { changed: 1, added: 1, removed: 0 },
  );
  assert.deepEqual(drift.lines[0], { op: "-", line: 2, text: "b" });
});
