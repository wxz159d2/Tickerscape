import type { ThemeManifest } from "@tickerscape/contracts";

/**
 * Clamps a numeric value to [0, 1], returning fallback if non-finite.
 */
export function clampUnit(value: number, fallback = 0.5): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Filters a raw parameter map against a theme's manifest allowlist.
 * Undeclared keys are silently dropped per docs/contracts/theme-protocol.md.
 */
export function filterParams(
  manifest: ThemeManifest,
  incoming: Record<string, number>,
): Record<string, number> {
  const allowed = new Set(manifest.params.map((p) => p.name));
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (!allowed.has(key)) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    out[key] = clampUnit(value);
  }
  return out;
}

/**
 * Builds the default 0..1 parameter map declared by the manifest.
 */
export function defaultParams(manifest: ThemeManifest): Record<string, number> {
  const out: Record<string, number> = {};
  for (const param of manifest.params) {
    out[param.name] = clampUnit(param.default, 0.5);
  }
  return out;
}

export function isAllowedEvent(manifest: ThemeManifest, name: string): boolean {
  return manifest.events.some((event) => event.name === name);
}
