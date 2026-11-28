import path from "node:path";
import { comparePaths, isCodeSource, isPartTextSource, isTestSource } from "../base/source-kind.js";
import type { ModuleMapCommit, ModuleMapMaterial } from "./module-map.js";
import { historyGroups } from "./workspace-draft-text.js";

export const PART_SIZE = 20;
export const PART_LIMIT = 200;
const MIN_SUBDIRECTORY_SIZE = 5;
export type DraftUnit = {
  name: string;
  files: string[];
  materials: ModuleMapMaterial[];
};

const fileMaterials = (files: readonly string[]): ModuleMapMaterial[] =>
  files.map((file) => ({ kind: "file", path: file }));
const dirMaterial = (directory: string): ModuleMapMaterial => ({
  kind: "directory",
  path: directory,
});

function prefixes(files: readonly string[]) {
  const candidates = new Map<string, string[]>();
  for (const file of files) {
    const name = path.posix.basename(file);
    const offset = file.length - name.length;
    for (const boundary of name.matchAll(/(?<=[a-z])(?=[A-Z])|(?<=\p{L})(?=\d)|[-_.]/gu)) {
      if (boundary.index === 0) continue;
      const end = boundary.index + boundary[0].length;
      const prefix = file.slice(0, offset + end);
      const members = candidates.get(prefix) ?? [];
      members.push(file);
      candidates.set(prefix, members);
    }
  }
  return [...candidates]
    .filter(([, members]) => members.length >= 3)
    .sort(([a], [b]) => b.length - a.length || comparePaths(a, b));
}

export function dividePart(
  directory: string,
  files: readonly string[],
  commits: readonly ModuleMapCommit[],
  readable = isPartTextSource,
  matchesPrefix = (file: string, prefix: string) => file.startsWith(prefix),
) {
  const dirs = new Map<string, string[]>();
  const direct: string[] = [];
  const offset = directory === "." ? 0 : directory.length + 1;
  for (const file of files) {
    const slash = file.indexOf("/", offset);
    if (slash < 0) direct.push(file);
    else {
      const child = file.slice(0, slash);
      const members = dirs.get(child) ?? [];
      members.push(file);
      dirs.set(child, members);
    }
  }
  const smallDirectories: string[][] = [];
  if (directory !== ".") {
    for (const [child, members] of dirs) {
      if (members.filter(readable).length >= MIN_SUBDIRECTORY_SIZE) continue;
      dirs.delete(child);
      smallDirectories.push(members);
    }
  }
  const remainder = new Set(direct);
  const groups: DraftUnit[] = [];
  const takesWholePart = (members: string[]) =>
    !dirs.size && !groups.length && !smallDirectories.length && members.length === remainder.size;
  for (const [prefix, candidates] of prefixes(direct.filter(readable))) {
    if (candidates.filter((file) => remainder.has(file)).length < 3) continue;
    const members = [...remainder].filter((file) => matchesPrefix(file, prefix));
    // A prefix covering all the files offers no separating evidence.
    if (takesWholePart(members)) continue;
    for (const file of members) remainder.delete(file);
    const materials: ModuleMapMaterial[] = [{ kind: "prefix", path: prefix }];
    for (const file of [...remainder]) {
      if (!isTestSource(file)) continue;
      const stem = path.posix
        .basename(file, path.posix.extname(file))
        .replace(/^test_/, "")
        .replace(/[._-](test|spec)$/, "");
      if (
        !members.some((member) => path.posix.basename(member, path.posix.extname(member)) === stem)
      )
        continue;
      remainder.delete(file);
      members.push(file);
      materials.push({ kind: "file", path: file });
    }
    groups.push({ name: prefix.replace(/[-_.]$/, ""), files: members, materials });
  }
  for (const members of historyGroups(
    [...remainder].filter((file) => readable(file) && !isCodeSource(file)),
    commits,
  )) {
    if (takesWholePart(members)) continue;
    for (const file of members) remainder.delete(file);
    groups.push({
      name: members
        .map((file) => path.posix.basename(file, path.posix.extname(file)))
        .join(" and "),
      files: members,
      materials: fileMaterials(members),
    });
  }
  return { dirs, groups, remainder: [...remainder, ...smallDirectories.flat()] };
}

type Candidate = DraftUnit & { directory: string; textFiles: number };

const candidate = (directory: string, unit: DraftUnit): Candidate => ({
  ...unit,
  directory,
  textFiles: unit.files.filter(isPartTextSource).length,
});

const directoryPart = (directory: string, files: string[]) =>
  candidate(directory, {
    name: directory === "." ? "Root files" : directory,
    files,
    materials: directory === "." ? fileMaterials(files) : [dirMaterial(directory)],
  });

export function draftWorkspaceParts(files: string[], commits: readonly ModuleMapCommit[]) {
  const undivided = new Set<DraftUnit>();
  if (!files.length) return { units: [], undivided };
  const { dirs, remainder } = dividePart(".", files, [], () => false);
  const pending = [...dirs].map(([directory, members]) => directoryPart(directory, members));
  if (remainder.length) pending.push(directoryPart(".", remainder));
  const units = new Set(pending);
  while (pending.length) {
    pending.sort(
      (a, b) =>
        b.textFiles - a.textFiles ||
        comparePaths(a.materials[0]!.path, b.materials[0]!.path) ||
        comparePaths(a.name, b.name),
    );
    const part = pending.shift()!;
    if (part.textFiles <= PART_SIZE) break;
    const { dirs, groups, remainder } = dividePart(part.directory, part.files, commits);
    if (!dirs.size && !groups.length) {
      undivided.add(part);
      continue;
    }
    const nextCount = dirs.size + groups.length + Number(remainder.length > 0);
    if (units.size - 1 + nextCount > PART_LIMIT) continue;
    units.delete(part);
    const replacements = [
      ...[...dirs].map(([directory, files]) => directoryPart(directory, files)),
      ...groups.map((group) => candidate(part.directory, group)),
    ];
    if (remainder.length) {
      const remaining = new Set(remainder);
      replacements.push(
        candidate(part.directory, {
          ...part,
          files: remainder,
          materials: part.materials.filter(
            ({ kind, path }) => kind !== "file" || remaining.has(path),
          ),
        }),
      );
    }
    for (const next of replacements) {
      units.add(next);
      if (next.textFiles <= PART_SIZE) continue;
      if (nextCount === 1 && next.directory === part.directory) undivided.add(next);
      else pending.push(next);
    }
  }
  return { units: [...units], undivided };
}
