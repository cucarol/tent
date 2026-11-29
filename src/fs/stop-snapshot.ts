import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import type { Dirent } from "node:fs";
import path from "node:path";
import { durableReplace } from "./durable-file.js";
import { headBefore, headChanges, observeHeadLog, type LogPosition } from "./head-moves.js";
import { repositoryCommand as git } from "./repository-command.js";

type GitSnapshot = {
  head: string | null;
  dirty: Record<string, string | null>;
  log?: LogPosition;
  nodeProblems?: Record<string, string>;
};
const normalized = (value: string) => (process.platform === "win32" ? value.toLowerCase() : value);
const eligible = (file: string) =>
  !!file &&
  !path.isAbsolute(file) &&
  !file
    .split("/")
    .some((part) => !part || part === ".." || [".git", ".tent"].includes(normalized(part)));
const missing = (error: unknown) =>
  ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

async function stat(filename: string) {
  return fs.lstat(filename).catch((error) => {
    if (!missing(error)) throw error;
    return undefined;
  });
}

async function load(filename: string): Promise<GitSnapshot | undefined> {
  try {
    return JSON.parse(await fs.readFile(filename, "utf8")) as GitSnapshot;
  } catch (error) {
    if (!missing(error)) throw error;
    return undefined;
  }
}

/** Git's stdin-paths protocol accepts C-quoted paths, including embedded newlines. */
function quotedPath(file: string) {
  return (
    '"' +
    file.replace(/[\\"\u0000-\u001f\u007f]/g, (character) =>
      character === "\\" || character === '"'
        ? "\\" + character
        : "\\" + character.charCodeAt(0).toString(8).padStart(3, "0"),
    ) +
    '"'
  );
}

type HashWorker = {
  hash(files: string[]): Promise<string[]>;
  close(): Promise<void>;
};

/**
 * Git applies the checkout's normal clean/process filters to each regular candidate.
 * The process starts before its paths are known, so Git's startup can overlap other work.
 */
function hashWorker(root: string): HashWorker {
  let send!: (input: string) => void;
  let sent = false;
  const output = new Promise<string[]>((resolve, reject) => {
    const child = execFile(
      "git",
      ["--no-optional-locks", "--no-lazy-fetch", "-C", root, "hash-object", "--stdin-paths"],
      {
        windowsHide: true,
        encoding: "utf8",
        maxBuffer: Infinity,
        env: Object.fromEntries(
          Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("GIT_")),
        ),
      },
      (error, stdout, stderr) =>
        error
          ? reject(new Error(stderr.trim() || error.message))
          : resolve(stdout.trim().split("\n")),
    );
    child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") reject(error);
    });
    send = (input) => child.stdin?.end(input);
  });
  // Git may fail before its paths are known; the error still reaches the batch that uses it.
  const settled = output.then(
    () => undefined,
    () => undefined,
  );
  const end = (input: string) => {
    if (sent) return false;
    sent = true;
    send(input);
    return true;
  };
  return {
    hash(files) {
      if (!end(files.map(quotedPath).join("\n") + "\n"))
        throw new Error("Stop hash worker already used");
      return output;
    },
    async close() {
      if (end("")) await settled;
    },
  };
}

async function workingDigests(
  root: string,
  files: Set<string>,
  head: string | null,
  early: HashWorker,
) {
  const directories = new Map<string, Promise<boolean>>();
  const local = (directory: string): Promise<boolean> => {
    if (directory === ".") return Promise.resolve(true);
    let pending = directories.get(directory);
    if (!pending) {
      pending = (async () => {
        if (!(await local(path.posix.dirname(directory)))) return false;
        const state = await stat(path.join(root, directory));
        return (
          !!state?.isDirectory() &&
          !state.isSymbolicLink() &&
          !(await stat(path.join(root, directory, ".git")))
        );
      })();
      directories.set(directory, pending);
    }
    return pending;
  };
  const digests = new Map<string, string | null>();
  const regular = new Set<string>();
  const links = new Map<string, Buffer>();
  const candidates = [...files];
  const parentCounts = new Map<string, number>();
  for (const file of candidates) {
    const parent = path.posix.dirname(file);
    parentCounts.set(parent, (parentCounts.get(parent) ?? 0) + 1);
  }
  const directoryEntries = new Map<string, Promise<Map<string, Dirent> | undefined>>();
  const candidateState = async (file: string) => {
    const parent = path.posix.dirname(file);
    if (parentCounts.get(parent)! > 1) {
      let observation = directoryEntries.get(parent);
      if (!observation) {
        // Optional type batching: listing errors retain the original per-path observation.
        observation = fs.readdir(path.join(root, parent), { withFileTypes: true }).then(
          (entries) => new Map(entries.map((entry) => [entry.name, entry])),
          () => undefined,
        );
        directoryEntries.set(parent, observation);
      }
      const entry = (await observation)?.get(path.posix.basename(file));
      if (entry && (entry.isFile() || entry.isSymbolicLink() || entry.isDirectory())) return entry;
    }
    return stat(path.join(root, file));
  };
  let failure: { error: unknown } | undefined;
  const batchSize = Math.max(
    1,
    Math.ceil(candidates.length / Math.min(8, Math.max(1, Math.ceil(candidates.length / 64)))),
  );
  const batches = Array.from({ length: Math.ceil(candidates.length / batchSize) }, (_, index) => ({
    start: index * batchSize,
    files: candidates.slice(index * batchSize, (index + 1) * batchSize),
    remaining: Math.min(batchSize, candidates.length - index * batchSize),
  }));
  const hashing: Array<Promise<void>> = [];
  let spare: HashWorker | undefined = early;
  const hashBatch = async (batch: (typeof batches)[number]) => {
    try {
      if (failure) return;
      const regularFiles = batch.files.filter((file) => regular.has(file));
      if (!regularFiles.length) return;
      // The first batch ready to hash takes the worker started with status.
      const worker = spare ?? hashWorker(root);
      spare = undefined;
      const values = await worker.hash(regularFiles);
      if (values.length !== regularFiles.length)
        throw new Error("Git did not hash every Stop candidate");
      regularFiles.forEach((file, offset) => digests.set(file, values[offset]!));
    } catch (error) {
      failure ??= { error };
    }
  };
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(16, candidates.length) }, async () => {
      for (;;) {
        const index = next++;
        const file = candidates[index];
        if (file === undefined) return;
        digests.set(file, null);
        try {
          if (!(await local(path.posix.dirname(file)))) continue;
          const filename = path.join(root, file);
          const state = await candidateState(file);
          if (state?.isSymbolicLink())
            links.set(file, await fs.readlink(filename, { encoding: "buffer" }));
          else if (state?.isFile()) regular.add(file);
        } catch (error) {
          failure ??= { error };
        } finally {
          const batch = batches[Math.floor(index / batchSize)]!;
          if (--batch.remaining === 0) hashing.push(hashBatch(batch));
        }
      }
    }),
  );
  // Each batch starts reading only after all its path checks, while later checks continue.
  // Drain every started read before reporting a failure.
  await Promise.all(hashing);
  if (failure) throw failure.error;
  if (links.size) {
    const algorithm = head
      ? head.length === 64
        ? "sha256"
        : "sha1"
      : (await git(root, ["rev-parse", "--show-object-format"])).trim();
    for (const [file, bytes] of links)
      digests.set(
        file,
        createHash(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest("hex"),
      );
  }
  return digests;
}

async function treeDigests(root: string, head: string | null) {
  const result = new Map<string, string>();
  if (!head) return result;
  for (const entry of (await git(root, ["ls-tree", "-rz", "--full-tree", head])).split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const [mode, , digest] = entry.slice(0, tab).split(" ");
    if (mode !== "160000" && digest) result.set(entry.slice(tab + 1), digest);
  }
  return result;
}

const afterFields = (entry: string, count: number) => {
  let at = 0;
  for (let field = 0; field < count; field++) at = entry.indexOf(" ", at) + 1;
  return entry.slice(at);
};

/** Porcelain v2 reports HEAD together with the changed paths, so Stop starts one Git process fewer. */
function parseStatus(output: string) {
  let head: string | null = null;
  const dirty = new Set<string>();
  const entries = output.split("\0");
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    if (entry.startsWith("# branch.oid ")) {
      const oid = entry.slice("# branch.oid ".length);
      head = oid === "(initial)" ? null : oid;
    } else if (entry.startsWith("1 ")) dirty.add(afterFields(entry, 8));
    else if (entry.startsWith("2 ")) {
      dirty.add(afterFields(entry, 9));
      index++; // The original path follows as its own entry.
    } else if (entry.startsWith("u ")) dirty.add(afterFields(entry, 10));
    else if (entry.startsWith("? ")) dirty.add(entry.slice(2));
  }
  return { head, dirty: new Set([...dirty].filter(eligible)) };
}

/**
 * `since` is for a checkout with no snapshot that a session has worked in from that time: what HEAD
 * did from then on counts, and so do uncommitted files written since.
 */
async function observeGit(
  systemRoot: string,
  root: string,
  stored: GitSnapshot | undefined,
  since?: number,
) {
  const observation = git(root, [
    "status",
    "--porcelain=v2",
    "--branch",
    "--no-ahead-behind",
    "-z",
    "--untracked-files=all",
    "--no-renames",
    "--ignore-submodules=all",
  ]);
  // Started after status so it does not delay it; Git starts up while status runs.
  const early = hashWorker(root);
  try {
    const { head, dirty } = parseStatus(await observation);
    const log = await observeHeadLog(root);
    let earlier: GitSnapshot | undefined;
    if (!stored && since !== undefined && log) {
      const found = headBefore(log.log, since);
      earlier = { head: found.moved ? found.head! : head, dirty: {}, log: found.position };
    }
    const previous = stored ?? earlier;
    const candidates = new Set([...dirty, ...Object.keys(previous?.dirty ?? {})].filter(eligible));
    // Read even when HEAD ends where it began: a conflict may have been settled on the way.
    const own =
      previous?.log && log
        ? await headChanges(
            path.join(systemRoot, "temp"),
            root,
            log.log,
            previous.log,
            previous.head,
            head,
          ).catch(() => undefined)
        : undefined;
    if (own)
      for (const file of [...own.made, ...own.removed, ...own.decided])
        if (eligible(file)) candidates.add(file);
    if (!own && previous && previous.head !== head) {
      const empty = createHash((head ?? previous.head)!.length === 64 ? "sha256" : "sha1")
        .update("tree 0\0")
        .digest("hex");
      const changes = await git(root, [
        "diff",
        "--name-only",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
        "--ignore-submodules=all",
        "-z",
        previous.head ?? empty,
        head ?? empty,
      ]);
      for (const file of changes.split("\0")) if (eligible(file)) candidates.add(file);
    }
    const needsTree = [...candidates].some(
      (file) => !previous || !Object.prototype.hasOwnProperty.call(previous.dirty, file),
    );
    // Both settle first, so a failed tree read still waits for every started hash.
    const [tree, working] = await Promise.allSettled([
      needsTree ? treeDigests(root, previous ? previous.head : head) : new Map<string, string>(),
      workingDigests(root, candidates, head, early),
    ]);
    if (tree.status === "rejected") throw tree.reason;
    if (working.status === "rejected") throw working.reason;
    const before = tree.value;
    const digests = working.value;
    const current: GitSnapshot = { head, dirty: Object.create(null), log: log?.position };
    const files: string[] = [];
    for (const file of candidates) {
      const value = digests.get(file)!;
      const wasDirty = !!previous && Object.prototype.hasOwnProperty.call(previous.dirty, file);
      const baseline = wasDirty ? previous.dirty[file] : (before.get(file) ?? null);
      const rewritten =
        own?.moved.has(file) && (own.made.has(file) || (dirty.has(file) && !wasDirty));
      if (value !== baseline || rewritten || own?.decided.has(file)) files.push(file);
      if (dirty.has(file)) current.dirty[file] = value;
    }
    if (stored || since === undefined) return { current, files, previous };
    const committed = (file: string) =>
      !!own && (own.made.has(file) || own.removed.has(file) || own.decided.has(file));
    const recent = await Promise.all(
      files.map(async (file) => {
        if (!dirty.has(file) || committed(file)) return true;
        const state = await stat(path.join(root, file));
        return !state || state.mtimeMs >= since * 1000;
      }),
    );
    return { current, files: files.filter((_, index) => recent[index]), previous };
  } finally {
    await early.close();
  }
}

async function snapshotFile(systemRoot: string, checkoutRoot: string) {
  const root = await fs.realpath(path.resolve(checkoutRoot));
  const key = createHash("sha256").update(normalized(root)).digest("hex");
  return { root, filename: path.join(systemRoot, "temp", "stop-snapshots", `${key}.json`) };
}

/**
 * Whether a checkout no session started in has moved since a time: its HEAD log has grown past the
 * snapshot, or holds a move from then on.
 */
export async function movedSince(systemRoot: string, checkoutRoot: string, since: number) {
  const log = await observeHeadLog(checkoutRoot);
  if (!log) return false;
  const { filename } = await snapshotFile(systemRoot, checkoutRoot);
  const previous = await load(filename);
  return previous ? previous.log?.length !== log.position.length : headBefore(log.log, since).moved;
}

/** A checkout no turn has ended in yet gets its baseline when a session starts, so its first turn's commits count too. */
export async function settleStartBaseline(systemRoot: string, checkoutRoot: string) {
  const { root, filename } = await snapshotFile(systemRoot, checkoutRoot);
  if (await stat(filename)) return;
  const { current } = await observeGit(systemRoot, root, undefined);
  await fs.mkdir(path.dirname(filename), { recursive: true });
  // Linked into place only if still absent, so a session starting at the same time keeps the baseline it took first.
  const temporary = `${filename}.${randomUUID()}.start`;
  try {
    await fs.writeFile(temporary, JSON.stringify(current), "utf8");
    await fs.link(temporary, filename);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

/** The caller verifies Git. Checkout observations become the baseline only when Stop settles. */
export async function observeStopChanges(
  systemRoot: string,
  checkoutRoot: string,
  since?: number,
): Promise<{
  files: string[];
  previousNodeProblems: Record<string, string>;
  readPreviousFile(file: string): Promise<string | undefined>;
  settle(nodeProblems?: Record<string, string>): Promise<void>;
}> {
  const { root, filename } = await snapshotFile(systemRoot, checkoutRoot);
  const previous = await load(filename);
  const observed = await observeGit(systemRoot, root, previous, since);
  const baseline = observed.previous ?? { head: observed.current.head, dirty: {} };
  let baselineFiles: Map<string, string> | undefined;
  return {
    files: observed.files.sort(),
    previousNodeProblems: previous?.nodeProblems ?? {},
    async readPreviousFile(file) {
      if (
        !eligible(file) ||
        !baseline.head ||
        Object.prototype.hasOwnProperty.call(baseline.dirty, file)
      )
        return;
      baselineFiles ??= await treeDigests(root, baseline.head);
      if (!baselineFiles.has(file)) return;
      return git(root, ["show", `${baseline.head}:${file}`]);
    },
    async settle(nodeProblems = previous?.nodeProblems ?? {}) {
      await fs.mkdir(path.dirname(filename), { recursive: true });
      await durableReplace(
        filename,
        JSON.stringify({
          ...observed.current,
          nodeProblems,
        }),
        "utf8",
      );
    },
  };
}
