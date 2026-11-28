import { request as httpRequest } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadViewRuntime } from "./cli.mjs";

const assets = fileURLToPath(new URL("./web/", import.meta.url));
const snapshotTemplate = fileURLToPath(new URL("./view-snapshot.html", import.meta.url));
const icon = new URL("./tent-icon.svg", import.meta.url);

export function registerTentView(ctx, reportError) {
  const views = new Map();
  const services = new Map();
  let disposed = false;

  async function roots(sessionId) {
    const runtime = await loadViewRuntime();
    const live = ctx.sessions.get(sessionId);
    let cwd;
    if (live) {
      cwd = ctx.workingDirectory.get(live);
    } else {
      try {
        const observation = await ctx.sessionQuery.observeSession(sessionId);
        try {
          cwd = observation.projections?.values.workingDirectory ?? observation.header.cwd;
        } finally {
          observation[Symbol.dispose]();
        }
      } catch (error) {
        if (error?.code === "SESSION_QUERY_SESSION_NOT_FOUND") return;
        throw error;
      }
    }
    if (!cwd) return;
    const systemRoot = await runtime.findTentSystemRoot(cwd);
    if (!systemRoot) return;
    const workspaceRoot = path.dirname(systemRoot);
    const checkoutWorkspaceRoot = await runtime.workspaceRootInCheckout(workspaceRoot, cwd);
    return { runtime, systemRoot, workspaceRoot, checkoutWorkspaceRoot };
  }

  function stop(sessionId, view = views.get(sessionId)) {
    if (!view || views.get(sessionId) !== view) return;
    views.delete(sessionId);
    clearTimeout(view.idle);
    for (const stream of view.streams) stream.end();
    const { key, service } = view;
    if (--service.sessions > 0) return;
    services.delete(key);
    return service.pending.then(
      (server) => server.close(),
      () => undefined,
    );
  }

  function expire(sessionId, view) {
    clearTimeout(view.idle);
    // The page uses one EventSource. Allow it time to reconnect after a reload or a dropped connection.
    if (!view.streams.size)
      view.idle = setTimeout(() => stop(sessionId, view)?.catch(reportError), 10_000).unref();
  }

  async function open(sessionId, resolved) {
    const key = JSON.stringify([resolved.systemRoot, resolved.checkoutWorkspaceRoot]);
    const active = views.get(sessionId);
    if (active?.key === key) {
      expire(sessionId, active);
      return active.service.pending;
    }
    if (disposed) return;
    stop(sessionId)?.catch(reportError);
    let service = services.get(key);
    if (!service) {
      const { runtime, ...options } = resolved;
      const pending = runtime.serveView({ ...options, assets, snapshotTemplate, reportError });
      service = { pending, sessions: 0 };
      services.set(key, service);
    }
    service.sessions++;
    const view = { key, service, streams: new Set(), idle: undefined };
    views.set(sessionId, view);
    try {
      const server = await service.pending;
      if (views.get(sessionId) !== view) return;
      expire(sessionId, view);
      return server;
    } catch (error) {
      await stop(sessionId, view);
      throw error;
    }
  }

  ctx.on("session/disposed", (session) => stop(session.id)?.catch(reportError));
  ctx.effect(function* () {
    yield async () => {
      disposed = true;
      await Promise.all([...views.keys()].map((sessionId) => stop(sessionId)));
    };
    yield ctx.webServer.register({
      kind: "prefix",
      path: "/tent",
      async handler(req, res) {
        const admission = ctx.connection.admit(req);
        if ("rejection" in admission) return res.writeHead(admission.rejection).end();
        if (admission.peer.principal.kind !== "owner") return res.writeHead(403).end();

        const url = new URL(req.url, "http://localhost");
        const match = /^\/tent\/([^/]+)\/(.*)$/.exec(url.pathname);
        if (!match) return res.writeHead(404).end();
        const [, sessionId, route] = match;
        if (route === "_icon" && req.method === "GET")
          return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(await readFile(icon));
        if (route === "_available") {
          if (req.method !== "GET") return res.writeHead(405).end();
          const found = await roots(sessionId);
          return res.writeHead(found ? 204 : 404, { "Cache-Control": "no-store" }).end();
        }
        const active = views.get(sessionId);
        if (route || req.method !== "GET") {
          if (!active) return res.writeHead(404).end();
          if (route === "api/events" && req.method === "GET") {
            active.streams.add(res);
            clearTimeout(active.idle);
            res.once("close", () => {
              active.streams.delete(res);
              if (views.get(sessionId) === active) expire(sessionId, active);
            });
          }
          return proxy(req, res, (await active.service.pending).address, route, url.search);
        }
        const found = await roots(sessionId);
        const view = found && (await open(sessionId, found));
        if (!view) return res.writeHead(404).end();
        res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
        return proxy(req, res, view.address, route, url.search);
      },
    });
  });
}

function proxy(req, res, address, route, search) {
  const base = new URL(address);
  const target = new URL(route + search, base);
  if (target.origin !== base.origin || !target.pathname.startsWith(base.pathname))
    return res.writeHead(404).end();

  const headers = {};
  for (const name of ["content-type", "range", "last-event-id"])
    if (req.headers[name]) headers[name] = req.headers[name];
  const upstream = httpRequest(target, { method: req.method, headers }, (response) => {
    const {
      connection,
      "keep-alive": keepAlive,
      "transfer-encoding": transferEncoding,
      ...headers
    } = response.headers;
    res.writeHead(response.statusCode, headers);
    response.once("error", (error) => res.destroy(error));
    response.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  res.once("close", () => upstream.destroy());
  req.pipe(upstream);
}
