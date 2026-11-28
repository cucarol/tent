import assert from "node:assert/strict";
import test from "node:test";
import { draftWorkspaceModules } from "../src/core/check/workspace-draft.js";
import { checkModuleMap, type ModuleMapCommit } from "../src/core/check/module-map.js";

const series = (prefix: string, count: number, suffix: string) =>
  Array.from({ length: count }, (_, i) => prefix + i + suffix);

test("draft splits directories and qualifying prefixes and keeps remaining files together", () => {
  const trackedFiles = [
    ...series("src/read/read-", 9, ".ts"),
    ...series("src/write-", 11, ".ts"),
    "src/write-0.test.ts",
    "src/solo.ts",
    "src/other.ts",
    "src/other-extra.ts",
    ...series("tests/fixture-", 35, ".txt"),
    "README.md",
    "src/logo.png",
  ];
  const { batch, summary } = draftWorkspaceModules({ head: null, trackedFiles, commits: [] });
  assert.deepEqual(batch.items.map(({ files }) => files?.[0]).sort(), [
    "README.md",
    "src/",
    "src/read/",
    "src/write-*",
    "tests/",
  ]);
  assert.ok(
    batch.items.every(
      ({ type, parent, body }) => type === "output" && parent === undefined && body === "",
    ),
  );
  assert.deepEqual(summary.parts.flatMap(({ files }) => files).sort(), trackedFiles.sort());
  assert.equal(summary.parts.find(({ path }) => path === "tests")!.textFiles, 0);
  assert.deepEqual(summary.parts.find(({ path }) => path === "src/write")!.tests, [
    "src/write-0.test.ts",
  ]);
  assert.deepEqual(summary.warnings, []);
});

test("draft uses cochanges for prose without prefixes and names a large undivided directory", () => {
  const cochanged = ["docs/overview.md", "docs/workflow.md"];
  const untouched = Array.from("abcdefghijklmnopqrstu", (letter) => "docs/" + letter + ".md");
  const commits: ModuleMapCommit[] = Array.from({ length: 15 }, (_, index) => {
    const files = index < 5 ? cochanged : [untouched[index - 5]!];
    return { commit: String(index), files, changedFiles: files.length };
  });
  const { batch, summary } = draftWorkspaceModules({
    head: null,
    trackedFiles: [...cochanged, ...untouched],
    commits: [
      ...commits,
      { commit: "wide", files: [...cochanged, ...untouched], changedFiles: 51 },
    ],
  });
  assert.deepEqual(summary.history, commits);
  assert.deepEqual(
    summary.parts.map(({ files }) => files.length).sort((a, b) => a - b),
    [2, 21],
  );
  assert.ok(batch.items.some(({ files }) => files?.join("\n") === cochanged.join("\n")));
  assert.match(summary.warnings.join("\n"), /docs \(21 files\)/);
});

test("draft and scan keep a subdirectory with fewer than five readable files with its parent", () => {
  const small = [
    ...series("src/task-small/item-", 4, ".ts"),
    ...series("src/task-small/tests/item-", 8, ".ts"),
  ];
  const large = series("src/large/item-", 5, ".ts");
  const direct = series("src/task-", 13, ".ts");
  const trackedFiles = [...small, ...large, ...direct, "root-small/file.ts"];
  const { summary } = draftWorkspaceModules({ head: null, trackedFiles, commits: [] });
  assert.deepEqual(
    summary.parts.map(({ path }) => path),
    ["root-small", "src", "src/large", "src/task"],
  );
  assert.deepEqual(summary.parts.find(({ path }) => path === "src")!.files, small);
  assert.deepEqual(summary.issues, []);

  const checked = checkModuleMap({
    trackedFiles,
    nodes: [
      {
        id: "src",
        path: "Source",
        name: "Source",
        type: "output",
        body: "",
        materials: [{ kind: "directory", path: "src" }],
      },
    ],
  });
  const oversized = checked.issues.find(({ code }) => code === "part.oversized");
  assert.deepEqual(oversized?.facts.groups, [
    { path: "src/large/", files: 5 },
    { path: "src/task", files: 13 },
  ]);
});

test("draft skips an unaffordable split and gives a tied affordable split to the first path", () => {
  const trackedFiles = [
    ...Array.from({ length: 195 }, (_, i) => "leaf-" + i + "/file.ts"),
    ...["one", "two", "three"].flatMap((dir) => series("large/" + dir + "/file-", 8, ".ts")),
    ...["beta", "alpha"].flatMap((dir) => [
      ...series(dir + "/one/file-", 11, ".ts"),
      ...series(dir + "/two/file-", 11, ".ts"),
    ]),
    ...Array.from("abcdefghijklmnopqrstu", (letter) => "solid/" + letter + ".md"),
  ];
  const repository = { head: null, trackedFiles, commits: [] };
  const { batch, summary } = draftWorkspaceModules(repository);
  assert.equal(batch.items.length, 200);
  const addresses = new Set(batch.items.flatMap((item) => item.files ?? []));
  for (const expected of ["alpha/one/", "alpha/two/", "beta/", "large/", "solid/"])
    assert.ok(addresses.has(expected), expected);
  assert.equal(addresses.has("alpha/"), false);
  assert.equal(
    [...addresses].some((address) => address.startsWith("large/one/")),
    false,
  );
  assert.deepEqual(summary.warnings, ["Large part with no split Tent can see: solid (21 files)."]);
  assert.deepEqual(summary.issues, []);
  assert.deepEqual(
    draftWorkspaceModules({ ...repository, trackedFiles: [...trackedFiles].reverse() }).batch,
    batch,
  );
});

test("draft splits top-level directories before applying the part budget", () => {
  const tiny = draftWorkspaceModules({
    head: null,
    trackedFiles: ["README.md", "guide/how.md", "src/deep/index.ts"],
    commits: [],
  });
  assert.deepEqual(tiny.batch.items.flatMap(({ files }) => files ?? []).sort(), [
    "README.md",
    "guide/",
    "src/",
  ]);
  const rootFiles = draftWorkspaceModules({
    head: null,
    trackedFiles: ["README.md", ...series("root-", 3, ".ts"), ...series("src/file-", 20, ".ts")],
    commits: [],
  });
  assert.deepEqual(rootFiles.batch.items.flatMap(({ files }) => files ?? []).sort(), [
    "README.md",
    "root-0.ts",
    "root-1.ts",
    "root-2.ts",
    "src/",
  ]);
  const wide = draftWorkspaceModules({
    head: null,
    trackedFiles: Array.from({ length: 201 }, (_, i) => "folder-" + i + "/file.ts"),
    commits: [],
  });
  assert.equal(wide.batch.items.length, 201);
  assert.deepEqual(wide.summary.warnings, []);
});

test("scan drafts valid names for parts under OKF-reserved directories", () => {
  const { batch } = draftWorkspaceModules({
    head: null,
    trackedFiles: ["index/file.ts", "log/file.txt"],
    commits: [],
  });
  assert.deepEqual(
    batch.items.map(({ name, files }) => ({ name, files })),
    [
      { name: "Part index", files: ["index/"] },
      { name: "Part log", files: ["log/"] },
    ],
  );
});
