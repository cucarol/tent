
// @ts-ignore The vendored module carries no types.
import { getStroke, getStrokePoints } from "./vendor/perfect-freehand.mjs";

const ORIGIN = [0, 0];

/**
 * @typedef {"ink" | "orange" | "blue"} Ink
 * @typedef {typeof INK_GROUPS.pen[number]} Pen
 * @typedef {typeof INK_GROUPS.shape[number]} ShapeTool
 * @typedef {Pen | ShapeTool | "arrow" | "eraser"} Kind
 * @typedef {"line" | "ellipse" | "rect" | "triangle" | "diamond"} Shape
 * @typedef {0 | 1 | 2} Weight
 * @typedef {{id: string, type: "stroke", ink: Ink, points: number[][], pen?: boolean,
 *   kind?: Pen | "arrow", shape?: Shape, weight?: Weight, node?: string}} Stroke
 * @typedef {{id: string, type: "text", ink: Ink, x: number, y: number, text: string, scale?: number, weight?: Weight, node?: string}} Words
 * @typedef {{id: string, type: "picture", file: string, x: number, y: number, w: number, h: number, node?: string}} Picture
 * @typedef {Stroke | Words} Mark
 * @typedef {Mark | Picture} Item
 * @typedef {{id: string, node?: string, points?: number[][], x?: number, y?: number}} Place
 * @typedef {{kind: "add", item: Item} | {kind: "remove", gone: {item: Item, index: number}[]} |
 *   {kind: "edit", id: string, before: string, after: string} | {kind: "move", before: Place[], after: Place[]} |
 *   {kind: "reshape", id: string, before: {points: number[][], shape?: Shape}, after: {points: number[][], shape?: Shape}} |
 *   {kind: "adds", items: Item[]} | {kind: "change", before: Item[], after: Item[]} | {kind: "style", changes: {id: string, before: Look, after: Look}[]}} Step
 * @typedef {{ink: Ink, weight?: Weight}} Look
 * @typedef {{items: Item[], pictures?: Record<string, string>}} Clip
 * @typedef {"select" | "hand" | "pen" | "text"} Tool
 * @typedef {"nw" | "ne" | "se" | "sw" | "n" | "e" | "s" | "w" | "a" | "b" | "m"} Handle
 * @typedef {{x: number, y: number, k: number}} View
 * @typedef {{x0: number, y0: number, x1: number, y1: number}} Box
 */

export const INK_GROUPS = {
  pen: /** @type {const} */ (["pen", "brush", "dashed", "highlighter"]),
  shape: /** @type {const} */ (["rectangle", "ellipse", "triangle", "diamond"]),
};
const SHAPES = /** @type {const} */ ({ rectangle: "rect", ellipse: "ellipse", triangle: "triangle", diamond: "diamond" });
/** @param {Kind} kind @returns {kind is Pen} */
const isPen = (kind) => INK_GROUPS.pen.some((pen) => pen === kind);
/** @param {Kind} kind @returns {kind is ShapeTool} */
const isShape = (kind) => INK_GROUPS.shape.some((shape) => shape === kind);

const PENS = [2, 3.4, 6];
const MARKERS = [10, 16, 26];
const TEXTS = [12, 16, 24];
/** @param {Mark} item @returns {Weight} */
const weightOf = (item) => item.weight ?? 1;
/** @param {Mark} item */
function sizeOf(item) {
  const weight = weightOf(item);
  if (item.type === "text") return TEXTS[weight] * (item.scale ?? 1);
  return (item.kind === "highlighter" ? MARKERS : PENS)[weight];
}
const STILL_MS = 500;
const REACH = 6;
const FRAME = 5;
const GRIP = 7;
const LEAST = 0.05;

const FEEL = { thinning: 0.62, smoothing: 0.62, streamline: 0.42 };
const START = 1.5;
const END = 7;

const SVG = "http://www.w3.org/2000/svg";

/**
 * @param {{stage: HTMLElement, layer: HTMLElement, under: HTMLElement, view: () => View,
 *   anchor: (id: string) => number[] | null, nearest: (x: number, y: number) => string | null, hangOn: (id: string) => string,
 *   save: (doc: {drawn: Item[]}) => Promise<void>, changed: () => void, recorded: () => void,
 *   failed: (what: "load" | "save") => void, saved: () => void, fixed: boolean,
 *   readPicture: (file: string) => Promise<string>}} deps
 */
export function createInk(deps) {
  const { stage, layer } = deps;
  const pictures = document.createElement("div");
  layer.append(pictures);
  const lines = document.createElementNS(SVG, "svg");
  lines.classList.add("ink-lines");
  layer.append(lines);
  const washes = document.createElementNS(SVG, "svg");
  washes.classList.add("ink-lines");
  deps.under.append(washes);
  // The same wash paths run below the tree and above pictures, clipped to paint each pixel once.
  const washDefs = document.createElementNS(SVG, "defs");
  const washPaths = document.createElementNS(SVG, "g");
  washPaths.id = "tent-washes";
  const underMask = document.createElementNS(SVG, "mask");
  underMask.id = "tent-washes-under";
  const showAll = document.createElementNS(SVG, "rect");
  showAll.setAttribute("x", "-10000000");
  showAll.setAttribute("y", "-10000000");
  showAll.setAttribute("width", "20000000");
  showAll.setAttribute("height", "20000000");
  showAll.setAttribute("fill", "white");
  underMask.append(showAll);
  washDefs.append(washPaths, underMask);
  const underWash = document.createElementNS(SVG, "use");
  underWash.setAttribute("href", "#tent-washes");
  underWash.setAttribute("mask", "url(#tent-washes-under)");
  washes.append(washDefs, underWash);
  const overDefs = document.createElementNS(SVG, "defs");
  const overClip = document.createElementNS(SVG, "clipPath");
  overClip.id = "tent-washes-over";
  overDefs.append(overClip);
  const overWash = document.createElementNS(SVG, "use");
  overWash.setAttribute("href", "#tent-washes");
  overWash.setAttribute("clip-path", "url(#tent-washes-over)");
  lines.append(overDefs, overWash);
  /** @type {Map<string, [SVGRectElement, SVGRectElement]>} */
  const pictureMasks = new Map();

  /** @type {Item[]} */
  let items = [];
  /** @type {Map<string, Element>} */
  const shown = new Map();
  /** @type {Map<string, Promise<string>>} */
  const pictureSources = new Map();
  /** @type {Map<string, number[]>} */
  const extents = new Map();
  /** @type {Map<string, number[][][]>} */
  const paths = new Map();
  /** @type {Map<string, number[] | null>} */
  const at = new Map();
  /** @type {Set<string>} */
  let picked = new Set();
  /** @type {Set<string>} */
  const sincePen = new Set();
  /** @type {Step[]} */
  const done = [];
  /** @type {Step[]} */
  const undone = [];
  /** @type {Tool} */
  let tool = "select";
  const kept = (() => {
    try {
      return JSON.parse(localStorage.getItem("tent.pen") ?? "{}") ?? {};
    } catch {
      return {};
    }
  })();
  /** @param {any} value @returns {Ink} */
  const keptInk = (value) => ["ink", "orange", "blue"].includes(value) ? value : "ink";
  /** @type {{pen: Ink, text: Ink}} */
  const inks = { pen: keptInk(kept.inks?.pen ?? kept.ink), text: keptInk(kept.inks?.text ?? kept.ink) };
  const lastPen = kept.choices?.pen ?? kept.kind;
  /** @type {{pen: Pen, shape: ShapeTool}} */
  const choices = {
    pen: isPen(lastPen) ? lastPen : "pen",
    shape: INK_GROUPS.shape.includes(kept.choices?.shape) ? kept.choices.shape : "rectangle",
  };
  /** @type {Kind} */
  let kind = [...INK_GROUPS.pen, ...INK_GROUPS.shape, "arrow", "eraser"].includes(kept.kind) ? kept.kind : choices.pen;
  /** @type {{pen: Weight, text: Weight}} */
  const weights = { pen: [0, 1, 2].includes(kept.pen) ? kept.pen : 1, text: [0, 1, 2].includes(kept.text) ? kept.text : 1 };
  function keep() {
    try {
      localStorage.setItem("tent.pen", JSON.stringify({ kind, choices, inks, ...weights }));
    } catch {}
  }
  /** Nothing is drawn or saved until what is there has been read: a failed read must not be overwritten. */
  let ready = false;
  let hand = false;
  /** @type {{id: number, move: (e: PointerEvent) => void, end: (cancelled: boolean, e: PointerEvent) => void} | null} */
  let press = null;
  /** @type {{item: Words, el: HTMLElement, fresh: boolean, before: string} | null} */
  let editing = null;

  const round = (/** @type {number} */ v) => Math.round(v * 100) / 100;
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /** @param {number} cx @param {number} cy */
  function toWorld(cx, cy) {
    const v = deps.view();
    return [(cx - v.x) / v.k, (cy - v.y) / v.k];
  }


  /** @param {Stroke} item @param {boolean} last */
  function outline(item, last) {
    const s = sizeOf(item);
    if (item.kind === "arrow" || item.shape === "line") return curvePath(item);
    if (item.shape) return linePath(item.points, true);
    if (item.kind === "pen" || item.kind === "dashed") return smoothPath(centerline(item, last));
    if (item.kind === "highlighter")
      return pathOf(getStroke(item.points, { size: s, thinning: 0, smoothing: 0.6, streamline: 0.45, simulatePressure: false, last, start: { cap: true }, end: { cap: true } }));
    const shape = getStroke(item.points, {
      ...FEEL,
      size: s,
      simulatePressure: !item.pen,
      last,
      start: { taper: s * START, cap: true },
      end: { taper: s * END, cap: true },
    });
    return pathOf(shape);
  }

  /** @param {number[][]} pts */
  function pathOf(pts) {
    const n = pts.length;
    if (!n) return "";
    let d = "M" + round(pts[0][0]) + " " + round(pts[0][1]) + "Q";
    for (let i = 0; i < n; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % n];
      d += round(x0) + " " + round(y0) + " " + round((x0 + x1) / 2) + " " + round((y0 + y1) / 2) + " ";
    }
    return d + "Z";
  }

  /** @param {number[][]} pts @param {boolean} closed */
  function linePath(pts, closed) {
    if (!pts.length) return "";
    return "M" + pts.map(([x, y]) => round(x) + " " + round(y)).join("L") + (closed ? "Z" : "");
  }

  /** @param {Stroke} item @param {boolean} last @returns {number[][]} */
  function centerline(item, last) {
    if (item.points.length <= 1) return item.points;
    return getStrokePoints(item.points, { size: 0, streamline: FEEL.streamline, last }).map(({ point }) => point);
  }

  /** @param {number[][]} pts */
  function smoothPath(pts) {
    if (!pts.length) return "";
    const at = (/** @type {number[]} */ p) => round(p[0]) + " " + round(p[1]);
    if (pts.length === 1) return linePath([pts[0], pts[0]], false);
    let path = "M" + at(pts[0]);
    for (let i = 1; i < pts.length - 1; i++) path += "Q" + at(pts[i]) + " " + at(midpoint(pts[i], pts[i + 1]));
    return path + "L" + at(pts[pts.length - 1]);
  }

  /** @param {number[]} a @param {number[]} b */
  const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  /** @param {Stroke} item */
  function curveOf(item) {
    const a = item.points[0];
    const b = item.points.at(-1) ?? a;
    const middle = midpoint(a, b);
    const m = item.points.length === 3 ? item.points[1] : middle;
    const control = [2 * m[0] - middle[0], 2 * m[1] - middle[1]];
    return { a, b, m, control, bent: item.points.length === 3 };
  }

  /** @param {Stroke} item */
  function headOf(item) {
    const { a, b, control } = curveOf(item);
    const from = control[0] === b[0] && control[1] === b[1] ? a : control;
    const angle = Math.atan2(b[1] - from[1], b[0] - from[0]);
    const long = Math.min(sizeOf(item) * 5 + 4, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.6);
    return [-1, 1].map((side) => [b[0] - long * Math.cos(angle + side * 0.5), b[1] - long * Math.sin(angle + side * 0.5)]);
  }

  /** @param {Stroke} item */
  function curvePath(item) {
    if (!item.points.length) return "";
    const { a, b, control, bent } = curveOf(item);
    const shaft = bent
      ? "M" + a.join(" ") + "Q" + control.map(round).join(" ") + " " + b.join(" ")
      : linePath([a, b], false);
    if (item.kind !== "arrow") return shaft;
    const [h1, h2] = headOf(item);
    return shaft + linePath([h1, b, h2], false);
  }

  /** @param {Stroke} item @param {Handle} handle @param {number[]} delta @param {boolean} level */
  function tugLine(item, handle, delta, level) {
    const { a, b, m, bent } = curveOf(item);
    const offset = (/** @type {number[]} */ p) => [round(p[0] + delta[0]), round(p[1] + delta[1])];
    if (handle === "m") return [a, offset(m), b];
    const tail = handle === "a";
    const from = tail ? a : b;
    const end = level ? snap(tail ? b : a, offset(from)) : offset(from);
    const [nextA, nextB] = tail ? [end, b] : [a, end];
    if (!bent) return [nextA, nextB];
    // Rotate and scale the bend by the same transform as the chord.
    const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
    const [vx, vy] = [nextB[0] - nextA[0], nextB[1] - nextA[1]];
    const lengthSquared = ux * ux + uy * uy;
    if (!lengthSquared || !(vx || vy)) return [nextA, nextB];
    const real = (vx * ux + vy * uy) / lengthSquared;
    const imag = (vy * ux - vx * uy) / lengthSquared;
    const [mx, my] = [m[0] - a[0], m[1] - a[1]];
    const bend = [round(nextA[0] + mx * real - my * imag), round(nextA[1] + mx * imag + my * real)];
    return [nextA, bend, nextB];
  }

  /** @param {Stroke} item */
  const isLine = (item) => item.kind === "arrow" || item.shape === "line";

  /** @param {Stroke} item */
  function widthOf(item) {
    return item.kind === "arrow" || item.shape && (item.kind === "brush" || !item.kind)
      ? round(sizeOf(item) * 0.7)
      : sizeOf(item);
  }

  /** @param {Mark} item */
  function classOf(item) {
    const tone = item.ink === "orange" ? "o" : item.ink === "blue" ? "b" : "";
    if (item.type === "text") return "ink-text" + (tone ? " " + tone : "");
    const stroked = item.kind === "arrow" || item.shape || item.kind === "pen" || item.kind === "dashed";
    return [stroked && "ln", item.kind === "highlighter" && "hl", tone].filter(Boolean).join(" ");
  }

  /** @param {Item} item */
  function draw(item, last = true) {
    let el = shown.get(item.id);
    if (item.type === "picture") {
      const img = /** @type {HTMLImageElement} */ (el ?? document.createElement("img"));
      if (!el) {
        img.className = "ink-picture";
        img.dataset.id = item.id;
        img.alt = "";
        img.draggable = false;
        img.style.position = "absolute";
        img.style.boxShadow = "0 0 0 calc(1px / var(--k, 1)) var(--border)";
        shown.set(item.id, img);
        const covered = document.createElementNS(SVG, "rect");
        const raised = document.createElementNS(SVG, "rect");
        underMask.append(covered);
        overClip.append(raised);
        pictureMasks.set(item.id, [covered, raised]);
        let source = pictureSources.get(item.file);
        if (!source) {
          source = deps.readPicture(item.file);
          pictureSources.set(item.file, source);
          void source.catch(() => pictureSources.delete(item.file));
        }
        void source.then((src) => { img.src = src; }, () => {});
      }
      img.style.width = item.w + "px";
      img.style.height = item.h + "px";
      el = img;
    } else if (item.type === "stroke") {
      if (!el) {
        el = document.createElementNS(SVG, "path");
        el.setAttribute("data-id", item.id);
        shown.set(item.id, el);
      }
      el.setAttribute("d", outline(item, last));
      el.setAttribute("class", classOf(item));
      if (item.kind === "highlighter") {
        const path = /** @type {SVGPathElement} */ (el);
        const tone = item.ink === "orange" ? "var(--accent)" : item.ink === "blue" ? "var(--ink-blue)" : "var(--pen)";
        path.style.fill = item.shape ? "none" : tone;
        path.style.stroke = item.shape ? tone : "none";
        path.style.strokeLinecap = "round";
        path.style.strokeLinejoin = "round";
        path.setAttribute("opacity", "0.3");
      }
      if (el.classList.contains("ln")) el.setAttribute("stroke-width", String(widthOf(item)));
      else el.removeAttribute("stroke-width");
      if (item.kind === "dashed") {
        const w = widthOf(item);
        el.setAttribute("stroke-dasharray", round(2.5 * w) + " " + round(2 * w));
      } else el.removeAttribute("stroke-dasharray");
      extents.delete(item.id);
      paths.delete(item.id);
    } else {
      if (!el) {
        el = document.createElement("div");
        shown.set(item.id, el);
      }
      const box = /** @type {HTMLElement} */ (el);
      box.className = classOf(item);
      box.dataset.id = item.id;
      box.style.fontSize = sizeOf(item) + "px";
      box.textContent = item.text;
    }
    place(item);
    return el;
  }

  /** @param {Item} item */
  function offsetOf(item) {
    return item.node ? deps.anchor(item.node) : ORIGIN;
  }

  /** @param {Item} item */
  function place(item, dx = 0, dy = 0) {
    const el = /** @type {HTMLElement | SVGElement | undefined} */ (shown.get(item.id));
    if (!el) return;
    if (!at.has(item.id)) at.set(item.id, offsetOf(item));
    const o = at.get(item.id);
    el.style.display = o ? "" : "none";
    if (item.type === "picture") {
      for (const rect of pictureMasks.get(item.id) ?? []) {
        rect.style.display = o ? "" : "none";
        if (!o) continue;
        rect.setAttribute("x", String(item.x + o[0] + dx));
        rect.setAttribute("y", String(item.y + o[1] + dy));
        rect.setAttribute("width", String(item.w));
        rect.setAttribute("height", String(item.h));
      }
    }
    if (!o) return;
    if (item.type === "stroke") el.setAttribute("transform", "translate(" + round(o[0] + dx) + " " + round(o[1] + dy) + ")");
    else {
      el.style.left = round(item.x + o[0]) + "px";
      el.style.top = round(item.y + o[1]) + "px";
      el.style.translate = dx || dy ? dx + "px " + dy + "px" : "";
    }
  }

  /** @param {Item} item */
  function attach(item) {
    const from = at.get(item.id) ?? ORIGIN;
    const b = boxOf(item);
    const id = deps.nearest(from[0] + (b.x0 + b.x1) / 2, from[1] + (b.y0 + b.y1) / 2);
    const to = (id && deps.anchor(id)) || ORIGIN;
    const dx = from[0] - to[0];
    const dy = from[1] - to[1];
    if (item.type === "stroke") item.points = item.points.map(([x, y, ...rest]) => [round(x + dx), round(y + dy), ...rest]);
    else {
      item.x = round(item.x + dx);
      item.y = round(item.y + dy);
    }
    if (id && to !== ORIGIN) item.node = id;
    else delete item.node;
    at.set(item.id, to);
    extents.delete(item.id);
  }

  /** @param {Item} item @returns {Place} */
  function placeOf(item) {
    return item.type === "stroke" ? { id: item.id, node: item.node, points: item.points } : { id: item.id, node: item.node, x: item.x, y: item.y };
  }

  /** @param {Place} p */
  function hang(p) {
    const item = items.find((i) => i.id === p.id);
    if (!item) return;
    if (p.node) item.node = p.node;
    else delete item.node;
    if (item.type === "stroke") item.points = p.points ?? item.points;
    else [item.x, item.y] = [p.x ?? item.x, p.y ?? item.y];
    at.delete(item.id);
    draw(item);
  }

  function order() {
    for (const item of items) {
      const el = shown.get(item.id) ?? draw(item);
      const target = item.type === "picture" ? pictures : item.type === "text" ? layer : item.kind === "highlighter" ? washPaths : lines;
      target.append(el);
    }
  }

  /** @param {Item} item @param {number} index */
  function insert(item, index) {
    items.splice(Math.min(index, items.length), 0, item);
    draw(item);
  }

  /** @param {Iterable<string>} ids */
  function drop(ids) {
    const gone = new Set(ids);
    items = items.filter((item) => !gone.has(item.id));
    for (const id of gone) {
      removeElement(id);
      at.delete(id);
      picked.delete(id);
    }
  }

  /** @param {string} id */
  function removeElement(id) {
    shown.get(id)?.remove();
    shown.delete(id);
    extents.delete(id);
    paths.delete(id);
    for (const rect of pictureMasks.get(id) ?? []) rect.remove();
    pictureMasks.delete(id);
  }

  /** @param {string[]} ids @param {number} dx @param {number} dy */
  function shift(ids, dx, dy) {
    const moving = new Set(ids);
    for (const item of items) {
      if (!moving.has(item.id)) continue;
      if (item.type === "stroke") item.points = item.points.map(([x, y, ...rest]) => [round(x + dx), round(y + dy), ...rest]);
      else {
        item.x = round(item.x + dx);
        item.y = round(item.y + dy);
      }
      draw(item);
    }
  }

  /** @param {Mark} item @returns {Look} */
  const lookOf = (item) => ({ ink: item.ink, weight: item.weight });

  /** @param {Mark} item @param {Look} look */
  function restyle(item, look) {
    item.ink = look.ink;
    if (look.weight === undefined) delete item.weight;
    else item.weight = look.weight;
    draw(item);
  }

  /** @param {Item[]} from @returns {Item[]} */
  function loose(from) {
    return from.flatMap((item) => {
      const o = at.get(item.id);
      if (!o) return [];
      const copy = structuredClone(item);
      delete copy.node;
      if (copy.type === "stroke") copy.points = copy.points.map(([x, y, ...rest]) => [round(x + o[0]), round(y + o[1]), ...rest]);
      else [copy.x, copy.y] = [round(copy.x + o[0]), round(copy.y + o[1])];
      return [copy];
    });
  }

  /** @param {Item[]} from */
  function spawn(from) {
    const fresh = from.map((item) => ({ ...structuredClone(item), id: newId() }));
    for (const item of fresh) {
      at.set(item.id, ORIGIN);
      items.push(item);
      draw(item);
    }
    order();
    return fresh;
  }

  /** @param {Item[]} from @param {number} dx @param {number} dy */
  function putDown(from, dx, dy) {
    const fresh = spawn(from);
    shift(fresh.map((i) => i.id), round(dx), round(dy));
    for (const item of fresh) {
      attach(item);
      draw(item);
    }
    setPicked(fresh.map((i) => i.id));
    record({ kind: "adds", items: fresh });
  }

  /** @param {Item[]} from */
  function middleOf(from) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const item of from)
      for (const [x, y] of item.type === "stroke" ? item.points : item.type === "picture"
        ? [[item.x, item.y], [item.x + item.w, item.y + item.h]]
        : [[item.x, item.y], [item.x, item.y + sizeOf(item)]])
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    return [(x0 + x1) / 2, (y0 + y1) / 2];
  }

  /** @returns {Clip | null} */
  function copyPicked() {
    const out = loose(items.filter((item) => picked.has(item.id)));
    if (!out.length) return null;
    const sources = Object.fromEntries(out.flatMap((item) => {
      if (item.type !== "picture") return [];
      const img = /** @type {HTMLImageElement | undefined} */ (shown.get(item.id));
      return img?.src ? [[item.file, img.src]] : [];
    }));
    return Object.keys(sources).length ? { items: out, pictures: sources } : { items: out };
  }

  function removePicked() {
    /** @type {{item: Item, index: number}[]} */
    const gone = items.flatMap((item, index) => (picked.has(item.id) ? [{ item, index }] : []));
    if (!gone.length || deps.fixed) return false;
    drop(gone.map((g) => g.item.id));
    framePicked();
    record({ kind: "remove", gone });
    return true;
  }

  /** @type {{step: Step, at: number} | null} */
  let nudging = null;


  /** @param {PointerEvent} e */
  function erase(e) {
    /** @type {Set<string>} */
    const marked = new Set();
    let last = toWorld(e.clientX, e.clientY);
    /** @param {PointerEvent} c */
    const pass = (c) => {
      const p = toWorld(c.clientX, c.clientY);
      const n = Math.max(1, Math.ceil((Math.hypot(p[0] - last[0], p[1] - last[1]) * deps.view().k) / 4));
      for (let i = 1; i <= n; i++) {
        const hit = itemAt([last[0] + ((p[0] - last[0]) * i) / n, last[1] + ((p[1] - last[1]) * i) / n]);
        if (!hit || marked.has(hit.id)) continue;
        marked.add(hit.id);
        const el = /** @type {HTMLElement | SVGElement | undefined} */ (shown.get(hit.id));
        if (el) el.style.opacity = "0.18";
      }
      last = p;
    };
    pass(e);
    press = {
      id: e.pointerId,
      move: pass,
      end: (cancelled) => {
        for (const id of marked) {
          const el = /** @type {HTMLElement | SVGElement | undefined} */ (shown.get(id));
          if (el) el.style.opacity = "";
        }
        if (cancelled || !marked.size) return;
        const gone = items.flatMap((item, index) => (marked.has(item.id) ? [{ item, index }] : []));
        drop(marked);
        framePicked();
        record({ kind: "remove", gone });
      },
    };
  }

  /** @param {PointerEvent} e */
  function begin(e) {
    if (kind === "eraser") return erase(e);
    const chosen = kind;
    const shape = isShape(chosen) ? SHAPES[chosen] : undefined;
    const pen = e.pointerType === "pen" && chosen === "brush";
    const k = deps.view().k;
    const start = toWorld(e.clientX, e.clientY).map(round);
    const freehand = !shape && chosen !== "arrow" && chosen !== "highlighter";
    /** @type {Stroke} */
    const item = {
      id: newId(),
      type: "stroke",
      ink: inks.pen,
      weight: weights.pen,
      points: [],
      ...(pen ? { pen: true } : {}),
      kind: shape ? "pen" : /** @type {Pen | "arrow"} */ (chosen),
      ...(shape ? { shape } : {}),
    };
    const path = draw(item);
    (chosen === "highlighter" ? washPaths : lines).append(path);
    let frame = 0;
    let preview = item;
    /** @param {Stroke} next */
    const redraw = (next = item) => {
      preview = next;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          draw(preview, false);
        });
    };
    /** @type {{points: number[][], shape: Shape} | null} */
    let fitted = null;
    let still = 0;
    let anchor = [e.clientX, e.clientY];
    const straighten = () => {
      fitted = fit(item.points, k);
      if (!fitted) return;
      cancelAnimationFrame(frame);
      frame = 0;
      draw({ ...item, ...fitted });
    };
    /** @param {PointerEvent} c */
    const add = (c) => {
      if (fitted) return;
      const [x, y] = toWorld(c.clientX, c.clientY);
      if (chosen === "arrow") {
        item.points = [start, c.shiftKey ? snap(start, [x, y]) : [round(x), round(y)]];
        return redraw();
      }
      if (shape) {
        item.points = shapePoints(shape, start, [x, y], c.shiftKey);
        return redraw();
      }
      const last = item.points.at(-1);
      if (!last || last[0] !== round(x) || last[1] !== round(y))
        item.points.push(pen ? [round(x), round(y), round(c.pressure || 0.5)] : [round(x), round(y)]);
      if (c.shiftKey) {
        clearTimeout(still);
        still = 0;
        return redraw({ ...item, points: [start, [round(x), round(y)]], shape: "line" });
      }
      redraw();
      if (freehand && (!still || Math.hypot(c.clientX - anchor[0], c.clientY - anchor[1]) > 3)) {
        anchor = [c.clientX, c.clientY];
        clearTimeout(still);
        still = window.setTimeout(straighten, STILL_MS);
      }
    };
    add(e);
    press = {
      id: e.pointerId,
      move: add,
      end: (cancelled, lift) => {
        if (!cancelled) add(lift);
        cancelAnimationFrame(frame);
        clearTimeout(still);
        const end = toWorld(lift.clientX, lift.clientY).map(round);
        const dx = Math.abs(end[0] - start[0]) * k;
        const dy = Math.abs(end[1] - start[1]) * k;
        if (cancelled || (chosen === "arrow" && Math.hypot(dx, dy) < 6) ||
            (shape && (lift.shiftKey ? Math.max(dx, dy) < 6 : Math.min(dx, dy) < 3))) {
          path.remove();
          shown.delete(item.id);
          at.delete(item.id);
          extents.delete(item.id);
          paths.delete(item.id);
          return;
        }
        if (!fitted && !shape && chosen !== "arrow" && lift.shiftKey && (dx || dy)) {
          item.points = [start, end];
          item.shape = "line";
        }
        attach(item);
        items.push(item);
        draw(item);
        record({ kind: "add", item });
        sincePen.add(item.id);
        if (!fitted) return;
        const base = at.get(item.id) ?? ORIGIN;
        const before = { points: item.points };
        const after = { shape: fitted.shape, points: fitted.points.map(([x, y]) => [round(x - base[0]), round(y - base[1])]) };
        Object.assign(item, after);
        draw(item);
        record({ kind: "reshape", id: item.id, before, after });
      },
    };
  }

  /** @param {Exclude<Shape, "line">} shape @param {number[]} a @param {number[]} b @param {boolean} equal */
  function shapePoints(shape, a, b, equal = false) {
    const [x, y] = a;
    let [w, h] = [b[0] - x, b[1] - y];
    if (equal) {
      const aspect = shape === "triangle" ? Math.sqrt(3) / 2 : 1;
      const side = Math.max(Math.abs(w), Math.abs(h) / aspect);
      w = side * (w < 0 ? -1 : 1);
      h = side * aspect * (h < 0 ? -1 : 1);
    }
    const [x0, x1] = [Math.min(x, x + w), Math.max(x, x + w)];
    const [y0, y1] = [Math.min(y, y + h), Math.max(y, y + h)];
    const [cx, cy] = midpoint([x0, y0], [x1, y1]);
    let points;
    if (shape === "rect") points = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    else if (shape === "triangle") points = [[cx, y0], [x1, y1], [x0, y1]];
    else if (shape === "diamond") points = [[cx, y0], [x1, cy], [cx, y1], [x0, cy]];
    else points = Array.from({ length: 64 }, (_, i) => {
      const angle = (i / 64) * 2 * Math.PI;
      return [cx + (x1 - cx) * Math.cos(angle), cy + (y1 - cy) * Math.sin(angle)];
    });
    return points.map((p) => p.map(round));
  }

  /** @param {number[][]} pts @param {number} k @returns {{points: number[][], shape: Shape} | null} */
  function fit(pts, k) {
    if (pts.length < 3) return null;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of pts) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    const w = x1 - x0;
    const h = y1 - y0;
    if (Math.max(w, h) * k < 24) return null;
    const a = pts[0];
    const b = pts[pts.length - 1];
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const off = Math.max(...pts.map((p) => toSegment(p, a, b)));
    if (span * k >= 24 && off <= Math.max(span * 0.07, 3 / k)) return { points: [a.slice(0, 2), b.slice(0, 2)], shape: "line" };
    if (span > Math.max(w, h) * 0.3 || Math.min(w, h) < Math.max(w, h) * 0.15) return null;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = w / 2;
    const ry = h / 2;
    let round_ = 0;
    let square = 0;
    for (const [x, y] of pts) {
      round_ += Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
      square += Math.min(x - x0, x1 - x, y - y0, y1 - y);
    }
    const scale = pts.length * Math.min(rx, ry);
    round_ /= scale;
    square /= scale;
    if (Math.min(round_, square) > 0.12) return null;
    const shape = square <= round_ ? "rect" : "ellipse";
    return { points: shapePoints(shape, [x0, y0], [x1, y1]), shape };
  }

  /** @param {number[]} a @param {number[]} b */
  function snap(a, b) {
    const step = Math.PI / 12;
    const angle = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / step) * step;
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [round(a[0] + long * Math.cos(angle)), round(a[1] + long * Math.sin(angle))];
  }

  /** @param {number[]} a @param {number[]} b @param {Box} r */
  function crosses(a, b, r) {
    let t0 = 0;
    let t1 = 1;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    for (const [p, q] of [[-dx, a[0] - r.x0], [dx, r.x1 - a[0]], [-dy, a[1] - r.y0], [dy, r.y1 - a[1]]]) {
      if (!p) {
        if (q < 0) return false;
        continue;
      }
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        t0 = Math.max(t0, t);
      } else {
        if (t < t0) return false;
        t1 = Math.min(t1, t);
      }
    }
    return true;
  }


  /** @param {Stroke} item */
  function partsOf(item) {
    let parts = paths.get(item.id);
    if (parts) return parts;
    if (isLine(item)) {
      const { a, b, control, bent } = curveOf(item);
      const shaft = bent ? Array.from({ length: 33 }, (_, i) => {
        const t = i / 32;
        const u = 1 - t;
        return [0, 1].map((axis) => u * u * a[axis] + 2 * u * t * control[axis] + t * t * b[axis]);
      }) : [a, b];
      parts = [shaft];
      if (item.kind === "arrow") {
        const [h1, h2] = headOf(item);
        parts.push([h1, b, h2]);
      }
    } else if (item.shape) parts = [[...item.points, item.points[0]]];
    else parts = [item.kind === "pen" || item.kind === "dashed" ? centerline(item, true) : item.points];
    paths.set(item.id, parts);
    return parts;
  }

  /** @param {Stroke} item */
  function extentOf(item) {
    let box = extents.get(item.id);
    if (!box) {
      box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const part of partsOf(item))
        for (const [x, y] of part)
          box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
      extents.set(item.id, box);
    }
    return box;
  }

  /** @param {Item} item @returns {Box} */
  function boxOf(item) {
    if (item.type === "picture") return { x0: item.x, y0: item.y, x1: item.x + item.w, y1: item.y + item.h };
    if (item.type === "text") {
      const el = /** @type {HTMLElement | undefined} */ (shown.get(item.id));
      return { x0: item.x, y0: item.y, x1: item.x + (el?.offsetWidth ?? 0), y1: item.y + (el?.offsetHeight ?? sizeOf(item)) };
    }
    const [x0, y0, x1, y1] = extentOf(item);
    const h = widthOf(item) / 2;
    return { x0: x0 - h, y0: y0 - h, x1: x1 + h, y1: y1 + h };
  }

  /** @param {Item} item @returns {Box | null} */
  function boxAt(item) {
    const o = at.get(item.id);
    if (!o) return null;
    const b = boxOf(item);
    return { x0: b.x0 + o[0], y0: b.y0 + o[1], x1: b.x1 + o[0], y1: b.y1 + o[1] };
  }

  /** @param {Item} item @param {Box} on */
  function meets(item, on) {
    const o = at.get(item.id);
    if (!o) return false;
    const r = { x0: on.x0 - o[0], y0: on.y0 - o[1], x1: on.x1 - o[0], y1: on.y1 - o[1] };
    const b = boxOf(item);
    if (b.x1 < r.x0 || b.x0 > r.x1 || b.y1 < r.y0 || b.y0 > r.y1) return false;
    if (item.type !== "stroke") return true;
    const h = widthOf(item) / 2;
    const wide = { x0: r.x0 - h, y0: r.y0 - h, x1: r.x1 + h, y1: r.y1 + h };
    return partsOf(item).some((part) => along(part, (a, b) => crosses(a, b, wide)));
  }

  /** @param {number[][]} part @param {(a: number[], b: number[]) => boolean} test */
  function along(part, test) {
    if (part.length === 1) return test(part[0], part[0]);
    return part.some((b, i) => i > 0 && test(part[i - 1], b));
  }

  function lineAlone() {
    if (picked.size !== 1) return null;
    const item = items.find((i) => picked.has(i.id));
    return item?.type === "stroke" && isLine(item) && at.get(item.id) ? item : null;
  }

  function shapeAlone() {
    if (picked.size !== 1) return null;
    const item = items.find((i) => picked.has(i.id));
    return item?.type === "stroke" && item.shape && item.shape !== "line" && at.get(item.id) ? item : null;
  }

  /** @returns {Box | null} */
  function pickedBounds() {
    /** @type {Box | null} */
    let box = null;
    for (const item of items) {
      const b = picked.has(item.id) ? boxAt(item) : null;
      if (b) box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
    }
    return box;
  }

  /** @returns {[Handle, number[]][]} */
  function handles() {
    if (!picked.size || tool !== "select" || layer.hidden || deps.fixed) return [];
    const line = lineAlone();
    if (line) {
      const o = /** @type {number[]} */ (at.get(line.id));
      const { a, b, m } = curveOf(line);
      return [["a", [a[0] + o[0], a[1] + o[1]]], ["m", [m[0] + o[0], m[1] + o[1]]], ["b", [b[0] + o[0], b[1] + o[1]]]];
    }
    const box = pickedBounds();
    if (!box) return [];
    const pad = FRAME / deps.view().k;
    const [x0, y0, x1, y1] = [box.x0 - pad, box.y0 - pad, box.x1 + pad, box.y1 + pad];
    /** @type {[Handle, number[]][]} */
    const list = [["nw", [x0, y0]], ["ne", [x1, y0]], ["se", [x1, y1]], ["sw", [x0, y1]]];
    if (shapeAlone()) list.push(["n", [(x0 + x1) / 2, y0]], ["e", [x1, (y0 + y1) / 2]], ["s", [(x0 + x1) / 2, y1]], ["w", [x0, (y0 + y1) / 2]]);
    return list;
  }

  /** @param {number} cx @param {number} cy @returns {Handle | null} */
  function handleAt(cx, cy) {
    const [x, y] = toWorld(cx, cy);
    let reach = GRIP / deps.view().k;
    /** @type {Handle | null} */
    let hit = null;
    for (const [name, [hx, hy]] of handles()) {
      const d = Math.hypot(x - hx, y - hy);
      if (d > reach) continue;
      hit = name;
      reach = d;
    }
    return hit;
  }

  /** @param {number} cx @param {number} cy @returns {"body" | null} */
  function overPicked(cx, cy) {
    if (tool !== "select") return null;
    const item = itemAt(toWorld(cx, cy));
    return item && picked.has(item.id) ? "body" : null;
  }

  function framePicked(dx = 0, dy = 0) {
    for (const old of lines.querySelectorAll(".pick")) old.remove();
    for (const old of layer.querySelectorAll(".ink-hd")) old.remove();
    const pad = FRAME / deps.view().k;
    const line = lineAlone();
    for (const item of items) {
      const b = picked.has(item.id) && item !== line ? boxAt(item) : null;
      if (!b) continue;
      const rect = document.createElementNS(SVG, "rect");
      rect.setAttribute("class", "pick");
      rect.setAttribute("x", String(b.x0 - pad + dx));
      rect.setAttribute("y", String(b.y0 - pad + dy));
      rect.setAttribute("width", String(b.x1 - b.x0 + 2 * pad));
      rect.setAttribute("height", String(b.y1 - b.y0 + 2 * pad));
      lines.append(rect);
    }
    for (const [name, [x, y]] of handles()) {
      const grip = document.createElement("i");
      grip.className = "ink-hd" + (line ? " end" : "");
      grip.dataset.handle = name;
      grip.style.left = round(x + dx) + "px";
      grip.style.top = round(y + dy) + "px";
      layer.append(grip);
    }
  }

  /** @param {Item} item @param {Item} as */
  function become(item, as) {
    for (const key of Object.keys(item)) if (!(key in as)) delete /** @type {any} */ (item)[key];
    Object.assign(item, structuredClone(as));
    at.delete(item.id);
    draw(item);
  }

  /** @param {Iterable<string>} ids */
  function setPicked(ids) {
    picked = new Set(ids);
    framePicked();
  }

  /** @param {number[]} p @returns {Item | null} */
  function itemAt(p) {
    if (!ready || layer.hidden || deps.fixed) return null;
    const r = REACH / deps.view().k;
    for (const type of ["text", "stroke", "picture"])
      for (let i = items.length - 1; i >= 0; i--) {
        const o = at.get(items[i].id);
        if (items[i].type === type && o && touches(items[i], [p[0] - o[0], p[1] - o[1]], r)) return items[i];
      }
    return null;
  }

  /** @param {Item} item @param {number[]} p @param {number} r */
  function touches(item, p, r) {
    if (item.type !== "stroke") {
      const b = boxOf(item);
      return p[0] > b.x0 - r && p[0] < b.x1 + r && p[1] > b.y0 - r && p[1] < b.y1 + r;
    }
    const reach = r + widthOf(item) / 2;
    const box = extentOf(item);
    if (p[0] < box[0] - reach || p[0] > box[2] + reach || p[1] < box[1] - reach || p[1] > box[3] + reach) return false;
    return partsOf(item).some((part) => along(part, (a, b) => toSegment(p, a, b) <= reach));
  }

  /** @param {number[]} p @param {number[]} a @param {number[]} b */
  function toSegment(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = dx || dy ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }


  /** @param {PointerEvent} e */
  function wordsAt(e) {
    const hit = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.(".ink-text"));
    if (editing && hit === editing.el) return;
    commit();
    if (hit) {
      const item = items.find((i) => i.id === hit.dataset.id);
      // Made editable before the press is done with, so the click puts the caret where it landed.
      if (item?.type === "text") edit(item, hit, false);
      return;
    }
    e.preventDefault();
    const weight = weights.text;
    const [x, y] = toWorld(e.clientX, e.clientY);
    /** @type {Words} */
    const item = { id: newId(), type: "text", ink: inks.text, x: round(x), y: round(y - TEXTS[weight] * 0.7), weight, text: "" };
    const el = /** @type {HTMLElement} */ (draw(item));
    layer.append(el);
    edit(item, el, true);
    el.focus();
  }

  /** @param {Words} item @param {HTMLElement} el @param {boolean} fresh */
  function edit(item, el, fresh) {
    try {
      el.contentEditable = "plaintext-only";
    } catch {
      el.contentEditable = "true";
    }
    el.spellcheck = false;
    el.classList.add("editing");
    editing = { item, el, fresh, before: item.text };
    el.addEventListener("blur", commit, { once: true });
  }

  function commit() {
    if (!editing) return;
    const { item, el, fresh, before } = editing;
    editing = null;
    el.removeEventListener("blur", commit);
    el.removeAttribute("contenteditable");
    el.classList.remove("editing");
    const text = (el.innerText ?? "").replace(/\s+$/, "");
    if (!text.trim()) {
      el.remove();
      shown.delete(item.id);
      if (!fresh) {
        const index = items.indexOf(item);
        items.splice(index, 1);
        record({ kind: "remove", gone: [{ item: { ...item, text: before }, index }] });
      }
      return;
    }
    el.textContent = text;
    if (fresh) {
      item.text = text;
      attach(item);
      items.push(item);
      draw(item);
      record({ kind: "add", item });
    } else if (text !== before) {
      item.text = text;
      record({ kind: "edit", id: item.id, before, after: text });
    }
  }

  layer.addEventListener("keydown", (e) => {
    if (!editing || e.target !== editing.el) return;
    if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      e.stopPropagation();
      editing.el.blur();
    }
  });


  stage.addEventListener("pointerdown", (e) => {
    if (editing && tool !== "text" && !editing.el.contains(/** @type {Node} */ (e.target))) commit();
    if ((tool !== "pen" && tool !== "text") || hand || !ready || e.button !== 0 || !e.isPrimary || press) return;
    if (tool === "text") return void wordsAt(e);
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    begin(e);
  });

  stage.addEventListener("pointermove", (e) => {
    if (!press && !e.buttons) {
      const h = picked.size ? handleAt(e.clientX, e.clientY) ?? overPicked(e.clientX, e.clientY) : null;
      if ((stage.dataset.handle ?? "") !== (h ?? "")) {
        if (h) stage.dataset.handle = h;
        else delete stage.dataset.handle;
      }
    }
    if (!press || e.pointerId !== press.id) return;
    const events = e.getCoalescedEvents?.();
    for (const c of events?.length ? events : [e]) press.move(c);
  });

  /** @param {PointerEvent} e */
  const lift = (e) => {
    if (!press || e.pointerId !== press.id) return;
    const done = press;
    press = null;
    done.end(e.type === "pointercancel", e);
  };
  stage.addEventListener("pointerup", lift);
  stage.addEventListener("pointercancel", lift);


  /** @param {Step} step */
  function record(step) {
    done.push(step);
    undone.length = 0;
    persist();
    deps.recorded();
  }

  /** @param {Step} step @param {boolean} back */
  function replay(step, back) {
    if (step.kind === "add") {
      if (back) drop([step.item.id]);
      else insert(step.item, items.length);
    } else if (step.kind === "remove") {
      if (back) for (const { item, index } of [...step.gone].reverse()) insert(item, index);
      else drop(step.gone.map((g) => g.item.id));
    } else if (step.kind === "move") {
      for (const p of back ? step.before : step.after) hang(p);
    } else if (step.kind === "change") {
      for (const as of back ? step.before : step.after) {
        const item = items.find((i) => i.id === as.id);
        if (item) become(item, as);
      }
    } else if (step.kind === "adds") {
      if (back) drop(step.items.map((i) => i.id));
      else for (const item of step.items) insert(item, items.length);
    } else if (step.kind === "style") {
      for (const { id, before, after } of step.changes) {
        const item = items.find((i) => i.id === id);
        if (item && item.type !== "picture") restyle(item, back ? before : after);
      }
    } else if (step.kind === "reshape") {
      const item = items.find((i) => i.id === step.id);
      if (item?.type === "stroke") {
        const to = back ? step.before : step.after;
        item.points = to.points;
        if (to.shape) item.shape = to.shape;
        else delete item.shape;
        draw(item);
      }
    } else {
      const item = items.find((i) => i.id === step.id);
      if (item?.type === "text") {
        item.text = back ? step.before : step.after;
        draw(item);
      }
    }
    order();
    framePicked();
  }

  let saving = false;
  let dirty = false;
  let failing = false;

  const tabs = typeof BroadcastChannel === "function" ? new BroadcastChannel("tent.ink") : null;
  tabs?.addEventListener("message", (e) => adopt(e.data));

  /** @param {Item[]} next */
  function adopt(next) {
    if (!ready || !Array.isArray(next)) return;
    const mine = editing?.item;
    const ids = new Set(next.map((i) => i.id));
    for (const id of shown.keys()) if (!ids.has(id) && id !== mine?.id) removeElement(id);
    items = next.map((i) => (i.id === mine?.id ? mine : i));
    at.clear();
    for (const item of items) if (item !== mine) draw(item);
    order();
    setPicked([...picked].filter((id) => ids.has(id)));
    deps.changed();
  }

  function persist() {
    dirty = true;
    tabs?.postMessage(items);
    if (!saving) void flush();
  }

  async function flush() {
    saving = true;
    let wait = 1000;
    while (dirty) {
      dirty = false;
      try {
        await deps.save({ drawn: items });
        wait = 1000;
        if (failing) {
          failing = false;
          deps.saved();
        }
      } catch {
        dirty = true;
        if (!failing) {
          failing = true;
          deps.failed("save");
        }
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, 15000);
      }
    }
    saving = false;
  }

  addEventListener("beforeunload", (e) => {
    if (dirty || saving) e.preventDefault();
  });

  return {
    /** @param {() => Promise<any>} read */
    async load(read) {
      try {
        const doc = await read();
        items = Array.isArray(doc?.drawn) ? doc.drawn : [];
        let moved = false;
        for (const item of items) {
          const to = item.node && deps.hangOn(item.node);
          if (!item.node || !to || to === item.node) continue;
          const from = deps.anchor(item.node);
          const goal = deps.anchor(to);
          item.node = to;
          moved = true;
          if (!from || !goal) continue;
          const [dx, dy] = [from[0] - goal[0], from[1] - goal[1]];
          if (item.type === "stroke") item.points = item.points.map(([x, y, ...rest]) => [round(x + dx), round(y + dy), ...rest]);
          else [item.x, item.y] = [round(item.x + dx), round(item.y + dy)];
        }
        order();
        ready = true;
        if (moved && !deps.fixed) persist();
      } catch {
        deps.failed("load");
      }
    },
    /** @param {Tool} next */
    setTool(next) {
      if (next !== "text") commit();
      if (next === "pen" && tool !== "pen") sincePen.clear();
      tool = next;
      stage.dataset.tool = next;
      stage.classList.toggle("drawing", next === "pen" || next === "text");
      if (next === "pen" || next === "text") setPicked([]);
      else framePicked();
    },
    /** @param {Ink} next */
    setInk(next) {
      inks[tool === "text" ? "text" : "pen"] = next;
      keep();
    },
    ink: () => inks[tool === "text" ? "text" : "pen"],
    /** @param {Kind} next */
    setKind(next) {
      kind = next;
      if (isPen(next)) choices.pen = next;
      else if (isShape(next)) choices.shape = next;
      keep();
    },
    kind: () => kind,
    /** @template {"pen" | "shape"} Group @param {Group} group */
    choice: (group) => choices[group],
    /** @param {Weight} next */
    setWeight(next) {
      weights[tool === "text" ? "text" : "pen"] = next;
      keep();
    },
    weight: () => weights[tool === "text" ? "text" : "pen"],
    /** @param {boolean} on */
    setHidden(on) {
      commit();
      layer.hidden = on;
      deps.under.hidden = on;
      if (on) setPicked([]);
    },
    hidden: () => layer.hidden,
    /** @param {boolean} on */
    setHand(on) {
      hand = on;
      stage.classList.toggle("hand", on);
    },
    /** @param {Event} e */
    claims: (e) => (tool === "pen" || tool === "text") && !hand && e.type !== "wheel",
    /** @param {number} cx @param {number} cy */
    at: (cx, cy) => itemAt(toWorld(cx, cy))?.id ?? null,
    /** @param {{left: number, top: number, right: number, bottom: number}} r */
    within(r) {
      if (!ready || layer.hidden || deps.fixed) return [];
      const [x0, y0] = toWorld(r.left, r.top);
      const [x1, y1] = toWorld(r.right, r.bottom);
      return items.filter((item) => meets(item, { x0, y0, x1, y1 })).map((item) => item.id);
    },
    all: () => (!ready || layer.hidden || deps.fixed ? [] : items.filter((item) => at.get(item.id)).map((item) => item.id)),
    picked: () => [...picked],
    sincePen: () => items.filter((item) => sincePen.has(item.id) && at.get(item.id)).map((item) => item.id),
    /** @param {Iterable<string>} ids */
    pick: setPicked,
    /** @returns {Box[]} */
    pickedBoxes: () => items.flatMap((item) => (picked.has(item.id) ? [boxAt(item)].filter((b) => !!b) : [])),
    drawn: () =>
      layer.hidden
        ? []
        : items.flatMap((item) => {
            const o = at.get(item.id);
            return o ? [{ item, el: shown.get(item.id), at: o }] : [];
          }),
    async decodePictures() {
      if (layer.hidden) return;
      await Promise.all(items.flatMap((item) => {
        if (item.type !== "picture" || !at.get(item.id)) return [];
        const img = /** @type {HTMLImageElement | undefined} */ (shown.get(item.id));
        return pictureSources.get(item.file)?.then(() => img?.decode()).catch(() => {}) ?? [];
      }));
    },
    /** @param {Iterable<string>} ids @returns {{x: number, y: number, w: number, h: number} | null} */
    boxOf(ids) {
      const want = new Set(ids);
      let box = null;
      for (const item of items)
        if (want.has(item.id)) {
          const b = boxAt(item);
          if (!b) continue;
          box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
        }
      return box && { x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0 };
    },
    /** @param {PointerEvent} from @returns {import("./camera.js").Drag} */
    grab(from) {
      const was = [...picked];
      const copies = from.altKey && !deps.fixed;
      const moving = copies ? spawn(loose(items.filter((item) => picked.has(item.id)))) : items.filter((item) => picked.has(item.id));
      const ids = moving.map((item) => item.id);
      if (copies) setPicked(ids);
      const [sx, sy] = toWorld(from.clientX, from.clientY);
      let dx = 0;
      let dy = 0;
      const carry = (/** @type {number} */ x, /** @type {number} */ y) => {
        for (const item of moving) place(item, x, y);
        framePicked(x, y);
      };
      return {
        move(e) {
          const [x, y] = toWorld(e.clientX, e.clientY);
          dx = x - sx;
          dy = y - sy;
          if (e.shiftKey) {
            if (Math.abs(dx) > Math.abs(dy)) dy = 0;
            else dx = 0;
          }
          carry(dx, dy);
        },
        end(e) {
          carry(0, 0);
          dx = round(dx);
          dy = round(dy);
          if (!e || (!dx && !dy)) {
            if (copies) {
              drop(ids);
              setPicked(was);
            }
            return;
          }
          const before = moving.map(placeOf);
          shift(ids, dx, dy);
          for (const item of moving) {
            attach(item);
            draw(item);
          }
          framePicked();
          record(copies ? { kind: "adds", items: moving } : { kind: "move", before, after: moving.map(placeOf) });
        },
      };
    },
    handleAt,
    straightenLine() {
      const item = lineAlone();
      if (!item || item.points.length !== 3) return false;
      const before = { points: item.points, shape: item.shape };
      item.points = [item.points[0], item.points[2]];
      draw(item);
      framePicked();
      record({ kind: "reshape", id: item.id, before, after: { points: item.points, shape: item.shape } });
      return true;
    },
    /** @param {string} id */
    editWords(id) {
      const item = items.find((i) => i.id === id);
      const el = /** @type {HTMLElement | undefined} */ (shown.get(id));
      if (item?.type !== "text" || !el || deps.fixed) return false;
      commit();
      setPicked([]);
      edit(item, el, false);
      el.focus();
      getSelection()?.selectAllChildren(el);
      return true;
    },
    /** @param {PointerEvent} from @param {Handle} name @returns {import("./camera.js").Drag} */
    stretch(from, name) {
      const moving = items.filter((item) => picked.has(item.id) && at.get(item.id));
      const before = moving.map((item) => structuredClone(item));
      const box = /** @type {Box} */ (pickedBounds());
      const p0 = toWorld(from.clientX, from.clientY);
      const line = name === "a" || name === "b" || name === "m";
      const free = !!shapeAlone();
      const inset = free && moving[0].type === "stroke" ? widthOf(moving[0]) / 2 : 0;
      const ax = name.includes("w") ? box.x1 - inset : box.x0 + inset;
      const ay = name.includes("n") ? box.y1 - inset : box.y0 + inset;
      const side = name.length === 1 && !line;
      let changed = false;
      /** @param {number} along @param {number} from @param {number} to */
      const ratio = (along, from, to) => (Math.abs(to - along) < 1e-6 ? 1 : Math.max(LEAST, (from - along) / (to - along)));
      /** @param {PointerEvent} e */
      const shape = (e) => {
        const p = toWorld(e.clientX, e.clientY);
        let sx = 1;
        let sy = 1;
        if (side) {
          if (name === "e" || name === "w") sx = ratio(ax, p[0], p0[0]);
          else sy = ratio(ay, p[1], p0[1]);
        } else if (free && !e.shiftKey) {
          sx = ratio(ax, p[0], p0[0]);
          sy = ratio(ay, p[1], p0[1]);
        } else if (!line) {
          const [vx, vy] = [p0[0] - ax, p0[1] - ay];
          const len = vx * vx + vy * vy;
          sx = sy = len ? Math.max(LEAST, ((p[0] - ax) * vx + (p[1] - ay) * vy) / len) : 1;
        }
        moving.forEach((item, i) => {
          const was = before[i];
          const o = /** @type {number[]} */ (at.get(item.id));
          if (line && item.type === "stroke" && was.type === "stroke") {
            item.points = tugLine(was, name, [p[0] - p0[0], p[1] - p0[1]], e.shiftKey);
          } else {
            const to = (/** @type {number} */ x, /** @type {number} */ y) => [round(ax + (x + o[0] - ax) * sx - o[0]), round(ay + (y + o[1] - ay) * sy - o[1])];
            if (item.type === "stroke" && was.type === "stroke") item.points = was.points.map(([x, y, ...rest]) => [...to(x, y), ...rest]);
            else if (item.type === "text" && was.type === "text") {
              [item.x, item.y] = to(was.x, was.y);
              item.scale = (was.scale ?? 1) * sx;
            } else if (item.type === "picture" && was.type === "picture") {
              [item.x, item.y] = to(was.x, was.y);
              item.w = was.w * sx;
              item.h = was.h * sy;
            }
          }
          draw(item);
        });
        changed = true;
        framePicked();
      };
      return {
        move: shape,
        end(e) {
          if (!e || !changed) {
            moving.forEach((item, i) => become(item, before[i]));
            framePicked();
            return;
          }
          for (const item of moving) {
            attach(item);
            draw(item);
          }
          framePicked();
          record({ kind: "change", before, after: moving.map((item) => structuredClone(item)) });
        },
      };
    },
    follow() {
      let moved = false;
      for (const item of items) {
        if (!item.node) continue;
        const o = offsetOf(item);
        const was = at.get(item.id);
        if (was === o || (was && o && was[0] === o[0] && was[1] === o[1])) continue;
        at.set(item.id, o);
        place(item);
        moved = true;
      }
      if (moved && picked.size) framePicked();
    },
    save() {
      if (ready && !deps.fixed) persist();
    },
    removePicked,
    copy: copyPicked,
    cut() {
      const clip = copyPicked();
      return clip && removePicked() ? clip : null;
    },
    /** @param {Clip} clip @param {number[] | null} to */
    paste(clip, to) {
      if (!ready || deps.fixed || !Array.isArray(clip?.items) || !clip.items.length) return false;
      commit();
      const k = deps.view().k;
      const [mx, my] = to ? middleOf(clip.items) : [0, 0];
      putDown(clip.items, to ? to[0] - mx : 16 / k, to ? to[1] - my : 16 / k);
      return true;
    },
    duplicate() {
      const clip = copyPicked();
      if (!clip || deps.fixed) return false;
      commit();
      putDown(clip.items, 16 / deps.view().k, 16 / deps.view().k);
      return true;
    },
    /** @param {string} text @param {number[]} to */
    addText(text, to) {
      if (!ready || deps.fixed || !text.trim()) return false;
      commit();
      const weight = weights.text;
      /** @type {Words} */
      const item = { id: newId(), type: "text", ink: inks.text, x: round(to[0]), y: round(to[1] - TEXTS[weight] * 0.7), weight, text };
      at.set(item.id, ORIGIN);
      items.push(item);
      draw(item);
      order();
      attach(item);
      draw(item);
      setPicked([item.id]);
      record({ kind: "add", item });
      return true;
    },
    /** @param {{file: string, w: number, h: number, src: string}[]} incoming @param {number[]} at */
    addPictures(incoming, at) {
      if (!ready || deps.fixed || !incoming.length) return false;
      commit();
      const fresh = incoming.map(({ file, w, h, src }) => {
        pictureSources.set(file, Promise.resolve(src));
        return /** @type {Picture} */ ({
          id: newId(), type: "picture", file, x: round(at[0] - w / 2), y: round(at[1] - h / 2), w, h,
        });
      });
      for (const item of fresh) {
        insert(item, items.length);
        attach(item);
        draw(item);
      }
      order();
      setPicked(fresh.map((item) => item.id));
      record({ kind: "adds", items: fresh });
      return true;
    },
    /** @param {{ink?: Ink, weight?: Weight}} to */
    restyle(to) {
      if (deps.fixed) return false;
      /** @type {{id: string, before: Look, after: Look}[]} */
      const changes = [];
      for (const item of items) {
        if (!picked.has(item.id) || item.type === "picture") continue;
        const before = lookOf(item);
        const after = { ...before, ...(to.ink ? { ink: to.ink } : {}) };
        if (to.weight !== undefined && to.weight !== weightOf(item)) after.weight = to.weight;
        if (after.ink === before.ink && after.weight === before.weight) continue;
        restyle(item, after);
        changes.push({ id: item.id, before, after });
      }
      if (!changes.length) return false;
      framePicked();
      record({ kind: "style", changes });
      return true;
    },
    pickedLook() {
      const mine = items.filter((item) => picked.has(item.id) && item.type !== "picture");
      /** @template T @param {(item: Mark) => T} of */
      const same = (of) => (mine.length && mine.every((item) => of(item) === of(mine[0])) ? of(mine[0]) : null);
      return { ink: same((item) => item.ink), weight: same(weightOf) };
    },
    pickedHasStyle: () => items.some((item) => picked.has(item.id) && item.type !== "picture"),
    /** @param {number} dx @param {number} dy */
    nudge(dx, dy) {
      const moving = items.filter((item) => picked.has(item.id) && at.get(item.id));
      if (!moving.length || deps.fixed) return false;
      const before = moving.map(placeOf);
      shift(moving.map((i) => i.id), round(dx), round(dy));
      for (const item of moving) {
        attach(item);
        draw(item);
      }
      framePicked();
      const after = moving.map(placeOf);
      const now = performance.now();
      if (nudging && done.at(-1) === nudging.step && nudging.step.kind === "move" && now - nudging.at < 1000) {
        nudging.step.after = after;
        nudging.at = now;
        persist();
      } else {
        nudging = { step: { kind: "move", before, after }, at: now };
        record(nudging.step);
      }
      return true;
    },
    undo() {
      commit();
      const step = done.pop();
      if (!step) return false;
      replay(step, true);
      undone.push(step);
      persist();
      deps.changed();
      return true;
    },
    redo() {
      commit();
      const step = undone.pop();
      if (!step) return false;
      replay(step, false);
      done.push(step);
      persist();
      deps.changed();
      return true;
    },
    forgetRedo() {
      undone.length = 0;
    },
    commit,
    editing: () => !!editing,
    count: () => items.length,
  };
}
