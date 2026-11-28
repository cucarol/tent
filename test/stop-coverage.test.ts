import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { loadNodeCatalog } from "../src/core/graph/node-catalog.js";
import {
  buildStopCoverageIndex,
  formatStopProblems,
  selectStopCoverage,
  stopCoverageSections,
  type StopCoverageIndex,
} from "../src/core/return/stop-coverage.js";
import { sectionKey, sectionFingerprints } from "../src/core/return/section-fingerprint.js";
import { materialCoverageContains } from "../src/core/base/material-coverage-match.js";

import { graphFixture } from "./graph-fixture.js";

async function fixture(t: TestContext) {
  const f = await graphFixture(t);
  const ids = new Map<string, string>();
  const node = async (name: string, metadata: string, body = "secret body") => {
    if (!/(?:^|\n)type:/.test(metadata)) metadata = "type: goal\n" + metadata;
    const id = ids.get(name) ?? "node-" + String(ids.size).padStart(6, "0");
    ids.set(name, id);
    const file = "Top/" + name + "/" + path.basename(name) + ".md";
    await f.adapter.writeFile(file, "---\nid: " + id + "\n" + metadata + "\n---\n" + body);
  };
  return {
    ...f,
    node,
    load: async () => buildStopCoverageIndex(await loadNodeCatalog(f.adapter), f.systemRoot),
  };
}
const names = (index: StopCoverageIndex, files: string[], sections?: ReadonlySet<string>) =>
  selectStopCoverage(index, files, sections).map((node) => node.name);

const indexed = (name: string, materials: StopCoverageIndex["nodes"][number]["materials"]) => ({
  nodeId: `node-${name.toLowerCase()}`,
  name,
  path: path.resolve(`.tent/${name}/${name}.md`),
  materials,
});

test("prepared coverage retains shared path validation, directory boundaries and root coverage", () => {
  const declarations = [
    { kind: "directory", prefix: "" },
    { kind: "directory", prefix: "src/" },
    { kind: "prefix", prefix: "src/util" },
    { kind: "file", prefix: "src/exact.ts" },
  ] as const;
  const files = [
    "README.md",
    "src",
    "src/a.ts",
    "src/utils/a.ts",
    "src/utility.ts",
    "src/exact.ts",
    "src-other/a.ts",
    "",
    "/src/a.ts",
    "src\\a.ts",
    "../src/a.ts",
    "./src/a.ts",
    "src//a.ts",
    "src/a.ts/",
    ".tent/A/A.md",
  ];
  for (const declaration of declarations) {
    const material =
      declaration.kind === "file"
        ? { kind: "file" as const, path: declaration.prefix }
        : declaration;
    const index = { nodes: [indexed("Match", [material])] };
    for (const file of files)
      assert.deepEqual(
        names(index, [file]),
        materialCoverageContains(declaration, file) ? ["Match"] : [],
        `${declaration.kind} ${declaration.prefix} / ${file}`,
      );
  }
  assert.deepEqual(names({ nodes: [indexed("Root", [declarations[0]])] }, ["src-other/a.ts"]), [
    "Root",
  ]);
  assert.deepEqual(names({ nodes: [indexed("Root", [declarations[0]])] }, files.slice(7)), []);
  assert.deepEqual(
    names({ nodes: [indexed("Directory", [declarations[1]])] }, ["src", "src-other/a.ts"]),
    [],
  );
  assert.deepEqual(
    names({ nodes: [indexed("Prefix", [declarations[2]])] }, [
      "src/util",
      "src/utils/a.ts",
      "src/utility.ts",
    ]),
    ["Prefix"],
  );
});

test("prepared files and changed sections tie above the longest directory or prefix", () => {
  const index = {
    nodes: [
      indexed("Root", [{ kind: "directory", prefix: "" }]),
      indexed("Directory", [{ kind: "directory", prefix: "docs/" }]),
      indexed("Prefix", [{ kind: "prefix", prefix: "docs/spec" }]),
      indexed("Peer", [{ kind: "prefix", prefix: "docs/spec" }]),
      indexed("Section", [{ kind: "file", path: "docs/spec.md", heading: "Rules" }]),
      indexed("File", [{ kind: "file", path: "docs/spec.md" }]),
    ],
  };
  assert.deepEqual(names(index, ["docs/spec.md"], new Set([sectionKey("docs/spec.md", "Rules")])), [
    "Section",
    "File",
  ]);
  assert.deepEqual(names(index, ["docs/spec.md"]), ["File"]);
  assert.deepEqual(names(index, ["docs/specification.md"]), ["Prefix", "Peer"]);
  assert.deepEqual(names(index, ["docs/another.md"]), ["Directory"]);
  assert.deepEqual(names(index, ["elsewhere.md"]), ["Root"]);
});

test("prepared coverage preserves host case rules and checks section changes per call", () => {
  const index = {
    nodes: [
      indexed("Directory", [{ kind: "directory", prefix: "SRC/" }]),
      indexed("Section", [{ kind: "file", path: "SRC/FILE.md", heading: "Rules" }]),
    ],
  };
  const isWindows = process.platform === "win32";
  assert.deepEqual(names(index, ["src/other.ts"]), isWindows ? ["Directory"] : []);
  assert.deepEqual(
    names(index, ["src/file.md"], new Set([sectionKey("SRC/FILE.md", "Rules")])),
    isWindows ? ["Section"] : [],
  );
  assert.deepEqual(names(index, ["SRC/FILE.md"]), ["Directory"]);
  assert.deepEqual(names(index, ["SRC/FILE.md"], new Set([sectionKey("SRC/FILE.md", "Rules")])), [
    "Section",
  ]);
  assert.deepEqual(
    names({ nodes: [indexed("Root", [{ kind: "directory", prefix: "" }])] }, [".TENT/A/A.md"]),
    isWindows ? [] : ["Root"],
  );
  assert.deepEqual(
    names(
      {
        nodes: [
          indexed("Shorter", [{ kind: "prefix", prefix: "\u0130" }]),
          indexed("Longer", [{ kind: "prefix", prefix: "i\u0307" }]),
        ],
      },
      ["i\u0307-file.ts"],
    ),
    ["Longer"],
    "specificity uses the declaration's length even when case folding changes its length",
  );
});

test("Stop picks files, nearest directories and equally precise declarations regardless of type", async (t) => {
  const f = await fixture(t);
  await f.node("Root", "type: goal\nfiles: [src/]");
  await f.node("Nearest", "type: prompt\nfiles: [src/core/]");
  await f.node("File", "type: output\nfiles: [src/core/a.ts]");
  await f.node("Peer", "type: goal\nfiles: [src/core/a.ts]");
  await f.node("Prefix", "files: [lib/util*]");
  await f.node("Metadata", "description: src/core/a.ts");
  const index = await f.load();
  assert.deepEqual(names(index, ["src/core/a.ts"]), ["Peer", "File"]);
  assert.deepEqual(names(index, ["src/core/b.ts"]), ["Nearest"]);
  assert.deepEqual(names(index, ["src/other.ts"]), ["Root"]);
  assert.deepEqual(names(index, ["lib/utils/x.ts", "lib/utility.ts"]), ["Prefix"]);
  assert.deepEqual(names(index, ["library/util.ts", ".tent/Root/Root.md"]), []);
  for (const node of index.nodes) assert.equal(path.isAbsolute(node.path), true);
  assert.ok(!JSON.stringify(index).includes("secret body"));
});

test("only actual changes to a linked section beat directory coverage", async (t) => {
  const f = await fixture(t);
  await f.node("Directory", "files: [docs/]");
  await f.node("Section", 'files: ["docs/spec.md#Rules"]');
  const index = await f.load();
  const targets = stopCoverageSections(index, ["docs/spec.md"]);
  assert.deepEqual([...targets.keys()], [sectionKey("docs/spec.md", "Rules")]);
  assert.equal(stopCoverageSections(index, ["elsewhere.md"]).size, 0);
  const before = "# Rules\nold\n# Other\nold\n";
  const wrong = "# Rules\nold\n# Other\nnew\n";
  const actual = "# Rules\nnew\n# Other\nold\n";
  const fingerprint = (raw: string) =>
    sectionFingerprints(raw, [{ heading: "Rules" }]).get("Rules")!.fingerprint;
  assert.equal(fingerprint(before), fingerprint(wrong));
  assert.deepEqual(names(index, ["docs/spec.md"], new Set()), ["Directory"]);
  assert.notEqual(fingerprint(before), fingerprint(actual));
  assert.deepEqual(names(index, ["docs/spec.md"], new Set(targets.keys())), ["Section"]);
});

test("the three required type names have identical coverage behavior", async (t) => {
  const f = await fixture(t);
  for (const type of ["goal", "prompt", "output"]) {
    await f.node("Same", `type: ${type}\nfiles: [src/a.ts]`);
    assert.deepEqual(names(await f.load(), ["src/a.ts"]), ["Same"]);
  }
});

test("invalid and duplicate Nodes supply no coverage; legacy status changes nothing", async (t) => {
  const f = await fixture(t);
  await f.node("Live", "files: [src/]");
  await f.node("Old", "status: deprecated\nfiles: [src/a.ts]");
  await f.node("Invalid", "type: invalid\nfiles: [src/a.ts]");
  // Replace the automatically generated id to make each document valid in isolation.
  for (const name of ["DuplicateA", "DuplicateB"]) {
    await f.node(name, "files: [src/a.ts]");
    const filename = path.join(f.systemRoot, "Top", name, `${name}.md`);
    await fs.writeFile(
      filename,
      (await fs.readFile(filename, "utf8")).replace(/node-[0-9]{6}/, "node-dupe00"),
    );
  }
  assert.deepEqual(names(await f.load(), ["src/a.ts"]), ["Old"]);
});

test("Stop coverage reads headers, not bodies, and sees a changed Node", async (t) => {
  const f = await fixture(t);
  await f.node("A", "files: [src/a.ts]", "BODY".repeat(40_000));
  const readFile = f.adapter.readFile.bind(f.adapter);
  t.mock.method(f.adapter, "readFile", async (filename: string) => {
    assert.notEqual(
      filename,
      "Top/A/A.md",
      "coverage must request the header instead of the Node body",
    );
    return readFile(filename);
  });
  assert.deepEqual(names(await f.load(), ["src/a.ts"]), ["A"]);
  await f.node("A", "files: [src/b.ts]");
  assert.deepEqual(names(await f.load(), ["src/b.ts"]), ["A"]);
});

test("Stop lists problems sorted by path, and nothing when there are none", () => {
  assert.equal(formatStopProblems([]), "");
  const problems = [
    { path: path.resolve("Z.md"), problem: "broken resource" },
    { path: path.resolve("A.md"), problem: "duplicate id" },
  ];
  assert.equal(
    formatStopProblems(problems),
    "These Tent files have problems:\n" +
      [...problems]
        .reverse()
        .map((item) => `- ${item.path}: ${item.problem}`)
        .join("\n"),
  );
});
