import path from "node:path";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { findTentSystemRoot } from "../core/workspace/status.js";
import { workspaceRootFromSystemRoot } from "../core/base/paths.js";
import { createTurnPathResolver } from "../core/workspace/git-checkout.js";
import { observeStopChanges } from "../fs/stop-snapshot.js";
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
  cwd: unknown;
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

export async function runTurnHook(
  host: string,
  input: TurnHookInput,
  serialize: (reason: string) => string | Promise<string>,
): Promise<string> {
  if (input.eventName !== "Stop" || typeof input.cwd !== "string") return "{}\n";
  const session = typeof input.sessionId === "string" && input.sessionId ? input.sessionId : null;
  const cwd = input.workspace ?? input.cwd;
  const systemRoot = await findTentSystemRoot(cwd);
  if (!systemRoot) return "{}\n";
  const workspaceRoot = workspaceRootFromSystemRoot(systemRoot);
  if (!workspaceRoot) return "{}\n";
  const resolver = await createTurnPathResolver(workspaceRoot, cwd);
  if (!resolver.checkoutRoot || !resolver.checkoutWorkspaceRoot) return "{}\n";
  const checkout = await fs.realpath(resolver.checkoutRoot);
  const checkoutWorkspace = await fs.realpath(resolver.checkoutWorkspaceRoot);
  const prefix = resolver.workspacePrefix ? `${resolver.workspacePrefix}/` : "";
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
      const asking = new AbortController();
      const title: Promise<string | null> =
        input.title !== undefined
          ? Promise.resolve(input.title)
          : session
            ? hostTitle(host, session, checkout, asking.signal)
            : Promise.resolve(null);
      const observing = observeStopChanges(systemRoot, checkout);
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
              title: recording ? await title : null,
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
          if (snapshot.previousNodeProblems[document.path] !== fingerprint)
            problems.push({
              path: path.resolve(workspaceRoot, document.path),
              problem: document.reason,
            });
        }
        const output = formatStopProblems(problems);
        await settleSections(systemRoot, checkoutWorkspace, sections);
        await snapshot.settle(nodeProblems);
        return output ? serialize(output) : "{}\n";
      } finally {
        asking.abort();
        await checkoutState;
        await adapter.close();
      }
    },
    { waitMs: 8000, flush: false },
  );
}
