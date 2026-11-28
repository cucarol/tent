import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { COLOURS, INK, NIGHT, PAPER, REVERSE } from "./mark.mjs";

export const USAGE_SIZE = { width: 1600, height: 1990 };

/** @param {string} brand @param {string} inter */
export function usage(brand, inter) {
  const f = (p) => pathToFileURL(join(brand, p)).href;
  const swatch = (hex, name, use, dark = false) =>
    `<figure class="sw"><div style="background:${hex}${dark ? ";box-shadow:none" : ""}"></div><figcaption><b>${name}</b><code>${hex}</code>${use}</figcaption></figure>`;
  const card = (ground, img, name, note, h = 96) =>
    `<figure class="card"><div class="ground ${ground}"><img src="${f(img)}" style="height:${h}px"></div><figcaption><code>${name}</code>${note}</figcaption></figure>`;
  const dont = (inner, note) =>
    `<figure class="dont"><div class="ground paper">${inner}<i class="x"></i></div><figcaption>${note}</figcaption></figure>`;
  const current = readFileSync(join(brand, "mark/tent-mark-current.svg"), "utf8");
  return `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url(${pathToFileURL(inter).href});font-weight:100 900}
body{margin:0;width:1600px;box-sizing:border-box;padding:56px 64px;background:#F7F5F0;color:${INK};font:14px/1.45 Inter,sans-serif}
h1{font-size:30px;font-weight:620;letter-spacing:-.02em;margin:0 0 4px}
.lead{margin:0 0 26px;color:#57544F}
h2{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#8B8780;margin:34px 0 14px}
.row{display:flex;gap:20px;flex-wrap:wrap}
figure{margin:0}
.sw{width:150px}
.sw div{height:72px;border-radius:10px;box-shadow:inset 0 0 0 1px #0000001a}
.sw figcaption{margin-top:8px;font-size:12.5px;color:#57544F}
.sw b{display:block;color:${INK};font-weight:600;font-size:13.5px}
.sw code{display:inline;margin-right:6px}
.gap{width:8px}
.card{width:332px}
.ground{height:150px;border-radius:12px;display:flex;align-items:center;justify-content:center;gap:22px;position:relative;box-shadow:inset 0 0 0 1px #0000000f}
.paper{background:${PAPER}}.white{background:#fff}.night{background:${NIGHT}}.bar{background:#2B2A28;color:#C9C6C0}
figcaption{margin-top:10px;font-size:13px;color:#57544F}
code{display:block;font:600 12.5px ui-monospace,Consolas,monospace;color:${INK};margin-bottom:2px}
.bar span{display:inline-flex;align-items:center;gap:9px;font-size:15px}
.bar svg{width:20px;height:20px}
table{border-collapse:collapse;width:100%;font-size:13.5px}
td{padding:9px 14px 9px 0;border-top:1px solid #E2DDD3;vertical-align:top}
td:first-child{width:300px;font-weight:600}
td code{display:inline;font-weight:500}
.sizes{display:flex;gap:44px;align-items:flex-end}
.sizes figure{display:flex;flex-direction:column;align-items:flex-start;gap:8px}
.sizes figcaption{margin:0}
.space{display:flex;gap:56px;align-items:center}
.box{position:relative;padding:14px 21px 15px;border:1.5px dashed #DF5D2A99;border-radius:2px;background:${PAPER}}
.box img{display:block;height:136px}
.dont{width:248px}
.dont .ground{height:120px;overflow:hidden}
.x{position:absolute;right:10px;top:10px;width:22px;height:22px;border-radius:50%;background:#C8432A}
.x::before,.x::after{content:"";position:absolute;left:5px;top:10px;width:12px;height:2px;background:#fff;transform:rotate(45deg)}
.x::after{transform:rotate(-45deg)}
.busy{background:repeating-linear-gradient(135deg,#2E8B57 0 14px,#E3B341 14px 28px,#5B6BD1 28px 42px)}
</style>
<h1>Using the Tent mark</h1>
<p class="lead">Every file is in <code style="display:inline">assets/brand/</code>. Use them as they are; when one doesn't fit, pick another version rather than changing one.</p>

<h2>Colours</h2>
<div class="row">
${swatch(COLOURS.teal, "Teal", "left band")}
${swatch(COLOURS.mist, "Mist", "right band")}
${swatch(COLOURS.deep, "Deep", "bottom band")}
${swatch(COLOURS.dot, "Ember", "dot")}
<div class="gap"></div>
${swatch(PAPER, "Paper", "light ground")}
${swatch(NIGHT, "Night", "dark ground", true)}
${swatch(INK, "Ink", "text on light", true)}
${swatch(REVERSE, "Reverse", "text on dark")}
</div>
<p style="margin:12px 0 0;color:#57544F">The four colours of the mark stay the same on every ground. Only the ground and the text change.</p>

<h2>Versions</h2>
<div class="row">
${card("paper", "mark/tent-mark.svg", "mark/tent-mark.svg", "Full colour.")}
${card("night", "mark/tent-mark.svg", "mark/tent-mark.svg", "The same file on a dark ground.")}
${card("white", "app/tent-app.svg", "app/tent-app.svg", "The app icon: the mark on a Paper tile.", 118)}
${card("white", "app/tent-app-paper-1024.png", "app/tent-app-paper-1024.png", "The app icon with paper grain, for large sizes.", 118)}
${card("paper", "mark/tent-mark-tonal.svg", "mark/tent-mark-tonal.svg", "One colour, in Ink, for light grounds.")}
${card("night", "mark/tent-mark-tonal-reverse.svg", "mark/tent-mark-tonal-reverse.svg", "One colour, in white, for dark grounds.")}
<figure class="card"><div class="ground bar"><span>${current}Tent</span></div><figcaption><code>mark/tent-mark-current.svg</code>One colour, taking the text colour around it.</figcaption></figure>
${card("paper", "wordmark/tent-wordmark.svg", "wordmark/tent-wordmark.svg", "The name beside the mark.", 50)}
${card("night", "wordmark/tent-wordmark-reverse.svg", "wordmark/tent-wordmark-reverse.svg", "The name reversed, on a dark ground.", 50)}
${card("paper", "wordmark/tent-wordmark-weiwo.svg", "wordmark/tent-wordmark-weiwo.svg", "With 帷幄, for Chinese pages; -reverse on dark.", 44)}
</div>

<h2>Which one, where</h2>
<table>
<tr><td>Full colour</td><td>Anywhere colour shows: the page, README, docs, slides, light or dark grounds.</td></tr>
<tr><td>App icon</td><td>A square icon slot: plugin listings, a home screen, a store. <code>app/png/</code> holds it from 16 to 1024 px, <code>mark/png/</code> the full-colour and one-colour marks.</td></tr>
<tr><td>App icon with paper grain</td><td>Shown large, 256 px and up: release posts, a hero image.</td></tr>
<tr><td>One colour</td><td>Where colour can't be used, and below 24 px on anything but a light ground: <code>-tonal</code> on light, <code>-tonal-reverse</code> on dark, <code>-current</code> for an interface icon that follows the text colour. To keep the colours that small, use the app icon on its Paper tile.</td></tr>
<tr><td>Wordmark</td><td>When the name has to be read beside the mark: headers, a site's top bar, the social preview. <code>-vertical</code> for square spaces.</td></tr>
</table>

<h2>Room round it</h2>
<div class="space">
<!-- The dashed line is a quarter of the drawn height from the drawing; the SVG's own margin is taken off the padding. -->
<div class="box"><img src="${f("mark/tent-mark.svg")}"></div>
<p style="max-width:520px;margin:0">Keep clear, on every side, a quarter of the mark's height: nothing else inside the dashed line. With the wordmark the same room is measured from the mark.</p>
</div>

<h2>How small</h2>
<div class="sizes">
<figure><img src="${f("mark/tent-mark.svg")}" height="64"><figcaption><code>64 px and up</code>tent-mark.svg</figcaption></figure>
<figure><img src="${f("mark/tent-mark-48.svg")}"><figcaption><code>48 px</code>tent-mark-48.svg</figcaption></figure>
<figure><img src="${f("mark/tent-mark-32.svg")}"><figcaption><code>32 px</code>tent-mark-32.svg</figcaption></figure>
<figure><img src="${f("mark/tent-mark-16.svg")}"><figcaption><code>16 px, the smallest</code>tent-mark-16.svg</figcaption></figure>
<figure><img src="${f("wordmark/tent-wordmark.svg")}" height="20"><figcaption><code>20 px tall</code>the smallest wordmark</figcaption></figure>
<figure><img src="${f("wordmark/tent-wordmark-vertical.svg")}" height="64"><figcaption><code>64 px tall</code>the smallest stacked one</figcaption></figure>
</div>
<p style="margin:14px 0 0;color:#57544F">Every size is the same mark scaled down. The 48, 32 and 16 files have their edges on whole pixels; each version has them, named <code style="display:inline">-48</code>, <code style="display:inline">-32</code>, <code style="display:inline">-16</code>. Use each at its own size.</p>

<h2>Don't</h2>
<div class="row">
${dont(`<img src="${f("mark/tent-mark.svg")}" style="height:70px;width:150px">`, "Stretch or squash it.")}
${dont(`<img src="${f("mark/tent-mark.svg")}" style="height:84px;filter:hue-rotate(150deg)">`, "Change its colours.")}
${dont(`<img src="${f("mark/tent-mark.svg")}" style="height:84px;transform:rotate(-25deg)">`, "Turn it.")}
${dont(`<div class="busy" style="position:absolute;inset:0"></div><img src="${f("mark/tent-mark.svg")}" style="height:84px;position:relative">`, "Put it on a busy picture.")}
${dont(`<img src="${f("mark/tent-mark.svg")}" style="height:84px;filter:drop-shadow(4px 6px 4px #0008)">`, "Add shadows, outlines or effects.")}
</div>`;
}
