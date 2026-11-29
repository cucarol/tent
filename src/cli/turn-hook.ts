import path from "node:path";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { findTentSystemRoot } from "../core/workspace/status.js";
import { workspaceRootFromSystemRoot } from "../core/base/paths.js";
import {
  createTurnPathResolver,
  readGitCheckout,
  repositoryCheckouts,
} from "../core/workspace/git-checkout.js";
import { movedSince, observeStopChanges } from "../fs/stop-snapshot.js";
import { headWrittenSince } from "../fs/head-moves.js";
import { readSessionMark, startedCheckouts } from "../fs/stop-sessions.js";
import {
  buildStopCoverageIndex,
  stopCoverageByFile,
  formatStopProblems,
  stopCoverageSections,
} from "../core/return/stop-coverage.js";
import { changedSections, settleSections } from "../fs/section-fingerprints.js";
import { captureNativeEdits } from "../core/graph/node-native-capture.js";
import { checkNodeWriteProblems } from "../fs/node-write-problems.js";
import { withFileLock } from "../fs/file-lock.js";
import { NodeFs } from "../fs/node-fs.js";
import { SqliteDocumentHistory } from "../fs/sqlite-history.js";
import { crossAgent } from "../fs/cross-agent.js";
export type TurnHookInput = {
  eventName: unknown;
  /** The folder the session started in, or the one it is in when the host gives only that. */
  cwd: unknown;
  /** The folder the session is in at this Stop, where the host tells it apart from `cwd`. */
  current?: unknown;
  workspace?: string;
  stopHookActive?: unknown;
  sessionId?: unknown;
  lastMessage?: string;
  title?: string | null;
};

// A Codex hook's environment does not name its thread, so the session is looked up by id.
async function hostTitle(host: string, session: string, folder: string, signal: AbortSignal) {
  const live = await crossAgent().list(folder, signal);
  return live?.find((s) => s.host === host && s.id === session)?.name || null;
}

type Target = {
  systemRoot: string;
  workspaceRoot: string;
  checkout: string;
  checkoutWorkspace: string;
  prefix: string;
  /** Set for a checkout the session did not start in: its start, for one with no snapshot yet. */
  since?: number;
};
type Problem = { path: string; problem: string };

const same = (value: string) => (process.platform === "win32" ? value.toLowerCase() : value);

async function targetAt(folder: string, workspace = folder): Promise<Target | undefined> {
  const systemRoot = await findTentSystemRoot(workspace);
  if (!systemRoot) return;
  const workspaceRoot = workspaceRootFromSystemRoot(systemRoot);
  if (!workspaceRoot) return;
  const resolver = await createTurnPathResolver(workspaceRoot, folder);
  if (!resolver.checkoutRoot || !resolver.checkoutWorkspaceRoot) return;
  return {
    systemRoot,
    workspaceRoot,
    checkout: await fs.realpath(resolver.checkoutRoot),
    checkoutWorkspace: await fs.realpath(resolver.checkoutWorkspaceRoot),
    prefix: resolver.workspacePrefix ? `${resolver.workspacePrefix}/` : "",
  };
}

const missing = (error: NodeJS.ErrnoException) => {
  if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  return undefined;
};

/**
 * The checkouts a session worked in: the one it started in, the one it is in, and any other of
 * their repositories that no session started in and whose HEAD moved since this one began.
 */
async function workedIn(input: TurnHookInput, cwd: string, session: string | null) {
  const found = new Map<string, Target>();
  const key = (target: Target) => same(`${target.systemRoot}\0${target.checkout}`);
  const add = (target: Target | undefined, since?: number) => {
    if (target && !found.has(key(target))) found.set(key(target), { ...target, since });
  };
  const first = await targetAt(cwd, input.workspace ?? cwd);
  const home = first?.systemRoot ?? (await findTentSystemRoot(input.workspace ?? cwd));
  const mark = home && session ? await readSessionMark(home, session) : undefined;
  const started = mark ? await targetAt(mark.checkout).catch(missing) : undefined;
  add(started ?? first);
  add(first, mark?.since);
  if (input.workspace === undefined && typeof input.current === "string")
    add(await targetAt(input.current).catch(missing), mark?.since);
  if (!mark) return [...found.values()];
  const seen = new Set<string>();
  const claims = new Map<string, Promise<string[]>>();
  for (const target of [...found.values()]) {
    const checkout = await readGitCheckout(target.checkout);
    if (!checkout || seen.has(same(`${target.systemRoot}\0${checkout.commonDir}`))) continue;
    seen.add(same(`${target.systemRoot}\0${checkout.commonDir}`));
    for (const root of await repositoryCheckouts(checkout)) {
      // Asked first: most worktrees have not moved, and this costs one stat.
      if (!(await headWrittenSince(root, mark.since).catch(missing))) continue;
      // The same Workspace as it appears in the other worktree.
      const other = await targetAt(path.join(root, target.prefix)).catch(missing);
      if (!other || found.has(key(other))) continue;
      let claimed = claims.get(other.systemRoot);
      if (!claimed) claims.set(other.systemRoot, (claimed = startedCheckouts(other.systemRoot)));
      if ((await claimed).some((each) => same(each) === same(other.checkout))) continue;
      if (await movedSince(other.systemRoot, other.checkout, mark.since)) add(other, mark.since);
    }
  }
  return [...found.values()];
}

export async function runTurnHook(
  host: string,
  input: TurnHookInput,
  serialize: (reason: string) => string | Promise<string>,
): Promise<string> {
  if (input.eventName !== "Stop" || typeof input.cwd !== "string") return "{}\n";
  const session = typeof input.sessionId === "string" && input.sessionId ? input.sessionId : null;
  const targets = await workedIn(input, input.cwd, session);
  if (!targets.length) return "{}\n";
  const asking = new AbortController();
  let asked: Promise<string | null> | undefined;
  const title = () =>
    (asked ??=
      input.title !== undefined
        ? Promise.resolve(input.title)
        : session
          ? hostTitle(host, session, targets[0]!.checkout, asking.signal)
          : Promise.resolve(null));
  // A Node problem any of a Workspace's checkouts has reported is not new to the others.
  const reported = new Map<string, Set<string>>();
  const problems = new Map<string, Problem>();
  let failure: { error: unknown } | undefined;
  try {
    // One checkout that cannot be read does not keep the others from being recorded.
    for (const target of targets) {
      let known = reported.get(target.systemRoot);
      if (!known) reported.set(target.systemRoot, (known = new Set()));
      try {
        for (const each of await recordCheckout(host, input, session, target, title, known))
          problems.set(each.path, each);
      } catch (error) {
        failure ??= { error };
      }
    }
  } finally {
    asking.abort();
  }
  const output = formatStopProblems([...problems.values()]);
  if (output) return serialize(output);
  if (failure) throw failure.error;
  return "{}\n";
}

async function recordCheckout(
  host: string,
  input: TurnHookInput,
  session: string | null,
  { systemRoot, workspaceRoot, checkout, checkoutWorkspace, prefix, since }: Target,
  title: () => Promise<string | null>,
  reported: Set<string>,
): Promise<Problem[]> {
  const local = (file: string) => {
    const matches =
      process.platform === "win32"
        ? file.toLowerCase().startsWith(prefix.toLowerCase())
        : file.startsWith(prefix);
    return matches ? file.slice(prefix.length) : undefined;
  };
  const identity = createHash("sha256")
    .update(process.platform === "win32" ? checkout.toLowerCase() : checkout)
    .digest("hex");
  const sectionRoot = path.join(systemRoot, "temp", "stop-checkouts", identity);
  await fs.mkdir(path.dirname(sectionRoot), { recursive: true });
  return withFileLock(
    `${sectionRoot}.lock`,
    async () => {
      const store = new SqliteDocumentHistory(systemRoot);
      const adapter = new NodeFs(systemRoot, store);
      const followsStop = input.stopHookActive === true;
      // Asked while Git reads, so a turn to record does not wait for its title.
      title().catch(() => {});
      const observing = observeStopChanges(systemRoot, checkout, since);
      const checkoutState = observing.then(
        () => undefined,
        () => undefined,
      );
      try {
        const captured = await captureNativeEdits(adapter, async (changes, catalog) => {
          const snapshot = await observing;
          const index = buildStopCoverageIndex(catalog, systemRoot);
          const changedFiles = snapshot.files.flatMap((file) => {
            const relative = local(file);
            return relative === undefined ? [] : [relative];
          });
          const sections = await changedSections(
            systemRoot,
            checkoutWorkspace,
            stopCoverageSections(index, changedFiles),
            (file) => snapshot.readPreviousFile(prefix + file),
          );
          const byFile = stopCoverageByFile(index, changedFiles, new Set(sections.changed.keys()));
          const files = changedFiles.map((file) => ({
            path: file,
            nodes: (byFile.get(file) ?? []).map((node) => node.nodeId),
          }));
          const recording =
            changes.length > 0 || files.length > 0 || (await store.hasUnclaimedEvents());
          const { assignedEvents } = await store.capture(
            changes,
            { operation: "document.capture" },
            {
              checkout,
              host,
              session,
              title: recording ? await title() : null,
              followsStop,
              files,
              lastMessage: input.lastMessage,
            },
          );
          return { snapshot, sections, assignedEvents };
        });
        const { snapshot, sections, assignedEvents } = captured.published;
        const events = await store.changesForEvents(assignedEvents);
        const edited = events
          .flatMap((event) => event.changes.flatMap((change) => change.after?.path ?? []))
          .filter((file) => !adapter.invalidNodeEdits?.has(file));
        const checked = await checkNodeWriteProblems(
          adapter,
          checkoutWorkspace,
          edited,
          captured.catalog,
        );
        const problems = checked.map((problem) => ({
          path: path.resolve(workspaceRoot, problem.path),
          problem: problem.reason,
        }));
        const nodeProblems: Record<string, string> = Object.create(null);
        for (const document of captured.invalidNodes) {
          const { fingerprint } = await adapter.readFrontmatterWithFingerprint(
            document.path.slice(6),
          );
          nodeProblems[document.path] = fingerprint;
          const mark = `${document.path}\0${fingerprint}`;
          if (snapshot.previousNodeProblems[document.path] === fingerprint) reported.add(mark);
          else if (!reported.has(mark))
            problems.push({
              path: path.resolve(workspaceRoot, document.path),
              problem: document.reason,
            });
        }
        await settleSections(systemRoot, checkoutWorkspace, sections);
        await snapshot.settle(nodeProblems);
        for (const [file, fingerprint] of Object.entries(nodeProblems))
          reported.add(`${file}\0${fingerprint}`);
        return problems;
      } finally {
        await checkoutState;
        await adapter.close();
      }
    },
    { waitMs: 8000, flush: false },
  );
}
