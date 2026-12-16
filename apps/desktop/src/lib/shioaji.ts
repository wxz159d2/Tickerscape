import type { ShioajiDownloadProgress } from "@tickerscape/contracts";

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
