import path from "node:path";
import type { MaterialLocator } from "./material.js";
import { NodeSectionError, selectSection } from "./markdown-section.js";
import { parseFrontmatter } from "./frontmatter.js";

export function markdownMaterialHeading(locator: MaterialLocator): string | undefined {
  const filename = locator.target;
  const fragment = locator.suffix.slice(1);
  if (!/\.(?:md|mdx|markdown)$/i.test(path.posix.extname(filename))) return undefined;
  const heading = decodeURIComponent(fragment).trim();
  if (!heading) return undefined;
  if (/[\r\n]/.test(heading)) throw new Error("a section is named by its heading, on one line");
  return heading;
}

export function materialContent(raw: string, locator: MaterialLocator): string {
  const heading = markdownMaterialHeading(locator);
  if (heading === undefined) return raw;
  try {
    return selectSection(parseFrontmatter(raw).body, heading).text;
  } catch (error) {
    if (!(error instanceof NodeSectionError)) throw error;
    const problem = error.code === "SECTION_NOT_FOUND" ? "does not have" : "has more than once";
    throw new Error(`files names the section ${heading}, which ${locator.target} ${problem}`);
  }
}
