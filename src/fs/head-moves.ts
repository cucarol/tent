import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { repositoryCommand as git } from "./repository-command.js";

/** How far HEAD's log had been read, with its last line to recognise a log rewritten since. */
export type LogPosition = { length: number; tail: string };

type Move = { old: string; new: string; message: string };

export type HeadChanges = {
  /** Paths of commits made here. */
  made: Set<string>;
  /** Paths of commits a reset or a rebase took back. */
  removed: Set<string>;
  /** Paths where a merge or a replayed commit holds something Git did not produce by itself. */
  decided: Set<string>;
  /** Paths whose content HEAD was moved across, so ending as they began does not mean untouched. */
  moved: Set<string>;
};

const zero = (id: string) => /^0+$/.test(id);

async function gitDirectory(root: string) {
  const directory = path.join(root, ".git");
  if ((await fs.lstat(directory)).isDirectory()) return directory;
  const link = /^gitdir: (.*)$/m.exec(await fs.readFile(directory, "utf8"));
  return link ? path.resolve(root, link[1]!.trim()) : directory;
}

const optional = (pending: Promise<Buffer>) =>
  pending.catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });

const headLog = async (root: string) => path.join(await gitDirectory(root), "logs", "HEAD");

export async function headWrittenSince(root: string, since: number) {
  const state = await fs.stat(await headLog(root)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  return !!state && state.mtimeMs >= since * 1000;
}

const readLog = async (root: string) => optional(fs.readFile(await headLog(root)));

/** A linked worktree keeps its objects in the repository it belongs to. */
async function objectDirectory(root: string) {
  const directory = await gitDirectory(root);
  const common = await optional(fs.readFile(path.join(directory, "commondir")));
  return path.resolve(directory, common?.toString().trim() ?? ".", "objects");
}

function parse(log: Buffer): Move[] {
  return log
    .toString("utf8")
    .split("\n")
    .flatMap((line) => {
      const tab = line.indexOf("\t");
      const [before, after] = (tab < 0 ? line : line.slice(0, tab)).split(" ");
      return after
        ? [{ old: before!, new: after, message: tab < 0 ? "" : line.slice(tab + 1) }]
        : [];
    });
}

export async function observeHeadLog(root: string) {
  const log = await readLog(root);
  if (!log) return;
  const end = log.length - 1;
  const tail = log.length ? log.subarray(log.lastIndexOf(10, end - 1) + 1, end).toString() : "";
  return { log, position: { length: log.length, tail } satisfies LogPosition };
}

/** Where HEAD stood before it first moved at or after a time, in seconds. */
export function headBefore(log: Buffer, since: number) {
  let length = 0;
  let tail = "";
  while (length < log.length) {
    const end = log.indexOf(10, length);
    if (end < 0) break;
    const line = log.subarray(length, end).toString();
    const [ids, message = ""] = line.split("\t");
    const header = ids!.split(" ");
    const old = header[0]!;
    // A new worktree or clone first arrives at a commit made elsewhere.
    const arrival = zero(old) && !message.startsWith("commit");
    if (!arrival && Number(header.at(-2)) >= since) {
      return { moved: true, head: zero(old) ? null : old, position: { length, tail } };
    }
    tail = line;
    length = end + 1;
  }
  return { moved: false, position: { length, tail } };
}

/** The moves since a position, only when they lead without a gap from one HEAD to the other. */
function movesSince(log: Buffer, from: LogPosition, before: string | null, after: string | null) {
  const known = Buffer.from(from.length ? `${from.tail}\n` : "");
  if (
    log.length < from.length ||
    !log.subarray(from.length - known.length, from.length).equals(known)
  )
    return;
  const moves = parse(log.subarray(from.length));
  let at = before;
  for (const move of moves) {
    // A branch rename logs HEAD leaving for nothing and coming back.
    if (!zero(move.old) && move.old !== at) return;
    if (!zero(move.new)) at = move.new;
  }
  return at === after ? moves : undefined;
}

type Commit = {
  hash: string;
  parents: string[];
  tree: string;
  author: string;
  subject: string;
};
const format = "--format=%H%x01%P%x01%T%x01%an <%ae> %at%x01%s";
const parseCommits = (output: string) =>
  output
    .split("\0")
    .filter(Boolean)
    .map((record): Commit => {
      const [hash, parents, tree, author, ...subject] = record.split("\x01");
      return {
        hash: hash!,
        parents: parents!.split(" ").filter(Boolean),
        tree: tree!,
        author: author!,
        subject: subject.join("\x01"),
      };
    });

/** A merge to redo: `base` is given for a replay, whose source is not an ancestor of `ours`. */
type Redo = { base?: string; ours: string; theirs: string };
type Merged = { tree: string; clean: boolean; conflicted: string[] };

/**
 * Redoes merges the way Git would by itself, all in one process. The objects this writes go to a
 * directory of Tent's, never into the project.
 */
async function redo(scratch: string, root: string, merges: Redo[]): Promise<Merged[]> {
  if (!merges.length) return [];
  await fs.mkdir(scratch, { recursive: true });
  const objects = await fs.mkdtemp(path.join(scratch, "merge-objects-"));
  try {
    const output = await git(
      root,
      [
        "merge-tree",
        "--write-tree",
        "--stdin",
        "--name-only",
        "--no-messages",
        "--allow-unrelated-histories",
      ],
      merges
        .map(({ base, ours, theirs }) => `${base ? `${base} -- ` : ""}${ours} ${theirs}\n`)
        .join(""),
      {
        GIT_OBJECT_DIRECTORY: objects,
        GIT_ALTERNATE_OBJECT_DIRECTORIES: await objectDirectory(root),
      },
    );
    // Each answer is its status, its tree and its conflicted paths, ended by an empty field.
    const fields = output.split("\0");
    let at = 0;
    return merges.map(() => {
      const clean = fields[at++] === "1";
      const tree = fields[at++]!;
      const conflicted: string[] = [];
      while (fields[at]) conflicted.push(fields[at++]!);
      at++;
      return { tree, clean, conflicted };
    });
  } finally {
    await fs.rm(objects, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}

/** Every path that differs within any of the pairs, each of two commits or of two trees. */
async function differing(root: string, pairs: Array<[string, string]>) {
  const files = new Set<string>();
  const changed = pairs.filter(([a, b]) => a !== b);
  if (!changed.length) return files;
  const output = await git(
    root,
    [
      "diff-tree",
      "--stdin",
      "-r",
      "-z",
      "--name-only",
      "--no-commit-id",
      "--no-renames",
      "--ignore-submodules=all",
    ],
    changed.map((pair) => `${pair.join(" ")}\n`).join(""),
  );
  // A pair of trees is announced by a line of its own, before its first path.
  for (const field of output.split("\0")) {
    const file = field.replace(/^(?:[0-9a-f]{40,64} [0-9a-f]{40,64}\n)+/, "");
    if (file) files.add(file);
  }
  return files;
}

type Kind = "made" | "merge" | "replay" | "squash" | "reset" | "move";

function kind(message: string): Kind {
  const colon = message.indexOf(": ");
  const action = colon < 0 ? message : message.slice(0, colon);
  const rest = colon < 0 ? "" : message.slice(colon + 2);
  const command = action.split(" ")[0]!;
  const step = /\(([a-z-]+)\)$/.exec(action)?.[1];
  if (command === "commit")
    return step === "merge" ? "merge" : step === "cherry-pick" ? "replay" : "made";
  if (command === "reset") return "reset";
  if (["checkout", "switch", "clone", "branch", "Branch"].includes(command)) return "move";
  if (!["merge", "pull", "rebase", "cherry-pick"].includes(command)) return "made";
  if (/^fast-forward$/i.test(rest)) return "move";
  if (step && ["start", "finish", "abort", "reset", "label"].includes(step)) return "move";
  if (step === "squash" || step === "fixup") return "squash";
  if (step === "merge" || command === "merge") return "merge";
  if (step || command === "cherry-pick") return "replay";
  if (command === "pull") return action.includes("--rebase") ? "replay" : "merge";
  return /^(checkout|returning to|updating HEAD|moving to) /.test(rest) ? "move" : "replay";
}

/**
 * Reads from HEAD's log what this checkout did between two observations, apart from what it only
 * brought in. Nothing comes back when Git's records cannot answer, and every changed path counts.
 */
export async function headChanges(
  scratch: string,
  root: string,
  log: Buffer,
  from: LogPosition,
  before: string | null,
  after: string | null,
): Promise<HeadChanges | undefined> {
  const since = movesSince(log, from, before, after);
  if (!since) return;
  // Replayed within the second its source was made, onto the same parent, a commit is its source.
  const held = new Set(parse(log.subarray(0, from.length)).map((move) => move.new));
  // A stash or a finished rebase can leave HEAD where it is; nothing was moved across.
  const moves = since
    .filter((move) => !zero(move.new))
    .map((move) => {
      const read = kind(move.message);
      return { ...move, kind: read === "replay" && held.has(move.new) ? ("move" as const) : read };
    })
    .filter((move) => move.old !== move.new || /\(finish\)/.test(move.message));
  const empty = createHash(after?.length === 64 || before?.length === 64 ? "sha256" : "sha1")
    .update("tree 0\0")
    .digest("hex");
  const commits = new Map<string, Commit>();
  async function load(hashes: string[]) {
    const unknown = [...new Set(hashes)].filter((hash) => !zero(hash) && !commits.has(hash));
    if (!unknown.length) return;
    const output = await git(
      root,
      ["log", "--no-walk", "--stdin", "-z", format],
      unknown.map((hash) => `${hash}\n`).join(""),
    );
    for (const commit of parseCommits(output)) commits.set(commit.hash, commit);
  }
  const pairs: Record<keyof HeadChanges, Array<[string, string]>> = {
    made: [],
    removed: [],
    decided: [],
    moved: [],
  };
  const conflicted: string[] = [];
  const tree = (hash: string) => (zero(hash) ? empty : commits.get(hash)!.tree);
  /** The two sides of a diff. A commit with nothing before it is compared as a tree. */
  const between = (a: string, b: string): [string, string] =>
    zero(a) || zero(b) ? [tree(a), tree(b)] : [a, b];
  const step = (into: keyof HeadChanges, move: Move) =>
    pairs[into].push(between(move.old, move.new));

  const whole = parse(log);
  const startOf = (move: Move) => {
    let index = whole.length - 1;
    while (index >= 0 && (whole[index]!.old !== move.old || whole[index]!.new !== move.new))
      index--;
    while (index >= 0 && !/^(rebase|pull)[^:]*\(start\)/.test(whole[index]!.message)) index--;
    return whole[index];
  };
  const ranges = new Map<string, Promise<Commit[]>>();
  /** The commits a rebase set out to replay, apart from those still in `kept`. */
  function originals(start: Move, kept?: string) {
    const range = [`${start.new}..${start.old}`, ...(kept ? [`^${kept}`] : [])];
    const key = range.join(" ");
    let known = ranges.get(key);
    if (!known) {
      known = git(root, ["log", "--no-merges", "-z", format, ...range, "--"]).then(parseCommits);
      ranges.set(key, known);
    }
    return known;
  }
  // A replay keeps its source's author and time, which is how the source is found again.
  const replayed = new Set(
    moves.filter((m) => m.kind === "replay" || m.kind === "squash").map((m) => m.new),
  );
  // Reading every reflog is slow, so commits only they still hold are looked for last.
  const places = [["--all"], ["--all", "--reflog"]];
  const searched: Array<Promise<Commit[]>> = [];
  async function sourcesOf(move: Move, made: Commit) {
    const start = /^(rebase|pull)/.test(move.message) ? startOf(move) : undefined;
    // The subject tells commits of the same second apart; a reworded one keeps only the rest.
    let unnamed: Commit[] = [];
    const named = (list: Commit[]) => {
      const alike = list.filter((each) => each.author === made.author && !replayed.has(each.hash));
      if (!unnamed.length) unnamed = alike;
      return alike.filter((each) => each.subject === made.subject);
    };
    let found = named(start ? await originals(start) : []);
    for (let index = 0; !found.length && index < places.length; index++) {
      searched[index] ??= git(root, ["log", ...places[index]!, "-z", format]).then(parseCommits);
      found = named(await searched[index]!);
    }
    return found.length ? found : unnamed;
  }

  const merges: Redo[] = [];
  const judged: Array<(answers: Merged[]) => void> = [];
  const sources = new Set<string>();
  /** Queues merges, and judges their answers once all have been redone together. */
  function ask(wanted: Redo[], judge: (answers: Merged[]) => void) {
    const at = merges.length;
    merges.push(...wanted);
    judged.push((answers) => judge(answers.slice(at, at + wanted.length)));
  }
  /** What the new commit holds beyond Git's own result. */
  function beyond(answer: Merged, made: Commit) {
    conflicted.push(...answer.conflicted);
    pairs.decided.push([answer.tree, made.tree]);
  }

  const redone = (m: (typeof moves)[number]) => ["merge", "replay", "squash"].includes(m.kind);
  // Only redoing a commit needs more than its name; both reads can run together.
  await Promise.all([
    load(moves.filter((m) => redone(m) || zero(m.old)).flatMap((m) => [m.old, m.new])),
    ...moves.flatMap((m) => {
      const start = redone(m) && /^(rebase|pull)/.test(m.message) ? startOf(m) : undefined;
      return start ? [originals(start)] : [];
    }),
  ]);
  const finishes: Move[] = [];
  for (const move of moves) {
    let what = move.kind;
    if (what === "merge") {
      const made = commits.get(move.new)!;
      const [ours, theirs, ...more] = made.parents;
      if (theirs && !more.length) {
        step("moved", move);
        ask([{ ours: ours!, theirs }], ([answer]) => beyond(answer!, made));
        continue;
      }
      what = "made";
    }
    if (what === "made") step("made", move);
    else if (what === "replay" || what === "squash") {
      const made = commits.get(move.new)!;
      step("moved", move);
      if (zero(move.old)) step("made", move);
      if (zero(move.old) || tree(move.old) === made.tree) continue;
      const squash = what === "squash";
      const start = squash ? startOf(move) : undefined;
      const candidates = (
        squash ? (start ? await originals(start) : []) : await sourcesOf(move, made)
      ).filter((each) => each.parents[0]);
      ask(
        candidates.map((each) => ({ base: each.parents[0]!, ours: move.old, theirs: each.hash })),
        (answers) => {
          // A squash step does not say which commit it added: the one that explains it, if any.
          const exact = answers.findIndex((each) => each.clean && each.tree === made.tree);
          if (squash && exact >= 0) sources.add(candidates[exact]!.hash);
          else if (squash || !candidates.length) step("made", move);
          else
            answers.forEach((answer, index) => {
              sources.add(candidates[index]!.hash);
              beyond(answer, made);
            });
        },
      );
    } else if (what === "reset") {
      const shared = zero(move.old)
        ? move.old
        : await git(root, ["merge-base", move.old, move.new]).then(
            (found) => found.trim(),
            (error) => {
              if (error.code !== 1) throw error;
              return "0";
            },
          );
      if (zero(shared) || zero(move.old)) await load([shared, move.old, move.new]);
      pairs.removed.push(between(shared, move.old));
      pairs.moved.push(between(shared, move.new));
    } else {
      step("moved", move);
      if (/^(rebase|pull)[^:]*\(finish\)/.test(move.message)) finishes.push(move);
    }
  }
  const answers = await redo(scratch, root, merges);
  for (const judge of judged) judge(answers);

  // A rebase takes back a commit it neither replays nor finds upstream.
  for (const finish of finishes) {
    const start = startOf(finish);
    if (!start) continue;
    const left = (await originals(start, finish.new)).filter(
      (each) => !sources.has(each.hash) && each.parents[0],
    );
    if (!left.length) continue;
    const upstream = new Set(
      (await git(root, ["cherry", start.new, start.old]))
        .split("\n")
        .filter((line) => line.startsWith("- "))
        .map((line) => line.slice(2)),
    );
    const gone = left.filter((each) => !upstream.has(each.hash));
    for (const each of gone) pairs.removed.push([each.parents[0]!, each.hash]);
  }

  const [made, removed, decided, moved] = await Promise.all(
    (["made", "removed", "decided", "moved"] as const).map((name) => differing(root, pairs[name])),
  );
  for (const file of conflicted) decided!.add(file);
  return { made: made!, removed: removed!, decided: decided!, moved: moved! };
}
