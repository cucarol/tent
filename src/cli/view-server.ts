import { once } from "node:events";
import { createReadStream } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { isNodeId } from "../core/base/id.js";
import { viewSearch } from "../core/read/view-graph.js";
import {
  commentNodeIds,
  parseCommentInput,
  requestTurnExplanation,
} from "../core/comments/user-comments.js";
import { dirName } from "../core/store/tree.js";
import {
  canvasPictureName,
  pruneCanvasPictures,
  readCanvasPicture,
  saveViewCanvas,
  storeCanvasPicture,
} from "../fs/canvas-pictures.js";
import { openDefault } from "../fs/open-default.js";
import {
  mediaType,
  viewFile,
  viewMediaType,
  viewOpenTarget,
  type ViewFile,
} from "../fs/view-files.js";
import {
  attachmentLimit,
  readCommentAttachment,
  readCommentPicture,
} from "../fs/comment-pictures.js";
import type { CommentOptions } from "../fs/comment-mail.js";
import { readViewCanvas, removeSession, viewAddress } from "../fs/view-settings.js";
import { parseSessionKey, type SessionRef } from "../core/sessions/sessions.js";
import { attachmentName, nodeDetail } from "./view-responses.js";
import { renderViewSnapshot, snapshotDisposition } from "./view-snapshot.js";
import { openViewState, type ViewUpdate } from "./view-state.js";

type ViewOptions = {
  workspaceRoot: string;
  systemRoot: string;
  checkoutWorkspaceRoot?: string;
  assets: string;
  snapshotTemplate?: string;
  open?: (target: string) => Promise<void>;
  reportError: (error: unknown) => void;
};

export async function serveView(options: ViewOptions) {
  const address = await viewAddress(options.systemRoot);
  const prefix = "/" + address.token + "/";
  const clients = new Set<ServerResponse>();
  const requests = new Set<Promise<void>>();
  function publish(update: ViewUpdate) {
    for (const client of clients) sendEvent(client, update);
  }
  const state = await openViewState(
    options.workspaceRoot,
    options.systemRoot,
    publish,
    options.reportError,
    true,
    options.checkoutWorkspaceRoot,
    undefined,
    () => clients.size > 0,
  );
  let port: number;
  const server = createServer((request, response) => {
    const pending = handle(request, response)
      .catch((error) => {
        if (response.destroyed) return;
        if (response.headersSent) {
          response.destroy();
          return;
        }
        if (error instanceof URIError || error instanceof SyntaxError) {
          response.writeHead(400).end();
          return;
        }
        options.reportError(error);
        response.writeHead(500).end();
      })
      .finally(() => requests.delete(pending));
    requests.add(pending);
  });

  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const host = request.headers.host;
    if (
      (host !== "127.0.0.1:" + port && host !== "localhost:" + port) ||
      !request.url?.startsWith(prefix)
    )
      return notFound(response);
    const url = new URL(request.url, "http://" + host);
    if (!url.pathname.startsWith(prefix)) return notFound(response);
    const route = url.pathname.slice(prefix.length);
    const { workspaceRoot, systemRoot } = options;
    const ask = /^api\/turn\/([^/]+)\/ask$/.exec(route);
    if (ask && request.method === "POST") {
      const turn = await state.turn(decodeURIComponent(ask[1]!));
      if (!turn) return notFound(response);
      const body = (await readJsonRequest(request))?.value as { to?: unknown } | undefined;
      const to =
        body?.to !== undefined
          ? parseSessionKey(body.to)
          : turn.host && turn.session
            ? { host: turn.host, id: turn.session }
            : null;
      if (to === undefined) return badRequest(response);
      return json(response, await state.comments.ask(requestTurnExplanation(turn), to), 201);
    }
    if (route === "api/comments/send" && request.method === "POST") {
      const body = (await readJsonRequest(request))?.value as {
        ids?: unknown;
        to?: unknown;
      } | null;
      const to = parseSessionKey(body?.to);
      const ids = body?.ids;
      if (!to || !Array.isArray(ids) || !ids.every((id) => typeof id === "string"))
        return badRequest(response);
      const sent = await state.comments.resend(ids, to);
      if (!sent) return notFound(response);
      await state.refresh();
      return json(response, { sent }, 202);
    }
    if (route === "api/comments/dismiss" && request.method === "POST") {
      const body = (await readJsonRequest(request))?.value as { ids?: unknown } | null;
      const ids = body?.ids;
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))
        return badRequest(response);
      await state.comments.dismiss(ids);
      await state.refresh();
      response.writeHead(204).end();
      return;
    }
    if (route === "api/opened" && request.method === "POST") {
      await state.comments.opened();
      await state.refresh();
      response.writeHead(204).end();
      return;
    }
    if (route === "api/session/remove" && request.method === "POST") {
      const body = (await readJsonRequest(request))?.value as { key?: unknown } | null;
      if (!parseSessionKey(body?.key)) return badRequest(response);
      await removeSession(systemRoot, body!.key as string, new Date().toISOString());
      await state.refresh();
      response.writeHead(204).end();
      return;
    }
    if (route === "api/comments" && request.method === "POST") {
      const body = (await readJsonRequest(request))?.value;
      const entries = Array.isArray(body) ? body.map(parseCommentEntry) : [];
      if (!entries.length || entries.some((entry) => !entry)) {
        response.writeHead(400).end();
        return;
      }
      await state.refresh();
      const current = state.history.current();
      const comments = [];
      for (const entry of entries) {
        const { input, options, canvasPictures, to: given } = entry!;
        const to = given === undefined ? state.recipientFor(commentNodeIds(input)) : given;
        if (commentNodeIds(input).some((id) => !current.has(id))) return notFound(response);
        for (const name of canvasPictures) {
          const picture = await readCanvasPicture(systemRoot, name);
          if (!picture) return notFound(response);
          (options.canvasPictures ??= []).push(picture);
        }
        if (!input.place) {
          comments.push({ input, options, to });
          continue;
        }
        const node = current.get(input.node)!;
        const name = input.place.file;
        const file =
          (await nodeAttachment(node.version.path, name)) ?? (await viewFile(workspaceRoot, name));
        if (!file) {
          response
            .writeHead(400, { "Content-Type": "text/plain; charset=utf-8" })
            .end(`${name} is not a file this Node shows.`);
          return;
        }
        comments.push({ input, options: { ...options, filePath: file.filename }, to });
      }
      const posted = await state.comments.postBatch(comments);
      await state.refresh();
      return json(response, posted, 201);
    }
    const comment = /^api\/comment\/([^/]+)$/.exec(route);
    if (comment && request.method === "DELETE") {
      if (!(await state.comments.withdraw(decodeURIComponent(comment[1]!))))
        return notFound(response);
      await state.refresh();
      response.writeHead(204).end();
      return;
    }
    if (route === "api/canvas" && request.method === "PUT") {
      const input = await readJsonRequest(request);
      if (!input?.value || typeof input.value !== "object" || Array.isArray(input.value)) {
        response.writeHead(400).end();
        return;
      }
      if (!(await saveViewCanvas(systemRoot, input.raw, input.value))) return notFound(response);
      response.writeHead(204).end();
      return;
    }
    if (route === "api/canvas/picture" && request.method === "POST") {
      const limit = 4 * Math.ceil(attachmentLimit / 3) + 256;
      const input = (await readJsonRequest(request, limit))?.value as { data?: unknown } | null;
      const picture = readCommentAttachment(input?.data);
      if (!picture) {
        response.writeHead(400).end();
        return;
      }
      return json(response, { file: await storeCanvasPicture(systemRoot, picture) }, 201);
    }
    if (route === "api/open" && request.method === "POST") {
      const input = (await readJsonRequest(request, 16_384))?.value;
      if (
        !input ||
        typeof input !== "object" ||
        !("path" in input) ||
        typeof input.path !== "string"
      ) {
        response.writeHead(400).end();
        return;
      }
      const target = await viewOpenTarget(workspaceRoot, input.path);
      if (!target) return notFound(response);
      await (options.open ?? openDefault)(target);
      response.writeHead(204).end();
      return;
    }
    if (route === "api/material" && (request.method === "GET" || request.method === "HEAD")) {
      const file = await viewFile(workspaceRoot, url.searchParams.get("path") ?? "");
      return file ? sendFile(request, response, file, true) : notFound(response);
    }
    if (request.method !== "GET") return notFound(response);

    if (route === "api/snapshot") {
      const snapshot = await renderViewSnapshot(
        options,
        options.snapshotTemplate ?? path.join(options.assets, "..", "view-snapshot.html"),
      ).catch((error: unknown) => {
        options.reportError(error);
        const reason = error instanceof Error ? error.message : String(error);
        response
          .writeHead(500, { "Content-Type": "text/plain; charset=utf-8" })
          .end(reason.replace(/\s*[\r\n]+\s*/g, " ").trim());
        return undefined;
      });
      if (!snapshot) return;
      response
        .writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": snapshotDisposition(snapshot.name, snapshot.saved),
        })
        .end(snapshot.html);
      return;
    }
    if (route === "api/graph") {
      await state.refresh();
      return json(response, state.graph());
    }
    if (route === "api/timeline") {
      await state.refresh();
      return json(response, state.history.timeline());
    }
    if (route === "api/points") {
      await state.refresh();
      return json(response, state.points());
    }
    if (route === "api/turns") {
      await state.refresh();
      return json(response, state.turns());
    }
    const turnPath = /^api\/turn\/([^/]+)$/.exec(route);
    if (turnPath) {
      await state.refresh();
      const turn = await state.turn(decodeURIComponent(turnPath[1]!));
      return turn ? json(response, turn) : notFound(response);
    }
    if (route === "api/canvas") {
      return jsonText(response, await readViewCanvas(systemRoot));
    }
    const canvasPicture = /^api\/canvas\/picture\/([^/]+)$/.exec(route);
    if (canvasPicture) {
      const picture = await readCanvasPicture(systemRoot, canvasPicture[1]!);
      return picture
        ? json(response, { data: picture.bytes.toString("base64") })
        : notFound(response);
    }
    if (route === "api/search") {
      const query = url.searchParams.get("q")?.trim();
      if (!query) return json(response, []);
      await state.refresh();
      const nodes = [...state.history.current().values()];
      const raws = await state.readVersions(nodes.map(({ version }) => version));
      return json(
        response,
        viewSearch(
          nodes.map(({ meta }) => meta),
          raws,
          query,
        ),
      );
    }
    if (route === "api/events") {
      await state.refresh();
      response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      response.write(": connected\n\n");
      const last = request.headers["last-event-id"];
      if (typeof last === "string")
        for (const event of state.history.since(last)) sendEvent(response, event);
      clients.add(response);
      response.once("close", () => clients.delete(response));
      return;
    }
    const node = /^api\/node\/([^/]+)(?:\/files\/([^/]+))?$/.exec(route);
    if (node) {
      const id = decodeURIComponent(node[1]!);
      if (!isNodeId(id)) return notFound(response);
      await state.refresh();
      if (node[2] === undefined) {
        const data = await nodeDetail(state, options, id, url.searchParams.get("event"));
        return data ? json(response, data) : notFound(response);
      }
      const name = decodeURIComponent(node[2]);
      const current = state.history.current().get(id);
      const file = current && (await nodeAttachment(current.version.path, name));
      return file ? sendFile(request, response, file, true) : notFound(response);
    }
    if (route.startsWith("api/")) return notFound(response);
    const file = await viewFile(options.assets, decodeURIComponent(route) || "index.html");
    return file ? sendFile(request, response, file, false) : notFound(response);
  }

  function nodeAttachment(nodePath: string, name: string) {
    if (attachmentName(name))
      return viewFile(
        options.workspaceRoot,
        name,
        path.join(options.systemRoot, dirName(nodePath)),
      );
  }

  async function listen(port: number) {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
  }
  try {
    try {
      await listen(address.port);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EADDRINUSE" && code !== "EACCES") throw error;
      await listen(0);
    }
    port = (server.address() as { port: number }).port;
    await address.save(port);
  } catch (error) {
    server.close();
    await state.close();
    throw error;
  }
  const heartbeat = setInterval(() => {
    for (const client of clients) client.write(": heartbeat\n\n");
  }, 15_000);
  const prunePictures = () => pruneCanvasPictures(options.systemRoot).catch(options.reportError);
  await prunePictures();
  let pruning: Promise<void> | undefined;
  const pictureTimer = setInterval(
    () => {
      pruning ??= prunePictures().finally(() => (pruning = undefined));
    },
    60 * 60 * 1000,
  );

  return {
    address: "http://127.0.0.1:" + port + prefix,
    async close() {
      clearInterval(heartbeat);
      clearInterval(pictureTimer);
      for (const client of clients) client.end();
      const closed = new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      server.closeAllConnections();
      try {
        await closed;
        await pruning;
        await Promise.allSettled([...requests]);
      } finally {
        await state.close();
      }
    },
  };
}

function sendEvent(response: ServerResponse, update: ViewUpdate) {
  let prefix = "";
  if ("id" in update) prefix = "id: " + update.id + "\n";
  else if ("problems" in update) prefix = "event: problems\n";
  else if ("comments" in update) prefix = "event: comments\n";
  else if ("sessions" in update) prefix = "event: sessions\n";
  else if ("turns" in update) prefix = "event: turns\n";
  else if ("points" in update) prefix = "event: points\n";
  else if ("nodes" in update) prefix = "event: touch\n";
  else if ("shown" in update) prefix = "event: shown\n";
  response.write(prefix + "data: " + JSON.stringify(update) + "\n\n");
}

function json(response: ServerResponse, value: unknown, status = 200) {
  jsonText(response, JSON.stringify(value), status);
}

function jsonText(response: ServerResponse, raw: string, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(raw);
}

function notFound(response: ServerResponse) {
  response.writeHead(404).end();
}

function badRequest(response: ServerResponse) {
  response.writeHead(400).end();
}

function parseCommentEntry(value: unknown):
  | {
      input: NonNullable<ReturnType<typeof parseCommentInput>>;
      options: CommentOptions;
      canvasPictures: string[];
      to: SessionRef | undefined;
    }
  | undefined {
  const input = parseCommentInput(value);
  if (!input) return;
  const rawTo = (value as { to?: unknown }).to;
  const to = rawTo === undefined ? undefined : parseSessionKey(rawTo);
  if (rawTo !== undefined && !to) return;
  const {
    picture: rawPicture,
    placePicture: rawPlacePicture,
    attachments: rawAttachments,
    canvasPictures = [],
  } = value as {
    picture?: unknown;
    placePicture?: unknown;
    attachments?: unknown;
    canvasPictures?: unknown;
  };
  const picture = readCommentPicture(rawPicture);
  const placePicture = readCommentPicture(rawPlacePicture);
  const { place } = input;
  if (
    (rawPicture !== undefined &&
      (!picture || (place && !("x" in place || "left" in place || "at" in place)))) ||
    (rawPlacePicture !== undefined &&
      (!placePicture || !place || !("x" in place || "left" in place || "at" in place)))
  )
    return;
  if (!Array.isArray(canvasPictures) || !canvasPictures.every(canvasPictureName)) return;
  if (canvasPictures.length && !picture) return;
  const attachments = [];
  if (rawAttachments !== undefined) {
    if (!Array.isArray(rawAttachments)) return;
    for (const raw of rawAttachments) {
      const attachment = readCommentAttachment(raw);
      if (!attachment) return;
      attachments.push(attachment);
    }
  }
  return { input, options: { picture, placePicture, attachments }, canvasPictures, to };
}

async function readJsonRequest(request: IncomingMessage, limit = Infinity) {
  if (request.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") return;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      return;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  const value: unknown = JSON.parse(raw);
  return { raw, value };
}

function byteRange(header: string, size: number): [number, number] | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || !size || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start <= end) return [start, end];
}

async function sendFile(
  request: IncomingMessage,
  response: ServerResponse,
  file: ViewFile,
  isolate: boolean,
) {
  const type = isolate ? await viewMediaType(file) : mediaType(file.filename);
  response.setHeader("Content-Type", type);
  if (isolate && /html|svg|xml/.test(type))
    response.setHeader("Content-Security-Policy", "sandbox");
  response.setHeader("Accept-Ranges", "bytes");
  let range: [number, number] | undefined;
  if (request.headers.range) {
    range = byteRange(request.headers.range, file.size);
    if (!range) {
      response.writeHead(416, { "Content-Range": "bytes */" + file.size }).end();
      return;
    }
    response.setHeader("Content-Range", `bytes ${range[0]}-${range[1]}/${file.size}`);
  }
  response.setHeader("Content-Length", range ? range[1] - range[0] + 1 : file.size);
  response.statusCode = range ? 206 : 200;
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  const stream = createReadStream(file.filename, range && { start: range[0], end: range[1] });
  await pipeline(stream, response);
}
