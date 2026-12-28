import * as fs from "fs";

export type IndexStatus = "ready" | "empty" | "missing" | "error";

export interface IndexHealth {
  status: IndexStatus;
  ready: boolean;
}

export function getIndexPath(): string {
  return process.env.VECTRA_INDEX_PATH || "./vectra_index";
}

/**
 * Cheap index readiness check for liveness/readiness probes.
 * Uses stat only: index.json can be hundreds of MB, so never read it here.
 */
export function checkIndexHealth(indexPath: string = getIndexPath()): IndexHealth {
  try {
    const stat = fs.statSync(`${indexPath}/index.json`);
    return stat.size > 0
      ? { status: "ready", ready: true }
      : { status: "empty", ready: false };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { status: "missing", ready: false };
    }
    return { status: "error", ready: false };
  }
}
