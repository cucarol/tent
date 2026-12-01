
import { layout } from "./layout.js";

const SVG = "http://www.w3.org/2000/svg";
export const SIZES = [24, 15, 14, 13.5];
const MOVE_MS = 220;
const EASE = "cubic-bezier(.33,1,.68,1)";
const STEM = 6;
const PAD = 4;
const BELOW = 6;
const HALO = 36;
const HEAD = 34;
const GROUND_X = 5;
const GROUND_Y = 2;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

/**
 * @typedef {import("./tree.js").TNode} TNode
 * @typedef {{id: string, node: TNode, el: HTMLElement, path: SVGPathElement, key: string,
 *   depth: number, w: number, lw: number, rw: number, lh: number, eh: number, ph: number,
 *   kids: Item[], parent: Item | null, panels: HTMLElement[], pws: number[], phs: number[],
 *   pdx: number[], pdy: number[], pt: number,
 *   x: number, y: number, o: number, cx: number, cy: number, co: number, fx: number, fy: number,
 *   fo: number, fresh: boolean, bt: number, bb: number, gx: number, gy: number, nx: number, ne: number,
 *   lines: {id: string, x: number, y: number}[], held: boolean, gh: number,
 *   side: number, fs: number, cs: number, col?: number, pack?: import("./layout.js").Pack | null,
 *   ground?: SVGRectElement, carried?: boolean}} Item
 * @typedef {{selected: string | null, picked: Set<string> | null, trail: Set<string> | null, scope: string | null,
 *   chain: Set<string> | null, match: Set<string> | null, way: Set<string> | null, said: Set<string> | null,
 *   chosen: Set<string> | null, open: Set<string>}} Highlight
 */

/**
 * @param {HTMLElement} world
 * @param {{drawn?: () => void}} [hooks]
 */
export function createMap(world, hooks = {}) {
  const svg = /** @type {SVGSVGElement} */ (world.querySelector("#links"));
  const layer = /** @type {HTMLElement} */ (world.querySelector("#labels"));
  const panelLayer = /** @type {HTMLElement} */ (world.querySelector("#panels"));
  const scope = /** @type {HTMLElement} */ (world.querySelector("#scope"));
  /** @type {Map<string, Item>} */
  const items = new Map();
  /** @type {Item[]} */
  let exiting = [];
  /** @type {{el: HTMLElement, item: Item, dx: number, dy: number}[]} */
  let closing = [];
  /** @type {Item[]} */
  let roots = [];
  let rendered = false;
  let instant = false;
  let tween = { t0: 0, ms: 0 };
  let raf = 0;
  /** @type {Highlight} */
  let marks = { selected: null, picked: null, trail: null, scope: null, chain: null, match: null, way: null, said: null, chosen: null, open: new Set() };
  /** @type {string | null} */
  let hovered = null;
  /** @type {Element | null} */
  let pinged = null;

  /**
   * @param {{roots: TNode[], kidsOf: (n: TNode) => TNode[],
   *   label: (n: TNode, depth: number) => {html: string, cls: string},
   *   panels?: (n: TNode) => HTMLElement[], instant?: boolean, plan: import("./layout.js").Plan}} spec
   */
  function render(spec) {
    instant = !!spec.instant;
    const seen = new Set();
    /** @type {Set<Item>} */
    const dirty = new Set();
    /** @type {Item[]} */
    const order = [];
    /** @param {TNode} node @param {Item | null} parent @param {number} depth @returns {Item} */
    const build = (node, parent, depth) => {
      seen.add(node.id);
      let item = items.get(node.id);
      if (!item) {
        const back = exiting.findIndex((e) => e.id === node.id);
        if (back >= 0) {
          item = exiting[back];
          exiting.splice(back, 1);
        } else {
          const el = document.createElement("div");
          el.dataset.id = node.id;
          const path = document.createElementNS(SVG, "path");
          layer.append(el);
          svg.append(path);
          item = /** @type {Item} */ (/** @type {unknown} */ ({ id: node.id, el, path, key: "", panels: [], pws: [], phs: [], pdx: [], pdy: [], pt: 0, cx: NaN, cy: NaN, co: 0, fresh: true, side: 1, cs: 1 }));
        }
        items.set(node.id, item);
      }
      item.node = node;
      item.parent = parent;
      item.o = 1;
      const { html, cls } = spec.label(node, depth);
      const key = cls + "|" + depth + "|" + html;
      if (key !== item.key || depth !== item.depth) {
        item.key = key;
        item.depth = depth;
        item.el.className = "label d" + Math.min(depth, 3) + " " + cls + (item.side < 0 ? " left" : "");
        const size = SIZES[Math.min(depth, SIZES.length - 1)];
        item.el.style.setProperty("--fs", size + "px");
        item.el.style.setProperty("--fsn", String(size));
        item.el.innerHTML = html;
        item.path.classList.toggle("ghost", node.ghost);
        item.path.classList.toggle("hollow", node.type === "goal" && !node.done);
        item.path.classList.toggle("e1", depth === 1);
        item.path.classList.toggle("e2", depth === 2);
        dirty.add(item);
      }
      const panels = spec.panels?.(node) ?? [];
      if (panels.length !== item.panels.length || panels.some((p, i) => p !== item.panels[i])) {
        for (const el of item.panels) if (!panels.includes(el)) fold(item, el);
        const before = item.panels;
        item.panels = panels;
        for (const el of panels) if (!before.includes(el)) unfold(item, el);
        dirty.add(item);
      }
      if (item.panels.length) dirty.add(item);
      order.push(item);
      item.kids = spec.kidsOf(node).map((kid) => build(kid, item, depth + 1));
      return item;
    };
    roots = spec.roots.map((root) => build(root, null, 0));

    for (const [id, item] of items)
      if (!seen.has(id)) {
        items.delete(id);
        item.o = 0;
        item.pack = null;
        for (const el of item.panels) fold(item, el);
        item.panels = [];
        exiting.push(item);
      }

    for (const item of dirty) measure(item);
    layout(roots, spec.plan);
    const cut = order.filter((item) => (item.col !== undefined) !== item.el.classList.contains("clip"));
    for (const item of cut) item.el.classList.toggle("clip", item.col !== undefined);
    for (const item of cut) measure(item);
    if (cut.length) layout(roots, spec.plan);
    const turned = order.filter((item) => item.side < 0 !== item.el.classList.contains("left"));
    for (const item of turned) item.el.classList.toggle("left", item.side < 0);
    for (const item of turned) measure(item);

    for (const item of exiting) {
      let up = item.parent;
      while (up && items.get(up.id) !== up) up = up.parent;
      if (up) {
        item.x = item.side < 0 ? up.x - item.w * 0.8 : up.x + up.w - item.w * 0.2;
        item.y = up.y + (up.lh - item.lh) / 2;
      }
    }
    for (const item of order) {
      if (!item.fresh) continue;
      item.fresh = false;
      item.cs = item.side;
      const up = item.parent;
      if (rendered && up && !Number.isNaN(up.cx)) {
        item.cx = item.side < 0 ? up.cx - item.w : up.cx + up.lw;
        item.cy = up.cy + (up.lh - item.lh) / 2;
        item.co = 0;
      } else {
        item.cx = item.x;
        item.cy = item.y;
        item.co = rendered ? 0 : 1;
      }
    }
    start(rendered && !instant ? MOVE_MS : 0);
    rendered = true;
    paint();
  }

  /** @param {Item} item */
  function measure(item) {
    const left = item.side < 0;
    item.el.classList.toggle("blocks", item.panels.length > 0);
    /** @type {{panel: HTMLElement, gap: HTMLElement, row: HTMLElement}[]} */
    const open = [];
    for (const panel of item.panels) {
      const gap = /** @type {HTMLElement | null} */ (item.el.querySelector('[data-gap="' + panel.dataset.id + '"]'));
      const row = /** @type {HTMLElement | null} */ (gap?.previousElementSibling ?? null);
      if (gap && row) open.push({ panel, gap, row });
    }
    // Writes, then reads, so the labels are laid out once for all their blocks.
    for (const { panel, row } of open) {
      panel.style.setProperty("--row-w", row.offsetWidth + "px");
      panel.style.setProperty("--row-h", row.offsetHeight + "px");
      const name = /** @type {HTMLElement} */ (row.querySelector(".name") ?? row);
      panel.style.setProperty("--indent", PAD + (name === row ? 15 : offsetIn(name, row).x) + "px");
    }
    item.pws = item.panels.map((p) => p.offsetWidth);
    item.phs = item.panels.map((p) => p.offsetHeight);
    for (const { panel, gap, row } of open) {
      const i = item.panels.indexOf(panel);
      gap.style.width = item.pws[i] - PAD + "px";
      gap.style.height = item.phs[i] - PAD - row.offsetHeight + BELOW + "px";
    }
    item.pdx = item.panels.map(() => 0);
    item.pdy = item.panels.map(() => 0);
    item.gh = 0;
    let top = 0;
    for (const { panel, gap, row } of open) {
      const i = item.panels.indexOf(panel);
      const at = offsetIn(row, item.el);
      item.pdx[i] = left ? at.x + row.offsetWidth + PAD - item.pws[i] : at.x - PAD;
      // A block on the left still grows from the tree, but its head row reads from the block's left edge.
      if (left) row.style.setProperty("--shift", item.pdx[i] + PAD - at.x + "px");
      item.gh += gap.offsetHeight;
      item.pdy[i] = at.y - PAD;
      top = Math.min(top, at.y - PAD);
    }
    item.pt = -top;
    const line = /** @type {HTMLElement} */ (item.el.firstElementChild);
    item.lh = line.offsetHeight;
    item.rw = line.offsetWidth;
    item.lw = item.el.offsetWidth;
    item.eh = item.el.offsetHeight;
    item.w = item.lw;
    item.ph = item.eh - item.lh;
    const glyph = /** @type {HTMLElement | null} */ (line.querySelector(".glyph"));
    const g = glyph ? offsetIn(glyph, item.el) : { x: 7, y: item.lh / 2 - 4 };
    item.gx = g.x + (glyph?.offsetWidth ?? 8) / 2;
    item.gy = g.y + (glyph?.offsetHeight ?? 8) / 2;
    const name = /** @type {HTMLElement | null} */ (line.querySelector(".name"));
    item.nx = name ? offsetIn(name, item.el).x : item.gx + 8;
    item.ne = name ? item.nx + name.offsetWidth : item.nx;
    item.held = false;
    item.lines = [...item.el.querySelectorAll(".p")].map((el) => {
      const p = /** @type {HTMLElement} */ (el);
      const at = offsetIn(p, item.el);
      if (p.classList.contains("head")) item.held = true;
      return { id: p.dataset.id ?? "", x: left ? at.x + p.offsetWidth - 7.5 : at.x + 7.5, y: at.y + p.offsetHeight / 2 };
    });
  }

  /** @param {Item} item @param {HTMLElement} el */
  function offset(item, el) {
    const i = item.panels.indexOf(el);
    return { dx: item.pdx[i] ?? 0, dy: item.pdy[i] ?? 0 };
  }

  /** @param {Item} item @param {HTMLElement} el */
  function unfold(item, el) {
    const back = closing.findIndex((c) => c.el === el);
    if (back >= 0) closing.splice(back, 1);
    el.getAnimations().forEach((a) => a.cancel());
    if (!el.isConnected) panelLayer.append(el);
    if (!rendered || reduced.matches || instant) return;
    el.animate(
      [
        { clipPath: "inset(-" + HALO + "px -" + HALO + "px calc(100% - " + HEAD + "px) -" + HALO + "px)", opacity: 0.6 },
        { clipPath: "inset(-" + HALO + "px)", opacity: 1 },
      ],
      { duration: MOVE_MS, easing: EASE },
    );
  }

  /** @param {Item} item @param {HTMLElement} el */
  function fold(item, el) {
    if (reduced.matches) return void el.remove();
    const entry = { el, item, ...offset(item, el) };
    closing.push(entry);
    el.getAnimations().forEach((a) => a.cancel());
    const anim = el.animate(
      [
        { clipPath: "inset(-" + HALO + "px)", opacity: 1 },
        { clipPath: "inset(-" + HALO + "px -" + HALO + "px calc(100% - " + HEAD + "px) -" + HALO + "px)", opacity: 0 },
      ],
      { duration: MOVE_MS * 0.8, easing: EASE, fill: "forwards" },
    );
    anim.onfinish = () => {
      if (!closing.includes(entry)) return;
      closing = closing.filter((c) => c !== entry);
      el.remove();
    };
  }

  /** @param {HTMLElement} el @param {number} x @param {number} y */
  function place(el, x, y) {
    el.style.transform = "translate(" + x + "px," + y + "px)";
  }

  /** @param {number} ms */
  function start(ms) {
    for (const item of items.values()) hold(item);
    for (const item of exiting) hold(item);
    tween = { t0: performance.now(), ms: reduced.matches ? 0 : ms };
    if (!raf) raf = requestAnimationFrame(frame);
  }

  /** @param {Item} item */
  function hold(item) {
    item.fx = item.cx;
    item.fy = item.cy;
    item.fo = item.co;
    item.fs = item.cs;
  }

  /** @param {number} now */
  function frame(now) {
    const p = tween.ms ? Math.min(1, Math.max(0, (now - tween.t0) / tween.ms)) : 1;
    const e = 1 - (1 - p) ** 3;
    for (const item of items.values()) step(item, e);
    for (const item of exiting) step(item, e);
    for (const item of items.values()) draw(item);
    for (const item of exiting) draw(item);
    for (const c of closing) place(c.el, c.item.cx + c.dx, c.item.cy + c.dy);
    if (p < 1) {
      raf = requestAnimationFrame(frame);
      hooks.drawn?.();
      return;
    }
    raf = 0;
    for (const item of exiting) {
      item.el.remove();
      item.path.remove();
      item.ground?.remove();
    }
    exiting = [];
    hooks.drawn?.();
  }

  /** @param {Item} item @param {number} e */
  function step(item, e) {
    if (item.carried) return;
    item.cx = item.fx + (item.x - item.fx) * e;
    item.cy = item.fy + (item.y - item.fy) * e;
    item.co = item.fo + (item.o - item.fo) * e;
    item.cs = item.fs + (item.side - item.fs) * e;
  }

  /** @param {Item} item */
  function draw(item) {
    item.el.style.transform = "translate(" + item.cx + "px," + item.cy + "px)";
    item.el.style.opacity = item.co >= 1 ? "" : String(item.co);
    for (let i = 0; i < item.panels.length; i++) place(item.panels[i], item.cx + (item.pdx[i] ?? 0), item.cy + (item.pdy[i] ?? 0));
    ground(item);
    const up = item.parent;
    if (!up || (item.col ?? 0) > 0) {
      item.path.removeAttribute("d");
      return;
    }
    const rowL = up.cx + (up.side < 0 ? up.w - up.rw : 0);
    const u = (1 - item.cs) / 2;
    const mix = (/** @type {number} */ r, /** @type {number} */ l) => (u ? r + (l - r) * u : r);
    item.path.setAttribute(
      "d",
      curve(mix(rowL + up.rw, rowL), up.cy + up.lh / 2, mix(up.cx + up.w + STEM, up.cx - STEM), mix(item.cx, item.cx + item.w), item.cy + item.lh / 2),
    );
    item.path.style.opacity = item.co >= 1 ? "" : String(item.co);
  }

  /** @param {Item} item */
  function ground(item) {
    const leaves = /** @type {Item[]} */ (/** @type {unknown} */ (item.pack?.leaves ?? []));
    if (!leaves.length) {
      item.ground?.remove();
      item.ground = undefined;
      return;
    }
    if (!item.ground) {
      item.ground = document.createElementNS(SVG, "rect");
      item.ground.classList.add("ground");
      item.ground.setAttribute("rx", "8");
      svg.prepend(item.ground);
    }
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const leaf of leaves) {
      if (leaf.carried) continue;
      x0 = Math.min(x0, leaf.cx);
      y0 = Math.min(y0, leaf.cy);
      x1 = Math.max(x1, leaf.cx + leaf.w);
      y1 = Math.max(y1, leaf.cy + leaf.lh);
    }
    const g = item.ground;
    g.setAttribute("x", String(x0 - GROUND_X));
    g.setAttribute("y", String(y0 - GROUND_Y));
    g.setAttribute("width", String(x1 - x0 + 2 * GROUND_X));
    g.setAttribute("height", String(y1 - y0 + 2 * GROUND_Y));
    g.style.opacity = item.co >= 1 ? "" : String(item.co);
  }

  /** @param {Highlight} next */
  function highlight(next) {
    marks = next;
    paint();
    hooks.drawn?.();
  }

  function paint() {
    const { selected, picked, trail, chain, match, way, said, chosen, open } = marks;
    for (const item of items.values()) {
      const lit = !match || match.has(item.id);
      const onWay = !lit && !!way && way.has(item.id);
      const dim = !lit && !onWay;
      item.el.classList.toggle("dim", dim);
      item.el.classList.toggle("way", onWay);
      item.el.classList.toggle("said", !!said && said.has(item.id));
      item.el.classList.toggle("chosen", !!chosen && chosen.has(item.id));
      item.el.classList.toggle("sel", item.id === selected);
      item.el.classList.toggle("picked", !!picked && picked.has(item.id));
      item.el.classList.toggle("open", open.has(item.id));
      item.el.classList.toggle("hover", item.id === hovered);
      for (const panel of item.panels) {
        panel.classList.toggle("sel", panel.dataset.id === selected);
        panel.classList.toggle("picked", !!picked && picked.has(panel.dataset.id ?? ""));
      }
      item.path.classList.toggle("lit", !!trail && trail.has(item.id) && !!item.parent && trail.has(item.parent.id));
      item.path.classList.toggle("dim", dim);
      item.ground?.classList.toggle("dim", !!match && !(item.pack?.leaves ?? []).some((leaf) => match.has(leaf.id)));
      for (const line of item.el.querySelectorAll(".p")) {
        const id = /** @type {HTMLElement} */ (line).dataset.id ?? "";
        line.classList.toggle("sel", id === selected);
        line.classList.toggle("picked", !!picked && picked.has(id));
        line.classList.toggle("open", open.has(id));
        line.classList.toggle("chain", !!chain && chain.has(id));
        line.classList.toggle("dim", !!match && !match.has(id));
        line.classList.toggle("said", !!said && said.has(id));
        line.classList.toggle("chosen", !!chosen && chosen.has(id));
      }
    }
    let owner = marks.scope ? items.get(marks.scope) : undefined;
    if (owner && !owner.parent) owner = undefined;
    if (owner) {
      const r = subtreeBounds(owner);
      scope.style.transform = "translate(" + (r.x - 12) + "px," + (r.y - 8) + "px)";
      scope.style.width = r.w + 26 + "px";
      scope.style.height = r.h + 16 + "px";
    }
    scope.classList.toggle("on", !!owner);
  }

  /** @param {string | null} id */
  function hover(id) {
    if (id === hovered) return;
    if (hovered) items.get(hovered)?.el.classList.remove("hover");
    hovered = id;
    const item = id ? items.get(id) : undefined;
    if (!item) return;
    item.el.classList.add("hover");
    const path = item.side < 0 ? item.el.querySelector(":scope > .line:not(.head) > .path") : null;
    if (!path) return;
    item.el.classList.remove("path-below");
    item.el.classList.toggle("path-below", path.getBoundingClientRect().left < 4);
  }

  /** @param {string | null} id */
  function ping(id) {
    pinged?.classList.remove("peer");
    pinged = id ? items.get(id)?.el ?? layer.querySelector('.p[data-id="' + id + '"]') : null;
    pinged?.classList.add("peer");
  }

  /** @type {Element[]} */
  let outlined = [];
  /** @type {Set<string> | null} */
  let peeked = null;
  /** @param {Iterable<string> | null} ids @param {number | Map<string, number>} [hue] */
  function outline(ids, hue = 0) {
    for (const el of outlined) {
      el.classList.remove("peek");
      /** @type {HTMLElement} */ (el).style.removeProperty("--peek-h");
    }
    outlined = [];
    peeked = ids ? new Set(ids) : null;
    if (peeked) {
      if (typeof hue === "number") world.style.setProperty("--peek-h", String(hue));
      for (const id of peeked) {
        const el = items.get(id)?.el.querySelector(".line") ?? layer.querySelector('.p[data-id="' + id + '"]');
        if (!el || outlined.includes(el)) continue;
        outlined.push(el);
        if (typeof hue !== "number") /** @type {HTMLElement} */ (el).style.setProperty("--peek-h", String(hue.get(id) ?? 0));
      }
      for (const el of outlined) el.classList.add("peek");
    }
    hooks.drawn?.();
  }

  /** @param {Item} item */
  function subtreeBounds(item) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    /** @param {Item} it */
    const walk = (it) => {
      x0 = Math.min(x0, it.x);
      y0 = Math.min(y0, it.y);
      x1 = Math.max(x1, it.x + it.w);
      y1 = Math.max(y1, it.y + it.lh + it.ph);
      it.kids.forEach(walk);
    };
    walk(item);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** @param {string} id */
  function rectOf(id) {
    const item = items.get(id);
    if (item) return { x: item.x, y: item.y, w: item.lw, h: item.lh };
    const line = /** @type {HTMLElement | null} */ (layer.querySelector('.p[data-id="' + id + '"]'));
    const owner = line && items.get(/** @type {HTMLElement} */ (line.closest(".label")).dataset.id ?? "");
    if (!line || !owner) return null;
    return { x: owner.x + line.offsetLeft, y: owner.y + line.offsetTop, w: line.offsetWidth, h: line.offsetHeight };
  }

  /** @param {string} id */
  function blockOf(id) {
    const item = items.get(id);
    if (!item) return null;
    return { x: item.x, y: item.y, w: item.w, h: item.lh + item.ph };
  }

  /** @param {string | null} [id] */
  function bounds(id) {
    const one = id ? items.get(id) : undefined;
    if (one) return subtreeBounds(one);
    let box = null;
    for (const root of roots) {
      const r = subtreeBounds(root);
      box = box
        ? (() => {
            const x = Math.min(box.x, r.x);
            const y = Math.min(box.y, r.y);
            return { x, y, w: Math.max(box.x + box.w, r.x + r.w) - x, h: Math.max(box.y + box.h, r.y + r.h) - y };
          })()
        : r;
    }
    return box ?? { x: 0, y: 0, w: 1, h: 1 };
  }

  /** @param {Iterable<string>} ids */
  function boundsOf(ids) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const id of ids) {
      const it = items.get(id);
      if (!it) continue;
      x0 = Math.min(x0, it.x);
      y0 = Math.min(y0, it.y);
      x1 = Math.max(x1, it.x + it.w);
      y1 = Math.max(y1, it.y + it.lh + it.ph);
    }
    return x1 < x0 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function stale() {
    for (const item of items.values())
      for (let i = 0; i < item.panels.length; i++)
        if (item.panels[i].offsetHeight !== item.phs[i] || item.panels[i].offsetWidth !== item.pws[i]) return true;
    return false;
  }

  /** @param {Iterable<string>} ids */
  function flash(ids) {
    const change = getComputedStyle(document.documentElement).getPropertyValue("--change").trim() || "#2f6fed";
    for (const id of ids) {
      const name = items.get(id)?.el.querySelector(".name") ?? layer.querySelector('.p[data-id="' + id + '"]');
      if (!name) continue;
      name.getAnimations().forEach((a) => a.cancel());
      name.animate(
        [{ backgroundColor: "color-mix(in srgb, " + change + " 28%, transparent)" }, { backgroundColor: "color-mix(in srgb, " + change + " 0%, transparent)" }],
        { duration: 1400, easing: "cubic-bezier(.3,0,.4,1)" },
      );
    }
  }

  function rows() {
    /** @type {{id: string, x: number, y: number, w: number, h: number}[]} */
    const out = [];
    for (const item of items.values()) {
      out.push({ id: item.id, x: item.side < 0 ? item.x + item.w - item.rw : item.x, y: item.y, w: item.rw, h: item.lh });
      for (const el of item.el.querySelectorAll(".p")) {
        const p = /** @type {HTMLElement} */ (el);
        const at = offsetIn(p, item.el);
        out.push({ id: p.dataset.id ?? "", x: item.x + at.x, y: item.y + at.y, w: p.offsetWidth, h: p.offsetHeight });
      }
    }
    return out;
  }

  /** @param {string} id */
  function carry(id) {
    const top = items.get(id);
    if (!top) return null;
    /** @type {Item[]} */
    const branch = [];
    const walk = (/** @type {Item} */ item) => {
      branch.push(item);
      item.kids.forEach(walk);
    };
    walk(top);
    const from = branch.map((item) => ({ x: item.cx, y: item.cy }));
    /** @param {boolean} on */
    const lift = (on) => {
      for (const item of branch) {
        item.carried = on;
        for (const el of [item.el, item.path, ...item.panels]) el.classList.toggle("carried", on);
      }
      top.parent?.ground && ground(top.parent);
    };
    lift(true);
    return {
      /** @param {number} dx @param {number} dy */
      move(dx, dy) {
        branch.forEach((item, i) => {
          item.cx = from[i].x + dx;
          item.cy = from[i].y + dy;
        });
        for (const item of branch) draw(item);
        hooks.drawn?.();
      },
      drop: () => lift(false),
    };
  }

  /** @param {string} id @returns {number[] | null} */
  function anchorOf(id) {
    const item = items.get(id);
    if (item) return [item.side < 0 ? item.cx + item.w : item.cx, item.cy + item.lh / 2];
    for (const owner of items.values()) {
      const line = owner.lines.find((l) => l.id === id);
      if (line) return [owner.cx + line.x, owner.cy + line.y];
    }
    return null;
  }

  /** @param {string} id */
  function elementOf(id) {
    return items.get(id)?.el.querySelector(".line") ?? layer.querySelector('.p[data-id="' + id + '"]');
  }

  return {
    render,
    highlight,
    hover,
    ping,
    outline,
    flash,
    rectOf,
    blockOf,
    bounds,
    boundsOf,
    stale,
    elementOf,
    rows,
    carry,
    items: () => items,
    marked: () => marks,
    peeked: () => peeked,
    has: (/** @type {string} */ id) => items.has(id),
    /** @param {string} id */
    sideOf: (/** @type {string} */ id) => items.get(id)?.side ?? 1,
    /** @param {string} id */
    hasLine: (/** @type {string} */ id) => !!layer.querySelector('.p[data-id="' + id + '"]'),
    anchorOf,
  };
}

/** @param {HTMLElement} el @param {HTMLElement} root */
function offsetIn(el, root) {
  let x = 0;
  let y = 0;
  for (let at = /** @type {HTMLElement | null} */ (el); at && at !== root; at = /** @type {HTMLElement | null} */ (at.offsetParent)) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return { x, y };
}

/** @param {number} sx @param {number} sy @param {number} bx @param {number} tx @param {number} ty */
function curve(sx, sy, bx, tx, ty) {
  if (Math.abs(ty - sy) < 0.5) return "M" + sx + "," + sy + "H" + tx;
  const c = (tx - bx) * 0.55;
  return "M" + sx + "," + sy + "H" + bx + "C" + (bx + c) + "," + sy + " " + (tx - c) + "," + ty + " " + tx + "," + ty;
}
