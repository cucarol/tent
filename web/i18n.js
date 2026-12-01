
import { helpRowsZh, wordsZh } from "./i18n-zh.js";

export const LANGUAGES = /** @type {const} */ ({ auto: "Auto", en: "English", "zh-CN": "中文" });
/** @typedef {keyof typeof LANGUAGES} LanguagePreference */

/** @returns {LanguagePreference} */
function readLanguagePreference() {
  try {
    const saved = localStorage.getItem("tent.language");
    if (saved === "en" || saved === "zh-CN") return saved;
  } catch {}
  return "auto";
}

let preference = readLanguagePreference();
export const languagePreference = () => preference;
export const language = () => preference === "auto" ? (/^zh/i.test(navigator.language) ? "zh-CN" : "en") : preference;

/** @param {LanguagePreference} next */
export function setLanguagePreference(next) {
  preference = next;
  try {
    if (next === "auto") localStorage.removeItem("tent.language");
    else localStorage.setItem("tent.language", next);
  } catch {}
}

/** @type {Map<string, Intl.DateTimeFormat>} */
const dateFormats = new Map();

/** @param {Date} at @param {Intl.DateTimeFormatOptions} options */
export function dateText(at, options) {
  const locale = language();
  const browser = navigator.language;
  const key = locale + "|" + browser + "|" + JSON.stringify(options);
  let format = dateFormats.get(key);
  if (!format) {
    const { hourCycle } = new Intl.DateTimeFormat(browser, { hour: "numeric" }).resolvedOptions();
    format = new Intl.DateTimeFormat(locale, { ...options, hourCycle });
    dateFormats.set(key, format);
  }
  return format.format(at);
}

const words = {
  "aria.view": "View",
  "aria.types": "Types",
  "aria.tools": "Tools",
  "aria.chooseStroke": "Stroke",
  "aria.chooseShape": "Shape",
  "aria.toolOptions": "Tool options",
  "aria.status": "Status bar",
  "menu.altClick": "Alt-click",
  "type.goal": "Goal",
  "type.prompt": "Prompt",
  "type.output": "Output",
  "pn.prompts": "Prompts",
  "pn.outputs": "Outputs",
  "pn.goals": "Goals",
  "turn.explain": (name) => "{face} Ask " + name + " to walk through this turn",
  "lit.dim": "Dim others",
  "lit.only": "Show only highlighted",
  "lit.clear": "Clear highlight",
  "shown.tip": (name, n, when) => name + " wants you to look at these " + n + " · " + when,
  "lit.pick": (n) => (n === 1 ? "Showing only this Node" : "Showing only these " + n),
  "turn.prev": "Previous paragraph",
  "turn.next": "Next paragraph",
  "turn.play": "Play the walkthrough",
  "turn.pause": "Pause",
  "card.close": "Close",
  "card.edit": "Open in editor",
  "card.limitsOwn": "Its own",
  "card.limitsOn": (name) => "From “" + name + "”",
  "card.files": "Files",
  "card.versions": "Versions",
  "card.missing": "Node not found",
  "file.tab": "Open in new tab",
  "file.full": "Full screen",
  "file.unfull": "Exit full screen",
  "file.system": "Open in default app",
  "file.folder": "Show in folder",
  "file.count": (n) => (n === 1 ? "1 file" : n + " files"),
  "ws.saved": (/** @type {Date} */ at) =>
    "Saved " + dateText(at, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
  "file.missing": "Not found",
  "change.created": "added",
  "change.edited": "changed",
  "change.moved": "moved",
  "change.renamed": "renamed",
  "change.deleted": "deleted",
  "session.running": "Running",
  "session.stopped": "Not running",
  "session.turns": "Turns",
  "session.more": "More sessions",
  "session.look": "Change look",
  "session.remove": "Remove",
  "session.removeFailed": (why) => "Couldn't remove: " + why,
  "delivery.sending": "Sending",
  "delivery.sendingTo": (name) => "Sending to " + name,
  "delivery.delivered": "Delivered",
  "delivery.deliveredTo": (name) => "Delivered · " + name,
  "delivery.failed": "Not delivered",
  "delivery.another": "Send to another session",
  "delivery.again": "Send again",
  "delivery.why.no-session": "No such session",
  "delivery.why.claude-missing": "Claude Code is not installed",
  "delivery.why.claude-signed-out": "Claude Code is not signed in",
  "delivery.why.no-dsh": "DeepSeek Harness is not running",
  "delivery.why.no-inbox": "The session cannot receive messages now",
  "delivery.why.stopped": "Tent stopped before sending",
  "delivery.why.no-recipient": "No session to send it to",
  "delivery.why.other": "Could not be sent",
  "ago.now": "just now",
  "ago.min": (n) => n + " min ago",
  "ago.hour": (n) => n + " h ago",
  "ago.day": (n) => (n === 1 ? "1 day ago" : n + " days ago"),
  "pn.workspace": "Workspace",
  "time.now": "Now",
  "tl.more": (n) => "and " + n + " more",
  "tl.points": (n, from, to) => n + " changes, " + from + " to " + to,
  "pt.add": "Added",
  "pt.edit": "Changed",
  "pt.edits": (n) => "Changed " + n + " times",
  "pt.delete": "Deleted",
  "pt.bulk": (name, n) => name + " + " + n + " Nodes",
  "pt.nodes": (n) => n + " Nodes",
  "pt.last": "Last message",
  "time.axis": "Timeline",
  "time.play": "Replay this stretch",
  "time.pause": "Pause",
  "time.still": "No changes in range",
  "time.back": "Back to now",
  "time.goto": (when) => "Go back to " + when,
  "time.viewing": (when) => "Graph at " + when,
  "time.section": "Drag to move, drag an edge to resize, double-click to see it all",
  "time.zoom": "Zoom",
  "time.seen": "Last visit",
  "time.created": (n) => n + " created",
  "time.changed": (n) => n + " changed",
  "time.deleted": (n) => n + " deleted",
  fresh: "Changed since last visit",
  "ctl.find": "Search",
  "ctl.undo": "Undo",
  "ctl.redo": "Redo",
  "ctl.fit": "Zoom to fit",
  "ctl.in": "Zoom in",
  "ctl.out": "Zoom out",
  "ctl.help": "Help",
  "ctl.save": "Save as file",
  "save.failed": (/** @type {string} */ why) => "Couldn't save: " + why,
  "pal.pause": "Pause",
  "ctl.actual": "Zoom to 100%",
  "pal.placeholder": "Search Nodes, files and commands",
  "pal.move": "Navigate",
  "pal.run": "Run",
  "pal.nodes": "Nodes",
  "pal.commands": "Commands",
  "pal.body": "In text",
  "pal.files": "Nodes with this file",
  "pal.none": "No results",
  "pal.g.node": "Selected Node",
  "pal.g.map": "Canvas",
  "pal.g.time": "Time",
  "pal.g.look": "Appearance",
  "pal.g.lit": "Highlight",
  "pal.g.help": "Help",
  "pal.comment": "Add comment",
  "pal.grid": "Show grid",
  "pal.stepBack": "Step back",
  "pal.stepForward": "Step forward",
  "pal.theme.light": "Light",
  "pal.theme.dark": "Dark",
  "pal.theme.system": "System",
  "help.filter": "Search help",
  "help.fit": "Zoom to fit",
  "help.focus": "Zoom to selection",
  "pal.branch": "Select branch",
  "map.pin": "Pin Prompts",
  "map.unpin": "Unpin Prompts",
  "map.fold": "Collapse branch",
  "map.unfold": (n) => "Expand branch (" + n + " Nodes)",
  "help.all": "Select all",
  "pal.resetOrder": "Reset order",
  "pick.count": (n) => (n === 1 ? "1 Node" : n + " Nodes"),
  "pick.clear": "Clear selection",
  "pal.g.picked": "Selected Nodes",
  "help.chain": "Show Prompts in effect",
  "help.prompts": "Show or hide Prompts",
  "help.fold": "Collapse or expand branch",
  "help.play": "Play",
  "help.now": "Back to now",
  "chain.on": (name, n) => (n === 1 ? "1 Prompt" : (n || "No") + " Prompts") + " in effect for “" + name + "”",
  "chain.off": "Hide",
  "chain.show": "Show on canvas",
  "review.none": "No changes since last visit",
  "comment.add": "Comment",
  "comment.on": (name) => "Comment on “" + name + "”",
  "comment.onMany": (n) => "Comment on " + n + " Nodes",
  "comment.nodes": (n) => n + " Nodes",
  "comment.cancel": "Discard",
  "comment.whole": "Whole Node",
  "comment.picture": "A screenshot of this area is attached",
  "comment.point": (name) => name + " · point",
  "comment.area": (name) => name + " · area",
  "comment.at": (name, time) => name + " · " + time,
  "comment.line": (name, n) => name + " · line " + n,
  "comment.page": (name, n) => name + " · page " + n,
  "comment.pageWord": "Page",
  "menu.cut": "Cut",
  "menu.copy": "Copy",
  "menu.paste": "Paste",
  "draw.ask": "Make it a Goal",
  "draw.askText": (text) => "Make this a Goal here: " + text,
  "comment.pics": "Images up to 5 MB, PNG or JPEG",
  "comment.lines": (name, first, last) => name + " · lines " + first + "–" + last,
  "comment.placeholder": "What should the Agent change?",
  "comment.to": "To",
  "comment.addOne": "Add",
  "comment.sendNow": "Submit",
  "held.count": (n) => (n === 1 ? "1 comment to submit" : n + " comments to submit"),
  "held.sent": "Submitted",
  "held.lost": (n) => n + " not submitted",
  "comment.send": "Submit",
  "comment.sent": "Comment submitted",
  "comment.failed": (why) => "Couldn't submit comments: " + why,
  "comment.withdraw": "Withdraw",
  "comment.withdrawFailed": (why) => "Couldn't withdraw comment: " + why,
  "comment.toSession": (name) => "To " + name,
  "comment.marks": (n) => (n === 1 ? "1 comment" : n + " comments") + " not delivered yet",
  "comment.handled": "Handled",
  "comment.handledTip": "Handled · See changes since",
  "comment.since": "See changes since",
  "comment.dismiss": "Dismiss",
  hollow: "No Output",
  "pn.at": (when) => "As of " + when,
  "pn.history": "History",
  "pn.copy": "Copy path",
  "pn.copied": "Copied",
  "pn.problem": "File has a problem. Showing last good version.",
  "pn.deleted": "Deleted. Showing last version.",
  "pn.notYet": "Not in the graph at this moment",
  "pn.noVersions": "No history",
  "pn.scope": "Applies to",
  "pn.diff": "Changes",
  "pn.clean": "Text",
  "pn.new": "New since last visit",
  "pn.sinceSeen": (when) => "Since last visit (" + when + ")",
  "pn.sincePrev": "Since previous version",
  "pn.sinceComment": (when) => "Since your comment (" + when + ")",
  "pn.f.name": "Name",
  "pn.f.type": "Type",
  "pn.f.files": "Files",
  "pal.diff": "Show or hide changes",
  "pal.seen": "Go to last visit",
  "pal.seenAll": "Mark all as seen",
  "pal.g.filter": "Filter",
  "flt.hollow": "Goals without Output",
  "flt.changes": "Changed since last visit",
  "flt.comments": "Comments not delivered yet",
  "flt.problems": "Nodes with problems",
  "flt.empty": "No matches",
  "flt.done": (n) => n + " of " + n,
  "pal.open": "Open",
  "pal.close": "Close",
  "pal.walk": "Next highlighted Node",
  "draw.select": "Select",
  "draw.hand": "Hand",
  "draw.pen": "Pen",
  "draw.brush": "Brush",
  "draw.dashed": "Dashed",
  "draw.text": "Text",
  "draw.delete": "Delete selected drawings",
  "draw.duplicate": "Duplicate",
  "draw.remove": "Delete",
  "draw.ink": "Ink",
  "draw.orange": "Orange",
  "draw.blue": "Blue",
  "draw.highlighter": "Highlighter",
  "draw.arrow": "Arrow",
  "draw.rectangle": "Rectangle",
  "draw.ellipse": "Ellipse",
  "draw.triangle": "Triangle",
  "draw.diamond": "Diamond",
  "draw.eraser": "Eraser",
  "draw.thin": "Thin",
  "draw.regular": "Regular",
  "draw.bold": "Bold",
  "draw.hide": "Hide drawings",
  "draw.show": "Show drawings",
  "pal.g.draw": "Drawing",
  "ink.loadFailed": "Couldn't load drawings. Drawing is off to protect them.",
  "ink.saveFailed": "Drawings not saved. Retrying; keep this page open.",
  "ink.saved": "Drawings saved",
};

/** @param {string} key @param {...any} args @returns {string} */
export function t(key, ...args) {
  const value = (language() === "zh-CN" ? /** @type {any} */ (wordsZh)[key] : undefined) ?? /** @type {any} */ (words)[key] ?? key;
  return typeof value === "function" ? value(...args) : value;
}

export function translate(root = document) {
  if (root === document) document.documentElement.lang = language();
  for (const el of root.querySelectorAll("[data-t]")) el.textContent = t(/** @type {HTMLElement} */ (el).dataset.t ?? "");
  for (const el of root.querySelectorAll("[data-t-title]")) {
    const e = /** @type {HTMLElement} */ (el);
    e.title = t(e.dataset.tTitle ?? "");
    e.setAttribute("aria-label", e.title);
  }
  for (const el of root.querySelectorAll("[data-t-placeholder]")) {
    const text = t(/** @type {HTMLElement} */ (el).dataset.tPlaceholder ?? "");
    el.setAttribute("placeholder", text);
    el.setAttribute("aria-label", text);
  }
}

/** @type {[string, [string, string, string][]][]} */
const helpRowsEn = [
  [
    "View",
    [
      ["pan", "Pan", "Middle-drag · Wheel · `Space` drag"],
      ["zoom", "Zoom", "`Ctrl` wheel · Pinch · `+` `−`"],
      ["fit", "Zoom to fit", "`Shift 1`"],
      ["focus", "Zoom to selection", "`Shift 2`"],
      ["actual", "Zoom to 100%", "`Shift 0`"],
      ["find", "Search", "`/` · `Ctrl K`"],
      ["types", "Show one type", "`1` `2` `3`"],
      ["esc", "Back out one step", "`Esc`"],
    ],
  ],
  [
    "Nodes",
    [
      ["add", "Add to selection", "`Shift` click"],
      ["box", "Box select", "Drag on empty canvas"],
      ["branch", "Select a Goal's branch", "`Alt` click"],
      ["all", "Select all", "`Ctrl A`"],
      ["open", "Open or close", "Double-click · `Enter`"],
      ["walk", "Move along the tree", "`←` `→` `↑` `↓`"],
      ["fold", "Collapse or expand branch", "`F`"],
      ["prompts", "Show or hide all Prompts", "`Shift P`"],
      ["chain", "Show Prompts in effect", "`C`"],
    ],
  ],
  [
    "Comments",
    [
      ["comment", "Comment on the selection", "`A`"],
      ["passage", "Comment on a passage", "Select text, then `A`"],
      ["put", "Add and start the next comment", "`Enter`"],
      ["send", "Submit all comments", "`Ctrl Enter`"],
    ],
  ],
  [
    "Drawing",
    [
      ["tools", "Select · Hand · Pen · Text", "`V` `H` `P` `T`"],
      ["kinds", "Pen · Arrow · Shape · Eraser", "`P` `L` `S` `E`"],
      ["choose", "Next stroke or shape", "Press its key again"],
      ["straighten", "Straighten a stroke", "Hold still at the end"],
      ["level", "Draw straight · Snap to 15° · Equal sides", "`Shift` drag"],
      ["bend", "Bend an arrow or line", "Drag its middle dot · Double-click it to straighten"],
      ["resize", "Keep proportions", "`Shift` drag a corner"],
      ["words", "Edit text", "Double-click"],
      ["clip", "Copy · Cut · Paste", "`Ctrl C` `Ctrl X` `Ctrl V`"],
      ["duplicate", "Duplicate", "`Ctrl D` · `Alt` drag"],
      ["nudge", "Nudge", "Arrow keys · `Shift` arrow keys"],
      ["delete", "Delete", "`Delete`"],
      ["hide", "Hide or show drawings", "`Shift H`"],
      ["undo", "Undo · Redo", "`Ctrl Z` · `Ctrl Shift Z`"],
    ],
  ],
  [
    "Time",
    [
      ["step", "Step back or forward", "`,` `.`"],
      ["play", "Play", "`K`"],
      ["now", "Back to now", "`End`"],
      ["slide", "Move the range", "Wheel on the timeline · Drag the range"],
      ["span", "Widen or narrow the range", "`Ctrl` wheel on the timeline · Pinch"],
      ["whole", "Show all history", "Double-click the range"],
      ["fresh", "Next or previous change since last visit", "`N` · `Shift N`"],
      ["lit", "Dim others, or show only highlighted", "`O`"],
    ],
  ],
];

export const helpRows = () => language() === "zh-CN" ? helpRowsZh : helpRowsEn;
