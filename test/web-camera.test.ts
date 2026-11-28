import assert from "node:assert/strict";
import { test } from "node:test";

type Camera = {
  fit: (r: object, area: object, options: { ms: number }) => void;
  view: () => { k: number };
};

async function camera(moves: number[]): Promise<Camera> {
  Object.assign(globalThis, {
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
  });
  const element = () => ({ style: {}, addEventListener() {}, classList: { toggle() {} } });
  const url = new URL("../web/camera.js", import.meta.url).href;
  const { createCamera } = await import(url);
  return createCamera(element(), element(), {
    onMove: (_x: number, _y: number, k: number) => moves.push(k),
  });
}

test("fitting into a window with no room keeps the zoom above zero", async () => {
  const moves: number[] = [];
  const view = await camera(moves);
  view.fit({ x: 0, y: 0, w: 72, h: 12 }, { left: 0, top: 8, right: 1024, bottom: -8 }, { ms: 0 });
  assert.ok(moves.length > 0);
  for (const k of moves) assert.ok(k > 0 && Number.isFinite(k), `zoom ${k}`);
});
