// Runs in every wallpaper window: passes core events to the sandboxed theme.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { ActiveLayerPack, QualityLevel, ThemeManifest } from "@tickerscape/contracts";
import aquarium from "@tickerscape/theme-aquarium/manifest.json";
import cityNight from "@tickerscape/theme-city-night/manifest.json";
import deepReef from "@tickerscape/theme-deep-reef/manifest.json";
import duskField from "@tickerscape/theme-dusk-field/manifest.json";
import glowPond from "@tickerscape/theme-glow-pond/manifest.json";
import inkFlow from "@tickerscape/theme-ink-flow/manifest.json";
import layeredScene from "@tickerscape/theme-layered-scene/manifest.json";
import leekField from "@tickerscape/theme-leek-field/manifest.json";
import starryLake from "@tickerscape/theme-starry-lake/manifest.json";
import traveller from "@tickerscape/theme-traveller/manifest.json";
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
  frozen: boolean;
  quality: QualityLevel;
}

const manifests = [
  leekField,
  cityNight,
  aquarium,
  inkFlow,
  starryLake,
  glowPond,
  traveller,
  duskField,
  deepReef,
  layeredScene,
] as ThemeManifest[];
const stage = new WallpaperStage(manifests, detectInitialLocale(), (themeId) =>
  createIframeLayer(document, themeId),
);

async function showTheme(themeId: string, params: Record<string, number> = {}): Promise<void> {
  if (themeId === "layered-scene") {
    await stage.showAsync(
      themeId,
      async () => {
        const activePack = await invoke<ActiveLayerPack | null>("get_active_layer_pack");
        return activePack ? { type: "tickerscape:layer-pack", payload: activePack } : null;
      },
      params,
    );
    return;
  }
  stage.show(themeId, params);
}

// Listen before asking for the state, so nothing is missed in between.
await Promise.all([
  listen<WallpaperFrame>("wallpaper://frame", (e) => stage.applyFrame(e.payload)),
  listen<{ themeId: string }>("wallpaper://theme", (e) => {
    void showTheme(e.payload.themeId);
  }),
  // Pauses are per monitor; a plain `listen` would also hear those of the other windows.
  getCurrentWebviewWindow().listen<PauseReason | null>("wallpaper://pause", (e) =>
    stage.setPause(e.payload),
  ),
  listen<QualityLevel>("wallpaper://quality", (e) => stage.setQuality(e.payload)),
  listen<{ on: boolean }>("app://freeze", (e) => stage.setFreeze(e.payload.on)),
]);
const state = await invoke<WallpaperState>("get_wallpaper_state");
stage.setPause(state.pause);
stage.setFreeze(state.frozen);
stage.setQuality(state.quality);
await showTheme(state.themeId, state.params);
