
import { SIZES } from "./map.js";

const FLOOR = [14, 11, 10.5, 10.5];
const FAR = [16, 13, 12, 12];
const ROOM = 1;
const AIR = 1.93;
const THIN = [0.5, 0.15];
const SPACE = 6;
const DOT = 2;
const MARK = 3.2;
const PAD = 2;
const INSET = 4;
const CLEAR = 14;
const EDGE = 6;
const GAP = 3;
const BESIDE = 8;
const FEW = 20;
const MIDDLE = 180;
const KNOCK = 5;
/** @param {number} k */
const rootDot = (k) => Math.max(5.5 * k, 2.6);
/** @param {Name} n */
const mid = (n) => (n.line ? n.line.y : n.item.lh / 2);

/**
 * @typedef {{id: string, node: import("./tree.js").TNode, el: HTMLElement, depth: number, x: number, y: number,
 *   cx: number, cy: number, w: number, lh: number, ph: number, bt: number, bb: number, gx: number, gy: number,
 *   nx: number, ne: number, rw: number, key: string, kids: Item[], panels: HTMLElement[], lines: {id: string, x: number, y: number}[],
 *   held: boolean, side: number}} Item
 * @typedef {{id: string, x: number, y: number}} Line
 * @typedef {{item: Item, level: number, size: number, band: number, el: HTMLElement, w: number, h: number, key: string,
 *   on: boolean, at: string, col: number, both: boolean, reach: number | null, max: string, line: Line | null, lit: boolean}} Name
 * @typedef {"bad" | "comment"} Mark
 */

/**
 * @param {HTMLElement} world
 * @param {{items: () => Map<string, Item>, marked: () => {selected: string | null, match: Set<string> | null, way: Set<string> | null, said: Set<string> | null,
 *   chosen: Set<string> | null}, peeked: () => Set<string> | null}} map
 * @param {{view: () => {x: number, y: number, k: number}, shown: () => Set<string> | null}} deps
 */
export function createFar(world, map, deps) {
  const layer = /** @type {HTMLElement} */ (world.querySelector("#far"));
  const [canvas, top] = /** @type {HTMLCanvasElement[]} */ ([...layer.querySelectorAll("canvas")]);
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  const ctxTop = /** @type {CanvasRenderingContext2D} */ (top.getContext("2d"));
  /** @type {Map<string, Name>} */
  const names = new Map();
  /** @type {Name[]} */
  let ranked = [];
  /** @type {[Set<string> | null, Set<string> | null, string | null]} */
  let rankedFor = [null, null, null, null];
  /** @type {Map<string, Mark>} */
  let marks = new Map();
  let far = [false, false, false, false];
  let placedAt = NaN;
  let stale = true;
  /** @type {Record<string, string> | null} */
  let colors = null;
  let dpr = 0;

  const dark = matchMedia("(prefers-color-scheme: dark)");
  const restyle = () => {
    colors = null;
    draw();
  };
  dark.addEventListener("change", restyle);
  new MutationObserver(restyle).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  addEventListener("resize", () => {
    dpr = 0;
    draw();
  });

  function changed() {
    stale = true;
  }

  /** @param {Map<string, Mark>} next */
  function setMarks(next) {
    marks = next;
  }

  function draw() {
    const { x, y, k } = deps.view();
    const next = SIZES.map((s, d) => s * k < FLOOR[d] - 0.01);
    for (let d = 0; d < 4; d++) if (next[d] !== far[d]) world.classList.toggle("far" + d, next[d]);
    const switched = next.map((f, d) => f !== far[d]);
    far = next;
    if (!far.some(Boolean)) {
      if (!canvas.hidden) {
        canvas.hidden = top.hidden = true;
        for (const n of names.values()) show(n, false, true);
        placedAt = NaN;
      }
      return;
    }
    canvas.hidden = top.hidden = false;
    const { match, said, selected } = map.marked();
    const shown = deps.shown();
    const relit = match !== rankedFor[0] || said !== rankedFor[1] || selected !== rankedFor[2] || shown !== rankedFor[3];
    if (stale || relit) rank();
    if (stale || relit || switched.includes(true) || k !== placedAt) place(k, x, y, switched);
    stale = false;
    follow(k);
    paint(x, y, k);
  }

  function rank() {
    const items = map.items();
    const { match, said, selected } = map.marked();
    const shown = deps.shown();
    rankedFor = [match, said, selected, shown];
    const named = (/** @type {string} */ id) => !!match?.has(id) || !!said?.has(id) || id === selected || !!shown?.has(id);
    /** @type {Map<string, {item: Item, line: Line | null, lit: boolean}>} */
    const wanted = new Map();
    for (const item of items.values()) {
      const lit = named(item.id);
      if (lit || (item.depth < 2 && item.node.type === "goal")) wanted.set(item.id, { item, line: null, lit });
      if ((match || said || selected || shown) && !item.held) for (const line of item.lines) if (named(line.id)) wanted.set(item.id + " " + line.id, { item, line, lit: true });
    }
    for (const [key, n] of names)
      if (!wanted.has(key)) {
        n.el.remove();
        names.delete(key);
      }
    ranked = [];
    for (const [key, { item, line, lit }] of wanted) {
      const node = line ? item.node.prompts.find((p) => p.id === line.id) : item.node;
      if (!node) continue;
      const level = Math.min(item.depth, 3);
      const size = line ? 3 : level;
      let n = names.get(key);
      if (!n) {
        const el = document.createElement("div");
        el.dataset.id = node.id;
        layer.insertBefore(el, top);
        n = { item, level, size, band: 0, el, w: 0, h: 0, key: "", on: false, at: "", col: 0, both: false, reach: null, max: "", line, lit };
        names.set(key, n);
      }
      n.item = item;
      n.level = level;
      n.size = size;
      n.line = line;
      n.lit = lit;
      n.band = line ? 0 : item.bb - item.bt;
      const right = !line && item.depth === 0 ? item.kids.filter((kid) => kid.side > 0) : [];
      n.col = right.length ? Math.min(...right.map((kid) => kid.x)) - item.x : 0;
      n.both = !line && right.length < (item.depth === 0 ? item.kids.length : 0);
      n.reach = !line && item.depth === 1 && item.kids.length ? reach(item) - item.x : null;
      const look = level + (line ? " " + line.id + " " + node.meta.name : item.key) + (lit ? " lit" : "");
      if (n.key !== look) {
        n.key = look;
        n.el.className =
          "far-name d" + size + " " + node.type + (item.depth === 0 && !line ? " root" : "") + (node.type === "goal" && !node.done ? " hollow" : "") +
          (node.ghost ? " ghost" : "") + (lit ? " lit" : "") + (n.on ? " on" : "");
        n.el.textContent = node.meta.name;
        n.el.title = n.reach !== null || n.both ? node.meta.name : "";
        n.w = 0;
      }
      n.el.classList.toggle("left", item.side < 0);
      ranked.push(n);
    }
    // Measured together: one layout for all the names that changed.
    const fresh = ranked.filter((n) => !n.w);
    for (const n of fresh) {
      n.w = n.el.offsetWidth;
      n.h = n.el.offsetHeight;
    }
    const few = ranked.filter((n) => n.lit).length <= FEW;
    const after = (/** @type {Name} */ n) => Number(few ? !n.lit : !!n.line || n.item.depth > 1);
    const root = (/** @type {Name} */ n) => Number(!n.line && n.item.depth === 0);
    ranked.sort((a, b) => root(b) - root(a) || after(a) - after(b) || Number(b.lit) - Number(a.lit) || a.level - b.level || b.band - a.band);
  }

  /** @param {number} k @param {number} x @param {number} y @param {boolean[]} switched */
  function place(k, x, y, switched) {
    placedAt = k;
    const air = ROOM + (AIR - ROOM) * Math.min(1, Math.max(0, (THIN[0] - k) / (THIN[0] - THIN[1])));
    /** @type {{l: number, r: number, t: number, b: number}[]} */
    const taken = [];
    const on = new Set();
    for (const n of ranked) {
      if (!far[n.level] || n.item.panels.length) continue;
      const { w, s, l } = room(n, n.item.x, k);
      if (!n.lit && !(n.item.depth === 0 && !n.line) && (n.band + SPACE) * k < air * n.h * s) continue;
      if (w < n.w && w < INSET + 5 + 2.5 * FAR[n.size]) continue;
      const m = (n.item.y + mid(n)) * k;
      const box = { l: l - PAD * s, r: l + (w + PAD) * s, t: m - (n.h / 2) * s, b: m + (n.h / 2) * s };
      if (taken.some((o) => o.l < box.r && box.l < o.r && o.t < box.b && box.t < o.b)) continue;
      taken.push(box);
      on.add(n);
    }
    for (const n of names.values()) {
      const want = on.has(n);
      if (n.on === want) continue;
      const sx = (n.item.x + (n.line ? n.line.x : n.item.nx)) * k + x;
      const sy = (n.item.y + mid(n)) * k + y;
      show(n, want, switched[n.level] || sx > innerWidth || sx + n.w < 0 || sy < -40 || sy > innerHeight + 40);
    }
  }

  /** @param {Name} n @param {boolean} on @param {boolean} now */
  function show(n, on, now) {
    if (n.on === on) return;
    n.on = on;
    n.el.classList.toggle("now", now);
    n.el.classList.toggle("on", on);
  }

  /** @param {number} k */
  function follow(k) {
    const { match, way, said, chosen } = map.marked();
    const peeked = map.peeked();
    for (const n of names.values()) {
      const id = n.line ? n.line.id : n.item.id;
      n.el.classList.toggle("dim", !!match && !match.has(id) && !way?.has(id));
      n.el.classList.toggle("said", !!said?.has(id));
      n.el.classList.toggle("chosen", !!chosen?.has(id));
      n.el.classList.toggle("peek", !!peeked?.has(id));
      if (!n.on) continue;
      const it = n.item;
      const { w, s, l } = room(n, it.cx, k);
      const at = "translate(" + l / k + "px," + (it.cy + mid(n)) + "px) scale(" + s / k + ") translate(0,-50%)";
      if (at !== n.at) n.el.style.transform = n.at = at;
      const max = w < n.w ? Math.floor(w) + "px" : "";
      if (max !== n.max) n.el.style.maxWidth = n.max = max;
    }
  }

  /** @param {Name} n @param {number} x0 @param {number} k */
  function room(n, x0, k) {
    const s = sizeAt(n.size, k) / FAR[n.size];
    const it = n.item;
    const dot = n.line ? n.line.x : it.node.type === "goal" ? null : it.gx;
    if (dot !== null) {
      const at = (x0 + dot) * k + it.side * BESIDE;
      return { w: n.w, s, l: it.side < 0 ? at + (INSET - n.w) * s : at - INSET * s };
    }
    if (it.side < 0) {
      const end = (x0 + it.ne) * k + INSET * s;
      const w = n.reach === null ? n.w : Math.min(n.w, (end - ((x0 + n.reach) * k - EDGE)) / s);
      return { w, s, l: end - w * s };
    }
    const l = (x0 + it.nx) * k - INSET * s;
    const col = (x0 + n.col) * k - CLEAR;
    if (n.both) {
      const w = Math.min(n.w, MIDDLE / s);
      return { w, s, l: (x0 + it.rw / 2) * k - (w * s) / 2 };
    }
    if (n.col && l + n.w * s > col) return { w: n.w, s, l: (x0 + it.gx) * k - rootDot(k) - GAP - n.w * s };
    const w = n.reach === null ? n.w : Math.min(n.w, ((x0 + n.reach) * k + EDGE - l) / s);
    return { w, s, l };
  }

  /** @param {number} x @param {number} y @param {number} k */
  function paint(x, y, k) {
    const W = innerWidth;
    const H = innerHeight;
    const fresh = dpr !== devicePixelRatio;
    dpr = devicePixelRatio;
    const at = "translate(" + -x / k + "px," + -y / k + "px) scale(" + 1 / k + ")";
    for (const [cv, cx] of /** @type {const} */ ([[canvas, ctx], [top, ctxTop]])) {
      if (fresh) {
        cv.width = Math.round(W * dpr);
        cv.height = Math.round(H * dpr);
        cv.style.width = W + "px";
        cv.style.height = H + "px";
      }
      cv.style.transform = at;
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx.clearRect(0, 0, W, H);
    }
    const c = (colors ??= read());
    const { selected, match, said } = map.marked();
    const items = map.items();

    /** @type {Map<string, {x: number, y: number}>} */
    const named = new Map();
    /** @type {Path2D | null} */
    let clip = null;
    for (const n of names.values()) {
      if (!n.on || !n.both) continue;
      const it = n.item;
      const { w, s, l } = room(n, it.cx, k);
      const m = (it.cy + it.lh / 2) * k + y;
      if (!clip) {
        clip = new Path2D();
        clip.rect(0, 0, W, H);
      }
      clip.rect(l + x - KNOCK, m - (n.h * s) / 2 - KNOCK, w * s + 2 * KNOCK, n.h * s + 2 * KNOCK);
      named.set(it.id, { x: l + x - KNOCK - MARK - 2, y: m });
    }
    ctx.save();
    if (clip) ctx.clip(clip, "evenodd");

    /** @type {Map<string, Path2D>} */
    const paths = new Map();
    /** @type {{x: number, y: number, mark: Mark | undefined, sel: boolean, a: number, out?: boolean}[]} */
    const loud = [];
    /** @param {string} style @param {number} a */
    const pathOf = (style, a) => {
      const key = style + "|" + a;
      let p = paths.get(key);
      if (!p) paths.set(key, (p = new Path2D()));
      return p;
    };
    for (const it of items.values()) {
      const level = Math.min(it.depth, 3);
      if (!far[level] || it.panels.length) continue;
      const node = it.node;
      const faint = node.ghost ? 0.45 : 1;
      const a = (match && !match.has(it.id) ? 0.3 : 1) * faint;
      const px = named.get(it.id)?.x ?? (it.cx + it.gx) * k + x;
      const py = named.get(it.id)?.y ?? (it.cy + it.gy) * k + y;
      if (px > -20 && px < W + 20 && py > -20 && py < H + 20) {
        const mark = marks.get(it.id);
        if (mark || it.id === selected) loud.push({ x: px, y: py, mark, sel: it.id === selected, a, out: node.type === "output" });
        else if (it.depth === 0) {
          if (!named.has(it.id)) dot(pathOf("root", a), px, py, rootDot(k));
        } else if (node.type === "output") dot(pathOf("output", a), px, py, Math.max(3 * k, DOT));
      }
      if (it.held) continue;
      for (const line of it.lines) {
        const lx = (it.cx + line.x) * k + x;
        const ly = (it.cy + line.y) * k + y;
        if (lx < -20 || lx > W + 20 || ly < -20 || ly > H + 20) continue;
        const la = (match && !match.has(line.id) ? 0.3 : 1) * faint;
        const mark = marks.get(line.id);
        if (mark || line.id === selected) {
          loud.push({ x: lx, y: ly, mark, sel: line.id === selected, a: la });
          continue;
        }
        if (match?.has(line.id) || said?.has(line.id)) diamond(pathOf("prompt", la), lx, ly, Math.max(3.5 * k, MARK));
      }
    }
    const rows = new Path2D();
    for (const it of items.values()) {
      if (it.depth < 2 || it.node.type !== "goal" || !far[Math.min(it.depth, 3)] || it.panels.length) continue;
      const l = (it.cx + (it.side < 0 ? it.w - it.rw : 0)) * k + x;
      const m = (it.cy + it.lh / 2) * k + y;
      if (m < -20 || m > H + 20 || l > W + 20 || l + it.rw * k < -20) continue;
      rows.moveTo(l, m);
      rows.lineTo(l + it.rw * k, m);
    }
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = c.far;
    ctx.stroke(rows);
    for (const [key, p] of paths) {
      const [style, a] = key.split("|");
      ctx.globalAlpha = Number(a);
      ctx.fillStyle = style === "root" ? c.text : c[style];
      ctx.fill(p);
    }
    ctx.restore();

    for (const d of loud) {
      const g = d.mark || d.sel ? ctxTop : ctx;
      const r = d.mark ? Math.max(4 * k, MARK) : Math.max(4 * k, DOT);
      const color = d.mark === "bad" ? c.danger : d.mark === "comment" ? c.accent : d.out ? c.output : c.goal;
      g.globalAlpha = d.a;
      g.beginPath();
      g.arc(d.x, d.y, r + 1.5, 0, 2 * Math.PI);
      g.fillStyle = c.canvas;
      g.fill();
      g.beginPath();
      g.arc(d.x, d.y, r, 0, 2 * Math.PI);
      g.fillStyle = color;
      g.fill();
      if (d.sel) {
        g.beginPath();
        g.arc(d.x, d.y, r + 3, 0, 2 * Math.PI);
        g.lineWidth = 1.5;
        g.strokeStyle = c.accent;
        g.stroke();
      }
    }
    ctx.globalAlpha = ctxTop.globalAlpha = 1;
  }

  return { draw, changed, setMarks };
}

/** @param {Item} item */
function reach(item) {
  if (item.side < 0) {
    let r = item.x;
    for (const kid of item.kids) r = Math.min(r, reach(kid));
    return r;
  }
  let r = item.x + item.w;
  for (const kid of item.kids) r = Math.max(r, reach(kid));
  return r;
}

/** @param {number} level @param {number} k */
function sizeAt(level, k) {
  const from = FLOOR[level] / SIZES[level];
  const t = Math.min(1, Math.max(0, (from - k) / (from * 0.55)));
  return FLOOR[level] + (FAR[level] - FLOOR[level]) * t * t * (3 - 2 * t);
}

/** @param {Path2D} p @param {number} x @param {number} y @param {number} r */
function dot(p, x, y, r) {
  p.moveTo(x + r, y);
  p.arc(x, y, r, 0, 2 * Math.PI);
}

/** @param {Path2D} p @param {number} x @param {number} y @param {number} r */
function diamond(p, x, y, r) {
  p.moveTo(x, y - r);
  p.lineTo(x + r, y);
  p.lineTo(x, y + r);
  p.lineTo(x - r, y);
  p.closePath();
}

function read() {
  const s = getComputedStyle(document.documentElement);
  /** @param {string} name */
  const v = (name) => s.getPropertyValue(name).trim();
  return {
    text: v("--text"),
    edge: v("--edge"),
    far: v("--edge-far"),
    canvas: v("--canvas"),
    goal: v("--goal"),
    output: v("--output"),
    prompt: v("--prompt"),
    change: v("--change"),
    danger: v("--danger"),
    accent: v("--accent"),
  };
}
