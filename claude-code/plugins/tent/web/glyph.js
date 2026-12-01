
const ICONS = {
  goal: '<g stroke="var(--goal)"><path d="M14.6 3.59 21.44 15.44a3 3 0 0 1-2.6 4.5H5.16a3 3 0 0 1-2.6-4.5L9.4 3.59a3 3 0 0 1 5.2 0Z"/><path d="m8.8 13.59 3.2-3.2 3.2 3.2"/></g>',
  prompt:
    '<g stroke="var(--prompt)"><path d="M13.84 2.93 21.07 10.16a2.6 2.6 0 0 1 0 3.68L13.84 21.07a2.6 2.6 0 0 1-3.68 0L2.93 13.84a2.6 2.6 0 0 1 0-3.68L10.16 2.93a2.6 2.6 0 0 1 3.68 0Z"/><path d="m8 9.2 2.8 2.8L8 14.8"/><path d="M12.4 14.8H16"/></g>',
  output: '<g stroke="var(--output)"><circle cx="12" cy="12" r="8.6"/><path d="M16 8v3.2a2 2 0 0 1-2 2H8"/><path d="m10.8 10.4-2.8 2.8 2.8 2.8"/></g>',
};

const MARKS = {
  goal: '<path d="M14.6 3.59 21.44 15.44a3 3 0 0 1-2.6 4.5H5.16a3 3 0 0 1-2.6-4.5L9.4 3.59a3 3 0 0 1 5.2 0Z" fill="var(--goal)"/>',
  prompt:
    '<path d="M13.84 2.93 21.07 10.16a2.6 2.6 0 0 1 0 3.68L13.84 21.07a2.6 2.6 0 0 1-3.68 0L2.93 13.84a2.6 2.6 0 0 1 0-3.68L10.16 2.93a2.6 2.6 0 0 1 3.68 0Z" fill="var(--prompt)"/>',
  output: '<circle cx="12" cy="12" r="8.6" fill="var(--output)"/>',
};

const HOLLOW =
  '<path d="M13.17 4.42 20.01 16.26a1.35 1.35 0 0 1-1.17 2.03H5.16a1.35 1.35 0 0 1-1.17-2.03L10.83 4.42a1.35 1.35 0 0 1 2.34 0Z" fill="none" stroke="var(--goal)" stroke-width="3.3"/>';

/** @param {string} type @param {number} [size] */
export const glyph = (type, size = 15) =>
  '<svg class="tg tg-' + type + '" width="' + size + '" height="' + size +
  '" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  (ICONS[/** @type {keyof typeof ICONS} */ (type)] ?? ICONS.goal) + "</svg>";

/** @param {string} type @param {boolean} [hollow] */
export const mark = (type, hollow = false) =>
  '<svg class="mk mk-' + type + '" viewBox="2.1 2.1 19.8 19.8" aria-hidden="true">' +
  (hollow && type === "goal" ? HOLLOW : MARKS[/** @type {keyof typeof MARKS} */ (type)] ?? MARKS.goal) + "</svg>";
