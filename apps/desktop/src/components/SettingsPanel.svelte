<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import type {
    AssetInfo,
    Binding,
    DataHealthEvent,
    DataQuoteEvent,
    Locale,
    Market,
    ProviderInfo,
    ProviderTestResult,
    Scene,
    VolumeStatusInfo,
    WatchProblem,
  } from "@tickerscape/contracts";
  import { isApiKeySaved, parseApiKeyErrorCode } from "../lib/api-key.ts";
  import { createHotkeyRecorder, DEFAULT_BOSS_HOTKEY } from "../lib/hotkey.ts";
  import {
    changeColorTone,
    defaultColorConvention,
    formatMessage,
    formatPercent,
    localizeSymbol,
    trimDecimalZeros,
    type MarketColorConvention,
  } from "../lib/i18n.ts";
  import {
    getBindings,
    getBossHotkey,
    getHealth,
    getSceneSource,
    getVolumeStatuses,
    getWatchlist,
    isTauriRuntime,
    listenFreeze,
    listenHealth,
    listenQuotes,
    listProviders,
    removeApiKey,
    resetBindings,
    saveApiKey,
    searchAssets,
    setBindings,
    setBossHotkey,
    setBossHotkeySuspended,
    setFreeze,
    setSceneSource,
    setWatchlist,
    testProvider,
  } from "../lib/ipc.ts";
  import { ALL_MARKETS, PROVIDER_CATALOG, recommendProvidersForMarkets } from "../lib/providers.ts";
  import { resyncWatchlistAfterServiceRemoval } from "../lib/shioaji.ts";
  import { formatVolumeStatus } from "../lib/volume-status.ts";
  import ShioajiServiceBox from "./ShioajiServiceBox.svelte";

  interface Props {
    locale: Locale;
    initialTab?: SettingsTab;
  }

  type SettingsTab = "wizard" | "watchlist" | "bindings" | "stealth";
  let { locale, initialTab = "wizard" }: Props = $props();
  const t = (key: string, values?: Record<string, string | number>) =>
    formatMessage(locale, key, values);

  const SETTINGS_TABS: readonly SettingsTab[] = ["wizard", "watchlist", "bindings", "stealth"];
  let activeTab = $state<SettingsTab>(untrack(() => initialTab));

  function onTabKeydown(e: KeyboardEvent, idx: number): void {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % SETTINGS_TABS.length;
    else if (e.key === "ArrowLeft")
      nextIdx = (idx - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = SETTINGS_TABS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const nextTab = SETTINGS_TABS[nextIdx]!;
    activeTab = nextTab;
    document.getElementById(`settings-tab-${nextTab}`)?.focus();
  }

  // --- Tab 1: Providers & Setup Wizard ---
  let selectedMarkets = $state<Market[]>(["crypto", "us_stock", "tw_stock"]);
  let coreProviders = $state<Record<string, ProviderInfo>>({});
  let providersLoaded = $state(false);
  let testingProvider = $state<Record<string, boolean>>({});
  let testResults = $state<Record<string, { ok: boolean; text: string }>>({});
  let keyDrafts = $state<Record<string, string>>({});
  let secretDrafts = $state<Record<string, string>>({});
  let savingKey = $state<Record<string, boolean>>({});
  let removingKey = $state<Record<string, boolean>>({});
  let confirmingRemove = $state<Record<string, boolean>>({});
  let keyFeedback = $state<Record<string, { ok: boolean; text: string }>>({});
  let shioajiRefreshTick = $state(0);

  const recommended = $derived(recommendProvidersForMarkets(selectedMarkets));

  async function refreshProviders(): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      const list = await listProviders();
      if (destroyed) return;
      const next: Record<string, ProviderInfo> = {};
      for (const item of list) {
        next[item.id] = item;
      }
      coreProviders = next;
    } catch {
      if (!destroyed) coreProviders = {};
    } finally {
      if (!destroyed) providersLoaded = true;
    }
  }

  function formatApiKeyError(err: unknown): string {
    const code = parseApiKeyErrorCode(err);
    if (code) {
      return t(`settings.wizard.keyError.${code}`);
    }
    return t("settings.wizard.keyError.generic");
  }

  async function submitApiKey(id: string, needsSecret: boolean): Promise<void> {
    if (!isTauriRuntime()) return;
    const rawKey = keyDrafts[id] ?? "";
    const rawSecret = needsSecret ? (secretDrafts[id] ?? "") : undefined;
    // Immediately clear both input fields before awaiting IPC; never persist drafts
    keyDrafts = { ...keyDrafts, [id]: "" };
    if (needsSecret) {
      secretDrafts = { ...secretDrafts, [id]: "" };
    }
    savingKey = { ...savingKey, [id]: true };
    confirmingRemove = { ...confirmingRemove, [id]: false };
    try {
      const res = await saveApiKey(id, rawKey, rawSecret);
      if (isApiKeySaved(res)) {
        keyFeedback = { ...keyFeedback, [id]: { ok: true, text: t("settings.wizard.keySavedOk") } };
        testResults = { ...testResults, [id]: formatTestResult(res) };
        watchProblems = watchProblems.filter(
          (p) => !(p.reason === "key_missing" && p.provider === id),
        );
        await refreshProviders();
      } else {
        keyFeedback = { ...keyFeedback, [id]: formatTestResult(res) };
      }
    } catch (err) {
      keyFeedback = { ...keyFeedback, [id]: { ok: false, text: formatApiKeyError(err) } };
    } finally {
      savingKey = { ...savingKey, [id]: false };
      if (id === "shioaji") shioajiRefreshTick += 1;
    }
  }

  async function confirmRemoveApiKey(id: string): Promise<void> {
    if (!isTauriRuntime()) return;
    removingKey = { ...removingKey, [id]: true };
    confirmingRemove = { ...confirmingRemove, [id]: false };
    try {
      await removeApiKey(id);
      keyFeedback = {
        ...keyFeedback,
        [id]: { ok: true, text: t("settings.wizard.keyRemovedOk") },
      };
      await refreshProviders();
      // Ask the core again, so that assets that now lack a key are reported.
      const saved = await getWatchlist();
      if (saved.length > 0) await syncWatchlistToCore(saved);
    } catch (err) {
      keyFeedback = { ...keyFeedback, [id]: { ok: false, text: formatApiKeyError(err) } };
    } finally {
      removingKey = { ...removingKey, [id]: false };
      if (id === "shioaji") shioajiRefreshTick += 1;
    }
  }

  async function goToProviderKey(providerId: string): Promise<void> {
    const meta = PROVIDER_CATALOG.find((p) => p.id === providerId);
    if (meta && meta.markets.length > 0 && !meta.markets.some((m) => selectedMarkets.includes(m))) {
      selectedMarkets = [...selectedMarkets, meta.markets[0]!];
    }
    activeTab = "wizard";
    await tick();
    const input = document.getElementById(`api-key-${providerId}`) as HTMLInputElement | null;
    const card = document.getElementById(`provider-card-${providerId}`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
    input?.focus();
  }

  async function goToShioajiService(): Promise<void> {
    if (!selectedMarkets.includes("tw_stock")) {
      selectedMarkets = [...selectedMarkets, "tw_stock"];
    }
    activeTab = "wizard";
    await tick();
    const box = document.getElementById("shioaji-service-box");
    box?.scrollIntoView({ behavior: "smooth", block: "center" });
    box?.focus();
  }

  function toggleMarket(market: Market): void {
    if (selectedMarkets.includes(market)) {
      selectedMarkets = selectedMarkets.filter((m) => m !== market);
    } else {
      selectedMarkets = [...selectedMarkets, market];
    }
  }

  function formatTestResult(res: ProviderTestResult): { ok: boolean; text: string } {
    switch (res.state) {
      case "ok":
        return {
          ok: true,
          text: res.realtime
            ? t("settings.wizard.testOkRealtime")
            : t("settings.wizard.testOkDelayed"),
        };
      case "invalidKey":
        return { ok: false, text: t("settings.wizard.testInvalidKey") };
      case "serviceNotInstalled":
        return { ok: false, text: t("settings.wizard.testServiceNotInstalled") };
      case "serviceNotLoggedIn":
        return { ok: false, text: t("settings.wizard.testServiceNotLoggedIn") };
      case "onboardingIncomplete":
        return { ok: false, text: t("settings.wizard.testOnboardingIncomplete") };
      case "unreachable":
        return { ok: false, text: t("settings.wizard.testUnreachable") };
    }
  }

  async function runProviderTest(id: string): Promise<void> {
    if (!isTauriRuntime()) return;
    testingProvider = { ...testingProvider, [id]: true };
    try {
      const res = await testProvider(id);
      testResults = { ...testResults, [id]: formatTestResult(res) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      testResults = {
        ...testResults,
        [id]: { ok: false, text: t("settings.wizard.testError", { error: msg }) },
      };
    } finally {
      testingProvider = { ...testingProvider, [id]: false };
      if (id === "shioaji") shioajiRefreshTick += 1;
    }
  }

  // --- Tab 2: Unlimited Watchlist wired to `set_watchlist` & `search_assets` ---
  const POPULAR_ASSETS = [
    "TWSE:2330",
    "TWSE:0050",
    "NASDAQ:AAPL",
    "NASDAQ:NVDA",
    "BINANCE:BTCUSDT",
    "BINANCE:ETHUSDT",
    "SPOT:XAUUSD",
    "FX:USDTWD",
    "OIL:WTI",
    "INDEX:SPX",
  ] as const;

  // In Tauri, starts empty and loads saved list via `get_watchlist` (never sends defaults).
  let watchlist = $state<string[]>([]);
  let assetInput = $state("");
  let searchQuery = $state("");
  let searchResults = $state<AssetInfo[]>([]);
  let searching = $state(false);
  let watchSyncState = $state<"idle" | "syncing" | "synced">("idle");
  let watchProblems = $state<WatchProblem[]>([]);
  let watchSaveError = $state("");
  let volumeStatuses = $state<Record<string, VolumeStatusInfo>>({});

  async function refreshVolumeStatuses(): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      const next = await getVolumeStatuses();
      if (!destroyed) volumeStatuses = next;
    } catch {
      // Keep last known statuses if snapshot unavailable
    }
  }

  async function syncWatchlistToCore(assets: string[]): Promise<void> {
    if (!isTauriRuntime()) return;
    watchSyncState = "syncing";
    watchSaveError = "";
    try {
      watchProblems = await setWatchlist(assets);
      watchlist = await getWatchlist();
      scene = await getSceneSource();
      await refreshVolumeStatuses();
      watchSyncState = "synced";
    } catch (err) {
      watchSaveError = err instanceof Error ? err.message : String(err);
      try {
        watchlist = await getWatchlist();
      } catch {
        // Keep current UI list if reload fails
      }
      watchSyncState = "idle";
    }
  }

  /** Until the user follows the market, the list is kept but nothing is fetched. */
  let scene = $state<Scene | null>(null);

  async function followMarket(): Promise<void> {
    if (!scene) return;
    watchSaveError = "";
    try {
      watchProblems = await setSceneSource({ ...scene, source: "market" });
      scene = await getSceneSource();
    } catch (err) {
      watchSaveError = err instanceof Error ? err.message : String(err);
    }
  }

  function addAsset(raw: string): void {
    const normalized = raw.trim().toUpperCase();
    if (!normalized) return;
    if (isTauriRuntime()) {
      void syncWatchlistToCore([...watchlist, normalized]);
      return;
    }
    if (!normalized.includes(":") || watchlist.includes(normalized)) return;
    watchlist = [...watchlist, normalized];
  }

  function submitAsset(): void {
    addAsset(assetInput);
    assetInput = "";
  }

  function removeAsset(id: string): void {
    const next = watchlist.filter((item) => item !== id);
    watchlist = next;
    void syncWatchlistToCore(next);
  }

  async function runAssetSearch(): Promise<void> {
    if (!isTauriRuntime() || !searchQuery.trim()) return;
    searching = true;
    try {
      searchResults = (await searchAssets(searchQuery.trim())).slice(0, 12);
    } catch {
      searchResults = [];
    } finally {
      searching = false;
    }
  }

  function formatWatchProblem(p: WatchProblem): string {
    const key = `settings.watchlist.problem.${p.reason}`;
    return t(key, {
      asset: p.asset ?? "—",
      provider: p.provider ?? "—",
    });
  }

  // --- Tab 3: Binding Cipher Editor ---
  const SIGNALS = [
    "watchlist.change",
    "watchlist.volatility",
    "watchlist.breadth",
    "watchlist.volume_pace",
    "watchlist.downside",
    "watchlist.closed",
    "TWSE:2330.change_pct",
    "SPOT:XAUUSD.change_pct",
    "BINANCE:BTCUSDT.change_pct",
  ] as const;

  // Fallback preview defaults used ONLY in browser preview mode (when Tauri core is unavailable).
  // In the desktop app, `get_bindings` and `reset_bindings` are the sole source of truth.
  const PREVIEW_BINDINGS_BY_THEME: Record<string, Binding[]> = {
    "leek-field": [
      { param: "growth", signal: "watchlist.change", invert: false },
      { param: "wind", signal: "watchlist.volatility", invert: false },
      { param: "sunlight", signal: "watchlist.breadth", invert: false },
      { param: "rain", signal: "watchlist.downside", invert: false },
      { param: "insects", signal: "watchlist.volume_pace", invert: false },
    ],
    "city-night": [
      { param: "lights", signal: "watchlist.breadth", invert: false },
      { param: "traffic", signal: "watchlist.volatility", invert: false },
      { param: "skyGlow", signal: "watchlist.change", invert: false },
      { param: "fog", signal: "watchlist.downside", invert: false },
      { param: "rain", signal: "watchlist.volume_pace", invert: false },
    ],
    aquarium: [
      { param: "activity", signal: "watchlist.volatility", invert: false },
      { param: "buoyancy", signal: "watchlist.change", invert: false },
      { param: "clarity", signal: "watchlist.breadth", invert: false },
      { param: "bubbles", signal: "watchlist.downside", invert: true },
      { param: "school", signal: "watchlist.volume_pace", invert: false },
    ],
    "ink-flow": [
      { param: "flow", signal: "watchlist.volatility", invert: false },
      { param: "warmth", signal: "watchlist.change", invert: false },
      { param: "streams", signal: "watchlist.breadth", invert: false },
      { param: "glow", signal: "watchlist.downside", invert: true },
      { param: "drops", signal: "watchlist.volume_pace", invert: false },
    ],
    "starry-lake": [
      { param: "clarity", signal: "watchlist.change", invert: false },
      { param: "waves", signal: "watchlist.volatility", invert: false },
      { param: "starlight", signal: "watchlist.breadth", invert: false },
      { param: "mist", signal: "watchlist.downside", invert: false },
      { param: "meteors", signal: "watchlist.volume_pace", invert: false },
    ],
    "glow-pond": [
      { param: "warmth", signal: "watchlist.change", invert: false },
      { param: "breeze", signal: "watchlist.volatility", invert: false },
      { param: "fireflies", signal: "watchlist.breadth", invert: false },
      { param: "mist", signal: "watchlist.downside", invert: false },
      { param: "ripples", signal: "watchlist.volume_pace", invert: false },
    ],
    traveller: [
      { param: "warmth", signal: "watchlist.change", invert: false },
      { param: "wind", signal: "watchlist.volatility", invert: false },
      { param: "sparkle", signal: "watchlist.breadth", invert: false },
      { param: "clouds", signal: "watchlist.downside", invert: false },
      { param: "birds", signal: "watchlist.volume_pace", invert: false },
    ],
    "dusk-field": [
      { param: "warmth", signal: "watchlist.change", invert: false },
      { param: "wind", signal: "watchlist.volatility", invert: false },
      { param: "birds", signal: "watchlist.breadth", invert: false },
      { param: "haze", signal: "watchlist.downside", invert: false },
      { param: "seeds", signal: "watchlist.volume_pace", invert: false },
    ],
    "deep-reef": [
      { param: "light", signal: "watchlist.change", invert: false },
      { param: "swell", signal: "watchlist.volatility", invert: false },
      { param: "jellies", signal: "watchlist.breadth", invert: false },
      { param: "murk", signal: "watchlist.downside", invert: false },
      { param: "plankton", signal: "watchlist.volume_pace", invert: false },
    ],
  };

  let bindingTheme = $state<string>("city-night");
  let bindingsByTheme = $state<Record<string, Binding[]>>(
    Object.fromEntries(
      Object.entries(PREVIEW_BINDINGS_BY_THEME).map(([k, list]) => [
        k,
        list.map((b) => ({ ...b })),
      ]),
    ),
  );
  let bindingFeedback = $state<{ ok: boolean; text: string } | null>(null);

  const activeBindings = $derived(bindingsByTheme[bindingTheme] ?? []);

  async function loadThemeBindings(themeId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      const loaded = await getBindings(themeId);
      if (!destroyed && loaded.length > 0) {
        bindingsByTheme = { ...bindingsByTheme, [themeId]: loaded };
      }
    } catch {
      // Keep current list if theme is unavailable
    }
  }

  async function saveThemeBindings(themeId: string, next: Binding[]): Promise<void> {
    bindingsByTheme = { ...bindingsByTheme, [themeId]: next };
    if (!isTauriRuntime()) {
      bindingFeedback = { ok: true, text: t("settings.bindings.saved") };
      return;
    }
    try {
      await setBindings(themeId, next);
      if (!destroyed) {
        bindingFeedback = { ok: true, text: t("settings.bindings.saved") };
      }
    } catch (err) {
      if (!destroyed) {
        const msg = err instanceof Error ? err.message : String(err);
        bindingFeedback = { ok: false, text: t("settings.bindings.saveError", { error: msg }) };
        void loadThemeBindings(themeId);
      }
    }
  }

  async function restoreDefaultBindings(): Promise<void> {
    if (!isTauriRuntime()) {
      const defaults = (PREVIEW_BINDINGS_BY_THEME[bindingTheme] ?? []).map((b) => ({ ...b }));
      bindingsByTheme = { ...bindingsByTheme, [bindingTheme]: defaults };
      bindingFeedback = { ok: true, text: t("settings.bindings.restored") };
      return;
    }
    try {
      const defaults = await resetBindings(bindingTheme);
      if (!destroyed) {
        bindingsByTheme = { ...bindingsByTheme, [bindingTheme]: defaults };
        bindingFeedback = { ok: true, text: t("settings.bindings.restored") };
      }
    } catch (err) {
      if (!destroyed) {
        const msg = err instanceof Error ? err.message : String(err);
        bindingFeedback = { ok: false, text: t("settings.bindings.saveError", { error: msg }) };
      }
    }
  }

  $effect(() => {
    bindingFeedback = null;
    void loadThemeBindings(bindingTheme);
  });

  // --- Tab 4: Stealth, Quick Freeze Shortcut & Live Decode Card (`data://quote`) ---
  let bossHotkey = $state(DEFAULT_BOSS_HOTKEY);
  let activeHotkey = $state(DEFAULT_BOSS_HOTKEY);
  let bossFrozen = $state(false);
  let recordingHotkey = $state(false);
  let savingHotkey = $state(false);
  let hotkeyInputEl = $state<HTMLInputElement | null>(null);
  let hotkeyFeedback = $state<{ ok: boolean; text: string } | null>(null);
  let colorOverride = $state<MarketColorConvention | "auto">("auto");
  let liveQuotes = $state<Record<string, DataQuoteEvent>>({});
  let providerHealth = $state<Record<string, DataHealthEvent>>({});
  let unlistenQuotes: (() => void) | null = null;
  let unlistenHealth: (() => void) | null = null;
  let unlistenFreeze: (() => void) | null = null;
  let volumePollTimer: ReturnType<typeof setInterval> | null = null;
  let destroyed = false;

  const hotkeyRecorder = createHotkeyRecorder(DEFAULT_BOSS_HOTKEY, {
    focusInput: async () => {
      await tick();
      hotkeyInputEl?.focus();
    },
    setSuspended: async (suspended) => {
      if (!isTauriRuntime()) return;
      try {
        await setBossHotkeySuspended(suspended);
      } catch {
        // Best-effort suspend while recording
      }
    },
    save: async (trimmed) => {
      if (!isTauriRuntime()) return;
      await setBossHotkey(trimmed);
    },
    onStateChange: (next) => {
      if (destroyed) return;
      recordingHotkey = next.recording;
      bossHotkey = next.draft;
      activeHotkey = next.active;
      if (next.errorKey) {
        hotkeyFeedback = { ok: false, text: t(next.errorKey) };
      }
    },
  });

  async function saveHotkey(nextAccelerator: string): Promise<void> {
    savingHotkey = true;
    hotkeyFeedback = null;
    try {
      const ok = await hotkeyRecorder.commit(nextAccelerator);
      if (ok && !destroyed) {
        const trimmed = activeHotkey.trim();
        hotkeyFeedback = {
          ok: true,
          text: trimmed
            ? t("settings.stealth.hotkeySaved", { shortcut: trimmed })
            : t("settings.stealth.hotkeyDisabled"),
        };
      }
    } finally {
      if (!destroyed) savingHotkey = false;
    }
  }

  function handleHotkeyKeydown(e: KeyboardEvent): void {
    void hotkeyRecorder.handleKeydown(e).then((handled) => {
      if (handled && !recordingHotkey && !destroyed && hotkeyFeedback === null) {
        const trimmed = activeHotkey.trim();
        hotkeyFeedback = {
          ok: true,
          text: trimmed
            ? t("settings.stealth.hotkeySaved", { shortcut: trimmed })
            : t("settings.stealth.hotkeyDisabled"),
        };
      }
    });
  }

  async function toggleFreezeNow(): Promise<void> {
    const next = !bossFrozen;
    if (!isTauriRuntime()) {
      bossFrozen = next;
      return;
    }
    try {
      await setFreeze(next);
    } catch {
      bossFrozen = next;
    }
  }

  const effectiveColors = $derived<MarketColorConvention>(
    colorOverride === "auto" ? defaultColorConvention(locale) : colorOverride,
  );

  function changeTone(pct: number): "up" | "down" | "flat" {
    return changeColorTone(pct, effectiveColors);
  }

  onMount(() => {
    if (!isTauriRuntime()) {
      if (
        import.meta.env.DEV &&
        typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).get("previewVolume") === "1"
      ) {
        watchlist = [
          "BINANCE:BTCUSDT",
          "TWSE:2330",
          "NASDAQ:NVDA",
          "TWSE:0050",
          "FX:EURUSD",
          "FX:USDJPY",
          "SPOT:XAUUSD",
        ];
        volumeStatuses = {
          "BINANCE:BTCUSDT": { state: "ready", multiple: 2.8, isTicks: false },
          "TWSE:2330": { state: "ready", multiple: 1.4, isTicks: false },
          "NASDAQ:NVDA": { state: "warming_up", isTicks: false },
          "TWSE:0050": { state: "thin", isTicks: false },
          "FX:EURUSD": { state: "ready", multiple: 1.9, isTicks: true },
          "FX:USDJPY": { state: "warming_up", isTicks: true },
          "SPOT:XAUUSD": { state: "no_data" },
        };
      }
      return;
    }
    void refreshProviders();
    void getWatchlist()
      .then((saved) => {
        if (!destroyed) watchlist = saved;
      })
      .catch(() => {
        // Leave empty if core watchlist unavailable
      });
    void getSceneSource()
      .then((saved) => {
        if (!destroyed) scene = saved;
      })
      .catch(() => {
        // The hint about the ambient source stays hidden
      });
    void refreshVolumeStatuses();
    volumePollTimer = setInterval(() => {
      if (activeTab === "watchlist") {
        void refreshVolumeStatuses();
      }
    }, 10_000);
    void listenQuotes((quote) => {
      if (!destroyed) {
        liveQuotes = { ...liveQuotes, [quote.asset]: quote };
      }
    }).then((unlisten) => {
      if (destroyed) {
        unlisten();
      } else {
        unlistenQuotes = unlisten;
      }
    });
    void listenHealth((ev) => {
      if (!destroyed) {
        providerHealth = { ...providerHealth, [ev.provider]: ev };
      }
    }).then((unlisten) => {
      if (destroyed) {
        unlisten();
      } else {
        unlistenHealth = unlisten;
      }
    });
    void getBossHotkey()
      .then((state) => {
        if (!destroyed) {
          hotkeyRecorder.syncActive(state.accelerator ?? "");
          bossFrozen = state.frozen;
          if (state.conflict) {
            hotkeyFeedback = { ok: false, text: t("settings.stealth.hotkeyConflict") };
          }
        }
      })
      .catch(() => {
        // Keep defaults if hotkey state unavailable
      });
    void listenFreeze((ev) => {
      if (!destroyed) {
        bossFrozen = ev.on;
      }
    }).then((unlisten) => {
      if (destroyed) {
        unlisten();
      } else {
        unlistenFreeze = unlisten;
      }
    });
    void getHealth()
      .then((list) => {
        if (!destroyed && list.length > 0) {
          const next = { ...providerHealth };
          for (const ev of list) {
            if (!(ev.provider in next)) {
              next[ev.provider] = ev;
            }
          }
          providerHealth = next;
        }
      })
      .catch(() => {
        // Ignore if health snapshot unavailable
      });
  });

  $effect(() => {
    if (activeTab === "watchlist") {
      void refreshVolumeStatuses();
    }
  });

  onDestroy(() => {
    void hotkeyRecorder.stopRecording();
    destroyed = true;
    if (volumePollTimer !== null) {
      clearInterval(volumePollTimer);
      volumePollTimer = null;
    }
    unlistenQuotes?.();
    unlistenQuotes = null;
    unlistenHealth?.();
    unlistenHealth = null;
    unlistenFreeze?.();
    unlistenFreeze = null;
  });
</script>

<section class="settings-panel">
  <div class="tabs" role="tablist" aria-label={t("nav.settings")}>
    {#each SETTINGS_TABS as tab, idx (tab)}
      <button
        id={`settings-tab-${tab}`}
        type="button"
        role="tab"
        aria-selected={activeTab === tab}
        aria-controls={`settings-tabpanel-${tab}`}
        tabindex={activeTab === tab ? 0 : -1}
        class:active={activeTab === tab}
        onclick={() => (activeTab = tab)}
        onkeydown={(e) => onTabKeydown(e, idx)}
      >
        {t(`settings.tab.${tab}`)}
      </button>
    {/each}
  </div>

  {#if activeTab === "wizard"}
    <div
      class="panel"
      id="settings-tabpanel-wizard"
      role="tabpanel"
      aria-labelledby="settings-tab-wizard"
    >
      <h4>{t("settings.wizard.marketsHeading")}</h4>
      <div class="market-chips">
        {#each ALL_MARKETS as market (market)}
          <button
            type="button"
            class="chip"
            aria-pressed={selectedMarkets.includes(market)}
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
          {@const coreInfo = coreProviders[provider.id]}
          {@const inTauri = isTauriRuntime()}
          {@const isRegistered = Boolean(coreInfo)}
          {@const isPlanned = inTauri ? providersLoaded && !isRegistered : false}
          {@const needsSecret = Boolean(coreInfo?.needsSecret)}
          {@const canEditKey = inTauri && Boolean(coreInfo?.needsKey)}
          {@const hasSavedKey = Boolean(coreInfo?.hasKey)}
          {@const canTest = inTauri && isRegistered}
          {@const testRes = testResults[provider.id]}
          {@const keyMsg = keyFeedback[provider.id]}
          {@const healthEv = providerHealth[provider.id]}
          <article class="provider-card" id={`provider-card-${provider.id}`}>
            <div class="provider-head">
              <div>
                <strong>{provider.name}</strong>
                <span class="meta-code">{provider.connection}</span>
              </div>
              <div class="badges">
                {#if healthEv}
                  <span
                    class="tag"
                    class:saved={healthEv.state === "ok"}
                    class:warn={healthEv.state === "delayed"}
                    class:status-err={healthEv.state === "down"}
                  >
                    {t(`settings.health.${healthEv.state}`)}
                  </span>
                {/if}
                {#if isPlanned}
                  <span class="tag planned">{t("settings.wizard.planned")}</span>
                {/if}
                {#if hasSavedKey}
                  <span class="tag saved">{t("settings.wizard.keySavedBadge")}</span>
                {/if}
                <span class={`tier tier-${provider.tier}`}>
                  {t(`settings.wizard.tier.${provider.tier}`)}
                </span>
                <span class="tag">
                  {provider.delayed ? t("settings.wizard.delayed") : t("settings.wizard.realtime")}
                </span>
                <span class="tag">
                  {#if coreInfo?.needsKey ?? provider.needsKey}
                    {t("settings.wizard.needsKey")}
                  {:else if provider.localService}
                    {t("settings.wizard.localCliAuth")}
                  {:else}
                    {t("settings.wizard.noKey")}
                  {/if}
                </span>
                {#if provider.needsBrokerageAccount}
                  <span class="tag warn">{t("settings.wizard.needsBroker")}</span>
                {/if}
              </div>
            </div>

            {#if canEditKey}
              <form
                class="key-row"
                onsubmit={(e) => {
                  e.preventDefault();
                  const formEl = e.currentTarget;
                  void submitApiKey(provider.id, needsSecret);
                  formEl.reset();
                }}
              >
                <input
                  id={`api-key-${provider.id}`}
                  type="password"
                  autocomplete="off"
                  spellcheck="false"
                  bind:value={keyDrafts[provider.id]}
                  disabled={savingKey[provider.id]}
                  aria-label={t("settings.wizard.keyLabel", { provider: provider.name })}
                  placeholder={t("settings.wizard.keyPlaceholder")}
                />
                {#if needsSecret}
                  <input
                    id={`api-secret-${provider.id}`}
                    type="password"
                    autocomplete="off"
                    spellcheck="false"
                    bind:value={secretDrafts[provider.id]}
                    disabled={savingKey[provider.id]}
                    aria-label={t("settings.wizard.secretLabel", { provider: provider.name })}
                    placeholder={t("settings.wizard.secretPlaceholder")}
                  />
                {/if}
                <button type="submit" class="btn-primary" disabled={savingKey[provider.id]}>
                  {#if savingKey[provider.id]}
                    {provider.id === "shioaji"
                      ? t("settings.wizard.savingShioaji")
                      : t("settings.wizard.savingKey")}
                  {:else}
                    {t("settings.wizard.saveKey")}
                  {/if}
                </button>
              </form>

              {#if provider.id === "shioaji"}
                <p class="pending-msg">{t("settings.shioaji.quoteOnlyNote")}</p>
              {/if}

              {#if hasSavedKey}
                <div class="key-actions">
                  {#if confirmingRemove[provider.id]}
                    <button
                      type="button"
                      class="btn-danger"
                      disabled={removingKey[provider.id]}
                      onclick={() => void confirmRemoveApiKey(provider.id)}
                    >
                      {t("settings.wizard.confirmRemoveKey")}
                    </button>
                    <button
                      type="button"
                      class="btn-ghost"
                      disabled={removingKey[provider.id]}
                      onclick={() => {
                        confirmingRemove = { ...confirmingRemove, [provider.id]: false };
                      }}
                    >
                      {t("settings.wizard.cancel")}
                    </button>
                  {:else}
                    <button
                      type="button"
                      class="btn-ghost"
                      disabled={removingKey[provider.id]}
                      onclick={() => {
                        confirmingRemove = { ...confirmingRemove, [provider.id]: true };
                      }}
                    >
                      {t("settings.wizard.removeKey")}
                    </button>
                  {/if}
                </div>
              {/if}

              {#if keyMsg}
                <p
                  class="key-feedback"
                  role="status"
                  aria-live="polite"
                  class:status-ok={keyMsg.ok}
                  class:status-err={!keyMsg.ok}
                >
                  {keyMsg.text}
                </p>
              {/if}
            {:else if provider.needsKey && !inTauri}
              <p class="pending-msg">{t("settings.wizard.browserKeyNote")}</p>
            {/if}

            {#if canTest}
              <div class="test-row">
                <button
                  type="button"
                  class="btn-secondary"
                  disabled={testingProvider[provider.id]}
                  onclick={() => void runProviderTest(provider.id)}
                >
                  {testingProvider[provider.id]
                    ? t("settings.wizard.testing")
                    : t("settings.wizard.testBtn")}
                </button>
                {#if testRes}
                  <span
                    role="status"
                    aria-live="polite"
                    class:status-ok={testRes.ok}
                    class:status-err={!testRes.ok}
                  >
                    {testRes.text}
                  </span>
                {/if}
              </div>
            {/if}

            {#if provider.id === "shioaji"}
              <ShioajiServiceBox
                {locale}
                refreshTick={shioajiRefreshTick}
                onInstalled={() => {
                  watchProblems = watchProblems.filter((p) => p.reason !== "service_not_installed");
                  void refreshProviders();
                }}
                onRemoved={() => {
                  void refreshProviders();
                  void resyncWatchlistAfterServiceRemoval(getWatchlist, async (saved) => {
                    await syncWatchlistToCore(saved);
                    return watchProblems;
                  });
                }}
              />
              <details class="shioaji-guide">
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
    <div
      class="panel"
      id="settings-tabpanel-watchlist"
      role="tabpanel"
      aria-labelledby="settings-tab-watchlist"
    >
      <h4>{t("settings.watchlist.heading")}</h4>
      <p class="muted">{t("settings.watchlist.hint")}</p>
      {#if scene?.source === "ambient" && watchlist.length > 0}
        <p class="muted" role="status">
          {t("settings.watchlist.ambient")}
          <button type="button" class="btn-ghost" onclick={() => void followMarket()}>
            {t("settings.watchlist.followMarket")}
          </button>
        </p>
      {/if}

      <div class="add-row">
        <input
          type="text"
          bind:value={assetInput}
          aria-label={t("settings.watchlist.inputPlaceholder")}
          placeholder={t("settings.watchlist.inputPlaceholder")}
          onkeydown={(e) => {
            if (e.key === "Enter") submitAsset();
          }}
        />
        <button type="button" class="btn-primary" onclick={submitAsset}>
          {t("settings.watchlist.add")}
        </button>
      </div>

      {#if isTauriRuntime()}
        <div class="add-row">
          <input
            type="text"
            bind:value={searchQuery}
            aria-label={t("settings.watchlist.searchPlaceholder")}
            placeholder={t("settings.watchlist.searchPlaceholder")}
            onkeydown={(e) => {
              if (e.key === "Enter") void runAssetSearch();
            }}
          />
          <button
            type="button"
            class="btn-secondary"
            disabled={searching || !searchQuery.trim()}
            onclick={() => void runAssetSearch()}
          >
            {t("settings.watchlist.searchBtn")}
          </button>
        </div>

        {#if searchResults.length > 0}
          <div class="market-chips">
            {#each searchResults as hit (hit.id)}
              <button
                type="button"
                class="chip"
                disabled={watchlist.includes(hit.id)}
                onclick={() => addAsset(hit.id)}
              >
                + {hit.name} ({hit.id})
              </button>
            {/each}
          </div>
        {/if}
      {/if}

      <div class="sync-status" role="status" aria-live="polite">
        <span class="muted">{t("settings.watchlist.count", { count: watchlist.length })}</span>
        {#if watchSyncState === "syncing"}
          <span class="muted">{t("settings.watchlist.syncing")}</span>
        {:else if watchSyncState === "synced" && watchProblems.length === 0}
          <span class="status-ok">{t("settings.watchlist.synced")}</span>
        {/if}
      </div>

      {#if watchSaveError}
        <p class="status-err" role="alert">
          {t("settings.watchlist.saveError", { error: watchSaveError })}
        </p>
      {/if}

      {#if watchProblems.length > 0}
        <ul class="problem-list" role="alert">
          {#each watchProblems as problem, idx (idx)}
            <li>
              <span>{formatWatchProblem(problem)}</span>
              {#if problem.reason === "key_missing" && problem.provider}
                <button
                  type="button"
                  class="link-btn"
                  onclick={() => void goToProviderKey(problem.provider!)}
                >
                  {t("settings.watchlist.goToKey")}
                </button>
              {:else if problem.reason === "service_not_installed"}
                <button type="button" class="link-btn" onclick={() => void goToShioajiService()}>
                  {t("settings.watchlist.goToService")}
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      {#if watchlist.length === 0}
        <p class="muted">{t("settings.watchlist.empty")}</p>
      {:else}
        <div class="watchlist-grid">
          {#each watchlist as asset (asset)}
            {@const vol = formatVolumeStatus(locale, volumeStatuses[asset])}
            <div class="asset-item">
              <div class="asset-meta">
                <strong>{localizeSymbol(locale, asset)}</strong>
                <code>{asset}</code>
                <span class={`volume-badge volume-${vol.tone}`}>{vol.text}</span>
              </div>
              <button type="button" class="btn-ghost" onclick={() => removeAsset(asset)}>
                {t("settings.watchlist.remove")}
              </button>
            </div>
          {/each}
        </div>
      {/if}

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
    <div
      class="panel"
      id="settings-tabpanel-bindings"
      role="tabpanel"
      aria-labelledby="settings-tab-bindings"
    >
      <div class="section-head">
        <h4>{t("settings.bindings.heading")}</h4>
        <div class="test-row">
          <label class="inline-field">
            <span>{t("settings.bindings.theme")}</span>
            <select bind:value={bindingTheme}>
              <option value="leek-field">{t("theme.leekField.name")}</option>
              <option value="city-night">{t("theme.cityNight.name")}</option>
              <option value="aquarium">{t("theme.aquarium.name")}</option>
              <option value="ink-flow">{t("theme.inkFlow.name")}</option>
              <option value="starry-lake">{t("theme.starryLake.name")}</option>
              <option value="glow-pond">{t("theme.glowPond.name")}</option>
              <option value="traveller">{t("theme.traveller.name")}</option>
              <option value="dusk-field">{t("theme.duskField.name")}</option>
              <option value="deep-reef">{t("theme.deepReef.name")}</option>
            </select>
          </label>
          <button type="button" class="btn-ghost" onclick={() => void restoreDefaultBindings()}>
            {t("settings.bindings.restoreDefaults")}
          </button>
        </div>
      </div>

      {#if bindingFeedback}
        <p
          class="key-feedback"
          role="status"
          aria-live="polite"
          class:status-ok={bindingFeedback.ok}
          class:status-err={!bindingFeedback.ok}
        >
          {bindingFeedback.text}
        </p>
      {/if}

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
                  void saveThemeBindings(bindingTheme, copy);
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
                checked={Boolean(row.invert)}
                onchange={(e) => {
                  const copy = [...activeBindings];
                  const existing = copy[i];
                  if (existing) {
                    copy[i] = { ...existing, invert: e.currentTarget.checked };
                    void saveThemeBindings(bindingTheme, copy);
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
    <div
      class="panel"
      id="settings-tabpanel-stealth"
      role="tabpanel"
      aria-labelledby="settings-tab-stealth"
    >
      <h4>{t("settings.stealth.bossKeyHeading")}</h4>
      <div class="stealth-controls">
        <label class="inline-field">
          <span>{t("settings.stealth.bossKeyLabel")}</span>
          <input
            bind:this={hotkeyInputEl}
            type="text"
            bind:value={bossHotkey}
            placeholder={t("settings.stealth.hotkeyPlaceholder")}
            title={t("settings.stealth.hotkeyTooltip")}
            readonly={recordingHotkey}
            oninput={() => hotkeyRecorder.setDraft(bossHotkey)}
            onkeydown={handleHotkeyKeydown}
            onblur={() => void hotkeyRecorder.stopRecording()}
          />
        </label>

        <button
          type="button"
          class="btn-secondary"
          disabled={savingHotkey}
          onclick={() => {
            hotkeyFeedback = null;
            if (recordingHotkey) {
              void hotkeyRecorder.stopRecording();
            } else {
              void hotkeyRecorder.startRecording();
            }
          }}
        >
          {recordingHotkey
            ? t("settings.stealth.hotkeyRecording")
            : t("settings.stealth.hotkeyRecord")}
        </button>

        <button
          type="button"
          class="btn-secondary"
          disabled={savingHotkey || recordingHotkey}
          onclick={() => void saveHotkey(bossHotkey)}
        >
          {t("settings.stealth.hotkeyApply")}
        </button>

        <button
          type="button"
          class="btn-ghost"
          disabled={savingHotkey || !bossHotkey}
          onclick={() => void saveHotkey("")}
        >
          {t("settings.stealth.hotkeyClear")}
        </button>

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

        <button
          type="button"
          class="btn-primary"
          title={t("settings.stealth.hotkeyTooltip")}
          onclick={() => void toggleFreezeNow()}
        >
          {bossFrozen ? t("settings.stealth.unfreeze") : t("settings.stealth.freezeNow")}
        </button>
      </div>

      {#if hotkeyFeedback}
        <p
          class:status-ok={hotkeyFeedback.ok}
          class:status-err={!hotkeyFeedback.ok}
          role={hotkeyFeedback.ok ? "status" : "alert"}
          aria-live="polite"
        >
          {hotkeyFeedback.text}
        </p>
      {/if}

      <div class="decode-card">
        <h4>{t("settings.stealth.decodeTitle")}</h4>
        {#if !isTauriRuntime()}
          <p class="muted">{t("settings.stealth.browserPreviewNote")}</p>
        {/if}
        {#if bossFrozen}
          <p class="muted">{t("settings.stealth.decodeFrozen")}</p>
        {:else}
          <div class="decode-grid">
            {#each watchlist as asset (asset)}
              {@const quote = liveQuotes[asset]}
              <div class="decode-row">
                <div>
                  <strong>{localizeSymbol(locale, asset)}</strong>
                  <code>{asset}</code>
                </div>
                <div class="quote-right">
                  {#if quote}
                    <span class="price-text">{trimDecimalZeros(quote.price)}</span>
                    <span class={`pct ${changeTone(quote.changePct)}`}>
                      {formatPercent(locale, quote.changePct)}
                    </span>
                    {#if quote.delayed}
                      <span class="tag">{t("settings.stealth.delayedBadge")}</span>
                    {/if}
                  {:else}
                    <span class="muted">{t("settings.stealth.waitingQuote")}</span>
                  {/if}
                </div>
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
  .add-row,
  .test-row {
    display: flex;
    align-items: center;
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

  .key-row input:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .pending-msg {
    margin: 0;
    font-size: 0.8rem;
    color: var(--status-warn);
  }

  .status-ok {
    font-size: 0.82rem;
    color: var(--status-ok);
  }

  .status-err {
    font-size: 0.82rem;
    color: var(--status-err);
  }

  .sync-status {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .problem-list {
    margin: 0;
    padding-left: 1.2rem;
    color: var(--status-warn);
    font-size: 0.83rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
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
  .decode-row > div:first-child {
    display: flex;
    flex-direction: column;
  }

  .quote-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.15rem;
  }

  .price-text {
    font-family: var(--font-mono);
    font-size: 0.85rem;
    font-weight: 600;
  }

  .asset-item code,
  .decode-row code {
    font-size: 0.76rem;
    color: var(--text-muted);
  }

  .asset-meta {
    gap: 0.15rem;
  }

  .volume-badge {
    display: inline-flex;
    align-self: flex-start;
    margin-top: 0.2rem;
    padding: 0.12rem 0.45rem;
    border-radius: 999px;
    font-size: 0.74rem;
    line-height: 1.3;
    font-weight: 500;
  }

  .volume-muted {
    background: rgba(128, 140, 152, 0.16);
    color: var(--text-muted);
  }

  .volume-warming {
    background: rgba(212, 167, 44, 0.12);
    color: var(--status-warn);
  }

  .volume-ready {
    background: rgba(56, 178, 136, 0.12);
    color: var(--status-ok);
  }

  .volume-surge {
    background: rgba(229, 83, 75, 0.12);
    color: var(--status-err);
    font-weight: 600;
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

  .pct.flat {
    color: var(--text-secondary);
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

  .btn-primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .btn-secondary {
    padding: 0.42rem 0.85rem;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    cursor: pointer;
    font-size: 0.84rem;
  }

  .btn-secondary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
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

  .btn-danger {
    padding: 0.28rem 0.65rem;
    border-radius: 6px;
    border: 1px solid #d94a44;
    background: #d94a44;
    color: #fff;
    font-weight: 600;
    cursor: pointer;
    font-size: 0.78rem;
  }

  .link-btn {
    margin-left: 0.5rem;
    padding: 0.15rem 0.5rem;
    border-radius: 6px;
    border: 1px solid var(--accent);
    background: transparent;
    color: var(--accent);
    cursor: pointer;
    font-size: 0.78rem;
    font-weight: 600;
  }

  .tag.planned {
    background: rgba(128, 140, 152, 0.16);
    color: var(--text-muted);
  }

  .tag.saved {
    background: rgba(56, 178, 136, 0.2);
    color: #2eb886;
    font-weight: 600;
  }

  .key-actions {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }

  .key-feedback {
    margin: 0;
    font-size: 0.82rem;
  }
</style>
