
import { deleteComment, savedAt } from "./api.js";
import { t, translate } from "./i18n.js";
import { escapeHtml as esc } from "./markdown.js";
import { icon } from "./icons.js";
import { acceptsPicture, dropPics, keepPics, readPics } from "./stash.js";
import { pickSession, recipientButton } from "./sessions.js";

/**
 * @typedef {{id: string, node: string, nodes?: string[] | null, quote: string | null, text: string, to: string | null,
 *   place?: Place | null, before?: string, after?: string,
 *   delivery?: {state: "sending" | "delivered", at?: string} | {state: "failed", reason: string, detail: string}}} Comment
 * @typedef {{file: string} | {file: string, x: number, y: number} |
 *   {file: string, left: number, right: number, top: number, bottom: number} | {file: string, at: number} |
 *   {file: string, first: number, last: number} | {file: string, page: number}} Place
 * @typedef {{id: string, node: string, nodes?: string[] | null, quote: string | null, place?: Place | null, before?: string,
 *   after?: string, text: string, to: string | null, drawn?: {ink: string[], nodes: string[]} | null, time: number,
 *   lost?: boolean}} Held
 */

const CONTEXT = 16;

const STILL = 6;

/** @type {{node: string, pic: HTMLElement, place: Place} | null} */
let drawn = null;

/** @type {{first: number, last: number} | null} */
let writing = null;
/** @type {{first: number, last: number, kind: "waiting" | "held" | "taken"}[]} */
let commented = [];

function drawBands() {
  const pre = /** @type {HTMLElement | null} */ (document.querySelector(".viewer:not([hidden]) .viewer-text"));
  if (!pre) return;
  for (const old of pre.querySelectorAll(".line-band")) old.remove();
  const text = pre.firstChild;
  if (!text || text.nodeType !== 3) return;
  const words = text.textContent ?? "";
  const starts = [0];
  for (let i = words.indexOf("\n"); i >= 0; i = words.indexOf("\n", i + 1)) starts.push(i + 1);
  const box = pre.getBoundingClientRect();
  const bands = [...commented, ...(writing ? [{ ...writing, kind: "draft" }] : [])];
  for (const { first, last, kind } of bands) {
    if (first > starts.length) continue;
    const range = new Range();
    range.setStart(text, starts[first - 1]);
    range.setEnd(text, last < starts.length ? starts[last] - 1 : words.length);
    const r = range.getBoundingClientRect();
    const band = document.createElement("i");
    band.className = "line-band " + kind;
    band.style.top = r.top - box.top - 1 + "px";
    band.style.height = r.height + 2 + "px";
    pre.append(band);
  }
}
document.addEventListener("viewer-text", drawBands);
addEventListener("resize", drawBands);

/**
 * @param {string | null} file
 * @param {{place?: Place | null, state: string}[]} comments
 */
export function markLines(file, comments) {
  commented = comments.flatMap((n) =>
    n.place && "first" in n.place && n.place.file === file ? [{ first: n.place.first, last: n.place.last, kind: /** @type {"waiting" | "held" | "taken"} */ (n.state === "waiting" || n.state === "held" ? n.state : "taken") }] : [],
  );
  drawBands();
}

const NOTABLE = ".panel .md, .panel .pn-desc";

/** @param {Element} el */
function nodeOf(el) {
  if (document.getElementById("stage")?.classList.contains("drawing")) return null;
  const panel = /** @type {HTMLElement | null} */ (el.closest(".panel"));
  if (panel) return panel.classList.contains("commentable") ? panel.dataset.id ?? null : null;
  const id = /** @type {HTMLElement | null} */ (el.closest(".viewer.commentable"))?.dataset.node;
  return id && document.querySelector('.panel.commentable[data-id="' + CSS.escape(id) + '"]') ? id : null;
}

/**
 * @param {{sessions: () => import("./sessions.js").Session[], name: (id: string) => string, to: (nodes: string[]) => string | null,
 *   hold: (comment: Held) => void, drop: (id: string) => void, send: () => Promise<number>}} deps
 */
export function createComments(deps) {
  const bar = document.createElement("div");
  bar.className = "comment-bar slip";
  bar.hidden = true;
  document.body.append(bar);

  const box = document.createElement("form");
  box.className = "composer slip";
  box.hidden = true;
  box.noValidate = true;
  document.body.append(box);

  /**
   * @type {{node: string, nodes?: string[], quote: string | null, place: Place | null, before?: string, after?: string,
   *   drawn?: {ink: string[], nodes: string[]}, editing?: Held} | null}
   */
  let draft = null;
  /** @type {string | null} */
  let recipient = null;
  let sending = false;


  function selected() {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const at = (/** @type {Node} */ n) => (n.nodeType === 1 ? /** @type {Element} */ (n) : n.parentElement);
    const start = at(range.startContainer);
    const end = at(range.endContainer);
    if (!start?.closest(NOTABLE) || !end?.closest(NOTABLE)) return null;
    const panel = /** @type {HTMLElement | null} */ (start.closest(".panel"));
    if (!panel || panel !== end.closest(".panel")) return null;
    const quote = tidy(selection.toString());
    const node = panel.dataset.id;
    if (!quote || !node) return null;
    return { node, quote, panel, range, rect: range.getBoundingClientRect() };
  }

  /** @param {HTMLElement} panel @param {Range} range */
  function around(panel, range) {
    const { flat, at } = flatten(hostsOf(panel));
    let first = -1;
    let last = -1;
    for (let i = 0; i < at.length; i++) {
      const { node, offset } = at[i];
      if (range.comparePoint(node, offset) < 0 || range.comparePoint(node, offset + 1) > 0) continue;
      if (first < 0) first = i;
      last = i;
    }
    if (first < 0) return {};
    return { before: flat.slice(Math.max(0, first - CONTEXT), first), after: flat.slice(last + 1, last + 1 + CONTEXT) };
  }

  let pendingFrame = 0;
  document.addEventListener("selectionchange", () => {
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      showBar();
    });
  });

  function selectedLines() {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const pre = /** @type {HTMLElement | null} */ (document.querySelector(".viewer.commentable .viewer-text"));
    if (!pre?.contains(range.startContainer) || !pre.contains(range.endContainer)) return null;
    const node = nodeOf(pre);
    const file = /** @type {HTMLElement} */ (pre.closest(".viewer")).dataset.viewFile;
    if (!node || !file) return null;
    const text = pre.textContent ?? "";
    const offset = (/** @type {Node} */ at, /** @type {number} */ n) => {
      const r = new Range();
      r.setStart(pre, 0);
      r.setEnd(at, n);
      return r.toString().length;
    };
    const start = offset(range.startContainer, range.startOffset);
    let end = offset(range.endContainer, range.endOffset);
    if (end > start && text[end - 1] === "\n") end--;
    const lineAt = (/** @type {number} */ i) => text.slice(0, i).split("\n").length;
    const first = lineAt(start);
    const last = Math.max(first, lineAt(end));
    const quote = text.split("\n").slice(first - 1, last).map((line) => line.replace(/\r$/, "")).join("\n");
    if (!quote.trim()) return null;
    const rows = text.split("\n");
    const words = /** @type {Node} */ (pre.firstChild);
    const whole = new Range();
    whole.setStart(words, rows.slice(0, first - 1).join("\n").length + (first > 1 ? 1 : 0));
    whole.setEnd(words, rows.slice(0, last).join("\n").length);
    return { node, quote, place: { file, first, last }, rect: whole.getBoundingClientRect() };
  }

  function showBar() {
    const l = savedAt ? null : selectedLines();
    if (l) {
      pointed = { place: l.place, quote: l.quote };
      renderPill();
    }
    const s = box.hidden && !savedAt ? selected() : null;
    bar.hidden = !s;
    if (!s) return;
    bar.innerHTML = '<button class="txt" type="button"><i class="comment-mk"></i><span data-t="comment.add">' + esc(t("comment.add")) + "</span><kbd>A</kbd></button>";
    const w = bar.offsetWidth;
    const h = bar.offsetHeight;
    const left = Math.min(Math.max(8, s.rect.left + s.rect.width / 2 - w / 2), innerWidth - w - 8);
    const top = s.rect.top - h - 8 >= 8 ? s.rect.top - h - 8 : s.rect.bottom + 8;
    bar.style.transform = "translate(" + left + "px," + top + "px)";
  }

  // Pressing the bar must not drop the selection it is about.
  bar.addEventListener("pointerdown", (e) => e.preventDefault());
  bar.addEventListener("click", () => fromSelection());

  function fromSelection() {
    if (savedAt) return false;
    const s = selected();
    if (s) {
      compose(s.node, s.quote, s.rect, around(s.panel, s.range));
      return true;
    }
    const l = selectedLines();
    if (l) {
      pointed = { place: l.place, quote: l.quote };
      compose(l.node, l.quote, l.rect, {}, l.place, undefined, null, true);
    }
    return !!l;
  }


  const viewer = () => /** @type {HTMLElement | null} */ (document.querySelector(".viewer.commentable:not([hidden])"));
  /** @type {{place: Place, quote: string | null} | null} */
  let pointed = null;
  let inViewer = false;
  let at = { left: 0, top: 0 };
  let sentFor = 0;
  let page = 0;
  /** @type {{cut: {blob: Blob, url: string} | null, drawn: {url: string} | null, pasted: {blob: Blob, url: string}[]}} */
  let pics = { cut: null, drawn: null, pasted: [] };
  /** @type {string | null} */
  let wanted = null;
  let opened = 0;

  function here() {
    const v = viewer();
    const file = v?.dataset.viewFile;
    if (!v || !file) return null;
    if (pointed) return pointed;
    if (isPdf(file) && page) return { place: { file, page }, quote: null };
    const media = /** @type {HTMLMediaElement | null} */ (v.querySelector(".viewer-body video, .viewer-body audio"));
    return { place: media ? { file, at: Math.floor(media.currentTime) } : { file }, quote: null };
  }

  function renderPill() {
    const pill = /** @type {HTMLElement | null} */ (document.querySelector(".viewer .viewer-pill"));
    if (!pill) return;
    const v = viewer();
    const h = here();
    const on = !!(v && h && nodeOf(v) && !savedAt && !(inViewer && !box.hidden));
    pill.hidden = !on;
    if (!on || !h) return;
    pill.classList.toggle("sent", !!sentFor);
    const pdf = isPdf(h.place.file) && !sentFor;
    const html =
      '<button class="txt" type="button" data-act="pill"><i class="comment-mk"></i><span class="pill-comment">' + esc(t("comment.add")) + "</span>" +
      '<span class="pill-what">' + esc(sentFor ? t("comment.sent") : placeLine(pdf ? { file: h.place.file } : h.place)) + "</span>" + (pdf ? "" : "<kbd>A</kbd>") + "</button>" +
      (pdf ? pageInput() + "<kbd>A</kbd>" : "");
    const main = /** @type {HTMLElement} */ (pill.querySelector(".pill-main"));
    if (main.innerHTML !== html) main.innerHTML = html;
    syncPage();
  }

  function fromViewer() {
    const v = viewer();
    const node = v && nodeOf(v);
    let h = here();
    if (!v || !node || !h || savedAt) return false;
    const media = /** @type {HTMLMediaElement | null} */ (v.querySelector(".viewer-body video, .viewer-body audio"));
    if (media && !pointed) {
      media.pause();
      h = { place: { file: h.place.file, at: Math.floor(media.currentTime) }, quote: null };
    }
    const pill = /** @type {HTMLElement} */ (v.querySelector(".viewer-pill"));
    compose(node, h.quote, pill.getBoundingClientRect(), {}, h.place, undefined, null, true);
    return true;
  }

  function unpoint() {
    if (!pointed) return false;
    pointed = null;
    show(null);
    writing = null;
    drawBands();
    renderPill();
    return true;
  }

  function pageInput() {
    return '<span class="pill-page"><span class="pp-dot">·</span><span class="pp-lbl" data-t="comment.pageWord">' + esc(t("comment.pageWord")) + '</span><input type="text" inputmode="numeric" size="3" data-t-placeholder="comment.pageWord" placeholder="' + esc(t("comment.pageWord")) + '" aria-label="' + esc(t("comment.pageWord")) + '"></span>';
  }

  function syncPage() {
    for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll(".pill-page input")))
      if (document.activeElement !== input) input.value = page ? String(page) : "";
  }

  document.addEventListener("input", (e) => {
    const input = /** @type {HTMLElement} */ (e.target);
    if (!(input instanceof HTMLInputElement) || !input.closest(".pill-page")) return;
    const digits = input.value.replace(/\D/g, "").slice(0, 5);
    if (digits !== input.value) input.value = digits;
    const n = parseInt(digits, 10);
    page = n > 0 ? n : 0;
    if (draft?.place && isPdf(draft.place.file)) draft.place = page ? { file: draft.place.file, page } : { file: draft.place.file };
    syncPage();
  });
  document.addEventListener("keydown", (e) => {
    const input = /** @type {HTMLElement} */ (e.target);
    if (!(input instanceof HTMLInputElement) || !input.closest(".pill-page")) return;
    e.stopPropagation();
    if (e.key === "Escape") input.blur();
    else if (e.key === "Enter") {
      e.preventDefault();
      if (input.closest(".viewer-pill")) fromViewer();
      else /** @type {HTMLElement | null} */ (box.querySelector("textarea"))?.focus();
    }
  }, true);

  document.addEventListener("viewer-open", () => {
    pointed = null;
    page = 0;
    renderPill();
  });
  document.addEventListener("viewer-close", () => {
    if (inViewer) {
      box.hidden = true;
      draft = null;
      inViewer = false;
      document.body.append(box);
    }
    pointed = null;
    drawn = null;
    writing = null;
  });
  for (const type of ["timeupdate", "seeked"]) document.addEventListener(type, () => !pointed && renderPill(), true);

  document.addEventListener("click", (e) => {
    if (/** @type {HTMLElement} */ (e.target).closest?.('.viewer-pill [data-act="pill"]')) fromViewer();
  });
  document.addEventListener("pointerdown", (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    if (target.closest?.(".viewer-pill") && !target.closest("input")) e.preventDefault();
  });

  document.addEventListener(
    "pointerdown",
    (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      if (!viewer()?.querySelector(".viewer-body")?.contains(target) || target.closest(".pic")) return;
      if (inViewer && !box.hidden) cancel();
      else unpoint();
    },
    true,
  );

  document.addEventListener("pointerup", () => {
    if (savedAt || !viewer()) return;
    setTimeout(() => {
      const l = selectedLines();
      if (!l || (inViewer && !box.hidden && draft?.place && "first" in draft.place && draft.place.first === l.place.first && draft.place.last === l.place.last)) return;
      pointed = { place: l.place, quote: l.quote };
      compose(l.node, l.quote, l.rect, {}, l.place, undefined, null, true);
    });
  });


  document.addEventListener("click", (e) => {
    const button = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.("[data-comment-file]"));
    const node = button && nodeOf(button);
    if (!button || !node) return;
    e.preventDefault();
    const file = button.dataset.commentFile ?? "";
    const media = button.closest(".viewer") ? /** @type {HTMLMediaElement | null} */ (document.querySelector(".viewer-body video, .viewer-body audio")) : null;
    media?.pause();
    compose(node, null, button.getBoundingClientRect(), {}, media ? { file, at: Math.floor(media.currentTime) } : { file });
  });


  /** @type {{pic: HTMLElement, node: string, x: number, y: number, pointer: number, was: typeof drawn} | null} */
  let press = null;

  document.addEventListener("pointerdown", (e) => {
    const pic = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest?.(".panel.commentable .pic, .viewer.commentable .pic"));
    const node = pic && nodeOf(pic);
    if (!pic || !node || e.button !== 0 || !pic.querySelector("img")?.offsetWidth) return;
    if (/** @type {HTMLElement} */ (e.target).closest(".spot[data-held]")) return;
    e.preventDefault();
    getSelection()?.removeAllRanges();
    press = { pic, node, x: e.clientX, y: e.clientY, pointer: e.pointerId, was: drawn };
    pic.setPointerCapture(e.pointerId);
    show(node, pic, placeOn(pic, e.clientX, e.clientY));
  });

  document.addEventListener("pointermove", (e) => {
    if (!press || e.pointerId !== press.pointer) return;
    show(press.node, press.pic, placeOn(press.pic, e.clientX, e.clientY, press));
  });

  document.addEventListener("pointerup", (e) => {
    if (!press || e.pointerId !== press.pointer) return;
    const { pic, node } = press;
    const place = placeOn(pic, e.clientX, e.clientY, press);
    press = null;
    show(node, pic, place);
    const spot = /** @type {HTMLElement} */ (pic.querySelector(".spot.draft"));
    const there = !!pic.closest(".viewer");
    if (there) pointed = { place, quote: null };
    compose(node, null, spot.getBoundingClientRect(), {}, place, undefined, null, there);
  });

  document.addEventListener("pointercancel", (e) => {
    if (!press || e.pointerId !== press.pointer) return;
    const { was } = press;
    press = null;
    show(was?.node ?? null, was?.pic, was?.place);
  });

  /**
   * @param {HTMLElement} pic @param {number} cx @param {number} cy @param {{x: number, y: number}} [from]
   * @returns {Place}
   */
  function placeOn(pic, cx, cy, from) {
    const r = /** @type {HTMLElement} */ (pic.querySelector("img")).getBoundingClientRect();
    const fx = (/** @type {number} */ x) => Math.min(100, Math.max(0, ((x - r.left) / r.width) * 100));
    const fy = (/** @type {number} */ y) => Math.min(100, Math.max(0, ((y - r.top) / r.height) * 100));
    const file = pic.dataset.file ?? "";
    if (!from || Math.hypot(cx - from.x, cy - from.y) < STILL) {
      const at = from ?? { x: cx, y: cy };
      return { file, x: Math.round(fx(at.x)), y: Math.round(fy(at.y)) };
    }
    const [x0, x1] = [fx(from.x), fx(cx)].sort((a, b) => a - b);
    const [y0, y1] = [fy(from.y), fy(cy)].sort((a, b) => a - b);
    const span = (/** @type {number} */ a, /** @type {number} */ b) => {
      let lo = Math.floor(a);
      let hi = Math.ceil(b);
      if (hi === lo) hi < 100 ? hi++ : lo--;
      return [lo, hi];
    };
    const [left, right] = span(x0, x1);
    const [top, bottom] = span(y0, y1);
    return { file, left, right, top, bottom };
  }

  /** @param {string | null} node @param {HTMLElement} [pic] @param {Place} [place] */
  function show(node, pic, place) {
    drawn = node && pic && place ? { node, pic, place } : null;
    for (const old of document.querySelectorAll(".spot.draft")) old.remove();
    if (drawn) drawn.pic.append(spotEl(drawn.place, "draft"));
  }


  /**
   * @param {string} node @param {string | null} quote
   * @param {DOMRect} near
   * @param {{before?: string, after?: string}} [context]
   * @param {Place | null} [place]
   * @param {string[]} [nodes]
   * @param {{url: string, base64: string} | null} [pic]
   * @param {boolean} [there]
   * @param {{drawn?: {ink: string[], nodes: string[]}, editing?: Held, beside?: boolean}} [more]
   */
  function compose(node, quote, near, context = {}, place = null, nodes, pic = null, there = false, { beside = false, ...more } = {}) {
    const words = more.editing?.text ?? (box.hidden ? "" : /** @type {HTMLTextAreaElement | null} */ (box.querySelector("textarea"))?.value ?? "");
    if (!place || !onImage(place)) show(null);
    for (const p of [pics.cut, ...pics.pasted]) if (p) URL.revokeObjectURL(p.url);
    pics = { cut: null, drawn: pic, pasted: [] };
    const mine = ++opened;
    writing = place && "first" in place ? { first: place.first, last: place.last } : null;
    drawBands();
    draft = { node, quote, place, ...context, ...(nodes ? { nodes } : {}), ...more };
    bar.hidden = true;
    const keys = deps.sessions().map((s) => s.key);
    recipient = more.editing ? more.editing.to : wanted ?? (keys.length ? deps.to(nodes ?? [node]) : null);
    wanted = null;
    if (!recipient || !keys.includes(recipient)) recipient = keys[0] ?? null;
    box.innerHTML =
      '<div class="composer-head"><i class="comment-mk"></i><span class="composer-subject"></span><span class="grow"></span>' +
      '<button class="icon" type="button" data-act="cancel" data-t-title="comment.cancel">' + icon("close") + "</button></div>" +
      (nodes
        ? '<p class="composer-whole composer-nodes">' + nodes.map((id) => esc(deps.name(id))).join('<span class="dot"> · </span>') + "</p>"
        : pic
        ? ""
        : quote || place
        ? '<blockquote class="composer-quote">' + (place && isPdf(place.file) ? esc(placeLine({ file: place.file })) + pageInput() : place ? '<span class="composer-place"></span>' : esc(quote ?? "")) + "</blockquote>"
        : '<p class="composer-whole" data-t="comment.whole"></p>') +
      '<div class="composer-pics" hidden></div>' +
      '<textarea rows="2" data-t-placeholder="comment.placeholder"></textarea>' +
      '<p class="composer-error" data-t="comment.pics" hidden></p>' +
      '<div class="composer-foot">' +
      (recipient ? '<span class="to-label" data-t="comment.to"></span>' + recipientButton(recipient, "to") : "") +
      '<span class="composer-acts">' +
      (more.editing ? '<button class="icon" type="button" data-act="delete" data-tip="draw.remove" aria-label="' + esc(t("draw.remove")) + '">' + icon("trash") + "</button>" : "") +
      '<button class="add" type="button" data-act="add" data-t="comment.addOne"></button>' +
      '<button class="send" type="submit" data-t="comment.sendNow"></button></span></div>';
    labelDraft();
    if (place && isPdf(place.file)) {
      page = "page" in place ? place.page : 0;
      syncPage();
    }
    renderPics();
    const fill = more.editing ? readPics(more.editing.id) : place ? cutOf(place).then((cut) => (cut ? { cut, pasted: [] } : undefined)) : null;
    void fill?.then((kept) => {
      if (!kept || mine !== opened || box.hidden) return;
      pics.cut = kept.cut ? { blob: kept.cut, url: URL.createObjectURL(kept.cut) } : null;
      pics.pasted = kept.pasted.map((blob) => ({ blob, url: URL.createObjectURL(blob) }));
      renderPics();
    });
    inViewer = there;
    box.classList.toggle("in-viewer", there);
    const v = there ? viewer() : null;
    if (v) {
      v.append(box);
      box.hidden = false;
      box.style.transform = "";
      renderPill();
      box.animate([{ opacity: 0, transform: "translateY(6px) scale(.98)" }, { opacity: 1, transform: "none" }], { duration: 140, easing: "cubic-bezier(.2,.8,.2,1)" });
      const area = /** @type {HTMLTextAreaElement} */ (box.querySelector("textarea"));
      area.value = words;
      if (words) area.style.height = Math.min(area.scrollHeight, 220) + "px";
      area.focus();
      return;
    }
    if (box.parentElement !== document.body) document.body.append(box);
    box.hidden = false;
    const { left, top } = placeBy(near, beside);
    moveBox(left, top);
    box.animate([{ opacity: 0, transform: box.style.transform + " translateY(-4px)" }, { opacity: 1, transform: box.style.transform }], {
      duration: 140,
      easing: "cubic-bezier(.2,.8,.2,1)",
    });
    const area = /** @type {HTMLTextAreaElement} */ (box.querySelector("textarea"));
    area.value = words;
    if (words) area.style.height = Math.min(area.scrollHeight, 220) + "px";
    area.focus();
  }

  /** @param {DOMRect} near @param {boolean} beside */
  function placeBy(near, beside) {
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const floor = innerHeight - 52;
    const midLeft = Math.min(Math.max(8, near.left + near.width / 2 - w / 2), innerWidth - w - 8);
    const sideTop = Math.max(8, Math.min(near.top, floor - h));
    const spots = {
      right: { left: near.right + 12, top: sideTop },
      left: { left: near.left - 12 - w, top: sideTop },
      below: { left: midLeft, top: near.bottom + 10 },
      above: { left: midLeft, top: near.top - h - 10 },
    };
    const order = beside ? ["right", "left", "below", "above"] : ["below", "above", "right", "left"];
    const fits = (/** @type {{left: number, top: number}} */ s) => s.left >= 8 && s.left + w <= innerWidth - 8 && s.top >= 8 && s.top + h <= floor;
    const spot = order.map((k) => spots[/** @type {keyof typeof spots} */ (k)]).find(fits);
    return spot ?? { left: midLeft, top: Math.max(8, Math.min(near.bottom + 10, floor - h)) };
  }

  /** @param {number} left @param {number} top */
  function moveBox(left, top) {
    at = {
      left: Math.round(Math.min(Math.max(8, left), innerWidth - box.offsetWidth - 8)),
      top: Math.round(Math.min(Math.max(8, top), innerHeight - box.offsetHeight - 8)),
    };
    box.style.transform = "translate(" + at.left + "px," + at.top + "px)";
  }

  new ResizeObserver(() => {
    if (!box.hidden && !inViewer) moveBox(at.left, at.top);
  }).observe(box);

  box.addEventListener("pointerdown", (e) => {
    const head = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest(".composer-head"));
    if (!head || inViewer || e.button !== 0 || /** @type {HTMLElement} */ (e.target).closest("button")) return;
    e.preventDefault();
    const from = { x: e.clientX, y: e.clientY, left: at.left, top: at.top };
    box.classList.add("moving");
    head.setPointerCapture(e.pointerId);
    const move = (/** @type {PointerEvent} */ m) => moveBox(from.left + m.clientX - from.x, from.top + m.clientY - from.y);
    const done = () => {
      box.classList.remove("moving");
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", done);
      head.removeEventListener("pointercancel", done);
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", done);
    head.addEventListener("pointercancel", done);
  });

  function cancel() {
    if (box.hidden) return false;
    box.hidden = true;
    draft = null;
    if (inViewer) {
      inViewer = false;
      renderPill();
      return true;
    }
    show(null);
    writing = null;
    drawBands();
    return true;
  }

  box.addEventListener("click", (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    if (target.closest('[data-act="cancel"]')) return void cancel();
    if (target.closest('[data-act="add"]')) return void put(false);
    const un = /** @type {HTMLElement | null} */ (target.closest("[data-unpic]"));
    if (un) {
      const [gone] = pics.pasted.splice(Number(un.dataset.unpic), 1);
      if (gone) URL.revokeObjectURL(gone.url);
      renderPics();
      /** @type {HTMLElement} */ (box.querySelector(".composer-error")).hidden = true;
      return;
    }
    if (target.closest('[data-act="delete"]')) {
      const id = draft?.editing?.id;
      close();
      if (id) deps.drop(id);
      return;
    }
    const to = /** @type {HTMLElement | null} */ (target.closest('[data-act="to"]'));
    if (!to) return;
    pickSession(to.getBoundingClientRect(), recipient, (key) => {
      recipient = key;
      to.outerHTML = recipientButton(key, "to");
      /** @type {HTMLElement} */ (box.querySelector("textarea")).focus();
    });
  });

  function renderPics() {
    const row = /** @type {HTMLElement | null} */ (box.querySelector(".composer-pics"));
    if (!row) return;
    const fig = (/** @type {string} */ url, /** @type {string} */ end) => '<figure class="cp"><img alt="" src="' + url + '">' + end + "</figure>";
    row.innerHTML =
      (pics.cut ? fig(pics.cut.url, "") : "") +
      (pics.drawn ? fig(pics.drawn.url, "<figcaption>" + esc(t("comment.picture")) + "</figcaption>") : "") +
      pics.pasted.map((p, i) => fig(p.url, '<button class="icon cp-x" type="button" data-unpic="' + i + '" title="' + esc(t("draw.remove")) + '">' + icon("close") + "</button>")).join("");
    row.hidden = !row.childElementCount;
  }

  /** @param {File[]} files */
  function take(files) {
    let refused = false;
    for (const file of files) {
      if (!acceptsPicture(file)) refused = true;
      else pics.pasted.push({ blob: file, url: URL.createObjectURL(file) });
    }
    renderPics();
    const error = /** @type {HTMLElement} */ (box.querySelector(".composer-error"));
    error.hidden = !refused;
  }

  box.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!files.length || !draft) return;
    e.preventDefault();
    take(files);
  });
  box.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
  box.addEventListener("drop", (e) => {
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length || !draft) return;
    e.preventDefault();
    take(files);
  });

  box.addEventListener("input", (e) => {
    const area = /** @type {HTMLTextAreaElement} */ (e.target);
    area.style.height = "";
    area.style.height = Math.min(area.scrollHeight, 220) + "px";
  });

  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    } else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void put(e.ctrlKey || e.metaKey);
    }
  });

  box.addEventListener("submit", (e) => {
    e.preventDefault();
    void put(true);
  });

  function close() {
    box.hidden = true;
    draft = null;
    show(null);
    writing = null;
    drawBands();
    getSelection()?.removeAllRanges();
    if (inViewer) {
      inViewer = false;
      pointed = null;
      renderPill();
    }
  }

  /** @param {boolean} now */
  async function put(now) {
    const area = /** @type {HTMLTextAreaElement} */ (box.querySelector("textarea"));
    const text = area.value.trim();
    if (!text || !draft || sending) return void area.focus();
    const { node, nodes, quote, place, before, after, drawn: on, editing } = draft;
    const there = inViewer;
    const id = editing?.id ?? "held-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    // Its pictures are kept before it is sent, which reads them back.
    const keeping = pics.cut || pics.pasted.length ? keepPics(id, { cut: pics.cut?.blob ?? null, pasted: pics.pasted.map((p) => p.blob) }) : editing ? dropPics(id) : null;
    deps.hold({
      id,
      node,
      nodes: nodes ?? null,
      quote,
      place,
      before,
      after,
      text,
      to: recipient,
      drawn: on ?? null,
      time: editing?.time ?? Date.now(),
    });
    close();
    await keeping;
    if (!now) return;
    sending = true;
    try {
      const sent = await deps.send();
      if (there && sent) {
        clearTimeout(sentFor);
        sentFor = window.setTimeout(() => {
          sentFor = 0;
          renderPill();
        }, 1600);
        renderPill();
      }
    } finally {
      sending = false;
    }
  }

  function labelDraft() {
    if (!draft) return;
    translate(box);
    /** @type {HTMLElement} */ (box.querySelector(".composer-subject")).textContent =
      draft.nodes ? t("comment.onMany", draft.nodes.length) : t("comment.on", deps.name(draft.node));
    const where = box.querySelector(".composer-place");
    if (where && draft.place) where.textContent = placeLine(draft.place);
  }

  return {
    relabel() {
      renderPill();
      if (!box.hidden && draft) {
        labelDraft();
        renderPics();
      }
    },
    /** @param {string} node @param {DOMRect} near @param {boolean} [beside] */
    start(node, near, beside = false) {
      if (!savedAt && !fromSelection()) compose(node, null, near, {}, null, undefined, null, false, { beside });
    },
    /** @param {string[]} nodes @param {DOMRect} near */
    startMany(nodes, near) {
      if (!savedAt && nodes.length > 1) compose(nodes[0], null, near, {}, null, nodes);
    },
    /** @param {string | null} id */
    prefer(id) {
      wanted = id;
    },
    /** @param {string} node @param {DOMRect} near @param {string} text */
    ask(node, near, text) {
      if (savedAt) return;
      compose(node, null, near);
      const area = /** @type {HTMLTextAreaElement} */ (box.querySelector("textarea"));
      area.value = text;
      area.style.height = Math.min(area.scrollHeight, 220) + "px";
      area.setSelectionRange(text.length, text.length);
    },
    /**
     * @param {string[]} nodes @param {DOMRect} near @param {{url: string, base64: string}} pic
     * @param {{ink: string[], nodes: string[]}} drawn
     */
    startDrawn(nodes, near, pic, drawn) {
      if (!savedAt && nodes.length) compose(nodes[0], null, near, {}, null, nodes.length > 1 ? nodes : undefined, pic, false, { drawn });
    },
    /**
     * @param {Held} held @param {DOMRect} near
     * @param {{url: string, base64: string} | null} [pic]
     */
    edit(held, near, pic = null) {
      if (savedAt) return;
      const there = !!held.place && viewer()?.dataset.viewFile === held.place.file;
      if (there) pointed = { place: /** @type {Place} */ (held.place), quote: held.quote };
      compose(held.node, held.quote, near, { before: held.before, after: held.after }, held.place ?? null, held.nodes ?? undefined, pic, there, { drawn: held.drawn ?? undefined, editing: held });
    },
    fromSelection,
    fromViewer,
    unpoint,
    cancel,
    isOpen: () => !box.hidden,
    hideBar: () => (bar.hidden = true),
  };
}

/** @param {string} id */
export const withdraw = (id) => deleteComment(id);

/** @param {string} text */
function tidy(text) {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** @param {Element} panel */
function hostsOf(panel) {
  return /** @type {Element[]} */ ([panel.querySelector(".pn-desc"), panel.querySelector(".md")].filter(Boolean));
}

/** @param {Element[]} hosts */
function flatten(hosts) {
  /** @type {{node: Text, offset: number}[]} */
  const at = [];
  let flat = "";
  for (const host of hosts) {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement?.closest("del") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = /** @type {Text | null} */ (walker.nextNode()); n; n = /** @type {Text | null} */ (walker.nextNode()))
      for (let i = 0; i < n.data.length; i++)
        if (!/\s/.test(n.data[i])) {
          flat += n.data[i];
          at.push({ node: n, offset: i });
        }
  }
  return { flat, at };
}

/** @param {string} flat @param {string} want @param {Comment} comment */
function placeOf(flat, want, comment) {
  const first = flat.indexOf(want);
  const before = comment.before ?? "";
  const after = comment.after ?? "";
  if (first < 0 || (!before && !after)) return first;
  let best = first;
  let most = -1;
  for (let i = first; i >= 0; i = flat.indexOf(want, i + 1)) {
    let score = 0;
    while (score < before.length && flat[i - 1 - score] === before[before.length - 1 - score]) score++;
    let a = 0;
    while (a < after.length && flat[i + want.length + a] === after[a]) a++;
    score += a;
    if (score > most) {
      most = score;
      best = i;
    }
    if (score === before.length + after.length) break;
  }
  return best;
}

/**
 * @param {{hosts: Element[], comments: (Comment & {state: string})[]}[]} groups
 * @returns {Map<string, Range>}
 */
export function markQuotes(groups) {
  /** @type {Map<string, Range>} */
  const found = new Map();
  /** @type {Range[]} */
  const waiting = [];
  /** @type {Range[]} */
  const taken = [];
  /** @type {Range[]} */
  const held = [];
  for (const { hosts, comments } of groups) {
    if (!comments.some((n) => n.quote && !n.place)) continue;
    const { flat, at } = flatten(hosts);
    for (const comment of comments) {
      const want = comment.place ? "" : (comment.quote ?? "").replace(/\s+/g, "");
      const i = want ? placeOf(flat, want, comment) : -1;
      if (i < 0) continue;
      const range = new Range();
      range.setStart(at[i].node, at[i].offset);
      const end = at[i + want.length - 1];
      range.setEnd(end.node, end.offset + 1);
      found.set(comment.id, range);
      (comment.state === "waiting" ? waiting : comment.state === "held" ? held : taken).push(range);
    }
  }
  if ("highlights" in CSS) {
    // @ts-ignore Highlight is not in every lib yet.
    const registry = CSS.highlights;
    // @ts-ignore
    if (waiting.length) registry.set("tent-comment", new Highlight(...waiting));
    else registry.delete("tent-comment");
    // @ts-ignore
    if (taken.length) registry.set("tent-comment-taken", new Highlight(...taken));
    else registry.delete("tent-comment-taken");
    // @ts-ignore
    if (held.length) registry.set("tent-comment-held", new Highlight(...held));
    else registry.delete("tent-comment-held");
  }
  return found;
}

/** @param {Place} place */
const onImage = (place) => "x" in place || "left" in place;

/** @param {Place} place */
export function placeLine(place) {
  const name = place.file.slice(place.file.lastIndexOf("/") + 1);
  if ("x" in place) return t("comment.point", name);
  if ("left" in place) return t("comment.area", name);
  if ("at" in place) return t("comment.at", name, clock(place.at));
  if ("page" in place) return t("comment.page", name, place.page);
  if ("first" in place) return place.first === place.last ? t("comment.line", name, place.first) : t("comment.lines", name, place.first, place.last);
  return name;
}

/** @param {string} file */
const isPdf = (file) => /\.pdf$/i.test(file);

const LONGEST = 1568;

/** @param {Place} place @returns {Promise<Blob | null>} */
async function cutOf(place) {
  try {
    if ("at" in place) {
      const v = /** @type {HTMLElement | null} */ (document.querySelector(".viewer:not([hidden])"));
      const video = v?.dataset.viewFile === place.file ? /** @type {HTMLVideoElement | null} */ (v.querySelector(".viewer-body video")) : null;
      if (!video?.videoWidth) return null;
      return await shoot(video, 0, 0, video.videoWidth, video.videoHeight);
    }
    if (!("x" in place) && !("left" in place)) return null;
    const img = [...document.querySelectorAll(".pic")]
      .filter((p) => /** @type {HTMLElement} */ (p).dataset.file === place.file)
      .sort((a, b) => Number(!!b.closest(".viewer")) - Number(!!a.closest(".viewer")))[0]
      ?.querySelector("img");
    if (!img) return null;
    await img.decode().catch(() => {});
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return null;
    if ("left" in place) {
      const sx = Math.floor((place.left / 100) * w);
      const sy = Math.floor((place.top / 100) * h);
      return await shoot(img, sx, sy, Math.max(1, Math.ceil((place.right / 100) * w) - sx), Math.max(1, Math.ceil((place.bottom / 100) * h) - sy));
    }
    const cw = Math.min(w, Math.max(Math.round(w * 0.3), 400));
    const ch = Math.min(h, Math.max(Math.round(h * 0.3), 400));
    const px = (place.x / 100) * w;
    const py = (place.y / 100) * h;
    const sx = Math.round(Math.min(Math.max(px - cw / 2, 0), w - cw));
    const sy = Math.round(Math.min(Math.max(py - ch / 2, 0), h - ch));
    return await shoot(img, sx, sy, cw, ch, { x: px - sx, y: py - sy });
  } catch {
    return null;
  }
}

/**
 * @param {CanvasImageSource} from @param {number} sx @param {number} sy @param {number} sw @param {number} sh
 * @param {{x: number, y: number}} [point]
 * @returns {Promise<Blob | null>}
 */
function shoot(from, sx, sy, sw, sh, point) {
  const k = Math.min(1, LONGEST / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * k));
  canvas.height = Math.max(1, Math.round(sh * k));
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  g.drawImage(from, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  if (point) {
    const r = Math.max(6, Math.round(Math.max(canvas.width, canvas.height) / 90));
    g.beginPath();
    g.arc(point.x * k, point.y * k, r + Math.max(2, r / 3), 0, Math.PI * 2);
    g.fillStyle = "#fff";
    g.fill();
    g.beginPath();
    g.arc(point.x * k, point.y * k, r, 0, Math.PI * 2);
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--orange").trim() || "#f26b1d";
    g.fill();
  }
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** @param {number} s */
function clock(s) {
  const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return Math.floor(s / 3600) + ":" + two(Math.floor(s / 60) % 60) + ":" + two(s % 60);
}

/** @param {Place} place @param {"draft" | "waiting" | "held" | "taken"} kind @param {string} [text] */
function spotEl(place, kind, text) {
  const el = document.createElement("i");
  el.className = "spot " + ("x" in place ? "point " : "area ") + kind;
  if ("x" in place) Object.assign(el.style, { left: place.x + "%", top: place.y + "%" });
  else if ("left" in place)
    Object.assign(el.style, { left: place.left + "%", top: place.top + "%", width: place.right - place.left + "%", height: place.bottom - place.top + "%" });
  if (text) {
    el.dataset.say = text;
    el.dataset.sayWrap = "";
  }
  return el;
}

/**
 * @param {{panel: {id: string}, hosts: Element[], comments: (Comment & {state: string})[]}[]} groups
 * @returns {Map<string, HTMLElement>}
 */
export function markPlaces(groups) {
  /** @type {Map<string, HTMLElement>} */
  const found = new Map();
  for (const { panel, hosts, comments } of groups) {
    const pics = /** @type {HTMLElement[]} */ (hosts.flatMap((h) => [...h.querySelectorAll(".pic")]));
    for (const old of hosts.flatMap((h) => [...h.querySelectorAll(".spot:not(.draft)")])) old.remove();
    const on = (/** @type {Place} */ place) => pics.find((p) => p.dataset.file === place.file);
    for (const comment of comments) {
      const pic = comment.place && onImage(comment.place) ? on(comment.place) : null;
      if (!pic || !comment.place) continue;
      const el = spotEl(comment.place, comment.state === "waiting" || comment.state === "held" ? comment.state : "taken", comment.text);
      if (comment.state === "held") el.dataset.held = comment.id;
      pic.append(el);
      found.set(comment.id, el);
    }
    const pic = drawn && !drawn.pic.isConnected && drawn.node === panel.id ? on(drawn.place) : null;
    if (drawn && pic) {
      drawn.pic = pic;
      pic.append(spotEl(drawn.place, "draft"));
    }
  }
  return found;
}
