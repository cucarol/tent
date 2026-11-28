import { marked } from "./vendor/marked.esm.js";
import DOMPurify from "./vendor/purify.es.mjs";

/** @param {string} source */
export function renderMarkdown(source) {
  return DOMPurify.sanitize(/** @type {string} */ (marked.parse(source, { gfm: true, async: false })));
}

/** @param {string} source */
export function renderBlocks(source) {
  const tokens = marked.lexer(source, { gfm: true });
  let offset = 0;
  let html = "";
  for (const token of tokens) {
    const from = offset;
    offset += token.raw.length;
    if (token.type === "space") continue;
    const one = /** @type {any} */ ([token]);
    one.links = /** @type {any} */ (tokens).links;
    html +=
      '<div class="block" data-from="' + from + '" data-to="' + offset + '">' +
      DOMPurify.sanitize(/** @type {string} */ (marked.parser(one))) +
      "</div>";
  }
  return html;
}

/** @param {string} source */
export function renderParts(source) {
  const tokens = marked.lexer(source, { gfm: true });
  return tokens
    .filter((token) => token.type !== "space")
    .map((token) => {
      const one = /** @type {any} */ ([token]);
      one.links = /** @type {any} */ (tokens).links;
      return DOMPurify.sanitize(/** @type {string} */ (marked.parser(one)));
    });
}

/** @param {string} text */
export const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
