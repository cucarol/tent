import { watch } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isOperationalPath, VIEW_CANVAS_PATH } from "../core/base/paths.js";
import { captureNativeNodeEdits } from "../core/graph/node-native-capture.js";
import { ViewHistory, type ViewEvent } from "../core/read/view-history.js";
import { eventPoints } from "../core/read/event-points.js";
import {
  defaultRecipient,
  sessionList,
  type LiveSession,
  type SessionEntry,
} from "../core/sessions/sessions.js";
import type { TurnSummary } from "../core/return/turn-record.js";
import { NodeFs } from "../fs/node-fs.js";
import { commentMail, type Delivery } from "../fs/comment-mail.js";
import { formatCommentPackage } from "../fs/comment-delivery.js";
import { crossAgent, type CrossAgent } from "../fs/cross-agent.js";
import { SqliteDocumentHistory } from "../fs/sqlite-history.js";
import { readRemovedSessions } from "../fs/view-settings.js";
import { shownBySession } from "../core/return/shown.js";
import { openViewTouch } from "./view-touch.js";

type Points = ReturnType<typeof eventPoints>;
type Problem = { path: string; problem: string; id: string | null };
type Waiting = Awaited<ReturnType<ReturnType<typeof commentMail>["waiting"]>>;
type Comments = Waiting["comments"];
type Request = { to: string | null; delivery: Delivery };
type ViewTurn = TurnSummary & { request: Request | null };
type Shown = ReturnType<typeof shownBySession>;
export type ViewUpdate =
  | ViewEvent
  | { sessions: SessionEntry[] }
  | { problems: Problem[] }
  | { comments: Comments }
  | { turns: ViewTurn[] }
  | { points: Points }
  | { nodes: string[] }
  | { shown: Shown };

const LIST_EVERY_MS = 5000;

export async function openViewState(
  workspaceRoot: string,
  systemRoot: string,
  publish: (update: ViewUpdate) => void,
  reportError: (error: unknown) => void,
  live = true,
  checkoutWorkspaceRoot = workspaceRoot,
  agent: CrossAgent = crossAgent(),
  watched: () => boolean = () => false,
) {
  const store = new SqliteDocumentHistory(systemRoot);
  const fs = new NodeFs(systemRoot, store);
  const history = new ViewHistory(store);
  const commentBox = commentMail(systemRoot, {
    send: agent.send,
    format: (comments) => formatCommentPackage(systemRoot, comments),
    watched,
  });
  if (live) await commentBox.open();
  let dirty = true;
  let inFlight: Promise<void> | undefined;
  let current: Awaited<ReturnType<typeof inspect>>;
  let sessions: SessionEntry[] = [];
  let liveSessions: LiveSession[] = [];
  let problems: Problem[] = [];
  let comments: Comments = [];
  let turns: ViewTurn[] = [];
  let points: Points = { points: [], stretches: [] };
  let turnRevisions: number[] = [];
  let shown: Shown = {};
  let touch: ReturnType<typeof openViewTouch> | undefined;

  const watcher = live
    ? watch(systemRoot, { recursive: true }, (_, filename) => {
        const file = filename?.replaceAll("\\", "/");
        if (file) touch?.document(file);
        if (file === VIEW_CANVAS_PATH || file?.startsWith(VIEW_CANVAS_PATH + ".tmp-")) return;
        if (!file || !isOperationalPath(file)) dirty = true;
      })
    : undefined;
  watcher?.on("error", (error) => {
    touch?.clearDocuments();
    reportError(error);
  });

  async function inspect() {
    const { catalog, invalidNodes } = await captureNativeNodeEdits(fs);
    const problems = new Map(invalidNodes.map(({ path, reason }) => [path, reason]));
    for (const [file, problem] of catalog.tree.problems) problems.set(".tent/" + file, problem);
    return { problems };
  }

  function refresh() {
    return (inFlight ??= (async () => {
      const inspectGraph = dirty;
      dirty = false;
      try {
        const graph = inspectGraph ? await inspect() : current;
        const [savedTurns, waiting, removed, shownRows] = await Promise.all([
          store.turns.list(),
          commentBox.waiting(),
          readRemovedSessions(systemRoot),
          store.turns.shown(),
        ]);
        const nextShown = shownBySession(shownRows, removed);
        const nextTurns = savedTurns.map(({ turn }) => {
          const request = waiting.requests.get(turn.id);
          return {
            ...turn,
            request: request ? { to: request.to, delivery: request.delivery } : null,
          };
        });
        const nextRevisions = savedTurns.map(({ revision }) => revision);
        const turnsChanged =
          !isDeepStrictEqual(turns, nextTurns) || !isDeepStrictEqual(turnRevisions, nextRevisions);
        const nextSessions = sessionList(nextTurns, liveSessions, removed);
        const events = await history.update();
        const sessionsChanged = !isDeepStrictEqual(sessions, nextSessions);
        const nextProblems = [...graph.problems].map(([path, problem]) => ({
          path,
          problem,
          id: history.idAtPath(path.slice(".tent/".length)) ?? null,
        }));
        const problemsChanged = !isDeepStrictEqual(problems, nextProblems);
        const commentsChanged = !isDeepStrictEqual(comments, waiting.comments);
        const shownChanged = !isDeepStrictEqual(shown, nextShown);
        current = graph;
        sessions = nextSessions;
        problems = nextProblems;
        comments = waiting.comments;
        shown = nextShown;
        turns = nextTurns;
        turnRevisions = nextRevisions;
        if (events.length || turnsChanged) points = eventPoints(history.timeline(), turns);
        for (const event of events) publish(event);
        if (events.length || turnsChanged) publish({ points });
        if (sessionsChanged) publish({ sessions });
        if (problemsChanged) publish({ problems });
        if (commentsChanged) publish({ comments });
        if (turnsChanged) publish({ turns });
        if (shownChanged) publish({ shown });
      } catch (error) {
        dirty ||= inspectGraph;
        throw error;
      }
    })().finally(() => {
      inFlight = undefined;
    }));
  }

  let listing: Promise<void> | undefined;
  function listSessions() {
    return (listing ??= agent
      .list(workspaceRoot)
      .then((listed) => {
        if (listed) liveSessions = listed;
      })
      .finally(() => (listing = undefined)));
  }

  try {
    if (live) await listSessions();
    await refresh();
  } catch (error) {
    watcher?.close();
    await fs.close();
    throw error;
  }
  if (live) touch = openViewTouch(checkoutWorkspaceRoot, history);
  const timer = live
    ? setInterval(() => {
        void refresh()
          .then(() => touch?.flush((nodes) => publish({ nodes })))
          .catch(reportError);
      }, 200)
    : undefined;
  const lister = live
    ? setInterval(() => void listSessions().catch(reportError), LIST_EVERY_MS)
    : undefined;

  return {
    history,
    comments: commentBox,
    turns: () => turns,
    points: () => points,
    sessions: () => sessions,
    recipientFor(nodes: readonly string[]) {
      return defaultRecipient(nodes, turns, (event) => history.eventNodes(event));
    },
    async turn(id: string) {
      const turn = await store.turns.detail(id);
      if (turn)
        return {
          ...turn,
          hasExplanation: turn.explanation !== null,
          request: turns.find((one) => one.id === id)?.request ?? null,
        };
    },
    readVersion: fs.history.read.bind(fs.history),
    readVersions: fs.history.readVersions.bind(fs.history),
    refresh,
    graph: () => ({
      workspace: { name: path.basename(workspaceRoot) || workspaceRoot, root: workspaceRoot },
      event: history.head,
      nodes: [...history.current().values()].map(({ meta }) => meta),
      problems,
      sessions,
      comments,
      shown,
    }),
    async close() {
      clearInterval(timer);
      clearInterval(lister);
      watcher?.close();
      await touch?.close();
      await inFlight?.catch(() => {});
      await listing?.catch(() => {});
      await commentBox.settled();
      await fs.close();
    },
  };
}

export type ViewState = Awaited<ReturnType<typeof openViewState>>;
