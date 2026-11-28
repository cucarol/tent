import { AsyncLocalStorage } from "node:async_hooks";
import { withFrontmatterCache } from "../core/base/frontmatter.js";
import { withMarkdownSyntaxCache } from "../core/base/markdown-syntax.js";
import { withFileReadScope } from "./file-state-cache.js";
import { withPersistedCache } from "./persisted-cache.js";

const activeRoot = new AsyncLocalStorage<string>();

export async function withDocumentHeaderCache<T>(systemRoot: string, action: () => Promise<T>) {
  return withFileReadScope(() => {
    if (activeRoot.getStore() === systemRoot) return action();
    // Bump a version when its YAML grammar or Markdown extraction rules change.
    return activeRoot.run(systemRoot, () =>
      withPersistedCache(systemRoot, "markdown-syntax.bin", 4, withMarkdownSyntaxCache, () =>
        withPersistedCache(systemRoot, "document-headers.bin", 2, withFrontmatterCache, action),
      ),
    );
  });
}
