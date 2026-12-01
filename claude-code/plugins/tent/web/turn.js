
import { getJson, savedAt } from "./api.js";
import { t } from "./i18n.js";
import { escapeHtml as esc, renderMarkdown, renderParts } from "./markdown.js";
import { icon } from "./icons.js";
import { glyph } from "./glyph.js";
import { pet } from "./pet.js";
import { nameOf, notSentLine, pickSession } from "./sessions.js";
import { kindWord, named, when } from "./timeline.js";

/**
 * @typedef {import("./timeline.js").Turn} Turn
 * @typedef {import("./timeline.js").Point} Point
 * @typedef {import("./timeline.js").PointNode} PointNode
 * @typedef {Turn & {lastMessage: string | null, explanation: string | null}} Detail
 * @typedef {{html: string, ids: string[], ms: number}} Part
 */

const NODES_OPEN = 6;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

/**
 * @param {{node: (id: string) => {name: string, type: string} | null, turnOf: (id: string) => Turn | null,
 *   running: (key: string) => boolean, beadRect: (key: string) => DOMRect | null,
 *   fly: (id: string) => void, ping: (id: string | null) => void, light: (ids: string[] | null) => void,
 *   ask: (id: string, to?: string) => Promise<void>, sessions: () => string[], pick: (key: string) => void, closed: () => void, floor: () => number, ceiling: () => number}} deps
 */
export function createTurnCard(deps) {
  const el = document.createElement("section");
  el.className = "turn-card slip";
  el.hidden = true;
  const lead = document.createElement("i");
  lead.className = "tc-lead";
  lead.hidden = true;
  document.body.append(lead, el);

  /** @type {Point | null} */
  let point = null;
  /** @type {Point[] | null} */
  let list = null;
  let aimX = NaN;
  /** @type {Turn | null} */
  let turn = null;
  /** @type {Detail | null} */
  let detail = null;
  /** @type {Part[]} */
  let parts = [];
  let at = 0;
  let playing = false;
  let elapsed = 0;
  let last = 0;
  let raf = 0;
  let sliding = 0;
  /** @type {{to: string | null} | null} */
  let asked = null;
  /** @type {{said: boolean, nodes: boolean}} */
  let unfolded = { said: false, nodes: false };
  let loading = "";

  /** @param {Point} next */
  function show(next) {
    const same = point?.key === next.key && !list;
    list = null;
    point = next;
    const was = turn?.id;
    turn = next.turn ? deps.turnOf(next.turn) : null;
    if (turn?.id !== was) {
      pause();
      detail = null;
      parts = [];
      at = 0;
      elapsed = 0;
      asked = null;
    }
    if (!same) unfolded = { said: unfolded.said && turn?.id === was, nodes: next.nodes.length <= NODES_OPEN };
    el.hidden = lead.hidden = false;
    draw();
    if (!same) rise();
    if (same || !turn || detail) return Promise.resolve();
    return fetchDetail(false);
  }

  /** @param {boolean} play */
  async function fetchDetail(play) {
    if (!turn) return;
    const id = turn.id;
    loading = id;
    /** @type {Detail | null} */
    let got = null;
    try {
      got = await getJson("api/turn/" + encodeURIComponent(id));
    } catch {}
    if (loading !== id || turn?.id !== id || !got) return;
    const fresh = !!got.explanation && !detail?.explanation;
    detail = got;
    if (fresh) {
      parts = split(/** @type {string} */ (got.explanation));
      at = 0;
    }
    draw();
    if (fresh) {
      el.animate([{ opacity: 0.4, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], { duration: reduced.matches ? 0 : 220, easing: "cubic-bezier(.2,.8,.2,1)" });
      go(0, { play });
    }
  }

  /** @param {Turn[]} turns */
  function update(turns) {
    if (!turn) return;
    const next = turns.find((one) => one.id === turn?.id);
    if (!next) return;
    const written = next.hasExplanation && !detail?.explanation;
    if (JSON.stringify(next.request) !== JSON.stringify(turn.request)) asked = null;
    turn = next;
    if (written) void fetchDetail(true);
    else if (!parts.length) draw();
  }

  /** @param {string} source */
  function split(source) {
    return renderParts(source).map((html) => {
      const box = document.createElement("div");
      box.innerHTML = html;
      /** @type {string[]} */
      const ids = [];
      for (const a of box.querySelectorAll("a[href]")) {
        const href = a.getAttribute("href") ?? "";
        const node = deps.node(href);
        if (node) {
          a.removeAttribute("href");
          a.className = "nref t-" + node.type;
          a.setAttribute("data-node", href);
          a.setAttribute("role", "button");
          if (!ids.includes(href)) ids.push(href);
        } else {
          a.setAttribute("target", "_blank");
          a.setAttribute("rel", "noopener noreferrer");
        }
      }
      const chars = (box.textContent ?? "").length;
      return { html: box.innerHTML, ids, ms: Math.min(16000, Math.max(4000, 2200 + chars * 58)) };
    });
  }

  /** @param {Point[]} points */
  function showList(points) {
    if (list && list.length === points.length && list.every((p, i) => p.key === points[i].key)) return void hide();
    pause();
    list = points;
    point = points[0];
    turn = null;
    detail = null;
    parts = [];
    asked = null;
    el.hidden = lead.hidden = false;
    draw();
    rise();
  }

  /** Opens the card out of its point: the line grows up from the point and the card unfolds from where the line meets it. */
  function rise() {
    if (reduced.matches) return;
    const r = el.getBoundingClientRect();
    const x = Number.isNaN(aimX) ? r.width / 2 : Math.min(r.width, Math.max(0, aimX - r.left));
    const easing = "cubic-bezier(.2,.8,.2,1)";
    el.animate([{ opacity: 0, transform: "scale(.94)", transformOrigin: x + "px 100%" }, { opacity: 1, transform: "none", transformOrigin: x + "px 100%" }], { duration: 170, easing });
    if (!lead.hidden) lead.animate([{ transform: "scaleY(0)", transformOrigin: "0 100%" }, { transform: "none", transformOrigin: "0 100%" }], { duration: 120, easing });
  }

  function drawList() {
    const points = /** @type {Point[]} */ (list);
    const keys = [...new Set(points.map((p) => p.session ?? ""))].filter(Boolean);
    const times = points.map((p) => p.time).sort();
    const head =
      '<header class="tc-head"><span class="tc-who">' + keys.map((key) => pet(key, { size: 22, running: deps.running(key) })).join("") +
      '<b class="tc-session">' + esc(keys.map(nameOf).join(" · ")) + '</b></span><span class="grow"></span>' +
      '<button class="icon" data-act="close" data-tip="card.close">' + icon("close") + "</button></header>";
    const rows = points
      .map((p) => '<button class="tc-node" data-point="' + esc(p.key) + '">' + glyph(p.type, 14) + "<span>" + esc(named(p)) + '</span><span class="tc-kind">' + esc(kindWord(p)) + "</span></button>")
      .join("");
    el.classList.remove("says");
    el.innerHTML = head + '<p class="tc-span">' + esc(t("tl.points", points.length, when(times[0]), when(times[times.length - 1]))) + '</p><div class="tc-rows"><div class="tc-list">' + rows + "</div></div>";
    place();
  }

  function draw() {
    if (list) return drawList();
    if (!point) return;
    const who = point.session
      ? pet(point.session, { size: 22, running: deps.running(point.session) }) + '<b class="tc-session">' + esc(nameOf(point.session)) + "</b>"
      : '<i class="tc-nosession"></i>';
    const head =
      '<header class="tc-head"><span class="tc-who">' + who + '</span><span class="tc-when">' + esc(when(point.time)) + '</span><span class="grow"></span>' +
      '<button class="icon" data-act="close" data-tip="card.close">' + icon("close") + "</button></header>";
    el.classList.toggle("says", parts.length > 0);
    el.innerHTML = head + (parts.length ? player() : summary());
    const said = /** @type {HTMLElement | null} */ (el.querySelector(".tc-said"));
    if (said && !unfolded.said) said.parentElement?.classList.toggle("over", said.scrollHeight > said.clientHeight + 1);
    if (parts.length) mark();
    place();
  }

  /** @param {PointNode} n @param {string} say */
  function nodeRow(n, say) {
    const inner = glyph(n.type, 14) + "<span>" + esc(deps.node(n.id)?.name ?? n.name) + '</span><span class="tc-kind">' + esc(say) + "</span>";
    return deps.node(n.id) ? '<button class="tc-node" data-node="' + esc(n.id) + '">' + inner + "</button>" : '<div class="tc-node gone">' + inner + "</div>";
  }

  function summary() {
    if (!point) return "";
    const said = detail?.lastMessage
      ? '<div class="tc-said-box' + (unfolded.said ? " open over" : "") + '" data-act="said"><div class="tc-said md">' +
        renderMarkdown(detail.lastMessage).replace(/<a\b[^>]*>/g, "<span>").replace(/<\/a>/g, "</span>") + "</div>" + icon("chevron") + "</div>"
      : "";
    const nodes = point.nodes;
    const rows = nodes.length
      ? '<button class="tc-row' + (unfolded.nodes ? " open" : "") + '" data-act="nodes"><span>' + esc(t("pal.nodes")) + '</span><span class="tc-n">' + nodes.length + "</span>" + icon("chevron") + "</button>" +
        (unfolded.nodes ? '<div class="tc-list">' + nodes.map((n) => nodeRow(n, kindWord(n))).join("") + "</div>" : "")
      : '<div class="tc-list">' + nodeRow(point, kindWord(point)) + "</div>";
    const request = turn?.request ?? null;
    const failed = !asked && request?.delivery.state === "failed" ? request : null;
    const to = asked ? asked.to : request?.to ?? null;
    const who = to ? pet(to, { size: 14, running: deps.running(to) }) : "";
    const state = asked || request?.delivery.state === "sending"
      ? '<p class="tc-asked"><i class="tc-pulse"></i><span>' + esc(to ? t("delivery.sendingTo", nameOf(to)) : t("delivery.sending")) + "</span></p>"
      : '<p class="tc-asked">' + who + "<span>" + esc(to ? t("delivery.deliveredTo", nameOf(to)) : t("delivery.delivered")) + "</span></p>";
    const foot = savedAt || !turn || failed
      ? ""
      : asked || request
        ? state
        : '<button class="tc-explain" data-act="ask">' + esc(t("turn.explain", point.session ? nameOf(point.session) : "")).replace("{face}", point.session ? pet(point.session, { size: 14, running: deps.running(point.session) }) : "") + "</button>";
    const notice = failed && !savedAt
      ? '<div class="tc-failed"><p><b>' + who + esc(t("delivery.failed")) + "</b></p>" +
        '<p class="nc-why">' + notSentLine(/** @type {{reason: string, detail: string}} */ (failed.delivery)) + '</p><div class="nc-resend">' +
        (failed.to && deps.sessions().includes(failed.to) ? '<button class="txt" data-act="ask" data-to="' + esc(failed.to) + '">' + esc(t("delivery.again")) + "</button>" : "") +
        '<button class="txt" data-act="ask-pick">' + esc(t("delivery.another")) + "</button></div></div>"
      : "";
    return (
      said +
      '<div class="tc-rows">' + rows + "</div>" + notice +
      (foot ? '<footer class="tc-foot">' + foot + "</footer>" : "")
    );
  }

  function player() {
    const bars = parts.map((_, i) => '<button class="tc-bar" data-go="' + i + '"><i></i></button>').join("");
    const paras = parts.map((p, i) => '<div class="tc-para md" data-go="' + i + '">' + p.html + "</div>").join("");
    return (
      '<div class="tc-bars">' + bars + "</div>" +
      '<div class="tc-say">' + paras + "</div>" +
      '<footer class="tc-ctl">' +
      '<button class="icon" data-act="prev" data-tip="turn.prev">' + icon("stepBack") + "</button>" +
      '<button class="icon tc-play" data-act="play" data-tip="turn.play"><span class="play">' + icon("play") + '</span><span class="pause">' + icon("pause") + "</span></button>" +
      '<button class="icon" data-act="next" data-tip="turn.next">' + icon("stepForward") + "</button>" +
      '<span class="grow"></span><span class="tc-count"></span></footer>'
    );
  }

  function mark() {
    el.querySelectorAll(".tc-para").forEach((p, i) => {
      p.classList.toggle("now", i === at);
      p.classList.toggle("prev", i === at - 1);
      p.classList.toggle("next", i === at + 1);
    });
    el.querySelectorAll(".tc-bar").forEach((b, i) => {
      b.classList.toggle("done", i < at);
      b.classList.toggle("now", i === at);
    });
    const count = el.querySelector(".tc-count");
    if (count) count.textContent = at + 1 + " / " + parts.length;
    el.classList.toggle("playing", playing);
    const play = /** @type {HTMLElement | null} */ (el.querySelector(".tc-play"));
    if (play) {
      play.dataset.tip = playing ? "turn.pause" : "turn.play";
      play.setAttribute("aria-label", t(play.dataset.tip));
    }
    fill();
  }

  function fill() {
    const bar = /** @type {HTMLElement | null} */ (el.querySelector(".tc-bar.now i"));
    if (bar) bar.style.transform = "scaleX(" + (playing || elapsed ? Math.min(1, elapsed / parts[at].ms) : 0) + ")";
  }

  /** @param {number} i @param {{play?: boolean}} [how] */
  function go(i, { play = playing } = {}) {
    if (!parts.length) return;
    at = Math.max(0, Math.min(parts.length - 1, i));
    elapsed = 0;
    playing = play;
    mark();
    const now = /** @type {HTMLElement | null} */ (el.querySelector(".tc-para.now"));
    const say = el.querySelector(".tc-say");
    if (now && say && !reduced.matches) {
      sliding++;
      say.classList.add("sliding");
      const done = () => --sliding || say.classList.remove("sliding");
      now.animate([{ opacity: 0, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" }).finished.then(done, done);
    }
    place();
    deps.light(parts[at].ids.length ? parts[at].ids : null);
    if (playing) run();
  }

  function run() {
    cancelAnimationFrame(raf);
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }

  /** @param {number} now */
  function tick(now) {
    if (!playing) return;
    elapsed += now - last;
    last = now;
    fill();
    if (elapsed < parts[at].ms) {
      raf = requestAnimationFrame(tick);
      return;
    }
    if (at < parts.length - 1) return go(at + 1);
    playing = false;
    elapsed = parts[at].ms;
    mark();
    deps.light(null);
  }

  function pause() {
    playing = false;
    cancelAnimationFrame(raf);
    if (!el.hidden) mark();
  }

  function toggle() {
    if (!parts.length) return;
    if (playing) return pause();
    if (at === parts.length - 1 && elapsed >= parts[at].ms) return go(0, { play: true });
    playing = true;
    mark();
    run();
  }

  function place() {
    if (!point || el.hidden) return;
    const bead = deps.beadRect(point.key);
    const w = el.offsetWidth;
    if (bead) aimX = bead.left + bead.width / 2;
    const left = Math.max(12, Math.min(innerWidth - 12 - w, (Number.isNaN(aimX) ? innerWidth : aimX) - w / 2));
    el.style.left = left + "px";
    const above = innerHeight - deps.floor() + 10;
    el.style.bottom = above + "px";
    el.style.maxHeight = Math.max(120, innerHeight - above - deps.ceiling() - 12) + "px";
    const x = bead ? bead.left + bead.width / 2 : NaN;
    const foot = innerHeight - above;
    lead.hidden = !bead;
    lead.style.left = x + "px";
    lead.style.top = foot + "px";
    lead.style.height = Math.max(0, (bead ? bead.top + bead.height / 2 : foot) - foot) + "px";
  }
  addEventListener("resize", place);

  function hide() {
    if (el.hidden) return false;
    pause();
    el.hidden = lead.hidden = true;
    point = null;
    list = null;
    aimX = NaN;
    turn = null;
    detail = null;
    parts = [];
    loading = "";
    deps.closed();
    return true;
  }

  el.addEventListener("click", async (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const row = /** @type {HTMLElement | null} */ (target.closest("[data-point]"));
    if (row?.dataset.point) return deps.pick(row.dataset.point);
    const ref = /** @type {HTMLElement | null} */ (target.closest("[data-node]"));
    if (ref?.dataset.node) {
      pause();
      return deps.fly(ref.dataset.node);
    }
    const act = /** @type {HTMLElement | null} */ (target.closest("[data-act]"))?.dataset.act;
    if (act === "close") return hide();
    if (act === "said" && (getSelection()?.isCollapsed === false || !target.closest(".tc-said-box.over"))) return;
    if (act === "said" || act === "nodes") {
      unfolded[act] = !unfolded[act];
      return draw();
    }
    if (act === "prev") return go(at - 1);
    if (act === "next") return go(at + 1);
    if (act === "play") return toggle();
    if (act === "ask-pick" && turn) {
      const button = /** @type {HTMLElement} */ (target.closest("[data-act]"));
      const id = turn.id;
      return pickSession(button.getBoundingClientRect(), turn.request?.to ?? null, (key) => void ask(id, key));
    }
    if (act === "ask" && turn) return ask(turn.id, /** @type {HTMLElement | null} */ (target.closest("[data-to]"))?.dataset.to);
    const to = /** @type {HTMLElement | null} */ (target.closest("[data-go]"));
    if (to && !to.classList.contains("now")) go(Number(to.dataset.go));
  });
  /** @param {string} id @param {string} [to] */
  async function ask(id, to) {
    asked = { to: to ?? point?.session ?? null };
    draw();
    await deps.ask(id, to).catch(() => {
      asked = null;
      draw();
    });
  }
  el.addEventListener("pointerover", (e) => {
    const ref = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-node]"));
    deps.ping(ref?.dataset.node ?? null);
  });
  el.addEventListener("pointerleave", () => deps.ping(null));

  return {
    show,
    showList,
    update,
    relabel: draw,
    hide,
    place,
    toggle,
    step: (/** @type {number} */ by) => go(at + by),
    turn: () => turn?.id ?? null,
    point: () => (list ? null : point?.key ?? null),
    listing: () => !!list,
    says: () => !el.hidden && parts.length > 0,
    rect: () => (el.hidden ? null : el.getBoundingClientRect()),
  };
}
