import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "vendor", "cross-agent");
const parts = ["src", "bin", "dsh", "package.json"];

export async function vendorCrossAgent(source) {
  const from = path.resolve(source);
  const pkg = JSON.parse(await fs.readFile(path.join(from, "package.json"), "utf8"));
  if (pkg.name !== "cross-agent") throw new Error(`${from} is not a cross-agent checkout.`);
  // The CUCAI repository keeps one LICENSE at its root for every project in it.
  const license = [path.join(from, "LICENSE"), path.join(from, "..", "LICENSE")];
  const licenseFile = (
    await Promise.all(
      license.map((file) =>
        fs.access(file).then(
          () => file,
          () => null,
        ),
      ),
    )
  ).find(Boolean);
  if (!licenseFile) throw new Error(`No LICENSE in ${from} or the folder above it.`);
  await fs.rm(target, { recursive: true, force: true });
  await fs.mkdir(target, { recursive: true });
  for (const part of parts)
    await fs.cp(path.join(from, part), path.join(target, part), {
      recursive: true,
      filter: (file) => !/(?:^|[\\/])node_modules(?:[\\/]|$)/.test(path.relative(from, file)),
    });
  await fs.copyFile(licenseFile, path.join(target, "LICENSE"));
  return { version: pkg.version, target };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3)
    throw new Error("Usage: node scripts/vendor-cross-agent.mjs <path to cross-agent>");
  const { version, target: written } = await vendorCrossAgent(process.argv[2]);
  process.stdout.write(`cross-agent ${version} -> ${path.relative(root, written)}\n`);
}
