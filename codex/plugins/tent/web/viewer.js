
import { getText } from "./api.js";
import { escapeHtml } from "./markdown.js";
import { icon } from "./icons.js";

/** @typedef {{name: string, url: string, mediaType: string, node?: string | null, file?: string, row?: HTMLElement | null}} Viewable */

const el = document.createElement("section");
el.className = "viewer slip";
el.hidden = true;
el.innerHTML =
  '<header class="slip-head"><span class="viewer-name"></span><span class="grow"></span>' +
  '<a class="icon" target="_blank" rel="noopener noreferrer" data-t-title="file.tab">' +
  icon("out") + "</a>" +
  '<button class="icon" data-unfull data-tip="file.unfull">' + icon("shrink") + "</button>" +
  '<button class="icon" data-close data-t-title="card.close">' + icon("close") + "</button>" +
  '</header><div class="viewer-body"></div><div class="viewer-pill" hidden><span class="pill-main"></span><span class="held-bar" hidden></span></div>';
document.body.append(el);
const body = /** @type {HTMLElement} */ (el.querySelector(".viewer-body"));
el.querySelector("[data-close]")?.addEventListener("click", closeViewer);
el.querySelector("[data-unfull]")?.addEventListener("click", () => setFull(false));
/** @type {HTMLElement | null} */
let row = null;
// Keeps the preview's room in the Node while the file is out in full screen, so the map does not shift underneath.
const hold = document.createElement("div");
hold.className = "viewer-hold";
new ResizeObserver(() => {
  const panel = /** @type {HTMLElement | null} */ (row?.closest(".panel") ?? null);
  const box = el.classList.contains("peek") ? el : hold.isConnected ? hold : null;
  if (panel && box) panel.style.setProperty("--peek", box.offsetHeight + "px");
}).observe(el);

/** @param {string} type */
export function viewable(type) {
  return /^(image|video|audio|text)\//.test(type) || /^application\/(pdf|json)/.test(type);
}

/** @param {HTMLElement} parent @param {Node | null} before */
function place(parent, before) {
  // moveBefore keeps a playing video and a loaded PDF as they are; insertBefore reloads them.
  const move = /** @type {any} */ (parent).moveBefore;
  if (move && el.isConnected && parent.isConnected) move.call(parent, el, before);
  else parent.insertBefore(el, before);
}

function settle() {
  el.animate([{ opacity: 0, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], {
    duration: 160,
    easing: "cubic-bezier(.2,.7,.2,1)",
  });
}

/** @param {boolean} full */
function setFull(full) {
  if (el.hidden || !row || full === el.classList.contains("full")) return false;
  if (full) {
    hold.style.height = el.offsetHeight + "px";
    row.after(hold);
    place(document.body, null);
  } else {
    place(/** @type {HTMLElement} */ (row.parentElement), row.nextSibling);
    hold.remove();
  }
  el.classList.toggle("full", full);
  el.classList.toggle("peek", !full);
  row.classList.toggle("full", full);
  settle();
  document.dispatchEvent(new Event("viewer-resize"));
  return true;
}

/** @param {Viewable} file */
export function openViewer(file) {
  if (row && row !== file.row) letGo();
  hold.remove();
  row = file.row ?? null;
  el.hidden = false;
  el.classList.toggle("peek", !!row);
  el.classList.toggle("full", !row);
  el.classList.toggle("lone", !row);
  if (row) {
    row.classList.add("open");
    row.classList.remove("full");
    place(/** @type {HTMLElement} */ (row.parentElement), row.nextSibling);
  } else if (el.parentElement !== document.body) place(document.body, null);
  /** @type {HTMLElement} */ (el.querySelector(".viewer-name")).textContent = file.name;
  /** @type {HTMLAnchorElement} */ (el.querySelector("a.icon")).href = file.url;
  const commentable = !!(file.node && file.file);
  el.classList.toggle("commentable", commentable);
  el.dataset.node = commentable ? /** @type {string} */ (file.node) : "";
  if (commentable) el.dataset.viewFile = /** @type {string} */ (file.file);
  else delete el.dataset.viewFile;
  el.dataset.url = file.url;
  const type = file.mediaType;
  const src = escapeHtml(file.url);
  if (type.startsWith("image/"))
    body.innerHTML = '<span class="pic" data-file="' + escapeHtml(file.file ?? "") + '"><img alt="" draggable="false" src="' + src + '"></span>';
  else if (type.startsWith("video/")) body.innerHTML = '<video controls src="' + src + '"></video>';
  else if (type.startsWith("audio/")) body.innerHTML = '<audio controls src="' + src + '"></audio>';
  else if (type.startsWith("application/pdf")) body.innerHTML = '<iframe title="" src="' + src + '"></iframe>';
  else if (type.startsWith("text/html")) body.innerHTML = '<iframe title="" sandbox src="' + src + '"></iframe>';
  else {
    body.innerHTML = '<pre class="viewer-text"></pre>';
    getText(file.url).then(
      (text) => {
        const pre = body.querySelector(".viewer-text");
        if (!pre) return;
        pre.textContent = text;
        document.dispatchEvent(new Event("viewer-text"));
      },
      () => {},
    );
  }
  settle();
  document.dispatchEvent(new Event("viewer-open"));
}

/** @param {HTMLElement | null} next */
export function rehostViewer(next) {
  if (!next) return void closeViewer();
  row = next;
  row.classList.add("open");
  row.classList.toggle("full", el.classList.contains("full"));
  if (el.classList.contains("peek")) place(/** @type {HTMLElement} */ (row.parentElement), row.nextSibling);
  else row.after(hold);
}

function letGo() {
  row?.classList.remove("open", "full");
  /** @type {HTMLElement | null} */ (row?.closest(".panel") ?? null)?.style.removeProperty("--peek");
  hold.remove();
  row = null;
}

export function closeViewer() {
  if (el.hidden) return false;
  el.hidden = true;
  body.innerHTML = "";
  letGo();
  place(document.body, null);
  document.dispatchEvent(new Event("viewer-close"));
  return true;
}

export const fullViewer = () => setFull(true);
export const parkViewer = () => place(document.body, null);
export const viewerUrl = () => (el.hidden ? null : el.dataset.url ?? null);

export function backViewer() {
  if (el.hidden || el.classList.contains("peek")) return false;
  return row ? setFull(false) : closeViewer();
}

/** @param {Element} host */
export const viewerIn = (host) => !el.hidden && !!row && host.contains(row);
export const viewerRow = () => (el.hidden ? null : row);
export const viewerOpen = () => !el.hidden;
