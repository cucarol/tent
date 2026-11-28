import { isDeepStrictEqual } from "node:util";
import { isNodeDocumentPath } from "../base/paths.js";
import { withFrontmatterCache, type FrontmatterCache } from "../base/frontmatter.js";
import { documentHeader } from "../graph/node-catalog.js";
import type { DocumentHistory, DocumentVersion } from "../store/history-port.js";
import { dirName, loadTent, baseName } from "../store/tree.js";
import { viewMeta, viewNodes, type ViewMeta } from "./view-graph.js";
import { nodeOpening } from "./node-opening.js";

type NodeChange = { id: string; before: ViewMeta | null; after: ViewMeta | null; edited?: true };
export type ViewEvent = {
  id: string;
  time: string;
  changes: NodeChange[];
};
type VersionedNode = { meta: ViewMeta; version: DocumentVersion };
type RetainedHeader = { header: string; body: string; opening: string; version: DocumentVersion };

export class ViewHistory {
  private readonly events: ViewEvent[] = [];
  private readonly positions = new Map<string, number>();
  private readonly headers = new Map<string, RetainedHeader>();
  private readonly revisions = new Map<string, Map<number, VersionedNode | null>>();
  private nodes = new Map<string, VersionedNode>();
  private paths = new Map<string, string>();
  private frontmatter: FrontmatterCache = new Map();

  constructor(private readonly history: DocumentHistory) {}

  get head(): string | null {
    return this.events.at(-1)?.id ?? null;
  }

  timeline(): readonly ViewEvent[] {
    return this.events;
  }

  current(): ReadonlyMap<string, VersionedNode> {
    return this.nodes;
  }

  eventNodes(id: string): readonly string[] {
    const position = this.positions.get(id);
    return position === undefined ? [] : this.events[position]!.changes.map((change) => change.id);
  }

  idAtPath(file: string): string | undefined {
    return this.paths.get(file);
  }

  since(id: string): readonly ViewEvent[] {
    const position = this.positions.get(id);
    return position === undefined ? [] : this.events.slice(position + 1);
  }

  node(id: string, event: string): VersionedNode | undefined {
    const position = this.positions.get(event);
    const revisions = this.revisions.get(id);
    if (position === undefined || !revisions) return;
    let result: VersionedNode | null = null;
    for (const [at, value] of revisions) {
      if (at > position) break;
      result = value;
    }
    return result ?? undefined;
  }

  async update(): Promise<readonly ViewEvent[]> {
    const head = this.head;
    if (head === (await this.history.currentCommit())) return [];
    const commits = await this.history.changesInRange(head ? { from: head } : undefined);
    if (!commits.length) return [];
    const creationOrder = await this.history.creationOrder();
    const versions = commits.flatMap(({ changes }) =>
      changes.flatMap(({ after }) => (after && isNodeDocumentPath(after.path) ? [after] : [])),
    );
    const raws = await this.history.readVersions(versions);
    const headers = new Map(
      versions.map((version, i) => {
        const raw = raws[i]!;
        const header = documentHeader(raw);
        const body = raw.slice(header.length);
        return [version, { header, body, opening: nodeOpening(body), version }];
      }),
    );
    const start = this.events.length;
    for (const commit of commits) {
      const position = this.events.length;
      const nodes: NodeChange[] = [];
      const bodies = new Map<string, string>();
      for (const { objectId, before } of commit.changes) {
        const old = before && this.headers.get(before.path);
        if (objectId && old) bodies.set(objectId, old.body);
      }
      for (const { before } of commit.changes)
        if (before && isNodeDocumentPath(before.path)) this.headers.delete(before.path);
      for (const { after } of commit.changes)
        if (after && headers.has(after)) this.headers.set(after.path, headers.get(after)!);
      const changed = new Set(
        commit.changes.flatMap(({ objectId, before, after }) =>
          objectId && isNodeDocumentPath((after ?? before)!.path) ? [objectId] : [],
        ),
      );
      const next = await this.snapshot(creationOrder);
      for (const [id, node] of next) {
        const before = this.nodes.get(id)?.meta ?? null;
        if (!changed.has(id) && isDeepStrictEqual(before, node.meta)) continue;
        const old = bodies.get(id);
        const edited = old !== undefined && old !== this.headers.get(node.version.path)?.body;
        nodes.push({ id, before, after: node.meta, ...(edited ? { edited: true as const } : {}) });
        this.remember(id, position, node);
      }
      for (const [id, node] of this.nodes) {
        if (next.has(id)) continue;
        nodes.push({ id, before: node.meta, after: null });
        this.remember(id, position, null);
      }
      // The page can recover sibling order from each id's first appearance.
      nodes.sort((a, b) => creationOrder.get(a.id)! - creationOrder.get(b.id)!);
      const changes = nodes;
      this.nodes = next;
      this.paths = new Map([...next].map(([id, node]) => [node.version.path, id]));
      this.positions.set(commit.commit, position);
      this.events.push({ id: commit.commit, time: commit.time, changes });
    }
    return this.events.slice(start);
  }

  private remember(id: string, position: number, node: VersionedNode | null) {
    let revisions = this.revisions.get(id);
    if (!revisions) this.revisions.set(id, (revisions = new Map()));
    revisions.set(position, node);
  }

  private async snapshot(creationOrder: Map<string, number>) {
    const directories = new Map<string, Map<string, { name: string; isDir: boolean }>>();
    for (const file of this.headers.keys()) {
      let entry = file;
      let isDir = false;
      while (entry) {
        const directory = dirName(entry);
        let children = directories.get(directory);
        if (!children) directories.set(directory, (children = new Map()));
        const name = baseName(entry);
        if (children.has(name)) break;
        children.set(name, { name, isDir });
        entry = directory;
        isDir = true;
      }
    }
    const { result, used } = await withFrontmatterCache(this.frontmatter, () =>
      loadTent({
        listDir: async (dir) => [...(directories.get(dir)?.values() ?? [])],
        readFile: async (file) => this.headers.get(file)!.header,
        history: { creationOrder: async () => creationOrder },
      }),
    );
    this.frontmatter = used;
    return new Map(
      viewNodes(result).map((node) => {
        const { opening, version } = this.headers.get(node.file)!;
        return [node.id, { meta: viewMeta(node, opening), version }];
      }),
    );
  }
}
