// Runs in every wallpaper window: passes core events to the sandboxed theme.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ThemeManifest } from "@tickerscape/contracts";
import aquarium from "@tickerscape/theme-aquarium/manifest.json";
import cityNight from "@tickerscape/theme-city-night/manifest.json";
import inkFlow from "@tickerscape/theme-ink-flow/manifest.json";
import leekField from "@tickerscape/theme-leek-field/manifest.json";
import { detectInitialLocale } from "../lib/i18n.ts";
import {
  createIframeLayer,
  WallpaperStage,
  type PauseReason,
  type WallpaperFrame,
} from "./stage.ts";

interface WallpaperState {
  themeId: string;
  params: Record<string, number>;
  pause: PauseReason | null;
}

const manifests = [leekField, cityNight, aquarium, inkFlow] as ThemeManifest[];
const stage = new WallpaperStage(manifests, detectInitialLocale(), (themeId) =>
  createIframeLayer(document, themeId),
);

// Listen before asking for the state, so nothing is missed in between.
await Promise.all([
  listen<WallpaperFrame>("wallpaper://frame", (e) => stage.applyFrame(e.payload)),
  listen<{ themeId: string }>("wallpaper://theme", (e) => stage.show(e.payload.themeId)),
  listen<PauseReason | null>("wallpaper://pause", (e) => stage.setPause(e.payload)),
]);
const state = await invoke<WallpaperState>("get_wallpaper_state");
stage.setPause(state.pause);
stage.show(state.themeId, state.params);
