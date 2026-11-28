import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import {
  filesSchema,
  materialLocator,
  validateMaterialAddresses,
  localMaterialPath,
} from "../src/core/base/material.js";
import { parseFrontmatter, serializeFrontmatter } from "../src/core/base/frontmatter.js";
import { materialContent } from "../src/core/base/material-section.js";

test("files preserve spelling, order and duplicates and require strings", () => {
  const files = ["src/main.ts", "docs/参考.md", "docs/参考.md"];
  const parsed = parseFrontmatter(serializeFrontmatter({ files }, "body"));
  assert.deepEqual(filesSchema.parse(parsed.data.files), files);
  validateMaterialAddresses(files);
  for (const invalid of ["one.md", [3], [{ path: "one.md" }], null])
    assert.throws(() => filesSchema.parse(invalid));
});

test("material paths are Workspace-relative, and preserve sections", () => {
  const root = path.resolve("workspace");
  assert.equal(
    localMaterialPath(materialLocator("docs/caf%C3%A9.md#Part"), root),
    path.join(root, "docs/café.md"),
  );
  for (const invalid of [
    "./src/a.ts",
    "../src/a.ts",
    "/src/a.ts",
    "%2Fsrc/a.ts",
    "C:/src/a.ts",
    "%43%3a/src/a.ts",
    "file:///src/a.ts",
    "https://example.invalid/test",
    "urn:example:1",
    "",
    "src\\a.ts",
    ".tent/Top/Top.md",
    "src/../README.md",
    "src/a**",
    "src/#Section",
    "https://[",
    "src/%00",
    "docs/x.md#%0a",
  ])
    assert.throws(() => materialLocator(invalid), invalid);
});

test("MDX material selects a section like Markdown", () => {
  const body = "## Language guidelines\n\nKeep it brief.\n\n## API documentation\n\nAPI names.";
  const address = "docs/contributing.mdx#Language guidelines";
  validateMaterialAddresses([address]);
  assert.equal(
    materialContent(body, materialLocator(address)),
    "## Language guidelines\n\nKeep it brief.\n\n",
  );
  assert.throws(() => validateMaterialAddresses(["docs/contributing.txt#Language guidelines"]), {
    message: "files[0]: only a Markdown file has sections",
  });
});
