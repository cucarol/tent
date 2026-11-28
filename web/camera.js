
const MAX = 3;
const MIN = 0.01;
const PAST_FIT = 0.5;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

/**
 * @typedef {{x: number, y: number, w: number, h: number}} Rect
 * @typedef {{left: number, top: number, right: number, bottom: number}} Area
 * @typedef {{move: (e: PointerEvent) => void, end: (e: PointerEvent | null) => void}} Drag
 * @param {HTMLElement} stage
 * @param {HTMLElement} world
 * @param {{onTap?: (target: Element, event: PointerEvent) => void, onGesture?: () => void,
 *   onMove?: (x: number, y: number, k: number) => void, owns?: (e: Event) => boolean,
 *   drag?: (press: PointerEvent) => Drag | null}} hooks
 */
export function createCamera(stage, world, hooks) {
  let x = 0;
  let y = 0;
  let k = 1;
  let floor = 0;
  let raf = 0;
  /** @type {string | null} */
  let mode = null;
  let aim = { x: 0, y: 0, k: 1 };
  const wheel = { dx: 0, dy: 0, dz: 0, sx: 0, sy: 0 };

  // No will-change: measured with 500 Nodes, a permanently promoted world layer made panning
  // slower, and promoting it per gesture cost a full re-raster at each start and end.
  function apply() {
    world.style.transform = "translate(" + x + "px," + y + "px) scale(" + k + ")";
    hooks.onMove?.(x, y, k);
  }

  function halt() {
    cancelAnimationFrame(raf);
    raf = 0;
    mode = null;
    wheel.dx = wheel.dy = wheel.dz = 0;
  }

  /** @param {(dt: number) => boolean | void} tick @param {string} name */
  function loop(tick, name) {
    halt();
    mode = name;
    let last = performance.now();
    /** @param {number} now */
    const frame = (now) => {
      // A frame's timestamp can precede the moment the loop started.
      const dt = Math.max(0, Math.min(40, now - last));
      last = now;
      if (tick(dt) === false) {
        raf = 0;
        mode = null;
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  }

  /** @param {number} sx @param {number} sy @param {number} factor */
  function zoomAt(sx, sy, factor) {
    const next = Math.min(MAX, Math.max(Math.min(floor, k), k * factor));
    const f = next / k;
    x = sx - (sx - x) * f;
    y = sy - (sy - y) * f;
    k = next;
    return f !== 1;
  }

  stage.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && !e.metaKey && hooks.owns?.(e)) return;
      e.preventDefault();
      hooks.onGesture?.();
      const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? innerHeight : 1;
      let dx = e.deltaX * unit;
      let dy = e.deltaY * unit;
      const coarse = Math.max(Math.abs(dx), Math.abs(dy)) >= 40 && !reduced.matches;
      if (e.ctrlKey || e.metaKey) {
        const dz = -dy * (coarse ? 0.0025 : 0.011);
        if (coarse) return queue(0, 0, dz, e.clientX, e.clientY);
        if (mode !== "wheel") halt();
        zoomAt(e.clientX, e.clientY, Math.exp(dz));
        return apply();
      }
      if (e.shiftKey && !dx) {
        dx = dy;
        dy = 0;
      }
      if (coarse) return queue(-dx, -dy, 0, e.clientX, e.clientY);
      if (mode !== "wheel") halt();
      x -= dx;
      y -= dy;
      apply();
    },
    { passive: false },
  );

  /** @param {number} dx @param {number} dy @param {number} dz @param {number} sx @param {number} sy */
  function queue(dx, dy, dz, sx, sy) {
    if (mode !== "wheel")
      loop((dt) => {
        const f = 1 - Math.pow(0.7, dt / 16);
        const ax = wheel.dx * f;
        const ay = wheel.dy * f;
        const az = wheel.dz * f;
        wheel.dx -= ax;
        wheel.dy -= ay;
        wheel.dz -= az;
        x += ax;
        y += ay;
        if (az && !zoomAt(wheel.sx, wheel.sy, Math.exp(az))) wheel.dz = 0;
        const going = Math.abs(wheel.dx) > 0.3 || Math.abs(wheel.dy) > 0.3 || Math.abs(wheel.dz) > 0.003;
        if (!going) {
          x += wheel.dx;
          y += wheel.dy;
          if (wheel.dz) zoomAt(wheel.sx, wheel.sy, Math.exp(wheel.dz));
          wheel.dx = wheel.dy = wheel.dz = 0;
        }
        apply();
        return going;
      }, "wheel");
    wheel.dx += dx;
    wheel.dy += dy;
    wheel.dz += dz;
    wheel.sx = sx;
    wheel.sy = sy;
  }

  /** @type {Map<number, {x: number, y: number}>} */
  const pointers = new Map();
  /** @type {any} */
  let press = null;

  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 0 && hooks.owns?.(e)) return;
    halt();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stage.setPointerCapture(e.pointerId);
    if (pointers.size === 1) {
      press = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, target: e.target, event: e, moved: e.button === 1, samples: [], drag: null };
    } else if (press) {
      press.drag?.end(null);
      press.drag = null;
      press.moved = true;
      press.pinch = pinch();
    }
  });
  stage.addEventListener("mousedown", (e) => e.button === 1 && e.preventDefault());

  stage.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId);
    if (!p || !press) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pointers.size === 2 && press.pinch) {
      const next = pinch();
      zoomAt(next.mx, next.my, next.d / press.pinch.d);
      x += next.mx - press.pinch.mx;
      y += next.my - press.pinch.my;
      press.pinch = next;
      return apply();
    }
    if (!press.moved) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) return;
      press.moved = true;
      if (press.event.button === 0) press.drag = hooks.drag?.(press.event) ?? null;
    }
    if (press.drag) return press.drag.move(e);
    if (!stage.classList.contains("panning")) {
      stage.classList.add("panning");
      hooks.onGesture?.();
    }
    x += e.clientX - press.lx;
    y += e.clientY - press.ly;
    press.lx = e.clientX;
    press.ly = e.clientY;
    press.samples.push([e.clientX, e.clientY, e.timeStamp]);
    while (press.samples.length > 2 && e.timeStamp - press.samples[0][2] > 90) press.samples.shift();
    apply();
  });

  /** @param {PointerEvent} e */
  const end = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size) {
      if (press) press.pinch = null;
      return;
    }
    stage.classList.remove("panning");
    const done = press;
    press = null;
    if (!done) return;
    if (!done.moved) {
      if (e.type === "pointerup") hooks.onTap?.(done.target, done.event);
      return;
    }
    if (done.drag) return done.drag.end(e.type === "pointerup" ? e : null);
    const s = done.samples;
    const a = s[0];
    const b = s[s.length - 1];
    if (!b || reduced.matches || e.timeStamp - b[2] > 50 || b[2] - a[2] < 10) return;
    let vx = (b[0] - a[0]) / (b[2] - a[2]);
    let vy = (b[1] - a[1]) / (b[2] - a[2]);
    if (Math.hypot(vx, vy) < 0.3) return;
    loop((dt) => {
      x += vx * dt;
      y += vy * dt;
      const f = Math.pow(0.99, dt);
      vx *= f;
      vy *= f;
      apply();
      return Math.hypot(vx, vy) > 0.02;
    }, "glide");
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);

  function pinch() {
    const [a, b] = [...pointers.values()];
    return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }

  function to(/** @type {number} */ nx, /** @type {number} */ ny, /** @type {number} */ nk, ms = 260) {
    nk = Math.min(MAX, Math.max(Math.min(floor, k), nk));
    if (reduced.matches || !ms) {
      halt();
      x = nx;
      y = ny;
      k = nk;
      return apply();
    }
    const W = innerWidth / 2;
    const H = innerHeight / 2;
    const k0 = k;
    aim = { x: nx, y: ny, k: nk };
    const c0 = { x: (W - x) / k, y: (H - y) / k };
    const c1 = { x: (W - nx) / nk, y: (H - ny) / nk };
    let t = 0;
    loop((dt) => {
      t += dt;
      const p = Math.min(1, t / ms);
      const e = 1 - (1 - p) ** 3;
      k = k0 * Math.pow(nk / k0, e);
      x = W - (c0.x + (c1.x - c0.x) * e) * k;
      y = H - (c0.y + (c1.y - c0.y) * e) * k;
      apply();
      return p < 1;
    }, "tween");
  }

  /** @param {Rect} r @param {Area} area */
  function fit(r, area, { pad = 40, most = 1.2, ms = 260 } = {}) {
    const nk = fitting(r, area, pad, most);
    to(centre(r, area, nk).x, centre(r, area, nk).y, nk, ms);
  }

  /** @param {Rect} r @param {Area} area @param {number} pad @param {number} most */
  function fitting(r, area, pad, most) {
    const w = area.right - area.left - pad * 2;
    const h = area.bottom - area.top - pad * 2;
    // A window with no room yet, such as a hidden pane, leaves no positive fit; the zoom stays above zero.
    return Math.max(MIN, Math.min(most, w / Math.max(r.w, 1), h / Math.max(r.h, 1)));
  }

  function bound(/** @type {Rect} */ r, /** @type {Area} */ area, { pad = 40 } = {}) {
    floor = fitting(r, area, pad, 1) * PAST_FIT;
  }

  /**
   * Brings r into the area with the least movement: none when it is already there with its margin,
   * otherwise a pan just far enough. Zooms in only up to `least`, and out only as far as r needs to fit.
   * @param {Rect} r @param {Area} area @returns {boolean} whether the view moves
   */
  function show(r, area, { least = 0, margin = 48, ms = 200 } = {}) {
    const v = mode === "tween" ? aim : { x, y, k };
    const room = Math.min((area.right - area.left - 2 * margin) / Math.max(r.w, 1), (area.bottom - area.top - 2 * margin) / Math.max(r.h, 1));
    const nk = Math.min(MAX, Math.min(Math.max(v.k, least), Math.max(room, Math.min(floor, v.k))));
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const nx = cx * v.k + v.x - cx * nk;
    const ny = cy * v.k + v.y - cy * nk;
    /** @param {number} lo @param {number} hi @param {number} a0 @param {number} a1 */
    const into = (lo, hi, a0, a1) => (hi - lo > a1 - a0 || lo < a0 ? a0 - lo : hi > a1 ? a1 - hi : 0);
    const dx = into(r.x * nk + nx, (r.x + r.w) * nk + nx, area.left + margin, area.right - margin);
    const dy = into(r.y * nk + ny, (r.y + r.h) * nk + ny, area.top + margin, area.bottom - margin);
    if (Math.abs(nk - v.k) < 1e-3 && Math.abs(dx) < 1 && Math.abs(dy) < 1) return false;
    to(nx + dx, ny + dy, nk, ms);
    return true;
  }

  /** @param {Rect} r @param {Area} area @param {number} nk */
  function centre(r, area, nk) {
    return {
      x: (area.left + area.right) / 2 - (r.x + r.w / 2) * nk,
      y: (area.top + area.bottom) / 2 - (r.y + r.h / 2) * nk,
    };
  }

  /** @param {Rect} r */
  function toScreen(r) {
    return { left: r.x * k + x, top: r.y * k + y, right: (r.x + r.w) * k + x, bottom: (r.y + r.h) * k + y };
  }

  /** @param {number} factor */
  function zoomBy(factor) {
    const sx = innerWidth / 2;
    const sy = innerHeight / 2;
    const nk = Math.min(MAX, Math.max(Math.min(floor, k), k * factor));
    const f = nk / k;
    to(sx - (sx - x) * f, sy - (sy - y) * f, nk, 180);
  }

  /** Moves with the map's own tween (same length and easing), so a Node can stay still while the tree relayouts. */
  function pan(/** @type {number} */ dx, /** @type {number} */ dy, ms = 220) {
    to(x + dx, y + dy, k, ms);
  }

  apply();
  return {
    fit,
    bound,
    show,
    zoomBy,
    pan,
    toScreen,
    halt,
    to,
    scale: () => k,
    view: () => (mode === "tween" ? { ...aim } : { x, y, k }),
  };
}
