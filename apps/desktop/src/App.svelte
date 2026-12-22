<script lang="ts">
  import { onMount } from "svelte";
  import type { AppInfo, Locale } from "@tickerscape/contracts";
  import {
    defaultColorConvention,
    detectInitialLocale,
    formatMessage,
    LOCALES,
    resolveInitialLocale,
  } from "./lib/i18n.ts";
  import { getAppInfo, getLocale, isTauriRuntime, listProviders, setLocale } from "./lib/ipc.ts";
  import QuickStart from "./components/QuickStart.svelte";
  import LayerStudio from "./components/LayerStudio.svelte";
  import SettingsPanel from "./components/SettingsPanel.svelte";
  import ThemeGallery from "./components/ThemeGallery.svelte";

  type NavSection = "overview" | "themes" | "layerStudio" | "settings";
  type Appearance = "light" | "dark";

  let locale = $state<Locale>(detectInitialLocale());
  let localeReady = $state<boolean>(!isTauriRuntime());
  let lastSyncedLocale = $state<Locale | null>(null);
  let appearance = $state<Appearance>("dark");
  let activeSection = $state<NavSection>("overview");
  let settingsTab = $state<"wizard" | "watchlist">("wizard");

  let coreInfo = $state<AppInfo | null>(null);
  let providerCount = $state<number>(0);
  let ipcStatus = $state<"loading" | "connected" | "browser" | "error">("loading");
  let ipcError = $state<string>("");

  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  const colorConvention = $derived(defaultColorConvention(locale));

  $effect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = appearance;
    if (isTauriRuntime() && localeReady && locale !== lastSyncedLocale) {
      lastSyncedLocale = locale;
      void setLocale(locale).catch(() => {
        // Ignore if core locale sync unavailable
      });
    }
  });

  async function initSavedLocale(): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      const saved = await getLocale();
      const resolved = resolveInitialLocale(saved, detectInitialLocale());
      locale = resolved.locale;
      if (!resolved.shouldPersist) {
        lastSyncedLocale = resolved.locale;
      }
    } catch {
      // Ignore if core locale unavailable; fall back to detected locale
    } finally {
      localeReady = true;
    }
  }

  async function refreshCoreStatus(): Promise<void> {
    if (!isTauriRuntime()) {
      ipcStatus = "browser";
      coreInfo = null;
      providerCount = 0;
      return;
    }
    ipcStatus = "loading";
    ipcError = "";
    try {
      const [info, providers] = await Promise.all([getAppInfo(), listProviders()]);
      coreInfo = info;
      providerCount = providers.length;
      ipcStatus = "connected";
    } catch (err) {
      ipcStatus = "error";
      ipcError = err instanceof Error ? err.message : String(err);
    }
  }

  onMount(() => {
    void initSavedLocale();
    void refreshCoreStatus();
  });

  const navItems: { id: NavSection; key: string }[] = [
    { id: "overview", key: "nav.overview" },
    { id: "themes", key: "nav.themes" },
    { id: "settings", key: "nav.settings" },
    { id: "layerStudio", key: "nav.layerStudio" },
  ];
</script>

<div class="shell">
  <aside class="sidebar" aria-label={t("app.name")}>
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">T</div>
      <div>
        <h1>{t("app.name")}</h1>
        <p class="tagline">{t("app.tagline")}</p>
      </div>
    </div>

    <nav class="nav">
      {#each navItems as item (item.id)}
        <button
          type="button"
          class="nav-item"
          class:active={activeSection === item.id}
          aria-current={activeSection === item.id ? "page" : undefined}
          onclick={() => {
            settingsTab = "wizard";
            activeSection = item.id;
          }}
        >
          {t(item.key)}
        </button>
      {/each}
    </nav>

    <div class="sidebar-footer">
      <label class="field">
        <span>{t("settings.language")}</span>
        <select bind:value={locale} aria-label={t("settings.language")}>
          {#each LOCALES as code (code)}
            <option value={code}>{t(`locale.${code}`)}</option>
          {/each}
        </select>
      </label>

      <div class="theme-toggle" role="group" aria-label={t("settings.appearance")}>
        <button
          type="button"
          class:selected={appearance === "light"}
          onclick={() => (appearance = "light")}
        >
          {t("settings.themeLight")}
        </button>
        <button
          type="button"
          class:selected={appearance === "dark"}
          onclick={() => (appearance = "dark")}
        >
          {t("settings.themeDark")}
        </button>
      </div>
    </div>
  </aside>

  <main class="content">
    <header class="hero">
      <h2>{t(`nav.${activeSection}`)}</h2>
      <p>{t(`nav.${activeSection}.subtitle`)}</p>
    </header>

    {#if activeSection === "overview"}
      <QuickStart
        {locale}
        onOpenSettings={(tab) => {
          settingsTab = tab;
          activeSection = "settings";
        }}
      />
    {:else if activeSection === "themes"}
      <ThemeGallery {locale} />
    {:else if activeSection === "layerStudio"}
      <LayerStudio {locale} />
    {:else if activeSection === "settings"}
      <SettingsPanel {locale} initialTab={settingsTab} />

      <details class="card about">
        <summary>{t("status.title")}</summary>
        <div class="card-header">
          <button type="button" class="btn-secondary" onclick={() => void refreshCoreStatus()}>
            {t("status.refresh")}
          </button>
        </div>

        <div class="status-row">
          <span
            class="dot"
            class:ok={ipcStatus === "connected"}
            class:warn={ipcStatus === "browser" || ipcStatus === "loading"}
            class:err={ipcStatus === "error"}
            aria-hidden="true"
          ></span>
          <span>
            {#if ipcStatus === "connected"}
              {t("status.ipcConnected")}
            {:else if ipcStatus === "browser"}
              {t("status.ipcBrowserPreview")}
            {:else if ipcStatus === "loading"}
              {t("status.loading")}
            {:else}
              {t("status.ipcError", { error: ipcError })}
            {/if}
          </span>
        </div>

        <dl class="meta-grid">
          <div>
            <dt>{t("status.version")}</dt>
            <dd><code>{coreInfo ? coreInfo.version : "—"}</code></dd>
          </div>
          <div>
            <dt>{t("status.platform")}</dt>
            <dd><code>{coreInfo ? coreInfo.os : "web"}</code></dd>
          </div>
          <div>
            <dt>{t("settings.colorConvention")}</dt>
            <dd>
              {colorConvention === "red-up" ? t("settings.colorRedUp") : t("settings.colorGreenUp")}
            </dd>
          </div>
        </dl>

        <p class="muted">{t("status.providersCount", { count: providerCount })}</p>
      </details>
    {/if}
  </main>
</div>

<style>
  .shell {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr);
    min-height: 100vh;
  }

  .sidebar {
    position: sticky;
    top: 0;
    height: 100vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    padding: 1.15rem;
    background: var(--bg-surface);
    border-right: 1px solid var(--border-subtle);
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .brand-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: var(--accent-fg);
    font-weight: 700;
    font-size: 1.1rem;
  }

  .brand h1 {
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
  }

  .tagline {
    margin: 0;
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .nav {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }

  .nav-item {
    text-align: left;
    padding: 0.55rem 0.75rem;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    font-weight: 500;
  }

  .nav-item:hover {
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .nav-item.active {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }

  .sidebar-footer {
    margin-top: auto;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding-top: 1rem;
    border-top: 1px solid var(--border-subtle);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    font-size: 0.8rem;
    color: var(--text-secondary);
  }

  .field select {
    padding: 0.45rem 0.6rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .theme-toggle {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.25rem;
    padding: 0.2rem;
    border-radius: 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .theme-toggle button {
    border: 0;
    border-radius: 6px;
    padding: 0.35rem 0.5rem;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    font-size: 0.82rem;
  }

  .theme-toggle button.selected {
    background: var(--bg-surface);
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
    font-weight: 600;
  }

  .content {
    padding: 1.35rem 1.75rem 2rem;
    width: 100%;
    max-width: 1240px;
    min-width: 0;
  }

  .hero h2 {
    margin: 0 0 0.2rem;
    font-size: 1.35rem;
  }

  .hero p {
    margin: 0 0 1.1rem;
    font-size: 0.9rem;
    color: var(--text-secondary);
  }

  .card {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    padding: 1.25rem 1.5rem;
    box-shadow: var(--shadow-sm);
  }

  .card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 1rem;
  }

  .about {
    margin-top: 1.25rem;
  }

  .about summary {
    cursor: pointer;
    font-weight: 600;
  }

  .about .card-header {
    justify-content: flex-end;
    margin: 0;
  }

  .btn-secondary {
    padding: 0.4rem 0.85rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    cursor: pointer;
    font-size: 0.85rem;
  }

  .btn-secondary:hover {
    border-color: var(--accent);
  }

  .status-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 1.25rem;
    font-weight: 500;
  }

  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .dot.ok {
    background: var(--status-ok);
  }

  .dot.warn {
    background: var(--status-warn);
  }

  .dot.err {
    background: var(--status-err);
  }

  .meta-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 1rem;
    margin: 0 0 1rem;
    padding: 1rem;
    border-radius: 8px;
    background: var(--bg-elevated);
  }

  .meta-grid dt {
    font-size: 0.78rem;
    color: var(--text-muted);
    margin-bottom: 0.2rem;
  }

  .meta-grid dd {
    margin: 0;
    font-weight: 600;
  }

  code {
    font-family: var(--font-mono);
  }

  .muted {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
</style>
