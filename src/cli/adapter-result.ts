import type { NodeFs } from "../fs/node-fs.js";

export async function adapterResult<T>(
  action: (opened: (fs: NodeFs) => void) => Promise<T>,
): Promise<T> {
  const adapters = new Set<NodeFs>();
  try {
    return await action((fs) => {
      adapters.add(fs);
    });
  } finally {
    await Promise.all([...adapters].map((fs) => fs.close()));
  }
}
