
const LONGEST = 1568;
const SHARPEST = 2;
const MARGIN = 24;

/**
 * @typedef {import("./map.js").Item} Item
 * @typedef {{item: import("./ink.js").Item, el: Element | undefined, at: number[]}} Drawn
 * @typedef {{x: number, y: number, w: number, h: number}} Rect
 */

/**
 * @param {{box: Rect, items: Map<string, Item>, drawn: Drawn[], view: {x: number, y: number, k: number}}} what
 * @returns {{url: string, base64: string, width: number, height: number}}
 */
export function picture({ box, items, drawn, view }) {
  const c = lightColors();
  const x0 = box.x - MARGIN;
  const y0 = box.y - MARGIN;
  const w = box.w + 2 * MARGIN;
  const h = box.h + 2 * MARGIN;
  const s = Math.min(SHARPEST, LONGEST / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.min(LONGEST, Math.round(w * s)));
  canvas.height = Math.max(1, Math.min(LONGEST, Math.round(h * s)));
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  g.fillStyle = c.canvas;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.setTransform(s, 0, 0, s, -x0 * s, -y0 * s);
  const hair = (/** @type {number} */ px) => Math.max(px, 1) / Math.min(s, 1.6);
  const seen = { x0, y0, x1: x0 + w, y1: y0 + h };
  /** @param {Element} el */
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: (r.left - view.x) / view.k, y: (r.top - view.y) / view.k, w: r.width / view.k, h: r.height / view.k };
  };
  const near = (/** @type {Rect} */ r) => r.w > 0 && r.x < seen.x1 + 40 && r.x + r.w > seen.x0 - 40 && r.y < seen.y1 + 40 && r.y + r.h > seen.y0 - 40;

  for (const item of items.values()) {
    const ground = item.ground;
    if (!ground?.isConnected) continue;
    const at = ["x", "y", "width", "height"].map((a) => Number(ground.getAttribute(a)));
    g.globalAlpha = 0.04;
    g.fillStyle = c.text;
    g.beginPath();
    g.roundRect(at[0], at[1], at[2], at[3], 8);
    g.fill();
    g.globalAlpha = 1;
  }

  g.lineCap = "round";
  g.lineJoin = "round";
  for (const item of items.values()) {
    const d = item.path.getAttribute("d");
    if (!d) continue;
    const ghost = item.node.ghost;
    const hollow = item.node.type === "goal" && !item.node.done;
    g.strokeStyle = ghost ? c.edgeFaint : c.edge;
    g.lineWidth = hair(1.25);
    g.setLineDash(ghost ? [3, 3].map(hair) : hollow ? [4, 3].map(hair) : []);
    g.stroke(new Path2D(d));
  }
  g.setLineDash([]);

  const pictures = drawn.flatMap(({ item, el, at }) => {
    if (item.type !== "picture" || !(el instanceof HTMLImageElement) || !el.naturalWidth) return [];
    const rect = { x: item.x + at[0], y: item.y + at[1], w: item.w, h: item.h };
    return near(rect) ? [{ el, ...rect }] : [];
  });
  const highlights = drawn.filter((d) => d.item.type === "stroke" && d.item.kind === "highlighter");
  g.save();
  for (const p of pictures) {
    g.beginPath();
    g.rect(x0, y0, w, h);
    g.rect(p.x, p.y, p.w, p.h);
    g.clip("evenodd");
  }
  for (const d of highlights) stroke(g, d, c);
  g.restore();

  g.save();
  g.beginPath();
  g.rect(box.x - 2, box.y - 2, box.w + 4, box.h + 4);
  g.clip();
  for (const item of items.values()) {
    const label = item.el;
    if (!near(rectOf(label))) continue;
    const cls = label.classList;
    const line = /** @type {HTMLElement | null} */ (label.querySelector(":scope > .line"));
    if (line && cls.contains("root")) {
      const r = rectOf(line);
      g.save();
      g.shadowColor = "rgb(40 30 20 / 0.08)";
      g.shadowBlur = 14 * s;
      g.shadowOffsetY = 4 * s;
      g.fillStyle = c.surface;
      g.beginPath();
      g.roundRect(r.x, r.y, r.w, r.h, r.h / 2);
      g.fill();
      g.restore();
      g.strokeStyle = c.border;
      g.lineWidth = hair(1);
      g.stroke();
    }
    for (const svg of label.querySelectorAll(":scope > .line .mkbox svg")) glyphOf(g, svg, rectOf(svg), c);
    for (const dot of label.querySelectorAll(":scope > .line .glyph")) {
      const r = rectOf(dot);
      g.fillStyle = c.output;
      g.beginPath();
      g.arc(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, 0, 2 * Math.PI);
      g.fill();
    }
    const name = label.querySelector(":scope > .line .name");
    if (name) {
      const color = item.node.ghost ? c.text3 : cls.contains("output") || cls.contains("hollow") ? c.text2 : cls.contains("goal") ? c.name1 : c.text;
      words(g, name, rectOf(name), color);
    }
    const said = label.querySelector(":scope > .line .tw");
    if (said) words(g, said, rectOf(said), c.text3);
    const count = label.querySelector(":scope > .line .count .cn");
    if (count) {
      const r = rectOf(count);
      g.globalAlpha = 0.45;
      g.strokeStyle = c.prompt;
      g.lineWidth = hair(1);
      g.beginPath();
      g.roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, r.h / 2);
      g.stroke();
      g.globalAlpha = 0.78;
      diamond(g, r.x + 7.5, r.y + r.h / 2, 2.5, c.prompt);
      words(g, count, { x: r.x + 14, y: r.y, w: r.w - 14, h: r.h }, c.prompt);
      g.globalAlpha = 1;
    }
    const hung = label.querySelector(":scope > .prompts");
    if (hung) {
      const left = cls.contains("left");
      const r = rectOf(hung);
      const inset = cls.contains("root") && !left ? 13.5 : 10.5;
      const gx = left ? r.x + r.w - inset : r.x + inset;
      g.strokeStyle = c.edge;
      g.lineWidth = hair(1);
      g.beginPath();
      g.moveTo(gx, r.y - 3);
      g.lineTo(gx, r.y + r.h - 11);
      for (const p of hung.querySelectorAll(".p")) {
        const pr = rectOf(p);
        const m = pr.y + pr.h / 2;
        g.moveTo(left ? pr.x + pr.w : pr.x - 11, m);
        g.lineTo(left ? pr.x + pr.w + 11 : pr.x, m);
      }
      g.stroke();
      for (const p of hung.querySelectorAll(".p")) {
        const pr = rectOf(p);
        diamond(g, left ? pr.x + pr.w - 7.5 : pr.x + 7.5, pr.y + pr.h / 2, 2.5, c.prompt);
        const pt = p.querySelector(".pt");
        if (pt) words(g, pt, rectOf(pt), p.classList.contains("ghost") ? c.text3 : c.text);
      }
    }
  }
  g.restore();

  g.save();
  g.strokeStyle = c.border;
  g.lineWidth = 1 / s;
  g.lineJoin = "miter";
  const edge = g.lineWidth / 2;
  for (const p of pictures) {
    g.drawImage(p.el, p.x, p.y, p.w, p.h);
    g.strokeRect(p.x - edge, p.y - edge, p.w + 2 * edge, p.h + 2 * edge);
  }
  g.restore();
  if (pictures.length && highlights.length) {
    g.save();
    g.beginPath();
    for (const p of pictures) g.rect(p.x, p.y, p.w, p.h);
    g.clip();
    for (const d of highlights) stroke(g, d, c);
    g.restore();
  }
  for (const d of drawn) if (d.item.type === "stroke" && d.item.kind !== "highlighter") stroke(g, d, c);
  for (const d of drawn) {
    const item = d.item;
    if (item.type !== "text" || !item.text) continue;
    const size = parseFloat(/** @type {HTMLElement} */ (d.el).style.fontSize);
    g.font = "500 " + size + "px " + family(d.el);
    g.fillStyle = inkColor(item.ink, c);
    const m = g.measureText("Hg");
    const lead = (size * 1.35 - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2;
    item.text.split("\n").forEach((text, i) => {
      g.fillText(text, item.x + d.at[0], item.y + d.at[1] + i * size * 1.35 + lead + m.fontBoundingBoxAscent);
    });
  }

  const url = canvas.toDataURL("image/png");
  return { url, base64: url.slice(url.indexOf(",") + 1), width: canvas.width, height: canvas.height };
}

/** @param {CanvasRenderingContext2D} g @param {Drawn} d @param {Record<string, string>} c */
function stroke(g, d, c) {
  const item = /** @type {import("./ink.js").Stroke} */ (d.item);
  const path = d.el?.getAttribute("d");
  if (!path) return;
  g.save();
  g.translate(d.at[0], d.at[1]);
  const color = inkColor(item.ink, c);
  if (item.kind === "highlighter") g.globalAlpha = 0.3;
  const width = d.el?.getAttribute("stroke-width");
  if (width) {
    g.strokeStyle = color;
    g.lineWidth = Number(width);
    g.lineCap = "round";
    g.lineJoin = "round";
    const dash = d.el?.getAttribute("stroke-dasharray");
    if (dash) g.setLineDash(dash.split(" ").map(Number));
    g.stroke(new Path2D(path));
  } else {
    g.fillStyle = color;
    g.fill(new Path2D(path));
  }
  g.restore();
}

/** @param {string} ink @param {Record<string, string>} c */
const inkColor = (ink, c) => (ink === "orange" ? c.accent : ink === "blue" ? c.inkBlue : c.pen);

/** @param {CanvasRenderingContext2D} g @param {Element} el @param {Rect} r @param {string} color */
function words(g, el, r, color) {
  const text = el.textContent ?? "";
  if (!text) return;
  const cs = getComputedStyle(el);
  const size = parseFloat(cs.fontSize);
  g.font = cs.fontWeight + " " + size + "px " + cs.fontFamily;
  g.letterSpacing = cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing;
  g.fillStyle = color;
  const m = g.measureText(text);
  const asc = m.fontBoundingBoxAscent;
  const base = r.y + (r.h - (asc + m.fontBoundingBoxDescent)) / 2 + asc;
  let shown = text;
  if (m.width > r.w + 1) {
    while (shown.length > 1 && g.measureText(shown + "…").width > r.w) shown = shown.slice(0, -1);
    shown = shown.trimEnd() + "…";
  }
  g.fillText(shown, r.x, base);
  g.letterSpacing = "0px";
}

/** @param {CanvasRenderingContext2D} g @param {Element} svg @param {Rect} r @param {Record<string, string>} c */
function glyphOf(g, svg, r, c) {
  const vb = (svg.getAttribute("viewBox") ?? "0 0 24 24").split(/\s+/).map(Number);
  const k = r.w / vb[2];
  g.save();
  g.translate(r.x, r.y);
  g.scale(k, k);
  g.translate(-vb[0], -vb[1]);
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const part of svg.querySelectorAll("path, circle")) {
    const p = new Path2D();
    if (part.tagName === "circle") {
      const [cx, cy, rr] = ["cx", "cy", "r"].map((a) => Number(part.getAttribute(a)));
      p.arc(cx, cy, rr, 0, 2 * Math.PI);
    } else p.addPath(new Path2D(part.getAttribute("d") ?? ""));
    const fill = part.getAttribute("fill") ?? "none";
    const strokeOf = part.getAttribute("stroke") ?? part.closest("[stroke]")?.getAttribute("stroke") ?? "none";
    if (fill !== "none") {
      g.fillStyle = varColor(fill, c);
      g.fill(p);
    }
    if (strokeOf !== "none" && fill === "none") {
      g.strokeStyle = varColor(strokeOf, c);
      g.lineWidth = Number(part.getAttribute("stroke-width") ?? part.closest("[stroke-width]")?.getAttribute("stroke-width") ?? 1.8);
      g.stroke(p);
    }
  }
  g.restore();
}

/** @param {string} value @param {Record<string, string>} c */
function varColor(value, c) {
  const name = /var\(--([a-z0-9-]+)\)/.exec(value)?.[1];
  return name ? c[name.replace(/-(\w)/g, (_, l) => l.toUpperCase())] ?? c.text : value;
}

/** @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} r @param {string} color */
function diamond(g, x, y, r, color) {
  const d = r * Math.SQRT2;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x, y - d);
  g.lineTo(x + d, y);
  g.lineTo(x, y + d);
  g.lineTo(x - d, y);
  g.closePath();
  g.fill();
}

/** @param {Element | undefined} el */
const family = (el) => (el ? getComputedStyle(el).fontFamily : "Inter, sans-serif");

function lightColors() {
  /** @type {CSSStyleDeclaration | null} */
  let root = null;
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules)
        if (rule instanceof CSSStyleRule && rule.selectorText === ":root" && rule.style.getPropertyValue("--canvas")) root = rule.style;
    } catch {}
    if (root) break;
  }
  /** @param {string} name */
  const v = (name) => root?.getPropertyValue(name).trim() || "#000";
  return {
    canvas: v("--canvas"),
    surface: v("--surface"),
    border: v("--border"),
    text: v("--text"),
    text2: v("--text-2"),
    text3: v("--text-3"),
    name1: v("--name-1"),
    edge: v("--edge"),
    edgeFaint: v("--edge-faint"),
    goal: v("--goal"),
    prompt: v("--prompt"),
    output: v("--output"),
    accent: v("--accent"),
    inkBlue: v("--ink-blue"),
    pen: v("--pen"),
  };
}
