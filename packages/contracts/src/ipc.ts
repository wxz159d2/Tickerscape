/**
 * IPC command and event types synchronized with docs/contracts/ipc.md
 * and apps/desktop/src-tauri/src/commands.rs + scenery.rs.
 */
import type { QualityLevel } from "./theme-protocol.ts";
import type { ImportReport } from "./layer-pack.ts";

export interface AppInfo {
  version: string;
  os: string;
}

export type Market =
  "crypto" | "us_stock" | "precious_metal" | "fx" | "crude_oil" | "global_index" | "tw_stock";

export type LicenseTier = "A" | "B" | "C";

export interface LicenseInfo {
  tier: LicenseTier;
  needsBrokerageAccount: boolean;
  delayed: boolean;
  attribution?: string | null;
  termsUrl: string;
  verifiedOn: string;
}

export interface RateLimit {
  perMinute?: number | null;
  perDay?: number | null;
  maxSubscriptions?: number | null;
}

export interface ProviderInfo {
  id: string;
  markets: Market[];
  needsKey: boolean;
  /** The key comes with a secret, entered in a second field. */
  needsSecret: boolean;
  /** Whether a key is saved; the key itself never reaches the UI. */
  hasKey: boolean;
  license: LicenseInfo;
  rateLimit?: RateLimit;
  guideId: string;
}

export type ProviderTestResult =
  | { state: "ok"; realtime: boolean; assetCount?: number | null; quotaLeft?: number | null }
  | { state: "invalidKey" }
  | { state: "serviceNotInstalled" }
  | { state: "serviceNotLoggedIn" }
  | { state: "onboardingIncomplete" }
  | { state: "unreachable" };

/** SinoPac's program, run by Tickerscape (decision 0013). */
export interface ShioajiServiceState {
  available: boolean;
  installed: boolean;
  version: string | null;
  downloadUrl: string | null;
  downloadBytes: number | null;
  /** The installed program, to allow in security software. */
  programPath: string | null;
  phase: "stopped" | "starting" | "running" | "failed";
  problem:
    | "not_installed"
    | "invalid_key"
    | "onboarding_incomplete"
    | "unreachable"
    | "too_many_starts"
    | "failed"
    | null;
}

/** Payload of `service://shioaji-download`. */
export interface ShioajiDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
}

export interface AssetInfo {
  id: string;
  name: string;
  market: Market;
}

export const WATCH_PROBLEM_REASONS = [
  "invalid_id",
  "unknown_asset",
  "no_provider",
  "key_missing",
  "service_not_installed",
  "rate_limited",
  "network",
  "rejected",
] as const;
export type WatchProblemReason = (typeof WATCH_PROBLEM_REASONS)[number];

export interface WatchProblem {
  asset: string | null;
  provider: string | null;
  reason: WatchProblemReason;
  detail: string | null;
}

/** Per-asset volume pace status shown in the watchlist UI (decision 0023). */
export type VolumeStatusInfo =
  | { state: "no_data" }
  | { state: "warming_up"; isTicks: boolean }
  | { state: "thin"; isTicks: boolean }
  | { state: "ready"; multiple: number; isTicks: boolean };

export type PauseReason =
  "fullscreen_app" | "battery_saver" | "on_battery" | "covered" | "locked" | null;

export interface WallpaperState {
  enabled: boolean;
  themeId: string;
  params: Record<string, number>;
  pause: PauseReason;
  frozen: boolean;
  quality: QualityLevel;
  previewExpiresAt?: number | null;
}

/** What moves the picture: made-up slow changes, or the quotes of the watchlist. */
export type SceneSource = "ambient" | "market";

/** Character of the ambient source. */
export type SceneMood = "wander" | "serene" | "sunny" | "lively" | "misty";

export interface Scene {
  source: SceneSource;
  mood: SceneMood;
}

/** How the wallpaper moves between themes on its own. */
export type RotationMode = "off" | "sequential" | "random";

export interface ThemeRotation {
  mode: RotationMode;
  /** 1..1440; only time the wallpaper is actually shown counts. */
  intervalMinutes: number;
  /** Gallery theme ids taking part, in order; fewer than two means no rotation. */
  themes: string[];
}

export interface WallpaperPreviewResult {
  expiresAt: number | null;
}

export interface PeekHotkeyState {
  accelerator: string | null;
  conflict: boolean;
}

export interface PeekRow {
  asset: string;
  /** Kept as text for precision; `null` until the first quote. */
  price: string | null;
  changePct: number | null;
  delayed: boolean;
  closed: boolean;
}

/** What the decoder card shows. */
export interface PeekCard {
  source: SceneSource;
  locale: string | null;
  rows: PeekRow[];
  /** Watched assets that do not fit. */
  more: number;
}

export interface BossHotkeyState {
  accelerator: string | null;
  frozen: boolean;
  conflict: boolean;
}

export interface PowerState {
  fullscreenApp: boolean;
  onBattery: boolean;
  batterySaver: boolean;
  locked: boolean;
}

export interface DataHealthEvent {
  provider: string;
  state: "ok" | "delayed" | "down";
  quotaLeft?: number;
}

export interface DataQuoteEvent {
  asset: string;
  /** Decimal string from Rust `rust_decimal::Decimal` to preserve precision. */
  price: string;
  changePct: number;
  volume?: number | null;
  ts: number;
  delayed: boolean;
  /** Session high so far, as a decimal string; absent when the source does not send it. */
  dayHigh?: string;
  /** Session low so far, as a decimal string; absent when the source does not send it. */
  dayLow?: string;
  /** Volume traded since the previous quote for this asset, in the source's units. */
  volumeDelta?: number;
  /** True when `volumeDelta` counts price updates rather than traded volume (FX). */
  volumeIsTicks?: boolean;
}

export interface AppFreezeEvent {
  on: boolean;
}

export type BindingCurve = "linear" | "sigmoid" | "step";

export interface Binding {
  signal: string;
  param: string;
  curve?: BindingCurve;
  smooth?: string | null;
  invert?: boolean;
  range?: [number, number] | null;
}

export interface WallpaperEnabledEvent {
  enabled: boolean;
}

/** `wallpaper://active-theme`: the wallpaper switched theme on its own (rotation). */
export interface ActiveThemeEvent {
  themeId: string;
}

export interface ActiveLayerPack {
  pack: ImportReport["pack"];
  /** Map from layer filename (e.g. `00-background.png`) to PNG `data:image/png;base64,...` URI. */
  files: Record<string, string>;
}

export interface IpcCommands {
  app_info: { args: Record<string, never>; result: AppInfo };
  list_providers: { args: Record<string, never>; result: ProviderInfo[] };
  test_provider: { args: { provider: string }; result: ProviderTestResult };
  save_api_key: {
    args: { provider: string; key: string; secret?: string };
    result: ProviderTestResult;
  };
  remove_api_key: { args: { provider: string }; result: void };
  get_shioaji_service: { args: Record<string, never>; result: ShioajiServiceState };
  install_shioaji_service: { args: Record<string, never>; result: ShioajiServiceState };
  remove_shioaji_service: { args: Record<string, never>; result: ShioajiServiceState };
  search_assets: { args: { query: string }; result: AssetInfo[] };
  get_watchlist: { args: Record<string, never>; result: string[] };
  set_watchlist: { args: { assets: string[] }; result: WatchProblem[] };
  get_scene_source: { args: Record<string, never>; result: Scene };
  set_scene_source: { args: { scene: Scene }; result: WatchProblem[] };
  get_volume_statuses: { args: Record<string, never>; result: Record<string, VolumeStatusInfo> };
  list_themes: { args: Record<string, never>; result: string[] };
  apply_theme: { args: { themeId: string }; result: void };
  set_quality: { args: { quality: QualityLevel }; result: void };
  set_wallpaper_enabled: { args: { enabled: boolean }; result: void };
  get_locale: { args: Record<string, never>; result: string | null };
  set_locale: { args: { locale: string }; result: void };
  get_wallpaper_state: { args: Record<string, never>; result: WallpaperState };
  get_boss_hotkey: { args: Record<string, never>; result: BossHotkeyState };
  set_boss_hotkey: { args: { accelerator: string }; result: void };
  set_boss_hotkey_suspended: { args: { suspended: boolean }; result: void };
  get_peek_hotkey: { args: Record<string, never>; result: PeekHotkeyState };
  set_peek_hotkey: { args: { accelerator: string }; result: void };
  get_peek: { args: Record<string, never>; result: PeekCard };
  show_peek: { args: Record<string, never>; result: void };
  get_autostart: { args: Record<string, never>; result: boolean };
  set_autostart: { args: { enabled: boolean }; result: void };
  set_freeze: { args: { on: boolean }; result: void };
  get_rotation: { args: Record<string, never>; result: ThemeRotation };
  set_rotation: { args: { rotation: ThemeRotation }; result: ThemeRotation };
  get_bindings: { args: { themeId: string }; result: Binding[] };
  set_bindings: { args: { themeId: string; bindings: Binding[] }; result: void };
  reset_bindings: { args: { themeId: string }; result: Binding[] };
  get_power_state: { args: Record<string, never>; result: PowerState };
  get_health: { args: Record<string, never>; result: DataHealthEvent[] };
  inspect_layer_pack: { args: { dir: string }; result: ImportReport };
  apply_layer_pack: { args: { dir: string }; result: ImportReport };
  get_active_layer_pack: { args: Record<string, never>; result: ActiveLayerPack | null };
}
