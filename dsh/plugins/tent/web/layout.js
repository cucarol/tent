
/**
 * @typedef {{id: string, depth: number, w: number, lh: number, ph: number, pt?: number, gh?: number, kids: Box[],
 *   x?: number, y?: number, bt?: number, bb?: number, offs?: number[], side?: number, col?: number,
 *   pack?: Pack | null}} Box
 * @typedef {{sides: Map<string, number>, placed: Record<string, number>, resplit: boolean, half: number,
 *   fold: {tight: boolean | null}, room: {w: number, h: number}, folded?: boolean}} Plan
 * @typedef {{from: number, rows: number}} Fold
 */

const GAP_X = [72, 52, 44, 40];
const ROOT_GAP = 56;
/** @type {Record<"LOOSE" | "TIGHT", Fold>} */
const FOLDS = { LOOSE: { from: 9, rows: 1.5 }, TIGHT: { from: 4, rows: 0.8 } };
const FIT_LEAST = 0.3;
const COL_GAP = 28;
const ROW_GAP = 6;

/** @typedef {{leaves: Box[], rows: number, cols: Box[][], widths: number[], pitch: number}} Pack */

/** @param {Box} b */
const plain = (b) => !b.kids.length && b.ph < 1 && !b.pt;

/** @param {Box} box @param {Fold | null} fold @returns {Pack | null} */
function pack(box, fold) {
  const leaves = box.kids.filter(plain);
  if (!fold || leaves.length < fold.from) return null;
  const n = leaves.length;
  const k = Math.ceil(n / Math.ceil(Math.sqrt(n * fold.rows)));
  /** @type {Box[][]} */
  const cols = [];
  let at = 0;
  for (let c = 0; c < k; c++) {
    const take = Math.floor(n / k) + (c < n % k ? 1 : 0);
    cols.push(leaves.slice(at, (at += take)));
  }
  const rows = cols[0].length;
  const widths = cols.map((col) => Math.max(...col.map((b) => b.w)));
  const pitch = Math.max(...leaves.map((b) => b.lh)) + ROW_GAP;
  return { leaves, rows, cols, widths, pitch };
}

/** @param {Box} box */
function units(box) {
  const p = box.pack;
  if (!p) return box.kids;
  const lh = p.leaves[0].lh;
  /** @type {Box} */
  const block = { id: "", depth: box.depth + 1, w: 0, lh, ph: 0, kids: [], bt: -lh / 2, bb: (p.rows - 1) * p.pitch + lh / 2 };
  return [...box.kids.filter((k) => !p.leaves.includes(k)), block];
}

/** @param {Box[]} roots @param {Plan} plan */
export function layout(roots, plan) {
  if (plan.resplit) plan.sides.clear();
  if (plan.fold.tight === null || (plan.resplit && !plan.folded)) {
    place(roots, plan, null);
    plan.fold.tight = scale(roots, plan.room) < FIT_LEAST;
    plan.folded = true;
  }
  place(roots, plan, plan.fold.tight ? FOLDS.TIGHT : FOLDS.LOOSE);
}

/** @param {Box[]} roots @param {Plan} plan @param {Fold | null} fold */
function place(roots, plan, fold) {
  let top = 0;
  for (const root of roots) {
    measure(root, fold);
    split(root, plan);
    const anchor = top - /** @type {number} */ (root.bt);
    assign(root, 0, anchor, 1);
    top = anchor + /** @type {number} */ (root.bb) + ROOT_GAP;
  }
}

/** @param {Box[]} roots @param {{w: number, h: number}} room */
function scale(roots, room) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  /** @param {Box} b */
  const visit = (b) => {
    const x = /** @type {number} */ (b.x);
    const y = /** @type {number} */ (b.y);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + b.w);
    y1 = Math.max(y1, y + b.lh + b.ph);
    b.kids.forEach(visit);
  };
  roots.forEach(visit);
  return x1 < x0 ? Infinity : Math.min(room.w / Math.max(x1 - x0, 1), room.h / Math.max(y1 - y0, 1));
}

/** @param {Box} a @param {Box} b */
const between = (a, b) => (a.kids.length || b.kids.length ? 10 : 6);

/** @param {Box[]} kids @param {(b: Box) => {bt: number, bb: number}} band */
function stack(kids, band) {
  let cursor = 0;
  /** @type {number[]} */
  const offsets = [];
  const bands = kids.map(band);
  kids.forEach((kid, i) => {
    if (i) cursor += between(kids[i - 1], kid);
    offsets.push(cursor - bands[i].bt);
    cursor = offsets[i] + bands[i].bb;
  });
  const middle = (offsets[0] + offsets[offsets.length - 1]) / 2;
  const offs = offsets.map((a) => a - middle);
  return { offs, bt: offs[0] + bands[0].bt, bb: offs[offs.length - 1] + bands[bands.length - 1].bb };
}

/** @param {Box} box @param {Fold | null} fold */
function measure(box, fold) {
  const ownTop = -box.lh / 2 - (box.pt ?? 0);
  const ownBottom = box.lh / 2 + box.ph;
  for (const kid of box.kids) measure(kid, fold);
  box.pack = box.depth > 0 ? pack(box, fold) : null;
  for (const kid of box.kids) kid.col = undefined;
  if (!box.kids.length) {
    box.bt = ownTop;
    box.bb = ownBottom;
    return;
  }
  const s = stack(units(box), (b) => ({ bt: /** @type {number} */ (b.bt), bb: /** @type {number} */ (b.bb) }));
  box.offs = s.offs;
  box.bt = Math.min(ownTop, s.bt);
  box.bb = Math.max(ownBottom, s.bb);
}

/** @param {Box} box @returns {{bt: number, bb: number}} */
function bare(box) {
  const ownTop = -box.lh / 2;
  const ownBottom = box.lh / 2 + box.ph - (box.gh ?? 0);
  if (!box.kids.length) return { bt: ownTop, bb: ownBottom };
  const s = stack(units(box), (b) => (b.id ? bare(b) : { bt: /** @type {number} */ (b.bt), bb: /** @type {number} */ (b.bb) }));
  return { bt: Math.min(ownTop, s.bt), bb: Math.max(ownBottom, s.bb) };
}

const EVERY_WAY = 16;

/**
 * @param {Box[]} kids @param {number[]} heights @param {number[]} pins
 * @returns {number[]}
 */
function share(kids, heights, pins) {
  const n = kids.length;
  if (n > EVERY_WAY) {
    const sides = pins.map((p) => p || 1);
    let right = 0;
    let left = 0;
    pins.forEach((p, i) => {
      if (p > 0) right += heights[i];
      else if (p < 0) left += heights[i];
    });
    for (const i of heights.map((_, i) => i).sort((a, b) => heights[b] - heights[a])) {
      if (pins[i]) continue;
      if (left < right) {
        sides[i] = -1;
        left += heights[i];
      } else right += heights[i];
    }
    return sides;
  }
  /** @param {number} mask */
  const tall = (mask) => {
    const sum = [0, 0];
    const last = [-1, -1];
    for (let i = 0; i < n; i++) {
      const s = (mask >> i) & 1;
      if (last[s] >= 0) sum[s] += between(kids[last[s]], kids[i]);
      sum[s] += heights[i];
      last[s] = i;
    }
    return Math.max(sum[0], sum[1]);
  };
  /** @param {number} mask */
  const runs = (mask) => {
    let r = 0;
    for (let i = 1; i < n; i++) if (((mask >> i) & 1) !== ((mask >> (i - 1)) & 1)) r++;
    return r;
  };
  /** @type {number[]} */
  const masks = [];
  for (let mask = 0; mask < 1 << n; mask++)
    if ((pins[0] || mask & 1) && pins.every((p, i) => !p || ((mask >> i) & 1 ? 1 : -1) === p)) masks.push(mask);
  const t = masks.map(tall);
  const least = Math.min(...t);
  const slack = Math.max(least * 0.03, 24);
  let pick = -1;
  masks.forEach((mask, i) => {
    if (t[i] > least + slack) return;
    if (pick < 0 || runs(mask) < runs(masks[pick]) || (runs(mask) === runs(masks[pick]) && t[i] < t[pick])) pick = i;
  });
  return kids.map((_, i) => ((masks[pick] >> i) & 1 ? 1 : -1));
}

/** @param {Box} root @param {Plan} plan */
function split(root, plan) {
  const kids = root.kids;
  for (const kid of kids) kid.side = 1;
  if (!kids.length) return;
  const heights = kids.map((kid) => {
    const b = bare(kid);
    return b.bb - b.bt;
  });
  const pins = kids.map((kid) => plan.placed[kid.id] ?? 0);
  if (plan.resplit) {
    const total = heights.reduce((a, h, i) => a + h + (i ? between(kids[i - 1], kids[i]) : 0), 0);
    const sides = kids.length > 1 && total >= plan.half ? share(kids, heights, pins) : pins.map((p) => p || 1);
    kids.forEach((kid, i) => plan.sides.set(kid.id, sides[i]));
  }
  kids.forEach((kid, i) => pins[i] && plan.sides.set(kid.id, pins[i]));
  let right = 0;
  let left = 0;
  kids.forEach((kid, i) => {
    const side = plan.sides.get(kid.id);
    if (side === 1) right += heights[i];
    else if (side === -1) left += heights[i];
  });
  kids.forEach((kid, i) => {
    let side = plan.sides.get(kid.id);
    if (!side) {
      side = left < right ? -1 : 1;
      plan.sides.set(kid.id, side);
      if (side === 1) right += heights[i];
      else left += heights[i];
    }
    kid.side = side;
  });
  const band = (/** @type {Box} */ b) => ({ bt: /** @type {number} */ (b.bt), bb: /** @type {number} */ (b.bb) });
  root.offs = kids.map(() => 0);
  root.bt = -root.lh / 2 - (root.pt ?? 0);
  root.bb = root.lh / 2 + root.ph;
  for (const side of [1, -1]) {
    const mine = kids.filter((kid) => kid.side === side);
    if (!mine.length) continue;
    const s = stack(mine, band);
    mine.forEach((kid, i) => (/** @type {number[]} */ (root.offs)[kids.indexOf(kid)] = s.offs[i]));
    root.bt = Math.min(root.bt, s.bt);
    root.bb = Math.max(root.bb, s.bb);
  }
}

/** @param {Box} box @param {number} x @param {number} anchor @param {number} side */
function assign(box, x, anchor, side) {
  box.x = x;
  box.y = anchor - box.lh / 2;
  box.side = side;
  const gap = GAP_X[Math.min(box.depth, GAP_X.length - 1)];
  const offs = /** @type {number[]} */ (box.offs);
  const p = box.pack;
  if (box.depth === 0 || !p) {
    box.kids.forEach((kid, i) => {
      const s = box.depth === 0 ? /** @type {number} */ (kid.side) : side;
      assign(kid, s > 0 ? x + box.w + gap : x - gap - kid.w, anchor + offs[i], s);
    });
    return;
  }
  const rest = box.kids.filter((k) => !p.leaves.includes(k));
  rest.forEach((kid, i) => assign(kid, side > 0 ? x + box.w + gap : x - gap - kid.w, anchor + offs[i], side));
  const top = anchor + offs[rest.length];
  let edge = side > 0 ? x + box.w + gap : x - gap;
  for (let c = 0; c < p.cols.length; c++) {
    p.cols[c].forEach((leaf, r) => {
      assign(leaf, side > 0 ? edge : edge - leaf.w, top + r * p.pitch, side);
      leaf.col = c;
    });
    edge += side * (p.widths[c] + COL_GAP);
  }
}
