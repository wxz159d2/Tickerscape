/**
 * Supported UI and theme locales (docs/contracts/theme-protocol.md & docs/conventions/i18n.md).
 */
export const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type Locale = (typeof LOCALES)[number];

export type SessionState = "pre" | "open" | "post" | "closed";

/** How much drawing effort a theme may use; `auto` follows the measured GPU time. */
export type QualityLevel = "auto" | "low" | "medium" | "high";

/**
 * Messages sent from the host (core/runtime) to a sandboxed theme iframe.
 * Never contains API keys, asset symbols, prices, or user settings.
 */
export type HostMessage =
  | { type: "init"; protocol: 0; locale: Locale; params: Record<string, number>; fps: number }
  | { type: "params"; t: number; params: Record<string, number> }
  | { type: "event"; t: number; name: string; intensity: number }
  | { type: "freeze"; on: boolean }
  | { type: "fps"; target: number }
  | { type: "session"; state: SessionState }
  | { type: "quality"; level: QualityLevel };

/**
 * Messages sent from a sandboxed theme iframe back to the host.
 */
export type ThemeMessage =
  { type: "ready"; protocol: 0 } | { type: "perf"; fps: number; frameMs: number };

export interface ThemeParamSpec {
  name: string;
  description: string;
  default: number;
}

export interface ThemeEventSpec {
  name: string;
  description: string;
}

export interface ThemeManifest {
  id: string;
  version: string;
  protocol: 0;
  entry: string;
  params: ThemeParamSpec[];
  events: ThemeEventSpec[];
  defaultFps?: number;
}

export function isThemeMessage(value: unknown): value is ThemeMessage {
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (record.type === "ready") {
    return record.protocol === 0;
  }
  if (record.type === "perf") {
    return (
      typeof record.fps === "number" &&
      Number.isFinite(record.fps) &&
      typeof record.frameMs === "number" &&
      Number.isFinite(record.frameMs)
    );
  }
  return false;
}
