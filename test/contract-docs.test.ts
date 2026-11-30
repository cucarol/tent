import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => fs.readFile(path.join(repoRoot, file), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

// Agent-facing text: every SKILL.md, the shared references and each host's own references.
async function agentFacingFiles(): Promise<string[]> {
  const files = [
    "plugins/codex/tent/host-hooks.md",
    "plugins/claude-code/tent/host-hooks.md",
    "plugins/dsh/tent/host-hooks.md",
    "skills/init/references/map.md",
  ];
  for (const entry of await fs.readdir(path.join(repoRoot, "skills"), { withFileTypes: true }))
    if (entry.isDirectory()) files.push(`skills/${entry.name}/SKILL.md`);
  for (const name of await fs.readdir(path.join(repoRoot, "skill-resources", "references")))
    if (name.endsWith(".md")) files.push(`skill-resources/references/${name}`);
  return files.sort();
}

test("each host's Agent documents follow official Skill limits and reference depth", async () => {
  const { hosts, validateSourceDocuments } = await import(
    new URL("../scripts/validate-plugin.mjs", import.meta.url).href
  );
  for (const host of hosts) await validateSourceDocuments(repoRoot, host);
});

test("Skill validation follows Markdown semantics and rejects actual nested references", async () => {
  const { validateDocuments } = await import(
    new URL("../scripts/validate-plugin.mjs", import.meta.url).href
  );
  const skill =
    '---\nname: example\ndescription: "Reads useful context. Use when context is needed."\n---\n';
  const file = "skills/example/SKILL.md",
    reference = "skills/example/references/one.md";
  const documents = new Map([
    [file, skill + "[Read][guide]\n\n[guide]: references/one.md"],
    [reference, "Example: `[Node](other.md)`\n\n```md\n[Node](other.md)\n```"],
  ]);
  validateDocuments(documents);
  documents.set(reference, "[Next][other]\n\n[other]: two.md");
  assert.throws(() => validateDocuments(documents), /references must not link/);
  documents.set(reference, "# Guide\n" + "line\n".repeat(100));
  assert.throws(() => validateDocuments(documents), /table of contents/);
  documents.set(
    reference,
    "# Guide\n\n- [Details][contents]\n\n[contents]: #details\n\n## Details\n" +
      "line\n".repeat(100),
  );
  validateDocuments(documents);
  documents.set(file, skill + "line\n".repeat(500));
  assert.throws(() => validateDocuments(documents), /below 500/);
  documents.set(file, skill.replace("name: example", "name: Example"));
  assert.throws(() => validateDocuments(documents), /name must use/);
  documents.set(file, skill.replace("Reads useful context.", "Use this to read context."));
  assert.throws(() => validateDocuments(documents), /third person/);
  documents.set(file, skill.replace("Reads useful context.", "Reads " + "x".repeat(1024)));
  assert.throws(() => validateDocuments(documents), /1024/);
});

test("SPEC and Skills use Workspace-root paths and stable Node ids", async () => {
  const spec = flat(await read("docs/SPEC.md"));
  assert.ok(
    spec.includes("Paths start at the Workspace root, in the document and at the CLI alike"),
  );
  assert.ok(
    spec.includes(
      "A Node refers to another with a Markdown link whose target is the id, as `[Sign-in](node-k2m9qa)`. Tent never rewrites a link, and an id written outside a link is plain text.",
    ),
  );
  const graph = await read("skills/graph/SKILL.md");
  assert.ok(
    graph.includes(
      "Paths start at the Workspace root. Refer to another Node by its id, as `[Sign-in](node-k2m9qa)`.",
    ),
  );
  assert.ok(graph.includes("path.md#Heading"));
  assert.ok(
    graph.includes("| A Node id, such as one named in a message | `tent load <node-id>` |"),
  );
});

test("Node types and map entries follow the current SPEC and Skills", async () => {
  const spec = await read("docs/SPEC.md");
  assert.ok(spec.includes("`type` is exactly `goal`, `prompt` or `output`:"));
  assert.ok(spec.includes("Coverage does not depend on `type`"));
  const graph = await read("skills/graph/SKILL.md");
  for (const row of ["| `goal` |", "| `prompt` |", "| `output` |"])
    assert.ok(graph.includes(row), row);
  const map = await read("skills/init/references/map.md");
  assert.ok(map.includes("An entry has `ref`, `name`, `type`, `parent`, `files` and `body`."));
  assert.ok(map.includes("it has no `parent`."));
  for (const file of await agentFacingFiles())
    assert.doesNotMatch(
      await read(file),
      /tent node (?:get|list|read-many|search|relations|tags|append|write|write-many|link-output)(?:[ `]|$)/,
      file,
    );
});

test("Stop and the comment package present the SPEC's exact text", async () => {
  const spec = await read("docs/SPEC.md");
  const blocks = (from: string, to: string) => {
    const start = spec.indexOf(from);
    const section = spec.slice(start, spec.indexOf(to, start));
    return [...section.matchAll(/^```text\r?\n([\s\S]+?)\r?\n```/gm)].map((match) =>
      match[1]!.replaceAll("\r\n", "\n"),
    );
  };
  const { formatStopProblems } = await import("../src/core/return/stop-coverage.js");
  const { formatCommentsBlock } = await import("../src/core/comments/user-comments.js");
  const problems = [{ path: "<absolute path>", problem: "<problem>" }];
  assert.deepEqual(blocks("### Stop", "## 6. Mapping a project"), [formatStopProblems(problems)]);
  const comments = blocks("## 8. The page", "## 9.").find((block) =>
    block.startsWith("The user left these comments"),
  );
  assert.equal(formatCommentsBlock(["<comment>", "<comment>"]), comments);
});
