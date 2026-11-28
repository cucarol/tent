import type { DocumentHistory } from "./history-port.js";

/** Prefix and decoded-text blob fingerprint from one current document observation. */
export type DocumentHeaderObservation = { content: string; fingerprint: string };
export interface FsAdapter {
  /** Available for adapters rooted at a Workspace's .tent directory. */
  readonly workspaceRoot?: string;
  /** Native edits rejected at this command boundary; never persisted or used as a cache. */
  invalidNodeEdits?: ReadonlyMap<string, string>;
  /** Check an explicit address without reading a directory's members. */
  observeMaterial(address: string, workspaceRoot?: string): Promise<void>;
  /** Share one Workspace observation among the materials of a single inspection. */
  observationScope<T>(action: () => Promise<T>): Promise<T>;
  readonly history: DocumentHistory;
  /** 列出 dir 下的直接子项(相对帐根的路径)。 */
  listDir(dir: string): Promise<{ name: string; isDir: boolean }[]>;
  readFile(path: string): Promise<string>;
  /** Read the original Markdown frontmatter prefix, or an empty string without an opening fence. */
  readFrontmatter(path: string): Promise<string>;
  /** Current Markdown prefix and full decoded-text SHA-256 blob fingerprint. */
  readFrontmatterWithFingerprint(path: string): Promise<DocumentHeaderObservation>;
  writeFile(path: string, content: string): Promise<void>;
  createFile(path: string, content: string): Promise<void>;
  /**
   * Read raw bytes, including non-UTF-8 payloads.
   * Path traversal defenses must match readFile.
   */
  readBinary(path: string): Promise<Uint8Array>;
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
}
