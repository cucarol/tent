import { savedAt } from "./api.js";
import { t } from "./i18n.js";
import { escapeHtml as esc } from "./markdown.js";
import { openMenu } from "./menu.js";
import { pet } from "./pet.js";

/** @typedef {{key: string, host: string, id: string, name: string | null, running: boolean, latestTurn: {id: string, time: string}}} Session */

/** @type {Session[]} */
let list = [];
/** @type {Map<string, string>} */
const titles = new Map();
const HOSTS = { "claude-code": "Claude Code", codex: "Codex", dsh: "DeepSeek Harness" };

/** @param {Session[]} given */
export function setSessions(given) {
  list = given;
}

/** Titles kept with turns name the sessions no longer listed. Turns come newest first. @param {{session: string | null, title?: string | null}[]} turns */
export function learnTitles(turns) {
  titles.clear();
  for (const { session, title } of turns) if (session && title && !titles.has(session)) titles.set(session, title);
}

export const sessions = () => list;

/** @param {string} key */
export const sessionOf = (key) => list.find((s) => s.key === key) ?? null;

/** @param {string} key */
export const running = (key) => !savedAt && !!sessionOf(key)?.running;

/** @param {string} key */
export function hostName(key) {
  const host = key.slice(0, key.indexOf(":"));
  return HOSTS[/** @type {keyof typeof HOSTS} */ (host)] ?? host;
}

/** A session's host title, else its host and the start of its id. @param {string} key */
export function nameOf(key) {
  const named = sessionOf(key)?.name ?? titles.get(key);
  if (named) return named;
  return hostName(key) + " " + key.slice(key.indexOf(":") + 1, key.indexOf(":") + 7);
}

/** Why a send failed, in the page's words; cross-agent's own text only for a case the page has no words for. @param {{reason: string, detail: string}} failed */
export function notSentLine({ reason, detail }) {
  const tip = reason === "other" ? ' title="' + esc(detail) + '"' : "";
  return "<span" + tip + ">" + esc(t("delivery.why." + reason)) + "</span>";
}

/** @param {string} key */
export const stateText = (key) => t(running(key) ? "session.running" : "session.stopped");

/**
 * The menu of sessions to send to, at a point under the button that opened it.
 * @param {DOMRect} near @param {string | null} current @param {(key: string) => void} pick
 */
export function pickSession(near, current, pick) {
  const keys = list.map((s) => s.key);
  if (current && !keys.includes(current)) keys.unshift(current);
  openMenu(near.left, near.bottom + 4, [
    keys.map((key) => ({
      label: nameOf(key),
      lead: pet(key, { size: 18, running: running(key) }),
      hint: hostName(key),
      on: key === current,
      run: () => pick(key),
    })),
  ]);
}

/** The button that shows a recipient and opens the menu to change it. @param {string | null} key @param {string} act */
export function recipientButton(key, act) {
  if (!key) return "";
  return (
    '<button type="button" class="to-pick" data-act="' + act + '">' +
    pet(key, { size: 16, running: running(key) }) + '<span class="to-name">' + esc(nameOf(key)) + "</span>" +
    '<svg class="to-chev" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4"/></svg></button>'
  );
}
