import type { WorkspaceDraftSummary } from "./workspace-draft.js";

export function workspaceDraftCounts(summary: WorkspaceDraftSummary) {
  const issuesByCode: Record<string, number> = {};
  for (const issue of summary.issues)
    issuesByCode[issue.code] = (issuesByCode[issue.code] ?? 0) + 1;
  return {
    parts: summary.parts.length,
    trackedFiles: summary.trackedFiles,
    historyCommits: summary.historyCommits,
    guidanceFiles: summary.guidanceFiles.length,
    warnings: summary.warnings.length,
    issues: summary.issues.length,
    issuesByCode,
    inspectionErrors: summary.inspectionErrors.length,
  };
}

type Indexed<T> = { index: number; value: T };

export function* workspaceDraftReportLines(
  summary: WorkspaceDraftSummary,
  locations: { draft: string; report: string },
): IterableIterator<string> {
  const { parts, history, issues, inspectionErrors, ...global } = summary;
  const rows = parts.map((part, index) => ({
    ref: `@${part.ref}`,
    index,
    part,
    changesWith: [] as string[],
    history: [] as Indexed<WorkspaceDraftSummary["history"][number]>[],
    issues: [] as Indexed<WorkspaceDraftSummary["issues"][number]>[],
    inspectionErrors: [] as Indexed<WorkspaceDraftSummary["inspectionErrors"][number]>[],
  }));
  const comparable = (value: string) =>
    process.platform === "win32" ? value.toLowerCase() : value;
  const files = new Map<string, Set<number>>();
  const add = (map: Map<string, Set<number>>, key: string, index: number) => {
    const owners = map.get(comparable(key)) ?? new Set<number>();
    owners.add(index);
    map.set(comparable(key), owners);
  };
  for (const [index, part] of parts.entries()) {
    for (const file of part.files) {
      add(files, file, index);
    }
  }
  const byRef = new Map(parts.map((part, index) => [part.ref, index]));
  const fileOwners = (file: string) => [...(files.get(comparable(file)) ?? [])];
  const refOwners = (ref: unknown) => {
    if (typeof ref !== "string") return [];
    const index = byRef.get(ref.startsWith("@") ? ref.slice(1) : ref);
    return index === undefined ? [] : [index];
  };
  const unowned: object[] = [];
  const distribute = <T>(
    values: readonly T[],
    owners: (value: T) => number[],
    append: (row: (typeof rows)[number], entry: Indexed<T>) => void,
    globalRow: (entry: Indexed<T>) => object,
  ) => {
    values.forEach((value, index) => {
      const entry = { index, value };
      const assigned = new Set(owners(value));
      if (!assigned.size) unowned.push(globalRow(entry));
      for (const owner of assigned) append(rows[owner]!, entry);
    });
  };
  const related = rows.map(() => new Set<number>());
  for (const [index, commit] of history.entries()) {
    const byPart = new Map<number, string[]>();
    const unassigned: string[] = [];
    for (const file of commit.files) {
      const owners = files.get(comparable(file));
      if (!owners) {
        unassigned.push(file);
        continue;
      }
      for (const owner of owners) {
        const paths = byPart.get(owner) ?? [];
        paths.push(file);
        byPart.set(owner, paths);
      }
    }
    if (!byPart.size || unassigned.length)
      unowned.push({ history: true, index, value: { ...commit, files: unassigned } });
    for (const [owner, paths] of byPart) {
      rows[owner]!.history.push({ index, value: { ...commit, files: paths } });
      for (const other of byPart.keys()) if (other !== owner) related[owner]!.add(other);
    }
  }
  for (const row of rows)
    row.changesWith = [...related[row.index]!].sort((a, b) => a - b).map((i) => rows[i]!.ref);
  distribute(
    issues,
    (issue) => [
      ...refOwners(issue.object),
      ...parts.flatMap((part, index) => (part.path === issue.object ? [index] : [])),
      ...(Array.isArray(issue.facts.nodeIds) ? issue.facts.nodeIds.flatMap(refOwners) : []),
      ...(Array.isArray(issue.facts.files)
        ? issue.facts.files.flatMap((file) => (typeof file === "string" ? fileOwners(file) : []))
        : []),
    ],
    (row, entry) => row.issues.push(entry),
    (entry) => ({ finding: "issues", ...entry }),
  );
  distribute(
    inspectionErrors,
    (error) => fileOwners(error.node),
    (row, entry) => row.inspectionErrors.push(entry),
    (entry) => ({ finding: "inspectionErrors", ...entry }),
  );
  yield JSON.stringify({
    snapshot: true,
    ...locations,
    counts: workspaceDraftCounts(summary),
    ...global,
  }) + "\n";
  for (const row of rows) yield JSON.stringify(row) + "\n";
  for (const row of unowned) yield JSON.stringify(row) + "\n";
}
