import { watch } from "node:fs";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { isNodeDocumentPath } from "../core/base/paths.js";
import { materialCoverage } from "../core/base/material-coverage.js";
import { normalizedMaterialWorkspacePath } from "../core/base/material-coverage-match.js";
import type { ViewHistory } from "../core/read/view-history.js";
import { repositoryCommand } from "../fs/repository-command.js";

const pathKey = (value: string) => (process.platform === "win32" ? value.toLowerCase() : value);

function coverageIndex(history: ViewHistory) {
  const files = new Map<string, Set<string>>();
  const directories = new Map<string, Set<string>>();
  const prefixes = new Map<string, Map<string, Set<string>>>();
  const documents = new Map<string, string>();
  const add = (index: Map<string, Set<string>>, key: string, id: string) => {
    let ids = index.get(key);
    if (!ids) index.set(key, (ids = new Set()));
    ids.add(id);
  };
  for (const [id, { meta, version }] of history.current()) {
    documents.set(pathKey(version.path), id);
    for (const address of meta.files) {
      const coverage = materialCoverage(address);
      if (!coverage) continue;
      const prefix = pathKey(coverage.prefix);
      if (coverage.kind === "file") add(files, prefix, id);
      else if (coverage.kind === "directory") add(directories, prefix, id);
      else {
        const parent = prefix.slice(0, prefix.lastIndexOf("/") + 1);
        let siblings = prefixes.get(parent);
        if (!siblings) prefixes.set(parent, (siblings = new Map()));
        add(siblings, prefix, id);
      }
    }
  }
  return {
    documents,
    covering(file: string): Iterable<string> {
      const exact = files.get(file);
      if (exact) return exact;
      const parent = file.slice(0, file.lastIndexOf("/") + 1);
      let best = "";
      let matched: Set<string> | undefined;
      for (const [prefix, ids] of prefixes.get(parent) ?? []) {
        if (prefix.length >= best.length && file.startsWith(prefix)) {
          best = prefix;
          matched = ids;
        }
      }
      for (let directory = parent; directory;) {
        const ids = directories.get(directory);
        if (ids) {
          if (directory === best && matched) return new Set([...ids, ...matched]);
          return matched ?? ids;
        }
        directory = directory.slice(0, directory.lastIndexOf("/", directory.length - 2) + 1);
        if (directory === "/") break;
      }
      return matched ?? [];
    },
  };
}

export function openViewTouch(checkout: string, history: ViewHistory) {
  let files = new Set<string>();
  let documents = new Set<string>();
  let index = coverageIndex(history);
  let head = history.head;
  let pending: Promise<void> | undefined;
  let closed = false;
  let watcher: ReturnType<typeof watch> | undefined;
  let watching = true;
  try {
    watcher = watch(checkout, { recursive: true }, (_, filename) => {
      if (!watching || !filename) return;
      const file = filename.replaceAll("\\", "/");
      const key = normalizedMaterialWorkspacePath(file);
      if (key && !key.split("/").includes(".git")) files.add(file);
    });
    watcher.on("error", () => {
      watching = false;
      files.clear();
      watcher?.close();
    });
  } catch {
    // Worktree watching is optional; the page still serves the graph.
    watching = false;
  }

  return {
    document(file: string) {
      if (isNodeDocumentPath(file)) documents.add(pathKey(file));
    },
    clearDocuments() {
      documents.clear();
    },
    flush(publish: (nodes: string[]) => void) {
      if (closed || pending || (!files.size && !documents.size)) return;
      const paths = files;
      const changed = documents;
      files = new Set();
      documents = new Set();
      if (head !== history.head) {
        head = history.head;
        index = coverageIndex(history);
      }
      pending = (async () => {
        const nodes = new Set<string>();
        for (const file of changed) {
          const id = index.documents.get(file);
          if (id) nodes.add(id);
        }
        const covered = new Map<string, string[]>();
        for (const file of paths) {
          const ids = [...index.covering(pathKey(file))];
          if (ids.length) covered.set(file, ids);
        }
        if (watching && covered.size) {
          try {
            const ignored = await repositoryCommand(
              checkout,
              ["check-ignore", "--stdin", "-z"],
              [...covered.keys()].join("\0") + "\0",
            ).catch((error: { code?: unknown }) => {
              if (error.code === 1) return "";
              throw error;
            });
            for (const file of ignored.split("\0")) covered.delete(file);
            const remaining = [...covered];
            for (let offset = 0; offset < remaining.length; offset += 32) {
              await Promise.all(
                remaining.slice(offset, offset + 32).map(async ([file, ids]) => {
                  const isFile = await lstat(path.join(checkout, file)).then(
                    (stat) => stat.isFile(),
                    (error: NodeJS.ErrnoException) => error.code === "ENOENT",
                  );
                  if (watching && isFile) for (const id of ids) nodes.add(id);
                }),
              );
            }
          } catch {
            // A failed observation has no live indication to send.
          }
        }
        const current = history.current();
        const touched = [...nodes].filter((id) => current.has(id)).sort();
        if (!closed && touched.length) publish(touched);
      })().finally(() => (pending = undefined));
    },
    close() {
      closed = true;
      watcher?.close();
      return pending;
    },
  };
}
