
const HUES = [140, 168, 195, 221, 248, 275, 302, 330, 355, 22, 48, 88];
const EYES = ["dot", "pill", "square"];
const GAPS = { dot: 12.5, pill: 14.5, square: 12.5 };
const WIDER = 1.35;
const WIDE = { dot: 17.95, pill: 15.23, square: 17.14 };
const LINE = 7.62;
export const GAZE = [-2.6, 1.6];
export const REACH = 3.7;

/** @param {string} seed */
function random(seed) {
  let h = 0x811c9dc5;
  for (const ch of seed) {
    h ^= /** @type {number} */ (ch.codePointAt(0));
    h = Math.imul(h, 0x01000193);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @typedef {{hue: number, eyes: "dot" | "pill" | "square", wide: boolean}} Traits */

/** @type {Record<string, number>} */
let looks = {};
/** @type {Map<string, number>} */
let hues = new Map();

/** @param {string} id */
const seedOf = (id) => (looks[id] ? id + "#" + looks[id] : id);

/** @param {string[]} ids @param {Record<string, number>} given */
export function setHues(ids, given) {
  looks = given;
  /** @type {Map<string, number>} */
  const next = new Map();
  const taken = new Set();
  for (const id of [...ids].sort()) {
    if (taken.size === HUES.length) taken.clear();
    let i = HUES.indexOf(traits(seedOf(id)).hue);
    while (taken.has(HUES[i])) i = (i + 1) % HUES.length;
    taken.add(HUES[i]);
    next.set(id, HUES[i]);
  }
  const changed = next.size !== hues.size || [...next].some(([id, hue]) => hues.get(id) !== hue);
  hues = next;
  return changed;
}

/** @type {Map<string, Traits>} */
const traitsOf = new Map();

/** @param {string} seed @returns {Traits} */
function traits(seed) {
  let t = traitsOf.get(seed);
  if (t) return t;
  const r = random(seed);
  /** @template T @param {T[]} list */
  const pick = (list) => list[Math.floor(r() * list.length)];
  r();
  t = { hue: pick(HUES), eyes: /** @type {Traits["eyes"]} */ (pick(EYES)), wide: pick([false, true]) };
  traitsOf.set(seed, t);
  return t;
}

function squircle(cx = 32, cy = 32, w = 62, h = 54, n = 4.2) {
  let d = "";
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const x = cx + (w / 2) * Math.sign(c) * Math.abs(c) ** (2 / n);
    const y = cy + (h / 2) * Math.sign(s) * Math.abs(s) ** (2 / n);
    d += (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
  }
  return d + "Z";
}
const HEAD = squircle();

/** @param {number} v */
const n = (v) => String(Math.round(v * 100) / 100);

/** @param {Traits["eyes"]} kind @param {number} x @param {number} y */
function eye(kind, x, y) {
  switch (kind) {
    case "dot":
      return '<circle cx="' + n(x) + '" cy="' + n(y) + '" r="8.98"/>';
    case "pill":
      return '<rect x="' + n(x - 7.62) + '" y="' + n(y - 12.24) + '" width="15.23" height="24.48" rx="7.62"/>';
    default:
      return '<rect x="' + n(x - 8.57) + '" y="' + n(y - 8.57) + '" width="17.14" height="17.14" rx="4.35"/>';
  }
}

/** @param {Traits["eyes"]} kind @param {number} x @param {number} y */
function shut(kind, x, y) {
  const half = (WIDE[kind] - LINE) / 2;
  return "M" + n(x - half) + " " + n(y) + "H" + n(x + half);
}

/**
 * @param {string} id
 * @param {{size?: number, running?: boolean, blink?: boolean, gaze?: number[]}} [how]
 */
export function pet(id, { size = 26, running = false, blink = false, gaze = GAZE } = {}) {
  const t = traits(seedOf(id));
  const gap = GAPS[t.eyes] * (t.wide ? WIDER : 1);
  const l = 32 - gap;
  const r = 32 + gap;
  const cls = "pet" + (running ? "" : " is-off") + (blink ? " is-blink" : "");
  return (
    '<svg class="' + cls + '" width="' + size + '" height="' + size + '" viewBox="0 0 64 64" aria-hidden="true" style="--h:' + hueOf(id) + '">' +
    '<path class="p-head" d="' + HEAD + '"/>' +
    '<g class="p-eyes" style="translate:' + gaze[0] + "px " + gaze[1] + 'px">' +
    '<g class="p-open">' + eye(t.eyes, l, 33) + eye(t.eyes, r, 33) + "</g>" +
    '<path class="p-shut" d="' + shut(t.eyes, l, 33) + shut(t.eyes, r, 33) + '" stroke-width="' + LINE + '"/>' +
    "</g></svg>"
  );
}

/** @param {string} id */
export const hueOf = (id) => hues.get(id) ?? traits(seedOf(id)).hue;
