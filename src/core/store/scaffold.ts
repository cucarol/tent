import { FsAdapter } from "./adapter.js";
import { NODE_FRONTMATTER_KEY_ORDER, serializeFrontmatter } from "../base/frontmatter.js";
import { normalizeOptionalNodeType } from "../base/node-type.js";
import { nodeDocumentPath } from "../base/paths.js";
import { invalidNodeIdText, isNodeId, makeUniqueNodeId } from "../base/id.js";
import { CommandDiagnostic } from "../base/validation-message.js";
import { HISTORY_FILES, OPERATIONAL_TOP_LEVEL, TEMP_DIR } from "../base/paths.js";

export interface ScaffoldNode {
  name: string; // 文件夹名 = 框身份(真名)
  type: string; // canonical direct Node type marker
  body?: string; // 身份笔记正文
  id?: string; // 缺省自动生成 node-
}

export interface ScaffoldTentOptions {
  name: string;
  nodes?: ScaffoldNode[];
}

export async function scaffoldTent(fs: FsAdapter, options: ScaffoldTentOptions): Promise<void> {
  const name = options.name.trim();
  if (!name) throw new Error("Tent name cannot be empty.");

  const usedIds = new Set<string>();
  for (const node of options.nodes ?? []) {
    const nodeName = validateNodeName(node.name);
    const type = normalizeOptionalNodeType(node.type);
    const id = node.id?.trim() || makeUniqueNodeId(usedIds);
    if (!isNodeId(id)) throw new Error(invalidNodeIdText(id));
    usedIds.add(id);
    const frontmatter: Record<string, unknown> = { id, type };
    await writeNode(fs, nodeName, frontmatter, node.body ?? "");
  }

  await fs.mkdir(TEMP_DIR);

  await fs.writeFile(".ignore", ["!*", ...HISTORY_FILES.map((file) => "/" + file), ""].join("\n"));
}

/**
 * Windows device names stay reserved with any extension, so every checkout must reject them.
 * COM and LPT are also reserved with superscript ¹ ² ³ (U+00B9, U+00B2, U+00B3).
 */
const WINDOWS_RESERVED_NAME =
  /^(?:con|prn|aux|nul|(?:com|lpt)[1-9\u00b9\u00b2\u00b3]) *(?:\..*)?$/i;

/** Names become directories on every platform, so Windows file-name rules apply everywhere. */
export function validateNodeName(value: string): string {
  // Check the raw input, so trimming never hides a tab, newline or control character at either end.
  if (/[\r\n\u2028\u2029]/.test(value)) throw new Error("Node name cannot contain newlines.");
  if (value.includes("\t")) throw new Error("Node name cannot contain a tab.");
  if (/[\x00-\x1F\x7F]/.test(value))
    throw new Error("Node name cannot contain control characters.");
  const name = value.trim();
  if (!name) throw new Error("Node name cannot be empty.");
  if (name.length > 200) throw new Error("Node name cannot be longer than 200 characters.");
  if (/[\/\\]/.test(name)) throw new Error("Node name cannot contain path separators.");
  const character = /[<>:"|?*]/.exec(name)?.[0];
  if (character)
    throw new Error(
      `Node name cannot contain the character ${character} (Windows file names exclude < > : " / \\ | ? *).`,
    );
  if (
    name === "." ||
    name === ".." ||
    name.startsWith(".git") ||
    name === "index" ||
    name === "log" ||
    OPERATIONAL_TOP_LEVEL.has(name)
  ) {
    throw new Error(`Node name is reserved or excluded from the Node index: ${name}.`);
  }
  if (name.endsWith("."))
    throw new Error("Node name cannot end with a dot; Windows removes trailing dots.");
  if (WINDOWS_RESERVED_NAME.test(name))
    throw new CommandDiagnostic(`${name} is a reserved file name on Windows.`);
  return name;
}

async function writeNode(
  fs: FsAdapter,
  path: string,
  frontmatter: Record<string, unknown>,
  body: string,
): Promise<void> {
  await fs.mkdir(path);
  await fs.writeFile(
    nodeDocumentPath(path),
    serializeFrontmatter(frontmatter, body, NODE_FRONTMATTER_KEY_ORDER),
  );
}
