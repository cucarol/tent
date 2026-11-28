import { materialLocator } from "./material.js";

import type { MaterialCoverage } from "./material-coverage-match.js";
export {
  isTentWorkspacePath,
  materialCoverageContains,
  type MaterialCoverage,
} from "./material-coverage-match.js";

export function materialCoverage(address: string): MaterialCoverage | undefined {
  try {
    const locator = materialLocator(address);
    if (locator.directory) return { kind: "directory", prefix: locator.target };
    if (locator.prefix) return { kind: "prefix", prefix: locator.target.slice(0, -1) };
    return { kind: "file", prefix: locator.target };
  } catch {
    return undefined;
  }
}
