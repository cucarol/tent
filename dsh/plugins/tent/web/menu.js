
import { escapeHtml as esc } from "./markdown.js";

/** @typedef {{label: string, run: () => void, keys?: string, disabled?: boolean, lead?: string, hint?: string, on?: boolean}} Entry */

const el = document.createElement("div");
el.className = "zoom-menu slip cmenu";
el.setAttribute("role", "menu");
el.hidden = true;
document.body.append(el);

/** @type {Entry[]} */
let shown = [];
let at = { x: 0, y: 0 };

/** @param {number} x @param {number} y @param {Entry[][]} groups */
export function openMenu(x, y, groups) {
  at = { x, y };
  showGroups(groups);
  el.hidden = false;
  place();
  /** @type {HTMLElement | null} */ (el.querySelector("button:not(:disabled)"))?.focus({ preventScroll: true });
}

/** @param {Entry[][]} groups */
export function updateMenu(groups) {
  if (el.hidden) return;
  showGroups(groups);
  place();
}

let closed = () => {};

/** @param {() => void} fn */
export function onMenuClose(fn) {
  closed = fn;
}

export function closeMenu() {
  if (el.hidden) return false;
  el.hidden = true;
  shown = [];
  closed();
  return true;
}

/** @param {Entry[][]} groups */
function showGroups(groups) {
  shown = [];
  el.innerHTML = groups
    .filter((g) => g.length)
    .map((g) =>
      g
        .map((entry) => {
          shown.push(entry);
          return (
            '<button class="zm-row' + (entry.on ? " on" : "") + '" role="menuitem" data-i="' + (shown.length - 1) + '"' + (entry.disabled ? " disabled" : "") + ">" +
            '<span class="cm-label">' + (entry.lead ?? "") + '<span class="cm-text">' + esc(entry.label) + "</span>" + (entry.hint ? '<span class="cm-hint">' + esc(entry.hint) + "</span>" : "") + "</span>" +
            (entry.keys ? "<kbd>" + esc(entry.keys) + "</kbd>" : "") +
            "</button>"
          );
        })
        .join(""),
    )
    .join('<i class="cm-sep"></i>');
}

function place() {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = at.x + w + 8 > innerWidth ? Math.max(8, at.x - w) : at.x;
  const top = at.y + h + 8 > innerHeight ? Math.max(8, at.y - h) : at.y;
  el.style.left = Math.round(left) + "px";
  el.style.top = Math.round(top) + "px";
}

el.addEventListener("click", (e) => {
  const row = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-i]:not(:disabled)"));
  const entry = row && shown[Number(row.dataset.i)];
  if (!entry) return;
  closeMenu();
  entry.run();
});
el.addEventListener("contextmenu", (e) => e.preventDefault());

document.addEventListener(
  "keydown",
  (e) => {
    if (el.hidden) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeMenu();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopImmediatePropagation();
      const rows = /** @type {HTMLElement[]} */ ([...el.querySelectorAll("button:not(:disabled)")]);
      const i = rows.indexOf(/** @type {HTMLElement} */ (document.activeElement));
      rows[(i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      if (!el.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      /** @type {HTMLElement} */ (document.activeElement).click();
    } else if (e.key !== "Shift" && e.key !== "Control" && e.key !== "Alt" && e.key !== "Meta") {
      closeMenu();
    }
  },
  true,
);
document.addEventListener("pointerdown", (e) => !el.contains(/** @type {Node} */ (e.target)) && closeMenu(), true);
document.addEventListener("wheel", () => closeMenu(), { capture: true, passive: true });
document.addEventListener("scroll", (e) => !el.contains(/** @type {Node} */ (e.target)) && closeMenu(), true);
addEventListener("resize", () => closeMenu());
addEventListener("blur", () => closeMenu());
