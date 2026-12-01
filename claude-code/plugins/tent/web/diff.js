
import { renderBlocks } from "./markdown.js";

const ADD = "";
const ADD_END = "";
const DEL = "";
const DEL_END = "";

const TOKEN = /[⺀-鿿豈-﫿＀-￯　-〿]|[\p{L}\p{N}_]+|\s+|[^]/gu;

const LIMIT = 1200;

const LEAD = /^(\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s?)*)/;

const FRAME = /^\s*(```|~~~|\|?\s*:?-{3,}|[-*_]{3,}\s*$)/;

/**
 * @template T
 * @param {T[]} a @param {T[]} b
 * @returns {{op: "=" | "-" | "+", items: T[]}[]}
 */
export function editRuns(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const A = a.slice(start, endA);
  const B = b.slice(start, endB);
  const n = A.length;
  const m = B.length;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  /** @type {Int32Array[]} */
  const trace = [];
  let found = n === 0 && m === 0;
  const most = Math.min(max, LIMIT);
  for (let d = 0; d <= most && !found; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  /** @type {("=" | "-" | "+")[]} */
  const ops = [];
  let x = n;
  let y = m;
  if (!found) {
    for (let j = 0; j < m; j++) ops.push("+");
    for (let i = 0; i < n; i++) ops.push("-");
    x = y = 0;
  }
  for (let d = trace.length - 1; found && d >= 0 && (x > 0 || y > 0); d--) {
    const t = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && t[off + k - 1] < t[off + k + 1]);
    const pk = down ? k + 1 : k - 1;
    const px = t[off + pk];
    const py = px - pk;
    while (x > px && y > py) {
      ops.push("=");
      x--;
      y--;
    }
    if (d > 0) ops.push(down ? "+" : "-");
    x = px;
    y = py;
  }
  while (x > 0 && y > 0) {
    ops.push("=");
    x--;
    y--;
  }
  ops.reverse();
  /** @type {{op: "=" | "-" | "+", items: T[]}[]} */
  const runs = [];
  const push = (/** @type {"=" | "-" | "+"} */ op, /** @type {T} */ item) => {
    const last = runs[runs.length - 1];
    if (last && last.op === op) last.items.push(item);
    else runs.push({ op, items: [item] });
  };
  for (let i = 0; i < start; i++) push("=", a[i]);
  let i = 0;
  let j = 0;
  for (const op of ops) {
    if (op === "=") push("=", A[i++]), j++;
    else if (op === "-") push("-", A[i++]);
    else push("+", B[j++]);
  }
  for (let e = endA; e < a.length; e++) push("=", a[e]);
  return runs;
}

/** @param {string} text */
const tokens = (text) => text.match(TOKEN) ?? [];

/** @param {string} before @param {string} after */
function inlineMarks(before, after) {
  let out = "";
  for (const run of editRuns(tokens(before), tokens(after))) {
    const text = run.items.join("");
    if (run.op === "=") out += text;
    else if (run.op === "+") out += ADD + text + ADD_END;
    else if (text.trim()) out += DEL + text + DEL_END;
  }
  return out;
}

/** @param {string} before @param {string} after */
export function mergeText(before, after) {
  const out = [];
  const runs = editRuns(before.split("\n"), after.split("\n"));
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    if (run.op === "=") {
      out.push(...run.items);
      continue;
    }
    const removed = run.op === "-" ? run.items : [];
    const added = run.op === "+" ? run.items : runs[r + 1]?.op === "+" ? runs[++r].items : [];
    const pairs = Math.min(removed.length, added.length);
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      const old = i < removed.length ? removed[i] : null;
      const now = i < added.length ? added[i] : null;
      if (now !== null && FRAME.test(now)) {
        out.push(now);
        continue;
      }
      if (now === null) {
        if (old && old.trim() && !FRAME.test(old)) {
          const lead = (old.match(LEAD) ?? [""])[0];
          out.push(lead + DEL + old.slice(lead.length) + DEL_END);
        }
        continue;
      }
      const lead = (now.match(LEAD) ?? [""])[0];
      if (old === null || i >= pairs || !now.trim()) {
        out.push(now.trim() ? lead + ADD + now.slice(lead.length) + ADD_END : now);
        continue;
      }
      const oldLead = (old.match(LEAD) ?? [""])[0];
      out.push(lead + inlineMarks(old.slice(oldLead.length), now.slice(lead.length)));
    }
  }
  return out.join("\n");
}

/** @param {string} before @param {string} after */
export function renderDiff(before, after) {
  return renderBlocks(mergeText(before, after));
}

/** @param {string} before @param {string} after @param {(s: string) => string} esc */
export function inlineDiff(before, after, esc) {
  let out = "";
  for (const run of editRuns(tokens(before), tokens(after))) {
    const text = esc(run.items.join(""));
    if (run.op === "=") out += text;
    else if (run.op === "+") out += '<ins class="df">' + text + "</ins>";
    else if (text.trim()) out += '<del class="df">' + text + "</del>";
  }
  return out;
}

/** @param {HTMLElement} root */
export function markRuns(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  /** @type {Text[]} */
  const texts = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(/** @type {Text} */ (n));
  /** @type {"ins" | "del" | null} */
  let open = null;
  for (const text of texts) {
    const data = text.data;
    if (!open && !/[-]/.test(data)) continue;
    const frag = document.createDocumentFragment();
    let buf = "";
    const flush = () => {
      if (!buf) return;
      if (open) {
        const el = document.createElement(open);
        el.className = "df";
        el.textContent = buf;
        frag.append(el);
      } else frag.append(buf);
      buf = "";
    };
    for (const ch of data) {
      if (ch === ADD || ch === DEL) {
        flush();
        open = ch === ADD ? "ins" : "del";
      } else if (ch === ADD_END || ch === DEL_END) {
        flush();
        open = null;
      } else buf += ch;
    }
    flush();
    text.replaceWith(frag);
  }
}
