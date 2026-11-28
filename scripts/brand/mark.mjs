export const COLOURS = {
  teal: "#1F7D7E",
  mist: "#82B9B8",
  deep: "#24585A",
  dot: "#DF5D2A",
};
export const TONAL = {
  ink: { color: "#1D1C1A", mist: 0.42, teal: 0.7, deep: 1, dot: 0.42 },
  reverse: { color: "#FFFFFF", mist: 1, teal: 0.72, deep: 0.45, dot: 1 },
  current: { color: "currentColor", mist: 0.42, teal: 0.7, deep: 1, dot: 1 },
};
export const PAPER = "#F1ECE2";
export const NIGHT = "#161B1A";
export const INK = "#1D1C1A";
export const REVERSE = "#ECEBE7";

export const BANDS = {
  mist: "M601 103L619 109L633 127L955 713L973 749L975 767L969 785L967 773L957 765L715 657L519 307L519 297L611 127L611 111Z",
  teal: "M583 103L599 103L607 109L607 131L295 705L203 867L193 891L195 909L51 741L47 727L49 709L361 169L375 155L393 147Z",
  deep: "M707 661L733 667L959 769L967 777L967 787L961 795L949 801L249 931L217 929L209 925L197 909L197 883L287 723Z",
};
export const DOT = { cx: 524.8, cy: 557.8, r: 78.2 };
/** What the bands cover in the 1024 box. */
export const BOX = { x0: 47, y0: 103, x1: 975, y1: 931 };

const ORDER = ["mist", "teal", "deep"];

export function bands(c) {
  return (
    `<g stroke-linejoin="round" stroke-width="5">` +
    ORDER.map((k) => `<path d="${BANDS[k]}" fill="${c[k]}" stroke="${c[k]}"/>`).join("") +
    `</g><circle cx="${DOT.cx}" cy="${DOT.cy}" r="${DOT.r}" fill="${c.dot}"/>`
  );
}

/** @param {typeof TONAL.ink} t */
export function tonal(t) {
  return (
    `<g fill="${t.color}">` +
    ORDER.map((k) => `<path d="${BANDS[k]}" fill-opacity="${t[k]}"/>`).join("") +
    `<circle cx="${DOT.cx}" cy="${DOT.cy}" r="${DOT.r}" fill-opacity="${t.dot}"/></g>`
  );
}

/**
 * The mark for an n-pixel box: the same drawing scaled down, with its left, right and top edges on
 * whole pixels.
 * @param {number} n @param {number} pad @param {string} inner
 */
export function fitted(n, pad, inner) {
  const s = (n - 2 * pad) / (BOX.x1 - BOX.x0);
  const tx = pad - BOX.x0 * s;
  const ty = Math.round((n - (BOX.y1 - BOX.y0) * s) / 2) - BOX.y0 * s;
  return `<g transform="translate(${+tx.toFixed(4)} ${+ty.toFixed(4)}) scale(${+s.toFixed(6)})">${inner}</g>`;
}

export const PAD = { 16: 1, 32: 1, 48: 2 };

export const svg = (inner, box, size = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}"${size}>${inner}</svg>\n`;
