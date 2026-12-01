
import { getJson } from "./api.js";
import { t } from "./i18n.js";
import { escapeHtml as esc } from "./markdown.js";
import { icon } from "./icons.js";
import { glyph } from "./glyph.js";

/**
 * @typedef {import("./tree.js").Tree} Tree
 * @typedef {import("./tree.js").TNode} TNode
 * @typedef {{id: string, group: string, label: string, icon?: string, keys?: string[], words?: string,
 *   checked?: boolean, count?: number, run: () => void}} Command
 * @typedef {{html: string, run: () => void, node?: boolean}} Row
 */

const CHECK = '<span class="pal-check">' + icon("check") + "</span>";

/**
 * @param {{tree: () => Tree, pick: (id: string) => void, commands: () => Command[],
 *   found?: (ids: Set<string> | null, q: string) => void, left?: (picked: boolean) => void}} deps
 */
export function createPalette(deps) {
  const el = document.createElement("section");
  el.className = "palette";
  el.hidden = true;
  el.innerHTML =
    '<div class="pal-head">' + icon("search") +
    '<input type="search" spellcheck="false" autocomplete="off"><kbd>Esc</kbd></div>' +
    '<div class="pal-list"></div><div class="pal-foot"></div>';
  const scrim = document.createElement("div");
  scrim.className = "pal-scrim";
  scrim.hidden = true;
  document.body.append(scrim, el);
  const input = /** @type {HTMLInputElement} */ (el.querySelector("input"));
  const list = /** @type {HTMLElement} */ (el.querySelector(".pal-list"));
  const foot = /** @type {HTMLElement} */ (el.querySelector(".pal-foot"));
  /** @type {Row[]} */
  let rows = [];
  let active = 0;
  let timer = 0;
  let asked = "";

  function open() {
    input.placeholder = t("pal.placeholder");
    foot.innerHTML =
      "<span><kbd>↑</kbd><kbd>↓</kbd>" + esc(t("pal.move")) + "</span><span><kbd>Enter</kbd>" + esc(t("pal.run")) + "</span>";
    if (el.hidden) {
      el.hidden = false;
      scrim.hidden = false;
      input.value = "";
      el.animate(
        [{ opacity: 0, transform: "translateX(-50%) translateY(-4px) scale(0.985)" }, { opacity: 1, transform: "translateX(-50%)" }],
        { duration: 120, easing: "cubic-bezier(.2,.8,.2,1)" },
      );
    }
    input.focus();
    input.select();
    update();
  }

  /** @param {boolean} [picked] */
  function close(picked = false) {
    if (el.hidden) return false;
    el.hidden = true;
    scrim.hidden = true;
    clearTimeout(timer);
    input.blur();
    deps.left?.(picked);
    return true;
  }

  function update() {
    const q = input.value.trim().toLowerCase();
    clearTimeout(timer);
    const commands = deps.commands();
    if (!q) {
      deps.found?.(null, "");
      return draw(groups(commands.map(commandRow)));
    }
    const has = matcher(q);
    const allFiles = pathish(q) ? findFiles(q) : [];
    const allNodes = findNodes(q, has);
    const found = new Set([...allFiles.map((f) => f.node.id), ...allNodes.map((n) => n.id)]);
    deps.found?.(found, input.value.trim());
    const files = allFiles.slice(0, 8);
    const nodes = allNodes.slice(0, 7);
    const matched = commands.filter((c) => has(c.label.toLowerCase()) || has((c.words ?? "").toLowerCase()) || has(c.group.toLowerCase()));
    /** @type {{title: string, rows: Row[]}[]} */
    const out = [];
    if (files.length) out.push(filesPart(files));
    if (nodes.length) out.push({ title: t("pal.nodes"), rows: nodes.map((n) => nodeRow(n)) });
    if (matched.length) out.push({ title: t("pal.commands"), rows: matched.map(commandRow) });
    draw(out);
    timer = window.setTimeout(() => body(q, files, nodes, matched, found), 140);
  }

  /** @param {string} q */
  function findFiles(q) {
    const want = clean(q);
    /** @type {{node: TNode, path: string, rank: number}[]} */
    const found = [];
    for (const node of deps.tree().byId.values()) {
      const m = node.meta;
      /** @type {{path: string, rank: number} | null} */
      let best = null;
      for (const path of m.files) {
        const rank = cover(clean(path), want);
        if (rank >= 0 && (!best || rank < best.rank)) best = { path, rank };
      }
      if (best) found.push({ node, ...best });
    }
    found.sort((a, b) => a.rank - b.rank || a.node.depth - b.node.depth);
    return found;
  }

  /** @param {{node: TNode, path: string}[]} files */
  function filesPart(files) {
    return { title: t("pal.files"), rows: files.map((f) => nodeRow(f.node, f.path, true)) };
  }

  /** @param {string} q @param {(text: string) => boolean} has */
  function findNodes(q, has) {
    const scored = [];
    for (const node of deps.tree().byId.values()) {
      const m = node.meta;
      const name = m.name.toLowerCase();
      const score = name === q ? 0 : name.startsWith(q) ? 1 : has(name) ? 2
        : has((m.opening ?? "").toLowerCase()) ? 3 : -1;
      if (score >= 0) scored.push({ node, score });
    }
    scored.sort((a, b) => a.score - b.score || a.node.depth - b.node.depth);
    return scored.map((s) => s.node);
  }

  /** @param {string} q @param {{node: TNode, path: string}[]} files @param {TNode[]} nodes @param {Command[]} matched @param {Set<string>} found */
  async function body(q, files, nodes, matched, found) {
    asked = q;
    /** @type {{id: string, snippet: string}[]} */
    let hits = [];
    try {
      hits = await getJson("api/search?q=" + encodeURIComponent(q));
    } catch {}
    if (asked !== q || el.hidden) return;
    const shown = new Set([...files.map((f) => f.node.id), ...nodes.map((n) => n.id)]);
    const has = matcher(q);
    const tree = deps.tree();
    const inText = hits.filter((h) => tree.byId.has(h.id) && has(h.snippet.toLowerCase()));
    if (inText.some((h) => !found.has(h.id))) deps.found?.(new Set([...found, ...inText.map((h) => h.id)]), input.value.trim());
    const extra = inText.filter((h) => !shown.has(h.id)).slice(0, 6);
    if (!extra.length) return;
    const keep = rows[active];
    const out = [];
    if (files.length) out.push(filesPart(files));
    if (nodes.length) out.push({ title: t("pal.nodes"), rows: nodes.map((n) => nodeRow(n)) });
    out.push({ title: t("pal.body"), rows: extra.map((h) => nodeRow(/** @type {TNode} */ (tree.byId.get(h.id)), h.snippet)) });
    if (matched.length) out.push({ title: t("pal.commands"), rows: matched.map(commandRow) });
    draw(out, keep);
  }

  /** @param {TNode} node @param {string} [sub] @param {boolean} [path] @returns {Row} */
  function nodeRow(node, sub = node.meta.opening ?? "", path = false) {
    return {
      html: '<span class="pal-icon">' + glyph(node.type, 16) + '</span><span class="pal-name">' + esc(node.meta.name) + '</span><span class="pal-sub' + (path ? " path" : "") + '">' + esc(sub) + "</span>",
      run: () => deps.pick(node.id),
      node: true,
    };
  }

  /** @param {Command} c @returns {Row & {group: string}} */
  function commandRow(c) {
    const keys = c.keys?.length ? '<span class="pal-keys">' + c.keys.map((k) => "<kbd>" + esc(k) + "</kbd>").join("") + "</span>" : "";
    return {
      group: c.group,
      html: '<span class="pal-icon">' + (c.icon ?? "") + '</span><span class="pal-name">' + esc(c.label) + (c.count ? '<span class="badge">' + c.count + "</span>" : "") + '</span><span class="pal-sub"></span>' + (c.checked ? CHECK : "") + keys,
      run: c.run,
    };
  }

  /** @param {(Row & {group: string})[]} all */
  function groups(all) {
    /** @type {{title: string, rows: Row[]}[]} */
    const out = [];
    for (const row of all) {
      const last = out[out.length - 1];
      if (last && last.title === row.group) last.rows.push(row);
      else out.push({ title: row.group, rows: [row] });
    }
    return out;
  }

  /** @param {{title: string, rows: Row[]}[]} parts @param {Row} [keep] */
  function draw(parts, keep) {
    rows = parts.flatMap((p) => p.rows);
    active = keep ? Math.max(0, rows.indexOf(keep)) : 0;
    let i = 0;
    list.innerHTML = rows.length
      ? parts
          .map(
            (p) =>
              '<div class="pal-group">' + esc(p.title) + "</div>" +
              p.rows.map((r) => '<div class="pal-row' + (i === active ? " on" : "") + '" data-i="' + i++ + '">' + r.html + "</div>").join(""),
          )
          .join("")
      : '<p class="pal-empty">' + esc(t("pal.none")) + "</p>";
    list.scrollTop = 0;
  }

  /** @param {number} i */
  function choose(i) {
    active = i;
    for (const row of list.querySelectorAll(".pal-row")) row.classList.toggle("on", Number(/** @type {HTMLElement} */ (row).dataset.i) === i);
    list.querySelector(".pal-row.on")?.scrollIntoView({ block: "nearest" });
  }

  /** @param {number} i */
  function run(i) {
    const row = rows[i];
    if (!row) return;
    close(!!row.node);
    row.run();
  }

  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) choose((active + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  list.addEventListener("pointermove", (e) => {
    const row = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest(".pal-row"));
    if (row && Number(row.dataset.i) !== active) choose(Number(row.dataset.i));
  });
  list.addEventListener("click", (e) => {
    const row = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest(".pal-row"));
    if (row) run(Number(row.dataset.i));
  });
  document.addEventListener("pointerdown", (e) => {
    if (!el.hidden && !el.contains(/** @type {Node} */ (e.target))) close();
  });

  return { open, close, isOpen: () => !el.hidden };
}

/** @param {string} q */
function pathish(q) {
  return /[\\/]/.test(q) || /\.[a-z][a-z0-9]{0,7}$/i.test(q) || /^\.[a-z]/i.test(q);
}

/** @param {string} p */
function clean(p) {
  return p.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").toLowerCase();
}

/** @param {string} path @param {string} want */
function cover(path, want) {
  if (path === want) return 0;
  if (want.startsWith(path + "/") || want.endsWith("/" + path) || want.includes("/" + path + "/")) return 1000 - path.length;
  if (path.includes("*") && new RegExp("(^|/)" + path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*") + "$").test(want)) return 1000 - path.length;
  if (("/" + path).includes("/" + want)) return 2000 + path.length;
  if (path.includes(want)) return 3000 + path.length;
  return -1;
}

/** @param {string} q */
function matcher(q) {
  if (!/^[\x20-\x7e]+$/.test(q)) return (/** @type {string} */ text) => text.includes(q);
  const start = new RegExp("(^|[^a-z0-9])" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return (/** @type {string} */ text) => start.test(text);
}
