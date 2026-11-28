import assert from "node:assert/strict";
import test from "node:test";
import { graphFixture } from "./graph-fixture.js";

test("material observation checks exact files, directory members, prefixes and literal headings", async (t) => {
  const { adapter, projectFile } = await graphFixture(t);
  await projectFile("docs/material.md", "# Title\n\n## 状态\n\nText\n\n资料\n----\nmore");
  await adapter.observeMaterial("docs/material.md#状态");
  await adapter.observeMaterial("docs/material.md#%E8%B5%84%E6%96%99");
  await adapter.observeMaterial("docs/");
  await adapter.observeMaterial("docs/mat*");
  await assert.rejects(adapter.observeMaterial("docs/none*"), {
    message: "files names docs/none*, which matches nothing",
  });
  await assert.rejects(adapter.observeMaterial("docs/material.md#Missing"), {
    message: "files names the section Missing, which docs/material.md does not have",
  });
  await assert.rejects(adapter.observeMaterial(".tent/Top/Top.md"), /inside .tent/);
});
