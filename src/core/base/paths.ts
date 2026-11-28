export const TENT_SYSTEM_DIR = ".tent";

export const TEMP_DIR = "temp";
export const MATERIAL_CACHE_DIR = TEMP_DIR + "/tent-material-cache";
export const HISTORY_PATH = "history.sqlite";
export const HISTORY_FILES = [
  HISTORY_PATH,
  HISTORY_PATH + "-journal",
  HISTORY_PATH + "-wal",
  HISTORY_PATH + "-shm",
];
export const VIEW_CANVAS_PATH = "canvas.json";
export const VIEW_CANVAS_DIR = "canvas";
export const SESSIONS_PATH = "sessions.json";

export function nodeDocumentPath(nodePath: string): string {
  const separator = nodePath.lastIndexOf("/");
  const name = separator === -1 ? nodePath : nodePath.slice(separator + 1);
  return nodePath === "" ? ".md" : `${nodePath}/${name}.md`;
}

export const NODE_CREATE_TEMP_PREFIX = ".tent-create-";

export function isNodeCreateTemporary(name: string): boolean {
  return /^\.tent-create-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp$/.test(name);
}

export function isNodeDocumentPath(file: string): boolean {
  if (isOperationalPath(file)) return false;
  return /\.(?:md|markdown)$/i.test(file);
}

export const OPERATIONAL_TOP_LEVEL = new Set([
  ".git",
  TEMP_DIR,
  VIEW_CANVAS_DIR,
  SESSIONS_PATH,
  ...HISTORY_FILES,
  TENT_SYSTEM_DIR,
]);

/**
 * 若 system root 目录名是 `.tent`，其父目录即 workspace 根。
 * 否则无法从布局推导 workspace（纯协作目录 / 测试 fixture）。
 */
export function workspaceRootFromSystemRoot(systemRoot: string): string | undefined {
  const normalized = systemRoot.replace(/[\\/]+$/, "");
  const base = normalized.split(/[\\/]/).pop() ?? "";
  if (base !== TENT_SYSTEM_DIR) return undefined;
  const parent = normalized.replace(/[\\/]+[^\\/]+$/, "");
  if (parent && !/^[A-Za-z]:$/.test(parent)) return parent;
  // A filesystem root keeps its separator: "/", "C:\" or "C:/".
  const separator = /[\\/]/.exec(normalized.slice(parent.length))?.[0];
  return separator ? parent + separator : undefined;
}

export function isOperationalPath(relativePath: string): boolean {
  const path = relativePath.replace(/\\/g, "/").replace(/^\.\/+/, "");
  return OPERATIONAL_TOP_LEVEL.has(path.split("/")[0]!);
}
