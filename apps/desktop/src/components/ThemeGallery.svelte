<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type {
    Locale,
    QualityLevel,
    RotationMode,
    SessionState,
    ThemeRotation,
  } from "@tickerscape/contracts";
  import { REPLAY_SCENARIOS, sampleReplay } from "@tickerscape/theme-sdk";
  import { SURGE_EVENT, SURGE_SECONDS } from "@tickerscape/theme-sdk/webgl";
  import { DEFAULT_LEEK_PARAMS, renderLeekField } from "@tickerscape/theme-leek-field";
  import { DEFAULT_CITY_PARAMS, renderCityNight } from "@tickerscape/theme-city-night";
  import { DEFAULT_AQUARIUM_PARAMS, renderAquarium } from "@tickerscape/theme-aquarium";
  import { DEFAULT_INK_PARAMS, renderInkFlow } from "@tickerscape/theme-ink-flow";
  import { DEFAULT_STARRY_LAKE_PARAMS, renderStarryLake } from "@tickerscape/theme-starry-lake";
  import { glowPond } from "@tickerscape/theme-glow-pond";
  import { traveller } from "@tickerscape/theme-traveller";
  import { duskField } from "@tickerscape/theme-dusk-field";
  import { deepReef } from "@tickerscape/theme-deep-reef";
  import { formatMessage } from "../lib/i18n.ts";
  import {
    applyTheme,
    getRotation,
    getWallpaperState,
    isTauriRuntime,
    listenActiveTheme,
    listenWallpaperEnabled,
    setRotation,
    setQuality,
    setWallpaperEnabled,
    setWallpaperPreview,
  } from "../lib/ipc.ts";

  interface Props {
    locale: Locale;
  }

  let { locale }: Props = $props();
  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  /** Their params are listed in one order: mood, motion, amount, haze, volume. */
  const LIVING = {
    "glow-pond": glowPond,
    traveller,
    "dusk-field": duskField,
    "deep-reef": deepReef,
  };
  type LivingId = keyof typeof LIVING;
  const isLiving = (id: ThemeId): id is LivingId => id in LIVING;

  type ThemeId = "leek-field" | "city-night" | "aquarium" | "ink-flow" | "starry-lake" | LivingId;
  type PreviewMode = "rally" | "flat" | "crash" | "closed" | "replay";

  interface ThemeMeta {
    id: ThemeId;
    keyPrefix: string;
    eventName: string;
    /** False for a theme that shows volume without a surge event. */
    hasSurge?: false;
  }

  const THEMES: ThemeMeta[] = [
    {
      id: "starry-lake",
      keyPrefix: "theme.starryLake",
      eventName: "meteor_shower",
      hasSurge: false,
    },
    { id: "glow-pond", keyPrefix: "theme.glowPond", eventName: "lily_bloom" },
    { id: "traveller", keyPrefix: "theme.traveller", eventName: "petal_gust" },
    { id: "dusk-field", keyPrefix: "theme.duskField", eventName: "bird_flock" },
    { id: "deep-reef", keyPrefix: "theme.deepReef", eventName: "jelly_glow" },
    { id: "leek-field", keyPrefix: "theme.leekField", eventName: "sickle_cut" },
    { id: "city-night", keyPrefix: "theme.cityNight", eventName: "fireworks" },
    { id: "aquarium", keyPrefix: "theme.aquarium", eventName: "feeding_frenzy" },
    { id: "ink-flow", keyPrefix: "theme.inkFlow", eventName: "bloom" },
  ];

  const PREVIEW_MODES: PreviewMode[] = ["rally", "flat", "crash", "closed", "replay"];

  interface StaticMoodPreset {
    mood: number;
    energy: number;
    wind: number;
    light: number;
    weather: number;
    /** 0.5 is the usual volume for the time of day. */
    volume: number;
    session: SessionState;
  }

  /**
   * Strength in daily sigmas → the 0..1 param a default `watchlist.change`
   * binding produces (decision 0022), so the preview matches the desktop.
   */
  const changeParam = (z: number): number => 0.5 + 0.5 * Math.tanh(z / 1.5);

  const STATIC_PRESETS: Record<Exclude<PreviewMode, "replay">, StaticMoodPreset> = {
    rally: {
      mood: changeParam(2),
      energy: 0.72,
      wind: 0.55,
      light: 0.92,
      weather: 0.08,
      volume: 0.8,
      session: "open",
    },
    flat: {
      mood: changeParam(0),
      energy: 0.35,
      wind: 0.32,
      light: 0.58,
      weather: 0.28,
      volume: 0.5,
      session: "open",
    },
    crash: {
      mood: changeParam(-2),
      energy: 0.85,
      wind: 0.82,
      light: 0.22,
      weather: 0.88,
      volume: 0.88,
      session: "open",
    },
    // Without trades there is no volume signal, and the param rests in the middle.
    closed: {
      mood: 0.5,
      energy: 0.16,
      wind: 0.18,
      light: 0.5,
      weather: 0.25,
      volume: 0.5,
      session: "closed",
    },
  };

  let selected = $state<ThemeId>("starry-lake");
  let activeWallpaperTheme = $state<string | null>(null);
  let wallpaperEnabled = $state<boolean>(false);
  let togglingWallpaper = $state(false);
  const QUALITY_LEVELS: readonly QualityLevel[] = ["auto", "low", "medium", "high"];
  let quality = $state<QualityLevel>("auto");
  let applyError = $state("");
  const ROTATION_MODES: readonly RotationMode[] = ["off", "sequential", "random"];
  /** Offered intervals in minutes. */
  const ROTATION_INTERVALS: readonly number[] = [5, 15, 30, 60, 180, 360, 1440];
  let rotation = $state<ThemeRotation>({ mode: "off", intervalMinutes: 30, themes: [] });
  let rotationError = $state("");
  const rotating = $derived(rotation.mode !== "off");
  const rotationTooFew = $derived(rotating && rotation.themes.length < 2);
  let applying = $state(false);
  let previewingOnWallpaper = $state(false);
  let wallpaperPreviewUntil = $state<number | null>(null);
  let previewMode = $state<PreviewMode>("rally");
  let scenario = $state<"rally-day" | "crash-day" | "sideways-day">("rally-day");
  let frozen = $state(false);
  let eventPulse = $state(0);
  let surgePulse = $state(0);
  let canvasEl = $state<HTMLCanvasElement | null>(null);

  let rafId = 0;
  let startMs = 0;
  let lastMs = 0;

  function triggerEvent(): void {
    eventPulse = 1;
  }

  function triggerSurge(): void {
    surgePulse = 1;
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

  function intervalLabel(minutes: number): string {
    return minutes % 60 === 0
      ? t("theme.rotation.every.hours", { count: minutes / 60 })
      : t("theme.rotation.every.minutes", { count: minutes });
  }

  async function saveRotation(next: ThemeRotation): Promise<void> {
    const before = rotation;
    rotation = next;
    rotationError = "";
    if (!isTauriRuntime()) return;
    try {
      rotation = await setRotation(next);
    } catch (err) {
      rotation = before;
      rotationError = t("theme.rotation.error", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function changeRotationMode(mode: RotationMode): void {
    // Starting with nothing chosen would never rotate, so begin with every theme.
    const themes =
      mode !== "off" && rotation.themes.length === 0
        ? THEMES.map((item) => item.id)
        : rotation.themes;
    void saveRotation({ ...rotation, mode, themes });
  }

  function toggleInRotation(id: ThemeId, on: boolean): void {
    // Keep gallery order, so "in order" follows the list the user sees.
    const themes = THEMES.map((item) => item.id).filter((tid) =>
      tid === id ? on : rotation.themes.includes(tid),
    );
    void saveRotation({ ...rotation, themes });
  }

  async function changeQuality(next: QualityLevel): Promise<void> {
    const before = quality;
    quality = next;
    applyError = "";
    try {
      await setQuality(next);
    } catch (err) {
      quality = before;
      applyError = err instanceof Error ? err.message : String(err);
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

  function resolveSample(nowMs: number): StaticMoodPreset {
    if (previewMode !== "replay") {
      return STATIC_PRESETS[previewMode];
    }
    const sc = REPLAY_SCENARIOS[scenario];
    const progress = ((nowMs - startMs) % sc.durationMs) / sc.durationMs;
    const sample = sampleReplay(sc, progress);
    return {
      mood: sample.params.mood ?? 0.5,
      energy: sample.params.energy ?? 0.4,
      wind: sample.params.wind ?? 0.3,
      light: sample.params.light ?? 0.6,
      weather: sample.params.weather ?? 0.2,
      volume: sample.params.volume ?? 0.5,
      session: sample.session,
    };
  }

  function themeParamsFromSample(id: ThemeId, s: StaticMoodPreset): Record<string, number> {
    if (isLiving(id)) {
      const theme = LIVING[id];
      const values = [s.mood, s.energy, s.light, s.weather, s.volume];
      return Object.fromEntries(Object.keys(theme.defaults).map((name, i) => [name, values[i]!]));
    }
    if (id === "leek-field") {
      return {
        growth: s.mood,
        wind: s.wind,
        sunlight: s.light,
        rain: s.weather,
        insects: s.volume,
      };
    }
    if (id === "city-night") {
      return {
        lights: s.light,
        traffic: s.energy,
        skyGlow: s.mood,
        fog: s.weather,
        rain: s.volume,
      };
    }
    if (id === "ink-flow") {
      return {
        flow: s.energy,
        warmth: s.mood,
        streams: s.light,
        glow: 1 - s.weather,
        drops: s.volume,
      };
    }
    if (id === "starry-lake") {
      return {
        clarity: s.mood,
        waves: s.energy,
        starlight: s.light,
        mist: s.weather,
        meteors: s.volume,
      };
    }
    return {
      activity: s.energy,
      buoyancy: s.mood,
      bubbles: 1 - s.weather,
      clarity: s.light,
      school: s.volume,
    };
  }

  async function previewStateOnWallpaper(): Promise<void> {
    if (!isTauriRuntime()) return;
    previewingOnWallpaper = true;
    applyError = "";
    try {
      if (activeWallpaperTheme !== selected) {
        await applyTheme(selected);
        activeWallpaperTheme = selected;
      }
      const sample = resolveSample(performance.now());
      const params = themeParamsFromSample(selected, sample);
      const event =
        surgePulse > Math.max(0.2, eventPulse)
          ? SURGE_EVENT
          : eventPulse > 0.2
            ? activeMeta.eventName
            : null;
      const res = await setWallpaperPreview(params, 180, event);
      wallpaperPreviewUntil = res.expiresAt;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      applyError =
        msg === "unsupported_platform"
          ? t("theme.gallery.unsupportedPlatform")
          : t("theme.gallery.applyError", { error: msg });
    } finally {
      previewingOnWallpaper = false;
    }
  }

  // Hide "restore live market" once the preview has expired on its own.
  $effect(() => {
    const until = wallpaperPreviewUntil;
    if (until === null) return;
    const timer = window.setTimeout(
      () => (wallpaperPreviewUntil = null),
      Math.max(0, until - Date.now()),
    );
    return () => window.clearTimeout(timer);
  });

  async function clearWallpaperPreview(): Promise<void> {
    if (!isTauriRuntime()) return;
    previewingOnWallpaper = true;
    applyError = "";
    try {
      const res = await setWallpaperPreview(null);
      wallpaperPreviewUntil = res.expiresAt;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      applyError = t("theme.gallery.applyError", { error: msg });
    } finally {
      previewingOnWallpaper = false;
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
    if (surgePulse > 0) surgePulse = Math.max(0, surgePulse - dt / SURGE_SECONDS);

    const sample = resolveSample(nowMs);
    const timeSec = (nowMs - startMs) / 1000;
    const params = themeParamsFromSample(selected, sample);
    const rest = { timeSec, session: sample.session, frozen, surgePulse };

    if (isLiving(selected)) {
      const { surgePulse: surge, ...common } = rest;
      LIVING[selected].render(ctx, { params, ...common, pulse: eventPulse, surge });
    } else if (selected === "leek-field") {
      renderLeekField(ctx, {
        params: { ...DEFAULT_LEEK_PARAMS, ...params },
        ...rest,
        cutPulse: eventPulse,
      });
    } else if (selected === "city-night") {
      renderCityNight(ctx, {
        params: { ...DEFAULT_CITY_PARAMS, ...params },
        ...rest,
        fireworksPulse: eventPulse,
      });
    } else if (selected === "ink-flow") {
      renderInkFlow(ctx, {
        params: { ...DEFAULT_INK_PARAMS, ...params },
        ...rest,
        bloomPulse: eventPulse,
      });
    } else if (selected === "starry-lake") {
      renderStarryLake(ctx, {
        params: { ...DEFAULT_STARRY_LAKE_PARAMS, ...params },
        ...rest,
        meteorShowerPulse: eventPulse,
      });
    } else {
      renderAquarium(ctx, {
        params: { ...DEFAULT_AQUARIUM_PARAMS, ...params },
        ...rest,
        feedPulse: eventPulse,
      });
    }
  }

  let unlistenWallpaper: (() => void) | null = null;
  let unlistenActiveTheme: (() => void) | null = null;
  let galleryDestroyed = false;

  onMount(() => {
    rafId = window.requestAnimationFrame(frame);
    if (isTauriRuntime()) {
      void getWallpaperState()
        .then((state) => {
          if (!galleryDestroyed) {
            wallpaperEnabled = state.enabled;
            quality = state.quality;
            activeWallpaperTheme = state.themeId;
            wallpaperPreviewUntil = state.previewExpiresAt ?? null;
          }
        })
        .catch(() => {
          // Wallpaper state unavailable
        });
      void getRotation()
        .then((saved) => {
          if (!galleryDestroyed) rotation = saved;
        })
        .catch(() => {
          // Rotation settings unavailable; the control stays on "fixed".
        });
      void listenActiveTheme(({ themeId }) => {
        if (!galleryDestroyed) activeWallpaperTheme = themeId;
      }).then((unlisten) => {
        if (galleryDestroyed) unlisten();
        else unlistenActiveTheme = unlisten;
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
    unlistenActiveTheme?.();
    unlistenActiveTheme = null;
    if (rafId) window.cancelAnimationFrame(rafId);
  });

  const activeMeta = $derived(THEMES.find((item) => item.id === selected) ?? THEMES[0]!);
</script>

<section class="gallery-workspace">
  <aside class="theme-list-panel" aria-label={t("nav.themes")}>
    <div class="list-header">
      <span>{t("theme.gallery.listHeading", { count: THEMES.length })}</span>
    </div>

    <div class="rotation-box">
      <span class="controls-label" id="rotation-heading">{t("theme.rotation.heading")}</span>
      <div class="segmented rotation-modes" role="group" aria-labelledby="rotation-heading">
        {#each ROTATION_MODES as mode (mode)}
          <button
            type="button"
            class="seg-btn"
            class:active={rotation.mode === mode}
            aria-pressed={rotation.mode === mode}
            disabled={!isTauriRuntime()}
            onclick={() => changeRotationMode(mode)}
          >
            {t(`theme.rotation.mode.${mode}`)}
          </button>
        {/each}
      </div>
      {#if rotating}
        <label class="rotation-interval">
          <span>{t("theme.rotation.interval")}</span>
          <select
            class="scenario-select"
            value={rotation.intervalMinutes}
            onchange={(e) =>
              void saveRotation({ ...rotation, intervalMinutes: Number(e.currentTarget.value) })}
          >
            {#if !ROTATION_INTERVALS.includes(rotation.intervalMinutes)}
              <option value={rotation.intervalMinutes}
                >{intervalLabel(rotation.intervalMinutes)}</option
              >
            {/if}
            {#each ROTATION_INTERVALS as minutes (minutes)}
              <option value={minutes}>{intervalLabel(minutes)}</option>
            {/each}
          </select>
        </label>
        <p class="rotation-note" class:warn={rotationTooFew}>
          {rotationTooFew
            ? t("theme.rotation.needTwo")
            : t("theme.rotation.count", { count: rotation.themes.length })}
        </p>
        <p class="rotation-note">{t("theme.rotation.note")}</p>
      {/if}
      {#if rotationError}
        <p class="rotation-note warn" role="alert">{rotationError}</p>
      {/if}
    </div>

    <div class="theme-list" role="radiogroup" aria-label={t("nav.themes")}>
      {#each THEMES as item (item.id)}
        <div class="theme-row">
          <button
            type="button"
            class="theme-item"
            class:selected={selected === item.id}
            role="radio"
            aria-checked={selected === item.id}
            onclick={() => {
              selected = item.id;
              eventPulse = 0;
              surgePulse = 0;
            }}
          >
            <div class="item-top">
              <strong class="item-name">{t(`${item.keyPrefix}.name`)}</strong>
              {#if activeWallpaperTheme === item.id}
                <span class="pill-applied">
                  {wallpaperEnabled ? t("theme.gallery.applied") : t("theme.gallery.selectedSaved")}
                </span>
              {:else if selected === item.id}
                <span class="pill-preview">{t("theme.gallery.activeBadge")}</span>
              {/if}
            </div>
            <p class="item-desc">{t(`${item.keyPrefix}.desc`)}</p>
          </button>
          {#if rotating}
            <label
              class="rotation-check"
              title={t("theme.rotation.includeLabel", { name: t(`${item.keyPrefix}.name`) })}
            >
              <input
                type="checkbox"
                checked={rotation.themes.includes(item.id)}
                aria-label={t("theme.rotation.includeLabel", { name: t(`${item.keyPrefix}.name`) })}
                onchange={(e) => toggleInRotation(item.id, e.currentTarget.checked)}
              />
            </label>
          {/if}
        </div>
      {/each}
    </div>
  </aside>

  <div class="stage-column">
    <div class="stage-card">
      <div class="stage-header">
        <div class="stage-title-group">
          <h3>{t(`${activeMeta.keyPrefix}.name`)}</h3>
          <p class="stage-desc">{t(`${activeMeta.keyPrefix}.desc`)}</p>
        </div>

        <div class="wallpaper-actions">
          <div
            class="wallpaper-pill"
            title={!wallpaperEnabled && isTauriRuntime()
              ? t("theme.gallery.applySavedNote")
              : undefined}
          >
            <span class="dot" class:on={wallpaperEnabled} aria-hidden="true"></span>
            <span>
              {wallpaperEnabled ? t("theme.gallery.wallpaperOn") : t("theme.gallery.wallpaperOff")}
            </span>
          </div>

          <label class="quality" title={t("theme.gallery.qualityHint")}>
            <span>{t("theme.gallery.quality")}</span>
            <select
              value={quality}
              disabled={!isTauriRuntime()}
              class="scenario-select"
              onchange={(e) => void changeQuality(e.currentTarget.value as QualityLevel)}
            >
              {#each QUALITY_LEVELS as level (level)}
                <option value={level}>{t(`theme.gallery.quality.${level}`)}</option>
              {/each}
            </select>
          </label>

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
            disabled={!isTauriRuntime() || applying}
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
        <p class="error-banner" role="alert">{applyError}</p>
      {/if}

      <div class="canvas-wrap">
        <canvas
          bind:this={canvasEl}
          width="960"
          height="540"
          aria-label={t(`${activeMeta.keyPrefix}.name`)}
        ></canvas>
      </div>

      <div class="controls-bar">
        <div class="mood-switcher" role="group" aria-label={t("theme.gallery.previewMode")}>
          <span class="controls-label">{t("theme.gallery.previewMode")}</span>
          <div class="segmented">
            {#each PREVIEW_MODES as mode (mode)}
              <button
                type="button"
                class="seg-btn"
                class:active={previewMode === mode}
                onclick={() => {
                  previewMode = mode;
                  if (mode === "replay") startMs = 0;
                }}
              >
                {t(`theme.gallery.mode.${mode}`)}
              </button>
            {/each}
          </div>
        </div>

        <div class="action-buttons">
          {#if previewMode === "replay"}
            <select
              bind:value={scenario}
              aria-label={t("theme.gallery.replay")}
              class="scenario-select"
              onchange={() => (startMs = 0)}
            >
              <option value="rally-day">{t("layerStudio.preview.scenario.rally")}</option>
              <option value="crash-day">{t("layerStudio.preview.scenario.crash")}</option>
              <option value="sideways-day">{t("layerStudio.preview.scenario.sideways")}</option>
            </select>
          {/if}

          <button type="button" class="btn-secondary" onclick={triggerEvent}>
            {t("theme.gallery.triggerEvent")}
          </button>

          {#if activeMeta.hasSurge !== false}
            <button type="button" class="btn-secondary" onclick={triggerSurge}>
              {t("theme.gallery.triggerSurge")}
            </button>
          {/if}

          <button
            type="button"
            class="btn-secondary"
            class:active={frozen}
            aria-pressed={frozen}
            onclick={() => (frozen = !frozen)}
          >
            {t("theme.gallery.freeze")}
          </button>

          <button
            type="button"
            class="btn-secondary"
            disabled={!isTauriRuntime() || !wallpaperEnabled || previewingOnWallpaper}
            title={isTauriRuntime()
              ? t("theme.gallery.previewOnWallpaperHint")
              : t("theme.gallery.applyUnavailable")}
            onclick={() => void previewStateOnWallpaper()}
          >
            {t("theme.gallery.previewOnWallpaper")}
          </button>

          {#if wallpaperPreviewUntil !== null}
            <button
              type="button"
              class="btn-secondary active"
              disabled={previewingOnWallpaper}
              onclick={() => void clearWallpaperPreview()}
            >
              {t("theme.gallery.restoreLive")}
            </button>
          {/if}
        </div>
      </div>
    </div>

    <section class="guide-card" aria-labelledby="market-guide-heading">
      <h4 id="market-guide-heading">{t("theme.guide.title")}</h4>
      <dl class="guide-grid">
        <div class="guide-item">
          <dt>{t("theme.guide.up")}</dt>
          <dd>{t(`${activeMeta.keyPrefix}.guide.up`)}</dd>
        </div>
        <div class="guide-item">
          <dt>{t("theme.guide.down")}</dt>
          <dd>{t(`${activeMeta.keyPrefix}.guide.down`)}</dd>
        </div>
        <div class="guide-item">
          <dt>{t("theme.guide.volatility")}</dt>
          <dd>{t(`${activeMeta.keyPrefix}.guide.volatility`)}</dd>
        </div>
        <div class="guide-item">
          <dt>{t("theme.guide.volume")}</dt>
          <dd>{t(`${activeMeta.keyPrefix}.guide.volume`)}</dd>
        </div>
        <div class="guide-item">
          <dt>{t("theme.guide.event")}</dt>
          <dd>{t(`${activeMeta.keyPrefix}.guide.event`)}</dd>
        </div>
      </dl>
    </section>
  </div>
</section>

<style>
  .gallery-workspace {
    display: grid;
    grid-template-columns: 268px minmax(0, 1fr);
    gap: 1.15rem;
    align-items: start;
  }

  .theme-list-panel {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    padding: 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    max-height: calc(100vh - 130px);
  }

  .list-header {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-muted);
    padding: 0.15rem 0.35rem;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .theme-list {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    overflow-y: auto;
    padding-right: 0.15rem;
  }

  .rotation-box {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.55rem 0.6rem;
    border-radius: 9px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .rotation-modes {
    display: flex;
  }

  .rotation-modes .seg-btn {
    flex: 1 1 0;
    padding: 0.32rem 0.3rem;
  }

  .rotation-interval {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: 0.8rem;
    color: var(--text-secondary);
  }

  .rotation-note {
    margin: 0;
    font-size: 0.74rem;
    line-height: 1.35;
    color: var(--text-muted);
  }

  .rotation-note.warn {
    color: var(--status-warn);
  }

  .theme-row {
    display: flex;
    align-items: stretch;
    gap: 0.35rem;
  }

  .theme-row .theme-item {
    flex: 1 1 auto;
    min-width: 0;
  }

  .rotation-check {
    display: flex;
    align-items: center;
    padding: 0 0.3rem;
    cursor: pointer;
  }

  .rotation-check input {
    width: 1rem;
    height: 1rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .theme-item {
    text-align: left;
    padding: 0.65rem 0.75rem;
    border-radius: 9px;
    border: 1px solid transparent;
    background: var(--bg-elevated);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    transition: border-color 120ms ease;
  }

  .theme-item:hover {
    border-color: var(--border-strong, var(--accent));
  }

  .theme-item.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .item-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
  }

  .item-name {
    font-size: 0.9rem;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .item-desc {
    margin: 0;
    font-size: 0.78rem;
    line-height: 1.35;
    color: var(--text-secondary);
    display: -webkit-box;
    line-clamp: 2;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .pill-preview,
  .pill-applied {
    font-size: 0.68rem;
    font-weight: 600;
    padding: 0.1rem 0.42rem;
    border-radius: 999px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .pill-preview {
    background: var(--accent);
    color: var(--accent-fg);
  }

  .pill-applied {
    background: var(--status-ok);
    color: #0b1610;
  }

  .stage-column {
    position: sticky;
    top: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    min-width: 0;
  }

  .stage-card,
  .guide-card {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    padding: 1rem 1.15rem;
    box-shadow: var(--shadow-sm);
  }

  .stage-card {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }

  .stage-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .stage-title-group {
    min-width: 0;
    flex: 1 1 240px;
  }

  .stage-title-group h3 {
    margin: 0 0 0.2rem;
    font-size: 1.05rem;
    color: var(--text-primary);
  }

  .stage-desc {
    margin: 0;
    font-size: 0.83rem;
    line-height: 1.4;
    color: var(--text-secondary);
  }

  .wallpaper-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .quality {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.78rem;
  }

  .wallpaper-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.32rem 0.65rem;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--text-muted);
    flex-shrink: 0;
  }

  .dot.on {
    background: var(--status-ok);
  }

  .canvas-wrap {
    width: 100%;
    aspect-ratio: 16 / 9;
    border-radius: 10px;
    overflow: hidden;
    background: #0a1019;
    border: 1px solid var(--border-subtle);
  }

  canvas {
    width: 100%;
    height: 100%;
    display: block;
  }

  .controls-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .mood-switcher {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .controls-label {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-muted);
  }

  .segmented {
    display: inline-flex;
    padding: 0.18rem;
    border-radius: 9px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    gap: 0.18rem;
  }

  .seg-btn {
    border: 0;
    border-radius: 7px;
    padding: 0.32rem 0.68rem;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    font-size: 0.8rem;
    font-weight: 500;
  }

  .seg-btn:hover {
    color: var(--text-primary);
  }

  .seg-btn.active {
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 600;
  }

  .action-buttons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
  }

  .scenario-select {
    padding: 0.36rem 0.55rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 0.8rem;
  }

  .btn-secondary,
  .btn-primary {
    padding: 0.38rem 0.78rem;
    border-radius: 8px;
    cursor: pointer;
    font-size: 0.82rem;
    font-weight: 500;
  }

  .btn-secondary {
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .btn-secondary:hover:not(:disabled) {
    border-color: var(--accent);
  }

  .btn-secondary.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }

  .btn-primary {
    border: 1px solid var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 600;
  }

  .btn-primary:disabled,
  .btn-secondary:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .error-banner {
    margin: 0;
    padding: 0.5rem 0.75rem;
    border-radius: 8px;
    background: rgba(220, 68, 68, 0.14);
    border: 1px solid var(--status-err);
    color: var(--text-primary);
    font-size: 0.84rem;
  }

  .guide-card h4 {
    margin: 0 0 0.7rem;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .guide-grid {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.65rem;
  }

  .guide-item {
    padding: 0.65rem 0.8rem;
    border-radius: 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .guide-item dt {
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--accent);
    margin-bottom: 0.2rem;
  }

  .guide-item dd {
    margin: 0;
    font-size: 0.82rem;
    line-height: 1.42;
    color: var(--text-secondary);
  }

  @media (max-width: 899px) {
    .gallery-workspace {
      grid-template-columns: 1fr;
    }

    .theme-list-panel {
      max-height: none;
      padding: 0.6rem;
    }

    .theme-list {
      flex-direction: row;
      overflow-x: auto;
      overflow-y: hidden;
      padding-bottom: 0.2rem;
    }

    .theme-item {
      min-width: 175px;
      flex: 0 0 auto;
    }

    .stage-column {
      position: static;
    }

    .guide-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
