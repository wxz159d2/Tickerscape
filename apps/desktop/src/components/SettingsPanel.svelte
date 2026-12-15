<script lang="ts">
  import type { Locale, Market } from "@tickerscape/contracts";
  import {
    defaultColorConvention,
    formatMessage,
    formatPercent,
    localizeSymbol,
    type MarketColorConvention,
  } from "../lib/i18n.ts";
  import { ALL_MARKETS, PROVIDER_CATALOG, recommendProvidersForMarkets } from "../lib/providers.ts";

  interface Props {
    locale: Locale;
  }

  let { locale }: Props = $props();
  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  type SettingsTab = "wizard" | "watchlist" | "bindings" | "stealth";
  let activeTab = $state<SettingsTab>("wizard");

  // --- Tab 1: Providers & Setup Wizard ---
  let selectedMarkets = $state<Market[]>(["crypto", "us_stock", "tw_stock"]);
  let keyInputs = $state<Record<string, string>>({});
  let savedProviders = $state<Record<string, boolean>>({});

  const recommended = $derived(recommendProvidersForMarkets(selectedMarkets));

  function toggleMarket(market: Market): void {
    if (selectedMarkets.includes(market)) {
      selectedMarkets = selectedMarkets.filter((m) => m !== market);
    } else {
      selectedMarkets = [...selectedMarkets, market];
    }
  }

  function saveProviderKey(id: string): void {
    const val = keyInputs[id]?.trim();
    if (!val) return;
    // Clear plaintext immediately after submission per contract rule
    keyInputs = { ...keyInputs, [id]: "" };
    savedProviders = { ...savedProviders, [id]: true };
  }

  // --- Tab 2: Unlimited Watchlist ---
  const POPULAR_ASSETS = [
    "TWSE:2330",
    "TWSE:0050",
    "NASDAQ:AAPL",
    "NASDAQ:NVDA",
    "BINANCE:BTCUSDT",
    "BINANCE:ETHUSDT",
    "METAL:XAUUSD",
    "FX:USDTWD",
    "OIL:WTI",
    "INDEX:SPX",
  ] as const;

  let watchlist = $state<string[]>(["TWSE:2330", "NASDAQ:NVDA", "BINANCE:BTCUSDT", "METAL:XAUUSD"]);
  let assetInput = $state("");

  function addAsset(raw: string): void {
    const normalized = raw.trim().toUpperCase();
    if (!normalized.includes(":") || watchlist.includes(normalized)) return;
    watchlist = [...watchlist, normalized];
  }

  function submitAsset(): void {
    addAsset(assetInput);
    assetInput = "";
  }

  function removeAsset(id: string): void {
    watchlist = watchlist.filter((item) => item !== id);
  }

  // --- Tab 3: Binding Cipher Editor ---
  interface BindingRow {
    param: string;
    signal: string;
    invert: boolean;
  }

  const SIGNALS = [
    "watchlist.change",
    "watchlist.volatility",
    "watchlist.breadth",
    "portfolio_pnl",
    "market_session",
    "TWSE:2330.change_pct",
    "NASDAQ:NVDA.change_pct",
    "BINANCE:BTCUSDT.change_pct",
  ] as const;

  let bindingTheme = $state<
    "leek-field" | "city-night" | "aquarium" | "ink-flow" | "layered-scene"
  >("leek-field");
  let bindingsByTheme = $state<Record<string, BindingRow[]>>({
    "leek-field": [
      { param: "growth", signal: "watchlist.change", invert: false },
      { param: "wind", signal: "watchlist.volatility", invert: false },
      { param: "sunlight", signal: "watchlist.breadth", invert: false },
      { param: "rain", signal: "portfolio_pnl", invert: true },
    ],
    "city-night": [
      { param: "lights", signal: "watchlist.breadth", invert: false },
      { param: "traffic", signal: "watchlist.volatility", invert: false },
      { param: "skyGlow", signal: "watchlist.change", invert: false },
      { param: "fog", signal: "portfolio_pnl", invert: true },
    ],
    aquarium: [
      { param: "activity", signal: "watchlist.volatility", invert: false },
      { param: "buoyancy", signal: "watchlist.change", invert: false },
      { param: "clarity", signal: "watchlist.breadth", invert: false },
      { param: "bubbles", signal: "portfolio_pnl", invert: false },
    ],
    "ink-flow": [
      { param: "flow", signal: "watchlist.volatility", invert: false },
      { param: "warmth", signal: "watchlist.change", invert: false },
      { param: "streams", signal: "watchlist.breadth", invert: false },
      { param: "glow", signal: "portfolio_pnl", invert: false },
    ],
    "layered-scene": [
      { param: "mood", signal: "watchlist.change", invert: false },
      { param: "energy", signal: "watchlist.volatility", invert: false },
      { param: "wind", signal: "watchlist.volatility", invert: false },
      { param: "light", signal: "watchlist.breadth", invert: false },
      { param: "weather", signal: "portfolio_pnl", invert: true },
      { param: "calm", signal: "market_session", invert: false },
    ],
  });

  const activeBindings = $derived(bindingsByTheme[bindingTheme] ?? []);

  // --- Tab 4: Stealth, Boss Key & Decode Card (W10 frontend) ---
  let bossHotkey = $state("Ctrl+Shift+B");
  let bossFrozen = $state(false);
  let colorOverride = $state<MarketColorConvention | "auto">("auto");

  const effectiveColors = $derived<MarketColorConvention>(
    colorOverride === "auto" ? defaultColorConvention(locale) : colorOverride,
  );

  // Sample preview changes for the private Decode Card until live data://quote streams arrive
  const SAMPLE_CHANGES: Record<string, number> = {
    "TWSE:2330": 1.85,
    "TWSE:0050": 0.92,
    "NASDAQ:AAPL": 0.64,
    "NASDAQ:NVDA": 3.42,
    "BINANCE:BTCUSDT": -1.24,
    "BINANCE:ETHUSDT": -0.78,
    "METAL:XAUUSD": 0.45,
    "FX:USDTWD": 0.12,
    "OIL:WTI": -0.95,
    "INDEX:SPX": 0.58,
  };

  function changeTone(pct: number): "up" | "down" {
    const isUp = pct >= 0;
    if (effectiveColors === "red-up") {
      return isUp ? "up" : "down";
    }
    return isUp ? "down" : "up";
  }
</script>

<section class="settings-panel">
  <div class="tabs" role="tablist" aria-label={t("nav.settings")}>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "wizard"}
      class:active={activeTab === "wizard"}
      onclick={() => (activeTab = "wizard")}
    >
      {t("settings.tab.wizard")}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "watchlist"}
      class:active={activeTab === "watchlist"}
      onclick={() => (activeTab = "watchlist")}
    >
      {t("settings.tab.watchlist")}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "bindings"}
      class:active={activeTab === "bindings"}
      onclick={() => (activeTab = "bindings")}
    >
      {t("settings.tab.bindings")}
    </button>
    <button
      type="button"
      role="tab"
      aria-selected={activeTab === "stealth"}
      class:active={activeTab === "stealth"}
      onclick={() => (activeTab = "stealth")}
    >
      {t("settings.tab.stealth")}
    </button>
  </div>

  {#if activeTab === "wizard"}
    <div class="panel">
      <h4>{t("settings.wizard.marketsHeading")}</h4>
      <div class="market-chips">
        {#each ALL_MARKETS as market (market)}
          <button
            type="button"
            class="chip"
            class:selected={selectedMarkets.includes(market)}
            onclick={() => toggleMarket(market)}
          >
            {t(`market.${market}`)}
          </button>
        {/each}
      </div>

      <h4>{t("settings.wizard.recommended", { count: recommended.length })}</h4>
      <div class="provider-list">
        {#each recommended as provider (provider.id)}
          <article class="provider-card">
            <div class="provider-head">
              <div>
                <strong>{provider.name}</strong>
                <span class="meta-code">{provider.connection}</span>
              </div>
              <div class="badges">
                <span class={`tier tier-${provider.tier}`}>
                  {t(`settings.wizard.tier.${provider.tier}`)}
                </span>
                <span class="tag">
                  {provider.delayed ? t("settings.wizard.delayed") : t("settings.wizard.realtime")}
                </span>
                <span class="tag">
                  {provider.needsKey ? t("settings.wizard.needsKey") : t("settings.wizard.noKey")}
                </span>
                {#if provider.needsBrokerageAccount}
                  <span class="tag warn">{t("settings.wizard.needsBroker")}</span>
                {/if}
              </div>
            </div>

            {#if provider.needsKey}
              <div class="key-row">
                <input
                  type="password"
                  autocomplete="off"
                  placeholder={t("settings.wizard.keyPlaceholder")}
                  value={keyInputs[provider.id] ?? ""}
                  oninput={(e) => {
                    keyInputs = { ...keyInputs, [provider.id]: e.currentTarget.value };
                  }}
                />
                <button
                  type="button"
                  class="btn-primary"
                  onclick={() => saveProviderKey(provider.id)}
                >
                  {t("settings.wizard.saveKey")}
                </button>
              </div>
              {#if savedProviders[provider.id]}
                <p class="saved-msg">{t("settings.wizard.savedNotice")}</p>
              {/if}
            {/if}

            {#if provider.id === "shioaji"}
              <details class="shioaji-guide" open>
                <summary>{t("settings.wizard.shioajiTitle")}</summary>
                <ol>
                  <li>{t("settings.wizard.shioajiStep1")}</li>
                  <li>{t("settings.wizard.shioajiStep2")}</li>
                  <li>{t("settings.wizard.shioajiStep3")}</li>
                  <li>{t("settings.wizard.shioajiStep4")}</li>
                </ol>
              </details>
            {/if}
          </article>
        {/each}
      </div>

      <details class="all-providers">
        <summary>{t("settings.wizard.allProviders")} ({PROVIDER_CATALOG.length})</summary>
        <div class="mini-table">
          {#each PROVIDER_CATALOG as p (p.id)}
            <div class="mini-row">
              <strong>{p.name}</strong>
              <span class={`tier tier-${p.tier}`}>{p.tier}</span>
              <span>{p.connection}</span>
              <span>{p.markets.map((m) => t(`market.${m}`)).join(", ")}</span>
            </div>
          {/each}
        </div>
      </details>
    </div>
  {:else if activeTab === "watchlist"}
    <div class="panel">
      <h4>{t("settings.watchlist.heading")}</h4>
      <p class="muted">{t("settings.watchlist.hint")}</p>

      <div class="add-row">
        <input
          type="text"
          bind:value={assetInput}
          placeholder={t("settings.watchlist.inputPlaceholder")}
          onkeydown={(e) => {
            if (e.key === "Enter") submitAsset();
          }}
        />
        <button type="button" class="btn-primary" onclick={submitAsset}>
          {t("settings.watchlist.add")}
        </button>
      </div>

      <p class="muted">{t("settings.watchlist.count", { count: watchlist.length })}</p>

      <div class="watchlist-grid">
        {#each watchlist as asset (asset)}
          <div class="asset-item">
            <div>
              <strong>{localizeSymbol(locale, asset)}</strong>
              <code>{asset}</code>
            </div>
            <button type="button" class="btn-ghost" onclick={() => removeAsset(asset)}>
              {t("settings.watchlist.remove")}
            </button>
          </div>
        {/each}
      </div>

      <div class="quick-add">
        <span class="muted">{t("settings.watchlist.quickAdd")}</span>
        <div class="market-chips">
          {#each POPULAR_ASSETS as asset (asset)}
            <button
              type="button"
              class="chip"
              disabled={watchlist.includes(asset)}
              onclick={() => addAsset(asset)}
            >
              + {localizeSymbol(locale, asset)} ({asset})
            </button>
          {/each}
        </div>
      </div>
    </div>
  {:else if activeTab === "bindings"}
    <div class="panel">
      <div class="section-head">
        <h4>{t("settings.bindings.heading")}</h4>
        <label class="inline-field">
          <span>{t("settings.bindings.theme")}</span>
          <select bind:value={bindingTheme}>
            <option value="leek-field">{t("theme.leekField.name")}</option>
            <option value="city-night">{t("theme.cityNight.name")}</option>
            <option value="aquarium">{t("theme.aquarium.name")}</option>
            <option value="ink-flow">{t("theme.inkFlow.name")}</option>
            <option value="layered-scene">{t("theme.layeredScene.name")}</option>
          </select>
        </label>
      </div>

      <div class="binding-list">
        {#each activeBindings as row, i (row.param)}
          <div class="binding-row">
            <code>{row.param}</code>
            <select
              aria-label={row.param}
              value={row.signal}
              onchange={(e) => {
                const copy = [...activeBindings];
                const existing = copy[i];
                if (existing) {
                  copy[i] = { ...existing, signal: e.currentTarget.value };
                  bindingsByTheme = { ...bindingsByTheme, [bindingTheme]: copy };
                }
              }}
            >
              {#each SIGNALS as sig (sig)}
                <option value={sig}>{sig}</option>
              {/each}
            </select>
            <label class="checkbox-field">
              <input
                type="checkbox"
                checked={row.invert}
                onchange={(e) => {
                  const copy = [...activeBindings];
                  const existing = copy[i];
                  if (existing) {
                    copy[i] = { ...existing, invert: e.currentTarget.checked };
                    bindingsByTheme = { ...bindingsByTheme, [bindingTheme]: copy };
                  }
                }}
              />
              <span>{t("settings.bindings.invert")}</span>
            </label>
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <div class="panel">
      <h4>{t("settings.stealth.bossKeyHeading")}</h4>
      <div class="stealth-controls">
        <label class="inline-field">
          <span>{t("settings.stealth.bossKeyLabel")}</span>
          <input type="text" bind:value={bossHotkey} />
        </label>

        <label class="inline-field">
          <span>{t("settings.stealth.colorOverride")}</span>
          <select bind:value={colorOverride}>
            <option value="auto">
              {defaultColorConvention(locale) === "red-up"
                ? t("settings.colorRedUp")
                : t("settings.colorGreenUp")}
            </option>
            <option value="red-up">{t("settings.colorRedUp")}</option>
            <option value="green-up">{t("settings.colorGreenUp")}</option>
          </select>
        </label>

        <button type="button" class="btn-primary" onclick={() => (bossFrozen = !bossFrozen)}>
          {bossFrozen ? t("settings.stealth.unfreeze") : t("settings.stealth.freezeNow")}
        </button>
      </div>

      <div class="decode-card">
        <h4>{t("settings.stealth.decodeTitle")}</h4>
        {#if bossFrozen}
          <p class="muted">{t("settings.stealth.decodeFrozen")}</p>
        {:else}
          <div class="decode-grid">
            {#each watchlist as asset (asset)}
              {@const pct = SAMPLE_CHANGES[asset] ?? 0.35}
              <div class="decode-row">
                <div>
                  <strong>{localizeSymbol(locale, asset)}</strong>
                  <code>{asset}</code>
                </div>
                <span class={`pct ${changeTone(pct)}`}>
                  {formatPercent(locale, pct)}
                </span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  {/if}
</section>

<style>
  .settings-panel {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    border-bottom: 1px solid var(--border-subtle);
    padding-bottom: 0.5rem;
  }

  .tabs button {
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    padding: 0.45rem 0.85rem;
    border-radius: 8px;
    cursor: pointer;
    font-weight: 500;
  }

  .tabs button.active {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
    font-weight: 600;
  }

  .panel {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  h4 {
    margin: 0;
    font-size: 0.94rem;
  }

  .muted {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }

  .market-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
  }

  .chip {
    padding: 0.35rem 0.7rem;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    cursor: pointer;
    font-size: 0.82rem;
  }

  .chip.selected {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }

  .chip:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .provider-list {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .provider-card {
    border: 1px solid var(--border-subtle);
    border-radius: 10px;
    padding: 0.9rem 1rem;
    background: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }

  .provider-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .meta-code {
    margin-left: 0.5rem;
    font-size: 0.76rem;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .tier,
  .tag {
    font-size: 0.74rem;
    padding: 0.14rem 0.5rem;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .tier-A {
    border-color: var(--status-ok);
    color: var(--status-ok);
    font-weight: 600;
  }

  .tier-B {
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }

  .tier-C,
  .tag.warn {
    border-color: var(--status-warn);
    color: var(--status-warn);
    font-weight: 600;
  }

  .key-row,
  .add-row {
    display: flex;
    gap: 0.5rem;
  }

  .key-row input,
  .add-row input,
  .inline-field input,
  .inline-field select,
  .binding-row select {
    flex: 1;
    padding: 0.45rem 0.65rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  .saved-msg {
    margin: 0;
    font-size: 0.8rem;
    color: var(--status-ok);
  }

  .shioaji-guide {
    font-size: 0.84rem;
    padding-top: 0.35rem;
    border-top: 1px dashed var(--border-subtle);
  }

  .shioaji-guide summary {
    cursor: pointer;
    font-weight: 600;
  }

  .shioaji-guide ol {
    margin: 0.5rem 0 0;
    padding-left: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    color: var(--text-secondary);
  }

  .all-providers summary {
    cursor: pointer;
    font-size: 0.86rem;
    color: var(--text-secondary);
  }

  .mini-table {
    margin-top: 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    font-size: 0.82rem;
  }

  .mini-row {
    display: grid;
    grid-template-columns: 180px 36px 120px 1fr;
    align-items: center;
    gap: 0.5rem;
    padding: 0.3rem 0.5rem;
    border-radius: 6px;
    background: var(--bg-elevated);
  }

  .watchlist-grid,
  .decode-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 0.55rem;
  }

  .asset-item,
  .decode-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.55rem 0.75rem;
    border-radius: 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .asset-item div,
  .decode-row div {
    display: flex;
    flex-direction: column;
  }

  .asset-item code,
  .decode-row code {
    font-size: 0.76rem;
    color: var(--text-muted);
  }

  .quick-add {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding-top: 0.5rem;
    border-top: 1px solid var(--border-subtle);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .inline-field {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.84rem;
    color: var(--text-secondary);
  }

  .binding-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .binding-row {
    display: grid;
    grid-template-columns: 120px 1fr auto;
    align-items: center;
    gap: 0.65rem;
  }

  .checkbox-field {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.84rem;
    cursor: pointer;
  }

  .stealth-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.85rem;
  }

  .decode-card {
    padding: 1rem;
    border-radius: 10px;
    border: 1px dashed var(--border-subtle);
    background: var(--bg-canvas);
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .pct {
    font-family: var(--font-mono);
    font-weight: 700;
  }

  .pct.up {
    color: #e5534b;
  }

  .pct.down {
    color: #3fb950;
  }

  .btn-primary {
    padding: 0.45rem 0.9rem;
    border-radius: 8px;
    border: 0;
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 600;
    cursor: pointer;
  }

  .btn-ghost {
    padding: 0.25rem 0.55rem;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 0.78rem;
  }
</style>
