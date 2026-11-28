import type { DocumentHeaderObservation, FsAdapter } from "../store/adapter.js";
import type { DocumentChange } from "../store/history-port.js";
import { loadNodeCatalog, type NodeCatalog } from "./node-catalog.js";
import { isNodeDocumentPath } from "../base/paths.js";
import { parseFrontmatter } from "../base/frontmatter.js";
import { assertNodeEdit } from "./node-document-write.js";

export type InvalidNativeNode = { path: string; nodeId?: string; reason: string };

export function captureNativeNodeEdits(fs: FsAdapter) {
  return captureNativeEdits(fs, async (changes) => {
    if (changes.length) await fs.history.capture(changes, { operation: "document.capture" });
  });
}

export async function captureNativeEdits<T>(
  fs: FsAdapter,
  publish: (changes: DocumentChange[], catalog: NodeCatalog) => Promise<T>,
): Promise<{
  invalidNodes: InvalidNativeNode[];
  changedNodePaths: string[];
  catalog: NodeCatalog;
  published: T;
}> {
  fs.invalidNodeEdits = new Map();
  const fingerprints = new Map<string, DocumentHeaderObservation>();
  const source = new Proxy(fs, {
    get(target, key) {
      if (key === "readFrontmatter")
        return async (path: string) => {
          const header = await target.readFrontmatterWithFingerprint(path);
          fingerprints.set(path, header);
          return header.content;
        };
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return fs.observationScope(async () => {
    const catalog = await loadNodeCatalog(source);
    const { tree } = catalog;
    const problems = new Map(tree.problems);
    const files = new Set(tree.files);
    const currentDocuments = await fs.history.currentDocuments();
    const paths = [...files]
      .sort()
      .filter(
        (file) =>
          !problems.has(file) &&
          (!fingerprints.has(file) ||
            currentDocuments.get(file)?.fingerprint !== fingerprints.get(file)!.fingerprint),
      );
    const pending = new Array<{ path: string; raw: string }>(paths.length);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(16, paths.length) }, async () => {
        while (next < paths.length) {
          const index = next++;
          const path = paths[index]!;
          pending[index] = { path, raw: await fs.readFile(path) };
        }
      }),
    );
    const removed = [...currentDocuments.keys()].filter((path) => !files.has(path));
    const edited = pending.filter(({ path }) => currentDocuments.has(path));
    const previousFiles = [...edited.map(({ path }) => path), ...removed];
    const previous = await fs.history.readVersions(
      previousFiles.map((path) => currentDocuments.get(path)!.version),
    );
    const previousRaw = new Map(previousFiles.map((path, index) => [path, previous[index]!]));
    const previousPaths = new Map<string, string>();
    for (const [path, raw] of previousRaw) {
      const id = parseFrontmatter(raw).data.id;
      if (typeof id === "string") previousPaths.set(id, path);
    }
    for (const document of edited) {
      const id = parseFrontmatter(document.raw).data.id as string;
      const previousPath = previousPaths.get(id);
      if (previousPath && previousPath !== document.path) continue;
      try {
        assertNodeEdit(previousRaw.get(document.path)!, document.raw);
      } catch (error) {
        problems.set(document.path, (error as Error).message);
      }
    }
    const rejectedMoveSources = new Set<string>();
    if (removed.length) {
      for (const path of problems.keys()) {
        const header = fingerprints.get(path);
        if (!header || !isNodeDocumentPath(path)) continue;
        let id: unknown;
        try {
          id = parseFrontmatter(header.content).data.id;
        } catch {
          continue;
        }
        const previousPath = typeof id === "string" ? previousPaths.get(id) : undefined;
        if (previousPath) rejectedMoveSources.add(previousPath);
      }
    }
    const changes = [
      ...pending.filter((document) => !problems.has(document.path)),
      ...removed
        .filter((path) => !rejectedMoveSources.has(path))
        .map((path) => ({ path, raw: null })),
    ];
    fs.invalidNodeEdits = problems;
    const validated = problems.size ? await loadNodeCatalog(source) : catalog;
    const published = await publish(changes, validated);
    const current = changes.length ? await loadNodeCatalog(source) : validated;
    return {
      invalidNodes: [...problems]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([path, reason]) => ({ path: ".tent/" + path, reason })),
      changedNodePaths: changes.map((document) => document.path).sort(),
      catalog: current,
      published,
    };
  });
}
