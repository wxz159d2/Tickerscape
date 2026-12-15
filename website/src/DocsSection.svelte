<script lang="ts">
  import type { Locale } from "@tickerscape/contracts";
  import { t } from "./i18n.ts";
  import { DOC_SECTIONS, type DocSection } from "./routes.ts";

  interface Props {
    locale: Locale;
    section: DocSection;
    onSelect: (next: DocSection) => void;
  }

  let { locale, section, onSelect }: Props = $props();

  interface ProviderDocRow {
    name: string;
    marketsKeys: readonly string[];
    implemented: boolean;
    tier: string;
    accountKey: string;
    latencyKey: string;
  }

  // Strictly sourced from docs/data-sources.md.
  // Binance, gold-api.com, Finnhub, and SinoPac Shioaji are implemented; all others are Planned.
  const PROVIDERS: readonly ProviderDocRow[] = [
    {
      name: "Binance",
      marketsKeys: ["market.crypto"],
      implemented: true,
      tier: "B",
      accountKey: "site.docs.providers.accountNone",
      latencyKey: "site.docs.providers.latencyRealtime",
    },
    {
      name: "gold-api.com",
      marketsKeys: ["market.precious_metal"],
      implemented: true,
      tier: "A",
      accountKey: "site.docs.providers.accountNone",
      latencyKey: "site.docs.providers.latency30s",
    },
    {
      name: "Finnhub",
      marketsKeys: ["market.us_stock"],
      implemented: true,
      tier: "C",
      accountKey: "site.docs.providers.accountFreeKey",
      latencyKey: "site.docs.providers.latencyRealtime",
    },
    {
      name: "SinoPac Shioaji",
      marketsKeys: ["market.tw_stock"],
      implemented: true,
      tier: "C",
      accountKey: "site.docs.providers.accountBroker",
      latencyKey: "site.docs.providers.latencyRealtime",
    },
    {
      name: "Coinbase",
      marketsKeys: ["market.crypto"],
      implemented: false,
      tier: "B",
      accountKey: "site.docs.providers.accountNone",
      latencyKey: "site.docs.providers.latencyRealtime",
    },
    {
      name: "CoinMarketCap",
      marketsKeys: ["market.crypto"],
      implemented: false,
      tier: "A",
      accountKey: "site.docs.providers.accountFreeKey",
      latencyKey: "site.docs.providers.latency15s",
    },
    {
      name: "Alpaca",
      marketsKeys: ["market.us_stock"],
      implemented: false,
      tier: "C",
      accountKey: "site.docs.providers.accountFreeKey",
      latencyKey: "site.docs.providers.latencyRealtime",
    },
    {
      name: "MetalCharts",
      marketsKeys: ["market.precious_metal"],
      implemented: false,
      tier: "A",
      accountKey: "site.docs.providers.accountFreeKey",
      latencyKey: "site.docs.providers.latency30s",
    },
    {
      name: "OANDA v20",
      marketsKeys: [
        "market.fx",
        "market.crude_oil",
        "market.global_index",
        "market.precious_metal",
      ],
      implemented: false,
      tier: "C",
      accountKey: "site.docs.providers.accountDemo",
      latencyKey: "site.docs.providers.latencyRealtime",
    },
    {
      name: "Fugle",
      marketsKeys: ["market.tw_stock"],
      implemented: false,
      tier: "C",
      accountKey: "site.docs.providers.accountFugle",
      latencyKey: "site.docs.providers.latencyRealtime",
    },
    {
      name: "TWSE / TPEx OpenAPI",
      marketsKeys: ["market.tw_stock"],
      implemented: false,
      tier: "B",
      accountKey: "site.docs.providers.accountNone",
      latencyKey: "site.docs.providers.latencyEod",
    },
  ];
</script>

<section class="docs-shell">
  <header class="docs-head">
    <h1>{t(locale, "site.docs.title")}</h1>
    <p class="lead">{t(locale, "site.docs.subtitle")}</p>
  </header>

  <nav class="docs-tabs" aria-label={t(locale, "site.docs.title")}>
    {#each DOC_SECTIONS as item (item.id)}
      <a
        href={`#/docs/${item.id}`}
        class:active={section === item.id}
        onclick={(e) => {
          e.preventDefault();
          onSelect(item.id);
        }}
      >
        {t(locale, item.labelKey)}
      </a>
    {/each}
  </nav>

  <div class="docs-body">
    {#if section === "getting-started"}
      <h2>{t(locale, "site.docs.nav.gettingStarted")}</h2>
      <div class="card-grid">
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
      <article class="card callout-info">
        <h3>{t(locale, "site.docs.gettingStarted.bossKeyTitle")}</h3>
        <p>{t(locale, "site.docs.gettingStarted.bossKeyDesc")}</p>
      </article>
    {:else if section === "providers"}
      <h2>{t(locale, "site.docs.nav.providers")}</h2>
      <p class="section-intro">{t(locale, "site.docs.providers.intro")}</p>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t(locale, "site.docs.providers.colProvider")}</th>
              <th>{t(locale, "site.docs.providers.colMarkets")}</th>
              <th>{t(locale, "site.docs.providers.colStatus")}</th>
              <th>{t(locale, "site.docs.providers.colTier")}</th>
              <th>{t(locale, "site.docs.providers.colAccount")}</th>
              <th>{t(locale, "site.docs.providers.colLatency")}</th>
            </tr>
          </thead>
          <tbody>
            {#each PROVIDERS as row (row.name)}
              <tr>
                <td><strong>{row.name}</strong></td>
                <td>{row.marketsKeys.map((k) => t(locale, k)).join(" · ")}</td>
                <td>
                  <span class="status-chip" class:impl={row.implemented}>
                    {t(
                      locale,
                      row.implemented
                        ? "site.docs.providers.statusImplemented"
                        : "site.docs.providers.statusPlanned",
                    )}
                  </span>
                </td>
                <td><span class="tier-chip">{row.tier}</span></td>
                <td>{t(locale, row.accountKey)}</td>
                <td>{t(locale, row.latencyKey)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      <article class="card callout-warn">
        <h3>{t(locale, "site.docs.providers.shioajiTitle")}</h3>
        <p class="warn-strong">{t(locale, "site.docs.providers.shioajiWarning")}</p>
        <p class="sub-p">{t(locale, "site.docs.providers.shioajiSteps")}</p>
      </article>

      <article class="card">
        <h3>{t(locale, "site.docs.providers.binanceTitle")}</h3>
        <p>{t(locale, "site.docs.providers.binanceDesc")}</p>
      </article>
    {:else if section === "layer-studio"}
      <h2>{t(locale, "site.docs.nav.layerStudio")}</h2>
      <p class="section-intro">{t(locale, "site.docs.studio.intro")}</p>
      <div class="card-grid">
        <article class="card">
          <h3>{t(locale, "site.docs.studio.step1Title")}</h3>
          <p>{t(locale, "site.docs.studio.step1Desc")}</p>
        </article>
        <article class="card">
          <h3>{t(locale, "site.docs.studio.step2Title")}</h3>
          <p>{t(locale, "site.docs.studio.step2Desc")}</p>
        </article>
        <article class="card">
          <h3>{t(locale, "site.docs.studio.step3Title")}</h3>
          <p>{t(locale, "site.docs.studio.step3Desc")}</p>
        </article>
      </div>
    {:else if section === "themes"}
      <h2>{t(locale, "site.docs.nav.themes")}</h2>
      <p class="section-intro">{t(locale, "site.docs.themes.intro")}</p>
      <div class="card-grid">
        <article class="card">
          <h3>{t(locale, "site.docs.themes.step1Title")}</h3>
          <p>{t(locale, "site.docs.themes.step1Desc")}</p>
        </article>
        <article class="card">
          <h3>{t(locale, "site.docs.themes.step2Title")}</h3>
          <p>{t(locale, "site.docs.themes.step2Desc")}</p>
        </article>
        <article class="card">
          <h3>{t(locale, "site.docs.themes.step3Title")}</h3>
          <p>{t(locale, "site.docs.themes.step3Desc")}</p>
        </article>
      </div>
    {:else}
      <h2>{t(locale, "site.docs.nav.faq")}</h2>
      <div class="faq-list">
        <article class="card">
          <h3>{t(locale, "site.docs.faq.q1")}</h3>
          <p>{t(locale, "site.docs.faq.a1")}</p>
        </article>
        <article class="card">
          <h3>{t(locale, "site.docs.faq.q2")}</h3>
          <p>{t(locale, "site.docs.faq.a2")}</p>
        </article>
        <article class="card">
          <h3>{t(locale, "site.docs.faq.q3")}</h3>
          <p>{t(locale, "site.docs.faq.a3")}</p>
        </article>
        <article class="card">
          <h3>{t(locale, "site.docs.faq.q4")}</h3>
          <p>{t(locale, "site.docs.faq.a4")}</p>
        </article>
      </div>
    {/if}
  </div>
</section>

<style>
  .docs-head h1 {
    margin: 0 0 0.5rem;
    font-size: clamp(1.6rem, 3vw, 2.3rem);
    line-height: 1.25;
  }

  .lead {
    margin: 0 0 1.25rem;
    color: #a9beb5;
    max-width: 740px;
  }

  .docs-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    padding-bottom: 1rem;
    margin-bottom: 1.5rem;
    border-bottom: 1px solid #22332d;
  }

  .docs-tabs a {
    text-decoration: none;
    color: #9cb2a9;
    padding: 0.45rem 0.85rem;
    border-radius: 8px;
    border: 1px solid #243831;
    background: #121c19;
    font-size: 0.88rem;
  }

  .docs-tabs a.active {
    background: #17332a;
    border-color: #38b288;
    color: #5ee0b3;
    font-weight: 600;
  }

  .docs-body h2 {
    margin: 0 0 0.75rem;
    font-size: 1.35rem;
  }

  .section-intro {
    margin: 0 0 1.25rem;
    color: #a9beb5;
    max-width: 780px;
  }

  .card-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 1rem;
    margin-bottom: 1.25rem;
  }

  .faq-list {
    display: grid;
    gap: 0.9rem;
  }

  .card {
    background: #141f1c;
    border: 1px solid #243831;
    border-radius: 12px;
    padding: 1.15rem;
    margin-bottom: 1rem;
  }

  .card-grid .card,
  .faq-list .card {
    margin-bottom: 0;
  }

  .card h3 {
    margin: 0 0 0.45rem;
    font-size: 1.02rem;
  }

  .card p {
    margin: 0;
    color: #a9beb5;
    font-size: 0.92rem;
    overflow-wrap: anywhere;
  }

  .sub-p {
    margin-top: 0.65rem !important;
  }

  .callout-info {
    border-color: #2f6c56;
    background: #11221c;
  }

  .callout-warn {
    border-color: #8c6a24;
    background: #1d1a11;
  }

  .warn-strong {
    color: #f3d796 !important;
  }

  .table-wrap {
    overflow-x: auto;
    margin-bottom: 1.25rem;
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
    white-space: nowrap;
  }

  .tier-chip,
  .status-chip {
    display: inline-block;
    padding: 0.14rem 0.5rem;
    border-radius: 999px;
    font-weight: 700;
    font-size: 0.78rem;
    white-space: nowrap;
  }

  .tier-chip {
    background: #17332a;
    color: #5ee0b3;
  }

  .status-chip {
    background: #232c33;
    color: #a3b6c6;
  }

  .status-chip.impl {
    background: #17332a;
    color: #5ee0b3;
  }
</style>
