import * as fs from "node:fs/promises";
import { canvasPictureNames, readCanvasPicture } from "../fs/canvas-pictures.js";
import { readViewCanvas } from "../fs/view-settings.js";
import { formatCliTime } from "./time-text.js";
import { nodeDetail, type ViewRoots } from "./view-responses.js";
import { openViewState } from "./view-state.js";

const marker = '<script id="tent-snapshot" type="application/json">';

export async function renderViewSnapshot(roots: ViewRoots, templateFile: string) {
  const template = await fs.readFile(templateFile, "utf8");
  if (!template.includes(marker + "</script>")) throw new Error("Invalid Tent page template");
  const saved = new Date().toISOString();
  const state = await openViewState(
    roots.workspaceRoot,
    roots.systemRoot,
    () => {},
    () => {},
    false,
  );
  try {
    const graph = state.graph();
    const timeline = state.history.timeline();
    const turns = state.turns();
    const canvas: unknown = JSON.parse(await readViewCanvas(roots.systemRoot));
    const responses: Record<string, unknown> = {
      "api/graph": graph,
      "api/timeline": timeline,
      "api/turns": turns,
      "api/points": state.points(),
      "api/canvas": canvas,
    };
    for (const name of canvasPictureNames(canvas)) {
      const picture = await readCanvasPicture(roots.systemRoot, name);
      if (picture)
        responses["api/canvas/picture/" + name] = { data: picture.bytes.toString("base64") };
    }
    for (const { id } of turns)
      responses["api/turn/" + encodeURIComponent(id)] = await state.turn(id);

    for (const { id } of graph.nodes)
      responses["api/node/" + encodeURIComponent(id)] = await nodeDetail(state, roots, id, null);
    for (const event of timeline) {
      const query = "?event=" + encodeURIComponent(event.id);
      for (const change of event.changes) {
        if (!("id" in change) || !change.after) continue;
        responses["api/node/" + encodeURIComponent(change.id) + query] = await nodeDetail(
          state,
          roots,
          change.id,
          event.id,
        );
      }
    }
    const data = JSON.stringify({ saved, responses }).replaceAll("<", "\\u003c");
    const html = template.replace(marker + "</script>", () => marker + data + "</script>");
    return {
      html,
      saved,
      name: graph.workspace.name,
      nodes: graph.nodes.length,
      turns: turns.length,
    };
  } finally {
    await state.close();
  }
}

export function snapshotDisposition(name: string, saved: string) {
  const filename = `${name}-${formatCliTime(saved).slice(0, 10)}.html`;
  const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const header = `attachment; filename="${fallback}"`;
  if (filename === fallback) return header;
  const encoded = encodeURIComponent(filename).replace(
    /[!'()*]/g,
    (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `${header}; filename*=UTF-8''${encoded}`;
}
