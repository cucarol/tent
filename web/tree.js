
/**
 * @typedef {{id: string, type: "goal" | "prompt" | "output", name: string, parent: string | null,
 *   opening: string | null, files: string[]}} Meta
 * @typedef {{id: string, type: Meta["type"], meta: Meta, parent: TNode | null, prompts: TNode[],
 *   goals: TNode[], outputs: TNode[], depth: number, done: boolean,
 *   ghost: boolean}} TNode
 * @typedef {{byId: Map<string, TNode>, roots: TNode[]}} Tree
 */

/**
 * @param {Meta[]} metas @param {{changes?: {id?: string}[]}[]} [timeline]
 * @param {Record<string, string[]>} [order]
 * @returns {Tree}
 */
export function buildTree(metas, timeline = [], order = {}) {
  /** @type {Map<string, number>} */
  const born = new Map();
  for (const event of timeline) for (const change of event.changes ?? []) if (!born.has(change.id)) born.set(change.id, born.size);
  const rank = (/** @type {Meta} */ m, /** @type {number} */ i) => born.get(m.id) ?? born.size + i;
  metas = metas.map((m, i) => ({ m, r: rank(m, i) })).sort((a, b) => a.r - b.r).map(({ m }) => m);
  /** @type {Map<string, TNode>} */
  const byId = new Map();
  for (const meta of metas)
    byId.set(meta.id, {
      id: meta.id,
      type: meta.type,
      meta,
      parent: null,
      prompts: [],
      goals: [],
      outputs: [],
      depth: 0,
      done: false,
      ghost: !!(/** @type {any} */ (meta).ghost),
    });
  const roots = [];
  for (const meta of metas) {
    const node = /** @type {TNode} */ (byId.get(meta.id));
    const parent = meta.parent ? byId.get(meta.parent) : undefined;
    if (!parent) {
      roots.push(node);
      continue;
    }
    node.parent = parent;
    (meta.type === "prompt" ? parent.prompts : meta.type === "goal" ? parent.goals : parent.outputs).push(node);
  }
  for (const [id, ids] of Object.entries(order)) {
    const goals = byId.get(id)?.goals;
    if (!goals || goals.length < 2) continue;
    const at = new Map(ids.map((g, i) => [g, i]));
    goals.sort((a, b) => (at.get(a.id) ?? ids.length) - (at.get(b.id) ?? ids.length));
  }
  /** @param {TNode} node @param {number} depth */
  const visit = (node, depth) => {
    node.depth = depth;
    for (const child of children(node)) visit(child, depth + 1);
    node.done = node.outputs.some((o) => !o.ghost) || node.goals.some((g) => g.done);
  };
  for (const root of roots) visit(root, 0);
  return { byId, roots };
}

/** @param {TNode} node */
export const children = (node) => [...node.prompts, ...node.goals, ...node.outputs];

/** @param {TNode} node */
export function ancestors(node) {
  const out = [];
  for (let up = node.parent; up; up = up.parent) out.push(up);
  return out;
}

/** @param {TNode} node @param {TNode[]} [out] */
export function descendants(node, out = []) {
  for (const child of children(node)) {
    out.push(child);
    descendants(child, out);
  }
  return out;
}

/** @param {TNode} node */
export function limitChain(node) {
  const goals = node.type === "goal" ? [node, ...ancestors(node)] : ancestors(node);
  return goals
    .map((goal) => ({ goal, prompts: goal.prompts.filter((p) => p !== node && !p.ghost) }))
    .filter((link) => link.prompts.length);
}
