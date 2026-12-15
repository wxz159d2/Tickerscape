/**
 * IPC command and event types synchronized with docs/contracts/ipc.md
 * and apps/desktop/src-tauri/src/commands.rs + scenery.rs.
 */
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

export type PauseReason = "fullscreen_app" | "battery_saver" | null;

export interface WallpaperState {
  enabled: boolean;
  themeId: string;
  params: Record<string, number>;
  pause: PauseReason;
}

export interface PowerState {
  fullscreenApp: boolean;
  onBattery: boolean;
  batterySaver: boolean;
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
}

export interface AppFreezeEvent {
  on: boolean;
}

export interface IpcCommands {
  app_info: { args: Record<string, never>; result: AppInfo };
  list_providers: { args: Record<string, never>; result: ProviderInfo[] };
  test_provider: { args: { provider: string }; result: ProviderTestResult };
  search_assets: { args: { query: string }; result: AssetInfo[] };
  get_watchlist: { args: Record<string, never>; result: string[] };
  set_watchlist: { args: { assets: string[] }; result: WatchProblem[] };
  list_themes: { args: Record<string, never>; result: string[] };
  apply_theme: { args: { themeId: string }; result: void };
  set_wallpaper_enabled: { args: { enabled: boolean }; result: void };
  get_wallpaper_state: { args: Record<string, never>; result: WallpaperState };
  get_power_state: { args: Record<string, never>; result: PowerState };
  inspect_layer_pack: { args: { dir: string }; result: ImportReport };
}
