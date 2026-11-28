import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import {
  sectionFingerprints,
  sectionKey,
  type SectionPrint,
} from "../core/return/section-fingerprint.js";
type StopMaterialFile = { path: string; heading?: string };
import { readStructureSource } from "./source-observation.js";

type Section = Required<StopMaterialFile>;
export type SectionEntry = { heading: string } & SectionPrint;
type Changed = Map<string, Section & SectionPrint>;
export type StopSections = { changed: Changed; observed: Changed };

const recordPath = (systemRoot: string, workspacePath: string) =>
  path.join(
    systemRoot,
    "temp",
    "section-fingerprints",
    createHash("sha256")
      .update(process.platform === "win32" ? workspacePath.toLowerCase() : workspacePath)
      .digest("hex"),
  );

export async function readText(filename: string): Promise<string | undefined> {
  try {
    return await fs.readFile(filename, "utf8");
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return;
    throw error;
  }
}

async function readSectionSource(workspace: string, file: string): Promise<string | undefined> {
  try {
    return await readStructureSource(path.join(workspace, file), file);
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return;
    throw error;
  }
}

async function readRecord(
  systemRoot: string,
  workspacePath: string,
): Promise<Map<string, SectionPrint>> {
  const record = new Map<string, SectionPrint>();
  const text = await readText(recordPath(systemRoot, workspacePath));
  for (const row of text?.split("\n") ?? []) {
    let entry: SectionEntry;
    try {
      entry = JSON.parse(row) as SectionEntry;
    } catch {
      // The blank end of the file, or a last row a crash cut short.
      continue;
    }
    const { heading, fingerprint, line } = entry;
    const kept = line ?? record.get(heading)?.line;
    record.set(heading, { fingerprint, ...(kept === undefined ? {} : { line: kept }) });
  }
  return record;
}

const entry = ({ heading, fingerprint, line }: SectionEntry): SectionEntry => ({
  heading,
  fingerprint,
  ...(line === undefined ? {} : { line }),
});
const rows = (entries: readonly SectionEntry[]) =>
  entries.map((value) => JSON.stringify(entry(value)) + "\n").join("");

async function appendRecord(
  systemRoot: string,
  workspacePath: string,
  entries: readonly SectionEntry[],
): Promise<void> {
  const record = recordPath(systemRoot, workspacePath);
  await fs.mkdir(path.dirname(record), { recursive: true });
  await fs.appendFile(record, rows(entries));
}

export function byFile<T extends Section>(sections: Iterable<T>): Map<string, T[]> {
  const files = new Map<string, T[]>();
  for (const section of sections) {
    const key = process.platform === "win32" ? section.path.toLowerCase() : section.path;
    files.set(key, [...(files.get(key) ?? []), section]);
  }
  return files;
}

/**
 * Stop holds the checkout lock through observation and settlement.
 */
export async function changedSections(
  systemRoot: string,
  workspaceRoot: string,
  sections: ReadonlyMap<string, Section>,
  baseline?: (file: string) => Promise<string | undefined>,
): Promise<StopSections> {
  const changed: Changed = new Map();
  const observed: Changed = new Map();
  await Promise.all(
    [...byFile(sections.values()).values()].map(async (file) => {
      const workspacePath = file[0]!.path;
      const recordKey = path.resolve(workspaceRoot, workspacePath);
      const record = await readRecord(systemRoot, recordKey);
      const prints = sectionFingerprints(
        await readSectionSource(workspaceRoot, workspacePath),
        file.map(({ heading }) => {
          const line = record.get(heading)?.line;
          return line === undefined ? { heading } : { heading, line };
        }),
      );
      const previousRaw =
        baseline && file.some((section) => !record.has(section.heading))
          ? await baseline(workspacePath)
          : undefined;
      const previous =
        previousRaw === undefined ? undefined : sectionFingerprints(previousRaw, file);
      for (const section of file) {
        const print = prints.get(section.heading)!;
        const recorded = record.get(section.heading);
        if (!recorded) {
          observed.set(sectionKey(section.path, section.heading), { ...section, ...print });
          const old = previous?.get(section.heading);
          if (old && old.fingerprint !== print.fingerprint)
            changed.set(sectionKey(section.path, section.heading), { ...section, ...print });
        } else if (recorded.fingerprint !== print.fingerprint) {
          changed.set(sectionKey(section.path, section.heading), { ...section, ...print });
          observed.set(sectionKey(section.path, section.heading), { ...section, ...print });
        }
      }
    }),
  );
  return { changed, observed };
}

/**
 * The caller settles a changed section only after every Node that links it was named, and
 * only while the file still holds the version that write saw.
 */
export async function settleSections(
  systemRoot: string,
  workspaceRoot: string,
  sections: StopSections,
): Promise<void> {
  await Promise.all(
    [...byFile(sections.observed.values()).values()].map(async (file) => {
      const workspacePath = file[0]!.path;
      const now = sectionFingerprints(await readSectionSource(workspaceRoot, workspacePath), file);
      const settled = file.filter(
        (section) => now.get(section.heading)!.fingerprint === section.fingerprint,
      );
      if (settled.length)
        await appendRecord(systemRoot, path.resolve(workspaceRoot, workspacePath), settled);
    }),
  );
}
