import assert from "node:assert/strict";
import type { WorkspaceDraftSummary } from "../src/core/check/workspace-draft.js";

type Entry = { index: number; value: unknown };
type SnapshotHeader = Pick<
  WorkspaceDraftSummary,
  "guidanceFiles" | "warnings" | "trackedFiles" | "historyCommits" | "head"
> & {
  snapshot: boolean;
  draft: string;
  report: string;
  counts: unknown;
};

export function readWorkspaceDraftReport(raw: string): WorkspaceDraftSummary {
  assert.ok(raw.endsWith("\n"));
  const rows: Record<string, unknown>[] = raw
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const [header] = rows;
  assert.equal(Object.keys(header!)[0], "snapshot");
  const parts = rows.filter((row) => Object.keys(row)[0] === "ref");
  const collect = <T>(
    key: string,
    merge: (first: T, next: T) => T = (first, next) => {
      assert.deepEqual(next, first);
      return first;
    },
  ): T[] => {
    const entries: Entry[] = [];
    for (const row of rows.slice(1)) {
      if (typeof row.ref === "string") {
        entries.push(...(row[key] as Entry[]));
      } else if (row.finding === key || (key === "history" && row.history === true)) {
        entries.push({ index: row.index as number, value: row.value });
      }
    }
    const byIndex = new Map<number, T>();
    for (const entry of entries) {
      const value = entry.value as T;
      const previous = byIndex.get(entry.index);
      byIndex.set(entry.index, previous === undefined ? value : merge(previous, value));
    }
    const ordered = [...byIndex].sort(([a], [b]) => a - b);
    assert.deepEqual(
      ordered.map(([index]) => index),
      ordered.map((_, index) => index),
    );
    return ordered.map(([, value]) => value);
  };
  const { snapshot, draft, report, counts, ...global } = header as SnapshotHeader;
  assert.equal(snapshot, true);
  assert.equal(typeof draft, "string");
  assert.equal(typeof report, "string");
  assert.ok(counts);
  return {
    ...global,
    parts: parts
      .sort((a, b) => (a.index as number) - (b.index as number))
      .map((row) => row.part as WorkspaceDraftSummary["parts"][number]),
    history: collect<WorkspaceDraftSummary["history"][number]>("history", (first, next) => {
      assert.equal(first.commit, next.commit);
      assert.equal(first.changedFiles, next.changedFiles);
      return { ...first, files: [...new Set([...first.files, ...next.files])].sort() };
    }),
    issues: collect("issues"),
    inspectionErrors: collect("inspectionErrors"),
  };
}
