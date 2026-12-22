<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { Locale } from "@tickerscape/contracts";
  import { renderAquarium } from "@tickerscape/theme-aquarium";
  import { preloadCityNight, renderCityNight } from "@tickerscape/theme-city-night";
  import { renderInkFlow } from "@tickerscape/theme-ink-flow";
  import { renderLeekField } from "@tickerscape/theme-leek-field";
  import DocsSection from "./DocsSection.svelte";
  import { LOCALES, t } from "./i18n.ts";
  import { parseHash, routeToHash, type DocSection, type Page } from "./routes.ts";

  type DemoTheme = "leek-field" | "city-night" | "aquarium" | "ink-flow";

  const initialRoute =
    typeof window !== "undefined"
      ? parseHash(window.location.hash)
      : { page: "overview" as Page, doc: "getting-started" as DocSection };

  let locale = $state<Locale>("zh-TW");
  let page = $state<Page>(initialRoute.page);
  let docSection = $state<DocSection>(initialRoute.doc);
  let demoTheme = $state<DemoTheme>("leek-field");
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let reducedMotion = $state(false);

  let rafId = 0;
  let startMs = 0;

  $effect(() => {
    document.documentElement.lang = locale;
  });

  function navigate(nextPage: Page, nextDoc: DocSection = docSection): void {
    page = nextPage;
    docSection = nextDoc;
    const nextHash = routeToHash({ page: nextPage, doc: nextDoc });
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
  }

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

  function drawShowcaseFrame(sec: number, frozen: boolean): void {
    if (page !== "overview" || !canvasEl) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;
    const wave = frozen ? 0.58 : 0.5 + 0.35 * Math.sin(sec * 0.4);

    if (demoTheme === "leek-field") {
      renderLeekField(ctx, {
        params: {
          growth: wave,
          wind: frozen ? 0.1 : 0.4,
          sunlight: 0.72,
          rain: 0.08,
          insects: 0.5,
        },
        timeSec: sec,
        session: "open",
        frozen,
      });
    } else if (demoTheme === "city-night") {
      renderCityNight(ctx, {
        params: { lights: 0.7, traffic: 0.55, skyGlow: wave, fog: 0.16, rain: 0.5 },
        timeSec: sec,
        session: "open",
        frozen,
      });
    } else if (demoTheme === "ink-flow") {
      renderInkFlow(ctx, {
        params: { flow: 0.45, warmth: wave, streams: 0.7, glow: 0.6, drops: 0.5 },
        timeSec: sec,
        session: "open",
        frozen,
      });
    } else {
      renderAquarium(ctx, {
        params: { activity: 0.55, buoyancy: wave, bubbles: 0.45, clarity: 0.78, school: 0.5 },
        timeSec: sec,
        session: "open",
        frozen,
      });
    }
  }

  function loop(nowMs: number): void {
    if (reducedMotion) {
      rafId = 0;
      return;
    }
    rafId = window.requestAnimationFrame(loop);
    if (startMs === 0) startMs = nowMs;
    drawShowcaseFrame((nowMs - startMs) / 1000, false);
  }

  function startOrPauseLoop(): void {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (reducedMotion) {
      drawShowcaseFrame(0, true);
    } else {
      rafId = window.requestAnimationFrame(loop);
    }
  }

  $effect(() => {
    // Re-render static frame when theme/page changes under reduced motion
    void demoTheme;
    void page;
    if (reducedMotion) {
      drawShowcaseFrame(0, true);
    }
  });

  onMount(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion = mq.matches;
    const onMotionChange = (ev: MediaQueryListEvent) => {
      reducedMotion = ev.matches;
      startOrPauseLoop();
    };
    mq.addEventListener("change", onMotionChange);

    const onHashChange = () => {
      const parsed = parseHash(window.location.hash);
      page = parsed.page;
      docSection = parsed.doc;
    };
    window.addEventListener("hashchange", onHashChange);

    void preloadCityNight().then(() => {
      if (reducedMotion && demoTheme === "city-night") {
        drawShowcaseFrame(0, true);
      }
    });

    startOrPauseLoop();

    return () => {
      mq.removeEventListener("change", onMotionChange);
      window.removeEventListener("hashchange", onHashChange);
    };
  });

  onDestroy(() => {
    if (rafId) window.cancelAnimationFrame(rafId);
  });
</script>

<div class="site">
  <header class="topbar">
    <div class="topbar-inner">
      <a
        href="#/"
        class="brand"
        onclick={(e) => {
          e.preventDefault();
          navigate("overview");
        }}
      >
        <span class="logo">T</span>
        <span>{t(locale, "app.name")}</span>
      </a>

      <nav class="nav" aria-label="Main">
        <a
          href="#/"
          class:active={page === "overview"}
          onclick={(e) => {
            e.preventDefault();
            navigate("overview");
          }}
        >
          {t(locale, "site.nav.overview")}
        </a>
        <a
          href="#/markets"
          class:active={page === "markets"}
          onclick={(e) => {
            e.preventDefault();
            navigate("markets");
          }}
        >
          {t(locale, "site.nav.markets")}
        </a>
        <a
          href={`#/docs/${docSection}`}
          class:active={page === "docs"}
          onclick={(e) => {
            e.preventDefault();
            navigate("docs", docSection);
          }}
        >
          {t(locale, "site.nav.docs")}
        </a>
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
          <a
            href="#/markets"
            class="btn-primary"
            onclick={(e) => {
              e.preventDefault();
              navigate("markets");
            }}
          >
            {t(locale, "site.hero.ctaMarkets")}
          </a>
          <a
            href="#/docs/getting-started"
            class="btn-secondary"
            onclick={(e) => {
              e.preventDefault();
              navigate("docs", "getting-started");
            }}
          >
            {t(locale, "site.hero.ctaDocs")}
          </a>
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
          <div class="showcase-caption">
            <p>{t(locale, `site.showcase.caption.${demoTheme}`)}</p>
            {#if reducedMotion}
              <span class="motion-pill">{t(locale, "site.showcase.reducedMotion")}</span>
            {/if}
          </div>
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
      <DocsSection {locale} section={docSection} onSelect={(next) => navigate("docs", next)} />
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
    background: rgba(12, 19, 17, 0.92);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid #22332d;
  }

  .topbar-inner {
    max-width: 1060px;
    margin: 0 auto;
    padding: 0.75rem 1rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.65rem 1rem;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    text-decoration: none;
    color: inherit;
    font-weight: 700;
    font-size: 1.02rem;
  }

  .logo {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    display: grid;
    place-items: center;
    background: #38b288;
    color: #091511;
    flex-shrink: 0;
  }

  .nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .nav a {
    text-decoration: none;
    color: #9cb2a9;
    padding: 0.4rem 0.75rem;
    border-radius: 8px;
    font-size: 0.9rem;
  }

  .nav a.active {
    background: #17332a;
    color: #5ee0b3;
    font-weight: 600;
  }

  .locale-select {
    padding: 0.35rem 0.6rem;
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
    padding: 1.75rem 1rem 2.5rem;
    box-sizing: border-box;
  }

  .pill {
    display: inline-block;
    padding: 0.25rem 0.75rem;
    border-radius: 999px;
    background: #17332a;
    color: #5ee0b3;
    font-size: 0.8rem;
    font-weight: 600;
    margin-bottom: 1rem;
  }

  h1 {
    margin: 0 0 0.8rem;
    font-size: clamp(1.55rem, 3.2vw, 2.45rem);
    line-height: 1.25;
  }

  .lead {
    margin: 0 0 1.35rem;
    color: #a9beb5;
    max-width: 740px;
    font-size: 1rem;
  }

  .cta-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.7rem;
    margin-bottom: 1.75rem;
  }

  .btn-primary,
  .btn-secondary {
    display: inline-block;
    text-decoration: none;
    padding: 0.6rem 1.15rem;
    border-radius: 10px;
    font-size: 0.94rem;
  }

  .btn-primary {
    background: #38b288;
    color: #081511;
    font-weight: 700;
  }

  .btn-secondary {
    border: 1px solid #2e453d;
    background: #16221e;
    color: #ecf3f0;
  }

  .showcase {
    border-radius: 14px;
    overflow: hidden;
    border: 1px solid #243831;
    background: #0b1116;
    margin-bottom: 2.5rem;
  }

  .showcase-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    padding: 0.55rem 0.7rem;
    background: #121c19;
    border-bottom: 1px solid #243831;
  }

  .showcase-tabs button {
    border: 1px solid transparent;
    background: transparent;
    color: #9cb2a9;
    padding: 0.32rem 0.7rem;
    border-radius: 8px;
    cursor: pointer;
    font: inherit;
    font-size: 0.85rem;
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

  .showcase-caption {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding: 0.75rem 0.95rem;
    background: #121c19;
    border-top: 1px solid #243831;
  }

  .showcase-caption p {
    margin: 0;
    color: #b7cac2;
    font-size: 0.88rem;
  }

  .motion-pill {
    display: inline-block;
    padding: 0.16rem 0.55rem;
    border-radius: 999px;
    background: #232c33;
    color: #b8c9d8;
    font-size: 0.76rem;
    font-weight: 600;
  }

  .feature-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 1rem;
  }

  .card {
    background: #141f1c;
    border: 1px solid #243831;
    border-radius: 12px;
    padding: 1.15rem;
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
    padding: 1.15rem;
    margin-bottom: 1.35rem;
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
    margin-bottom: 1.35rem;
    border: 1px solid #243831;
    border-radius: 12px;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    background: #141f1c;
    font-size: 0.88rem;
  }

  th,
  td {
    text-align: left;
    padding: 0.75rem 0.85rem;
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
    font-size: 0.78rem;
    white-space: nowrap;
  }

  .warn-box {
    border-color: #7c6023;
  }

  .footer {
    border-top: 1px solid #22332d;
    padding: 1.15rem 1rem;
    text-align: center;
    color: #7d968c;
    font-size: 0.84rem;
  }

  @media (min-width: 720px) {
    .topbar-inner {
      padding: 0.85rem 1.5rem;
    }

    .main {
      padding: 2.25rem 1.5rem 3rem;
    }
  }
</style>
