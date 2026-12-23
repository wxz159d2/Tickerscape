import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  ActiveThemeEvent,
  AppFreezeEvent,
  AppInfo,
  AssetInfo,
  Binding,
  BossHotkeyState,
  PeekCard,
  PeekHotkeyState,
  DataHealthEvent,
  DataQuoteEvent,
  ImportReport,
  PowerState,
  ProviderInfo,
  ProviderTestResult,
  ShioajiDownloadProgress,
  ShioajiServiceState,
  QualityLevel,
  Scene,
  ThemeRotation,
  VolumeStatusInfo,
  WallpaperEnabledEvent,
  WallpaperPreviewResult,
  WallpaperState,
  WatchProblem,
} from "@tickerscape/contracts";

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

export async function saveApiKey(
  provider: string,
  key: string,
  secret?: string,
): Promise<ProviderTestResult> {
  return invoke<ProviderTestResult>(
    "save_api_key",
    secret !== undefined ? { provider, key, secret } : { provider, key },
  );
}

export async function getShioajiService(): Promise<ShioajiServiceState> {
  return invoke<ShioajiServiceState>("get_shioaji_service");
}

export async function installShioajiService(): Promise<ShioajiServiceState> {
  return invoke<ShioajiServiceState>("install_shioaji_service");
}

export async function removeShioajiService(): Promise<ShioajiServiceState> {
  return invoke<ShioajiServiceState>("remove_shioaji_service");
}

export async function removeApiKey(provider: string): Promise<void> {
  return invoke<void>("remove_api_key", { provider });
}

export async function testProvider(provider: string): Promise<ProviderTestResult> {
  return invoke<ProviderTestResult>("test_provider", { provider });
}

export async function searchAssets(query: string): Promise<AssetInfo[]> {
  return invoke<AssetInfo[]>("search_assets", { query });
}

export async function getWatchlist(): Promise<string[]> {
  return invoke<string[]>("get_watchlist");
}

export async function setWatchlist(assets: string[]): Promise<WatchProblem[]> {
  return invoke<WatchProblem[]>("set_watchlist", { assets });
}

export async function getSceneSource(): Promise<Scene> {
  return invoke<Scene>("get_scene_source");
}

export async function setSceneSource(scene: Scene): Promise<WatchProblem[]> {
  return invoke<WatchProblem[]>("set_scene_source", { scene });
}

export async function getVolumeStatuses(): Promise<Record<string, VolumeStatusInfo>> {
  return invoke<Record<string, VolumeStatusInfo>>("get_volume_statuses");
}

export async function listThemes(): Promise<string[]> {
  return invoke<string[]>("list_themes");
}

export async function applyTheme(themeId: string): Promise<void> {
  return invoke<void>("apply_theme", { themeId });
}

export async function setWallpaperEnabled(enabled: boolean): Promise<void> {
  return invoke<void>("set_wallpaper_enabled", { enabled });
}

export async function getLocale(): Promise<string | null> {
  return invoke<string | null>("get_locale");
}

export async function setLocale(locale: string): Promise<void> {
  return invoke<void>("set_locale", { locale });
}

export async function setQuality(quality: QualityLevel): Promise<void> {
  return invoke<void>("set_quality", { quality });
}

export async function getRotation(): Promise<ThemeRotation> {
  return invoke<ThemeRotation>("get_rotation");
}

export async function setRotation(rotation: ThemeRotation): Promise<ThemeRotation> {
  return invoke<ThemeRotation>("set_rotation", { rotation });
}

export async function listenActiveTheme(
  handler: (event: ActiveThemeEvent) => void,
): Promise<UnlistenFn> {
  return listen<ActiveThemeEvent>("wallpaper://active-theme", (event) => {
    handler(event.payload);
  });
}

export async function getWallpaperState(): Promise<WallpaperState> {
  return invoke<WallpaperState>("get_wallpaper_state");
}

export async function setWallpaperPreview(
  params: Record<string, number> | null,
  durationSecs = 180,
  event: string | null = null,
): Promise<WallpaperPreviewResult> {
  return invoke<WallpaperPreviewResult>("set_wallpaper_preview", {
    params,
    durationSecs,
    event,
  });
}

export async function getBossHotkey(): Promise<BossHotkeyState> {
  return invoke<BossHotkeyState>("get_boss_hotkey");
}

export async function setBossHotkey(accelerator: string): Promise<void> {
  return invoke<void>("set_boss_hotkey", { accelerator });
}

export async function getPeekHotkey(): Promise<PeekHotkeyState> {
  return invoke<PeekHotkeyState>("get_peek_hotkey");
}

export async function setPeekHotkey(accelerator: string): Promise<void> {
  return invoke<void>("set_peek_hotkey", { accelerator });
}

export async function getPeek(): Promise<PeekCard> {
  return invoke<PeekCard>("get_peek");
}

export async function showPeek(): Promise<void> {
  return invoke<void>("show_peek");
}

export async function getAutostart(): Promise<boolean> {
  return invoke<boolean>("get_autostart");
}

export async function setAutostart(enabled: boolean): Promise<void> {
  return invoke<void>("set_autostart", { enabled });
}

export async function setBossHotkeySuspended(suspended: boolean): Promise<void> {
  return invoke<void>("set_boss_hotkey_suspended", { suspended });
}

export async function setFreeze(on: boolean): Promise<void> {
  return invoke<void>("set_freeze", { on });
}

export async function getBindings(themeId: string): Promise<Binding[]> {
  return invoke<Binding[]>("get_bindings", { themeId });
}

export async function setBindings(themeId: string, bindings: Binding[]): Promise<void> {
  return invoke<void>("set_bindings", { themeId, bindings });
}

export async function resetBindings(themeId: string): Promise<Binding[]> {
  return invoke<Binding[]>("reset_bindings", { themeId });
}

export async function getPowerState(): Promise<PowerState> {
  return invoke<PowerState>("get_power_state");
}

export async function getHealth(): Promise<DataHealthEvent[]> {
  return invoke<DataHealthEvent[]>("get_health");
}

export async function inspectLayerPack(dir: string): Promise<ImportReport> {
  return invoke<ImportReport>("inspect_layer_pack", { dir });
}

export async function applyLayerPack(dir: string): Promise<ImportReport> {
  return invoke<ImportReport>("apply_layer_pack", { dir });
}

export async function listenQuotes(handler: (quote: DataQuoteEvent) => void): Promise<UnlistenFn> {
  return listen<DataQuoteEvent>("data://quote", (event) => {
    handler(event.payload);
  });
}

export async function listenHealth(
  handler: (health: DataHealthEvent) => void,
): Promise<UnlistenFn> {
  return listen<DataHealthEvent>("data://health", (event) => {
    handler(event.payload);
  });
}

export async function listenShioajiDownload(
  handler: (progress: ShioajiDownloadProgress) => void,
): Promise<UnlistenFn> {
  return listen<ShioajiDownloadProgress>("service://shioaji-download", (event) => {
    handler(event.payload);
  });
}

export async function listenWallpaperEnabled(
  handler: (event: WallpaperEnabledEvent) => void,
): Promise<UnlistenFn> {
  return listen<WallpaperEnabledEvent>("wallpaper://enabled", (event) => {
    handler(event.payload);
  });
}

export async function listenFreeze(handler: (event: AppFreezeEvent) => void): Promise<UnlistenFn> {
  return listen<AppFreezeEvent>("app://freeze", (event) => {
    handler(event.payload);
  });
}
