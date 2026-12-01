
import { savedAt } from "./api.js";
import { dateText, t } from "./i18n.js";
import { escapeHtml as esc } from "./markdown.js";
import { tally } from "./history.js";
import { icon } from "./icons.js";
import { hueOf, pet } from "./pet.js";
import { nameOf } from "./sessions.js";
import { glyph } from "./glyph.js";

const END = 0.97;
const PLAY_MS = 19000;
const BEAD_D = 10;
const BEAD_SLIDE = 16;
const SETTLE_AFTER = 120;
const SETTLE_MS = 150;
const NEAR = 8;
const BEAD_GAP = 28;
const DOT = 8;
const FACE = 14;
const GROW_FROM = 9;
const GROW_TO = 24;
const END_GRIP = 16;
const PEEK_NAMES = 3;
const MOST = 400;
const KIND_ORDER = { add: 0, delete: 1, edit: 2 };

/**
 * @typedef {{id: string, time: string, session: string | null, title: string | null, files: {path: string, nodes: string[]}[],
 *   events: string[], hasExplanation: boolean, request: Request | null}} Turn
 * @typedef {{to: string | null, delivery: {state: "sending" | "delivered", at?: string} | {state: "failed", reason: string, detail: string}}} Request
 * @typedef {{id: string, name: string, type: string, kind: "add" | "edit" | "delete"}} PointNode
 * @typedef {PointNode & {key: string, time: string, edits: number, rank: number, turn: string | null, session: string | null, nodes: PointNode[]}} Point
 * @typedef {{points: Point[], stretches: {start: string, end: string}[]}} Points
 * @typedef {{keys: string[], x: number, lo: number, hi: number, h: number, kids: Tree[], kind: "add" | "edit" | "delete",
 *   sessions: Map<string, {n: number, last: string}>, session: string | null}} Tree
 * @typedef {{ids: string[], a: number, b: number, x: number, h: number, faded: boolean, tree: Tree}} Group
 */

/**
 * @param {{history: () => import("./history.js").History, moment: () => number | null,
 *   seen: () => number, seek: (index: number | null, how?: {step?: boolean}) => void,
 *   playing?: (on: boolean) => void, turns: () => Turn[], points: () => Points, lit: () => string | null, chosen: () => string | null,
 *   home: () => void, pick: (point: Point) => void, pickGroup: (points: Point[]) => void,
 *   running: (key: string) => boolean, peek: (points: Point[] | null) => void}} deps
 */
export function createTimeline(deps) {
  const el = document.createElement("footer");
  el.className = "timeline";
  el.innerHTML =
    '<button class="icon tl-play" data-tip="time.play" data-key="K"><span class="play">' + icon("play") + '</span><span class="pause">' + icon("pause") + "</span></button>" +
    '<div class="tl-track" tabindex="0" role="slider" aria-valuemin="0">' +
    '<svg class="tl-cone" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon/><line x1="0" y1="0" y2="100"/><line x1="100" y1="0" y2="100"/></svg>' +
    '<div class="tl-view"><div class="tl-strip">' +
    '<div class="tl-days"></div><i class="tl-seen"></i><i class="tl-handle"></i><div class="tl-beads"></div><div class="tl-beads tl-groups"></div>' +
    '</div><i class="tl-fade left"></i><i class="tl-fade right"></i></div>' +
    '<div class="tl-tip"></div><i class="tl-aim"></i><div class="tl-peek slip" aria-hidden="true"></div>' +
    '<div class="tl-over"><div class="tl-lens" data-tip="time.section"></div><div class="tl-marks"></div></div></div>' +
    '<button class="txt tl-now"' + (savedAt ? ">" + esc(t("ws.saved", savedAt)) : ' data-t="time.now">') + "</button>" +
    '<span class="tl-zoom" data-tip="time.zoom"></span>';
  document.body.append(el);
  const banner = document.createElement("div");
  banner.className = "moment slip";
  banner.hidden = true;
  (document.querySelector(".status") ?? document.body).append(banner);

  const track = /** @type {HTMLElement} */ (el.querySelector(".tl-track"));
  const days = /** @type {HTMLElement} */ (el.querySelector(".tl-days"));
  const seenMark = /** @type {HTMLElement} */ (el.querySelector(".tl-seen"));
  const handle = /** @type {HTMLElement} */ (el.querySelector(".tl-handle"));
  const tip = /** @type {HTMLElement} */ (el.querySelector(".tl-tip"));
  const aim = /** @type {HTMLElement} */ (el.querySelector(".tl-aim"));
  const peekEl = /** @type {HTMLElement} */ (el.querySelector(".tl-peek"));
  const nowButton = /** @type {HTMLButtonElement} */ (el.querySelector(".tl-now"));
  const playButton = /** @type {HTMLButtonElement} */ (el.querySelector(".tl-play"));
  const beads = /** @type {HTMLElement} */ (el.querySelector(".tl-beads"));
  const groups = /** @type {HTMLElement} */ (el.querySelector(".tl-groups"));
  const strip = /** @type {HTMLElement} */ (el.querySelector(".tl-strip"));
  const lens = /** @type {HTMLElement} */ (el.querySelector(".tl-lens"));
  const marks = /** @type {HTMLElement} */ (el.querySelector(".tl-marks"));
  const cone = /** @type {SVGElement} */ (el.querySelector(".tl-cone"));
  const zoomText = /** @type {HTMLElement} */ (el.querySelector(".tl-zoom"));

  /** @type {number[]} */
  let xs = [];
  /** @type {Map<string, number>} */
  let beadXs = new Map();
  /** @type {Map<string, Point>} */
  let byKey = new Map();
  let timer = 0;
  let dragging = false;
  let closeTimer = 0;
  let keyed = false;
  /** @type {string | null} */
  let sessionShown = null;
  /** @type {Set<string> | null} */
  let touching = null;
  let zoom = 1;
  let from = 0;
  let sized = false;
  let opening = 1;
  let tightest = 1;
  /** @type {number | null | undefined} */
  let followed;
  /** @type {string | null | undefined} */
  let followedLit;
  let tickedFor = 0;
  /** @type {{tree: Tree, faded: boolean}[]} */
  let trees = [];
  /** @type {Group[]} */
  let merged = [];
  /** @type {HTMLElement[]} */
  let groupEls = [];
  /** @type {Map<Tree, HTMLElement>} */
  let groupFor = new Map();
  /** @type {Map<string, number>} */
  let groupOf = new Map();
  /** @type {Map<string, number>} */
  let shownX = new Map();
  /** @type {Tree[]} */
  let joins = [];
  /** @type {Map<Tree, number>} */
  let joined = new Map();
  let settleTimer = 0;
  let settling = 0;

  function place() {
    const events = deps.history().events;
    const turns = deps.turns();
    const first = Math.min(...turns.map((turn) => Date.parse(turn.time)));
    const times = [...events.map((e) => Date.parse(e.time)), ...turns.map((turn) => Date.parse(turn.time))]
      .map((time) => Math.max(time, first))
      .sort((a, b) => a - b);
    /** @type {Map<number, number>} */
    const at = new Map();
    let total = 0;
    times.forEach((time, i) => {
      if (i && time > first) total += Math.sqrt(Math.min(6 * 3600, Math.max(1, (time - times[i - 1]) / 1000)));
      at.set(time, total);
    });
    const x = (/** @type {string} */ time) => (total ? ((at.get(Math.max(Date.parse(time), first)) ?? total) / total) * END : END);
    xs = events.map((e) => x(e.time));
    byKey = new Map(deps.points().points.map((p) => [p.key, p]));
    beadXs = new Map([...byKey.values()].map((p) => [p.key, x(p.time)]));
    const sorted = [...beadXs.values()].sort((a, b) => a - b);
    tightest = 1;
    for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] > 1e-9) tightest = Math.min(tightest, sorted[i] - sorted[i - 1]);
  }

  // Deep enough that the closest two points that differ in time stand a face apart.
  const most = () => Math.min(MOST, Math.max(1, GROW_TO / (tightest * (track.clientWidth || innerWidth))));

  /** @param {number} z @param {number} start */
  function setSection(z, start) {
    const was = zoom;
    zoom = Math.min(Math.max(1, z), most());
    if (Math.abs(zoom - was) > 1e-6) drawDays();
    from = Math.min(Math.max(0, start), 1 - 1 / zoom);
    strip.style.width = (zoom * 100).toFixed(4) + "%";
    strip.style.transform = from ? "translateX(" + (-from * 100).toFixed(4) + "%)" : "";
    el.classList.toggle("zoomed", zoom > 1.0001);
    el.classList.toggle("more-left", from > 1e-4);
    el.classList.toggle("more-right", from < 1 - 1 / zoom - 1e-4);
    lens.style.left = pct(from);
    lens.style.width = pct(1 / zoom);
    marks.style.setProperty("--a", pct(from));
    marks.style.setProperty("--b", pct(from + 1 / zoom));
    const a = (from * 100).toFixed(3);
    const b = ((from + 1 / zoom) * 100).toFixed(3);
    cone.querySelector("polygon")?.setAttribute("points", "0,0 100,0 " + b + ",100 " + a + ",100");
    cone.querySelectorAll("line")[0].setAttribute("x2", a);
    cone.querySelectorAll("line")[1].setAttribute("x2", b);
    zoomText.textContent = "×" + (zoom < 10 ? zoom.toFixed(1) : String(Math.round(zoom)));
    tickBeads();
    sayPlay();
    el.dispatchEvent(new Event("section"));
  }

  function sayPlay() {
    const still = !timer && !stretch();
    playButton.disabled = still;
    playButton.dataset.tip = timer ? "time.pause" : still ? "time.still" : "time.play";
    playButton.dataset.key = still ? "" : "K";
    playButton.setAttribute("aria-label", t(playButton.dataset.tip));
  }

  function plant() {
    trees = [];
    for (const faded of [false, true]) {
      const list = [...byKey.values()].filter((p) => faint(p) === faded).sort((a, b) => (beadXs.get(a.key) ?? END) - (beadXs.get(b.key) ?? END));
      const tree = gather(
        list.map((p) => ({ keys: [p.key], x: beadXs.get(p.key) ?? END, lo: 0, hi: 0, h: 0, kids: [], kind: p.kind, sessions: new Map(p.session ? [[p.session, { n: 1, last: p.time }]] : []), session: p.session })),
      );
      if (tree) trees.push({ tree, faded });
    }
    joins = [];
    const collect = (/** @type {Tree} */ tree) => {
      if (!tree.kids.length) return;
      joins.push(tree);
      tree.kids.forEach(collect);
    };
    trees.forEach(({ tree }) => collect(tree));
    joined = new Map();
  }

  /** @param {Tree} tree @param {number} px */
  const joining = (tree, px) => ease((BEAD_SLIDE - tree.h * px) / (BEAD_SLIDE - BEAD_D));

  function tickBeads(again = false) {
    const px = (track.clientWidth || innerWidth) * zoom;
    if (!again && px === tickedFor) return;
    const was = tickedFor;
    tickedFor = px;
    cancelAnimationFrame(settling);
    clearTimeout(settleTimer);
    if (again || !was || !joined.size) {
      for (const tree of joins) joined.set(tree, Math.round(joining(tree, px)));
      return draw();
    }
    const step = Math.abs(Math.log(px / was)) * 4;
    for (const tree of joins) {
      const k = joined.get(tree) ?? 0;
      const to = joining(tree, px);
      joined.set(tree, k + Math.max(-step, Math.min(step, to - k)));
    }
    draw();
    settleTimer = window.setTimeout(settle, SETTLE_AFTER);
  }

  function settle() {
    const px = tickedFor;
    const moves = joins.map((tree) => ({ tree, a: joined.get(tree) ?? 0, b: Math.round(joining(tree, px)) })).filter((m) => m.a !== m.b);
    if (!moves.length) return;
    const start = performance.now();
    const frame = (/** @type {number} */ now) => {
      const e = ease(Math.min(1, (now - start) / SETTLE_MS));
      for (const m of moves) joined.set(m.tree, m.a + (m.b - m.a) * e);
      draw();
      if (e < 1) settling = requestAnimationFrame(frame);
    };
    settling = requestAnimationFrame(frame);
  }

  function draw() {
    /** @type {{tree: Tree, faded: boolean, x: number, s: number, g: number, o: number, h2: number, m: number}[]} */
    const units = [];
    /** @param {Tree} tree @param {{tree: Tree, k: number}[]} up @param {boolean} faded */
    const walk = (tree, up, faded) => {
      const k = tree.kids.length ? joined.get(tree) ?? 0 : 1;
      if (k < 1) return tree.kids.forEach((kid) => walk(kid, [{ tree, k }, ...up], faded));
      let x = tree.x;
      let s = grown(tree);
      let g = tree.session ? 0 : 1;
      let o = tree.kind === "delete" ? 1 : 0;
      let h2 = 0;
      let m = 0;
      for (const { tree: to, k: by } of up) {
        x += (to.x - x) * by;
        s += (grown(to) - s) * by;
        g += ((to.session ? 0 : 1) - g) * by;
        o += ((to.kind === "delete" ? 1 : 0) - o) * by;
        if (!m && by > 0 && to.session && to.session !== tree.session) {
          h2 = hueOf(to.session);
          m = by;
        }
      }
      units.push({ tree, faded, x, s, g, o, h2, m });
    };
    for (const { tree, faded } of trees) walk(tree, [], faded);
    merged = [];
    shownX = new Map();
    const looks = (/** @type {HTMLElement} */ one, /** @type {{tree: Tree, x: number, s: number, g: number, o: number, h2: number, m: number}} */ u) => {
      one.style.left = pct(u.x);
      one.style.setProperty("--g", (u.g * 100).toFixed(1) + "%");
      one.style.setProperty("--o", u.o.toFixed(3));
      one.style.setProperty("--h", String(u.tree.session ? hueOf(u.tree.session) : u.h2));
      one.style.setProperty("--h2", String(u.m ? u.h2 : u.tree.session ? hueOf(u.tree.session) : 0));
      one.style.setProperty("--m", (u.m * 100).toFixed(1) + "%");
    };
    /** @type {Map<Tree, HTMLElement>} */
    const kept = new Map();
    groupEls = [];
    /** @type {typeof units} */
    const groupUnits = [];
    for (const u of units) {
      if (!u.tree.kids.length) {
        shownX.set(u.tree.keys[0], u.x);
        continue;
      }
      const i = merged.length;
      merged.push({ ids: u.tree.keys, a: u.tree.lo, b: u.tree.hi, x: u.x, h: u.tree.h, faded: u.faded, tree: u.tree });
      let one = groupFor.get(u.tree);
      if (!one) {
        one = document.createElement("button");
        one.className = "tl-bead tl-group";
        groups.append(one);
      }
      one.classList.toggle("faint", u.faded);
      one.dataset.group = String(i);
      looks(one, u);
      kept.set(u.tree, one);
      groupEls.push(one);
      groupUnits.push(u);
    }
    for (const [tree, one] of groupFor) if (!kept.has(tree)) one.remove();
    groupFor = kept;
    groupOf = new Map(merged.flatMap((group, i) => group.ids.map((id) => [id, i])));
    const byLeaf = new Map(units.filter((u) => !u.tree.kids.length).map((u) => [u.tree.keys[0], u]));
    const px = (track.clientWidth || innerWidth) * zoom;
    const at = units.map((u) => u.x).sort((a, b) => a - b);
    const room = (/** @type {number} */ x) => {
      const i = at.indexOf(x);
      return Math.min(i > 0 ? x - at[i - 1] : Infinity, i < at.length - 1 ? at[i + 1] - x : Infinity) * px;
    };
    for (const bead of /** @type {HTMLElement[]} */ ([...beads.children])) {
      const u = byLeaf.get(bead.dataset.key ?? "");
      bead.classList.toggle("grouped", !u);
      if (!u) continue;
      looks(bead, u);
      grow(bead, u.s, bead.dataset.session ? room(u.x) : 0);
    }
    groupUnits.forEach((u, i) => {
      const one = groupEls[i];
      const key = u.tree.sessions.size === 1 ? u.tree.session : null;
      grow(one, u.s, key ? room(u.x) : 0);
      for (const kind of ["add", "edit", "delete"]) one.classList.toggle("k-" + kind, u.tree.kind === kind);
      const look = key ? key + "|" + u.tree.keys.length + "|" + deps.running(key) : "";
      if (one.dataset.look === look) return;
      one.dataset.look = look;
      one.innerHTML = key ? pet(key, { size: FACE, running: deps.running(key) }) + '<b class="tl-n">' + u.tree.keys.length + "</b>" : "";
    });
    show();
  }

  /** A point grows from a dot into its session's face as the room around it opens, its eyes coming in over the second half. @param {HTMLElement} one @param {number} s @param {number} room */
  function grow(one, s, room) {
    const t = ease((room - GROW_FROM) / (GROW_TO - GROW_FROM));
    const dot = DOT * s;
    one.style.setProperty("--d", Math.max(dot, dot + (FACE - dot) * t).toFixed(2));
    one.style.setProperty("--t", t.toFixed(3));
    one.style.setProperty("--eyes", ease((t - 0.5) / 0.4).toFixed(3));
  }

  /** @param {string} id */
  const shownFor = (id) =>
    /** @type {HTMLElement | null} */ (groupOf.has(id) ? groupEls[/** @type {number} */ (groupOf.get(id))] : [...beads.children].find((b) => /** @type {HTMLElement} */ (b).dataset.key === id) ?? null);

  /** @param {number} clientX @param {number} clientY */
  function nearBead(clientX, clientY) {
    const row = beads.querySelector(".tl-bead")?.getBoundingClientRect();
    if (!row || Math.abs(clientY - (row.top + row.height / 2)) > row.height / 2 + 2) return null;
    const r = track.getBoundingClientRect();
    /** @type {HTMLElement | null} */
    let best = null;
    let gap = NEAR;
    const at = (/** @type {HTMLElement} */ bead) => {
      const group = bead.dataset.group === undefined ? null : merged[Number(bead.dataset.group)];
      return group ? group.x : shownX.get(bead.dataset.key ?? "") ?? END;
    };
    for (const bead of /** @type {HTMLElement[]} */ ([...beads.children, ...groupEls])) {
      if (bead.classList.contains("grouped")) continue;
      const d = Math.abs(r.left + (at(bead) - from) * zoom * r.width - clientX) + (bead.classList.contains("faint") ? NEAR / 2 : 0);
      if (d <= gap) {
        gap = d;
        best = bead;
      }
    }
    return best;
  }

/** @param {number} width */
  function size(width) {
    if (beadXs.size < 2 || !width) return;
    const at = [...beadXs.values()];
    const gap = ((Math.max(...at) - Math.min(...at)) * width) / (at.length - 1);
    opening = gap < BEAD_GAP ? Math.min(BEAD_GAP / Math.max(gap, 0.01), most()) : 1;
    if (sized) return;
    sized = true;
    if (opening > 1.0001) setSection(opening, 1);
  }

  /** @param {number} u */
  function reveal(u) {
    const span = 1 / zoom;
    if (u >= from - 1e-6 && u <= from + span + 1e-6) return;
    const pad = span * 0.15;
    setSection(zoom, u < from ? u - pad : u - span + pad);
  }

  function refresh() {
    const history = deps.history();
    const events = history.events;
    el.parentElement?.classList.toggle("bare", !deps.turns().length);
    const atEnd = from >= 1 - 1 / zoom - 1e-4;
    place();
    size(track.clientWidth || innerWidth);
    setSection(zoom, atEnd ? 1 : from);
    drawDays();
    beads.innerHTML = [...byKey.values()]
      .reverse()
      .map(
        (p) =>
          '<button class="tl-bead k-' + p.kind + (faint(p) ? " faint" : "") + '" data-key="' + esc(p.key) + '"' + (p.session ? ' data-session="' + esc(p.session) + '"' : "") +
          ' aria-label="' + esc(when(p.time) + " · " + named(p)) + '">' + (p.session ? pet(p.session, { size: FACE, running: deps.running(p.session) }) : "") + "</button>",
      )
      .join("");
    plant();
    tickBeads(true);
    marks.innerHTML = [...byKey.values()]
      .map(
        (p) =>
          '<i class="' + (p.session ? "" : "none") + (faint(p) ? " faint" : "") + '" data-key="' + esc(p.key) + '" style="left:' + pct(beadXs.get(p.key) ?? END) +
          ";--h:" + (p.session ? hueOf(p.session) : 0) + '"></i>',
      )
      .join("");
    const seen = deps.seen();
    seenMark.hidden = seen < 0 || seen >= history.last;
    if (!seenMark.hidden) seenMark.style.left = pct(xs[seen + 1]);
    seenMark.dataset.say = t("time.seen");
    track.setAttribute("aria-valuemax", String(history.last + 1));
    show();
  }

  function drawDays() {
    const width = track.clientWidth || innerWidth;
    let html = "";
    let lastDay = "";
    let lastLabel = -1;
    deps.history().events.forEach((event, i) => {
      const day = new Date(event.time).toDateString();
      if (day === lastDay) return;
      lastDay = day;
      if (lastLabel >= 0 && (xs[i] - lastLabel) * width * zoom <= 64) return;
      html += '<span style="left:' + pct(xs[i]) + '">' + esc(dayName(event.time)) + "</span>";
      lastLabel = xs[i];
    });
    days.innerHTML = html;
  }

  function show() {
    const history = deps.history();
    const moment = deps.moment();
    const at = moment === null ? 1 : xs[moment] ?? 1;
    handle.style.left = pct(at);
    const lit = deps.lit();
    if (moment !== followed) {
      followed = moment;
      if (!dragging) reveal(at);
    }
    if (lit !== followedLit) {
      followedLit = lit;
      const x = lit === null ? undefined : beadXs.get(lit);
      if (x !== undefined) reveal(x);
    }
    const chosen = deps.chosen();
    for (const bead of /** @type {HTMLElement[]} */ ([...beads.children])) {
      bead.classList.toggle("on", !chosen && bead.dataset.key === lit);
      bead.classList.toggle("chosen", bead.dataset.key === chosen);
    }
    merged.forEach((group, i) => {
      const one = groupEls[i];
      one?.classList.toggle("on", !chosen && !!lit && group.ids.includes(lit));
      one?.classList.toggle("chosen", !!chosen && group.ids.includes(chosen));
    });
    if (!savedAt) nowButton.disabled = moment === null;
    el.classList.toggle("past", moment !== null);
    track.setAttribute("aria-valuenow", String(moment === null ? history.last + 1 : moment));
    const label = moment === null ? t("time.now") : when(history.events[moment].time);
    if (savedAt) nowButton.textContent = t("ws.saved", savedAt);
    track.setAttribute("aria-valuetext", label);
    track.setAttribute("aria-label", t("time.axis"));
    el.classList.toggle("playing", !!timer);
    deps.playing?.(!!timer);
    sayPlay();
    banner.hidden = moment === null;
    if (moment !== null)
      banner.innerHTML =
        '<span class="moment-dot"></span><span>' + esc(t("time.viewing", when(history.events[moment].time))) + "</span>" +
        '<button class="icon" data-now data-tip="time.back" data-key="End" aria-label="' + esc(t("time.back")) + '">' + icon("close") + "</button>";
  }

  banner.addEventListener("click", (e) => {
    if (/** @type {HTMLElement} */ (e.target).closest("[data-now]")) deps.home();
  });

  /** @param {number} clientX */
  function indexAt(clientX) {
    const r = track.getBoundingClientRect();
    const x = from + (clientX - r.left) / r.width / zoom;
    const last = xs.length - 1;
    if (last < 0 || x >= (xs[last] + 1) / 2) return null;
    let best = 0;
    for (let i = 1; i <= last; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
    return best;
  }

  /** @param {HTMLElement} el */
  function spread(el) {
    const group = merged[Number(el.dataset.group)];
    const z0 = zoom;
    const f0 = from;
    const apart = (BEAD_SLIDE * 1.15) / Math.max(1e-9, group.h * (track.clientWidth || innerWidth));
    if (apart > most()) return deps.pickGroup(group.ids.map((id) => /** @type {Point} */ (byKey.get(id))));
    const z1 = Math.min(most(), Math.max(zoom, apart));
    const f1 = group.x - 1 / z1 / 2;
    const start = performance.now();
    const frame = (/** @type {number} */ now) => {
      const k = Math.min(1, (now - start) / 240);
      const e = 1 - (1 - k) ** 3;
      const z = z0 * (z1 / z0) ** e;
      const mid0 = f0 + 1 / z0 / 2;
      const mid1 = f1 + 1 / z1 / 2;
      setSection(z, mid0 + (mid1 - mid0) * e - 1 / z / 2);
      if (k < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  let peekAt = "";
  let peeking = "";
  let unpeekTimer = 0;

  /** @param {HTMLElement} bead */
  function peekOver(bead) {
    const id = bead.dataset.group === undefined ? bead.dataset.key ?? "" : "group:" + merged[Number(bead.dataset.group)]?.ids.join(",");
    clearTimeout(unpeekTimer);
    if (id === peekAt) return;
    peekAt = id;
    showPeek(id, bead);
  }

  /** @param {string} id @param {HTMLElement} bead */
  function showPeek(id, bead) {
    const group = bead.dataset.group === undefined ? null : merged[Number(bead.dataset.group)];
    const p = group ? null : byKey.get(id);
    if ((!group && !p) || dragging || (p && p.key === deps.chosen())) return unpeek();
    peeking = id;
    tip.classList.remove("on");
    peekEl.innerHTML = p ? onePeek(p) : groupPeek(/** @type {Group} */ (group));
    peekEl.classList.add("on");
    const r = track.getBoundingClientRect();
    const b = bead.getBoundingClientRect();
    const half = peekEl.offsetWidth / 2;
    peekEl.style.left = Math.min(innerWidth - 8 - half, Math.max(8 + half, b.left + b.width / 2)) - r.left + "px";
    deps.peek(p ? [p] : group ? group.ids.map((id) => /** @type {Point} */ (byKey.get(id))) : null);
  }

  /** @param {Point} p */
  function onePeek(p) {
    return (
      '<div class="tl-peek-head">' +
      (p.session ? pet(p.session, { size: 22, running: deps.running(p.session) }) + "<b>" + esc(nameOf(p.session)) + "</b>" : "") +
      "<time>" + esc(when(p.time)) + '</time></div><p class="tl-peek-node">' + glyph(p.type, 13) + "<span>" + esc(named(p)) + "</span><em>" + esc(kindWord(p)) + "</em></p>"
    );
  }

  /** @param {Group} group */
  function groupPeek(group) {
    const points = group.ids.map((id) => /** @type {Point} */ (byKey.get(id)));
    const times = points.map((p) => p.time).sort();
    const keys = [...new Set(points.map((p) => p.session ?? ""))].filter(Boolean);
    const top = [...points].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.rank - b.rank).slice(0, PEEK_NAMES);
    const rest = points.length - top.length;
    return (
      '<div class="tl-peek-head">' + keys.map((key) => pet(key, { size: 22, running: deps.running(key) })).join("") + "<b>" + esc(keys.map(nameOf).join(" · ")) + "</b></div>" +
      top.map((p) => '<p class="tl-peek-node">' + glyph(p.type, 13) + "<span>" + esc(named(p)) + "</span><em>" + esc(kindWord(p)) + "</em></p>").join("") +
      (rest ? '<p class="tl-peek-more">' + esc(t("tl.more", rest)) + "</p>" : "") +
      '<p class="tl-peek-span">' + esc(t("tl.points", points.length, when(times[0]), when(times[times.length - 1]))) + "</p>"
    );
  }

  /** @type {HTMLElement | null} */
  let nearEl = null;
  /** @param {HTMLElement | null} bead */
  function markNear(bead) {
    if (bead === nearEl) return;
    nearEl?.classList.remove("near");
    nearEl = bead;
    bead?.classList.add("near");
  }

  function leaveBead() {
    peekAt = "";
    if (!peeking) return;
    clearTimeout(unpeekTimer);
    unpeekTimer = window.setTimeout(unpeek, 120);
  }

  function unpeek() {
    clearTimeout(unpeekTimer);
    peekAt = "";
    if (!peeking) return;
    peeking = "";
    peekEl.classList.remove("on");
    deps.peek(null);
  }

  beads.addEventListener("click", (e) => {
    const bead = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest(".tl-bead"));
    const p = byKey.get(bead?.dataset.key ?? "");
    if (!p) return;
    stop();
    unpeek();
    deps.pick(p);
  });

  /** @param {number} clientX */
  function hover(clientX) {
    const index = indexAt(clientX);
    const history = deps.history();
    if (index === null) {
      tip.innerHTML = esc(t(deps.moment() === null ? "time.now" : "time.back"));
    } else {
      const event = history.events[index];
      tip.innerHTML = "<b>" + esc(t("time.goto", when(event.time))) + "</b> " + esc(describeTally(tally(event))) +
        (index === deps.seen() ? '<span class="tip-seen">' + esc(t("time.seen")) + "</span>" : "");
    }
    const r = track.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    const x = r.left + ((index === null ? 1 : xs[index]) - from) * zoom * r.width;
    tip.style.left = Math.min(innerWidth - 8 - half, Math.max(8 + half, x)) - r.left + "px";
    tip.classList.add("on");
    aim.style.left = x - r.left + "px";
    aim.classList.toggle("on", index !== null && index !== deps.moment());
  }

  function open() {
    clearTimeout(closeTimer);
    el.classList.add("open");
  }
  function close() {
    clearTimeout(closeTimer);
    closeTimer = window.setTimeout(() => {
      if (dragging || timer || (keyed && el.contains(document.activeElement))) return;
      el.classList.remove("open");
      tip.classList.remove("on");
    }, 260);
  }

  el.addEventListener("pointerenter", open);
  el.addEventListener("pointerleave", () => {
    markNear(null);
    tip.classList.remove("on");
    unpeek();
    close();
  });
  el.addEventListener("focusin", () => keyed && open());
  el.addEventListener("focusout", close);
  el.addEventListener("keydown", () => {
    keyed = true;
    open();
  });
  el.addEventListener("pointerdown", () => (keyed = false));
  addEventListener("keydown", (e) => e.key === "Tab" && (keyed = true), true);

  let pendingX = NaN;
  let raf = 0;
  const follow = () => {
    raf = 0;
    const index = indexAt(pendingX);
    if (index !== deps.moment()) deps.seek(index);
    hover(pendingX);
  };
  /** @type {{x: number, from: number} | null} */
  let panning = null;
  track.addEventListener("mousedown", (e) => e.button === 1 && e.preventDefault());
  track.addEventListener("pointerdown", (e) => {
    if (e.button === 0 || e.button === 1) getSelection()?.removeAllRanges();
    if (e.button === 1) {
      e.preventDefault();
      panning = { x: e.clientX, from };
      track.setPointerCapture(e.pointerId);
      el.classList.add("panning");
      tip.classList.remove("on");
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    stop();
    unpeek();
    const near = nearBead(e.clientX, e.clientY);
    if (near?.dataset.group) return spread(near);
    const p = byKey.get(near?.dataset.key ?? "");
    if (p) return deps.pick(p);
    dragging = true;
    track.setPointerCapture(e.pointerId);
    track.focus({ preventScroll: true });
    pendingX = e.clientX;
    follow();
  });
  track.addEventListener("pointermove", (e) => {
    if (panning) return setSection(zoom, panning.from - (e.clientX - panning.x) / (track.clientWidth * zoom));
    if (/** @type {HTMLElement} */ (e.target).closest(".tl-over, .tl-seen")) {
      unpeek();
      return void tip.classList.remove("on");
    }
    pendingX = e.clientX;
    const bead = dragging ? null : nearBead(e.clientX, e.clientY);
    markNear(dragging ? null : bead);
    if (dragging) {
      if (!raf) raf = requestAnimationFrame(follow);
    } else if (bead) peekOver(bead);
    else {
      leaveBead();
      if (!peeking) hover(e.clientX);
    }
  });
  const release = () => {
    dragging = false;
    panning = null;
    el.classList.remove("panning");
  };
  track.addEventListener("pointerleave", () => dragging || panning || tip.classList.remove("on"));
  track.addEventListener("pointerup", release);
  track.addEventListener("pointercancel", release);
  track.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      step(e.key === "ArrowLeft" ? -1 : 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      e.stopPropagation();
      stop();
      if (xs.length) deps.seek(0, { step: true });
    }
  });

  el.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const r = track.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.width : 1;
      if (e.ctrlKey) {
        const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const u = from + x / zoom;
        const z = Math.min(Math.max(1, zoom * Math.exp(-e.deltaY * unit * 0.001)), most());
        setSection(z, u - x / z);
      } else {
        const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
        setSection(zoom, from + d / (r.width * zoom));
      }
      tip.classList.remove("on");
      unpeek();
    },
    { passive: false },
  );

  const over = /** @type {HTMLElement} */ (el.querySelector(".tl-over"));
  /** @type {{how: "move" | "left" | "right", x: number, from: number, to: number} | null} */
  let lensDrag = null;
  /** @param {number} clientX @returns {"left" | "right" | "move" | null} */
  function lensPart(clientX) {
    const l = lens.getBoundingClientRect();
    const grip = Math.min(END_GRIP, l.width / 3);
    if (clientX >= l.left - 4 && clientX < l.left + grip) return "left";
    if (clientX > l.right - grip && clientX <= l.right + 4) return "right";
    return clientX > l.left && clientX < l.right ? "move" : null;
  }
  over.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    getSelection()?.removeAllRanges();
    const w = over.clientWidth;
    let part = lensPart(e.clientX);
    if (!part) {
      const r = over.getBoundingClientRect();
      setSection(zoom, (e.clientX - r.left) / w - 1 / zoom / 2);
      part = "move";
    }
    lensDrag = { how: part, x: e.clientX, from, to: from + 1 / zoom };
    over.setPointerCapture(e.pointerId);
    if (part !== "move") el.classList.add("sizing");
    tip.classList.remove("on");
  });
  over.addEventListener("pointermove", (e) => {
    if (!lensDrag) {
      const part = lensPart(e.clientX);
      over.style.cursor = part === "left" || part === "right" ? "ew-resize" : "";
      return;
    }
    const d = (e.clientX - lensDrag.x) / over.clientWidth;
    const least = 1 / most();
    if (lensDrag.how === "move") setSection(zoom, lensDrag.from + d);
    else if (lensDrag.how === "left") {
      const start = Math.min(Math.max(0, lensDrag.from + d), lensDrag.to - least);
      setSection(1 / (lensDrag.to - start), start);
    } else {
      const end = Math.max(Math.min(1, lensDrag.to + d), lensDrag.from + least);
      setSection(1 / (end - lensDrag.from), lensDrag.from);
    }
  });
  const letGo = () => {
    lensDrag = null;
    el.classList.remove("sizing");
  };
  over.addEventListener("pointerup", letGo);
  over.addEventListener("pointercancel", letGo);
  over.addEventListener("dblclick", () => setSection(1, 0));

  playButton.addEventListener("click", () => toggle());
  nowButton.addEventListener("click", () => deps.home());

  /** @param {number} by */
  function step(by) {
    stop();
    const history = deps.history();
    const moment = deps.moment();
    if (!history.events.length) return;
    const from = moment === null ? history.last : moment;
    const to = Math.max(0, Math.min(history.last, from + by));
    deps.seek(to >= history.last ? null : to, { step: true });
  }

  function stretch() {
    const events = deps.history().events;
    /** @type {number[]} */
    const inside = [];
    events.forEach((_, i) => {
      if (xs[i] >= from - 1e-6 && xs[i] <= from + 1 / zoom + 1e-6) inside.push(i);
    });
    if (!inside.length) return null;
    const first = inside[0];
    const last = inside[inside.length - 1];
    /** @type {Map<string, string>} */
    const owner = new Map();
    for (const turn of deps.turns()) for (const id of turn.events) owner.set(id, turn.id);
    /** @type {Map<string, number>} */
    const turnEnds = new Map();
    /** @type {Set<number>} */
    const ends = new Set([last]);
    events.forEach((event, i) => {
      const turn = owner.get(event.id);
      if (turn) turnEnds.set(turn, i);
      else if (i === events.length - 1 || owner.has(events[i + 1].id)) ends.add(i);
    });
    for (const i of turnEnds.values()) ends.add(i);
    return { first, steps: [...ends].filter((i) => i >= first && i <= last).sort((a, b) => a - b), toNow: from + 1 / zoom >= 1 - 1e-4 };
  }

  function toggle() {
    if (timer) return stop();
    const span = stretch();
    if (!span) return;
    const { first, steps, toNow } = span;
    const moment = deps.moment();
    if (moment === null || moment < first || moment >= steps[steps.length - 1]) deps.seek(first, { step: true });
    const ms = Math.max(250, Math.min(900, PLAY_MS / steps.length));
    open();
    timer = window.setInterval(() => {
      const at = deps.moment();
      const next = at === null ? undefined : steps.find((i) => i > at);
      if (next !== undefined) return deps.seek(next, { step: true });
      stop();
      if (toNow) deps.home();
    }, ms);
    show();
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = 0;
    show();
    close();
  }

  addEventListener("resize", () => refresh());

  /** @param {string} id */
  function beadRect(id) {
    const r = shownFor(id)?.getBoundingClientRect();
    if (!r) return null;
    const view = track.getBoundingClientRect();
    const x = r.left + r.width / 2;
    return x < view.left || x > view.right ? null : r;
  }

  /** @param {string | null} key */
  function showSession(key) {
    sessionShown = key;
    fade();
  }

  /** @param {Set<string> | null} turns */
  function followSelection(turns) {
    if (turns === touching || (turns && touching && turns.size === touching.size && [...turns].every((id) => touching?.has(id)))) return;
    touching = turns;
    fade();
  }

  /** @param {Point} p */
  function faint(p) {
    return (!!sessionShown && p.session !== sessionShown) || (!!touching && !(p.turn && touching.has(p.turn)));
  }

  function fade() {
    for (const bead of /** @type {HTMLElement[]} */ ([...beads.children, ...marks.children])) {
      const p = byKey.get(bead.dataset.key ?? "");
      bead.classList.toggle("faint", !!p && faint(p));
    }
    plant();
    tickBeads(true);
  }

  /** Eyes follow whether each point's session runs now. */
  function wake() {
    for (const face of /** @type {NodeListOf<SVGElement>} */ (beads.querySelectorAll("[data-session] > .pet")))
      face.classList.toggle("is-off", !deps.running(/** @type {HTMLElement} */ (face.parentElement).dataset.session ?? ""));
  }

  return {
    refresh,
    wake,
    show,
    step,
    toggle,
    stop,
    beadRect,
    showSession,
    follow: followSelection,
    playing: () => !!timer,
    element: el,
    /** @param {string | null} id */
    ring(id) {
      for (const bead of /** @type {NodeListOf<HTMLElement>} */ (el.querySelectorAll(".tl-bead.ringed"))) bead.classList.remove("ringed");
      if (id) for (const p of byKey.values()) if (p.turn === id) shownFor(p.key)?.classList.add("ringed");
    },
    unpeek,
  };
}

/** @param {number} x */
const pct = (x) => (x * 100).toFixed(3) + "%";

/** @param {number} k */
const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));

/** @param {Tree} tree */
const grown = (tree) => (tree.kids.length ? Math.min(2, 1 + Math.log2(tree.keys.length) / 6) : 1);

/**
 * Joins the two neighbours whose centres are closest, again and again. The height a pair joins at never falls
 * below the heights inside it, so zooming out only ever joins more.
 * @param {Tree[]} row
 */
function gather(row) {
  for (const leaf of row) leaf.lo = leaf.hi = leaf.x;
  while (row.length > 1) {
    let at = 0;
    let gap = Infinity;
    for (let i = 0; i + 1 < row.length; i++) {
      const d = row[i + 1].x - row[i].x;
      if (d < gap) {
        gap = d;
        at = i;
      }
    }
    const [a, b] = [row[at], row[at + 1]];
    const n = a.keys.length + b.keys.length;
    const sessions = new Map(a.sessions);
    for (const [key, c] of b.sessions) {
      const was = sessions.get(key);
      sessions.set(key, was ? { n: was.n + c.n, last: c.last > was.last ? c.last : was.last } : c);
    }
    /** @type {string | null} */
    let session = null;
    for (const [one, c] of sessions) {
      const best = session ? /** @type {{n: number, last: string}} */ (sessions.get(session)) : null;
      if (!best || c.n > best.n || (c.n === best.n && c.last > best.last)) session = one;
    }
    row.splice(at, 2, {
      keys: [...a.keys, ...b.keys],
      x: (a.x * a.keys.length + b.x * b.keys.length) / n,
      lo: a.lo,
      hi: b.hi,
      h: Math.max(gap, a.h, b.h),
      kids: [a, b],
      kind: a.kind === "add" || b.kind === "add" ? "add" : a.kind === "delete" && b.kind === "delete" ? "delete" : "edit",
      sessions,
      session,
    });
  }
  return row[0] ?? null;
}

/** @param {Point} p */
export const named = (p) => (p.nodes.length ? t("pt.bulk", p.name, p.nodes.length - 1) : p.name);

/** @param {PointNode & {edits?: number}} p */
export function kindWord(p) {
  if (p.kind === "add") return t("pt.add");
  if (p.kind === "delete") return t("pt.delete");
  return (p.edits ?? 0) > 1 ? t("pt.edits", p.edits) : t("pt.edit");
}

/** @param {string} time */
export function when(time) {
  return dateText(new Date(time), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** @param {string} time */
function dayName(time) {
  return dateText(new Date(time), { month: "short", day: "numeric" });
}

/** @param {{created: number, changed: number, deleted: number}} n */
function describeTally(n) {
  return [
    n.created ? t("time.created", n.created) : "",
    n.changed ? t("time.changed", n.changed) : "",
    n.deleted ? t("time.deleted", n.deleted) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
