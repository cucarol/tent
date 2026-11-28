import assert from "node:assert/strict";
import test from "node:test";
import { checkModuleMap, type ModuleMapNode } from "../src/core/check/module-map.js";

test("scan finds uncovered files and oversized outputs at 21 readable files", () => {
  const trackedFiles = [
    ...Array.from({ length: 21 }, (_, i) => "src/auth-" + i + ".ts"),
    "src/token.ts",
    "test/fixtures/data.txt",
    "src/generated/compiled.ts",
    "src/logo.png",
    "src/package-lock.json",
    "elsewhere.md",
  ];
  const part: ModuleMapNode = {
    id: "node-output",
    name: "Source",
    path: "Top/Source/Source.md",
    type: "output",
    body: "",
    materials: [
      { path: "src", kind: "directory" },
      { path: "test", kind: "directory" },
    ],
  };
  const scan = (nodes: ModuleMapNode[]) => checkModuleMap({ trackedFiles, nodes });
  const result = scan([part]);
  assert.deepEqual(
    result.issues.map(({ code }) => code),
    ["map.uncovered", "part.oversized"],
  );
  assert.equal(result.issues[1]!.facts.textFiles, 22);
  assert.ok(
    (result.issues[1]!.facts.groups as { path: string }[]).some(({ path }) => path === "src/auth"),
  );
  assert.equal(scan([{ ...part, type: "goal" }]).issues.length, 1);
  assert.equal(
    scan([{ ...part, body: "allow:part.oversized\nKeep the package together." }]).issues.length,
    1,
  );
  assert.equal(scan([{ ...part, body: "Text with allow:part.oversized inline" }]).issues.length, 2);
});

test("equally specific declarations remain and an exact file wins over a directory", () => {
  const make = (id: string, kind: "file" | "directory", path: string): ModuleMapNode => ({
    id,
    name: id,
    path: id,
    type: "output",
    body: "",
    materials: [{ path, kind }],
  });
  const result = checkModuleMap({
    trackedFiles: ["src/a.ts", "src/b.ts"],
    nodes: [
      make("b", "file", "src/a.ts"),
      make("a", "file", "src/a.ts"),
      make("c", "directory", "src"),
    ],
  });
  assert.deepEqual(
    result.partFacts.map(({ id, files }) => [id, files]),
    [
      ["a", ["src/a.ts"]],
      ["b", ["src/a.ts"]],
      ["c", ["src/b.ts"]],
    ],
  );
});

test("scan only suggests splits that fit the output budget", () => {
  const largeFiles = Array.from(
    { length: 22 },
    (_, i) => "source/" + (i < 11 ? "a" : "b") + "/item-" + i + ".ts",
  );
  const unsplittable = [..."abcdefghijklmnopqrstu"].map((name) => "prose/" + name + ".md");
  const trackedFiles = [...largeFiles, ...unsplittable];
  const output = (id: string, path: string, kind: "directory" | "file"): ModuleMapNode => ({
    id,
    path: id,
    name: id,
    type: "output",
    body: "",
    materials: [{ path, kind }],
  });
  const large = output("large", "source", "directory");
  const other = Array.from({ length: 199 }, (_, i) => {
    const file = "other/" + i + ".md";
    trackedFiles.push(file);
    return output("other-" + i, file, "file");
  });
  const scan = (nodes: ModuleMapNode[]) =>
    checkModuleMap({ trackedFiles, nodes }).issues.filter(({ code }) => code === "part.oversized");
  assert.deepEqual(
    scan([large, ...other.slice(1)]).map(({ object }) => object),
    ["large"],
  );
  assert.deepEqual(scan([large, ...other]), []);
  const prose = output("prose", "prose", "directory");
  const withoutEvidence = scan([prose, ...other.slice(1)]);
  assert.deepEqual(
    withoutEvidence.map(({ object }) => object),
    ["prose"],
  );
  assert.deepEqual(withoutEvidence[0]!.facts.groups, []);
  assert.equal(
    withoutEvidence[0]!.fix,
    "Split this output along the units the project uses, or add allow:part.oversized.",
  );
  assert.deepEqual(scan([prose, ...other]), []);
  assert.deepEqual(
    scan([large, ...other.slice(1), output("missing", "missing.md", "file")]).map(
      ({ object }) => object,
    ),
    ["large"],
  );
});
