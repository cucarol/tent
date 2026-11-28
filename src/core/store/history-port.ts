import * as z from "zod/v4";

/** commit is an opaque immutable event identity, not a content fingerprint. */
export type DocumentVersion = { commit: string; path: string };
export const documentVersionSchema = z.strictObject({
  commit: z.string().regex(/^[a-f0-9]{64}$/),
  path: z.string().min(1),
});
export type DocumentChange = { path: string; raw: string | null };
export type CaptureMetadata = { operation: string };
export type CaptureResult = {
  commit: string | null;
  created: boolean;
  versions: DocumentVersion[];
};
export type HistoryChange = {
  objectId?: string;
  before?: DocumentVersion;
  after?: DocumentVersion;
};
export type HistoryCommit = {
  commit: string;
  time: string;
  parent?: string;
  operation?: string;
  objectIds: string[];
  changes: HistoryChange[];
};

export interface DocumentHistory {
  close(): Promise<void>;
  currentCommit(): Promise<string | null>;
  capture(changes: readonly DocumentChange[], metadata?: CaptureMetadata): Promise<CaptureResult>;
  read(version: DocumentVersion): Promise<string>;
  readVersions(versions: readonly DocumentVersion[]): Promise<string[]>;
  creationOrder(): Promise<Map<string, number>>;
  currentDocuments(): Promise<Map<string, { fingerprint: string; version: DocumentVersion }>>;
  retainedPaths(): Promise<string[]>;
  pathVersions(file: string): Promise<{ first?: DocumentVersion; latest?: DocumentVersion }>;
  nodeVersionPage(
    nodeId: string,
    start: number,
    limit: number,
  ): Promise<{ total: number; items: HistoryCommit[] }>;
  changesInRange(range?: { from?: string; to?: string }): Promise<HistoryCommit[]>;
}
