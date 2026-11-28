import path from "node:path";
import { isTentWorkspacePath } from "../base/material-coverage.js";
import { comparePaths } from "../base/source-kind.js";
import type { ModuleMapCommit } from "./module-map.js";

const ordered = (files: Iterable<string>) => [...new Set(files)].sort(comparePaths);
const stem = (file: string) => path.posix.basename(file, path.posix.extname(file));

export const eligibleDraftHistory = (commits: readonly ModuleMapCommit[]) =>
  commits.filter(
    (commit) =>
      commit.changedFiles <= 50 && commit.files.some((file) => !isTentWorkspacePath(file)),
  );

export function historyGroups(files: string[], commits: readonly ModuleMapCommit[]) {
  if (files.length < 2 || !commits.length) return [];
  const eligible = eligibleDraftHistory(commits);
  if (!eligible.length) return [];
  const edges = new Map(files.map((file) => [file, new Set<string>()]));
  const singles = new Map<string, number>(),
    pairs = new Map<string, number>();
  for (const commit of eligible) {
    const members = ordered(commit.files.filter((file) => edges.has(file)));
    for (const file of members) singles.set(file, (singles.get(file) ?? 0) + 1);
    for (let i = 0; i < members.length; i++)
      for (const other of members.slice(i + 1)) {
        const key = JSON.stringify([members[i], other]);
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
  }
  for (const [key, shared] of pairs) {
    const [a, b] = JSON.parse(key) as [string, string];
    const countA = singles.get(a)!,
      countB = singles.get(b)!;
    if (
      shared < 5 ||
      shared / Math.min(countA, countB) < 0.9 ||
      (shared * eligible.length) / (countA * countB) < 2
    )
      continue;
    edges.get(a)!.add(b);
    edges.get(b)!.add(a);
  }
  const pending = new Set(files),
    groups: string[][] = [];
  while (pending.size) {
    const members: string[] = [],
      queue = [pending.values().next().value!];
    while (queue.length) {
      const file = queue.pop()!;
      if (!pending.delete(file)) continue;
      members.push(file);
      queue.push(...edges.get(file)!);
    }
    if (members.length > 1) groups.push(ordered(members));
  }
  return groups;
}
