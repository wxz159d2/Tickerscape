/**
 * IPC command and event types synchronized with docs/contracts/ipc.md
 * and apps/desktop/src-tauri/src/commands.rs.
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

export interface ProviderInfo {
  id: string;
  markets: Market[];
  needsKey: boolean;
  /** Whether a key is saved; the key itself never reaches the UI. */
  hasKey: boolean;
  license: LicenseInfo;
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

export interface DataHealthEvent {
  provider: string;
  state: "ok" | "delayed" | "down";
  quotaLeft?: number;
}

export interface DataQuoteEvent {
  asset: string;
  price: number;
  changePct: number;
  ts: number;
  delayed: boolean;
}

export interface AppFreezeEvent {
  on: boolean;
}

export interface IpcCommands {
  app_info: { args: Record<string, never>; result: AppInfo };
  list_providers: { args: Record<string, never>; result: ProviderInfo[] };
  inspect_layer_pack: { args: { dir: string }; result: ImportReport };
}
