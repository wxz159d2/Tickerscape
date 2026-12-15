import { invoke } from "@tauri-apps/api/core";
import type { AppInfo, ImportReport, ProviderInfo } from "@tickerscape/contracts";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && typeof window.__TAURI_INTERNALS__ !== "undefined";
}

export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_info");
}

export async function listProviders(): Promise<ProviderInfo[]> {
  return invoke<ProviderInfo[]>("list_providers");
}

export async function inspectLayerPack(dir: string): Promise<ImportReport> {
  return invoke<ImportReport>("inspect_layer_pack", { dir });
}
