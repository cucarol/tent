import * as fs from "node:fs/promises";
import * as path from "node:path";
import { linkedMainCheckout, readGitCheckout } from "./git-checkout.js";

type TentRootProbe = (root: string) => Promise<boolean>;

const stat = (filename: string) =>
  fs.stat(filename).catch((error) => {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    return undefined;
  });

export async function discoverTentSystemRoot(
  cwd: string,
  probe: TentRootProbe,
  stopAt?: string,
): Promise<string | undefined> {
  const start = path.resolve(cwd);
  const boundary = stopAt ? path.resolve(stopAt) : undefined;
  let candidate: string | undefined;
  let search = true;
  for (let dir = start; ; dir = path.dirname(dir)) {
    const checkout = await readGitCheckout(dir);
    if (checkout?.linked) {
      const main = await linkedMainCheckout(checkout);
      if (!main) return undefined;
      const counterpart = (folder: string) => path.join(main, path.relative(dir, folder));
      return discoverTentSystemRoot(
        counterpart(start),
        probe,
        boundary ? counterpart(boundary) : main,
      );
    }
    if (
      !checkout &&
      (await stat(path.join(dir, "HEAD")))?.isFile() &&
      (await stat(path.join(dir, "objects")))?.isDirectory() &&
      (await stat(path.join(dir, "refs")))?.isDirectory()
    )
      return undefined;
    if (search && !candidate) {
      const child = path.join(dir, ".tent");
      if (await probe(dir)) candidate = dir;
      else if (await probe(child)) candidate = child;
    }
    if (checkout) return candidate;
    if (dir === boundary) search = false;
    if (dir === path.dirname(dir)) return undefined;
  }
}

export async function mainWorkspaceDirectory(
  directory: string,
  checkoutRoot: string,
): Promise<string> {
  const checkout = await readGitCheckout(checkoutRoot);
  if (!checkout?.linked) return directory;
  const main = await linkedMainCheckout(checkout);
  if (!main) throw new Error("Cannot find the main Git checkout for " + checkoutRoot);
  return path.join(main, path.relative(checkoutRoot, directory));
}
