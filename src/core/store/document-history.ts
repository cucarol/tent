import { isNodeDocumentPath } from "../base/paths.js";

export function isHistoryDocument(file: string): boolean {
  return isNodeDocumentPath(file);
}
