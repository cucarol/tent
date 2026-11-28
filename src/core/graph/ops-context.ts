import type { FsAdapter } from "../store/adapter.js";
import type { RandomSource } from "../base/id.js";

export interface OpsEnv {
  fs: FsAdapter;
  rand?: RandomSource;
}
