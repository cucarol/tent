// The two paper-grain PNGs in app/ and
// mark/ are drawn by hand and kept as they are.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BOX,
  COLOURS,
  INK,
  PAD,
  PAPER,
  REVERSE,
  TONAL,
  bands,
  fitted,
  svg,
  tonal,
} from "./mark.mjs";
import { USAGE_SIZE, usage } from "./usage.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const brand = join(root, "assets/brand");
const chrome = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const python = process.env.PYTHON;
if (!python)
  throw new Error("Set PYTHON to a Python with Pillow and fontTools, then run this again.");

const INTER = join(root, "web/fonts/inter-latin.woff2");
const NOTO = join(brand, "fonts/noto-sans-sc-weiwo.woff2");
const TAG = ["See what your agents are doing", "to your project.", "Point at it to talk back."];

/** @param {object[]} runs */
const outline = (runs) =>
  JSON.parse(
    execFileSync(python, ["-I", join(here, "outline.py")], {
      input: JSON.stringify(runs),
    }).toString(),
  );
const [TENT, WEIWO, TENT_BIG, ...TAG_LINES] = outline([
  { font: INTER, wght: 620, size: 100, track: -0.025, text: "Tent" },
  { font: NOTO, wght: 500, size: 62, track: 0.08, text: "帷幄" },
  { font: INTER, wght: 620, size: 124, track: -0.03, text: "Tent" },
  ...TAG.map((text) => ({ font: INTER, wght: 400, size: 38, text })),
]);

const write = (path, text) => {
  mkdirSync(dirname(join(brand, path)), { recursive: true });
  writeFileSync(join(brand, path), text);
};
const n = (v) => +v.toFixed(2);
const placed = (h, x, y, inner) => {
  const s = h / (BOX.y1 - BOX.y0);
  return `<g transform="translate(${n(x - BOX.x0 * s)} ${n(y - BOX.y0 * s)}) scale(${+s.toFixed(5)})">${inner}</g>`;
};
const width = (h) => (h * (BOX.x1 - BOX.x0)) / (BOX.y1 - BOX.y0);

const VERSIONS = [
  ["", bands(COLOURS)],
  ["-tonal", tonal(TONAL.ink)],
  ["-tonal-reverse", tonal(TONAL.reverse)],
  ["-current", tonal(TONAL.current)],
];
for (const [name, inner] of VERSIONS) {
  write(`mark/tent-mark${name}.svg`, svg(inner, "0 0 1024 1024"));
  for (const px of [48, 32, 16])
    write(
      `mark/tent-mark${name}-${px}.svg`,
      svg(fitted(px, PAD[px], inner), `0 0 ${px} ${px}`, ` width="${px}" height="${px}"`),
    );
}

function across(ink, cjk) {
  const cap = TENT.cap;
  const h = 1.27 * cap;
  const top = -cap / 2 - h / 2;
  const tx = width(h) + 34;
  let w = tx + TENT.width;
  let more = "";
  if (cjk) {
    const x = w + 11;
    more = `<path transform="translate(${n(x)} ${n(-cap / 2 + 0.38 * 62)})" fill="${ink}" fill-opacity=".55" d="${WEIWO.d}"/>`;
    w = x + WEIWO.width;
  }
  return svg(
    placed(h, 0, top, bands(COLOURS)) +
      `<path transform="translate(${n(tx)} 0)" fill="${ink}" d="${TENT.d}"/>` +
      more,
    `0 ${n(top)} ${n(w)} ${n(h)}`,
  );
}
function under(ink) {
  const cap = TENT.cap;
  const h = 2.8 * cap;
  const w = Math.max(width(h), TENT.width);
  const base = h + 47 + cap;
  return svg(
    placed(h, (w - width(h)) / 2, 0, bands(COLOURS)) +
      `<path transform="translate(${n((w - TENT.width) / 2)} ${n(base)})" fill="${ink}" d="${TENT.d}"/>`,
    `0 0 ${n(w)} ${n(base)}`,
  );
}
for (const [name, ink] of [
  ["", INK],
  ["-reverse", REVERSE],
]) {
  write(`wordmark/tent-wordmark${name}.svg`, across(ink, false));
  write(`wordmark/tent-wordmark-vertical${name}.svg`, under(ink));
  write(`wordmark/tent-wordmark-weiwo${name}.svg`, across(ink, true));
}

write(
  "app/tent-app.svg",
  svg(
    `<rect x="22" y="22" width="980" height="980" rx="196" fill="${PAPER}"/><g transform="translate(112 112) scale(.78)">${bands(COLOURS)}</g>`,
    "0 0 1024 1024",
  ),
);
write(
  "favicon/apple-touch-icon.svg",
  svg(
    `<rect width="1024" height="1024" fill="${PAPER}"/><g transform="translate(112 112) scale(.78)">${bands(COLOURS)}</g>`,
    "0 0 1024 1024",
  ),
);
write(
  "avatar/avatar.svg",
  svg(
    `<rect width="1024" height="1024" fill="${PAPER}"/><g transform="translate(205 195) scale(.6)">${bands(COLOURS)}</g>`,
    "0 0 1024 1024",
  ),
);

// The favicon is drawn for 16 pixels, so its edges land on whole pixels at 32 too.
copyFileSync(join(brand, "mark/tent-mark-16.svg"), join(brand, "favicon/favicon.svg"));

{
  const h = 242;
  const x = 470;
  const cap = TENT_BIG.cap;
  const top = 320 - (cap + 64 + 2 * 51.3 + 9) / 2;
  const base = top + cap;
  const lines = TAG_LINES.map(
    (l, i) => `<path transform="translate(${x} ${n(base + 64 + i * 51.3)})" d="${l.d}"/>`,
  ).join("");
  write(
    "social/social-preview.svg",
    svg(
      `<rect width="1280" height="640" fill="${PAPER}"/>` +
        placed(h, 116, 320 - h / 2, bands(COLOURS)) +
        `<path transform="translate(${x} ${n(base)})" fill="${INK}" d="${TENT_BIG.d}"/><g fill="${INK}" fill-opacity=".75">${lines}</g>`,
      "0 0 1280 640",
    ),
  );
}

const CUT = `
import json, os, sys
from PIL import Image
sheet = Image.open(sys.argv[1]).convert("RGBA")
brand, cuts = sys.argv[2], json.loads(sys.argv[3])
made = {}
for c in cuts:
    im = sheet.crop((c["x"], c["y"], c["x"] + c["w"], c["y"] + c["h"]))
    made[c["out"]] = im
    if "social" in c["out"] or "apple" in c["out"]:
        im = im.convert("RGB")
    im.save(os.path.join(brand, c["out"]), optimize=True)
ico = [made["mark/png/tent-mark-%d.png" % n] for n in (48, 16, 32)]
ico[0].save(os.path.join(brand, "favicon/favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)], append_images=ico[1:])
`;

const SIZES = [16, 32, 48, 128, 256, 512, 1024];
const from = (px, name) => (px <= 48 ? `${name}-${px}.svg` : `${name}.svg`);
const shots = [
  ...["", "-tonal", "-tonal-reverse"].flatMap((v) =>
    SIZES.map((px) => [`mark/png/tent-mark${v}-${px}.png`, from(px, `mark/tent-mark${v}`), px, px]),
  ),
  ...SIZES.map((px) => [`app/png/tent-app-${px}.png`, "app/tent-app.svg", px, px]),
  ["favicon/apple-touch-icon.png", "favicon/apple-touch-icon.svg", 180, 180],
  ["avatar/avatar-512.png", "avatar/avatar.svg", 512, 512],
  ["avatar/avatar-1024.png", "avatar/avatar.svg", 1024, 1024],
  ["social/social-preview.png", "social/social-preview.svg", 1280, 640],
];
const temp = mkdtempSync(join(tmpdir(), "tent-brand-"));
try {
  let y = 0;
  const cuts = shots.map(([out, src, w, h]) => {
    const at = { out, src, x: 0, y, w, h };
    y += h + 8;
    return at;
  });
  const sheet = join(temp, "sheet.html");
  writeFileSync(
    sheet,
    `<!doctype html><style>html,body{margin:0;background:transparent}img{position:absolute;left:0}</style>` +
      cuts
        .map(
          (c) =>
            `<img src="${pathToFileURL(join(brand, c.src)).href}" style="top:${c.y}px" width="${c.w}" height="${c.h}">`,
        )
        .join(""),
  );
  const raw = join(temp, "sheet.png");
  execFileSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "--default-background-color=00000000",
      `--window-size=1280,${y}`,
      "--virtual-time-budget=3000",
      "--user-data-dir=" + join(temp, "profile"),
      "--screenshot=" + raw,
      pathToFileURL(sheet).href,
    ],
    { stdio: "pipe" },
  );
  for (const dir of ["mark/png", "app/png"]) mkdirSync(join(brand, dir), { recursive: true });
  execFileSync(python, ["-I", "-c", CUT, raw, brand, JSON.stringify(cuts)], { stdio: "pipe" });
  const page = join(temp, "usage.html");
  writeFileSync(page, usage(brand, INTER));
  execFileSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--window-size=${USAGE_SIZE.width},${USAGE_SIZE.height}`,
      "--virtual-time-budget=3000",
      "--user-data-dir=" + join(temp, "profile"),
      "--screenshot=" + join(brand, "usage.png"),
      pathToFileURL(page).href,
    ],
    { stdio: "pipe" },
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const copy = (from, to) => {
  mkdirSync(dirname(join(root, to)), { recursive: true });
  copyFileSync(join(brand, from), join(root, to));
};
copy("favicon/favicon.svg", "web/favicon.svg");
copy("favicon/favicon.svg", "plugins/codex/tent/assets/tent-composer.svg");
copy("app/png/tent-app-512.png", "plugins/codex/tent/assets/tent-logo.png");
copy("app/png/tent-app-512.png", "plugins/claude-code/tent/assets/tent-logo.png");
copy("mark/tent-mark-current-16.svg", "plugins/dsh/tent/tent-icon.svg");

console.log("Wrote assets/brand and its copies in web/ and plugins/.");
