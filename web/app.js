
import { askTurn, dismissComments, getCanvas, getCanvasPicture, getJson, getSnapshot, openEvents, openWithSystem, pageOpened, postComments, putCanvas, putCanvasPicture, removeSession, resendComments, savedAt } from "./api.js";
import { acceptsPicture, base64, dropPics, readPics } from "./stash.js";
import { LANGUAGES, dateText, helpRows, language, languagePreference, setLanguagePreference, t, translate } from "./i18n.js";
import { icon } from "./icons.js";
import { glyph, mark as typeMark } from "./glyph.js";
import { setHues, pet, hueOf, GAZE, REACH } from "./pet.js";
import { hostName, learnTitles, nameOf, running, sessionOf, sessions, setSessions, stateText } from "./sessions.js";
import { ancestors, buildTree, descendants, limitChain } from "./tree.js";
import { createMap } from "./map.js";
import { createCamera } from "./camera.js";
import { createPanels } from "./panel.js";
import { createPalette } from "./palette.js";
import { backViewer, viewable } from "./viewer.js";
import { closeMenu, onMenuClose, openMenu, updateMenu } from "./menu.js";
import { escapeHtml as esc } from "./markdown.js";
import { History } from "./history.js";
import { createComments, withdraw } from "./comment.js";
import { createTimeline, named, when } from "./timeline.js";
import { INK_GROUPS, createInk } from "./ink.js";
import { createFar } from "./far.js";
import { createTurnCard } from "./turn.js";
import { picture } from "./picture.js";

/** @typedef {import("./tree.js").TNode} TNode */
/** @typedef {"goal" | "prompt" | "output" | "hollow" | "changes" | "comments" | "problems"} Filter */
/**
 * @typedef {{from: "turn", turn: string} | {from: "say", turn: string, key: string, ids: Set<string>} | {from: "find", q: string, ids: Set<string>} |
 *   {from: "pick", ids: Set<string>} | {from: "held", ids: Set<string>} | {from: "point", key: string, turn: string | null, ids: Set<string>} |
 *   {from: "shown", key: string, ids: Set<string>}} Lit
 * @typedef {import("./timeline.js").Point} Point
 */
/** @typedef {{order: Record<string, string[]>, sides: Record<string, number>}} Arranged */

const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (document.querySelector(s));
/** Roster rows are keyed by this and the session key. */
const ROW = "session:";
const stage = $("#stage");
const world = $("#world");
const links = $("#links");
const tip = $("#tip");
/** @type {string | null} */
let peekFor = null;
/** @type {string | null} */
let peekAway = null;
let peekUntil = 0;
/** @type {PageStep[]} */
const steps = [];
/** @type {PageStep[]} */
const unsteps = [];
const pop = $("#pop");
const help = $("#help");
const helpScrim = $(".help-scrim");
const grid = $("#grid");
const zoomLevel = $(".zoom-level");
zoomLevel.innerHTML = '<span class="zl-n"></span><span class="zl-zoom">' + icon("zoom") + "</span>";
const zoomNumber = /** @type {HTMLElement} */ (zoomLevel.firstElementChild);
let shownZoom = 0;
const ttip = $(".ttip");
const inkLayer = $("#ink");

let spaceHand = false;

/** @type {{ids: Set<string>, add: boolean} | null} */
let boxing = null;
const marquee = document.createElement("div");
marquee.className = "marquee";
marquee.hidden = true;
document.body.append(marquee);

const pickBar = $(".pick-bar");
const litBar = $(".lit-bar");
const zoomMenu = $(".zoom-menu");
const kindMenu = $(".kind-menu");

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
const READABLE = 0.7;
const LEGIBLE = 0.8;
/** Up to this many Nodes on the tree, lighting fades instead of switching. */
const FEW = 300;
/** @type {Filter[]} */
const FILTERS = ["hollow", "changes", "comments", "problems"];
/** @type {Filter[]} */
const TYPES = ["goal", "prompt", "output"];
const PATHS_AT = 1.25;

const state = {
  /** @type {any} */ graph: null,
  /** @type {import("./tree.js").Tree} */ tree: { byId: new Map(), roots: [] },
  /** @type {any[]} */ timeline: [],
  history: new History([]),
  /** @type {number | null} */ moment: null,
   seen: -1,
  /** @type {Set<string>} */ fresh: new Set(),
   expanded: new Set(),
   folded: new Set(),
  /** @type {string | null} */ selected: null,
  /** @type {Set<string>} */ picked: new Set(),
  /** @type {string[]} */ open: [],
  chain: false,
  /** @type {Map<string, string>} */ problems: new Map(),
  /** @type {import("./comment.js").Comment[]} */ comments: [],
  /** @type {string | null} */ ghost: null,
  /** @type {Filter | null} */ filter: null,
  /** @type {Lit | null} */ lit: null,
  only: readOnly(),
  /** @type {import("./timeline.js").Turn[]} */ turns: [],
  /** @type {Record<string, {time: string, nodes: string[]}>} */ shown: {},
  /** @type {import("./timeline.js").Points} */ points: { points: [], stretches: [] },
  /** @type {import("./ink.js").Tool} */ tool: "select",
  /** @type {Map<string, number>} */
  sides: new Map(),
  resplit: true,
  /** @type {{tight: boolean | null}} */
  fold: { tight: null },
  /** @type {Arranged} */
  arranged: { order: {}, sides: {} },
  /** @type {Record<string, number>} */
  looks: {},
};

let inkFollows = () => {};
const map = createMap(world, {
  drawn: () => {
    far.draw();
    inkFollows();
  },
});
let fitted = false;
let live = { x: 0, y: 0, k: 1 };
let movedAt = 0;
/** @type {Map<string, string[]>} */
let showers = new Map();
/** @type {Set<string> | null} */
let shownNodes = null;
const far = createFar(world, map, { view: () => live, shown: () => (state.moment === null ? shownNodes : null) });
const camera = createCamera(stage, world, {
  onTap: tap,
  onGesture: () => {
    fitted = false;
    getSelection()?.removeAllRanges();
    putPeekAway();
  },
  onMove: moved,
  owns,
  drag: dragFrom,
});
addEventListener("resize", () => {
  boundZoom();
  if (state.open.length) roomFor(camera.view().k);
  if (fitted) fitAll(0);
});
const panels = createPanels({
  tree: () => state.tree,
  history: () => state.history,
  moment: () => state.moment,
  seek: (index) => {
    timeline.stop();
    seek(index, { step: true });
  },
  fly: jump,
  ping: (id) => map.ping(id),
  select: (id) => state.selected !== id && select(id),
  close: (id) => closeNode(id),
  chain: (id) => state.chain && state.selected === id,
  toggleChain: (id) => {
    if (state.selected !== id) select(id);
    setChain(!state.chain);
  },
  comments: (id) => {
    const mine = new Map(keptComments().map((k) => [k.id, k]));
    return commentsOf(id).map((n) => ({ ...n, before: mine.get(n.id)?.before, after: mine.get(n.id)?.after }));
  },
  held: (id) => heldOn(id),
  comment: (id, near) => comments.start(id, panels.commentAnchor(id) ?? near, true),
  withdraw: (commentId) => takeBack(commentId),
  resend: (commentId, to) =>
    void resendComments([commentId], to).catch((error) => notice("comment.failed", { args: [String(error?.message ?? error)] })),
  sessions: () => sessions().map((s) => s.key),
  problem: (id) => state.problems.get(id) ?? null,
  fresh: (id) => state.fresh.has(id),
  copied: () => notice("pn.copied"),
  seen: () => state.seen,
  echoes: (id) => echoesOf(id),
  dismiss: (commentId) => dismiss([commentId]),
  workspace: () => state.graph?.workspace?.root ?? null,
});
/** @type {Map<string, {before: {x: number, y: number, k: number}, after: {x: number, y: number, k: number}}>} */
const zoomed = new Map();
let relayoutQueued = false;
/** @type {{id: string, view: {x: number, y: number, k: number}} | null} */
let held = null;
/** @param {string} id */
const hold = (id) => void (held = { id, view: camera.view() });
const resized = new ResizeObserver(() => {
  if (relayoutQueued) return;
  relayoutQueued = true;
  requestAnimationFrame(() => {
    relayoutQueued = false;
    if (map.stale()) render(anchorInView(), { hold: true });
    if (held && state.open.includes(held.id) && sameView(camera.view(), held.view)) {
      keepBlock(held.id);
      held.view = camera.view();
    }
  });
});
const comments = createComments({
  sessions,
  name: (id) => state.tree.byId.get(id)?.meta.name ?? id,
  to: commentFor,
  hold: holdComment,
  drop: dropHeld,
  send: sendHeld,
});
const palette = createPalette({ tree: () => state.tree, pick: jump, commands, found, left });
const openPalette = () => (hideBubble(), putPeekAway(), palette.open());
const timeline = createTimeline({
  history: () => state.history,
  moment: () => state.moment,
  seen: () => state.seen,
  seek: (index, how) => seek(index, how),
  turns: () => state.turns,
  points: () => state.points,
  lit: chosenPoint,
  chosen: chosenPoint,
  home: toRest,
  pick: pickPoint,
  pickGroup: (points) => {
    if (state.moment !== null) seek(null);
    closePop();
    if (state.lit) dropLit();
    turnCard.showList(points);
  },
  running,
  peek: (points) => {
    /** @type {Map<string, number>} */
    const hues = new Map();
    for (const point of [...(points ?? [])].sort((a, b) => b.rank - a.rank))
      for (const id of drawnFor(pointLit(point).ids)) hues.set(id, point.session ? hueOf(point.session) : 0);
    map.outline(hues.size ? hues.keys() : null, hues);
  },
});
const turnCard = createTurnCard({
  node: (id) => {
    const node = state.tree.byId.get(id);
    return node ? { name: node.meta.name, type: node.type } : null;
  },
  turnOf: (id) => state.turns.find((one) => one.id === id) ?? null,
  floor: () => $(".dock").getBoundingClientRect().top,
  ceiling: () => topEdge(),
  running,
  beadRect: (id) => timeline.beadRect(id),
  fly: jump,
  ping: (id) => map.ping(id),
  light: (ids) => {
    if (document.querySelector(".turn-card.playing")) hideBubble();
    const turn = turnCard.turn();
    const point = cardPoint();
    if (turn && point && ids) setLit({ from: "say", turn, key: point.key, ids: new Set(ids) }, { frame: false });
    else if (point) setLit(pointLit(point), { frame: false });
  },
  ask: askTurn,
  sessions: () => sessions().map((s) => s.key),
  pick: (key) => {
    const point = state.points.points.find((p) => p.key === key);
    if (point) pickPoint(point);
  },
  closed: () => {
    const lit = state.lit;
    const point = lit?.from === "say" ? state.points.points.find((p) => p.key === lit.key) : null;
    if (point) setLit(pointLit(point), { frame: false });
    else timeline.show();
  },
});

$(".dock").append(timeline.element);
timeline.element.addEventListener("transitionend", () => turnCard.place());
timeline.element.addEventListener("section", () => turnCard.place());
new ResizeObserver(() => clearCard()).observe(/** @type {Element} */ ($(".turn-card")));

translate();
labelControls();
$('[data-ctl="find"]').dataset.key = MOD + " K";
if (savedAt) showSaved(savedAt);
boot();

/** @param {Date} at */
function showSaved(at) {
  void at;
  for (const b of document.querySelectorAll('.tools [data-tool="pen"], .tools [data-tool="text"], [data-ctl="save"], .top .edits')) /** @type {HTMLElement} */ (b).hidden = true;
}

async function boot() {
  // Labels are measured once when drawn, so the faces have to be there first.
  await Promise.all([document.fonts.load("14px Inter"), document.fonts.load("11px 'JetBrains Mono'")]).catch(() => {});
  const canvas = getCanvas();
  canvas.catch(() => {});
  try {
    if (!savedAt) await pageOpened().catch(() => {});
    const [graph, timeline, turns, points] = await Promise.all([
      getJson("api/graph"),
      getJson("api/timeline").catch(() => []),
      getJson("api/turns").catch(() => []),
      getJson("api/points").catch(() => state.points),
    ]);
    state.turns = asTurns(turns);
    state.points = asPoints(points);
    const doc = await canvas.catch(() => null);
    state.arranged = { order: doc?.order ?? {}, sides: doc?.sides ?? {} };
    state.looks = doc?.looks ?? {};
    load(graph, timeline);
    fitAll(0);
    $("#loading").classList.add("gone");
    if (!savedAt) listen();
    void ink.load(() => canvas).then(() => {
      boundZoom();
      if (fitted) fitAll(0);
    });
  } catch (error) {
    $("#loading").insertAdjacentHTML("beforeend", "<p>" + esc(String(error)) + "</p>");
  }
}

export { state, render };

/** @param {{host: string | null, session: string | null}} turn */
const keyOf = (turn) => (turn.host && turn.session ? turn.host + ":" + turn.session : null);
/** @param {any[]} turns */
const asTurns = (turns) => turns.map((turn) => ({ ...turn, session: keyOf(turn) }));
/** @param {any} points */
const asPoints = (points) => ({ ...points, points: points.points ?? [] });
/** @param {any[] | undefined} comments */
const asComments = (comments) => comments ?? [];

/** @param {any} graph @param {any[]} [events] */
export function load(graph, events = state.timeline) {
  setSessions(graph.sessions ?? []);
  setShown(graph.shown);
  state.graph = graph;
  state.timeline = events;
  state.history = new History(events);
  state.comments = asComments(graph.comments);
  state.moment = null;
  state.resplit = true;
  state.lit = null;
  turnCard.hide();
  recallSeen();
  state.tree = buildTree(graph.nodes, state.history.events, state.arranged.order);
  setProblems(graph.problems ?? []);
  if (state.selected && !state.tree.byId.has(state.selected)) state.selected = null;
  state.open = state.open.filter((id) => state.tree.byId.has(id));
  foldForSize();
  render(null);
  corner();
  timeline.refresh();
  document.title = graph.workspace?.name ? graph.workspace.name + " · Tent" : "Tent";
}

/** @param {{id: string | null, problem: string}[]} problems */
function setProblems(problems) {
  state.problems = new Map(problems.filter((p) => p.id).map((p) => [/** @type {string} */ (p.id), p.problem]));
}


/** @type {{lit: Set<string> | null, way: Set<string>, fresh: Set<string> | null, tint: Set<string> | null}} */
let drawn = { lit: null, way: new Set(), fresh: null, tint: null };

function lightNow() {
  const lit = litIds();
  /** @type {Set<string>} */
  const way = new Set();
  if (lit)
    for (const id of lit)
      for (let up = state.tree.byId.get(id)?.parent ?? null; up && !way.has(up.id); up = up.parent) way.add(up.id);
  drawn = { lit, way, fresh: freshAtRest(), tint: null };
}

/** @param {TNode} node */
function kidsOf(node) {
  if (node.type !== "goal" || (state.folded.has(node.id) && !drawn.way.has(node.id))) return [];
  const kids = [...node.goals, ...node.outputs];
  const { lit, way } = drawn;
  return lit && onlyShown() ? kids.filter((kid) => lit.has(kid.id) || way.has(kid.id)) : kids;
}

function chainGoals() {
  const node = selectedNode();
  if (!state.chain || !node) return [];
  return limitChain(node).map((link) => link.goal);
}

/** @param {TNode} goal */
function promptsOpen(goal, chained = new Set(chainGoals().map((g) => g.id))) {
  if (!goal.prompts.length) return false;
  if (chained.has(goal.id) || state.filter === "prompt" || state.expanded.has(goal.id)) return true;
  const lit = drawn.lit;
  if (lit && goal.prompts.some((p) => lit.has(p.id))) return true;
  const mine = (/** @type {string | null} */ id) => id === goal.id || goal.prompts.some((p) => p.id === id);
  return mine(state.selected) || state.open.some(mine) || [...state.picked].some(mine);
}

/** @param {TNode | null} node */
const holdsPrompts = (node) => !!node && (node.type === "prompt" || (node.type === "goal" && node.prompts.length > 0));

/** @param {TNode} node */
function hiddenUnder(node) {
  return descendants(node).filter((d) => d.type !== "prompt").length;
}

/** @param {TNode} node */
function notDrawnUnder(node) {
  if (state.folded.has(node.id) && !drawn.way.has(node.id)) return hiddenUnder(node);
  if (!onlyShown()) return 0;
  const shown = new Set(kidsOf(node).map((kid) => kid.id));
  return [...node.goals, ...node.outputs].filter((kid) => !shown.has(kid.id)).reduce((n, kid) => n + 1 + hiddenUnder(kid), 0);
}

/** @param {TNode} node @param {number} depth */
function label(node, depth, chained = new Set(chainGoals().map((g) => g.id))) {
  const m = node.meta;
  const cls = [
    node.type,
    depth === 0 ? "root" : "",
    node.type === "goal" && !node.done ? "hollow" : "",
    node.ghost ? "ghost" : "",
    state.problems.has(node.id) ? "stale" : "",
  ].join(" ");
  const isOpen = state.open.includes(node.id);
  const name = mark(node.type, depth, isOpen) + '<span class="name"' + freshSay(node.id) + ">" + esc(m.name) + "</span>" + (isOpen ? typeWord(node.type) : "") + marks(node.id);
  const gap = (/** @type {string} */ id) => '<div class="gap" data-gap="' + id + '"></div>';
  const row = (/** @type {string} */ id) => (state.open.includes(id) ? " head" : shutting === id ? " shut" : "");
  const line = '<div class="line' + row(node.id) + '">';
  if (node.type !== "goal") {
    const shown = m.files.slice(0, 1).map((p) => '<span class="path"' + (isOpen ? ' data-act="copy" data-tip="pn.copy"' : "") + ">" + esc(p) + "</span>");
    return { cls, html: line + name + shown.join("") + "</div>" + (isOpen ? gap(node.id) : "") };
  }
  const lit = drawn.lit;
  const hung = lit && onlyShown() ? node.prompts.filter((p) => lit.has(p.id)) : node.prompts;
  const open = hung.length > 0 && promptsOpen(node, chained);
  const pinned = state.expanded.has(node.id);
  const count =
    node.prompts.length
      ? '<span class="count' + (pinned ? " pin" : "") + '" data-act="prompts" data-say="' + esc(t(pinned ? "map.unpin" : "map.pin")) + '">' +
        '<span class="cn">' + node.prompts.length + "</span></span>"
      : "";
  const hidden = notDrawnUnder(node);
  const branches = node.goals.length + node.outputs.length > 0;
  const folded = state.folded.has(node.id) && !drawn.way.has(node.id);
  const fold = folded
    ? '<span class="fold" data-act="fold" data-say="' + esc(t("map.unfold", hidden)) + '"><span>+ ' + hidden + "</span></span>"
    : (branches ? '<i class="joint" data-act="fold" data-say="' + esc(t("map.fold")) + '"></i>' : '<i class="joint leaf"></i>') +
      (hidden ? '<span class="more">+' + hidden + "</span>" : "");
  const prompts = open
    ? '<div class="prompts">' +
      hung
        .map(
          (p) =>
            '<div class="p' + (p.ghost ? " ghost" : "") + row(p.id) + '" data-id="' + p.id + '">' + glyph("prompt", 14) + '<span class="pt"' + freshSay(p.id) + ">" + esc(p.meta.name) + "</span>" + (state.open.includes(p.id) ? typeWord("prompt") : "") + marks(p.id) + "</div>" +
            (state.open.includes(p.id) ? gap(p.id) : ""),
        )
        .join("") +
      "</div>"
    : "";
  return { cls, html: line + name + count + fold + "</div>" + (isOpen ? gap(node.id) : "") + prompts };
}

/** @param {string} type @param {number} depth @param {boolean} open */
function mark(type, depth, open) {
  if (open) return '<span class="mkbox">' + glyph(type, depth === 0 ? 20 : 15) + "</span>";
  return type === "output" ? '<span class="mkbox"><i class="glyph"></i></span>' : "";
}

/** @param {string} type */
const typeWord = (type) => '<span class="tw">' + esc(t("type." + type)) + "</span>";

/** @param {string} id */
const freshSay = (id) => (drawn.fresh?.has(id) ? ' data-say="' + esc(t("fresh")) + '"' : "");

const SHOWN_FACES = 3;

/** @param {Record<string, {time: string, nodes: string[]}> | undefined} shown */
function setShown(shown) {
  state.shown = shown ?? {};
  showers = new Map();
  for (const [key, one] of Object.entries(state.shown).sort((a, b) => (a[1].time < b[1].time ? 1 : -1)))
    for (const id of one.nodes) showers.set(id, [...(showers.get(id) ?? []), key]);
  shownNodes = showers.size ? new Set(showers.keys()) : null;
}

/** Each Node with each session showing it and when, so a new show can be told from one already on the page. */
const showings = () => new Set(Object.entries(state.shown).flatMap(([key, one]) => one.nodes.map((id) => id + "|" + key + "|" + one.time)));

/** @param {string} key */
const shownIds = (key) => (state.shown[key]?.nodes ?? []).filter((id) => state.tree.byId.has(id));

/** @param {string} key */
const shownSay = (key) => t("shown.tip", nameOf(key), shownIds(key).length, when(state.shown[key]?.time ?? ""));

/** @param {string} id */
function faces(id) {
  const keys = state.moment === null ? showers.get(id) ?? [] : [];
  if (!keys.length) return "";
  return (
    '<span class="shows">' +
    keys
      .slice(0, SHOWN_FACES)
      .map((key) => '<i class="sf" data-act="shown" data-shown="' + esc(key) + '" data-say="' + esc(shownSay(key)) + '">' + pet(key, { size: 16, running: running(key) }) + "</i>")
      .join("") +
    (keys.length > SHOWN_FACES ? '<span class="sf-more">+' + (keys.length - SHOWN_FACES) + "</span>" : "") +
    "</span>"
  );
}

let facing = "";
/** @type {string | null} */
let facesOf = null;

function dimFaces() {
  const only = facing || facesOf;
  for (const f of /** @type {NodeListOf<HTMLElement>} */ (world.querySelectorAll(".sf"))) {
    f.classList.toggle("dim", !!only && f.dataset.shown !== only);
    f.classList.toggle("on", !!facing && f.dataset.shown === facing);
  }
}

document.addEventListener("pointerover", (e) => {
  const key = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.(".sf"))?.dataset.shown ?? "";
  if (key === facing) return;
  facing = key;
  map.outline(key ? drawnFor(shownIds(key)) : null, key ? hueOf(key) : 0);
  dimFaces();
});

/** @param {string | null} key */
function showSession(key) {
  facesOf = key;
  timeline.showSession(key);
  dimFaces();
}

/** @param {string} key */
function lightShown(key) {
  if (state.lit?.from === "shown" && state.lit.key === key) return dropLit();
  turnCard.hide();
  setLit({ from: "shown", key, ids: new Set(shownIds(key)) });
}

/** @param {string} id */
function marks(id) {
  const present = state.moment === null;
  const n = present ? commentsOf(id).length : 0;
  const held = present ? heldOn(id).length : 0;
  const echoes = present && !n ? echoesOf(id) : [];
  const done = echoes.some((e) => e.state === "handled");
  const echo = !echoes.length
    ? ""
    : done
    ? '<span class="nm done" data-act="since" title="' + esc(t("comment.handledTip")) + '"><i class="comment-mk"></i><i class="tick"></i></span>'
    : '<span class="nm handed" data-act="comments" title="' + esc(t("delivery.delivered")) + '"><i class="comment-mk"></i></span>';
  return (
    faces(id) +
    (n ? '<span class="nm" data-act="comments" title="' + esc(t("comment.marks", n)) + '"><i class="comment-mk"></i>' + n + "</span>" : echo) +
    (held ? '<span class="nm held" data-act="held" title="' + esc(t("held.count", held)) + '"><i class="comment-mk"></i>' + held + "</span>" : "") +
    (state.problems.has(id) ? '<i class="bad" title="' + esc(t("pn.problem")) + '"></i>' : "")
  );
}


const ECHO_MS = 30 * 24 * 3600 * 1000;

/**
 * @typedef {{id: string, node: string, nodes?: string[] | null, quote: string | null, text: string, to: string | null,
 *   place?: import("./comment.js").Place | null, before?: string, after?: string, event: string | null, time: number}} Kept
 */

const keptKey = () => "tent.comments:" + (state.graph?.workspace?.root ?? "");

let kept = { key: "", list: /** @type {Kept[] | null} */ (null) };
addEventListener("storage", (e) => {
  if (e.key === kept.key) kept.list = null;
});

/** @returns {Kept[]} */
function keptComments() {
  const key = keptKey();
  if (kept.list && kept.key === key) return kept.list;
  /** @type {Kept[]} */
  let list = [];
  try {
    const read = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(read)) list = read.filter((k) => k && Date.now() - k.time < ECHO_MS);
  } catch {}
  kept = { key, list };
  return list;
}

/** @param {Kept[]} list */
function writeKept(list) {
  kept = { key: keptKey(), list };
  try {
    localStorage.setItem(kept.key, JSON.stringify(list));
  } catch {}
}

/** @param {import("./comment.js").Comment} comment */
function keepComment(comment) {
  if (!comment.id) return;
  const events = state.history.events;
  writeKept([
    ...keptComments().filter((k) => k.id !== comment.id),
    {
      id: comment.id,
      node: comment.node,
      nodes: comment.nodes ?? null,
      quote: comment.quote,
      place: comment.place ?? null,
      text: comment.text,
      to: comment.to,
      before: comment.before,
      after: comment.after,
      event: events[events.length - 1]?.id ?? null,
      time: Date.now(),
    },
  ]);
}

/** @param {string} id */
function forgetComment(id) {
  writeKept(keptComments().filter((k) => k.id !== id));
}

/** @param {{delivery?: {state: string}}} n */
const delivered = (n) => n.delivery?.state === "delivered";

/** Delivered comments on a Node; one is handled once the Node changed after it arrived. @param {string} id */
function echoesOf(id) {
  const events = state.history.events;
  return state.comments
    .filter((n) => delivered(n) && commentOn(n).includes(id))
    .map((n) => {
      const time = Date.parse(/** @type {{at?: string}} */ (n.delivery).at ?? "") || Date.now();
      let from = events.length - 1;
      while (from >= 0 && Date.parse(events[from].time) > time) from--;
      const handled = state.history.versionsOf(id).some((v) => v.index > from);
      return { ...n, event: events[from]?.id ?? null, time, state: /** @type {"handed" | "handled"} */ (handled ? "handled" : "handed") };
    });
}

/** The user has seen these delivered comments. @param {string[]} ids */
function dismiss(ids) {
  if (!ids.length) return;
  for (const id of ids) forgetComment(id);
  state.comments = state.comments.filter((n) => !ids.includes(n.id));
  commentsChanged();
  void dismissComments(ids).catch(() => {});
}

/** @param {string} id */
function openSince(id) {
  const first = echoesOf(id)
    .filter((e) => e.state === "handled" && e.event)
    .sort((a, b) => a.time - b.time)[0];
  if (!first?.event) return;
  panels.since(id, first.event, first.time);
  if (!state.open.includes(id)) openNode(id);
  else select(id);
}

/** @param {string} id */
function commentsOf(id) {
  return state.comments.filter((n) => !delivered(n) && commentOn(n).includes(id));
}

/** @param {{node: string, nodes?: string[] | null}} n */
function commentOn(n) {
  return n.nodes?.length ? n.nodes : [n.node];
}

function commentsChanged() {
  const id = state.selected;
  const el = id && state.open.includes(id) ? panels.get(id) : null;
  const wide = el?.classList.contains("has-margin");
  render(null, { hold: true });
  panels.syncComments();
  if (id && el && !wide && el.classList.contains("has-margin")) hold(id);
  panels.refresh(state.open);
  corner();
}

/** @param {string} id */
async function takeBack(id) {
  try {
    await withdraw(id);
    forgetComment(id);
    state.comments = state.comments.filter((n) => n.id !== id);
    commentsChanged();
  } catch (error) {
    notice("comment.withdrawFailed", { args: [String(/** @type {Error} */ (error).message ?? error)] });
  }
}


const heldKey = () => "tent.held:" + (state.graph?.workspace?.root ?? "");
const toKey = () => "tent.to:" + (state.graph?.workspace?.root ?? "");

/** @returns {import("./comment.js").Held[]} */
function heldComments() {
  if (savedAt) return [];
  try {
    const list = JSON.parse(localStorage.getItem(heldKey()) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** @param {import("./comment.js").Held[]} list */
function writeHeld(list) {
  try {
    if (list.length) localStorage.setItem(heldKey(), JSON.stringify(list));
    else localStorage.removeItem(heldKey());
  } catch {}
}
addEventListener("storage", (e) => {
  if (e.key === heldKey()) commentsChanged();
});

/** @param {string} id */
function heldOn(id) {
  return heldComments().filter((h) => !h.lost && commentOn(h).includes(id));
}

/** @param {string[]} ids */
function commentFor(ids) {
  const turn = state.turns.find((turn) => turn.session && ids.some((id) => touchedBy(turn.id).has(id)));
  if (turn?.session) return turn.session;
  try {
    return localStorage.getItem(toKey()) || null;
  } catch {
    return null;
  }
}

/** @param {import("./comment.js").Held} comment */
function holdComment(comment) {
  const list = heldComments();
  const at = list.findIndex((h) => h.id === comment.id);
  if (at >= 0) list[at] = comment;
  else list.push(comment);
  writeHeld(list);
  try {
    localStorage.setItem(toKey(), comment.to ?? "");
  } catch {}
  commentsChanged();
}

/** @param {string} id */
function dropHeld(id) {
  writeHeld(heldComments().filter((h) => h.id !== id));
  void dropPics(id);
  commentsChanged();
  if (pop.dataset.for === "held-lost") showLost();
}

let heldSent = 0;

async function sendHeld() {
  const list = heldComments().map((h) =>
    h.lost || commentOn(h).some((id) => !state.tree.byId.has(id) || state.tree.byId.get(id)?.ghost) ? { ...h, lost: true } : h,
  );
  const ready = list.filter((h) => !h.lost);
  let sent = 0;
  if (ready.length) {
    try {
      const bodies = await Promise.all(
        ready.map(async (h) => {
          if (h.drawn) await ink.decodePictures();
          const pic = h.drawn ? drawnPicture(h.drawn) : null;
          const kept = await readPics(h.id);
          return {
            ...(h.nodes?.length ? { nodes: h.nodes, quote: null, place: null } : { node: h.node, quote: h.quote, ...(h.place ? { place: h.place } : {}) }),
            text: h.text,
            ...(h.to ? { to: h.to } : {}),
            ...(pic ? { picture: pic.base64 } : {}),
            ...(pic?.canvasPictures.length ? { canvasPictures: pic.canvasPictures } : {}),
            ...(kept?.cut ? { placePicture: await base64(kept.cut) } : {}),
            ...(kept?.pasted.length ? { attachments: await Promise.all(kept.pasted.map(base64)) } : {}),
          };
        }),
      );
      /** @type {import("./comment.js").Comment[]} */
      const comments = await postComments(bodies);
      comments.forEach((comment, i) => {
        const h = ready[i];
        const kept = { ...comment, node: comment.node ?? h.node, nodes: comment.nodes ?? h.nodes ?? null, text: h.text, to: h.to, place: comment.place ?? h.place, before: h.before, after: h.after };
        if (kept.id && !state.comments.some((n) => n.id === kept.id)) state.comments = [...state.comments, kept];
        keepComment(kept);
        void dropPics(h.id);
      });
      sent = ready.length;
    } catch (error) {
      notice("comment.failed", { args: [String(/** @type {Error} */ (error).message ?? error)] });
    }
  }
  if (sent) {
    const bar = /** @type {HTMLElement | null} */ ($(".corner").querySelector(".held-bar:not([hidden])"));
    const r = bar?.getBoundingClientRect();
    const at = r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    for (const to of new Set(ready.flatMap((h) => (h.to ? [h.to] : [])))) flyTo(to, at);
  }
  writeHeld(sent ? list.filter((h) => h.lost) : list);
  if (sent) {
    clearTimeout(heldSent);
    heldSent = window.setTimeout(() => {
      heldSent = 0;
      renderHeld();
    }, 1600);
  }
  commentsChanged();
  return sent;
}

function renderHeld() {
  const list = heldComments();
  const n = list.filter((h) => !h.lost).length;
  const lost = list.length - n;
  const html =
    (n
      ? '<button class="txt held-n" data-held-act="walk" title="' + esc(t("held.count", n)) + '"><i class="comment-mk"></i><span class="held-num">' + n + '</span><span class="held-word">' + esc(t("held.count", n)) + "</span></button>" +
        '<button class="held-send" data-held-act="send">' + esc(t("comment.send")) + "</button>"
      : "") +
    (lost ? '<button class="txt held-lost" data-held-act="lost">' + esc(t("held.lost", lost)) + "</button>" : "") +
    (!n && !lost && heldSent ? '<span class="held-sent">' + esc(t("held.sent")) + "</span>" : "");
  let changed = false;
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".held-bar"))) {
    el.hidden = !html;
    if (el.innerHTML !== html) {
      el.innerHTML = html;
      changed = true;
    }
  }
  if (changed) fitTop();
}

function showLost() {
  const lost = heldComments().filter((h) => h.lost);
  if (!lost.length) return void closePop();
  openPop(
    "held-lost",
    esc(t("held.lost", lost.length)),
    lost
      .map(
        (h) =>
          '<div class="comment-item held"><div class="nc-head"><i class="comment-mk"></i><span>' + esc(commentOn(h).map((id) => state.tree.byId.get(id)?.meta.name ?? id).join(" · ")) +
          '</span><span class="grow"></span><button class="icon nc-x" data-held-drop="' + esc(h.id) + '" data-tip="draw.remove" aria-label="' + esc(t("draw.remove")) + '">' + icon("trash") + "</button></div>" +
          '<p class="comment-text">' + esc(h.text) + "</p></div>",
      )
      .join(""),
  );
}

document.addEventListener("click", (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  const act = /** @type {HTMLElement | null} */ (target.closest("[data-held-act]"))?.dataset.heldAct;
  if (act === "send") return void sendHeld();
  if (act === "lost") return showLost();
  if (act === "walk") {
    if (state.lit?.from !== "held") setLit({ from: "held", ids: new Set(heldComments().filter((h) => !h.lost).flatMap(commentOn)) });
    return walkLit(1);
  }
  const drop = /** @type {HTMLElement | null} */ (target.closest("[data-held-drop]"))?.dataset.heldDrop;
  if (drop) return dropHeld(drop);
  const held = /** @type {HTMLElement | null} */ (target.closest(".comment-item[data-held], .spot[data-held]"));
  const h = held && heldComments().find((x) => x.id === held.dataset.held);
  if (h) comments.edit(h, held.getBoundingClientRect(), h.drawn ? drawnPicture(h.drawn) : null);
});

/** @param {TNode} node */
function blocksOf(node) {
  if (!state.open.length) return [];
  const shown = node.type === "goal" && promptsOpen(node);
  return state.open.filter((id) => id === node.id || (shown && state.tree.byId.get(id)?.parent === node && state.tree.byId.get(id)?.type === "prompt")).map((id) => {
    const el = panels.get(id);
    resized.observe(el);
    return el;
  });
}

/** @param {string | null} [anchor] @param {{hold?: boolean, instant?: boolean}} [o] */
function render(anchor = state.selected ?? state.tree.roots[0]?.id ?? null, { hold = false, instant = false } = {}) {
  prunePicks();
  lightNow();
  const still = anchor ? stillPoint(anchor) : null;
  const before = still ? map.rectOf(still) : null;
  const chained = new Set(chainGoals().map((g) => g.id));
  const area = screenArea();
  const whole = screenArea({ card: false });
  const plan = {
    sides: state.sides,
    placed: state.arranged.sides,
    resplit: state.resplit && state.moment === null,
    half: (area.bottom - area.top) / 2,
    fold: state.fold,
    room: { w: whole.right - whole.left - 80, h: whole.bottom - whole.top - 80 },
  };
  map.render({ roots: state.tree.roots, kidsOf, label: (n, d) => label(n, d, chained), panels: blocksOf, instant, plan });
  document.body.classList.toggle("few", world.querySelectorAll(".label, .p").length <= FEW);
  if (plan.resplit) state.resplit = false;
  drawn.tint = drawn.fresh ? drawnFor(drawn.fresh) : null;
  timeline.show();
  boundZoom();
  far.changed();
  far.setMarks(farMarks());
  dimFaces();
  highlight();
  applyStirs();
  if (fitted && before && !hold) return fitAll(220);
  const after = still ? map.rectOf(still) : null;
  if (before && after && (before.x !== after.x || before.y !== after.y)) {
    const k = camera.scale();
    camera.pan(-(after.x - before.x) * k, -(after.y - before.y) * k, 220);
  }
}


const STIR_FOR = 4000;
const STIR_LOOP = 1200;
/** @type {Map<string, number>} */
const stirring = new Map();
let stirTimer = 0;

/** @param {string[]} ids */
function stir(ids) {
  const until = Date.now() + STIR_FOR;
  for (const id of ids) if (typeof id === "string") stirring.set(id, until);
  applyStirs();
}

function stirTargets() {
  /** @type {Map<Element, string>} */
  const out = new Map();
  if (state.moment !== null) return out;
  for (const id of stirring.keys()) {
    const node = state.tree.byId.get(id);
    if (!node || node.ghost) continue;
    const own = map.elementOf(id);
    const name = own?.matches(".p") ? own.querySelector(".pt") : own?.querySelector(".name");
    if (name) {
      out.set(name, id);
      continue;
    }
    let up = node.parent;
    while (up && !map.elementOf(up.id)) up = up.parent;
    const row = up ? map.elementOf(up.id) : null;
    if (!row) continue;
    const at =
      (node.type === "prompt" && up === node.parent ? row.querySelector(".count .cn") : null) ??
      row.querySelector(".fold > span, .more") ??
      row.querySelector(".name");
    if (at && !out.has(at)) out.set(at, id);
  }
  return out;
}

function applyStirs() {
  const now = Date.now();
  for (const [id, until] of stirring) if (until <= now) stirring.delete(id);
  const targets = stirTargets();
  for (const el of document.querySelectorAll(".stir")) if (!targets.has(el)) el.classList.remove("stir");
  for (const [el, id] of targets)
    if (!el.classList.contains("stir")) {
      let spread = 0;
      for (const c of id) spread = (spread * 31 + c.charCodeAt(0)) % 997;
      const ahead = (spread / 997) * STIR_LOOP;
      /** @type {HTMLElement} */ (el).style.setProperty("--stir-phase", -((performance.now() + ahead) % STIR_LOOP) + "ms");
      el.classList.add("stir");
    }
  clearTimeout(stirTimer);
  if (stirring.size) stirTimer = window.setTimeout(applyStirs, Math.max(50, Math.min(...stirring.values()) - now));
}

function farMarks() {
  /** @type {Map<string, "bad" | "comment">} */
  const out = new Map();
  const rank = { bad: 2, comment: 1 };
  /** @param {string} id @param {"bad" | "comment"} kind */
  const put = (id, kind) => {
    let node = state.tree.byId.get(id) ?? null;
    while (node && !map.has(node.id) && !map.hasLine(node.id)) node = node.parent;
    const was = node && out.get(node.id);
    if (node && (!was || rank[kind] > rank[was])) out.set(node.id, kind);
  };
  for (const id of state.problems.keys()) put(id, "bad");
  if (state.moment === null) for (const n of state.comments) if (!delivered(n)) for (const id of commentOn(n)) put(id, "comment");
  return out;
}

/** @param {string} id */
function stillPoint(id) {
  const node = state.tree.byId.get(id);
  if (!node) return null;
  const at = node.type === "prompt" ? node.parent : node;
  return at && map.has(at.id) ? at.id : null;
}

function highlight() {
  const node = boxing && !boxing.add ? null : selectedNode();
  map.highlight({
    picked: boxing?.ids ?? (state.picked.size ? state.picked : null),
    selected: node?.id ?? null,
    trail: node ? new Set([node.id, ...ancestors(node).map((a) => a.id)]) : null,
    scope: node?.type === "prompt" && !state.chain ? /** @type {TNode} */ (node.parent).id : null,
    chain: node && state.chain ? new Set(limitChain(node).flatMap((link) => link.prompts.map((p) => p.id))) : null,
    match: litMatch(),
    way: drawn.lit ? drawn.way : null,
    said: state.lit?.from === "say" ? state.lit.ids : drawn.tint,
    chosen: drawn.lit && !TYPES.includes(/** @type {any} */ (state.filter)) ? drawnFor(drawn.lit) : null,
    open: new Set(state.open),
  });
  showChain();
  timeline.follow(boxing ? null : turnsOn(selection()));
  framePicks();
  syncPeek();
}

function foldForSize() {
  state.folded.clear();
  const perDepth = [];
  for (const node of state.tree.byId.values()) if (node.type !== "prompt") perDepth[node.depth] = (perDepth[node.depth] ?? 0) + 1;
  let total = 0;
  for (let depth = 0; depth < perDepth.length; depth++) {
    total += perDepth[depth] ?? 0;
    if (total <= 160) continue;
    const at = Math.max(1, depth - 1);
    for (const node of state.tree.byId.values())
      if (node.type === "goal" && node.depth === at && (node.goals.length || node.outputs.length)) state.folded.add(node.id);
    return;
  }
}


function selectedNode() {
  return state.selected ? state.tree.byId.get(state.selected) ?? null : null;
}

/** @param {TNode} node */
function reveal(node) {
  let changed = false;
  const at = node.type === "prompt" ? /** @type {TNode} */ (node.parent) : node;
  for (const up of ancestors(at)) if (state.folded.delete(up.id)) changed = true;
  return changed;
}

/** @param {string} id @param {{focus?: boolean}} [o] */
function select(id, { focus = false } = {}) {
  if (state.ghost && state.ghost !== id) setGhost(null, id);
  const node = state.tree.byId.get(id);
  if (!node) return;
  const before = selectedNode();
  const changed = reveal(node);
  const held = pickedHold();
  state.selected = id;
  state.picked = new Set();
  if (changed || held || state.chain || holdsPrompts(before) || holdsPrompts(node)) render(id);
  else highlight();
  if (focus) {
    const r = map.rectOf(id);
    if (r) camera.show(r, screenArea(), { least: LEGIBLE });
    fitted = false;
  }
}

/** @param {string} id */
function jump(id) {
  peekAway = id;
  select(id, { focus: true });
}

function deselect() {
  if (state.ghost) setGhost(null, null);
  if (!state.selected && !state.chain && !state.picked.size) return false;
  const before = selectedNode();
  const held = pickedHold();
  state.selected = null;
  state.picked = new Set();
  const chained = state.chain;
  state.chain = false;
  if (chained || held || holdsPrompts(before)) render(null);
  else highlight();
  return true;
}

function selection() {
  return state.picked.size ? state.picked : new Set(state.selected ? [state.selected] : []);
}

/** @param {Iterable<string>} ids */
function pickNodes(ids) {
  const next = new Set([...ids].filter((id) => state.tree.byId.has(id) && !state.tree.byId.get(id)?.ghost));
  if (next.size < 2) {
    const [one] = next;
    if (one) select(one);
    else deselect();
    return;
  }
  if (state.ghost) setGhost(null, null);
  const before = selectedNode();
  const held = pickedHold();
  const chained = state.chain;
  state.selected = null;
  state.chain = false;
  state.picked = next;
  if (chained || held || pickedHold() || holdsPrompts(before)) render(null, { hold: true });
  else highlight();
}

const pickedHold = () => [...state.picked].some((id) => holdsPrompts(state.tree.byId.get(id) ?? null));

/** @param {string} id */
function togglePick(id) {
  const next = new Set(selection());
  if (!next.delete(id)) next.add(id);
  pickNodes(next);
}

/** @param {TNode} goal */
function pickBranch(goal) {
  pickNodes([goal.id, ...descendants(goal).map((d) => d.id)]);
}

function pickAll() {
  ink.pick(ink.all());
  pickNodes(map.rows().map((row) => row.id));
  syncDraw();
}

function prunePicks() {
  for (const id of state.picked) if (!state.tree.byId.has(id) || state.tree.byId.get(id)?.ghost) state.picked.delete(id);
  if (state.picked.size === 1) {
    state.selected = [...state.picked][0];
    state.picked.clear();
  }
}

/** @param {string} id */
function toggleOpen(id) {
  if (state.open.includes(id)) closeNode(id);
  else openNode(id);
}

/** @param {string} id */
async function openNode(id) {
  const node = state.tree.byId.get(id);
  if (!node) return;
  if (state.selected !== id) select(id);
  if (state.open.includes(id)) return;
  state.open.push(id);
  hideTtip();
  // The text is usually there within a few milliseconds; waiting for it measures the block once.
  const loading = panels.load(id);
  await Promise.race([loading, new Promise((r) => setTimeout(r, 180))]);
  if (!state.open.includes(id)) return;
  const before = camera.view();
  const small = before.k < READABLE;
  fitted = false;
  roomFor(small ? 1 : before.k);
  render(id, { instant: small });
  if (bringBlock(id, small ? 1 : before.k)) zoomed.set(id, { before, after: camera.view() });
  hold(id);
}

/** @param {string} id */
async function showComments(id) {
  await openNode(id);
  await panels.load(id);
  panels.showComments(id);
}

/** Caps an open card so that at zoom k it fits between the toolbars and the timeline. @param {number} k */
function roomFor(k) {
  const area = screenArea();
  world.style.setProperty("--room", Math.floor((area.bottom - area.top - EDGE * 2) / k) + "px");
}

/** @type {string | null} */
let shutting = null;

/** @param {string} id */
function closeNode(id) {
  const i = state.open.indexOf(id);
  if (i < 0) return false;
  const anchor = stillPoint(id) ?? id;
  const el = panels.get(id);
  state.open.splice(i, 1);
  panels.drop(id);
  dismiss(echoesOf(id).map((n) => n.id));
  resized.unobserve(el);
  fitted = false;
  shutting = id;
  render(anchor);
  shutting = null;
  const back = zoomed.get(id);
  zoomed.delete(id);
  if (back && sameView(camera.view(), back.after)) camera.to(back.before.x, back.before.y, back.before.k, 200);
  return true;
}

/** @param {{x: number, y: number, k: number}} a @param {{x: number, y: number, k: number}} b */
function sameView(a, b) {
  return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.k - b.k) < 1e-3;
}

/** @param {string} id */
function keepBlock(id) {
  if (!state.open.includes(id)) return;
  const back = zoomed.get(id);
  const untouched = back && sameView(camera.view(), back.after);
  if (bringBlock(id, camera.view().k) && back && untouched) back.after = camera.view();
}

/** @param {string} id @param {number} k */
function bringBlock(id, k) {
  const at = stillPoint(id);
  const row = at ? map.rectOf(at) : null;
  const block = at ? map.blockOf(at) : null;
  if (!row || !block) return false;
  const v = camera.view();
  let nx = row.x * v.k + v.x - row.x * k;
  let ny = row.y * v.k + v.y - row.y * k;
  const area = screenArea();
  const m = EDGE;
  /** @param {number} lo @param {number} hi @param {number} a0 @param {number} a1 */
  const shift = (lo, hi, a0, a1) => (hi - lo > a1 - a0 || lo < a0 ? a0 - lo : hi > a1 ? a1 - hi : 0);
  nx += shift(block.x * k + nx, (block.x + block.w) * k + nx, area.left + m, area.right - m);
  ny += shift(block.y * k + ny, (block.y + block.h) * k + ny, area.top + m, area.bottom - m);
  if (Math.abs(nx - v.x) < 1 && Math.abs(ny - v.y) < 1 && k === v.k) return false;
  camera.to(nx, ny, k, 200);
  return true;
}

const EDGE = 24;

function topEdge() {
  let top = 0;
  for (const el of document.querySelectorAll(".top .group:not([hidden]), .status > :not([hidden])")) top = Math.max(top, el.getBoundingClientRect().bottom);
  return top;
}

function screenArea({ card: withCard = true } = {}) {
  let left = 0;
  let right = innerWidth;
  if (withCard)
    for (const card of document.querySelectorAll(".turn-card:not([hidden])")) {
      const r = card.getBoundingClientRect();
      if (!r.width) continue;
      if (r.left > innerWidth - r.right) right = Math.min(right, r.left - 12);
      else left = Math.max(left, r.right + 12);
    }
  return { left, top: topEdge() + 8, right, bottom: $(".dock").getBoundingClientRect().top - 8 };
}

function wholeMap() {
  const tree = map.bounds();
  const drawn = ink.boxOf(ink.drawn().map((d) => d.item.id));
  if (!drawn) return tree;
  const x = Math.min(tree.x, drawn.x);
  const y = Math.min(tree.y, drawn.y);
  return { x, y, w: Math.max(tree.x + tree.w, drawn.x + drawn.w) - x, h: Math.max(tree.y + tree.h, drawn.y + drawn.h) - y };
}

function fitAll(ms = 260) {
  camera.fit(wholeMap(), screenArea(), { most: 1.1, ms });
  fitted = true;
}

function boundZoom() {
  camera.bound(wholeMap(), screenArea());
}

/** @param {number} factor */
function zoom(factor) {
  camera.zoomBy(factor);
  fitted = false;
}

function zoomToSelection() {
  const box = pickedBox(true);
  if (box) {
    camera.fit(box, screenArea(), { most: 1.6 });
    fitted = false;
    return;
  }
  const node = selectedNode();
  if (!node) return fitAll();
  const at = node.type === "prompt" ? /** @type {TNode} */ (node.parent) : node;
  camera.fit(map.bounds(at.id), screenArea(), { most: 1.6 });
  fitted = false;
}



function syncPeek() {
  if (!help.hidden) return putPeekAway();
  const node = state.picked.size ? null : selectedNode();
  if (peekAway !== node?.id) peekAway = null;
  const id = node && !node.ghost && node.meta.opening && !state.open.includes(node.id) && peekAway !== node.id ? node.id : null;
  if (id !== peekFor) {
    peekFor = id;
    if (!node || !id) return void tip.classList.remove("on");
    tip.innerHTML = '<div class="peek-head">' + esc(node.meta.name) + '</div><p class="peek-desc">' + esc(node.meta.opening ?? "") + "</p>";
  }
  if (!peekFor) return;
  peekUntil = performance.now() + 360;
  requestAnimationFrame(function follow() {
    placePeek();
    if (peekFor && performance.now() < peekUntil) requestAnimationFrame(follow);
  });
}

function placePeek() {
  const row = peekFor ? map.elementOf(peekFor) : null;
  if (!row) return;
  const r = row.getBoundingClientRect();
  tip.classList.toggle("on", r.height >= 12);
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const mirrored = !!row.closest(".label.left");
  const left = Math.min(Math.max(8, mirrored ? r.right - w : r.left), innerWidth - w - 8);
  const node = state.tree.byId.get(peekFor ?? "");
  const hung = node?.type === "goal" && promptsOpen(node) ? map.elementOf(node.prompts[node.prompts.length - 1].id) : null;
  const under = hung ? hung.getBoundingClientRect().bottom : r.bottom;
  const room = screenArea();
  const top = hung
    ? (r.top - 8 - h > room.top ? r.top - 8 - h : under + 8)
    : under + 8 + h < room.bottom ? under + 8 : r.top - 8 - h;
  tip.style.transform = "translate(" + left + "px," + top + "px)";
}

function putPeekAway() {
  if (!peekFor) return;
  peekAway = peekFor;
  peekFor = null;
  tip.classList.remove("on");
}


/** @param {Event} e */
function owns(e) {
  if (spaceHand && e.type !== "wheel") return false;
  if (ink.claims(e)) return true;
  const target = /** @type {HTMLElement} */ (e.target);
  if (!target.closest?.(".panel")) return false;
  if (e.type !== "wheel") return true;
  const scroller = /** @type {HTMLElement | null} */ (target.closest(".pn-scroll"));
  const dy = /** @type {WheelEvent} */ (e).deltaY;
  if (!scroller || !dy) return false;
  return dy < 0 ? scroller.scrollTop > 0 : scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1;
}

const DOUBLE_MS = 400;
/** @type {{id: string, at: number, x: number, y: number} | null} */
let lastTap = null;
/** @type {{id: string, at: number} | null} */
let lastInkTap = null;
/** @type {{id: string, at: number} | null} */
let lastBendTap = null;

stage.addEventListener(
  "pointerdown",
  (e) => {
    const last = lastTap;
    if (!last || e.button !== 0 || e.shiftKey || e.altKey || e.timeStamp - last.at > DOUBLE_MS || Math.hypot(e.clientX - last.x, e.clientY - last.y) > 6) return;
    lastTap = null;
    e.stopImmediatePropagation();
    e.preventDefault();
    toggleOpen(last.id);
    const swallow = (/** @type {Event} */ c) => c.stopPropagation();
    addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", swallow, { capture: true }), 600);
  },
  true,
);

/** @param {Element} target @param {PointerEvent} event */
function tap(target, event) {
  lastTap = null;
  const add = event.shiftKey;
  const handle = ink.handleAt(event.clientX, event.clientY);
  const bend = handle === "m" && !add ? ink.picked()[0] : null;
  const again = bend && bend === lastBendTap?.id && event.timeStamp - lastBendTap.at <= DOUBLE_MS;
  lastBendTap = bend && !again ? { id: bend, at: event.timeStamp } : null;
  if (again && ink.straightenLine()) return syncDraw();
  if (handle) return;
  const drawnAt = ink.at(event.clientX, event.clientY);
  if (drawnAt) {
    const again = !add && lastInkTap?.id === drawnAt && event.timeStamp - lastInkTap.at <= DOUBLE_MS;
    lastInkTap = again ? null : { id: drawnAt, at: event.timeStamp };
    if (again && ink.editWords(drawnAt)) return syncDraw();
    const mine = ink.picked();
    ink.pick(add ? (mine.includes(drawnAt) ? mine.filter((id) => id !== drawnAt) : [...mine, drawnAt]) : [drawnAt]);
    if (!add) deselect();
    return syncDraw();
  }
  const named = /** @type {HTMLElement | null} */ (target.closest?.(".far-name"));
  if (named?.dataset.id) {
    select(named.dataset.id, { focus: true });
    lastTap = { id: named.dataset.id, at: event.timeStamp, x: event.clientX, y: event.clientY };
    return;
  }
  const labelEl = /** @type {HTMLElement | null} */ (target.closest?.(".label"));
  if (!labelEl) {
    closePop();
    if (add) return;
    deselect();
    ink.pick([]);
    syncDraw();
    return;
  }
  const node = state.tree.byId.get(labelEl.dataset.id ?? "");
  if (!node) return;
  const act = /** @type {HTMLElement | null} */ (target.closest("[data-act]"))?.dataset.act;
  if (act === "prompts") {
    if (!state.expanded.delete(node.id)) state.expanded.add(node.id);
    fitted = false;
    return render(node.id);
  }
  if (act === "since") return openSince(node.id);
  if (act === "shown") return lightShown(/** @type {string} */ (/** @type {HTMLElement} */ (target.closest("[data-shown]")).dataset.shown));
  if (act === "comments") return void showComments(/** @type {HTMLElement | null} */ (target.closest(".p"))?.dataset.id ?? node.id);
  if (act === "held") {
    const dot = /** @type {HTMLElement} */ (target.closest("[data-act]"));
    const h = heldOn(/** @type {HTMLElement | null} */ (target.closest(".p"))?.dataset.id ?? node.id)[0];
    if (h) return comments.edit(h, dot.getBoundingClientRect(), h.drawn ? drawnPicture(h.drawn) : null);
  }
  if (act === "copy") {
    const text = /** @type {HTMLElement} */ (target.closest("[data-act]")).textContent ?? "";
    navigator.clipboard?.writeText(text).then(() => notice("pn.copied"), () => {});
    return;
  }
  if (act === "fold" && (node.goals.length || node.outputs.length)) {
    if (!state.folded.delete(node.id)) state.folded.add(node.id);
    fitted = false;
    return render(node.id);
  }
  const line = /** @type {HTMLElement | null} */ (target.closest(".p"));
  const id = line?.dataset.id ?? node.id;
  if (event.altKey && node.type === "goal" && !line) return pickBranch(node);
  if (add) return togglePick(id);
  if (ink.picked().length) {
    ink.pick([]);
    syncDraw();
  }
  lastTap = { id, at: event.timeStamp, x: event.clientX, y: event.clientY };
  if (state.selected !== id) select(id);
}


/** @param {PointerEvent} press @returns {import("./camera.js").Drag | null} */
function dragFrom(press) {
  if (state.tool !== "select" || spaceHand) return null;
  lastBendTap = null;
  getSelection()?.removeAllRanges();
  putPeekAway();
  const handle = ink.handleAt(press.clientX, press.clientY);
  if (handle) return ink.stretch(press, handle);
  const drawnAt = ink.at(press.clientX, press.clientY);
  if (drawnAt) {
    if (!ink.picked().includes(drawnAt)) {
      ink.pick(press.shiftKey ? [...ink.picked(), drawnAt] : [drawnAt]);
      if (!press.shiftKey) deselect();
    }
    syncDraw();
    return ink.grab(press);
  }
  return goalDrag(press) ?? boxFrom(press);
}

/** @param {PointerEvent} press @returns {import("./camera.js").Drag} */
function boxFrom(press) {
  const add = press.shiftKey;
  const nodesBefore = add ? [...selection()] : [];
  const inkBefore = add ? ink.picked() : [];
  const rows = map.rows();
  boxing = { ids: new Set(nodesBefore), add };
  let last = { x: press.clientX, y: press.clientY };
  let frame = 0;
  const update = () => {
    frame = 0;
    const r = { left: Math.min(press.clientX, last.x), top: Math.min(press.clientY, last.y), right: Math.max(press.clientX, last.x), bottom: Math.max(press.clientY, last.y) };
    Object.assign(marquee.style, { transform: "translate(" + r.left + "px," + r.top + "px)", width: r.right - r.left + "px", height: r.bottom - r.top + "px" });
    marquee.hidden = false;
    const v = live;
    const w = { x0: (r.left - v.x) / v.k, y0: (r.top - v.y) / v.k, x1: (r.right - v.x) / v.k, y1: (r.bottom - v.y) / v.k };
    const hits = rows.filter((row) => row.x <= w.x1 && row.x + row.w >= w.x0 && row.y <= w.y1 && row.y + row.h >= w.y0).map((row) => row.id);
    boxing = { ids: new Set([...nodesBefore, ...hits]), add };
    ink.pick(new Set([...inkBefore, ...ink.within(r)]));
    highlight();
  };
  return {
    move(e) {
      last = { x: e.clientX, y: e.clientY };
      if (!frame) frame = requestAnimationFrame(update);
    },
    end(e) {
      cancelAnimationFrame(frame);
      if (e) {
        last = { x: e.clientX, y: e.clientY };
        update();
      }
      marquee.hidden = true;
      const ids = e && boxing ? boxing.ids : null;
      boxing = null;
      if (!ids) ink.pick(inkBefore);
      syncDraw();
      if (ids) pickNodes(ids);
      else highlight();
    },
  };
}


/** @typedef {{side: number, before: string | null, after: string | null, x0: number, x1: number, y: number}} Slot */

const SLOT_GAP = 5;
const SLOT_OUT = 72;
const SLOT_LONG = 96;

const dropLine = document.createElement("div");
dropLine.className = "drop-line";
dropLine.hidden = true;
world.append(dropLine);

const arrangedTabs = typeof BroadcastChannel === "function" && !savedAt ? new BroadcastChannel("tent.arranged") : null;
arrangedTabs?.addEventListener("message", (e) => {
  if (e.data.looks) setLook(e.data.looks, false);
  else arrange(e.data, null, false);
});

/** @param {PointerEvent} press @returns {import("./camera.js").Drag | null} */
function goalDrag(press) {
  if (savedAt || state.moment !== null || press.shiftKey) return null;
  const row = /** @type {HTMLElement} */ (press.target).closest?.(".label.goal:not(.root) > .line");
  const node = row ? state.tree.byId.get(/** @type {HTMLElement} */ (row.parentElement).dataset.id ?? "") : null;
  const parent = node?.parent;
  if (!node || !parent || node.ghost) return null;
  const slots = slotsFor(node, parent);
  const carried = slots.length ? map.carry(node.id) : null;
  const up = map.items().get(parent.id);
  if (!carried || !up) return null;
  const top = parent.depth === 0;
  const mine = map.sideOf(node.id);
  /** @type {Slot | null} */
  let at = null;
  return {
    move(e) {
      const v = live;
      carried.move((e.clientX - press.clientX) / v.k, (e.clientY - press.clientY) / v.k);
      const p = { x: (e.clientX - v.x) / v.k, y: (e.clientY - v.y) / v.k };
      const side = top ? (p.x < up.x + up.w / 2 ? -1 : 1) : mine;
      let best = Infinity;
      for (const slot of slots) {
        if (slot.side !== side) continue;
        const dx = Math.max(slot.x0 - p.x, 0, p.x - slot.x1);
        const d = dx * dx + (p.y - slot.y) ** 2;
        if (d < best) {
          best = d;
          at = slot;
        }
      }
      if (!at) return;
      const h = 2 / v.k;
      Object.assign(dropLine.style, { transform: "translate(" + at.x0 + "px," + (at.y - h / 2) + "px)", width: at.x1 - at.x0 + "px", height: h + "px" });
      dropLine.style.setProperty("--k", String(v.k));
      dropLine.classList.toggle("left", at.side < 0);
      dropLine.hidden = false;
    },
    end(e) {
      dropLine.hidden = true;
      carried.drop();
      const next = e && at ? movedTo(node, parent, at) : null;
      if (next) arrangeStep(next, parent.id);
      else render(stillPoint(parent.id));
    },
  };
}

/** @param {TNode} node @param {TNode} parent @returns {Slot[]} */
function slotsFor(node, parent) {
  const items = map.items();
  const me = items.get(node.id);
  const up = items.get(parent.id);
  if (!me || !up) return [];
  const packed = me.col !== undefined;
  const others = parent.goals.flatMap((g) => {
    const it = g !== node && !g.ghost ? items.get(g.id) : undefined;
    return it && (it.col !== undefined) === packed ? [it] : [];
  });
  /** @param {import("./map.js").Item} it */
  const span = (it) => {
    const x = it.side < 0 ? it.x + it.w - it.rw : it.x;
    return [x, x + it.rw];
  };
  /** @type {Slot[]} */
  const slots = [];
  for (const side of parent.depth === 0 ? [1, -1] : [me.side]) {
    const run = others.filter((it) => it.side === side);
    if (!run.length) {
      const x0 = side > 0 ? up.x + up.w + SLOT_OUT : up.x - SLOT_OUT - SLOT_LONG;
      if (parent.depth === 0) slots.push({ side, before: null, after: null, x0, x1: x0 + SLOT_LONG, y: up.y + up.lh / 2 });
      continue;
    }
    run.forEach((it, i) => {
      const prev = run[i - 1];
      const [a0, a1] = span(it);
      if (!prev) return void slots.push({ side, before: it.id, after: null, x0: a0, x1: a1, y: it.y - it.pt - SLOT_GAP });
      const [b0, b1] = span(prev);
      if (prev.col === it.col) slots.push({ side, before: it.id, after: prev.id, x0: Math.max(a0, b0), x1: Math.min(a1, b1), y: (prev.y + prev.eh + it.y - it.pt) / 2 });
      else
        slots.push(
          { side, before: it.id, after: prev.id, x0: a0, x1: a1, y: it.y - it.pt - SLOT_GAP },
          { side, before: it.id, after: prev.id, x0: b0, x1: b1, y: prev.y + prev.eh + SLOT_GAP },
        );
    });
    const last = run[run.length - 1];
    const [l0, l1] = span(last);
    slots.push({ side, before: null, after: last.id, x0: l0, x1: l1, y: last.y + last.eh + SLOT_GAP });
  }
  return slots;
}

/** @param {TNode} node @param {TNode} parent @param {Slot} slot @returns {Arranged | null} */
function movedTo(node, parent, slot) {
  const was = parent.goals.filter((g) => !g.ghost).map((g) => g.id);
  const ids = was.filter((id) => id !== node.id);
  ids.splice(slot.before ? ids.indexOf(slot.before) : slot.after ? ids.indexOf(slot.after) + 1 : was.indexOf(node.id), 0, node.id);
  const top = parent.depth === 0;
  if (ids.every((id, i) => id === was[i]) && (!top || map.sideOf(node.id) === slot.side)) return null;
  const sides = { ...state.arranged.sides };
  if (top)
    for (const id of ids) {
      const side = id === node.id ? slot.side : state.sides.get(id);
      if (side) sides[id] = side;
    }
  return { order: { ...state.arranged.order, [parent.id]: ids }, sides };
}

/**
 * @param {Arranged} next @param {string | null} [anchor]
 * @param {boolean} [keep]
 */
function arrange(next, anchor = null, keep = true) {
  if (Object.keys(state.arranged.sides).length && !Object.keys(next.sides).length) state.resplit = true;
  state.arranged = next;
  state.tree = treeAt();
  render(anchor ? stillPoint(anchor) : undefined);
  if (!keep) return;
  ink.save();
  arrangedTabs?.postMessage(next);
}

function resetOrder() {
  arrangeStep({ order: {}, sides: {} });
}


/** @typedef {"ink" | {before: Arranged, after: Arranged, anchor: string | null} | {looks: [Record<string, number>, Record<string, number>]}} PageStep */

/** @param {PageStep} step */
function stepped(step) {
  steps.push(step);
  unsteps.length = 0;
  if (step !== "ink") ink.forgetRedo();
  syncDraw();
}

/** @param {Arranged} next @param {string | null} [anchor] */
function arrangeStep(next, anchor = null) {
  stepped({ before: state.arranged, after: next, anchor });
  arrange(next, anchor);
}

/** @param {boolean} back */
function step(back) {
  ink.commit();
  const from = back ? steps : unsteps;
  const to = back ? unsteps : steps;
  const one = from.pop();
  if (!one) return;
  to.push(one);
  if (one === "ink") void (back ? ink.undo() : ink.redo());
  else if ("looks" in one) setLook(one.looks[back ? 0 : 1]);
  else arrange(back ? one.before : one.after, one.anchor);
  syncDraw();
}


/** @param {boolean} [withInk] */
function pickedBox(withInk = false) {
  return boxOf(withInk ? ink.picked() : [], state.picked);
}

/** @param {Iterable<string>} drawn @param {Iterable<string>} ids */
function boxOf(drawn, ids) {
  /** @type {{x: number, y: number, w: number, h: number} | null} */
  let box = ink.boxOf(drawn);
  for (const id of ids) {
    let node = state.tree.byId.get(id) ?? null;
    if (node?.type === "prompt" && !map.hasLine(id)) node = node.parent;
    while (node && !map.has(node.id) && !(node.type === "prompt" && map.hasLine(node.id))) node = node.parent;
    const r = node ? map.rectOf(node.id) : null;
    if (r) box = box ? union(box, r) : r;
  }
  return box;
}

const chosenNodes = () => (state.picked.size ? [...state.picked] : state.selected ? [state.selected] : []);

function framePicks() {
  const ids = chosenNodes();
  const n = ids.length;
  const drawn = ink.picked().length > 0;
  const style = drawn && ink.pickedHasStyle();
  const hasPickBar = (n > 0 || drawn) && !boxing && !drawing();
  if (!hasPickBar || !help.hidden) {
    if (!pickBar.hidden) {
      pickBar.hidden = true;
      fitTop();
    }
    pickBar.dataset.key = "";
    return renderLitBar(hasPickBar);
  }
  const only = state.lit?.from === "pick";
  const one = n === 1 ? state.tree.byId.get(ids[0]) ?? null : null;
  const noting = !savedAt && state.moment === null && !one?.ghost;
  const what = one ? one.meta.name : n ? t("pick.count", n) : "";
  const asking = askable();
  const key = what + "|" + drawn + "|" + style + "|" + only + "|" + noting + "|" + (asking?.id ?? "");
  if (pickBar.dataset.key !== key) {
    pickBar.dataset.key = key;
    const comment = noting ? '<button class="txt" data-pick="comment"><i class="comment-mk"></i>' + esc(t("comment.add")) + "<kbd>A</kbd></button>" : "";
    const edits =
      '<span class="pk-edits">' +
      '<button class="tool" data-pick="dup" data-tip="draw.duplicate" data-key="' + MOD + ' D" aria-label="' + esc(t("draw.duplicate")) + '">' + icon("copy") + "</button>" +
      '<button class="tool" data-pick="del" data-tip="draw.remove" data-key="Del" aria-label="' + esc(t("draw.remove")) + '">' + icon("trash") + "</button></span>";
    const parts = n
      ? [
          '<span class="pk-n' + (one ? " pk-name" : "") + '">' + esc(what) + "</span>",
          comment,
          '<button class="txt' + (only ? " on" : "") + '" data-pick="only">' + esc(t("lit.only")) + "</button>",
          '<button class="txt" data-pick="zoom">' + esc(t("help.focus")) + "<kbd>Shift 2</kbd></button>",
          drawn ? edits : "",
        ]
      : [
          style ? '<span class="inks">' + ["ink", "orange", "blue"].map((c) => '<button class="swatch" data-pick="ink" data-ink="' + c + '" data-tip="draw.' + c + '"><i></i></button>').join("") + "</span>" : "",
          style ? '<span class="weights">' + ["thin", "regular", "bold"].map((w, i) => '<button class="weight" data-pick="weight" data-weight="' + i + '" data-tip="draw.' + w + '"><i></i></button>').join("") + "</span>" : "",
          edits,
          comment,
          asking ? '<button class="txt" data-pick="ask">' + esc(t("draw.ask")) + "</button>" : "",
        ];
    pickBar.innerHTML =
      parts.filter(Boolean).join('<span class="sep"></span>') +
      '<button class="tool pk-clear" data-pick="clear" data-tip="pick.clear" aria-label="' + esc(t("pick.clear")) + '">' + icon("close") + "</button>";
  }
  if (style && !n) {
    const look = ink.pickedLook();
    for (const b of pickBar.querySelectorAll("[data-ink]")) b.classList.toggle("on", /** @type {HTMLElement} */ (b).dataset.ink === look.ink);
    for (const b of pickBar.querySelectorAll("[data-weight]")) b.classList.toggle("on", /** @type {HTMLElement} */ (b).dataset.weight === String(look.weight));
  }
  if (pickBar.hidden) {
    pickBar.hidden = false;
    fitTop();
  }
  renderLitBar(hasPickBar);
}

pickBar.addEventListener("click", (e) => {
  const el = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-pick]"));
  const act = el?.dataset.pick;
  e.stopPropagation();
  if (act === "ink") return void (ink.restyle({ ink: /** @type {import("./ink.js").Ink} */ (el?.dataset.ink) }) && syncDraw());
  if (act === "weight") return void (ink.restyle({ weight: /** @type {import("./ink.js").Weight} */ (Number(el?.dataset.weight)) }) && syncDraw());
  if (act === "dup") return void (ink.duplicate() && syncDraw());
  if (act === "del") return void (ink.removePicked() && syncDraw());
  if (act === "ask") return askGoal();
  if (act === "comment") commentPicked();
  else if (act === "zoom") zoomToSelection();
  else if (act === "only") {
    if (state.lit?.from === "pick") return dropLit();
    setLit({ from: "pick", ids: new Set(chosenNodes()) });
  } else if (act === "clear") {
    ink.pick([]);
    deselect();
    syncDraw();
  }
});

/** @param {{x0: number, y0: number, x1: number, y1: number}[]} drawn */
function pickedArea(drawn) {
  const rects = [
    ...chosenNodes().flatMap((id) => {
      const el = map.elementOf(id);
      return el ? [el.getBoundingClientRect()] : [];
    }),
    ...drawn.map((b) => {
      const s = camera.toScreen({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
      return new DOMRect(s.left, s.top, s.right - s.left, s.bottom - s.top);
    }),
  ];
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  return new DOMRect(left, top, Math.max(...rects.map((r) => r.right)) - left, Math.max(...rects.map((r) => r.bottom)) - top);
}

async function commentPicked() {
  if (savedAt || state.moment !== null) return;
  const drawn = ink.pickedBoxes();
  const near = pickedArea(drawn) ?? (pickBar.hidden ? new DOMRect(innerWidth / 2, innerHeight / 3, 0, 0) : pickBar.getBoundingClientRect());
  if (!drawn.length) {
    const ids = chosenNodes();
    if (ids.length === 1) return void comments.start(ids[0], near);
    return comments.startMany(inMapOrder(new Set(ids)), near);
  }
  const chosen = state.picked.size ? [...state.picked] : state.selected ? [state.selected] : [];
  const on = new Set(chosen.length ? chosen : drawn.map((b) => nearestAny((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2)).filter((id) => id !== null));
  const spec = { ink: ink.picked(), nodes: chosen };
  await ink.decodePictures();
  const pic = drawnPicture(spec);
  if (!on.size || !pic) return;
  comments.startDrawn(inMapOrder(on), near, pic, spec);
}

/** @param {{ink: string[], nodes: string[]}} spec */
function drawnPicture(spec) {
  let box = boxOf(spec.ink, spec.nodes);
  if (!box) return null;
  for (let grown = true; grown; ) {
    grown = false;
    for (const r of map.rows()) {
      const b = box;
      const meets = r.x < b.x + b.w && r.x + r.w > b.x && r.y < b.y + b.h && r.y + r.h > b.y;
      if (meets && (r.x < b.x || r.y < b.y || r.x + r.w > b.x + b.w || r.y + r.h > b.y + b.h)) {
        box = union(b, r);
        grown = true;
      }
    }
  }
  const drawn = ink.drawn();
  const selected = new Set(spec.ink);
  const canvasPictures = [...new Set(drawn.flatMap(({ item }) =>
    item.type === "picture" && selected.has(item.id) ? [item.file] : [],
  ))];
  return { ...picture({ box, items: map.items(), drawn, view: live }), canvasPictures };
}

/** @param {number} x @param {number} y */
function nearestAny(x, y) {
  let best = null;
  let least = Infinity;
  for (const r of map.rows()) {
    const d = Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h));
    if (d >= least || !r.id) continue;
    least = d;
    best = r.id;
  }
  return best;
}

/** @param {Set<string>} ids */
function turnsOn(ids) {
  if (!ids.size) return null;
  return new Set(state.turns.filter((turn) => [...ids].some((id) => touchedBy(turn.id).has(id))).map((turn) => turn.id));
}

let touchedCache = { turns: /** @type {any[] | null} */ (null), last: -1, map: /** @type {Map<string, Set<string>>} */ (new Map()) };

/** @param {string} id */
function touchedBy(id) {
  if (touchedCache.turns !== state.turns || touchedCache.last !== state.history.last) touchedCache = { turns: state.turns, last: state.history.last, map: new Map() };
  let ids = touchedCache.map.get(id);
  if (ids) return ids;
  ids = new Set();
  const turn = state.turns.find((one) => one.id === id);
  if (turn) {
    for (const f of turn.files) for (const n of f.nodes) ids.add(n);
    const events = new Set(turn.events);
    for (const event of state.history.events) if (events.has(event.id)) for (const change of event.changes) if (change.id) ids.add(change.id);
  }
  touchedCache.map.set(id, ids);
  return ids;
}

stage.addEventListener("pointermove", (e) => {
  if (e.buttons) return;
  const el = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.(".label"));
  map.hover(el?.dataset.id ?? null);
  const id = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.(".p, .label"))?.dataset.id;
  if (id && id === peekAway && id === state.selected) {
    peekAway = null;
    syncPeek();
  }
});
stage.addEventListener("pointerleave", () => map.hover(null));

document.addEventListener("click", (e) => {
  const control = /** @type {HTMLElement} */ (e.target).closest?.("button, a");
  if (control && e.detail) /** @type {HTMLElement} */ (control).blur();
});

// Ctrl + wheel outside the map would zoom the browser page instead.
document.addEventListener("wheel", (e) => e.ctrlKey && e.preventDefault(), { passive: false });


document.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  const typing = /** @type {HTMLElement} */ (e.target).closest?.("input, textarea, [contenteditable]");
  if (e.key === "Escape") {
    if (!typing) back();
    return;
  }
  if (typing) return;
  const button = /** @type {HTMLElement} */ (e.target).closest?.("button, a");
  if (button && (e.key === "Enter" || (e.key === " " && button.matches(":focus-visible")))) return;
  if (e.key === " " && !e.altKey && !e.metaKey) {
    e.preventDefault();
    return setSpaceHand(true);
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    return openPalette();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
    e.preventDefault();
    return pickAll();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && ink.picked().length) {
    e.preventDefault();
    if (ink.duplicate()) syncDraw();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
    e.preventDefault();
    return step(!(e.key.toLowerCase() === "y" || e.shiftKey));
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/** @type {HTMLElement} */ (e.target).closest?.(".tl-track") && /^Arrow(Left|Right)$|^Home$/.test(e.key)) return;
  if (e.shiftKey && e.code === "KeyH") return setInkHidden(!ink.hidden());
  if (e.shiftKey && e.code === "KeyP") return togglePrompts();
  if ((e.key === "Delete" || e.key === "Backspace") && ink.removePicked()) return syncDraw();
  if (e.key === "," || e.key === ".") return timeline.step(e.key === "," ? -1 : 1);
  if (e.key === "k" || e.key === "K") return timeline.toggle();
  if (e.key === "End") return toRest();
  if (e.shiftKey && e.code === "Digit1") return fitAll();
  if (e.shiftKey && e.code === "Digit2") return zoomToSelection();
  if (e.shiftKey && e.code === "Digit0") return zoom(1 / camera.scale());
  if (!e.shiftKey && /^(Digit|Numpad)[123]$/.test(e.code)) {
    const type = TYPES[Number(e.code.slice(-1)) - 1];
    return setFilter(state.filter === type ? null : type);
  }
  const key = e.key;
  if (!savedAt && (key === "p" || key === "s")) {
    if (e.repeat) return;
    const group = key === "p" ? "pen" : "shape";
    const choices = INK_GROUPS[group];
    const current = choices.findIndex((choice) => choice === ink.kind());
    return setKind(state.tool === "pen" && current >= 0
      ? choices[(current + 1) % choices.length]
      : ink.choice(group));
  }
  if (key === "l" && !savedAt) return setKind("arrow");
  if (key === "e" && !savedAt) return setKind("eraser");
  const tool = TOOL_KEYS[key];
  if (tool) return setTool(tool);
  if (key === "/") {
    e.preventDefault();
    openPalette();
  } else if (key === "?") {
    // The key must not land in the filter it opens.
    e.preventDefault();
    toggleHelp();
  } else if (key.startsWith("Arrow")) {
    e.preventDefault();
    if (ink.picked().length && !chosenNodes().length) {
      const by = (e.shiftKey ? 10 : 1) / live.k;
      const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[key] ?? [0, 0];
      if (ink.nudge(dx, dy)) syncDraw();
      return;
    }
    walk(key);
  } else if (key === "Enter") {
    if (state.selected) toggleOpen(state.selected);
  } else if (key === "f") toggleFold();
  else if (key === "c") setChain(!state.chain);
  else if (key === "o") setOnly(!state.only);
  else if (key === "n" || key === "N") walkLit(e.shiftKey ? -1 : 1);
  else if (key === "a") {
    // The key must not land in the box it opens.
    e.preventDefault();
    commentHere();
  } else if (key === "+" || key === "=") zoom(1.25);
  else if (key === "-") zoom(0.8);
});

document.addEventListener("keyup", (e) => {
  if (e.key !== " " || !spaceHand) return;
  e.preventDefault();
  setSpaceHand(false);
});
addEventListener("blur", () => setSpaceHand(false));

/** @param {boolean} on */
function setSpaceHand(on) {
  if (on === spaceHand) return;
  spaceHand = on;
  ink.setHand(on);
  settleCursor();
}

let pointerAt = { x: -1, y: -1 };
addEventListener("pointermove", (e) => (pointerAt = { x: e.clientX, y: e.clientY }), { passive: true });


document.addEventListener("contextmenu", (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  if (target.closest?.(".cmenu")) return;
  closeMenu();
  if (target.closest?.("input, textarea, [contenteditable]")) return;
  const robot =
    /** @type {HTMLElement | null} */ (target.closest?.(".bots [data-session]"))?.dataset.session ??
    /** @type {HTMLElement | null} */ (target.closest?.('#pop .rs-item[data-row^="session:"]'))?.dataset.row?.slice(ROW.length);
  /** @type {((more?: any) => import("./menu.js").Entry[][]) | null} */
  let menu = null;
  if (robot) menu = sessionMenu(robot);
  else if (stage.contains(target) && !target.closest(".panel")) menu = mapMenu(target, e.clientX, e.clientY);
  if (!menu) return;
  e.preventDefault();
  putPeekAway();
  timeline.unpeek();
  openMenu(e.clientX, e.clientY, menu());
});

/** @param {Element} target @param {number} x @param {number} y */
function mapMenu(target, x, y) {
  const drawnAt = ink.at(x, y);
  if (drawnAt) return drawnMenu(drawnAt);
  const named = /** @type {HTMLElement | null} */ (target.closest(".far-name"))?.dataset.id;
  const label = /** @type {HTMLElement | null} */ (target.closest(".label"));
  const id = named ?? /** @type {HTMLElement | null} */ (target.closest(".p"))?.dataset.id ?? label?.dataset.id;
  if (id && state.tree.byId.has(id)) return nodeMenu(id);
  return () => [
    [
      { label: t("menu.paste"), keys: MOD + " V", disabled: !!savedAt || !keptClip(), run: () => pasteAt(x, y) },
      { label: t("help.all"), keys: MOD + " A", run: pickAll },
      { label: t("help.fit"), keys: "Shift 1", run: () => fitAll() },
    ],
  ];
}

/** @param {string} id */
function drawnMenu(id) {
  if (!ink.picked().includes(id)) {
    ink.pick([id]);
    deselect();
    syncDraw();
  }
  const fixed = !!savedAt;
  return () => [
    askable() ? [{ label: t("draw.ask"), run: askGoal }] : [],
    [
      { label: t("menu.cut"), keys: MOD + " X", disabled: fixed, run: () => copyByMenu(true) },
      { label: t("menu.copy"), keys: MOD + " C", run: () => copyByMenu(false) },
      { label: t("draw.duplicate"), keys: MOD + " D", disabled: fixed, run: () => void (ink.duplicate() && syncDraw()) },
      { label: t("draw.remove"), keys: "Del", disabled: fixed, run: () => void (ink.removePicked() && syncDraw()) },
    ],
  ];
}

let copied = false;

/** @param {boolean} cut */
function copyByMenu(cut) {
  copied = false;
  try {
    document.execCommand(cut ? "cut" : "copy");
  } catch {}
  if (copied) return;
  const clip = cut ? ink.cut() : ink.copy();
  if (!clip) return;
  try {
    localStorage.setItem(CLIP_KEY, JSON.stringify(clip));
  } catch {}
  if (cut) syncDraw();
}

/** @param {number} x @param {number} y */
function pasteAt(x, y) {
  const clip = keptClip();
  if (savedAt || !clip) return;
  pasteClip(clip, [(x - live.x) / live.k, (y - live.y) / live.k]);
}

/** @param {string} id */
function nodeMenu(id) {
  const many = state.picked.size > 1 && state.picked.has(id);
  // Selecting a goal unfolds its prompts and moves the tree, so the menu only marks its Node
  // and selects it when an entry runs.
  const aim = !many && state.selected !== id;
  if (aim) aimAt(id);
  /** @param {import("./menu.js").Entry[][]} groups */
  const aimed = (groups) =>
    aim ? groups.map((g) => g.map((entry) => ({ ...entry, run: () => (select(id), entry.run()) }))) : groups;
  const node = /** @type {TNode} */ (state.tree.byId.get(id));
  const ids = many ? inMapOrder(state.picked) : [id];
  const noting = state.moment === null && !savedAt && !node.ghost;
  const only = {
    label: t("lit.only"),
    run: () => (state.lit?.from === "pick" ? dropLit() : setLit({ from: "pick", ids: new Set(chosenNodes()) })),
  };
  const focus = { label: t("help.focus"), keys: "Shift 2", run: zoomToSelection };
  const copy = savedAt ? [] : [{ label: t("pn.copy"), run: () => void copyPaths(ids) }];
  if (many) return () => [noting ? [{ label: t("pal.comment"), keys: "A", run: commentPicked }] : [], [only, focus], copy];
  if (!savedAt)
    void panels.filesOf(id).then((files) => {
      if (files && (aiming === id || state.selected === id)) updateMenu(aimed(groups(files)));
    });
  /** @param {{path: string | null, entries: import("./panel.js").Entry[]} | null} [files] */
  const groups = (files) => {
    const open = state.open.includes(id);
    const goal = node.type === "goal" ? node : null;
    const branches = !!goal && goal.goals.length + goal.outputs.length > 0;
    /** @type {import("./menu.js").Entry[]} */
    const look = [{ label: t("pn.history"), run: () => void showHistory(id) }];
    if (open && panels.canDiff(id)) look.push({ label: t("pal.diff"), run: () => void panels.toggleDiff(id) });
    if (files?.path) look.push({ label: t("card.edit"), run: () => openWithSystem(/** @type {string} */ (files.path)) });
    for (const entry of files?.entries ?? []) {
      if (entry.missing || entry.kind === "pattern") continue;
      const shows = !!entry.url && viewable(entry.mediaType ?? "");
      look.push({ label: entry.name, hint: shows ? "" : t(entry.kind === "dir" ? "file.folder" : "file.system"), run: () => panels.openEntry(id, entry) });
    }
    /** @type {import("./menu.js").Entry[]} */
    const map = [{ label: t("help.chain"), keys: "C", run: () => setChain(!state.chain) }, only, focus];
    if (goal) {
      map.push({ label: t("pal.branch"), keys: t("menu.altClick"), run: () => pickBranch(goal) });
      if (branches) map.push({ label: state.folded.has(id) ? t("map.unfold", notDrawnUnder(goal)) : t("map.fold"), keys: "F", run: toggleFold });
      if (goal.prompts.length) map.push({ label: t(state.expanded.has(id) ? "map.unpin" : "map.pin"), run: togglePrompts });
    }
    return aimed([
      [...(noting ? [{ label: t("pal.comment"), keys: "A", run: () => void commentHere() }] : []), { label: t(open ? "pal.close" : "pal.open"), keys: "Enter", run: () => toggleOpen(id) }],
      look,
      map,
      copy,
    ]);
  };
  return groups;
}

/** @type {string | null} */
let aiming = null;

/** @param {string | null} id */
function aimAt(id) {
  if (aiming) map.elementOf(aiming)?.classList.remove("aimed");
  aiming = id;
  if (id) map.elementOf(id)?.classList.add("aimed");
}
onMenuClose(() => aimAt(null));

/** @param {string} id */
async function showHistory(id) {
  if (!state.open.includes(id)) await openNode(id);
  await panels.load(id);
  panels.showVersions(id);
}

/** @param {string[]} ids */
async function copyPaths(ids) {
  const root = state.graph?.workspace?.root ?? "";
  const sep = root.includes("\\") ? "\\" : "/";
  const found = await Promise.all(ids.map((id) => panels.filesOf(id)));
  const text = found
    .flatMap((f) => (f?.path ? [root.replace(/[\\/]+$/, "") + sep + f.path.split("/").join(sep)] : []))
    .join("\n");
  if (text) navigator.clipboard?.writeText(text).then(() => notice("pn.copied"), () => {});
}

/** @param {string} id */
function sessionMenu(id) {
  if (!sessionOf(id)) return null;
  return () => [
    [
      {
        label: nameOf(id),
        lead: pet(id, { size: 18, running: running(id) }),
        run: () => {
          const key = ROW + id;
          if (!rosterOpen()) openRoster(key);
          else if (pop.dataset.open !== key) openRow(key);
        },
      },
      ...(savedAt ? [] : [{ label: t("session.look"), run: () => giveLook(id) }]),
      ...(savedAt ? [] : [{ label: t("session.remove"), run: () => forgetSession(id) }]),
    ],
  ];
}

function askable() {
  const ids = ink.picked();
  if (ids.length !== 1 || chosenNodes().length || savedAt || state.moment !== null) return null;
  const item = ink.drawn().find((d) => d.item.id === ids[0])?.item;
  return item?.type === "text" && item.text.trim() ? item : null;
}

function askGoal() {
  const item = askable();
  if (!item || item.type !== "text") return;
  let node = item.node ? state.tree.byId.get(item.node) ?? null : null;
  if (node && node.type !== "goal") node = node.parent;
  if (!node || node.ghost) node = state.tree.roots[0] ?? null;
  if (!node) return;
  const near = pickBar.hidden ? new DOMRect(innerWidth / 2, innerHeight / 3, 0, 0) : pickBar.getBoundingClientRect();
  comments.ask(node.id, near, t("draw.askText", item.text.trim()));
}


const INK_TYPE = "application/x-tent-ink";
const CLIP_KEY = "tent.clip";

/** @param {EventTarget | null} target */
function wordsHaveIt(target) {
  if (/** @type {HTMLElement} */ (target).closest?.("input, textarea, [contenteditable]")) return true;
  const sel = getSelection();
  return !!sel && !sel.isCollapsed && !!sel.toString();
}

function pointerOnMap() {
  const el = document.elementFromPoint(pointerAt.x, pointerAt.y);
  if (!el || !stage.contains(el)) return null;
  return [(pointerAt.x - live.x) / live.k, (pointerAt.y - live.y) / live.k];
}

/** @param {ClipboardEvent} e @param {boolean} cut */
function copyDrawn(e, cut) {
  if (wordsHaveIt(e.target) || !ink.picked().length || !e.clipboardData) return;
  const clip = cut ? ink.cut() : ink.copy();
  if (!clip) return;
  copied = true;
  e.preventDefault();
  const json = JSON.stringify(clip);
  e.clipboardData.setData(INK_TYPE, json);
  e.clipboardData.setData("text/plain", clip.items.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n"));
  try {
    localStorage.setItem(CLIP_KEY, json);
  } catch {}
  if (cut) syncDraw();
}
document.addEventListener("copy", (e) => copyDrawn(e, false));
document.addEventListener("cut", (e) => copyDrawn(e, true));

/** @param {string | null | undefined} raw @returns {import("./ink.js").Clip | null} */
function clipOf(raw) {
  try {
    const clip = raw ? JSON.parse(raw) : null;
    return Array.isArray(clip?.items) && clip.items.length ? clip : null;
  } catch {
    return null;
  }
}

function keptClip() {
  try {
    return clipOf(localStorage.getItem(CLIP_KEY));
  } catch {
    return null;
  }
}

/** @param {DataTransfer | null} data */
function pasteDrawn(data) {
  if (savedAt) return false;
  const clip = clipOf(data?.getData(INK_TYPE));
  const text = clip ? "" : (data?.getData("text/plain") ?? "").replace(/\s+$/, "");
  const kept = clip || text.trim() ? null : keptClip();
  if (!clip && !kept && !text.trim()) return false;
  const to = pointerOnMap();
  if (text.trim())
    selectPasted(() => ink.addText(text, to ?? [(innerWidth / 2 - live.x) / live.k, (innerHeight / 2 - live.y) / live.k]));
  else pasteClip(/** @type {import("./ink.js").Clip} */ (clip ?? kept), to);
  return true;
}

/** @param {() => boolean} place */
function selectPasted(place) {
  if (drawing()) setTool("select");
  if (ink.hidden()) setInkHidden(false);
  if (!place()) return;
  deselect();
  syncDraw();
}

/** @param {import("./ink.js").Clip} clip @param {number[] | null} to */
function pasteClip(clip, to) {
  const files = new Set(clip.items.flatMap((item) => item.type === "picture" ? [item.file] : []));
  if (!files.size) return selectPasted(() => ink.paste(clip, to));
  void Promise.all([...files].map(async (file) => {
    const src = clip.pictures?.[file];
    if (!src) {
      await getCanvasPicture(file);
      return /** @type {const} */ ([file, file]);
    }
    const local = await putCanvasPicture(src.slice(src.indexOf(",") + 1));
    return /** @type {const} */ ([file, local]);
  })).then((names) => {
    const local = new Map(names);
    const items = clip.items.map((item) => item.type === "picture" ? { ...item, file: local.get(item.file) ?? item.file } : item);
    selectPasted(() => ink.paste({ items }, to));
  }).catch(() => notice("comment.pics"));
}

/** @param {File[]} files @param {number[]} at */
async function takeCanvasPictures(files, at) {
  const zoom = live.k;
  const area = screenArea({ card: false });
  const placed = await Promise.allSettled(files.map(async (blob) => {
    if (!acceptsPicture(blob)) throw new Error("Unsupported picture");
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    bitmap.close();
    const heightOnScreen = Math.max(1, area.bottom - area.top);
    const fit = Math.min(1, innerWidth / (2 * zoom * width), heightOnScreen / (2 * zoom * height));
    const data = await base64(blob);
    const file = await putCanvasPicture(data);
    return { file, src: "data:" + blob.type + ";base64," + data, w: width * fit, h: height * fit };
  }));
  const pictures = placed.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  if (pictures.length) selectPasted(() => ink.addPictures(pictures, at));
  if (pictures.length < files.length) notice("comment.pics");
}

document.addEventListener("paste", (e) => {
  if (e.defaultPrevented || savedAt || /** @type {HTMLElement} */ (e.target).closest?.("input, textarea, [contenteditable]")) return;
  const pictures = [...(e.clipboardData?.files ?? [])].filter((file) => file.type.startsWith("image/"));
  if (pictures.length) {
    e.preventDefault();
    const center = pointerOnMap() ?? [(innerWidth / 2 - live.x) / live.k, (innerHeight / 2 - live.y) / live.k];
    return void takeCanvasPictures(pictures, center);
  }
  if (pasteDrawn(e.clipboardData)) e.preventDefault();
});
stage.addEventListener("dragover", (event) => {
  if (!savedAt && event.dataTransfer?.types.includes("Files")) event.preventDefault();
});
stage.addEventListener("drop", (event) => {
  if (event.defaultPrevented || savedAt) return;
  const files = [...(event.dataTransfer?.files ?? [])];
  if (!files.length) return;
  event.preventDefault();
  void takeCanvasPictures(files, [(event.clientX - live.x) / live.k, (event.clientY - live.y) / live.k]);
});
let settling = 0;
/** @type {{el: HTMLElement, was: string} | null} */
let nudged = null;

/**
 * Chrome ignores cursor changes while the map moves under a stationary pointer.
 * After a still frame, a one-frame dummy cursor URL forces it to recalculate.
 */
function settleCursor() {
  const run = ++settling;
  let since = performance.now();
  const check = () => {
    if (run !== settling) return;
    const now = performance.now();
    if (movedAt >= since) {
      since = now;
      return requestAnimationFrame(check);
    }
    unnudge();
    const el = /** @type {HTMLElement | null} */ (document.elementFromPoint(pointerAt.x, pointerAt.y));
    if (!el?.style) return;
    nudged = { el, was: el.style.cursor };
    el.style.cursor = 'url("data:,"), ' + getComputedStyle(el).cursor;
    requestAnimationFrame(unnudge);
  };
  requestAnimationFrame(check);
}

function unnudge() {
  if (!nudged) return;
  nudged.el.style.cursor = nudged.was;
  nudged = null;
}

function toggleFold() {
  const node = selectedNode();
  if (node?.type !== "goal" || !(node.goals.length || node.outputs.length)) return;
  if (!state.folded.delete(node.id)) state.folded.add(node.id);
  fitted = false;
  render(node.id);
}

function togglePrompts() {
  const node = selectedNode();
  const goal = node?.type === "prompt" ? node.parent : node?.type === "goal" ? node : null;
  if (!goal?.prompts.length) return;
  if (state.expanded.has(goal.id)) state.expanded.delete(goal.id);
  else state.expanded.add(goal.id);
  fitted = false;
  render(goal.id);
}

/** @param {string} key */
function walk(key) {
  const node = selectedNode();
  const tree = state.tree;
  if (!node) {
    const root = tree.roots[0];
    if (root) select(root.id);
    return;
  }
  const side = (/** @type {TNode} */ n) => map.sideOf(n.type === "prompt" ? /** @type {TNode} */ (n.parent).id : n.id);
  /** @type {TNode | null | undefined} */
  let next = null;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const way = key === "ArrowRight" ? 1 : -1;
    if (node.parent && way !== side(node)) next = node.parent;
    else {
      if (node.type !== "goal") return;
      if (state.folded.delete(node.id)) render(node.id);
      const kids = node.parent ? kidsOf(node) : kidsOf(node).filter((kid) => side(kid) === way);
      next = (way === side(node) && promptsOpen(node) ? node.prompts[0] : null) ?? kids[0];
    }
  } else {
    const list = node.type === "prompt"
      ? /** @type {TNode} */ (node.parent).prompts
      : node.parent ? kidsOf(node.parent).filter((kid) => !!node.parent?.parent || side(kid) === side(node)) : tree.roots;
    next = list[list.indexOf(node) + (key === "ArrowDown" ? 1 : -1)];
  }
  if (!next) return;
  select(next.id);
  const r = map.rectOf(next.id);
  if (r) camera.show(r, screenArea());
  fitted = false;
}

async function commentHere() {
  if (savedAt || comments.fromSelection() || comments.fromViewer()) return;
  const drawn = state.tool === "pen" ? ink.sincePen() : [];
  if (drawn.length) {
    setTool("select");
    ink.pick(drawn);
    syncDraw();
    return commentPicked();
  }
  if (state.picked.size || ink.picked().length) return commentPicked();
  const node = selectedNode();
  if (!node || node.ghost || state.moment !== null) return;
  if (!state.open.includes(node.id)) {
    await openNode(node.id);
    // Let the block finish unfolding before the composer opens beside it.
    await new Promise((r) => setTimeout(r, 240));
  }
  const near = panels.commentAnchor(node.id);
  if (near) comments.start(node.id, near, true);
}

function back() {
  if (closeZoomMenu()) return;
  if (closeKindMenu()) return;
  if (comments.cancel()) return;
  if (comments.unpoint()) return;
  if (backViewer()) return;
  if (closeHelp()) return;
  if (palette.close()) return;
  if (closePop()) return;
  if (turnCard.hide()) return;
  if (state.tool !== "select") return setTool("select");
  if (ink.picked().length) {
    ink.pick([]);
    return syncDraw();
  }
  if (state.picked.size) return void deselect();
  if (state.selected && state.open.includes(state.selected) && closeNode(state.selected)) return;
  if (state.chain) return setChain(false);
  if (deselect()) return;
  const last = state.open.at(-1);
  if (last && closeNode(last)) return;
  if (state.filter) setFilter(null);
  else if (state.lit) dropLit();
}


for (const el of document.querySelectorAll("[data-icon]")) el.innerHTML = icon(/** @type {any} */ (/** @type {HTMLElement} */ (el).dataset.icon));

$(".top").addEventListener("click", (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  const tool = /** @type {HTMLElement | null} */ (target.closest("[data-tool]"))?.dataset.tool;
  if (tool) return setTool(/** @type {import("./ink.js").Tool} */ (tool));
  const opens = /** @type {HTMLElement | null} */ (target.closest("button.opens"))?.dataset.group;
  if (opens) return toggleKindMenu(/** @type {keyof typeof INK_GROUPS} */ (opens));
  const color = /** @type {HTMLElement | null} */ (target.closest("button[data-ink]"))?.dataset.ink;
  if (color) {
    ink.setInk(/** @type {import("./ink.js").Ink} */ (color));
    return syncDraw();
  }
  const kind = /** @type {HTMLElement | null} */ (target.closest("button[data-kind]"))?.dataset.kind;
  if (kind) return setKind(/** @type {import("./ink.js").Kind} */ (kind));
  const weight = /** @type {HTMLElement | null} */ (target.closest("button[data-weight]"))?.dataset.weight;
  if (weight) {
    ink.setWeight(/** @type {import("./ink.js").Weight} */ (+weight));
    return syncDraw();
  }
  const ctl = /** @type {HTMLElement | null} */ (target.closest("[data-ctl]"))?.dataset.ctl;
  if (ctl === "find") openPalette();
  else if (ctl === "undo") step(true);
  else if (ctl === "redo") step(false);
  else if (ctl === "ink-hide") setInkHidden(!ink.hidden());
  else if (ctl === "fit") fitAll();
  else if (ctl === "zoom") toggleZoomMenu();
  else if (ctl === "save") void saveAsFile();
  else if (ctl === "help") toggleHelp();
});

const ZOOMS = /** @type {const} */ ([
  ["in", "ctl.in", "+", () => zoom(1.25)],
  ["out", "ctl.out", "−", () => zoom(0.8)],
  ["actual", "ctl.actual", "Shift 0", () => zoom(1 / camera.scale())],
  ["selection", "help.focus", "Shift 2", () => zoomToSelection()],
]);

function toggleZoomMenu() {
  if (!zoomMenu.hidden) return void closeZoomMenu();
  const none = !state.picked.size && !selectedNode() && !ink.picked().length;
  zoomMenu.innerHTML = ZOOMS.map(
    ([id, key, keys]) =>
      '<button class="zm-row" role="menuitem" data-zoom="' + id + '"' + (id === "selection" && none ? " disabled" : "") + ">" +
      "<span>" + esc(t(key)) + "</span><kbd>" + esc(keys) + "</kbd></button>",
  ).join("");
  const r = zoomLevel.getBoundingClientRect();
  zoomMenu.hidden = false;
  zoomMenu.style.left = Math.round(Math.min(r.left, innerWidth - zoomMenu.offsetWidth - 8)) + "px";
  zoomMenu.style.top = Math.round(r.bottom + 10) + "px";
  zoomLevel.setAttribute("aria-expanded", "true");
}

function closeZoomMenu() {
  if (zoomMenu.hidden) return false;
  zoomMenu.hidden = true;
  zoomLevel.setAttribute("aria-expanded", "false");
  return true;
}

zoomMenu.addEventListener("click", (e) => {
  const id = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-zoom]:not(:disabled)"))?.dataset.zoom;
  const row = ZOOMS.find(([z]) => z === id);
  if (!row) return;
  closeZoomMenu();
  row[3]();
});
document.addEventListener("pointerdown", (e) => {
  if (!(/** @type {HTMLElement} */ (e.target).closest?.('.zoom-menu, [data-ctl="zoom"]'))) closeZoomMenu();
});

const KIND_ICONS = /** @type {const} */ ({
  pen: "strokePen",
  brush: "strokeBrush",
  dashed: "strokeDashed",
  highlighter: "strokeHighlighter",
  rectangle: "shapeRectangle",
  ellipse: "shapeEllipse",
  triangle: "shapeTriangle",
  diamond: "shapeDiamond",
  arrow: "arrowUpRight",
  eraser: "eraser",
});

/** @param {keyof typeof INK_GROUPS} group */
function toggleKindMenu(group) {
  if (kindMenu.dataset.group === group && closeKindMenu()) return;
  closeKindMenu();
  const choose = $('.draw .choose[data-group="' + group + '"]');
  kindMenu.innerHTML = INK_GROUPS[group]
    .map(
      (kind) =>
        '<button class="km-row' + (kind === ink.kind() ? " on" : "") + '" role="menuitemradio" aria-checked="' + (kind === ink.kind()) + '" data-pick="' + kind + '">' +
        icon(KIND_ICONS[kind]) + "<span>" + esc(t("draw." + kind)) + "</span></button>",
    )
    .join("");
  kindMenu.dataset.group = group;
  kindMenu.hidden = false;
  const r = choose.getBoundingClientRect();
  kindMenu.style.left = Math.round(Math.min(r.left - 4, innerWidth - kindMenu.offsetWidth - 8)) + "px";
  kindMenu.style.top = Math.round(r.bottom + 8) + "px";
  /** @type {HTMLElement} */ (choose.querySelector(".opens")).setAttribute("aria-expanded", "true");
}

function closeKindMenu() {
  if (kindMenu.hidden) return false;
  kindMenu.hidden = true;
  for (const b of document.querySelectorAll(".draw .opens")) b.setAttribute("aria-expanded", "false");
  delete kindMenu.dataset.group;
  return true;
}

kindMenu.addEventListener("click", (e) => {
  const kind = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-pick]"))?.dataset.pick;
  if (!kind) return;
  closeKindMenu();
  setKind(/** @type {import("./ink.js").Kind} */ (kind));
});
document.addEventListener("pointerdown", (e) => {
  if (!(/** @type {HTMLElement} */ (e.target).closest?.(".kind-menu, .draw .opens"))) closeKindMenu();
});

async function saveAsFile() {
  const button = /** @type {HTMLButtonElement} */ ($('[data-ctl="save"]'));
  if (button.disabled) return;
  button.disabled = true;
  try {
    const { blob, name } = await getSnapshot();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  } catch (error) {
    notice("save.failed", { args: [String(/** @type {Error} */ (error).message ?? error)] });
  } finally {
    button.disabled = false;
  }
}

/** @type {Map<string, string> | null} */
let turnsSeen = null;

const stackSize = () => (innerWidth < 900 ? 3 : 4);
let stackShown = 0;
addEventListener("resize", () => {
  if (stackShown && stackSize() !== stackShown) corner();
});

/** @param {any} r @returns {{id: string, time: string} | null} */
const latestOf = (r) => state.turns.find((turn) => turn.session === r.key) ?? r.latestTurn ?? null;

/** @param {string} id */
function giveLook(id) {
  const next = { ...state.looks, [id]: (state.looks[id] ?? 0) + 1 };
  stepped({ looks: [state.looks, next] });
  setLook(next);
}

/** @param {Record<string, number>} next @param {boolean} [keep] */
function setLook(next, keep = true) {
  state.looks = next;
  corner();
  if (!pop.hidden && pop.classList.contains("roster")) syncRoster();
  panels.relabel();
  turnCard.relabel();
  comments.relabel();
  if (!keep) return;
  ink.save();
  arrangedTabs?.postMessage({ looks: next });
}

function sessionsInOrder() {
  const time = (/** @type {import("./sessions.js").Session} */ r) => {
    const latest = latestOf(r);
    return latest ? Date.parse(latest.time) : 0;
  };
  return [...sessions()].sort((a, b) => time(b) - time(a) || a.key.localeCompare(b.key));
}

/** @param {string} time */
function ago(time) {
  const min = Math.floor((Date.now() - Date.parse(time)) / 60000);
  if (min < 1) return t("ago.now");
  if (min < 60) return t("ago.min", min);
  if (min < 60 * 24) return t("ago.hour", Math.floor(min / 60));
  return t("ago.day", Math.floor(min / 60 / 24));
}

function corner() {
  renderFilters();
  renderLegend();
  renderHeld();
  learnTitles(state.turns.map((turn) => ({ session: turn.session, title: turn.title })));
  if (setHues(sessions().map((r) => r.key), state.looks)) timeline.refresh();
  const list = sessionsInOrder();
  const botsEl = $(".bots");
  botsEl.hidden = !list.length;
  const before = turnsSeen;
  const seen = new Map(list.map((r) => [r.key, latestOf(r)?.id ?? ""]));
  turnsSeen = seen;
  const ended = before ? state.turns.find((turn) => turn.session && before.has(turn.session) && before.get(turn.session) !== turn.id && seen.get(turn.session) === turn.id) : null;
  const size = (stackShown = stackSize());
  const shown = list.length > size ? list.slice(0, size) : list;
  const rest = list.slice(shown.length);
  /** @type {Map<string, number>} */
  const was = new Map();
  for (const el of /** @type {NodeListOf<HTMLElement>} */ (botsEl.querySelectorAll("[data-session]"))) was.set(el.dataset.session ?? "", el.getBoundingClientRect().left);
  botsEl.innerHTML =
    shown
      .map((r) => {
        const latest = latestOf(r);
        const blink = !!before && !!latest && before.get(r.key) !== latest.id;
        return (
          '<span class="bot-slot"><button class="bot' + (rosterOpen() && pop.dataset.mark === ROW + r.key ? " on" : "") + '" data-session="' + esc(r.key) + '" data-say="' + esc(nameOf(r.key)) + '">' +
          pet(r.key, { size: 26, running: running(r.key), blink, gaze: gazes.get(r.key) }) +
          "</button></span>"
        );
      })
      .join("") +
    (rest.length
      ? '<button class="bot-more" data-tip="session.more">+' + rest.length + "</button>"
      : "");
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
    for (const el of /** @type {NodeListOf<HTMLElement>} */ (botsEl.querySelectorAll("[data-session]"))) {
      const from = was.get(el.dataset.session ?? "");
      const dx = from === undefined ? 0 : from - el.getBoundingClientRect().left;
      if (dx) el.animate([{ translate: dx + "px 0" }, { translate: "0 0" }], { duration: 150, easing: "cubic-bezier(0.2, 0.75, 0.2, 1)" });
    }
  fitTop();
  if (rosterOpen()) syncRoster();
  lookLater();
  if (ended) sayDone(ended);
}


const bubble = document.createElement("div");
bubble.className = "bubble slip";
bubble.hidden = true;
document.body.append(bubble);
let bubbleTimer = 0;
/** @type {any} */
let saidLater = null;

/** @param {any} turn */
function sayDone(turn) {
  if (savedAt) return;
  if (document.hidden) return void (saidLater = turn);
  if (document.querySelector(".turn-card.playing") || rosterOpen() || palette.isOpen()) return;
  void saidIn(turn.id).then((text) => text && showBubble(turn, text));
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !saidLater) return;
  const turn = saidLater;
  saidLater = null;
  sayDone(turn);
});

/** @param {any} turn @param {string} text */
function showBubble(turn, text) {
  const robot =
    /** @type {HTMLElement | null} */ ($(".bots").querySelector('[data-session="' + CSS.escape(turn.session) + '"]')) ??
    /** @type {HTMLElement | null} */ ($(".bots .bot-more"));
  if (!robot) return;
  bubble.innerHTML =
    (robot.dataset.session ? "" : '<span class="bb-who">' + pet(turn.session, { size: 16, running: running(turn.session) }) + "<b>" + esc(nameOf(turn.session)) + "</b></span>") +
    '<span class="bb-said">' + esc(text) + "</span>";
  bubble.dataset.turn = turn.id;
  bubble.style.setProperty("--h", String(hueOf(turn.session)));
  bubble.hidden = false;
  bubble.classList.remove("going");
  const box = /** @type {HTMLElement} */ (robot.offsetParent ?? document.body).getBoundingClientRect();
  const mid = box.left + robot.offsetLeft + robot.offsetWidth / 2;
  const w = bubble.offsetWidth;
  const left = Math.min(Math.max(8, mid - w / 2), innerWidth - w - 8);
  bubble.style.left = Math.round(left) + "px";
  bubble.style.top = Math.round(box.top + robot.offsetTop + robot.offsetHeight + 10) + "px";
  bubble.style.setProperty("--tip", Math.round(mid - left) + "px");
  bubble.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "cubic-bezier(.2,.8,.2,1)" });
  holdBubble();
}

function holdBubble() {
  clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(hideBubble, 5000);
}

function hideBubble() {
  clearTimeout(bubbleTimer);
  if (bubble.hidden || bubble.classList.contains("going")) return;
  bubble.classList.add("going");
  bubbleTimer = window.setTimeout(() => {
    bubble.hidden = true;
    bubble.classList.remove("going");
  }, 220);
}
bubble.addEventListener("pointerenter", () => !bubble.classList.contains("going") && clearTimeout(bubbleTimer));
bubble.addEventListener("pointerleave", () => !bubble.classList.contains("going") && holdBubble());
bubble.addEventListener("click", () => {
  const id = bubble.dataset.turn;
  hideBubble();
  if (id && chosenTurn() !== id) void pickTurn(id);
});
addEventListener("resize", () => {
  clearTimeout(bubbleTimer);
  bubble.hidden = true;
});

/** @param {EventTarget | null} target */
function sessionUnder(target) {
  const el = /** @type {HTMLElement} */ (target);
  return (
    /** @type {HTMLElement | null} */ (el.closest?.(".bots [data-session]"))?.dataset.session ??
    /** @type {HTMLElement | null} */ (el.closest?.('#pop .rs-item[data-row^="session:"]'))?.dataset.row?.slice(ROW.length) ??
    null
  );
}

let ringing = "";
let ringTimer = 0;
document.addEventListener("pointerover", (e) => {
  const id = carrying ? null : sessionUnder(e.target);
  if ((id ?? "") === ringing) return;
  clearTimeout(ringTimer);
  if (ringing) ringRecent(null);
  ringing = id ?? "";
  if (id) ringTimer = window.setTimeout(() => ringRecent(id), 300);
});

/** @param {string | null} id */
function ringRecent(id) {
  const entry = id ? sessionOf(id) : null;
  const latest = entry ? latestOf(entry) : null;
  map.outline(latest ? drawnFor(touchedBy(latest.id)) : null, id ? hueOf(id) : 0);
  timeline.ring(latest?.id ?? null);
}

/** @type {{id: string, x: number, y: number, pointer: number, ghost: HTMLElement | null, home: DOMRect, over: string | null} | null} */
let carrying = null;
let carried = false;

document.addEventListener(
  "pointerdown",
  (e) => {
    if (e.button !== 0 || savedAt || state.moment !== null) return;
    const id = sessionUnder(e.target);
    const from = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest(".bots [data-session], #pop .rs-row"));
    if (!id || !from) return;
    carrying = { id, x: e.clientX, y: e.clientY, pointer: e.pointerId, ghost: null, home: from.getBoundingClientRect(), over: null };
  },
  true,
);

document.addEventListener("pointermove", (e) => {
  if (!carrying || e.pointerId !== carrying.pointer) return;
  if (!carrying.ghost) {
    if (Math.hypot(e.clientX - carrying.x, e.clientY - carrying.y) <= 4) return;
    carrying.ghost = document.createElement("div");
    carrying.ghost.className = "carried";
    carrying.ghost.innerHTML = pet(carrying.id, { size: 32, running: running(carrying.id) });
    document.body.append(carrying.ghost);
    ringRecent(null);
    clearTimeout(ringTimer);
  }
  carrying.ghost.style.translate = e.clientX - 16 + "px " + (e.clientY - 16) + "px";
  const over = dropTarget(e.clientX, e.clientY);
  const key = over ? over.kind + ":" + over.id : null;
  if (key === carrying.over) return;
  carrying.over = key;
  map.outline(over?.kind === "node" ? drawnFor(new Set([over.id])) : null, hueOf(carrying.id));
});

/** @param {number} x @param {number} y @returns {{kind: "node" | "drawn", id: string} | null} */
function dropTarget(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el || !stage.contains(el) || el.closest(".panel")) return null;
  const drawn = ink.at(x, y);
  if (drawn) return { kind: "drawn", id: drawn };
  const id =
    /** @type {HTMLElement | null} */ (el.closest(".far-name"))?.dataset.id ??
    /** @type {HTMLElement | null} */ (el.closest(".p"))?.dataset.id ??
    /** @type {HTMLElement | null} */ (el.closest(".label"))?.dataset.id;
  return id && state.tree.byId.has(id) && !state.tree.byId.get(id)?.ghost ? { kind: "node", id } : null;
}

document.addEventListener("pointerup", (e) => {
  if (!carrying || e.pointerId !== carrying.pointer) return;
  const { id, ghost, home } = carrying;
  carrying = null;
  if (!ghost) return;
  carried = true;
  setTimeout(() => (carried = false), 0);
  map.outline(null);
  const over = dropTarget(e.clientX, e.clientY);
  if (!over) return void flyHome(ghost, home);
  ghost.remove();
  void dropSession(id, over);
});

/** @param {string} key @param {{kind: "node" | "drawn", id: string}} over */
async function dropSession(key, over) {
  const among = over.kind === "drawn" ? ink.picked().includes(over.id) : state.picked.has(over.id);
  comments.prefer(key);
  try {
    if (among) await commentPicked();
    else if (over.kind === "drawn") {
      ink.pick([over.id]);
      deselect();
      syncDraw();
      await commentPicked();
    } else {
      ink.pick([]);
      syncDraw();
      if (state.selected !== over.id) select(over.id);
      await commentHere();
    }
  } finally {
    comments.prefer(null);
  }
}

/** @param {HTMLElement} ghost @param {DOMRect} home */
function flyHome(ghost, home) {
  map.outline(null);
  const to = home.left + home.width / 2 - 16 + "px " + (home.top + home.height / 2 - 16) + "px";
  ghost.animate([{ translate: ghost.style.translate, opacity: 0.6 }, { translate: to, opacity: 0 }], { duration: 180, easing: "cubic-bezier(.2,.8,.2,1)" }).finished.then(
    () => ghost.remove(),
    () => ghost.remove(),
  );
}

document.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "Escape" || !carrying?.ghost) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const { ghost, home } = carrying;
    carrying = null;
    flyHome(ghost, home);
  },
  true,
);
document.addEventListener("click", (e) => carried && (e.stopPropagation(), e.preventDefault()), true);

/** @type {Map<string, number[]>} */
const gazes = new Map();

function look() {
  const area = screenArea();
  for (const svg of /** @type {NodeListOf<SVGSVGElement>} */ (document.querySelectorAll(".bots [data-session] .pet, .rs-item[data-row^='session:'] .rs-row .pet"))) {
    const holder = /** @type {HTMLElement} */ (svg.closest("[data-session], [data-row]"));
    const id = holder.dataset.session ?? (holder.dataset.row ?? "").slice(ROW.length);
    const entry = sessionOf(id);
    const latest = entry ? latestOf(entry) : null;
    const me = svg.getBoundingClientRect();
    const cx = me.left + me.width / 2;
    const cy = me.top + me.height / 2;
    let gaze = GAZE;
    let best = Infinity;
    for (const node of latest && !savedAt ? touchedBy(latest.id) : []) {
      const r = map.has(node) ? map.rectOf(node) : null;
      if (!r) continue;
      const s = camera.toScreen(r);
      const x = (s.left + s.right) / 2;
      const y = (s.top + s.bottom) / 2;
      if (x < area.left || x > area.right || y < area.top || y > area.bottom) continue;
      const d = Math.hypot(x - cx, y - cy);
      if (d >= best || d < 1) continue;
      best = d;
      gaze = [(REACH * (x - cx)) / d, (REACH * (y - cy)) / d];
    }
    gazes.set(id, gaze);
    const eyes = /** @type {SVGGElement | null} */ (svg.querySelector(".p-eyes"));
    if (eyes) eyes.style.translate = gaze[0].toFixed(2) + "px " + gaze[1].toFixed(2) + "px";
  }
}


/** @param {string} id */
function robotAt(id) {
  const bots = $(".bots");
  if (bots.hidden) return null;
  const el =
    /** @type {HTMLElement | null} */ (bots.querySelector('[data-session="' + CSS.escape(id) + '"]')) ??
    /** @type {HTMLElement | null} */ (bots.querySelector(".bot-more"));
  if (!el) return null;
  const box = /** @type {HTMLElement} */ (el.offsetParent ?? document.body).getBoundingClientRect();
  return { x: box.left + el.offsetLeft + el.offsetWidth / 2, y: box.top + el.offsetTop + el.offsetHeight / 2 };
}

function userAt() {
  const box = /** @type {HTMLElement | null} */ (document.querySelector(".composer:not([hidden])"));
  const held = /** @type {HTMLElement | null} */ ($(".corner").querySelector(".held-bar:not([hidden])"));
  const r = (box ?? held ?? $(".corner")).getBoundingClientRect();
  return box || held ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: r.left + 6, y: r.top + r.height / 2 };
}

/** A dot flies from where the comments were sent to the bot of the session they go to. @param {string} to @param {{x: number, y: number} | null} start */
function flyTo(to, start) {
  if (!start || !robotAt(to) || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const dot = document.createElement("i");
  dot.className = "msg-dot user";
  document.body.append(dot);
  let end = /** @type {{x: number, y: number}} */ (robotAt(to));
  const began = performance.now();
  const step = () => {
    end = robotAt(to) ?? end;
    const s = Math.min(1, (performance.now() - began) / 500);
    const e = s < 0.5 ? 4 * s * s * s : 1 - (-2 * s + 2) ** 3 / 2;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy) || 1;
    let nx = -dy / length;
    let ny = dx / length;
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    if (nx * (innerWidth / 2 - mid.x) + ny * (innerHeight / 2 - mid.y) < 0) (nx = -nx), (ny = -ny);
    const lift = Math.min(90, Math.max(18, length * 0.3));
    const c = { x: mid.x + nx * lift, y: mid.y + ny * lift };
    const x = (1 - e) * (1 - e) * start.x + 2 * (1 - e) * e * c.x + e * e * end.x;
    const y = (1 - e) * (1 - e) * start.y + 2 * (1 - e) * e * c.y + e * e * end.y;
    dot.style.translate = x + "px " + y + "px";
    dot.style.scale = String(s > 0.85 ? 1 - (s - 0.85) * 4 : 1);
    if (s < 1) return void requestAnimationFrame(step);
    dot.remove();
    const robot = $(".bots").querySelector('[data-session="' + CSS.escape(to) + '"]') ?? $(".bots").querySelector(".bot-more");
    robot?.animate([{ scale: 1 }, { scale: 1.16 }, { scale: 1 }], { duration: 220, easing: "ease-out" });
  };
  step();
}

function lookLater() {
  if (!lookLater.soon) lookLater.soon = window.setTimeout(() => ((lookLater.soon = 0), look()), 120);
}
lookLater.soon = 0;

$(".bots").addEventListener("click", (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  const id = /** @type {HTMLElement | null} */ (target.closest("[data-session]"))?.dataset.session ?? null;
  if (!id && !target.closest(".bot-more")) return;
  if (!rosterOpen()) {
    openRoster(null);
    return markRow(id ? ROW + id : "");
  }
  if (!id || pop.dataset.mark === ROW + id) return void closePop();
  markRow(ROW + id);
});

/** @param {string} key */
function forgetSession(key) {
  hideTtip();
  state.graph.sessions = sessions().filter((s) => s.key !== key);
  setSessions(state.graph.sessions);
  corner();
  void removeSession(key).catch((error) => notice("session.removeFailed", { args: [String(error?.message ?? error)] }));
}

/** @param {string} key */
function markRow(key) {
  pop.dataset.mark = key;
  for (const item of /** @type {NodeListOf<HTMLElement>} */ (pop.querySelectorAll(".rs-item"))) item.classList.toggle("marked", item.dataset.row === key);
  for (const el of /** @type {NodeListOf<HTMLElement>} */ ($(".bots").querySelectorAll("[data-session]"))) el.classList.toggle("on", ROW + el.dataset.session === key);
  const item = key ? pop.querySelector('.rs-item[data-row="' + CSS.escape(key) + '"]') : null;
  item?.scrollIntoView({ block: "nearest" });
}

const rosterOpen = () => !pop.hidden && pop.dataset.for === "roster";

/** @type {Map<string, Promise<string>>} */
const lastWords = new Map();
/** @param {string} id */
function saidIn(id) {
  let said = lastWords.get(id);
  if (!said) {
    said = getJson("api/turn/" + encodeURIComponent(id)).then((detail) => firstLine(detail?.lastMessage ?? ""), () => "");
    lastWords.set(id, said);
  }
  return said;
}

/** @param {string | null} open */
function openRoster(open) {
  openPop("roster", "", "");
  pop.classList.add("roster");
  $(".bots").classList.add("on");
  pop.querySelector(".slip-head")?.remove();
  fitRoster();
  syncRoster();
  if (open) openRow(open);
}

function fitRoster() {
  if (!rosterOpen()) return;
  pop.style.maxHeight = Math.max(160, $(".dock").getBoundingClientRect().top - pop.getBoundingClientRect().top - 10) + "px";
}
addEventListener("resize", fitRoster);

function syncRoster() {
  const body = /** @type {HTMLElement} */ (pop.querySelector(".pop-body"));
  const rows = sessionsInOrder().map((r) => {
    const latest = latestOf(r);
    return (
      '<div class="rs-item" data-row="session:' + esc(r.key) + '"><button class="rs-row">' + pet(r.key, { size: 26, running: running(r.key), gaze: gazes.get(r.key) }) +
      '<span class="rs-main"><span class="rs-top"><b class="rs-name">' + esc(nameOf(r.key)) + '</b><span class="rs-state">' + esc(hostName(r.key) + (savedAt ? "" : " · " + stateText(r.key))) + "</span></span>" +
      (latest ? '<span class="rs-last"><time>' + esc(when(latest.time)) + '</time><span class="rs-said" data-turn="' + esc(latest.id) + '"></span></span>' : "") +
      "</span>" + icon("chevron").replace('class="ic"', 'class="ic chev"') + "</button>" +
      (savedAt ? "" : '<button class="rs-look" data-look="' + esc(r.key) + '" data-say="' + esc(t("session.look")) + '">' + icon("reroll") + "</button>") +
      '<div class="rs-more" hidden></div></div>'
    );
  });
  const html = rows.join("");
  const key = html.replace(/translate:[^"]*/g, "");
  if (body.dataset.key !== key) {
    body.dataset.key = key;
    body.innerHTML = html;
    for (const said of /** @type {NodeListOf<HTMLElement>} */ (body.querySelectorAll(".rs-said[data-turn]")))
      void saidIn(said.dataset.turn ?? "").then((text) => (said.textContent = text));
    const open = pop.dataset.open;
    pop.dataset.open = "";
    if (open) openRow(open);
    for (const item of /** @type {NodeListOf<HTMLElement>} */ (body.querySelectorAll(".rs-item"))) item.classList.toggle("marked", item.dataset.row === pop.dataset.mark);
    lookLater();
  }
}

/** @param {string} key */
function openRow(key) {
  const was = pop.dataset.open;
  for (const item of /** @type {NodeListOf<HTMLElement>} */ (pop.querySelectorAll(".rs-item"))) {
    const on = item.dataset.row === key && was !== key;
    item.classList.toggle("open", on);
    const more = /** @type {HTMLElement} */ (item.querySelector(".rs-more"));
    more.hidden = !on;
    if (!on) more.innerHTML = "";
  }
  const opened = was !== key && !!pop.querySelector('.rs-item.open[data-row="' + CSS.escape(key) + '"]');
  pop.dataset.open = opened ? key : "";
  showSession(opened && key.startsWith(ROW) ? key.slice(ROW.length) : null);
  if (!opened) return;
  const item = /** @type {HTMLElement} */ (pop.querySelector(".rs-item.open"));
  const more = /** @type {HTMLElement} */ (item.querySelector(".rs-more"));
  const body = /** @type {HTMLElement} */ (pop.querySelector(".pop-body"));
  const inView = () => {
    const r = item.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    if (r.bottom > b.bottom) body.scrollTop += Math.min(r.bottom - b.bottom, r.top - b.top);
  };
  const id = key.slice(ROW.length);
  const turns = state.turns.filter((turn) => turn.session === id).slice(0, 8);
  more.innerHTML =
    (turns.length
      ? '<h3 class="pop-h">' + esc(t("session.turns")) + '</h3><div class="rp-turns">' +
        turns
          .map((turn, i) => {
            const day = new Date(turn.time).toDateString();
            const head = i && new Date(turns[i - 1].time).toDateString() === day ? "" : '<h4 class="rp-day">' + esc(dateText(new Date(turn.time), { month: "short", day: "numeric" })) + "</h4>";
            return head + '<button class="rp-turn" data-turn="' + esc(turn.id) + '"><time>' + esc(clockText(turn.time)) + '</time><span class="rp-said"></span></button>';
          })
          .join("") +
        "</div>"
      : "");
  inView();
  const here = () => item.isConnected && item.classList.contains("open");
  for (const turn of turns)
    void saidIn(turn.id).then((text) => {
      const said = here() && item.querySelector('.rp-turn[data-turn="' + CSS.escape(turn.id) + '"] .rp-said');
      if (said) said.textContent = text;
    });
}


/** @param {string} text */
function firstLine(text) {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.replace(/^(#{1,6}\s+|[-*+]\s+|>\s*|\d+[.)]\s+)/, "").replace(/[*_`]+/g, "");
}

pop.addEventListener("click", (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  const turn = /** @type {HTMLElement | null} */ (target.closest(".rp-turn[data-turn]"))?.dataset.turn;
  if (turn) return pickTurn(turn);
  const look = /** @type {HTMLElement | null} */ (target.closest(".rs-look"))?.dataset.look;
  if (look) return giveLook(look);
  const row = target.closest(".rs-row") && /** @type {HTMLElement | null} */ (target.closest(".rs-item"))?.dataset.row;
  if (!row) return;
  if (pop.dataset.mark) markRow(row);
  openRow(row);
});

/** @param {string} key @param {string} title @param {string} html */
function openPop(key, title, html) {
  if (!pop.hidden) closePop();
  hideBubble();
  pop.classList.remove("roster");
  pop.dataset.for = key;
  pop.dataset.open = "";
  pop.dataset.mark = "";
  pop.innerHTML =
    '<header class="slip-head"><span class="pop-title">' + title + '</span><span class="grow"></span>' +
    '<button class="icon" data-close title="' + esc(t("card.close")) + '">' + icon("close") + "</button></header>" +
    '<div class="pop-body">' + html + "</div>";
  pop.hidden = false;
  pop.querySelector("[data-close]")?.addEventListener("click", closePop);
}

function closePop() {
  if (pop.hidden) return false;
  pop.hidden = true;
  pop.style.maxHeight = "";
  $(".bots").classList.remove("on");
  for (const el of $(".bots").querySelectorAll(".bot.on")) el.classList.remove("on");
  showSession(null);
  return true;
}

const HELP_LIVE = new Set([
  "comment", "passage", "put", "send", "tools", "kinds", "choose", "straighten", "level", "bend",
  "resize", "words", "clip", "duplicate", "nudge", "delete", "undo",
]);

/** @param {string} how */
function helpHow(how) {
  return how
    .split("`")
    .map((part, i) => (i % 2 ? "<kbd>" + esc(part.replace(/\bCtrl\b/g, MOD)) + "</kbd>" : esc(part)))
    .join("");
}

function buildHelp() {
  help.innerHTML =
    '<div class="pal-head help-head">' + icon("search") + '<input class="help-filter" type="search" placeholder="' + esc(t("help.filter")) +
    '" aria-label="' + esc(t("help.filter")) + '" spellcheck="false" autocomplete="off"><button class="help-esc" data-close title="' + esc(t("card.close")) + '"><kbd>Esc</kbd></button></div>' +
    '<div class="help-body">' +
    helpRows()
      .map(([title, rows]) => {
        const shown = rows.filter(([id]) => !savedAt || !HELP_LIVE.has(id));
        if (!shown.length) return "";
        return (
          '<section><h3 class="pal-group">' + esc(title) + "</h3><dl>" +
          shown
            .map(([, what, how]) => {
              const find = (what + " " + how.replaceAll("`", "") + " " + how.replaceAll("`", "").replace(/\bCtrl\b/g, MOD)).toLowerCase();
              return '<div class="help-row" data-find="' + esc(find) + '"><dt>' + esc(what) + "</dt><dd>" + helpHow(how) + "</dd></div>";
            })
            .join("") +
          "</dl></section>"
        );
      })
      .join("") +
    '<p class="pal-empty" hidden>' + esc(t("pal.none")) + "</p></div>";
  const filter = /** @type {HTMLInputElement} */ (help.querySelector(".help-filter"));
  filter.addEventListener("input", () => filterHelp(filter.value));
  filter.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    closeHelp();
  });
  help.querySelector("[data-close]")?.addEventListener("click", closeHelp);
}

/** @param {string} text */
function filterHelp(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  let matched = false;
  for (const section of help.querySelectorAll("section")) {
    let any = false;
    for (const row of /** @type {NodeListOf<HTMLElement>} */ (section.querySelectorAll(".help-row"))) {
      const find = row.dataset.find ?? "";
      row.hidden = !words.every((w) => find.includes(w));
      any ||= !row.hidden;
    }
    /** @type {HTMLElement} */ (section).hidden = !any;
    matched ||= any;
  }
  /** @type {HTMLElement} */ (help.querySelector(".pal-empty")).hidden = matched;
}

function toggleHelp() {
  if (closeHelp()) return;
  if (!help.firstChild) buildHelp();
  const filter = /** @type {HTMLInputElement} */ (help.querySelector(".help-filter"));
  filter.value = "";
  filterHelp("");
  /** @type {HTMLElement} */ (help.querySelector(".help-body")).scrollTop = 0;
  help.hidden = false;
  helpScrim.hidden = false;
  help.animate(
    [{ opacity: 0, transform: "translateX(-50%) translateY(-4px) scale(0.985)" }, { opacity: 1, transform: "translateX(-50%)" }],
    { duration: 120, easing: "cubic-bezier(.2,.8,.2,1)" },
  );
  syncPeek();
  framePicks();
  filter.focus();
}

function closeHelp() {
  if (help.hidden) return false;
  help.hidden = true;
  helpScrim.hidden = true;
  framePicks();
  return true;
}

document.addEventListener(
  "pointerdown",
  (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    if (help.hidden || help.contains(target) || target.closest?.('[data-ctl="help"], .palette')) return;
    closeHelp();
    if (e.button === 0 && stage.contains(target)) e.stopPropagation();
  },
  true,
);


/** @param {Filter} kind */
function filterIds(kind) {
  if (kind === "goal" || kind === "prompt" || kind === "output")
    return new Set([...state.tree.byId.values()].filter((n) => n.type === kind && !n.ghost).map((n) => n.id));
  if (kind === "hollow")
    return new Set([...state.tree.byId.values()].filter((n) => n.type === "goal" && !n.done && !n.ghost).map((n) => n.id));
  if (kind === "changes") return new Set([...state.fresh].filter((id) => state.tree.byId.has(id) && !state.tree.byId.get(id)?.ghost));
  if (kind === "comments") return new Set(state.comments.filter((n) => !delivered(n)).flatMap(commentOn));
  return new Set(state.problems.keys());
}

/** @param {Filter} kind */
function filterCount(kind) {
  if (kind === "comments") return state.comments.filter((n) => !delivered(n)).length;
  if (kind === "problems") return (state.graph?.problems ?? []).length;
  return filterIds(kind).size;
}

function litMatch() {
  const ids = drawn.lit;
  if (!ids) return null;
  const out = new Set(ids);
  for (const id of ids) {
    let node = state.tree.byId.get(id);
    if (node?.type === "prompt" && map.hasLine(id)) continue;
    if (node?.type === "prompt") node = node.parent;
    while (node && !map.has(node.id)) node = node.parent;
    if (node) out.add(node.id);
  }
  return out;
}

function renderFilters() {
  if (state.filter && FILTERS.includes(state.filter) && !filterCount(state.filter)) state.filter = null;
}

function renderLegend() {
  const types = $(".legend .lg-types");
  const html = TYPES.map(
    (type) =>
      '<button class="lg lg-' + type + '" data-filter="' + type + '" data-tip="type.' + type + '" data-key="' + (TYPES.indexOf(type) + 1) + '">' +
      glyph(type, 15) + '<span class="lg-mk"></span><span class="lg-name">' + esc(t("type." + type)) + "</span></button>",
  ).join("");
  if (types.dataset.html !== html) types.innerHTML = types.dataset.html = html;
  for (const b of types.children) b.classList.toggle("on", /** @type {HTMLElement} */ (b).dataset.filter === state.filter);
  fitTop();
}

/** @param {number} n */
const badge = (n) => '<span class="badge">' + n + "</span>";

/** @param {boolean} hasPickBar */
function renderLitBar(hasPickBar) {
  const on = !!(state.filter || state.lit);
  const show = on && !drawing() && !hasPickBar;
  const lit = state.lit;
  /** @type {string} */
  let what = "";
  if (state.filter) what = TYPES.includes(state.filter) ? t("type." + state.filter) : t("flt." + state.filter, filterCount(state.filter));
  else if (lit?.from === "find") what = "“" + lit.q + "”";
  else if (lit?.from === "pick") what = t("lit.pick", lit.ids.size);
  else if (lit?.from === "held") what = t("held.count", heldComments().filter((h) => !h.lost).length);
  else if (lit?.from === "shown") what = shownSay(lit.key);
  else if (lit?.from === "point" || lit?.from === "say") {
    const point = state.points.points.find((x) => x.key === lit.key);
    if (point) what = named(point) + " · " + when(point.time);
  } else if (lit) {
    const turn = state.turns.find((x) => x.id === lit.turn);
    if (turn) what = when(turn.time) + (turn.session ? " · " + nameOf(turn.session) : "");
  }
  const key = show + "|" + what;
  if (litBar.dataset.key === key) return;
  litBar.dataset.key = key;
  litBar.innerHTML = show
    ? (what ? '<span class="lit-what">' + esc(what) + "</span>" : "") +
      '<button class="tool lit-clear" data-lit="clear" data-tip="lit.clear" aria-label="' + esc(t("lit.clear")) + '">' + icon("close") + "</button>"
    : "";
  if (litBar.hidden === show) {
    litBar.hidden = !show;
    fitTop();
  }
}

$(".legend").addEventListener("transitionend", (e) => {
  if (e.propertyName === "max-width") fitTop();
});

$(".legend").addEventListener("click", (e) => {
  const kind = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-filter]"))?.dataset.filter;
  if (kind) setFilter(state.filter === kind ? null : /** @type {Filter} */ (kind));
});

litBar.addEventListener("click", (e) => {
  const lit = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-lit]"))?.dataset.lit;
  if (lit === "clear") {
    turnCard.hide();
    if (state.filter) setFilter(null);
    else dropLit();
  }
});

/** @param {Filter | null} kind */
function setFilter(kind) {
  state.filter = kind;
  if (kind) {
    state.lit = null;
    turnCard.hide();
  }
  walkAt = null;
  renderFilters();
  renderLegend();
  timeline.show();
  fitted = false;
  render(null, { hold: true });
  if (pop.dataset.for === "problems") closePop();
  if (kind === "problems") {
    const loose = (state.graph?.problems ?? []).filter((/** @type {any} */ p) => !p.id);
    if (loose.length)
      openPop(
        "problems",
        esc(t("flt.problems")) + badge(state.graph.problems.length),
        loose.map((/** @type {any} */ p) => '<div class="prob"><code>' + esc(p.path) + "</code><br>" + esc(p.problem) + "</div>").join(""),
      );
  }
}

/** @type {string | null} */
let walkAt = null;

function litList() {
  if (state.filter === "changes") return changesSinceSeen().map((c) => c.id);
  return inMapOrder(litIds() ?? new Set());
}

/** @param {Set<string>} ids */
function inMapOrder(ids) {
  /** @type {string[]} */
  const order = [];
  /** @param {TNode} n */
  const visit = (n) => {
    if (ids.has(n.id)) order.push(n.id);
    [...n.prompts, ...n.goals, ...n.outputs].forEach(visit);
  };
  state.tree.roots.forEach(visit);
  return order;
}


/** @returns {Set<string> | null} */
function litIds() {
  if (state.filter) return filterIds(state.filter);
  const lit = state.lit;
  if (!lit) return null;
  return lit.from === "turn" ? new Set(turnNodes(lit.turn)) : lit.ids;
}

/** @param {Lit | null} next @param {{frame?: boolean}} [how] */
function setLit(next, { frame = true } = {}) {
  state.lit = next;
  if (next) state.filter = null;
  walkAt = null;
  renderFilters();
  renderLegend();
  timeline.show();
  fitted = false;
  render(null, { hold: true });
  if (frame && next) frameLit();
  else if (next) clearCard();
}

/** Pans, never zooms, so the Nodes the open turn card lights are not under it. */
function clearCard() {
  const card = /** @type {HTMLElement} */ ($(".turn-card"));
  const lit = drawn.lit;
  if (card.hidden || !lit?.size) return;
  const c = card.getBoundingClientRect();
  const v = camera.view();
  const GAP = 12;
  let top = Infinity;
  let bottom = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  for (const id of lit) {
    const r = map.rectOf(id);
    if (!r) continue;
    const s = { left: r.x * v.k + v.x, top: r.y * v.k + v.y, right: (r.x + r.w) * v.k + v.x, bottom: (r.y + r.h) * v.k + v.y };
    if (s.right <= c.left - GAP || s.left >= c.right + GAP || s.bottom <= c.top - GAP || s.top >= c.bottom + GAP) continue;
    top = Math.min(top, s.top);
    bottom = Math.max(bottom, s.bottom);
    left = Math.min(left, s.left);
    right = Math.max(right, s.right);
  }
  if (top === Infinity) return;
  const area = screenArea({ card: false });
  const up = { dx: 0, dy: c.top - GAP - bottom, fits: top + c.top - GAP - bottom >= area.top };
  const moves = [
    up,
    { dx: c.left - GAP - right, dy: 0, fits: left + c.left - GAP - right >= area.left },
    { dx: c.right + GAP - left, dy: 0, fits: right + c.right + GAP - left <= area.right },
  ].filter((m) => m.fits);
  const { dx, dy } = moves.sort((a, b) => Math.abs(a.dx) + Math.abs(a.dy) - Math.abs(b.dx) - Math.abs(b.dy))[0] ?? up;
  const before = litMove && sameView(v, litMove.after) ? litMove.before : v;
  const after = { x: v.x + dx, y: v.y + dy, k: v.k };
  camera.to(after.x, after.y, after.k, 220);
  litMove = { before, after };
}

/** @param {boolean} on */
function setOnly(on) {
  if (on === state.only) return;
  state.only = on;
  try {
    if (on) localStorage.setItem("tent.lit", "only");
    else localStorage.removeItem("tent.lit");
  } catch {}
  if (!drawn.lit || state.lit?.from === "pick") return;
  fitted = false;
  render(null, { hold: true });
  frameLit();
}

function readOnly() {
  try {
    return localStorage.getItem("tent.lit") === "only";
  } catch {
    return false;
  }
}

function onlyShown() {
  return !!drawn.lit && (state.only || state.lit?.from === "pick");
}

/** Where the view was before the camera last moved to show what is lit, and where that move ended. */
/** @type {{before: {x: number, y: number, k: number}, after: {x: number, y: number, k: number}} | null} */
let litMove = null;

function frameLit() {
  const lit = drawn.lit;
  if (!lit?.size) return;
  const area = screenArea();
  const cx = (area.left + area.right) / 2;
  const cy = (area.top + area.bottom) / 2;
  let near = null;
  let gap = Infinity;
  for (const id of litMatch() ?? lit) {
    const r = map.rectOf(id);
    if (!r) continue;
    const s = camera.toScreen(r);
    if (s.right > area.left && s.left < area.right && s.bottom > area.top && s.top < area.bottom) return;
    const d = Math.hypot((s.left + s.right) / 2 - cx, (s.top + s.bottom) / 2 - cy);
    if (d < gap) {
      gap = d;
      near = r;
    }
  }
  const before = litMove && sameView(camera.view(), litMove.after) ? litMove.before : camera.view();
  if (near && camera.show(near, area)) litMove = { before, after: camera.view() };
}

/** @param {{x: number, y: number, w: number, h: number}} a @param {{x: number, y: number, w: number, h: number}} b */
function union(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}


/** @param {string} id */
function turnNodes(id) {
  return inMapOrder(touchedBy(id));
}

function freshAtRest() {
  if (state.lit || state.filter || state.moment !== null) return null;
  const ids = filterIds("changes");
  return ids.size ? ids : null;
}

/** @param {string} id */
function pickTurn(id) {
  const point = state.points.points.filter((p) => p.turn === id).sort((a, b) => a.rank - b.rank)[0];
  if (point) return pickPoint(point);
  if (!state.turns.some((one) => one.id === id)) return;
  if (chosenTurn() === id) return toRest();
  if (state.moment !== null) seek(null);
  closePop();
  turnCard.hide();
  setLit({ from: "turn", turn: id }, { frame: false });
}

/** @param {Point} point @returns {Lit & {from: "point"}} */
function pointLit(point) {
  const ids = (point.nodes.length ? point.nodes : [point]).map((n) => n.id).filter((id) => state.tree.byId.has(id));
  return { from: "point", key: point.key, turn: point.turn, ids: new Set(ids) };
}

/** @param {Point} point */
function pickPoint(point) {
  if (chosenPoint() === point.key) return toRest();
  if (state.moment !== null) seek(null);
  closePop();
  const shown = turnCard.show(point);
  setLit(pointLit(point), { frame: false });
  return shown;
}

function cardPoint() {
  const key = turnCard.point();
  return key ? state.points.points.find((p) => p.key === key) ?? null : null;
}

function chosenTurn() {
  const lit = state.lit;
  return lit?.from === "turn" || lit?.from === "say" || lit?.from === "point" ? lit.turn : null;
}

function chosenPoint() {
  return state.lit?.from === "point" || state.lit?.from === "say" ? state.lit.key : null;
}

function dropLit() {
  setLit(null, { frame: false });
  const back = litMove;
  litMove = null;
  if (back && sameView(camera.view(), back.after)) camera.to(back.before.x, back.before.y, back.before.k, 200);
}

function atRest() {
  return state.moment === null && !state.lit && turnCard.turn() === null && !turnCard.listing() && !timeline.playing();
}

function toRest() {
  timeline.stop();
  turnCard.hide();
  if (state.moment !== null) seek(null);
  if (state.lit) dropLit();
  else timeline.show();
}

/** @param {Iterable<string>} ids */
function drawnFor(ids) {
  /** @type {Set<string>} */
  const out = new Set();
  for (const id of ids) {
    /** @type {TNode | null} */
    let node = state.tree.byId.get(id) ?? null;
    if (node?.type === "prompt" && map.hasLine(id)) {
      out.add(id);
      continue;
    }
    if (node?.type === "prompt") node = node.parent;
    while (node && !map.has(node.id)) node = node.parent;
    if (node) out.add(node.id);
  }
  return out;
}


/** @type {{filter: Filter | null, lit: Lit | null} | null} */
let beforeFind = null;

/** @param {Set<string> | null} ids @param {string} q */
function found(ids, q) {
  beforeFind ??= { filter: state.filter, lit: state.lit };
  if (ids?.size) {
    state.filter = null;
    state.lit = { from: "find", q, ids };
  } else if (state.filter !== beforeFind.filter || state.lit !== beforeFind.lit) {
    state.filter = beforeFind.filter;
    state.lit = beforeFind.lit;
  } else return;
  renderFilters();
  renderLegend();
  timeline.show();
  render(null, { hold: true });
}

/** @param {boolean} picked */
function left(picked) {
  const was = beforeFind;
  beforeFind = null;
  if (!was) return;
  if (picked && state.lit?.from === "find") return void turnCard.hide();
  if (state.filter === was.filter && state.lit === was.lit) return;
  state.filter = was.filter;
  state.lit = was.lit;
  renderFilters();
  renderLegend();
  timeline.show();
  render(null, { hold: true });
}

/** @param {number} by */
function walkLit(by) {
  if (!state.filter && !state.lit) {
    if (!state.fresh.size) return notice("review.none");
    setFilter("changes");
  }
  if (state.filter === "changes" && state.moment !== null) {
    timeline.stop();
    seek(null);
  }
  const list = litList();
  if (!list.length) return notice("flt.empty");
  const pos = walkAt ? list.indexOf(walkAt) : -1;
  const next = pos < 0 && by < 0 ? list.length - 1 : pos + by;
  if (next < 0 || next >= list.length) {
    walkAt = null;
    if (state.ghost) setGhost(null, null);
    return notice("flt.done", { args: [list.length] });
  }
  walkAt = list[next];
  visitLit(walkAt);
}

/** @param {string} id */
function visitLit(id) {
  const living = state.graph.nodes.some((/** @type {any} */ m) => m.id === id);
  if (!living) setGhost(id, lastMeta(id)?.parent ?? null);
  else if (state.ghost) setGhost(null, id);
  if (!state.tree.byId.has(id)) return;
  select(id);
  if (state.filter === "changes") flash([id]);
  const r = map.rectOf(id);
  if (r) camera.show(r, screenArea(), { least: LEGIBLE });
  fitted = false;
}

function changesSinceSeen() {
  /** @type {Map<string, number>} */
  const order = new Map();
  /** @param {TNode} n */
  const visit = (n) => {
    order.set(n.id, order.size);
    [...n.prompts, ...n.goals, ...n.outputs].forEach(visit);
  };
  state.tree.roots.forEach(visit);
  const rank = (/** @type {string} */ id) => order.get(id) ?? order.get(lastMeta(id)?.parent ?? "") ?? Infinity;
  return [...state.history.changedBetween(state.seen)]
    .filter(([id]) => state.fresh.has(id))
    .map(([id, change]) => ({ id, ...change }))
    .sort((a, b) => a.index - b.index || rank(a.id) - rank(b.id));
}

/** @param {string} id */
function lastMeta(id) {
  const last = state.history.versionsOf(id)[0];
  return last ? last.change.after ?? last.change.before ?? null : null;
}


/** @type {Record<string, import("./ink.js").Tool>} */
const TOOL_KEYS = { v: "select", h: "hand", p: "pen", t: "text" };

function drawing() {
  return state.tool === "pen" || state.tool === "text";
}

const ink = createInk({
  stage,
  layer: inkLayer,
  under: $("#ink-under"),
  view: () => live,
  anchor: (id) => map.anchorOf(id),
  nearest: nearestRow,
  hangOn,
  save: (doc) => putCanvas({ ...doc, ...state.arranged, looks: state.looks }),
  readPicture: getCanvasPicture,
  changed: syncDraw,
  recorded: () => stepped("ink"),
  failed: (what) => notice(what === "load" ? "ink.loadFailed" : "ink.saveFailed", { stay: true }),
  saved: () => notice("ink.saved"),
  fixed: !!savedAt,
});
try {
  ink.setHidden(localStorage.getItem("tent.ink") === "hidden");
} catch {}
syncDraw();
inkFollows = () => ink.follow();

const HANG = 400;

/** @param {number} x @param {number} y */
function nearestRow(x, y) {
  let best = null;
  let least = HANG;
  for (const r of map.rows()) {
    const d = Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h));
    if (d > least || !r.id) continue;
    least = d;
    best = r.id;
  }
  return best && hangOn(best);
}

/** @param {string} id */
function hangOn(id) {
  const node = state.tree.byId.get(id);
  return node?.type === "prompt" && node.parent ? node.parent.id : id;
}

/** @param {import("./ink.js").Tool} tool */
function setTool(tool) {
  if (savedAt && (tool === "pen" || tool === "text")) return;
  state.tool = tool;
  ink.setTool(tool);
  if (drawing() && ink.hidden()) setInkHidden(false);
  map.hover(null);
  syncDraw();
}

/** @param {import("./ink.js").Kind} kind */
function setKind(kind) {
  if (savedAt) return;
  ink.setKind(kind);
  if (state.tool === "pen") syncDraw();
  else setTool("pen");
  fitTop();
}

/** @param {boolean} on */
function setInkHidden(on) {
  ink.setHidden(on);
  try {
    if (on) localStorage.setItem("tent.ink", "hidden");
    else localStorage.removeItem("tent.ink");
  } catch {}
  if (on && drawing()) setTool("select");
  syncDraw();
}

function syncDraw() {
  for (const b of document.querySelectorAll(".tools [data-tool]")) b.classList.toggle("on", /** @type {HTMLElement} */ (b).dataset.tool === state.tool);
  const draws = $(".sub.draw");
  if (draws.hidden === drawing()) {
    draws.hidden = !drawing();
    framePicks();
    fitTop();
  }
  draws.dataset.hand = state.tool;
  draws.dataset.kind = ink.kind();
  for (const b of document.querySelectorAll(".draw [data-ink]")) b.classList.toggle("on", /** @type {HTMLElement} */ (b).dataset.ink === ink.ink());
  for (const choose of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".draw .choose"))) {
    const group = /** @type {keyof typeof INK_GROUPS} */ (choose.dataset.group);
    const b = /** @type {HTMLElement} */ (choose.querySelector("button[data-kind]"));
    const kind = ink.choice(group);
    if (b.dataset.kind !== kind || !b.firstChild) {
      b.dataset.kind = kind;
      b.dataset.tip = "draw." + kind;
      b.innerHTML = icon(KIND_ICONS[kind]);
    }
  }
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".draw button[data-kind]")))
    b.classList.toggle("on", b.closest(".choose") ? INK_GROUPS[/** @type {keyof typeof INK_GROUPS} */ (/** @type {HTMLElement} */ (b.closest(".choose")).dataset.group)].includes(ink.kind()) : b.dataset.kind === ink.kind());
  for (const b of document.querySelectorAll(".draw [data-weight]")) b.classList.toggle("on", /** @type {HTMLElement} */ (b).dataset.weight === String(ink.weight()));
  /** @type {HTMLButtonElement} */ ($('[data-ctl="undo"]')).disabled = !steps.length;
  /** @type {HTMLButtonElement} */ ($('[data-ctl="redo"]')).disabled = !unsteps.length;
  const hide = $('.top [data-ctl="ink-hide"]');
  hide.classList.toggle("on", ink.hidden());
  hide.dataset.tip = ink.hidden() ? "draw.show" : "draw.hide";
  hide.innerHTML = icon(ink.hidden() ? "unpreview" : "preview");
  framePicks();
}

function fitTop() {
  const top = $(".top");
  const left = $(".top .view");
  const pill = $(".top .pill");
  const right = $(".top .corner");
  const under = $(".top .under");
  const fits = () =>
    top.classList.contains("squeezed")
      ? left.offsetWidth + pill.offsetWidth + right.offsetWidth + 2 * 8 + 2 * 12 <= top.offsetWidth + 24
      : 2 * Math.max(left.offsetWidth, right.offsetWidth) + pill.offsetWidth + 2 * 8 + 2 * 12 <= top.offsetWidth + 24;
  const steps = ["narrower", "squeezed", "tight"];
  top.classList.remove(...steps, "cramped");
  for (const step of steps) {
    if (fits()) break;
    top.classList.add(step);
  }
  top.classList.toggle("cramped", under.scrollWidth > top.offsetWidth);
}
addEventListener("resize", fitTop);



/** @param {number} x @param {number} y @param {number} k */
function moved(x, y, k) {
  live = { x, y, k };
  movedAt = performance.now();
  let size = 24 * k;
  while (size < 12) size *= 2;
  while (size > 48) size /= 2;
  // Set on the grid's own style: a custom property on the stage would restyle every label under it.
  grid.style.backgroundSize = size + "px " + size + "px";
  grid.style.backgroundPosition = ((x - size / 2) % size) + "px " + ((y - size / 2) % size) + "px";
  const pct = Math.round(k * 100);
  if (pct !== shownZoom) zoomNumber.textContent = (shownZoom = pct) + "%";
  world.classList.toggle("near", k >= PATHS_AT);
  // The lines are scaled with the world; set on their own layer so nothing else restyles.
  links.style.setProperty("--k", String(k));
  inkLayer.style.setProperty("--k", String(k));
  far.draw();
  if (peekFor) placePeek();
  lookLater();
}

function theme() {
  return document.documentElement.dataset.theme ?? "system";
}

/** @param {"light" | "dark" | "system"} next */
function setTheme(next) {
  const root = document.documentElement;
  if (next === "system") delete root.dataset.theme;
  else root.dataset.theme = next;
  try {
    if (next === "system") localStorage.removeItem("tent.theme");
    else localStorage.setItem("tent.theme", next);
  } catch {}
}

/** @param {import("./i18n.js").LanguagePreference} next */
function setLanguage(next) {
  setLanguagePreference(next);
  refreshLanguage();
}

function refreshLanguage(force = false) {
  if (!force && document.documentElement.lang === language()) return;
  translate();
  const filter = /** @type {HTMLInputElement | null} */ (help.querySelector(".help-filter"));
  if (filter) {
    const query = filter.value;
    const top = help.querySelector(".help-body")?.scrollTop ?? 0;
    buildHelp();
    const next = /** @type {HTMLInputElement} */ (help.querySelector(".help-filter"));
    next.value = query;
    filterHelp(query);
    /** @type {HTMLElement} */ (help.querySelector(".help-body")).scrollTop = top;
  }
  closeMenu();
  if (!zoomMenu.hidden) closeZoomMenu();
  hideTtip();
  delete pickBar.dataset.key;
  delete litBar.dataset.key;
  corner();
  if (pop.dataset.for === "held-lost" && !pop.hidden) showLost();
  panels.relabel();
  timeline.refresh();
  turnCard.relabel();
  render(anchorInView(), { hold: true, instant: true });
  showChain();
  comments.relabel();
  syncDraw();
  labelControls();
  if (!noticeSlip.hidden && noticeText) noticeSlip.textContent = noticeText();
}

addEventListener("languagechange", () => refreshLanguage(true));

const gridOn = () => document.documentElement.dataset.grid !== "off";

/** @param {boolean} on */
function setGrid(on) {
  const root = document.documentElement;
  if (on) delete root.dataset.grid;
  else root.dataset.grid = "off";
  try {
    if (on) localStorage.removeItem("tent.grid");
    else localStorage.setItem("tent.grid", "off");
  } catch {}
}

function labelControls() {
  const labels = {
    ".top .view": "aria.view",
    ".top .legend": "aria.types",
    ".top .tools": "aria.tools",
    '.draw .opens[data-group="pen"]': "aria.chooseStroke",
    '.draw .opens[data-group="shape"]': "aria.chooseShape",
    ".top .draw": "aria.toolOptions",
    ".tl-status": "aria.status",
  };
  for (const [selector, key] of Object.entries(labels)) document.querySelector(selector)?.setAttribute("aria-label", t(key));
  for (const el of document.querySelectorAll("[data-tip]"))
    if (!el.querySelector("[data-t]")) el.setAttribute("aria-label", t(/** @type {HTMLElement} */ (el).dataset.tip ?? ""));
}

let ttipTimer = 0;
let ttipWarm = 0;
/** @type {Element | null} */
let ttipFor = null;

document.addEventListener("pointerover", (e) => {
  const el = /** @type {HTMLElement} */ (e.target).closest?.("[data-tip], [data-say]") ?? null;
  if (el === ttipFor) return;
  clearTimeout(ttipTimer);
  if (!el) return hideTtip();
  ttipFor = el;
  const warm = ttip.classList.contains("on") || performance.now() - ttipWarm < 400;
  ttipTimer = window.setTimeout(() => showTtip(/** @type {HTMLElement} */ (el)), warm ? 0 : 450);
});
document.addEventListener("pointerdown", () => hideTtip());
document.addEventListener("keydown", () => hideTtip(), true);

/** @param {HTMLElement} el */
function showTtip(el) {
  if (el.closest(".bots")) hideBubble();
  const key = el.dataset.key;
  ttip.innerHTML = "<span>" + esc(el.dataset.say ?? t(el.dataset.tip ?? "")) + "</span>" + (key ? "<kbd>" + esc(key) + "</kbd>" : "");
  const two = el.closest(".bots") && el.dataset.session ? robotTip(el.dataset.session, el) : false;
  ttip.classList.toggle("two", two);
  ttip.classList.toggle("wrap", "sayWrap" in el.dataset);
  placeTtip(el);
  ttip.classList.add("on");
}

/** @param {HTMLElement} el */
function placeTtip(el) {
  const r = el.getBoundingClientRect();
  const w = ttip.offsetWidth;
  const h = ttip.offsetHeight;
  const top = r.top > innerHeight / 2 ? r.top - 8 - h : r.bottom + 8;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
  ttip.style.transform = "translate(" + left + "px," + top + "px)";
}

/** @param {string} id @param {HTMLElement} el */
function robotTip(id, el) {
  const r = sessionOf(id);
  if (!r) return false;
  const latest = latestOf(r);
  ttip.innerHTML =
    '<span class="tt-line"><b>' + esc(nameOf(id)) + "</b></span>" +
    '<span class="tt-line tt-sub">' + esc(hostName(id) + (savedAt ? "" : " · " + stateText(id))) + "</span>" +
    (latest ? '<span class="tt-line tt-sub"><span class="tt-said"></span><span class="tt-ago">' + esc(ago(latest.time)) + "</span></span>" : "");
  if (latest)
    void saidIn(latest.id).then((text) => {
      const said = ttipFor === el && ttip.querySelector(".tt-said");
      if (!said || !text) return;
      said.textContent = text;
      placeTtip(el);
    });
  return true;
}

function hideTtip() {
  clearTimeout(ttipTimer);
  if (ttip.classList.contains("on")) ttipWarm = performance.now();
  ttip.classList.remove("on");
  ttipFor = null;
}


const ICONS = {
  save: icon("download"),
  fit: icon("fit"),
  focus: icon("locate"),
  in: icon("plus"),
  out: icon("minus"),
  select: icon("pointer"),
  hand: icon("hand"),
  trash: icon("trash"),
  pen: icon("pen"),
  text: icon("type"),
  undo: icon("undo"),
  redo: icon("redo"),
  eye: icon("preview"),
  actual: icon("actual"),
  grid: icon("grid"),
  open: icon("open"),
  chain: icon("link"),
  prompts: icon("list"),
  fold: icon("fold"),
  comment: icon("compose"),
  play: icon("play"),
  pause: icon("pause"),
  now: icon("now"),
  back: icon("stepBack"),
  forward: icon("stepForward"),
  review: icon("walk"),
  diff: icon("diff"),
  seen: icon("seen"),
  check: icon("check"),
  filter: icon("filter"),
  light: icon("sun"),
  dark: icon("moon"),
  system: icon("system"),
  keys: icon("keys"),
};

function commands() {
  const node = selectedNode();
  const present = state.moment === null;
  /** @type {import("./palette.js").Command[]} */
  const list = [];
  /** @param {string} group @param {string} id @param {string} label @param {() => void} run @param {Partial<import("./palette.js").Command>} [more] */
  const add = (group, id, label, run, more = {}) => list.push({ group: t(group), id, label, run, words: id.replace(/-/g, " "), ...more });

  TYPES.forEach((type, i) =>
    add("pal.g.filter", "type-" + type, t("type." + type), () => setFilter(state.filter === type ? null : type), {
      icon: glyph(type, 16),
      keys: [String(i + 1)],
      checked: state.filter === type,
      words: "filter type legend " + type,
    }),
  );

  if (node) {
    const goal = node.type === "prompt" ? node.parent : node.type === "goal" ? node : null;
    const open = state.open.includes(node.id);
    add("pal.g.node", "open-node", t(open ? "pal.close" : "pal.open"), () => toggleOpen(node.id), { icon: ICONS.open, keys: ["Enter"], words: "open close" });
    add("pal.g.node", "focus-selection", t("help.focus"), zoomToSelection, { icon: ICONS.focus, keys: ["Shift", "2"] });
    add("pal.g.node", "limit-chain", t("help.chain"), () => setChain(!state.chain), { icon: ICONS.chain, keys: ["C"], checked: state.chain });
    if (goal?.prompts.length) add("pal.g.node", "prompts", t("help.prompts"), () => togglePrompts(), { icon: ICONS.prompts, keys: ["Shift", "P"] });
    if (node.type === "goal" && (node.goals.length || node.outputs.length)) {
      add("pal.g.node", "fold", t("help.fold"), () => toggleFold(), { icon: ICONS.fold, keys: ["F"] });
      add("pal.g.node", "branch", t("pal.branch"), () => pickBranch(node), { icon: ICONS.select, words: "select pick branch subtree" });
    }
    if (present && !node.ghost && !savedAt) add("pal.g.node", "comment", t("pal.comment"), commentHere, { icon: ICONS.comment, keys: ["A"] });
    if (open && panels.canDiff(node.id)) add("pal.g.node", "diff", t("pal.diff"), () => panels.toggleDiff(node.id), { icon: ICONS.diff, words: "diff changes compare" });
  }

  if (state.picked.size) {
    if (present && !savedAt) add("pal.g.picked", "comment-picked", t("pal.comment"), commentPicked, { icon: ICONS.comment, keys: ["A"], words: "comment nodes picked" });
    add("pal.g.picked", "focus-picked", t("help.focus"), zoomToSelection, { icon: ICONS.focus, keys: ["Shift", "2"] });
  }
  add("pal.g.map", "pick-all", t("help.all"), pickAll, { icon: ICONS.select, keys: [MOD, "A"], words: "select all pick everything" });
  add("pal.g.map", "fit-all", t("help.fit"), () => fitAll(), { icon: ICONS.fit, keys: ["Shift", "1"] });
  if (steps.length) add("pal.g.map", "undo", t("ctl.undo"), () => step(true), { icon: ICONS.undo, keys: [MOD, "Z"], words: "undo back" });
  if (unsteps.length) add("pal.g.map", "redo", t("ctl.redo"), () => step(false), { icon: ICONS.redo, keys: [MOD, "Shift", "Z"], words: "redo again" });
  if (!savedAt && (Object.keys(state.arranged.order).length || Object.keys(state.arranged.sides).length))
    add("pal.g.map", "reset-order", t("pal.resetOrder"), resetOrder, { icon: ICONS.undo, words: "reset order arrange sides creation" });
  add("pal.g.map", "zoom-in", t("ctl.in"), () => zoom(1.25), { icon: ICONS.in, keys: ["+"] });
  add("pal.g.map", "zoom-out", t("ctl.out"), () => zoom(0.8), { icon: ICONS.out, keys: ["−"] });
  add("pal.g.map", "actual-size", t("ctl.actual"), () => zoom(1 / camera.scale()), { icon: ICONS.actual, keys: ["Shift", "0"] });
  if (!savedAt) add("pal.g.map", "save-file", t("ctl.save"), () => void saveAsFile(), { icon: ICONS.save, words: "save download export file html" });
  add("pal.g.map", "grid", t("pal.grid"), () => setGrid(!gridOn()), { icon: ICONS.grid, checked: gridOn() });

  const playing = timeline.playing();
  add("pal.g.time", "play", t(playing ? "pal.pause" : "help.play"), () => timeline.toggle(), { icon: playing ? ICONS.pause : ICONS.play, keys: ["K"] });
  if (!atRest()) add("pal.g.time", "now", t("help.now"), toRest, { icon: ICONS.now, keys: ["End"] });
  add("pal.g.time", "step-back", t("pal.stepBack"), () => timeline.step(-1), { icon: ICONS.back, keys: [","] });
  add("pal.g.time", "step-forward", t("pal.stepForward"), () => timeline.step(1), { icon: ICONS.forward, keys: ["."] });
  if (state.filter || state.lit || state.fresh.size) add("pal.g.time", "walk", t("pal.walk"), () => walkLit(1), { icon: ICONS.review, keys: ["N"] });
  if (state.seen >= 0 && state.seen < state.history.last)
    add("pal.g.time", "seen", t("pal.seen"), () => {
      timeline.stop();
      seek(state.seen, { step: true });
    }, { icon: ICONS.seen, words: "last seen since" });
  if (state.fresh.size || (state.seen >= 0 && state.seen < state.history.last))
    add("pal.g.time", "seen-all", t("pal.seenAll"), seenAll, { icon: ICONS.check, words: "mark read seen new changed" });
  for (const kind of FILTERS) {
    const n = filterCount(kind);
    if (n) add("pal.g.filter", "filter-" + kind, t("flt." + kind), () => setFilter(state.filter === kind ? null : kind), { icon: ICONS.filter, checked: state.filter === kind, count: n, words: "filter " + kind });
  }

  for (const [key, tool] of Object.entries(TOOL_KEYS))
    if (!savedAt || tool === "select" || tool === "hand")
      add("pal.g.draw", "tool-" + tool, t("draw." + tool), () => setTool(tool), { icon: ICONS[tool], keys: [key.toUpperCase()], checked: state.tool === tool, words: "draw tool " + tool });
  if (ink.picked().length && !savedAt) add("pal.g.draw", "ink-delete", t("draw.delete"), () => ink.removePicked() && syncDraw(), { icon: ICONS.trash, keys: ["Delete"], words: "delete remove drawing" });
  if (!savedAt)
    for (const tone of /** @type {const} */ (["orange", "blue"]))
      add("pal.g.draw", "ink-" + tone, t("draw." + tone), () => {
        ink.setInk(ink.ink() === tone ? "ink" : tone);
        if (state.tool !== "pen" && state.tool !== "text") setTool("pen");
        syncDraw();
      }, { icon: ICONS.pen, checked: ink.ink() === tone, words: tone + " colour color ink" });
  add("pal.g.draw", "ink-hide", t(ink.hidden() ? "draw.show" : "draw.hide"), () => setInkHidden(!ink.hidden()), { icon: ICONS.eye, keys: ["Shift", "H"], words: "hide show drawings" });

  for (const v of /** @type {const} */ (["light", "dark", "system"]))
    add("pal.g.look", "theme-" + v, t("pal.theme." + v), () => setTheme(v), { icon: ICONS[v], checked: theme() === v, words: "theme " + v + " 主题" });
  for (const next of /** @type {const} */ (["auto", "en", "zh-CN"]))
    add("pal.g.look", "language-" + next, LANGUAGES[next], () => setLanguage(next), {
      icon: ICONS.text, checked: languagePreference() === next,
      words: "language 语言 " + (next === "zh-CN" ? "Chinese" : LANGUAGES[next]),
    });
  for (const on of [false, true])
    add("pal.g.lit", on ? "lit-only" : "lit-dim", t(on ? "lit.only" : "lit.dim"), () => setOnly(on), { icon: on ? ICONS.filter : ICONS.eye, keys: ["O"], checked: state.only === on, words: "lit dim only fold" });
  add("pal.g.help", "help", t("ctl.help"), () => toggleHelp(), { icon: ICONS.keys, keys: ["?"], words: "help keyboard shortcuts" });
  return list;
}


const status = $(".status");
const chainSlip = document.createElement("div");
chainSlip.className = "chain-slip slip";
chainSlip.hidden = true;
status.append(chainSlip);
chainSlip.addEventListener("click", (e) => /** @type {HTMLElement} */ (e.target).closest("button") && setChain(false));

/** @param {boolean} on */
function setChain(on) {
  if (on === state.chain || (on && !state.selected)) return;
  state.chain = on;
  fitted = false;
  render();
}

function showChain() {
  const node = selectedNode();
  chainSlip.hidden = !state.chain || !node;
  panels.syncChain();
  if (!node || !state.chain) return;
  const n = limitChain(node).reduce((sum, link) => sum + link.prompts.length, 0);
  chainSlip.innerHTML =
    typeMark("prompt") + "<span>" + esc(t("chain.on", node.meta.name, n)) + "</span>" +
    '<button class="txt">' + esc(t("chain.off")) + "<kbd>C</kbd></button>";
}

const noticeSlip = document.createElement("div");
noticeSlip.className = "notice slip";
noticeSlip.hidden = true;
status.append(noticeSlip);
let noticeTimer = 0;
/** @type {(() => string) | null} */
let noticeText = null;

/** @param {string} key @param {{stay?: boolean, args?: unknown[]}} [how] */
function notice(key, { stay = false, args = [] } = {}) {
  noticeText = () => t(key, ...args);
  noticeSlip.textContent = noticeText();
  noticeSlip.hidden = false;
  clearTimeout(noticeTimer);
  if (!stay) noticeTimer = window.setTimeout(() => (noticeSlip.hidden = true), 2600);
}


function treeAt() {
  const metas = state.moment === null ? state.graph.nodes : state.history.metasAt(state.moment);
  const ghost = state.moment === null ? ghostMeta() : null;
  return buildTree(ghost ? [...metas, ghost] : metas, state.history.events, state.arranged.order);
}

function ghostMeta() {
  const meta = state.ghost ? lastMeta(state.ghost) : null;
  const living = new Set(state.graph.nodes.map((/** @type {any} */ m) => m.id));
  if (!meta || living.has(meta.id)) return null;
  let parent = meta.parent;
  while (parent && !living.has(parent)) parent = lastMeta(parent)?.parent ?? null;
  return { ...meta, parent, ghost: true };
}

/** @param {string | null} id @param {string | null} anchor */
function setGhost(id, anchor) {
  if (id === state.ghost) return;
  state.ghost = id;
  state.tree = treeAt();
  if (state.selected && !state.tree.byId.has(state.selected)) state.selected = null;
  render(anchor ?? anchorInView(), { hold: true });
}

/** @param {number | null} index @param {{step?: boolean}} [how] */
function seek(index, { step = false } = {}) {
  if (index !== null && index >= state.history.last) index = null;
  if (index === state.moment) return;
  if (index !== null && state.lit) {
    turnCard.hide();
    state.lit = null;
    renderLegend();
  }
  const from = state.moment ?? state.history.last;
  state.moment = index;
  const anchor = anchorInView();
  state.tree = treeAt();
  panels.refresh();
  render(anchor, { hold: true });
  timeline.show();
  if (step) {
    const to = index ?? state.history.last;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    flash(state.history.changedBetween(lo, hi).keys());
  }
}

/** @param {Iterable<string>} ids */
function flash(ids) {
  const spots = new Set();
  for (const id of ids) {
    let node = state.tree.byId.get(id);
    while (node && !map.elementOf(node.id)) node = node.parent;
    if (node) spots.add(node.id);
  }
  map.flash(spots);
}

function anchorInView() {
  if (state.selected && map.has(stillPoint(state.selected) ?? "")) return state.selected;
  const area = screenArea();
  const cx = (area.left + area.right) / 2;
  const cy = (area.top + area.bottom) / 2;
  let best = null;
  let bestD = Infinity;
  for (const id of state.tree.byId.keys()) {
    if (!map.has(id)) continue;
    const r = map.rectOf(id);
    if (!r) continue;
    const s = camera.toScreen(r);
    const d = Math.hypot((s.left + s.right) / 2 - cx, (s.top + s.bottom) / 2 - cy);
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}


const seenKey = () => "tent.seen:" + (state.graph?.workspace?.root ?? "");

function recallSeen() {
  let id = null;
  try {
    id = localStorage.getItem(seenKey());
  } catch {}
  state.seen = id ? state.history.indexOf(id) : -1;
  state.fresh = state.seen >= 0 ? new Set(state.history.changedBetween(state.seen).keys()) : new Set();
  rememberSeen();
}

function seenAll() {
  state.seen = state.history.last;
  state.fresh = new Set();
  rememberSeen();
  if (state.filter === "changes") setFilter(null);
  timeline.refresh();
  panels.refresh(state.open);
  renderFilters();
  render(null, { hold: true });
}

function rememberSeen() {
  const last = state.history.events.at(-1);
  if (!last || document.visibilityState !== "visible") return;
  try {
    localStorage.setItem(seenKey(), last.id);
  } catch {}
}
document.addEventListener("visibilitychange", rememberSeen);


function listen() {
  const source = openEvents();
  source.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (!data.changes || !state.history.push(data)) return;
    state.resplit = true;
    const now = new Map(state.graph.nodes.map((/** @type {any} */ m) => [m.id, m]));
    /** @type {string[]} */
    const touched = [];
    for (const change of data.changes) {
      if (!change.id) continue;
      if (change.after) now.set(change.id, change.after);
      else now.delete(change.id);
      touched.push(change.id);
    }
    state.graph.nodes = [...now.values()];
    for (const id of touched) state.fresh.add(id);
    rememberSeen();
    timeline.refresh();
    if (state.moment !== null) {
      panels.refresh();
      return;
    }
    const anchor = anchorInView();
    state.tree = treeAt();
    panels.refresh(touched.filter((id) => state.open.includes(id)));
    render(anchor, { hold: true });
    renderFilters();
    flash(touched);
  };
  source.addEventListener("comments", (message) => {
    const data = JSON.parse(/** @type {MessageEvent} */ (message).data);
    state.comments = asComments(data.comments);
    commentsChanged();
  });
  source.addEventListener("sessions", (message) => {
    const data = JSON.parse(/** @type {MessageEvent} */ (message).data);
    state.graph.sessions = data.sessions ?? [];
    setSessions(state.graph.sessions);
    corner();
    timeline.wake();
    turnCard.update(state.turns);
  });
  source.addEventListener("shown", (message) => {
    const before = showings();
    setShown(JSON.parse(/** @type {MessageEvent} */ (message).data).shown);
    if (state.lit?.from === "shown") state.lit.ids = new Set(shownIds(state.lit.key));
    if (state.moment !== null) return;
    render(null, { hold: true });
    const fresh = [...showings()].filter((one) => !before.has(one));
    for (const f of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".sf")))
      if (fresh.includes(f.closest("[data-id]")?.getAttribute("data-id") + "|" + f.dataset.shown + "|" + state.shown[f.dataset.shown ?? ""]?.time)) f.classList.add("arrive");
  });
  source.addEventListener("points", (message) => {
    const points = JSON.parse(/** @type {MessageEvent} */ (message).data).points;
    if (points) state.points = asPoints(points);
    timeline.refresh();
  });
  source.addEventListener("turns", (message) => {
    const data = JSON.parse(/** @type {MessageEvent} */ (message).data);
    state.turns = asTurns(data.turns ?? []);
    timeline.refresh();
    corner();
    turnCard.update(state.turns);
    turnCard.place();
    if (state.moment === null) render(null, { hold: true });
  });
  source.addEventListener("touch", (message) => {
    const data = JSON.parse(/** @type {MessageEvent} */ (message).data);
    if (Array.isArray(data.nodes)) stir(data.nodes);
  });
  source.addEventListener("problems", (message) => {
    const data = JSON.parse(/** @type {MessageEvent} */ (message).data);
    state.graph.problems = data.problems;
    setProblems(data.problems);
    corner();
    panels.refresh(state.open);
    render(null, { hold: true });
  });
}

/** @param {string} time */
function clockText(time) {
  return dateText(new Date(time), { hour: "2-digit", minute: "2-digit" });
}
