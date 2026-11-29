
import { attachmentUrl, getJson, headMaterial, materialUrl, openWithSystem, savedAt } from "./api.js";
import { dateText, t } from "./i18n.js";
import { escapeHtml as esc, renderBlocks } from "./markdown.js";
import { descendants, limitChain } from "./tree.js";
import { markLines, markPlaces, markQuotes, placeLine } from "./comment.js";
import { markRuns, renderDiff } from "./diff.js";
import { closeViewer, fullViewer, openViewer, parkViewer, rehostViewer, viewable, viewerIn, viewerRow, viewerUrl } from "./viewer.js";
import { icon } from "./icons.js";
import { mark } from "./glyph.js";
import { pet } from "./pet.js";
import { nameOf, notSentLine, pickSession, running } from "./sessions.js";

/**
 * @typedef {import("./tree.js").TNode} TNode
 * @typedef {import("./tree.js").Tree} Tree
 * @typedef {{name: string, kind: "file" | "dir" | "pattern", url?: string,
 *   mediaType?: string, sys?: string, size?: number, count?: number, missing?: boolean, file?: string}} Entry
 * @typedef {import("./comment.js").Comment & {state: "waiting" | "handed" | "handled" | "held", event?: string | null, time?: number}} Shown
 * @typedef {{event: string, label: string, on: boolean}} Base
 * @typedef {{id: string, el: HTMLElement, seq: number, editPath: string | null, entries: Entry[],
 *   versions: boolean, open: Set<string>, detail: any, old: any, base: Base | null, diff: boolean | null,
 *   since: {event: string, time: number} | null, peek?: string | null}} Panel
 */

const ICON = {
  tab: icon("out"),
  comment: icon("compose"),
  edit: icon("out"),
  history: icon("clock"),
  close: icon("close"),
  full: icon("expand"),
  more: icon("chevron"),
};

/**
 * @param {{tree: () => Tree, history: () => import("./history.js").History, moment: () => number | null,
 *   seek: (index: number) => void, fly: (id: string) => void, ping: (id: string | null) => void,
 *   select: (id: string) => void, close: (id: string) => void, chain: (id: string) => boolean,
 *   toggleChain: (id: string) => void, comments: (id: string) => import("./comment.js").Comment[],
 *   comment: (id: string, near: DOMRect) => void, withdraw: (commentId: string) => void,
 *   resend: (commentId: string, to: string) => void, sessions: () => string[],
 *   problem: (id: string) => string | null,
 *   fresh: (id: string) => boolean, copied: (text: string) => void, seen: () => number,
 *   echoes: (id: string) => Shown[], dismiss: (commentId: string) => void, workspace: () => string | null,
 *   held: (id: string) => import("./comment.js").Held[]}} deps
 */
export function createPanels(deps) {
  /** @type {Map<string, Panel>} */
  const panels = new Map();

  /** @param {string} id */
  function get(id) {
    let panel = panels.get(id);
    if (!panel) {
      const el = document.createElement("section");
      el.className = "panel";
      el.dataset.id = id;
      panel = { id, el, seq: 0, editPath: null, entries: [], versions: false, open: new Set(), detail: null, old: null, base: null, diff: null, since: null };
      panels.set(id, panel);
      listen(panel);
      el.addEventListener("load", () => syncComments(), true);
      fill(panel);
    }
    return panel.el;
  }

  /** @param {string} id */
  function load(id) {
    get(id);
    return /** @type {any} */ (panels.get(id)).loading ?? Promise.resolve();
  }

  /** @param {Panel} panel @param {{keepScroll?: boolean, relabel?: boolean}} [o] */
  function fill(panel, { keepScroll = false, relabel = false } = {}) {
    const { id, el } = panel;
    const my = ++panel.seq;
    const node = deps.tree().byId.get(id);
    const moment = deps.moment();
    const event = moment === null ? null : deps.history().events[moment] ?? null;
    const scroller = /** @type {HTMLElement | null} */ (el.querySelector(".pn-scroll"));
    const top = keepScroll && scroller ? scroller.scrollTop : 0;
    const cached = relabel && panel.detail ? { detail: panel.detail, old: panel.old } : null;
    panel.entries = [];
    panel.editPath = null;
    panel.detail = null;
    panel.old = null;
    const gone = !node || node.ghost ? (event ? null : beforeDeletion(id)) : null;
    const meta = node && !node.ghost ? node.meta : gone?.meta ?? null;
    const type = meta?.type ?? "goal";
    const present = !event;
    const commentable = present && !!node && !node.ghost && !savedAt;
    el.classList.toggle("commentable", commentable);
    panel.base = node && !node.ghost ? compareTo(panel, id, moment) : null;

    const chips = [
      event ? '<span class="chip at">' + esc(t("pn.at", when(event.time))) + "</span>" : "",
      !node || node.ghost ? '<span class="chip">' + esc(t(event ? "pn.notYet" : gone ? "pn.deleted" : "card.missing")) + "</span>" : "",
    ].join("");
    const html =
      '<div class="pn-bar"><span class="pn-acts">' +
      (commentable ? '<button class="icon" data-act="comment" data-tip="pal.comment" data-key="A">' + ICON.comment + "</button>" : "") +
      '<button class="icon" data-act="edit" data-tip="card.edit" hidden>' + ICON.edit + "</button>" +
      '<button class="icon' + (panel.versions ? " on" : "") + '" data-act="history" data-tip="pn.history">' + ICON.history + "</button>" +
      '<button class="icon" data-act="close" data-tip="card.close" data-key="Esc">' + ICON.close + "</button>" +
      "</span></div>" +
      '<div class="pn-scroll">' +
      (node && !node.ghost ? tags(panel, node) : "") +
      '<div class="pn-sub"' + (chips ? "" : " hidden") + ">" + chips + '<span class="diff-slot"></span></div>' +
      '<p class="pn-fields" hidden></p>' +
      (deps.problem(id) ? '<p class="pn-problem">' + esc(/** @type {string} */ (deps.problem(id))) + "</p>" : "") +
      '<div class="pn-body">' +
      '<div class="pn-main"><div class="md">' + (meta?.opening ? "<p>" + esc(meta.opening) + "</p>" : "") + '</div><aside class="margin"></aside></div>' +
      (node && !node.parent && deps.workspace()
        ? '<p class="pn-ws"><span class="pn-ws-k">' + esc(t("pn.workspace")) + '</span><span class="pn-ws-v">' + esc(/** @type {string} */ (deps.workspace())) + "</span></p>"
        : "") +
      '<div class="comments-slot"></div>' +
      (node && !node.ghost ? context(panel, node) : "") +
      '<div class="ver-slot"' + (panel.versions ? "" : " hidden") + ">" + versions(id) + "</div>" +
      "</div></div>";
    const later = keepScroll && !!el.firstChild && !relabel;
    const paint = () => {
      if (viewerIn(el)) {
        panel.peek = viewerUrl();
        parkViewer();
      }
      el.innerHTML = html;
      syncComments();
      /** @type {HTMLElement} */ (el.querySelector(".pn-scroll")).scrollTop = top;
    };
    if (!later) paint();

    const showDetail = (/** @type {any} */ detail, /** @type {any} */ old) => {
      if (!detail) return repeek(panel);
      panel.detail = detail;
      panel.old = old;
      showText(panel);
      if (gone) return repeek(panel);
      panel.editPath = savedAt ? null : detail.path ?? null;
      /** @type {HTMLElement} */ (el.querySelector('[data-act="edit"]')).hidden = !panel.editPath;
      const files = entriesOf(id, detail);
      const box = /** @type {HTMLElement | null} */ (el.querySelector('[data-ctx="files"]'));
      const tag = /** @type {HTMLElement | null} */ (el.querySelector('[data-for="files"]'));
      if (box && tag) {
        tag.hidden = !files.length;
        /** @type {HTMLElement} */ (tag.querySelector(".ctx-n")).textContent = String(files.length);
        fillRows(panel, /** @type {HTMLElement} */ (box.querySelector(".rows")), files);
        markRows(panel);
      }
      repeek(panel);
      /** @type {HTMLElement} */ (el.querySelector(".pn-scroll")).scrollTop = top;
    };
    if (cached) return showDetail(cached.detail, cached.old);

    const at = gone ? gone.event : event;
    if (!meta || (gone && !at)) {
      if (later) paint();
      repeek(panel);
      return void (/** @type {any} */ (panel).loading = Promise.resolve());
    }
    const version = at ? changedBy(id, at.id) ?? at.id : null;
    const query = version ? "?event=" + encodeURIComponent(version) : "";
    const base = panel.base;
    const since = base ? changedBy(id, base.event) ?? base.event : null;
    const was = since ? getJson("api/node/" + encodeURIComponent(id) + "?event=" + encodeURIComponent(since)).catch(() => null) : Promise.resolve(null);
    /** @type {any} */ (panel).loading = Promise.all([getJson("api/node/" + encodeURIComponent(id) + query).catch(() => null), was]).then(
      ([detail, old]) => {
        if (my !== panel.seq) return;
        if (later) paint();
        showDetail(detail, old);
      },
      () => {
        if (later && my === panel.seq) paint();
        repeek(panel);
      },
    );
  }

  /**
   * @param {Panel} panel @param {string} id @param {number | null} moment
   * @returns {Base | null}
   */
  function compareTo(panel, id, moment) {
    const history = deps.history();
    if (panel.since && moment === null) return { event: panel.since.event, label: t("pn.sinceComment", when(new Date(panel.since.time).toISOString())), on: true };
    if (moment !== null) {
      const list = history.versionsOf(id);
      const i = list.findIndex((v) => v.index <= moment);
      const before = i >= 0 ? list[i + 1] : undefined;
      const event = before && history.events[before.index];
      return event ? { event: event.id, label: t("pn.sincePrev"), on: list[i].index === moment } : null;
    }
    const seen = deps.seen();
    const event = seen >= 0 && deps.fresh(id) ? history.events[seen] : undefined;
    return event ? { event: event.id, label: t("pn.sinceSeen", when(event.time)), on: true } : null;
  }

  /** @param {Panel} panel */
  function showText(panel) {
    const { id, el, detail, old, base } = panel;
    if (!detail) return;
    const body = detail.body ?? "";
    const meta = detail.meta ?? {};
    const before = old?.meta ?? {};
    const fields = old ? FIELDS.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(meta[k])) : [];
    const changed = !!old && (fields.length > 0 || (old.body ?? "") !== body);
    const on = changed && (panel.diff ?? base?.on ?? false);
    const md = /** @type {HTMLElement} */ (el.querySelector(".md"));
    md.innerHTML = on ? renderDiff(old.body ?? "", body) : renderBlocks(body);
    if (on) markRuns(md);
    md.classList.toggle("diff", on);
    links(md, id, new Set((detail.files ?? []).map((/** @type {any} */ f) => f.name)));

    const line = /** @type {HTMLElement} */ (el.querySelector(".pn-fields"));
    const shown = fields.filter((k) => k !== "opening");
    line.innerHTML = shown
      .map((k) => '<span class="fld"><span class="fld-k">' + esc(t("pn.f." + k)) + "</span>" + '<del class="df">' + esc(fieldText(before[k])) + '</del><span class="fld-to">→</span><ins class="df">' + esc(fieldText(meta[k])) + "</ins></span>")
      .join("");
    line.hidden = !on || !shown.length;

    const slot = /** @type {HTMLElement} */ (el.querySelector(".diff-slot"));
    slot.innerHTML = !base
      ? ""
      : !old
      ? '<span class="chip">' + esc(t("pn.new")) + "</span>"
      : !changed
      ? ""
      : '<span class="seg"><button class="' + (on ? "on" : "") + '" data-act="diff">' + esc(t("pn.diff")) + '</button><button class="' + (on ? "" : "on") + '" data-act="clean">' + esc(t("pn.clean")) + "</button></span>" +
        '<span class="since">' + esc(base.label) + "</span>";
    /** @type {HTMLElement} */ (el.querySelector(".pn-sub")).hidden = !el.querySelector(".pn-sub .chip, .pn-sub .seg");
    syncComments();
  }

  /** @param {HTMLElement} el */
  function markBars(el) {
    const scroll = /** @type {HTMLElement | null} */ (el.querySelector(".pn-scroll"));
    if (!scroll) return;
    if (!el.isConnected) {
      if (panels.get(el.dataset.id ?? "")?.el === el) requestAnimationFrame(() => markBars(el));
      return;
    }
    let bars = /** @type {HTMLElement | null} */ (scroll.querySelector(":scope > .chg-bars"));
    const marks = [...scroll.querySelectorAll("ins.df, del.df")];
    if (!marks.length) return void bars?.remove();
    if (!bars) {
      bars = document.createElement("div");
      bars.className = "chg-bars";
      scroll.prepend(bars);
    }
    const lines = new Set(marks.map((m) => m.closest("li, p, h1, h2, h3, h4, h5, h6, pre, tr, dt, dd, .pn-fields") ?? m));
    const box = scroll.getBoundingClientRect();
    const k = box.width / (scroll.offsetWidth || 1) || 1;
    const top = (/** @type {number} */ y) => (y - box.top) / k + scroll.scrollTop;
    const spans = [...lines]
      .map((line) => {
        const r = line.getBoundingClientRect();
        const under = line.matches("li") ? line.querySelector(":scope > ul, :scope > ol") : null;
        return [top(r.top), top(under ? under.getBoundingClientRect().top : r.bottom)];
      })
      .sort((a, b) => a[0] - b[0]);
    /** @type {number[][]} */
    const merged = [];
    for (const [a, b] of spans) {
      const last = merged.at(-1);
      if (last && a - last[1] < 6) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    bars.innerHTML = merged.map(([a, b]) => '<i style="top:' + a.toFixed(1) + "px;height:" + (b - a).toFixed(1) + 'px"></i>').join("");
  }

  /** @param {Panel} panel @param {TNode} node */
  function context(panel, node) {
    let html = "";
    if (node.type === "goal") {
      const under = descendants(node).filter((d) => !d.ghost);
      const outputs = under.filter((d) => d.type === "output");
      const goals = under.filter((d) => d.type === "goal");
      html += line(panel, "outputs", t("pn.outputs"), outputs.length, outputs.map((o) => ref(o, o.meta.opening)).join(""));
      html += line(panel, "goals", t("pn.goals"), goals.length, goals.map((g) => ref(g, g.meta.opening)).join(""));
    } else if (node.type === "prompt" && node.parent) {
      const goal = node.parent;
      const count = descendants(goal).filter((d) => d.type !== "prompt" && !d.ghost).length;
      html += line(panel, "scope", t("pn.scope"), count, ref(goal, goal.meta.opening));
    }
    return html ? '<div class="pn-ctx">' + html + "</div>" : "";
  }

  /** @param {Panel} panel @param {TNode} node */
  function tags(panel, node) {
    /** @type {{key: string, label: string, n: number, list: string}[]} */
    const all = [];
    if (node.type !== "prompt") {
      const links = limitChain(node);
      const n = links.reduce((sum, link) => sum + link.prompts.length, 0);
      all.push({
        key: "prompts",
        label: t("pn.prompts"),
        n,
        list:
          links
            .map(
              ({ goal, prompts }) =>
                '<p class="from">' + esc(goal === node ? t("card.limitsOwn") : t("card.limitsOn", goal.meta.name)) + "</p>" +
                prompts.map((p) => ref(p, p.meta.opening)).join(""),
            )
            .join("") + (n ? '<div class="ctx-acts">' + chainButton(node.id) + "</div>" : ""),
      });
    }
    all.push({ key: "files", label: t("card.files"), n: node.meta.files.length, list: '<div class="rows"></div>' });
    return (
      '<div class="pn-tags">' +
      all
        .map(({ key, label, n }) => {
          const open = panel.open.has(key);
          return (
            '<button class="pn-tag' + (open ? " on" : "") + '" data-act="ctx" data-for="' + key + '" aria-expanded="' + open + '"' + (n ? "" : " hidden") + ">" +
            '<span class="ctx-k">' + esc(label) + '</span><span class="ctx-n">' + n + "</span></button>"
          );
        })
        .join("") +
      "</div>" +
      all
        .map(({ key, list }) => '<div class="ctx pn-list' + (panel.open.has(key) ? " open" : "") + '" data-ctx="' + key + '"><div class="ctx-list"' + (panel.open.has(key) ? "" : " hidden") + ">" + list + "</div></div>")
        .join("")
    );
  }

  /** @param {Panel} panel @param {string} key @param {string} label @param {number} n @param {string} list */
  function line(panel, key, label, n, list) {
    const open = panel.open.has(key);
    const can = n > 0;
    return (
      '<div class="ctx' + (open && can ? " open" : "") + (n ? "" : " none") + '" data-ctx="' + key + '">' +
      (can ? '<button class="ctx-line" data-act="ctx" aria-expanded="' + open + '">' : '<div class="ctx-line">') +
      '<i class="ctx-more">' + ICON.more + '</i><span class="ctx-k">' + esc(label) + '</span><span class="ctx-n">' + n + "</span>" +
      (can ? "</button>" : "</div>") +
      (can ? '<div class="ctx-list"' + (open ? "" : " hidden") + ">" + list + "</div>" : "") +
      "</div>"
    );
  }

  /** @param {string} id */
  function chainButton(id) {
    return '<button class="txt ctx-act" data-act="chain">' + esc(t(deps.chain(id) ? "chain.off" : "chain.show")) + "<kbd>C</kbd></button>";
  }

  function syncComments() {
    /** @type {{panel: Panel, hosts: Element[], comments: Shown[]}[]} */
    const groups = [];
    for (const panel of panels.values()) {
      if (!panel.el.querySelector(".comments-slot")) continue;
      const present = deps.moment() === null;
      /** @type {Shown[]} */
      const comments = present
        ? [
            ...deps.comments(panel.id).map((n) => ({ ...n, state: /** @type {const} */ ("waiting") })),
            ...deps.held(panel.id).map((n) => ({ ...n, state: /** @type {const} */ ("held") })),
            ...deps.echoes(panel.id),
          ]
        : [];
      groups.push({ panel, hosts: [".md"].map((q) => panel.el.querySelector(q)).filter((x) => !!x), comments });
    }
    const found = markQuotes(groups);
    const spots = markPlaces(groups);
    const viewer = /** @type {HTMLElement | null} */ (document.querySelector(".viewer.commentable:not([hidden])"));
    const shown = viewer?.dataset.node;
    const inViewer = groups.find((g) => g.panel.id === shown)?.comments ?? [];
    if (viewer && shown) markPlaces([{ panel: { id: shown }, hosts: [/** @type {Element} */ (viewer.querySelector(".viewer-body"))], comments: inViewer }]);
    markLines(viewer?.dataset.viewFile ?? null, viewer && shown ? inViewer : []);
    for (const { panel, comments } of groups) {
      const { el } = panel;
      markRows(panel);
      const anchor = (/** @type {Shown} */ n) => (n.place ? spots.get(n.id) : n.quote ? found.get(n.id) : undefined);
      const top = (/** @type {Shown} */ n) => /** @type {Range | Element} */ (anchor(n)).getBoundingClientRect().top;
      const beside = comments.filter((n) => anchor(n)).sort((a, b) => top(a) - top(b));
      const loose = comments.filter((n) => !beside.includes(n));
      const slot = /** @type {HTMLElement} */ (el.querySelector(".comments-slot"));
      const scroller = /** @type {HTMLElement} */ (el.querySelector(".pn-scroll"));
      const view = scroller.getBoundingClientRect();
      /** @type {Map<string, number>} */
      const shown = new Map();
      for (const item of /** @type {NodeListOf<HTMLElement>} */ (slot.querySelectorAll(".comment-item"))) {
        const r = item.getBoundingClientRect();
        if (r.bottom > view.top && r.top < view.bottom) shown.set(item.dataset.comment ?? "", r.height);
      }
      slot.innerHTML = loose.map((n) => commentItem(n, true)).join("");
      // A comment in view that grows, as when its delivery fails, stays whole in view.
      for (const item of /** @type {NodeListOf<HTMLElement>} */ (slot.querySelectorAll(".comment-item"))) {
        const was = shown.get(item.dataset.comment ?? "");
        if (was !== undefined && item.getBoundingClientRect().height > was + 1) reveal(scroller, item);
      }
      const margin = /** @type {HTMLElement} */ (el.querySelector(".margin"));
      margin.innerHTML = beside.map((n) => commentItem(n, false)).join("");
      el.classList.toggle("has-margin", beside.length > 0);
      placeMargin(el, beside.map((n) => /** @type {Range | Element} */ (anchor(n))));
      markBars(el);
    }
  }

  /** @param {Panel} panel */
  function markRows(panel) {
    const waiting = new Set(deps.moment() === null ? deps.comments(panel.id).flatMap((n) => (n.place ? [n.place.file] : [])) : []);
    for (const row of /** @type {NodeListOf<HTMLElement>} */ (panel.el.querySelectorAll(".rows .row[data-file]"))) {
      const file = panel.entries[Number(row.dataset.file)]?.file;
      row.classList.toggle("commented", !!file && waiting.has(file));
    }
  }

  /** @param {Shown} n @param {boolean} quoted */
  function commentItem(n, quoted) {
    const about = n.nodes && n.nodes.length > 1 ? t("comment.nodes", n.nodes.length) : n.place ? placeLine(n.place) : n.quote;
    const failed = n.state === "waiting" && n.delivery?.state === "failed" ? n.delivery : null;
    const to = n.to;
    const status =
      failed !== null
        ? t("delivery.failed")
        : n.state === "waiting"
          ? to ? t("delivery.sendingTo", nameOf(to)) : t("delivery.sending")
          : n.state === "held"
            ? to ? t("comment.toSession", nameOf(to)) : ""
            : n.state === "handled"
              ? t("comment.handled")
              : to ? t("delivery.deliveredTo", nameOf(to)) : t("delivery.delivered");
    const who = to && n.state !== "handled" ? pet(to, { size: 14, running: running(to) }) : "";
    const action =
      n.state === "held" || (n.state === "waiting" && (failed === null || savedAt))
        ? ""
        : n.state === "waiting"
          ? '<button class="txt" data-uncomment="' + esc(n.id) + '">' + esc(t("comment.withdraw")) + "</button>"
          : '<button class="icon nc-x" data-dismiss="' + esc(n.id) + '" data-tip="comment.dismiss">' + ICON.close + "</button>";
    const resend =
      failed !== null && !savedAt
        ? '<p class="nc-why">' + notSentLine(failed) + '</p><div class="nc-resend">' +
          (to && deps.sessions().includes(to) ? '<button class="txt" data-resend="' + esc(n.id) + '" data-to="' + esc(to) + '">' + esc(t("delivery.again")) + "</button>" : "") +
          '<button class="txt" data-resend-pick="' + esc(n.id) + '">' + esc(t("delivery.another")) + "</button></div>"
        : "";
    return (
      '<div class="comment-item ' + n.state + '" data-comment="' + esc(n.id) + '"' + (n.state === "held" ? ' data-held="' + esc(n.id) + '"' : "") + ">" +
      '<div class="nc-head' + (failed !== null ? " failed" : "") + '"><i class="comment-mk"></i>' + who + "<span>" + esc(status) + '</span><span class="grow"></span>' + action + "</div>" +
      (quoted && about ? "<blockquote>" + esc(about) + "</blockquote>" : "") +
      '<p class="comment-text">' + esc(n.text) + "</p>" + resend +
      (n.state === "handled" ? '<button class="txt nc-since" data-since="' + esc(n.id) + '">' + esc(t("comment.since")) + "</button>" : "") +
      "</div>"
    );
  }

  /** Scrolls a card the least that shows the whole item, or its top when it is taller than the card. @param {HTMLElement} scroller @param {Element} item */
  function reveal(scroller, item) {
    const s = scroller.getBoundingClientRect();
    const r = item.getBoundingClientRect();
    const k = s.height / (scroller.offsetHeight || 1) || 1;
    if (r.bottom > s.bottom) scroller.scrollTop += Math.min(r.bottom - s.bottom + 12, r.top - s.top) / k;
    else if (r.top < s.top) scroller.scrollTop -= (s.top - r.top + 12) / k;
  }

  /** @param {HTMLElement} el @param {(Range | Element)[]} ranges */
  function placeMargin(el, ranges) {
    const margin = /** @type {HTMLElement} */ (el.querySelector(".margin"));
    if (!ranges.length) return void (margin.style.minHeight = "");
    const box = margin.getBoundingClientRect();
    const k = box.width / (margin.offsetWidth || 1) || 1;
    const items = /** @type {HTMLElement[]} */ ([...margin.children]);
    let floor = 0;
    items.forEach((item, i) => {
      const want = (ranges[i].getBoundingClientRect().top - box.top) / k - 2;
      const y = Math.max(want, floor);
      item.style.top = y + "px";
      floor = y + item.offsetHeight + 8;
    });
    margin.style.minHeight = floor + "px";
  }

  /** @param {string} id */
  function beforeDeletion(id) {
    const history = deps.history();
    const last = history.versionsOf(id)[0];
    if (!last || last.change.after || !last.change.before) return null;
    return { meta: last.change.before, event: history.events[last.index - 1] ?? null };
  }

  /** @param {string} id @param {string} event */
  function changedBy(id, event) {
    const history = deps.history();
    const index = history.events.findIndex((e) => e.id === event);
    return history.versionsOf(id).find((v) => v.index <= index)?.event.id ?? null;
  }

  /** @param {string} id */
  function versions(id) {
    const history = deps.history();
    const list = history.versionsOf(id);
    const moment = deps.moment() ?? history.last;
    const shown = list.find((v) => v.index <= moment)?.index;
    const rows = list.map(
      (v) =>
        '<button class="ver' + (v.index === shown ? " at" : "") + '" data-seek="' + v.index + '"><time>' +
        esc(when(v.event.time)) + "</time><span>" + esc(describe(v.change)) + "</span></button>",
    );
    return section(t("card.versions"), rows.length ? rows.join("") : '<p class="quiet">' + esc(t("pn.noVersions")) + "</p>");
  }

  /** @param {HTMLElement} md @param {string} id @param {Set<string>} own */
  function links(md, id, own) {
    for (const img of md.querySelectorAll("img[src]")) {
      const src = img.getAttribute("src") ?? "";
      if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("/")) continue;
      if (savedAt) {
        img.replaceWith(img.getAttribute("alt") ?? "");
        continue;
      }
      const file = decodeURIComponent(src.split("#")[0]);
      img.setAttribute("src", own.has(file) ? attachmentUrl(id, file) : materialUrl(file));
      img.setAttribute("loading", "lazy");
      img.setAttribute("draggable", "false");
      const pic = document.createElement("span");
      pic.className = "pic";
      pic.dataset.file = file;
      img.replaceWith(pic);
      pic.append(img);
    }
    for (const a of md.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href") ?? "";
      if (/^node-[a-z0-9]+$/i.test(href)) {
        const target = deps.tree().byId.get(href);
        a.setAttribute("href", "#" + href);
        a.setAttribute("data-jump", href);
        a.classList.add("node-link");
        if (target) a.insertAdjacentHTML("afterbegin", marker(target));
        else a.classList.add("broken");
      } else if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer");
      } else if (!href.startsWith("#")) {
        const file = decodeURIComponent(href.split("#")[0]);
        if (savedAt) a.removeAttribute("href");
        else if (own.has(file)) {
          a.setAttribute("href", attachmentUrl(id, file));
          a.setAttribute("data-own", file);
        } else {
          a.setAttribute("href", materialUrl(file));
          a.setAttribute("data-path", file);
        }
      }
    }
  }

  /** @param {Panel} panel */
  function repeek(panel) {
    if (!panel.peek) return;
    const i = panel.entries.findIndex((x) => x.url === panel.peek);
    panel.peek = null;
    rehostViewer(i < 0 ? null : panel.el.querySelector('.rows .row[data-file="' + i + '"]'));
  }

  /** @param {Panel} panel @param {HTMLElement | null} host @param {Entry[]} list */
  function fillRows(panel, host, list) {
    if (!host) return;
    host.innerHTML = list
      .map((entry) => {
        const i = panel.entries.push(entry) - 1;
        const image = !savedAt && entry.url && entry.mediaType?.startsWith("image/");
        const canView = !savedAt && entry.url && viewable(entry.mediaType ?? "");
        const comment = entry.missing ? t("file.missing") : entry.count !== undefined ? t("file.count", entry.count) : null;
        const action =
          entry.missing || savedAt
            ? ""
            : (canView
                ? '<button class="icon row-full" type="button" data-act="full" data-tip="file.full">' + ICON.full + "</button>" +
                  '<a class="icon" href="' + esc(entry.url ?? "") + '" target="_blank" rel="noopener noreferrer" title="' + esc(t("file.tab")) + '">' + ICON.tab + "</a>"
                : "") +
              (!canView && entry.sys ? '<button class="txt" data-sys="' + i + '">' + esc(t(entry.kind === "dir" ? "file.folder" : "file.system")) + "</button>" : "");
        return (
          '<div class="row' + (canView ? " can" : "") + (entry.missing ? " missing" : "") + '" data-file="' + i + '">' +
          (image ? '<img class="thumb" alt="" loading="lazy" src="' + esc(entry.url ?? "") + '">' : "") +
          '<span class="row-name">' + esc(entry.name) + "</span>" +
          (entry.file && !savedAt ? '<i class="comment-mk row-mk"></i>' : "") +
          (entry.size !== undefined ? '<span class="row-size">' + bytes(entry.size) + "</span>" : "") +
          (comment ? '<span class="row-size">' + esc(comment) + "</span>" : "") +
          '<span class="grow"></span>' +
          (entry.file && !savedAt
            ? '<button class="txt comment-btn row-comment" type="button" data-comment-file="' + esc(entry.file) + '"><i class="comment-mk"></i>' + esc(t("comment.add")) + "</button>"
            : "") +
          action + "</div>"
        );
      })
      .join("");
  }

  /** @param {Panel} panel */
  function listen(panel) {
    const { id, el } = panel;
    el.addEventListener("pointerdown", () => deps.select(id));
    el.addEventListener("pointerover", (e) => {
      const jump = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-jump]"));
      deps.ping(jump?.dataset.jump ?? null);
    });
    el.addEventListener("pointerleave", () => deps.ping(null));
    /** @param {string} name @param {string} url @param {string} mediaType @param {string} [file] */
    const view = (name, url, mediaType, file) => {
      const i = panel.entries.findIndex((x) => x.url === url);
      const row = i < 0 ? null : /** @type {HTMLElement | null} */ (el.querySelector('.rows .row[data-file="' + i + '"]'));
      const box = row?.closest(".ctx");
      if (box && !box.classList.contains("open")) /** @type {HTMLElement | null} */ (el.querySelector('[data-for="files"]'))?.click();
      openViewer({ name, url, mediaType, node: el.classList.contains("commentable") ? id : null, file, row });
      if (row) requestAnimationFrame(() => row.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      syncComments();
    };
    el.addEventListener("click", (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      if (target.closest("[data-comment-file]")) return;
      const jump = /** @type {HTMLElement | null} */ (target.closest("[data-jump]"));
      if (jump) {
        e.preventDefault();
        const to = jump.dataset.jump ?? "";
        deps.ping(null);
        if (deps.tree().byId.has(to)) deps.fly(to);
        return;
      }
      const act = /** @type {HTMLElement | null} */ (target.closest("[data-act]"))?.dataset.act;
      if (act === "close") return void deps.close(id);
      if (act === "full") return void fullViewer();
      if (act === "edit") return void (panel.editPath && openWithSystem(panel.editPath));
      if (act === "chain") return void deps.toggleChain(id);
      if (act === "comment") return void deps.comment(id, /** @type {HTMLElement} */ (target.closest("[data-act]")).getBoundingClientRect());
      if (act === "copy") {
        const text = target.closest("[data-act]")?.textContent ?? "";
        navigator.clipboard?.writeText(text).then(() => deps.copied(text), () => {});
        return;
      }
      if (act === "diff" || act === "clean") {
        panel.diff = act === "diff";
        return void showText(panel);
      }
      if (act === "history") {
        panel.versions = !panel.versions;
        const slot = /** @type {HTMLElement} */ (el.querySelector(".ver-slot"));
        slot.innerHTML = versions(id);
        slot.hidden = !panel.versions;
        target.closest("[data-act]")?.classList.toggle("on", panel.versions);
        if (panel.versions) requestAnimationFrame(() => slot.scrollIntoView({ block: "nearest", behavior: "smooth" }));
        return;
      }
      if (act === "ctx") {
        const button = /** @type {HTMLElement} */ (target.closest("[data-act]"));
        const key = button.dataset.for ?? /** @type {HTMLElement} */ (button.closest(".ctx")).dataset.ctx ?? "";
        const box = /** @type {HTMLElement} */ (el.querySelector('.ctx[data-ctx="' + key + '"]'));
        const open = !panel.open.has(key);
        if (open) panel.open.add(key);
        else panel.open.delete(key);
        box.classList.toggle("open", open);
        button.classList.toggle("on", open);
        if (!open && viewerIn(box)) closeViewer();
        /** @type {HTMLElement} */ (box.querySelector(".ctx-list")).hidden = !open;
        button.setAttribute("aria-expanded", String(open));
        return;
      }
      const resend = /** @type {HTMLElement | null} */ (target.closest("[data-resend]"));
      if (resend) return void deps.resend(resend.dataset.resend ?? "", resend.dataset.to ?? "");
      const pick = /** @type {HTMLElement | null} */ (target.closest("[data-resend-pick]"));
      if (pick) {
        const comment = deps.comments(id).find((n) => n.id === pick.dataset.resendPick);
        return void pickSession(pick.getBoundingClientRect(), comment?.to ?? null, (key) => deps.resend(pick.dataset.resendPick ?? "", key));
      }
      const uncomment = /** @type {HTMLElement | null} */ (target.closest("[data-uncomment]"));
      if (uncomment) return void deps.withdraw(uncomment.dataset.uncomment ?? "");
      const dismiss = /** @type {HTMLElement | null} */ (target.closest("[data-dismiss]"));
      if (dismiss) return void deps.dismiss(dismiss.dataset.dismiss ?? "");
      const since = /** @type {HTMLElement | null} */ (target.closest("[data-since]"));
      if (since) {
        const comment = deps.echoes(id).find((n) => n.id === since.dataset.since);
        if (comment?.event) showSince(panel, comment.event, comment.time ?? Date.now());
        return;
      }
      const seek = /** @type {HTMLElement | null} */ (target.closest("[data-seek]"));
      if (seek) return void deps.seek(Number(seek.dataset.seek));
      if (savedAt) return;
      const own = /** @type {HTMLElement | null} */ (target.closest("[data-own]"));
      if (own) {
        e.preventDefault();
        const entry = panel.entries.find((x) => x.kind === "file" && x.name === own.dataset.own);
        if (entry?.url && viewable(entry.mediaType ?? "")) view(entry.name, entry.url, entry.mediaType ?? "", entry.file);
        else if (entry?.sys) openWithSystem(entry.sys);
        return;
      }
      const path = /** @type {HTMLElement | null} */ (target.closest("[data-path]"));
      if (path) {
        e.preventDefault();
        const file = path.dataset.path ?? "";
        void headMaterial(file).then((response) => {
          const type = response.headers.get("Content-Type") ?? "";
          if (!response.ok) return;
          if (viewable(type)) view(file, materialUrl(file), type, file);
          else return openWithSystem(file);
        }).catch(() => {});
        return;
      }
      if (target.closest("a")) return;
      const sys = /** @type {HTMLElement | null} */ (target.closest("[data-sys]"));
      if (sys) return void openWithSystem(panel.entries[Number(sys.dataset.sys)]?.sys ?? "");
      const row = /** @type {HTMLElement | null} */ (target.closest(".row[data-file]"));
      const entry = row && panel.entries[Number(row.dataset.file)];
      if (!entry) return;
      if (row === viewerRow()) return void closeViewer();
      if (entry.url && viewable(entry.mediaType ?? "")) view(entry.name, entry.url, entry.mediaType ?? "", entry.file);
      else if (entry.sys) openWithSystem(entry.sys);
    });
  }

  /** @param {string} id @param {Entry} entry */
  function openEntry(id, entry) {
    const node = deps.tree().byId.get(id);
    const commentable = deps.moment() === null && !!node && !node.ghost && !savedAt;
    if (entry.url && viewable(entry.mediaType ?? "")) {
      openViewer({ name: entry.name, url: entry.url, mediaType: entry.mediaType ?? "", node: commentable ? id : null, file: entry.file });
      syncComments();
    } else if (entry.sys) openWithSystem(entry.sys);
  }

  /** @param {Panel} panel @param {string} event @param {number} time */
  function showSince(panel, event, time) {
    panel.since = { event, time };
    panel.diff = true;
    fill(panel, { keepScroll: true });
  }

  return {
    get,
    load,
    /** @param {string} id @param {string} event @param {number} time */
    since(id, event, time) {
      get(id);
      showSince(/** @type {Panel} */ (panels.get(id)), event, time);
    },
    /** @param {string} id */
    toggleDiff(id) {
      const panel = panels.get(id);
      if (!panel?.old) return false;
      panel.diff = !(panel.diff ?? panel.base?.on ?? false);
      showText(panel);
      return true;
    },
    /** @param {string} id */
    canDiff: (/** @type {string} */ id) => !!panels.get(id)?.old,
    has: (/** @type {string} */ id) => panels.has(id),
    /** @param {string} id */
    /** @param {string} id */
    drop(id) {
      const panel = panels.get(id);
      if (panel && viewerIn(panel.el)) closeViewer();
      panels.delete(id);
    },
    /** @param {Iterable<string>} [ids] */
    refresh(ids) {
      const which = ids ? [...ids].map((id) => panels.get(id)).filter((p) => !!p) : [...panels.values()];
      for (const panel of which) fill(/** @type {Panel} */ (panel), { keepScroll: true });
    },
    relabel() {
      for (const panel of panels.values()) fill(panel, { keepScroll: true, relabel: true });
    },
    syncComments,
    syncChain() {
      for (const { id, el } of panels.values()) {
        const button = el.querySelector('[data-act="chain"]');
        if (button) button.outerHTML = chainButton(id);
      }
    },
    /** @param {string} id */
    commentAnchor(id) {
      return panels.get(id)?.el.getBoundingClientRect() ?? null;
    },
    /** @param {string} id */
    showComments(id) {
      const el = panels.get(id)?.el;
      const scroller = /** @type {HTMLElement | null | undefined} */ (el?.querySelector(".pn-scroll"));
      const item = el?.querySelector(".comment-item");
      if (scroller && item) reveal(scroller, item);
    },
    openEntry,
    /** @param {string} id @returns {Promise<{path: string | null, entries: Entry[]} | null>} */
    async filesOf(id) {
      const panel = panels.get(id);
      if (panel?.detail && deps.moment() === null) return { path: panel.editPath, entries: panel.entries };
      const detail = await getJson("api/node/" + encodeURIComponent(id)).catch(() => null);
      return detail ? { path: savedAt ? null : detail.path ?? null, entries: entriesOf(id, detail) } : null;
    },
    /** @param {string} id */
    showVersions(id) {
      const panel = panels.get(id);
      const slot = /** @type {HTMLElement | null | undefined} */ (panel?.el.querySelector(".ver-slot"));
      if (!panel || !slot) return;
      if (!panel.versions) {
        panel.versions = true;
        slot.innerHTML = versions(id);
        slot.hidden = false;
        panel.el.querySelector('[data-act="history"]')?.classList.add("on");
      }
      requestAnimationFrame(() => slot.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    },
    /** @param {string} id */
    detail: (/** @type {string} */ id) => panels.get(id)?.detail ?? null,
  };
}

const FIELDS = ["name", "type", "opening", "files"];

/** @param {string | string[] | null | undefined} value */
const fieldText = (value) => (Array.isArray(value) ? value.join(", ") : value) || "—";

/** @param {string} title @param {string} html */
const section = (title, html) => '<section class="sec"><h3>' + esc(title) + "</h3>" + html + "</section>";

/** @param {TNode} node */
export const marker = (node) => mark(node.type, node.type === "goal" && !node.done);

/** @param {TNode} node @param {string | null | undefined} sub */
function ref(node, sub) {
  return (
    '<a class="ref" href="#' + node.id + '" data-jump="' + node.id + '">' +
    marker(node) +
    '<span class="ref-name">' + esc(node.meta.name) + "</span>" +
    (sub ? '<span class="ref-sub">' + esc(sub) + "</span>" : "") +
    "</a>"
  );
}

/**
 * @param {string} id @param {any} detail
 * @returns {Entry[]}
 */
function entriesOf(id, detail) {
  const path = savedAt ? null : detail.path ?? null;
  const folder = path ? path.slice(0, path.lastIndexOf("/") + 1) : "";
  return [
    ...(detail.materials ?? []).map(materialEntry),
    ...(detail.files ?? []).map((/** @type {any} */ f) => ({
      name: f.name,
      kind: /** @type {const} */ ("file"),
      url: attachmentUrl(id, f.name),
      mediaType: f.mediaType,
      size: f.size,
      sys: folder + f.name,
      file: f.name,
    })),
  ];
}

/**
 * @param {{path: string, kind: string, size?: number, mediaType?: string, count?: number}} m
 * @returns {Entry}
 */
function materialEntry(m) {
  if (m.kind === "directory") return { name: m.path, kind: "dir", sys: m.path, count: m.count };
  if (m.kind === "prefix") return { name: m.path, kind: "pattern" };
  if (m.size === undefined) return { name: m.path, kind: "file", missing: true };
  const file = m.path.split("#")[0];
  return { name: m.path, kind: "file", url: materialUrl(file), mediaType: m.mediaType, size: m.size, sys: file, file };
}

/** @param {number} n */
function bytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
  return (n / 1024 / 1024).toFixed(1) + " MB";
}

/** @param {string} time */
export function when(time) {
  return dateText(new Date(time), {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** @param {{before?: any, after?: any}} c */
function describe(c) {
  if (!c.before) return t("change.created");
  if (!c.after) return t("change.deleted");
  const out = [];
  if (c.before.parent !== c.after.parent) out.push(t("change.moved"));
  if (c.before.name !== c.after.name) out.push(t("change.renamed") + " " + c.before.name + " → " + c.after.name);
  if (!out.length) out.push(t("change.edited"));
  return out.join(", ");
}
