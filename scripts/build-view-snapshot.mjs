import esbuild from "esbuild";
import * as fs from "node:fs/promises";
import path from "node:path";

export async function buildViewSnapshot(root, output) {
  const web = path.join(root, "web");
  const shared = { absWorkingDir: web, bundle: true, write: false, logLevel: "warning" };
  const licenses = [
    "LICENSE",
    "web/fonts/OFL.txt",
    "web/vendor/marked.LICENSE.md",
    "web/vendor/perfect-freehand.LICENSE",
    "web/vendor/purify.LICENSE",
  ];
  const [html, icon, script, styles, notices] = await Promise.all([
    fs.readFile(path.join(web, "index.html"), "utf8"),
    fs.readFile(path.join(web, "favicon.svg")),
    esbuild.build({ ...shared, entryPoints: ["app.js"], format: "iife", minify: true }),
    esbuild.build({ ...shared, entryPoints: ["styles.css"], loader: { ".woff2": "dataurl" } }),
    Promise.all(licenses.map((file) => fs.readFile(path.join(root, file), "utf8"))),
  ]);
  const theme = /<script>([\s\S]*?)<\/script>/.exec(html);
  const stylesheet = '<link rel="stylesheet" href="styles.css" />';
  const module = '<script type="module" src="app.js"></script>';
  if (!theme || !html.includes(stylesheet) || !html.includes(module) || !html.includes("</body>"))
    throw new Error("Cannot inline the Tent page");
  const javascript = (theme[1] + "\n" + script.outputFiles[0].text).replace(
    /<\/script/gi,
    "<\\/script",
  );
  const template = html
    .replace(
      "<!doctype html>",
      () => `<!doctype html>\n<!--\n${notices.join("\n\n").replaceAll("-->", "--&gt;")}\n-->`,
    )
    .replace(theme[0], "")
    .replace(module, "")
    .replace(stylesheet, () => `<style>\n${styles.outputFiles[0].text}</style>`)
    .replaceAll('"favicon.svg"', `"data:image/svg+xml;base64,${icon.toString("base64")}"`)
    .replace(
      "</body>",
      () =>
        `<script id="tent-snapshot" type="application/json"></script>\n<script>\n${javascript}</script>\n</body>`,
    );
  await fs.writeFile(output, template, "utf8");
}
