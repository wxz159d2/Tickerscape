<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { Locale, SceneMood, SceneSource } from "@tickerscape/contracts";
  import aquarium from "../assets/thumbs/aquarium.webp";
  import cityNight from "../assets/thumbs/city-night.webp";
  import deepReef from "../assets/thumbs/deep-reef.webp";
  import duskField from "../assets/thumbs/dusk-field.webp";
  import glowPond from "../assets/thumbs/glow-pond.webp";
  import inkFlow from "../assets/thumbs/ink-flow.webp";
  import leekField from "../assets/thumbs/leek-field.webp";
  import starryLake from "../assets/thumbs/starry-lake.webp";
  import traveller from "../assets/thumbs/traveller.webp";
  import { formatMessage } from "../lib/i18n.ts";
  import {
    applyTheme,
    getAutostart,
    getSceneSource,
    getWallpaperState,
    getWatchlist,
    isTauriRuntime,
    listenActiveTheme,
    listenWallpaperEnabled,
    setAutostart,
    setSceneSource,
    setWallpaperEnabled,
    setWatchlist,
  } from "../lib/ipc.ts";
  import { MARKET_PACKS, MOODS, type MarketPack } from "../lib/quick-start.ts";

  interface Props {
    locale: Locale;
    onOpenSettings: (tab: "wizard" | "watchlist") => void;
  }

  let { locale, onOpenSettings }: Props = $props();
  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  const PICTURES = [
    { id: "starry-lake", key: "theme.starryLake", image: starryLake },
    { id: "glow-pond", key: "theme.glowPond", image: glowPond },
    { id: "traveller", key: "theme.traveller", image: traveller },
    { id: "dusk-field", key: "theme.duskField", image: duskField },
    { id: "deep-reef", key: "theme.deepReef", image: deepReef },
    { id: "leek-field", key: "theme.leekField", image: leekField },
    { id: "city-night", key: "theme.cityNight", image: cityNight },
    { id: "aquarium", key: "theme.aquarium", image: aquarium },
    { id: "ink-flow", key: "theme.inkFlow", image: inkFlow },
  ];

  let picture = $state("starry-lake");
  let source = $state<SceneSource>("ambient");
  let mood = $state<SceneMood>("wander");
  let pack = $state<MarketPack["id"]>("crypto");
  let watchlist = $state<string[]>([]);
  let enabled = $state(false);
  let autostart = $state(false);
  let busy = $state(false);
  let error = $state("");
  let note = $state("");
  let destroyed = false;
  const unlisten: (() => void)[] = [];

  function explain(err: unknown): string {
    const msg = err instanceof Error ? err.message : String(err);
    return msg === "unsupported_platform"
      ? t("theme.gallery.unsupportedPlatform")
      : t("theme.gallery.applyError", { error: msg });
  }

  async function start(): Promise<void> {
    busy = true;
    error = note = "";
    try {
      // The source first, so the picture opens in the look the user chose.
      let problems = await setSceneSource({ source, mood });
      if (source === "market" && watchlist.length === 0) {
        problems = await setWatchlist([...MARKET_PACKS.find((p) => p.id === pack)!.assets]);
        watchlist = await getWatchlist();
      }
      await applyTheme(picture);
      await setWallpaperEnabled(true);
      enabled = true;
      note = problems.length > 0 ? t("home.startedWithProblems") : t("home.started");
    } catch (err) {
      error = explain(err);
    } finally {
      busy = false;
    }
  }

  async function changeAutostart(): Promise<void> {
    error = note = "";
    try {
      await setAutostart(autostart);
    } catch (err) {
      error = t("home.autostartError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    autostart = await getAutostart();
  }

  async function stop(): Promise<void> {
    busy = true;
    error = note = "";
    try {
      await setWallpaperEnabled(false);
      enabled = false;
    } catch (err) {
      error = explain(err);
    } finally {
      busy = false;
    }
  }

  onMount(async () => {
    if (!isTauriRuntime()) return;
    const keep = (stopListening: () => void) =>
      destroyed ? stopListening() : void unlisten.push(stopListening);
    void listenWallpaperEnabled((e) => (enabled = e.enabled)).then(keep);
    void listenActiveTheme((e) => (picture = e.themeId)).then(keep);
    try {
      const [state, scene, saved, starts] = await Promise.all([
        getWallpaperState(),
        getSceneSource(),
        getWatchlist(),
        getAutostart(),
      ]);
      autostart = starts;
      enabled = state.enabled;
      if (state.enabled && PICTURES.some((p) => p.id === state.themeId)) picture = state.themeId;
      ({ source, mood } = scene);
      watchlist = saved;
    } catch (err) {
      error = explain(err);
    }
  });

  onDestroy(() => {
    destroyed = true;
    for (const stopListening of unlisten) stopListening();
  });
</script>

<section class="step" aria-labelledby="home-picture">
  <h3 id="home-picture"><span class="num" aria-hidden="true">1</span>{t("home.pickPicture")}</h3>
  <div class="pictures" role="radiogroup" aria-labelledby="home-picture">
    {#each PICTURES as item (item.id)}
      <label class="picture" class:selected={picture === item.id}>
        <input type="radio" name="picture" value={item.id} bind:group={picture} />
        <img src={item.image} alt="" width="480" height="270" loading="lazy" />
        <span>{t(`${item.key}.name`)}</span>
      </label>
    {/each}
  </div>
</section>

<section class="step" aria-labelledby="home-source">
  <h3 id="home-source"><span class="num" aria-hidden="true">2</span>{t("home.pickSource")}</h3>
  <div class="sources" role="radiogroup" aria-labelledby="home-source">
    <label class="source" class:selected={source === "ambient"}>
      <input type="radio" name="source" value="ambient" bind:group={source} />
      <strong>{t("home.ambient")}</strong>
      <span>{t("home.ambient.desc")}</span>
    </label>
    <label class="source" class:selected={source === "market"}>
      <input type="radio" name="source" value="market" bind:group={source} />
      <strong>{t("home.market")}</strong>
      <span>{t("home.market.desc")}</span>
    </label>
  </div>

  {#if source === "ambient"}
    <div class="chips" role="radiogroup" aria-label={t("home.mood")}>
      {#each MOODS as item (item)}
        <label class="chip" class:selected={mood === item}>
          <input type="radio" name="mood" value={item} bind:group={mood} />
          {t(`home.mood.${item}`)}
        </label>
      {/each}
    </div>
    <p class="hint">{t(`home.mood.${mood}.desc`)}</p>
  {:else if watchlist.length > 0}
    <p class="hint">
      {t("home.ownList", { count: watchlist.length })}
      <button type="button" class="link" onclick={() => onOpenSettings("watchlist")}>
        {t("home.editList")}
      </button>
    </p>
  {:else}
    <div class="chips" role="radiogroup" aria-label={t("home.pack")}>
      {#each MARKET_PACKS as item (item.id)}
        <label class="chip" class:selected={pack === item.id}>
          <input type="radio" name="pack" value={item.id} bind:group={pack} />
          {t(`home.pack.${item.id}`)}
        </label>
      {/each}
    </div>
    <p class="hint">
      {t(`home.pack.${pack}.desc`)}
      <button type="button" class="link" onclick={() => onOpenSettings("wizard")}>
        {t("home.otherMarkets")}
      </button>
    </p>
  {/if}
</section>

<div class="go">
  <button
    type="button"
    class="primary"
    disabled={!isTauriRuntime() || busy}
    title={isTauriRuntime() ? undefined : t("theme.gallery.applyUnavailable")}
    onclick={() => void start()}
  >
    {busy ? t("home.starting") : t("home.start")}
  </button>
  {#if enabled}
    <button type="button" class="secondary" disabled={busy} onclick={() => void stop()}>
      {t("theme.gallery.disableWallpaper")}
    </button>
  {/if}
  <label class="autostart">
    <input
      type="checkbox"
      bind:checked={autostart}
      disabled={!isTauriRuntime()}
      onchange={() => void changeAutostart()}
    />
    {t("home.autostart")}
  </label>
  <p class="result" class:bad={error !== ""} role="status">{error || note}</p>
</div>

<style>
  .step {
    margin-bottom: 1.4rem;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    margin: 0 0 0.7rem;
    font-size: 1rem;
  }

  .num {
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 0.85rem;
  }

  input[type="radio"] {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  .pictures {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: 0.7rem;
  }

  .picture {
    position: relative;
    overflow: hidden;
    border: 2px solid var(--border-subtle);
    border-radius: 10px;
    background: var(--bg-surface);
    cursor: pointer;
  }

  .picture img {
    display: block;
    width: 100%;
    height: auto;
  }

  .picture span {
    display: block;
    padding: 0.35rem 0.6rem;
    font-size: 0.85rem;
  }

  .sources {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.7rem;
  }

  .source {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.8rem 1rem;
    border: 2px solid var(--border-subtle);
    border-radius: 10px;
    background: var(--bg-surface);
    cursor: pointer;
  }

  .source span,
  .hint {
    color: var(--text-secondary);
    font-size: 0.85rem;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.8rem;
  }

  .chip {
    position: relative;
    padding: 0.4rem 0.9rem;
    border: 1px solid var(--border-subtle);
    border-radius: 999px;
    background: var(--bg-elevated);
    font-size: 0.85rem;
    cursor: pointer;
  }

  .picture:hover,
  .source:hover,
  .chip:hover,
  .picture.selected,
  .source.selected,
  .chip.selected {
    border-color: var(--accent);
  }

  .picture.selected span,
  .source.selected,
  .chip.selected {
    background: var(--accent-soft);
  }

  .picture:focus-within,
  .source:focus-within,
  .chip:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .hint {
    margin: 0.6rem 0 0;
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .go {
    position: sticky;
    bottom: 0;
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.8rem 0;
    background: var(--bg-canvas);
    border-top: 1px solid var(--border-subtle);
  }

  .primary,
  .secondary {
    flex: none;
    padding: 0.6rem 1.4rem;
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-weight: 600;
    cursor: pointer;
  }

  .primary {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .autostart {
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.85rem;
    cursor: pointer;
  }

  .result {
    margin: 0;
    color: var(--text-secondary);
    font-size: 0.85rem;
  }

  .result.bad {
    color: var(--status-err);
  }
</style>
