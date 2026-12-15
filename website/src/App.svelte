<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { Locale } from "@tickerscape/contracts";
  import { renderAquarium } from "@tickerscape/theme-aquarium";
  import { renderCityNight } from "@tickerscape/theme-city-night";
  import { renderInkFlow } from "@tickerscape/theme-ink-flow";
  import { renderLeekField } from "@tickerscape/theme-leek-field";
  import { LOCALES, t } from "./i18n.ts";

  type Page = "overview" | "markets" | "docs";
  type DemoTheme = "leek-field" | "city-night" | "aquarium" | "ink-flow";

  let locale = $state<Locale>("zh-TW");
  let page = $state<Page>("overview");
  let demoTheme = $state<DemoTheme>("leek-field");
  let canvasEl = $state<HTMLCanvasElement | null>(null);

  let rafId = 0;
  let startMs = 0;

  $effect(() => {
    document.documentElement.lang = locale;
  });

  const MARKET_ROWS = [
    {
      market: "market.crypto",
      cap: "site.markets.row.crypto",
      req: "site.markets.req.crypto",
      tier: "B, A",
    },
    {
      market: "market.us_stock",
      cap: "site.markets.row.us",
      req: "site.markets.req.us",
      tier: "C",
    },
    {
      market: "market.precious_metal",
      cap: "site.markets.row.metal",
      req: "site.markets.req.metal",
      tier: "A",
    },
    { market: "market.fx", cap: "site.markets.row.fx", req: "site.markets.req.fx", tier: "C" },
    {
      market: "market.crude_oil",
      cap: "site.markets.row.oil",
      req: "site.markets.req.oil",
      tier: "C",
    },
    {
      market: "market.global_index",
      cap: "site.markets.row.index",
      req: "site.markets.req.index",
      tier: "C",
    },
    {
      market: "market.tw_stock",
      cap: "site.markets.row.tw",
      req: "site.markets.req.tw",
      tier: "C / B",
    },
  ] as const;

  function loop(nowMs: number): void {
    rafId = window.requestAnimationFrame(loop);
    if (page !== "overview" || !canvasEl) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;
    if (startMs === 0) startMs = nowMs;
    const sec = (nowMs - startMs) / 1000;
    const wave = 0.5 + 0.35 * Math.sin(sec * 0.4);

    if (demoTheme === "leek-field") {
      renderLeekField(ctx, {
        params: { growth: wave, wind: 0.4, sunlight: 0.72, rain: 0.08 },
        timeSec: sec,
        session: "open",
        frozen: false,
      });
    } else if (demoTheme === "city-night") {
      renderCityNight(ctx, {
        params: { lights: 0.7, traffic: 0.55, skyGlow: wave, fog: 0.16 },
        timeSec: sec,
        session: "open",
        frozen: false,
      });
    } else if (demoTheme === "ink-flow") {
      renderInkFlow(ctx, {
        params: { flow: 0.45, warmth: wave, streams: 0.7, glow: 0.6 },
        timeSec: sec,
        session: "open",
        frozen: false,
      });
    } else {
      renderAquarium(ctx, {
        params: { activity: 0.55, buoyancy: wave, bubbles: 0.45, clarity: 0.78 },
        timeSec: sec,
        session: "open",
        frozen: false,
      });
    }
  }

  onMount(() => {
    rafId = window.requestAnimationFrame(loop);
  });

  onDestroy(() => {
    if (rafId) window.cancelAnimationFrame(rafId);
  });
</script>

<div class="site">
  <header class="topbar">
    <div class="topbar-inner">
      <button type="button" class="brand" onclick={() => (page = "overview")}>
        <span class="logo">T</span>
        <span>{t(locale, "app.name")}</span>
      </button>

      <nav class="nav" aria-label="Main">
        <button
          type="button"
          class:active={page === "overview"}
          onclick={() => (page = "overview")}
        >
          {t(locale, "site.nav.overview")}
        </button>
        <button type="button" class:active={page === "markets"} onclick={() => (page = "markets")}>
          {t(locale, "site.nav.markets")}
        </button>
        <button type="button" class:active={page === "docs"} onclick={() => (page = "docs")}>
          {t(locale, "site.nav.docs")}
        </button>
      </nav>

      <select class="locale-select" aria-label={t(locale, "settings.language")} bind:value={locale}>
        {#each LOCALES as code (code)}
          <option value={code}>{t(locale, `locale.${code}`)}</option>
        {/each}
      </select>
    </div>
  </header>

  <main class="main">
    {#if page === "overview"}
      <section class="hero">
        <span class="pill">{t(locale, "site.hero.badge")}</span>
        <h1>{t(locale, "site.hero.title")}</h1>
        <p class="lead">{t(locale, "site.hero.desc")}</p>
        <div class="cta-row">
          <button type="button" class="btn-primary" onclick={() => (page = "markets")}>
            {t(locale, "site.hero.ctaMarkets")}
          </button>
          <button type="button" class="btn-secondary" onclick={() => (page = "docs")}>
            {t(locale, "site.hero.ctaDocs")}
          </button>
        </div>

        <div class="showcase">
          <div class="showcase-tabs">
            <button
              type="button"
              class:selected={demoTheme === "leek-field"}
              onclick={() => (demoTheme = "leek-field")}
            >
              {t(locale, "theme.leekField.name")}
            </button>
            <button
              type="button"
              class:selected={demoTheme === "city-night"}
              onclick={() => (demoTheme = "city-night")}
            >
              {t(locale, "theme.cityNight.name")}
            </button>
            <button
              type="button"
              class:selected={demoTheme === "aquarium"}
              onclick={() => (demoTheme = "aquarium")}
            >
              {t(locale, "theme.aquarium.name")}
            </button>
            <button
              type="button"
              class:selected={demoTheme === "ink-flow"}
              onclick={() => (demoTheme = "ink-flow")}
            >
              {t(locale, "theme.inkFlow.name")}
            </button>
          </div>
          <canvas bind:this={canvasEl} width="960" height="440"></canvas>
        </div>
      </section>

      <section class="features">
        <h2>{t(locale, "site.features.title")}</h2>
        <div class="feature-grid">
          <article class="card">
            <h3>{t(locale, "site.features.stealthTitle")}</h3>
            <p>{t(locale, "site.features.stealthDesc")}</p>
          </article>
          <article class="card">
            <h3>{t(locale, "site.features.studioTitle")}</h3>
            <p>{t(locale, "site.features.studioDesc")}</p>
          </article>
          <article class="card">
            <h3>{t(locale, "site.features.localTitle")}</h3>
            <p>{t(locale, "site.features.localDesc")}</p>
          </article>
        </div>
      </section>
    {:else if page === "markets"}
      <section class="doc-section">
        <h1>{t(locale, "site.markets.title")}</h1>
        <p class="lead">{t(locale, "site.markets.subtitle")}</p>

        <div class="tier-box">
          <h2>{t(locale, "site.markets.tiersHeading")}</h2>
          <ul>
            <li>{t(locale, "site.markets.tierA")}</li>
            <li>{t(locale, "site.markets.tierB")}</li>
            <li>{t(locale, "site.markets.tierC")}</li>
          </ul>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t(locale, "site.markets.colMarket")}</th>
                <th>{t(locale, "site.markets.colCapability")}</th>
                <th>{t(locale, "site.markets.colRequirement")}</th>
                <th>{t(locale, "site.markets.colTier")}</th>
              </tr>
            </thead>
            <tbody>
              {#each MARKET_ROWS as row (row.market)}
                <tr>
                  <td><strong>{t(locale, row.market)}</strong></td>
                  <td>{t(locale, row.cap)}</td>
                  <td>{t(locale, row.req)}</td>
                  <td><span class="tier-chip">{row.tier}</span></td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <div class="card warn-box">
          <h3>{t(locale, "site.markets.unsupportedTitle")}</h3>
          <p>{t(locale, "site.markets.unsupportedDesc")}</p>
        </div>
      </section>
    {:else}
      <section class="doc-section">
        <h1>{t(locale, "site.docs.title")}</h1>
        <div class="feature-grid">
          <article class="card">
            <h3>{t(locale, "site.docs.step1Title")}</h3>
            <p>{t(locale, "site.docs.step1Desc")}</p>
          </article>
          <article class="card">
            <h3>{t(locale, "site.docs.step2Title")}</h3>
            <p>{t(locale, "site.docs.step2Desc")}</p>
          </article>
          <article class="card">
            <h3>{t(locale, "site.docs.step3Title")}</h3>
            <p>{t(locale, "site.docs.step3Desc")}</p>
          </article>
        </div>
      </section>
    {/if}
  </main>

  <footer class="footer">
    <p>{t(locale, "site.footer.copy")}</p>
  </footer>
</div>

<style>
  :global(body) {
    margin: 0;
    background: #0c1311;
    color: #ecf3f0;
    font-family:
      "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", "Inter", system-ui, sans-serif;
    line-height: 1.6;
  }

  .site {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  .topbar {
    position: sticky;
    top: 0;
    z-index: 10;
    background: rgba(12, 19, 17, 0.88);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid #22332d;
  }

  .topbar-inner {
    max-width: 1060px;
    margin: 0 auto;
    padding: 0.85rem 1.5rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    border: 0;
    background: transparent;
    color: inherit;
    font-weight: 700;
    font-size: 1.05rem;
    cursor: pointer;
  }

  .logo {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    background: #38b288;
    color: #091511;
  }

  .nav {
    display: flex;
    gap: 0.4rem;
  }

  .nav button {
    border: 0;
    background: transparent;
    color: #9cb2a9;
    padding: 0.45rem 0.85rem;
    border-radius: 8px;
    cursor: pointer;
    font: inherit;
    font-size: 0.92rem;
  }

  .nav button.active {
    background: #17332a;
    color: #5ee0b3;
    font-weight: 600;
  }

  .locale-select {
    padding: 0.35rem 0.65rem;
    border-radius: 8px;
    border: 1px solid #2b3f38;
    background: #15211d;
    color: #ecf3f0;
    font: inherit;
    font-size: 0.85rem;
  }

  .main {
    flex: 1;
    max-width: 1060px;
    width: 100%;
    margin: 0 auto;
    padding: 2.5rem 1.5rem;
    box-sizing: border-box;
  }

  .pill {
    display: inline-block;
    padding: 0.25rem 0.75rem;
    border-radius: 999px;
    background: #17332a;
    color: #5ee0b3;
    font-size: 0.82rem;
    font-weight: 600;
    margin-bottom: 1rem;
  }

  h1 {
    margin: 0 0 0.8rem;
    font-size: clamp(1.75rem, 3.2vw, 2.5rem);
    line-height: 1.25;
  }

  .lead {
    margin: 0 0 1.5rem;
    color: #a9beb5;
    max-width: 740px;
    font-size: 1.02rem;
  }

  .cta-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-bottom: 2rem;
  }

  .btn-primary {
    padding: 0.65rem 1.25rem;
    border-radius: 10px;
    border: 0;
    background: #38b288;
    color: #081511;
    font-weight: 700;
    cursor: pointer;
    font: inherit;
  }

  .btn-secondary {
    padding: 0.65rem 1.25rem;
    border-radius: 10px;
    border: 1px solid #2e453d;
    background: #16221e;
    color: #ecf3f0;
    cursor: pointer;
    font: inherit;
  }

  .showcase {
    border-radius: 14px;
    overflow: hidden;
    border: 1px solid #243831;
    background: #0b1116;
    margin-bottom: 3rem;
  }

  .showcase-tabs {
    display: flex;
    gap: 0.4rem;
    padding: 0.6rem 0.75rem;
    background: #121c19;
    border-bottom: 1px solid #243831;
  }

  .showcase-tabs button {
    border: 1px solid transparent;
    background: transparent;
    color: #9cb2a9;
    padding: 0.35rem 0.75rem;
    border-radius: 8px;
    cursor: pointer;
    font: inherit;
    font-size: 0.86rem;
  }

  .showcase-tabs button.selected {
    background: #17332a;
    border-color: #38b288;
    color: #5ee0b3;
    font-weight: 600;
  }

  canvas {
    width: 100%;
    height: auto;
    display: block;
  }

  .feature-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 1rem;
  }

  .card {
    background: #141f1c;
    border: 1px solid #243831;
    border-radius: 12px;
    padding: 1.25rem;
  }

  .card h3 {
    margin: 0 0 0.5rem;
    font-size: 1.05rem;
  }

  .card p {
    margin: 0;
    color: #a9beb5;
    font-size: 0.92rem;
  }

  .tier-box {
    background: #141f1c;
    border: 1px solid #243831;
    border-radius: 12px;
    padding: 1.25rem;
    margin-bottom: 1.5rem;
  }

  .tier-box h2 {
    margin: 0 0 0.6rem;
    font-size: 1.1rem;
  }

  .tier-box ul {
    margin: 0;
    padding-left: 1.2rem;
    color: #b7cac2;
  }

  .table-wrap {
    overflow-x: auto;
    margin-bottom: 1.5rem;
    border: 1px solid #243831;
    border-radius: 12px;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    background: #141f1c;
    font-size: 0.9rem;
  }

  th,
  td {
    text-align: left;
    padding: 0.85rem 1rem;
    border-bottom: 1px solid #22332d;
  }

  th {
    background: #192824;
    color: #9cb2a9;
    font-weight: 600;
  }

  .tier-chip {
    display: inline-block;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    background: #17332a;
    color: #5ee0b3;
    font-weight: 700;
    font-size: 0.8rem;
  }

  .warn-box {
    border-color: #7c6023;
  }

  .footer {
    border-top: 1px solid #22332d;
    padding: 1.25rem 1.5rem;
    text-align: center;
    color: #7d968c;
    font-size: 0.85rem;
  }
</style>
