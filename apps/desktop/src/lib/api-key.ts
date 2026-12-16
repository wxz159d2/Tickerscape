import type { ProviderTestResult } from "@tickerscape/contracts";

export const API_KEY_ERROR_CODES = [
  "empty_key",
  "key_not_needed",
  "keychain_unavailable",
] as const;

export type ApiKeyErrorCode = (typeof API_KEY_ERROR_CODES)[number];

/**
 * Extracts a known fixed API key IPC error code from an unknown thrown value.
 * Never returns raw user input or secrets.
 */
export function parseApiKeyErrorCode(err: unknown): ApiKeyErrorCode | null {
  const raw = (err instanceof Error ? err.message : String(err)).trim();
  for (const code of API_KEY_ERROR_CODES) {
    if (raw === code) return code;
  }
  return null;
}

/**
 * Per IPC contract, `save_api_key` only persists the key when result state is `"ok"`.
 */
export function isApiKeySaved(res: ProviderTestResult): boolean {
  return res.state === "ok";
}
