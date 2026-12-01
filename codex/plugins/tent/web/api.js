
const snapshot = document.getElementById("tent-snapshot");
/** @type {{saved: string, responses: Record<string, any>} | null} */
const file = snapshot ? JSON.parse(snapshot.textContent ?? "") : null;

export const savedAt = file ? new Date(file.saved) : null;

export function openEvents() {
  return new EventSource("api/events");
}

/** @param {string} path */
function kept(path) {
  const responses = /** @type {NonNullable<typeof file>} */ (file).responses;
  if (path.startsWith("api/search?")) return search(new URLSearchParams(path.slice(11)).get("q") ?? "", responses);
  if (!Object.hasOwn(responses, path)) throw new Error(path + " is not in this file");
  return structuredClone(responses[path]);
}

/** @param {string} query @param {Record<string, any>} responses */
function search(query, responses) {
  const q = query.trim();
  if (!q) return [];
  const term = q.toLowerCase();
  /** @type {{id: string, snippet: string}[]} */
  const hits = [];
  for (const [path, answer] of Object.entries(responses)) {
    const id = /^api\/node\/([^/?]+)$/.exec(path)?.[1];
    if (!id) continue;
    for (const value of [answer.body ?? "", answer.meta?.name ?? ""]) {
      const at = value.toLowerCase().indexOf(term);
      if (at < 0) continue;
      const start = Math.max(0, at - 40);
      const end = Math.min(value.length, at + q.length + 60);
      const snippet = (start ? "…" : "") + value.slice(start, end).replace(/\s+/g, " ").trim() + (end < value.length ? "…" : "");
      hits.push({ id: decodeURIComponent(id), snippet });
      break;
    }
  }
  return hits;
}

/** @param {string} path */
export async function getJson(path) {
  if (file) return kept(path);
  const response = await fetch(path);
  if (!response.ok) throw new Error(path + " " + response.status);
  return response.json();
}

/** @param {string} path */
export async function getText(path) {
  if (file) return String(kept(path));
  const response = await fetch(path);
  if (!response.ok) throw new Error(path + " " + response.status);
  return response.text();
}

export async function getSnapshot() {
  const response = await fetch("api/snapshot");
  if (!response.ok) throw new Error((await response.text().catch(() => "")) || String(response.status));
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const name = encoded ? decodeURIComponent(encoded) : (/filename="([^"]+)"/i.exec(disposition)?.[1] ?? "tent.html");
  return { blob: await response.blob(), name };
}

/** @param {string} path */
export function openWithSystem(path) {
  return fetch("api/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
}

/** @param {string} path */
export const materialUrl = (path) => "api/material?path=" + encodeURIComponent(path);

/** @param {string} path */
export function headMaterial(path) {
  return fetch(materialUrl(path), { method: "HEAD" });
}

/** @param {string} id @param {string} name */
export const attachmentUrl = (id, name) =>
  "api/node/" + encodeURIComponent(id) + "/files/" + encodeURIComponent(name);

/**
 * @param {(({node: string, quote: string | null, place?: import("./comment.js").Place} | {nodes: string[], quote: null, place: null}) &
 *   {text: string, to?: string, picture?: string, placePicture?: string, attachments?: string[], canvasPictures?: string[]})[]} comments
 */
export async function postComments(comments) {
  const response = await fetch("api/comments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(comments),
  });
  if (!response.ok) throw new Error((await response.text().catch(() => "")) || String(response.status));
  return response.json();
}

/** @param {string} path @param {unknown} body */
async function postJson(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error((await response.text().catch(() => "")) || String(response.status));
}

/** @param {string[]} ids @param {string} to */
export const resendComments = (ids, to) => postJson("api/comments/send", { ids, to });

/** @param {string[]} ids */
export const dismissComments = (ids) => postJson("api/comments/dismiss", { ids });

export const pageOpened = () => postJson("api/opened", {});

/** @param {string} key */
export const removeSession = (key) => postJson("api/session/remove", { key });

export const getCanvas = () => getJson("api/canvas");

/** @param {string} file */
export async function getCanvasPicture(file) {
  const { data } = await getJson("api/canvas/picture/" + encodeURIComponent(file));
  return "data:image/" + (file.endsWith(".png") ? "png" : "jpeg") + ";base64," + data;
}

/** @param {string} data @returns {Promise<string>} */
export async function putCanvasPicture(data) {
  const response = await fetch("api/canvas/picture", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data }),
  });
  if (!response.ok) throw new Error("api/canvas/picture " + response.status);
  return (await response.json()).file;
}

/** @param {unknown} doc */
export async function putCanvas(doc) {
  const response = await fetch("api/canvas", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(doc),
  });
  if (!response.ok) throw new Error("api/canvas " + response.status);
}

/** @param {string} id @param {string} [to] */
export async function askTurn(id, to) {
  await postJson("api/turn/" + encodeURIComponent(id) + "/ask", to ? { to } : {});
}

/** @param {string} id */
export async function deleteComment(id) {
  const response = await fetch("api/comment/" + encodeURIComponent(id), { method: "DELETE" });
  if (!response.ok) throw new Error((await response.text().catch(() => "")) || String(response.status));
}
