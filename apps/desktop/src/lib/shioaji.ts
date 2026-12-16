import type {
  ShioajiDownloadProgress,
  ShioajiServiceState,
  WatchProblem,
} from "@tickerscape/contracts";

export const SHIOAJI_ERROR_CODES = [
  "unsupported_platform",
  "download_failed",
  "checksum_mismatch",
  "disk_error",
] as const;

export type ShioajiErrorCode = (typeof SHIOAJI_ERROR_CODES)[number];

/**
 * Extracts a known fixed Shioaji service IPC error code from an unknown thrown value.
 */
export function parseShioajiErrorCode(err: unknown): ShioajiErrorCode | null {
  const raw = (err instanceof Error ? err.message : String(err)).trim();
  for (const code of SHIOAJI_ERROR_CODES) {
    if (raw === code) return code;
  }
  return null;
}

/**
 * Formats byte count into a human-readable size string (KB / MB).
 */
export function formatDownloadSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

/**
 * Computes clamped download progress percentage in [0, 100].
 */
export function downloadProgressPct(progress: ShioajiDownloadProgress | null): number {
  if (!progress || progress.totalBytes <= 0) return 0;
  const pct = (progress.receivedBytes / progress.totalBytes) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

/**
 * Returns true while the managed service is still booting and should be polled.
 */
export function shouldPollShioajiPhase(state: ShioajiServiceState | null): boolean {
  return state?.phase === "starting";
}

export interface ShioajiRefreshController {
  refresh(): Promise<ShioajiServiceState | null>;
  dispose(): void;
}

/**
 * Fetches `get_shioaji_service` and automatically continues polling while
 * `phase === "starting"` until a terminal state (`running`, `stopped`, `failed`) arrives.
 */
export function createShioajiRefreshController(
  fetchState: () => Promise<ShioajiServiceState>,
  onUpdate: (state: ShioajiServiceState | null) => void,
  pollIntervalMs = 1500,
): ShioajiRefreshController {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  async function refresh(): Promise<ShioajiServiceState | null> {
    if (disposed) return null;
    clearTimer();
    try {
      const next = await fetchState();
      if (disposed) return null;
      onUpdate(next);
      if (shouldPollShioajiPhase(next)) {
        timer = setTimeout(() => {
          void refresh();
        }, pollIntervalMs);
      }
      return next;
    } catch {
      if (!disposed) onUpdate(null);
      return null;
    }
  }

  return {
    refresh,
    dispose() {
      disposed = true;
      clearTimer();
    },
  };
}

/**
 * After removing the managed Shioaji service, re-submits any saved watchlist
 * so the core reports `service_not_installed` problems immediately.
 */
export async function resyncWatchlistAfterServiceRemoval(
  loadWatchlist: () => Promise<string[]>,
  syncWatchlist: (assets: string[]) => Promise<WatchProblem[]>,
): Promise<WatchProblem[]> {
  const saved = await loadWatchlist();
  if (saved.length === 0) return [];
  return syncWatchlist(saved);
}
