import type { DocumentHistory } from "../core/store/history-port.js";

import * as fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import * as nodePath from "node:path";
import type { FsAdapter, DocumentHeaderObservation } from "../core/store/adapter.js";
import { SqliteDocumentHistory, sqliteContentFingerprint } from "./sqlite-history.js";
import { durableMkdir, durableReplace, syncDirectory } from "./durable-file.js";
import { observeWorkspaceMaterial } from "./source-observation.js";
import {
  MATERIAL_CACHE_DIR,
  NODE_CREATE_TEMP_PREFIX,
  workspaceRootFromSystemRoot,
} from "../core/base/paths.js";
import { documentHeader } from "../core/graph/node-catalog.js";
import {
  cachedFileValue,
  fileState,
  withFileReadScope,
  scopedRead,
  peekScopedRead,
  rememberFileValue,
  forgetScopedReads,
  hasFileReadScope,
  type FileState,
} from "./file-state-cache.js";
import { readMarkdownHeader } from "./markdown-header.js";
import { withDocumentHeaderCache } from "./document-header-cache.js";

type ObservedBytes = { bytes: Buffer; state: FileState };

export class NodeFs implements FsAdapter {
  private root: string;
  readonly workspaceRoot: string | undefined;
  invalidNodeEdits?: ReadonlyMap<string, string>;
  readonly history: DocumentHistory;

  close(): Promise<void> {
    return this.history.close();
  }

  constructor(root: string, history?: DocumentHistory) {
    this.root = nodePath.resolve(root);
    this.workspaceRoot = workspaceRootFromSystemRoot(this.root);
    this.history = history ?? new SqliteDocumentHistory(this.root);
  }

  observationScope<T>(action: () => Promise<T>): Promise<T> {
    return hasFileReadScope() ? action() : withDocumentHeaderCache(this.root, action);
  }

  private get cacheFile(): string {
    return this.abs(MATERIAL_CACHE_DIR + "/file-state.json");
  }

  async observeMaterial(address: string, workspaceRoot = this.workspaceRoot) {
    if (!workspaceRoot) throw new Error("Material observation requires a Workspace");
    await observeWorkspaceMaterial(workspaceRoot, address);
  }

  private abs(p: string): string {
    // Tent paths use "/". Treat "\" as a separator everywhere, so a path that
    // escapes on Windows also escapes on POSIX instead of naming one odd file.
    const resolved = nodePath.resolve(this.root, p.replace(/\\/g, "/"));
    const root = process.platform === "win32" ? this.root.toLowerCase() : this.root;
    const candidate = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (candidate !== root && !candidate.startsWith(root + nodePath.sep)) {
      throw new Error(`Path escapes Tent root: ${p}`);
    }
    return resolved;
  }

  async listDir(dir: string): Promise<{ name: string; isDir: boolean }[]> {
    return scopedRead(`directory:${this.abs(dir)}`, async () => {
      const entries = await fs.readdir(this.abs(dir), { withFileTypes: true });
      return entries.map((entry) => ({ name: entry.name, isDir: entry.isDirectory() }));
    });
  }

  async readFile(path: string): Promise<string> {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      (await this.readBytes(path)).bytes,
    );
  }

  async readFrontmatterWithFingerprint(path: string): Promise<DocumentHeaderObservation> {
    const filename = this.abs(path);
    const key = `document-header:${filename}`;
    return withFileReadScope(() =>
      scopedRead(key, async () => {
        const state = fileState(await fs.stat(filename, { bigint: true }));
        const cached = await cachedFileValue<DocumentHeaderObservation>(this.cacheFile, key, state);
        if (cached) return cached;
        const read = await this.readBytes(path);
        const fingerprint = sqliteContentFingerprint(read.bytes);
        let raw: string;
        try {
          raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(read.bytes);
        } catch {
          return { content: "", fingerprint };
        }
        let content: string;
        try {
          content = documentHeader(raw);
        } catch {
          // Preserve malformed-header diagnostics without persisting a whole body.
          return { content: raw, fingerprint };
        }
        await rememberFileValue(this.cacheFile, key, read.state, { content, fingerprint });
        return { content, fingerprint };
      }),
    );
  }

  async readFrontmatter(path: string): Promise<string> {
    const key = `header:${this.abs(path)}`;
    return withFileReadScope(() =>
      scopedRead(key, async () => {
        const full = peekScopedRead<ObservedBytes>(`bytes:${this.abs(path)}`);
        if (full) {
          const text = (await full).bytes.toString("utf8");
          try {
            return documentHeader(text);
          } catch {
            return text;
          }
        }
        const state = fileState(await fs.stat(this.abs(path), { bigint: true }));
        const cached = await cachedFileValue<string>(this.cacheFile, key, state);
        if (cached !== undefined) return cached;
        const content = await readMarkdownHeader(this.abs(path));
        await rememberFileValue(this.cacheFile, key, state, content);
        return content;
      }),
    );
  }

  async writeFile(path: string, content: string): Promise<void> {
    forgetScopedReads();
    const filename = this.abs(path);
    await durableMkdir(nodePath.dirname(filename));
    await durableReplace(filename, content, "utf8");
  }

  async createFile(path: string, content: string): Promise<void> {
    forgetScopedReads();
    const filename = this.abs(path);
    const directory = nodePath.dirname(filename);
    await durableMkdir(directory);
    const temporary = nodePath.join(directory, NODE_CREATE_TEMP_PREFIX + randomUUID() + ".tmp");
    const handle = await fs.open(temporary, "wx");
    try {
      try {
        await handle.writeFile(content, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      // A hard link publishes all prepared bytes in one step and fails if the name exists.
      await fs.link(temporary, filename);
      await syncDirectory(directory);
    } finally {
      await fs.unlink(temporary).catch(() => undefined);
    }
  }

  async readBinary(path: string): Promise<Uint8Array> {
    return (await this.readBytes(path)).bytes;
  }

  /** One request reads a file once; the state comes first, so an edit mid-read only misses the cache. */
  private readBytes(path: string): Promise<ObservedBytes> {
    const filename = this.abs(path);
    return scopedRead(`bytes:${filename}`, async () => {
      const state = fileState(await fs.stat(filename, { bigint: true }));
      return { bytes: await fs.readFile(filename), state };
    });
  }

  async exists(path: string): Promise<boolean> {
    try {
      await fs.access(this.abs(path));
      return true;
    } catch {
      return false;
    }
  }

  async mkdir(path: string): Promise<void> {
    await durableMkdir(this.abs(path));
  }
}
