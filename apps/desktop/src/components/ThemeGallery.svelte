<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { Locale } from "@tickerscape/contracts";
  import { REPLAY_SCENARIOS, sampleReplay } from "@tickerscape/theme-sdk";
  import { renderLeekField } from "@tickerscape/theme-leek-field";
  import { renderCityNight } from "@tickerscape/theme-city-night";
  import { renderAquarium } from "@tickerscape/theme-aquarium";
  import { renderInkFlow } from "@tickerscape/theme-ink-flow";
  import { renderStarryLake } from "@tickerscape/theme-starry-lake";
  import { glowPond } from "@tickerscape/theme-glow-pond";
  import { traveller } from "@tickerscape/theme-traveller";
  import { duskField } from "@tickerscape/theme-dusk-field";
  import { deepReef } from "@tickerscape/theme-deep-reef";
  import { formatMessage } from "../lib/i18n.ts";
  import {
    applyTheme,
    getWallpaperState,
    isTauriRuntime,
    listenWallpaperEnabled,
    setWallpaperEnabled,
  } from "../lib/ipc.ts";

  interface Props {
    locale: Locale;
  }

  let { locale }: Props = $props();
  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  /** Their params are listed in one order: mood, motion, amount, haze. */
  const LIVING = {
    "glow-pond": glowPond,
    traveller,
    "dusk-field": duskField,
    "deep-reef": deepReef,
  };
  type LivingId = keyof typeof LIVING;
  const isLiving = (id: ThemeId): id is LivingId => id in LIVING;

  type ThemeId = "leek-field" | "city-night" | "aquarium" | "ink-flow" | "starry-lake" | LivingId;
  const THEMES: { id: ThemeId; nameKey: string; descKey: string; eventName: string }[] = [
    {
      id: "starry-lake",
      nameKey: "theme.starryLake.name",
      descKey: "theme.starryLake.desc",
      eventName: "meteor_shower",
    },
    {
      id: "glow-pond",
      nameKey: "theme.glowPond.name",
      descKey: "theme.glowPond.desc",
      eventName: "lily_bloom",
    },
    {
      id: "traveller",
      nameKey: "theme.traveller.name",
      descKey: "theme.traveller.desc",
      eventName: "petal_gust",
    },
    {
      id: "dusk-field",
      nameKey: "theme.duskField.name",
      descKey: "theme.duskField.desc",
      eventName: "bird_flock",
    },
    {
      id: "deep-reef",
      nameKey: "theme.deepReef.name",
      descKey: "theme.deepReef.desc",
      eventName: "jelly_glow",
    },
    {
      id: "leek-field",
      nameKey: "theme.leekField.name",
      descKey: "theme.leekField.desc",
      eventName: "sickle_cut",
    },
    {
      id: "city-night",
      nameKey: "theme.cityNight.name",
      descKey: "theme.cityNight.desc",
      eventName: "fireworks",
    },
    {
      id: "aquarium",
      nameKey: "theme.aquarium.name",
      descKey: "theme.aquarium.desc",
      eventName: "feeding_frenzy",
    },
    {
      id: "ink-flow",
      nameKey: "theme.inkFlow.name",
      descKey: "theme.inkFlow.desc",
      eventName: "bloom",
    },
  ];

  let selected = $state<ThemeId>("leek-field");
  let activeWallpaperTheme = $state<string | null>(null);
  let wallpaperEnabled = $state<boolean>(false);
  let togglingWallpaper = $state(false);
  let applyError = $state("");
  let applying = $state(false);
  let scenario = $state<"rally-day" | "crash-day" | "sideways-day">("rally-day");
  let frozen = $state(false);
  let eventPulse = $state(0);
  let canvasEl = $state<HTMLCanvasElement | null>(null);

  let rafId = 0;
  let startMs = 0;
  let lastMs = 0;

  function triggerEvent(): void {
    eventPulse = 1;
  }

  async function applySelectedTheme(): Promise<void> {
    if (!isTauriRuntime()) return;
    applying = true;
    applyError = "";
    try {
      await applyTheme(selected);
      activeWallpaperTheme = selected;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      applyError =
        msg === "unsupported_platform"
          ? t("theme.gallery.unsupportedPlatform")
          : t("theme.gallery.applyError", { error: msg });
    } finally {
      applying = false;
    }
  }

  async function toggleWallpaper(): Promise<void> {
    if (!isTauriRuntime()) return;
    togglingWallpaper = true;
    applyError = "";
    const next = !wallpaperEnabled;
    try {
      await setWallpaperEnabled(next);
      wallpaperEnabled = next;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      applyError =
        msg === "unsupported_platform"
          ? t("theme.gallery.unsupportedPlatform")
          : t("theme.gallery.applyError", { error: msg });
    } finally {
      togglingWallpaper = false;
    }
  }

  function frame(nowMs: number): void {
    rafId = window.requestAnimationFrame(frame);
    if (!canvasEl) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;

    if (startMs === 0) startMs = nowMs;
    const dt = lastMs > 0 ? Math.min(0.1, (nowMs - lastMs) / 1000) : 1 / 30;
    lastMs = nowMs;
    if (eventPulse > 0) {
      eventPulse = Math.max(0, eventPulse - dt * 0.75);
    }

    const sc = REPLAY_SCENARIOS[scenario];
    const progress = ((nowMs - startMs) % sc.durationMs) / sc.durationMs;
    const sample = sampleReplay(sc, progress);
    const mood = sample.params.mood ?? 0.5;
    const energy = sample.params.energy ?? 0.4;
    const wind = sample.params.wind ?? 0.3;
    const light = sample.params.light ?? 0.6;
    const weather = sample.params.weather ?? 0.2;
    const timeSec = (nowMs - startMs) / 1000;

    if (isLiving(selected)) {
      const theme = LIVING[selected];
      const values = [mood, energy, light, weather];
      const params = Object.fromEntries(
        Object.keys(theme.defaults).map((name, i) => [name, values[i]!]),
      );
      theme.render(ctx, { params, timeSec, session: sample.session, frozen, pulse: eventPulse });
    } else if (selected === "leek-field") {
      renderLeekField(ctx, {
        params: { growth: mood, wind, sunlight: light, rain: weather },
        timeSec,
        session: sample.session,
        frozen,
        cutPulse: eventPulse,
      });
    } else if (selected === "city-night") {
      renderCityNight(ctx, {
        params: { lights: light, traffic: energy, skyGlow: mood, fog: weather },
        timeSec,
        session: sample.session,
        frozen,
        fireworksPulse: eventPulse,
      });
    } else if (selected === "ink-flow") {
      renderInkFlow(ctx, {
        params: { flow: energy, warmth: mood, streams: light, glow: 1 - weather },
        timeSec,
        session: sample.session,
        frozen,
        bloomPulse: eventPulse,
      });
    } else if (selected === "starry-lake") {
      renderStarryLake(ctx, {
        params: { clarity: mood, waves: energy, starlight: light, mist: weather },
        timeSec,
        session: sample.session,
        frozen,
        meteorShowerPulse: eventPulse,
      });
    } else {
      renderAquarium(ctx, {
        params: { activity: energy, buoyancy: mood, bubbles: wind, clarity: light },
        timeSec,
        session: sample.session,
        frozen,
        feedPulse: eventPulse,
      });
    }
  }

  let unlistenWallpaper: (() => void) | null = null;
  let galleryDestroyed = false;

  onMount(() => {
    rafId = window.requestAnimationFrame(frame);
    if (isTauriRuntime()) {
      void getWallpaperState()
        .then((state) => {
          if (!galleryDestroyed) {
            wallpaperEnabled = state.enabled;
            activeWallpaperTheme = state.themeId;
          }
        })
        .catch(() => {
          // Wallpaper state unavailable
        });
      void listenWallpaperEnabled(({ enabled }) => {
        if (!galleryDestroyed) wallpaperEnabled = enabled;
      }).then((unlisten) => {
        if (galleryDestroyed) unlisten();
        else unlistenWallpaper = unlisten;
      });
    }
  });

  onDestroy(() => {
    galleryDestroyed = true;
    unlistenWallpaper?.();
    unlistenWallpaper = null;
    if (rafId) window.cancelAnimationFrame(rafId);
  });

  const activeMeta = $derived(THEMES.find((item) => item.id === selected) ?? THEMES[0]!);
</script>

<section class="gallery">
  <div class="cards" role="radiogroup" aria-label={t("nav.themes")}>
    {#each THEMES as item (item.id)}
      <button
        type="button"
        class="theme-card"
        class:selected={selected === item.id}
        onclick={() => {
          selected = item.id;
          eventPulse = 0;
        }}
      >
        <div class="card-top">
          <strong>{t(item.nameKey)}</strong>
          {#if selected === item.id}
            <span class="badge">{t("theme.gallery.activeBadge")}</span>
          {/if}
        </div>
        <p>{t(item.descKey)}</p>
      </button>
    {/each}
  </div>

  <div class="stage-card">
    <div class="wallpaper-bar">
      <div class="wallpaper-status">
        <span class="dot" class:on={wallpaperEnabled} aria-hidden="true"></span>
        <span>
          {wallpaperEnabled ? t("theme.gallery.wallpaperOn") : t("theme.gallery.wallpaperOff")}
        </span>
        {#if !wallpaperEnabled && isTauriRuntime()}
          <span class="saved-hint">{t("theme.gallery.applySavedNote")}</span>
        {/if}
      </div>

      <div class="wallpaper-actions">
        <button
          type="button"
          class="btn-secondary"
          disabled={!isTauriRuntime() || togglingWallpaper}
          title={isTauriRuntime() ? undefined : t("theme.gallery.applyUnavailable")}
          onclick={() => void toggleWallpaper()}
        >
          {wallpaperEnabled
            ? t("theme.gallery.disableWallpaper")
            : t("theme.gallery.enableWallpaper")}
        </button>

        <button
          type="button"
          class="btn-primary"
          disabled={!isTauriRuntime() || applying || activeWallpaperTheme === selected}
          title={isTauriRuntime() ? undefined : t("theme.gallery.applyUnavailable")}
          onclick={() => void applySelectedTheme()}
        >
          {#if activeWallpaperTheme === selected}
            {wallpaperEnabled ? t("theme.gallery.applied") : t("theme.gallery.selectedSaved")}
          {:else}
            {t("theme.gallery.apply")}
          {/if}
        </button>
      </div>
    </div>

    {#if applyError}
      <p class="apply-error">{applyError}</p>
    {/if}

    <div class="canvas-wrap">
      <canvas bind:this={canvasEl} width="960" height="540"></canvas>
    </div>

    <div class="controls">
      <label class="field">
        <span>{t("theme.gallery.replay")}</span>
        <select bind:value={scenario} onchange={() => (startMs = 0)}>
          <option value="rally-day">{t("layerStudio.preview.scenario.rally")}</option>
          <option value="crash-day">{t("layerStudio.preview.scenario.crash")}</option>
          <option value="sideways-day">{t("layerStudio.preview.scenario.sideways")}</option>
        </select>
      </label>

      <button type="button" class="btn-secondary" onclick={triggerEvent}>
        {t("theme.gallery.triggerEvent")} (<code>{activeMeta.eventName}</code>)
      </button>

      <label class="checkbox-field">
        <input type="checkbox" bind:checked={frozen} />
        <span>{t("theme.gallery.freeze")}</span>
      </label>
    </div>
  </div>
</section>

<style>
  .gallery {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 0.75rem;
  }

  .theme-card {
    text-align: left;
    padding: 0.9rem 1rem;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .theme-card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .theme-card p {
    margin: 0;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .badge {
    font-size: 0.72rem;
    padding: 0.12rem 0.45rem;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 600;
  }

  .stage-card {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    padding: 0.9rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .wallpaper-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.65rem;
    padding-bottom: 0.65rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  .wallpaper-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
    font-size: 0.85rem;
    font-weight: 500;
  }

  .saved-hint {
    font-size: 0.78rem;
    font-weight: 400;
    color: var(--text-muted);
  }

  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--text-muted);
  }

  .dot.on {
    background: var(--status-ok);
  }

  .wallpaper-actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .canvas-wrap {
    width: 100%;
    max-height: 320px;
    aspect-ratio: 16 / 9;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid var(--border-subtle);
    background: #060a10;
  }

  canvas {
    width: 100%;
    height: 100%;
    display: block;
  }

  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 0.85rem;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .field select {
    padding: 0.42rem 0.65rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
  }

  .btn-primary {
    padding: 0.45rem 0.9rem;
    border-radius: 8px;
    border: 0;
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 600;
    cursor: pointer;
    font-size: 0.84rem;
  }

  .btn-primary:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .apply-error {
    margin: 0;
    font-size: 0.82rem;
    color: var(--status-err);
  }

  .btn-secondary {
    padding: 0.45rem 0.85rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    cursor: pointer;
    font-size: 0.84rem;
  }

  .checkbox-field {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 0.86rem;
    cursor: pointer;
  }
</style>
