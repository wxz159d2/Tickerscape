//! IPC commands exposed to the settings UI (docs/contracts/ipc.md).

use crate::keys::Keys;
use crate::scenery::{market_of, Scenery};
use crate::settings::{SceneSource, Store};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tickerscape_hub::{DataHub, WatchError};
use tickerscape_layerpack::{inspect_dir, ImportReport, Rules};
use tickerscape_provider::{
    AdapterError, AssetId, AssetInfo, ProviderAdapter, ProviderInfo, ProviderTestResult, Secret,
};
use tickerscape_providers::shioaji_service::{Service, ServiceState};
use tickerscape_service::InstallError;
use tickerscape_signals::Mood;
use tokio::sync::Mutex;

/// Shared core state managed by Tauri.
pub struct Core {
    pub hub: Mutex<DataHub>,
    /// What is streaming now. Held while that changes, so calls take effect in order.
    pub watching: Mutex<Vec<AssetId>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: &'static str,
    pub os: &'static str,
}

/// Version and platform, for the About page and bug reports.
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
    }
}

/// Every supported data provider, in priority order.
#[tauri::command]
pub async fn list_providers(
    core: State<'_, Core>,
    keys: State<'_, Keys>,
) -> Result<Vec<ProviderInfo>, String> {
    let adapters = core.hub.lock().await.adapters().to_vec();
    let mut list = Vec::new();
    for a in adapters {
        // An unreadable keychain shows as "no key"; saving one reports the error.
        let has_key = a.needs_key() && matches!(keys.load(a.id()).await, Ok(Some(_)));
        list.push(ProviderInfo {
            id: a.id(),
            markets: a.markets().to_vec(),
            needs_key: a.needs_key(),
            needs_secret: a.needs_secret(),
            has_key,
            license: a.license(),
            rate_limit: a.rate_limit(),
            guide_id: a.id(),
        });
    }
    Ok(list)
}

async fn adapter(core: &Core, provider: &str) -> Result<Arc<dyn ProviderAdapter>, String> {
    let hub = core.hub.lock().await;
    let found = hub.adapters().iter().find(|a| a.id() == provider).cloned();
    found.ok_or_else(|| format!("unknown provider {provider}"))
}

/// Checks that a provider is reachable and that its saved key works.
#[tauri::command]
pub async fn test_provider(
    core: State<'_, Core>,
    keys: State<'_, Keys>,
    provider: String,
) -> Result<ProviderTestResult, String> {
    let adapter = adapter(&core, &provider).await?;
    // Without a key, an adapter that cannot do without one says `InvalidKey`.
    let key = match adapter.needs_key() {
        true => keys.load(&provider).await?,
        false => None,
    };
    adapter.test(key.as_ref()).await.map_err(|e| e.to_string())
}

/// Tests a key and keeps it in the system keychain only if it works.
#[tauri::command]
pub async fn save_api_key(
    core: State<'_, Core>,
    scenery: State<'_, Scenery>,
    keys: State<'_, Keys>,
    provider: String,
    key: String,
    secret: Option<String>,
) -> Result<ProviderTestResult, String> {
    let adapter = adapter(&core, &provider).await?;
    let (key, result) = check_key(adapter.as_ref(), &key, secret.as_deref()).await?;
    if matches!(result, ProviderTestResult::Ok { .. }) {
        keys.save(&provider, key.clone()).await?;
        use_key(&core, &scenery, adapter.as_ref(), Some(key)).await;
    }
    Ok(result)
}

/// Removes a saved key.
#[tauri::command]
pub async fn remove_api_key(
    core: State<'_, Core>,
    scenery: State<'_, Scenery>,
    keys: State<'_, Keys>,
    provider: String,
) -> Result<(), String> {
    let adapter = adapter(&core, &provider).await?;
    keys.remove(&provider).await?;
    use_key(&core, &scenery, adapter.as_ref(), None).await;
    Ok(())
}

/// Gives an adapter its new key and restarts the streams that depend on it.
async fn use_key(
    core: &Core,
    scenery: &Scenery,
    adapter: &dyn ProviderAdapter,
    key: Option<Secret>,
) {
    let watching = core.watching.lock().await;
    adapter.set_key(key);
    restream(core, scenery, adapter, &watching).await;
}

/// Starts the streams again if `adapter` serves any of them.
async fn restream(
    core: &Core,
    scenery: &Scenery,
    adapter: &dyn ProviderAdapter,
    watching: &[AssetId],
) {
    let served = adapter.exchanges();
    if watching.iter().any(|a| served.contains(&a.exchange())) {
        stream(core, scenery, watching).await;
    }
}

/// State of the Shioaji program that Tickerscape runs (decision 0013).
#[tauri::command]
pub fn get_shioaji_service(service: State<'_, Arc<Service>>) -> ServiceState {
    service.state()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    received_bytes: u64,
    total_bytes: u64,
}

/// Downloads SinoPac's program after the user agreed to it.
#[tauri::command]
pub async fn install_shioaji_service(
    app: AppHandle,
    core: State<'_, Core>,
    scenery: State<'_, Scenery>,
    service: State<'_, Arc<Service>>,
) -> Result<ServiceState, String> {
    let total_bytes = service.state().download_bytes.unwrap_or_default();
    let shown = std::sync::atomic::AtomicU64::new(0);
    let progress = move |received_bytes: u64| {
        // About a hundred events per download are enough.
        let step = received_bytes * 100 / total_bytes.max(1);
        if shown.swap(step, std::sync::atomic::Ordering::Relaxed) != step {
            let progress = DownloadProgress {
                received_bytes,
                total_bytes,
            };
            let _ = app.emit_to("settings", "service://shioaji-download", progress);
        }
    };
    service.install(progress).await.map_err(install_code)?;
    let adapter = adapter(&core, "shioaji").await?;
    let watching = core.watching.lock().await;
    restream(&core, &scenery, adapter.as_ref(), &watching).await;
    Ok(service.state())
}

/// Stops and removes the program. A saved key stays.
#[tauri::command]
pub async fn remove_shioaji_service(
    service: State<'_, Arc<Service>>,
) -> Result<ServiceState, String> {
    service.uninstall().await.map_err(install_code)?;
    Ok(service.state())
}

fn install_code(error: InstallError) -> String {
    tracing::warn!("Shioaji service: {error}");
    match error {
        InstallError::Unsupported => "unsupported_platform",
        InstallError::Download(_) => "download_failed",
        InstallError::Checksum => "checksum_mismatch",
        InstallError::Disk(_) => "disk_error",
    }
    .into()
}

async fn check_key(
    adapter: &dyn ProviderAdapter,
    typed: &str,
    secret: Option<&str>,
) -> Result<(Secret, ProviderTestResult), String> {
    if !adapter.needs_key() {
        return Err("key_not_needed".into());
    }
    // Copying from a web page often brings spaces or a line break along.
    let (typed, secret) = (typed.trim(), secret.unwrap_or_default().trim());
    if typed.is_empty() || (adapter.needs_secret() && secret.is_empty()) {
        return Err("empty_key".into());
    }
    let key = match adapter.needs_secret() {
        true => Secret::new(format!("{typed}:{secret}")),
        false => Secret::new(typed),
    };
    let result = adapter.test(Some(&key)).await.map_err(|e| e.to_string())?;
    Ok((key, result))
}

/// Searches every provider. Results alternate between providers, best first,
/// so a long list from one cannot bury the others. An asset that several
/// providers offer is listed once.
#[tauri::command]
pub async fn search_assets(core: State<'_, Core>, query: String) -> Result<Vec<AssetInfo>, String> {
    let adapters = core.hub.lock().await.adapters().to_vec();
    let mut lists = Vec::new();
    for a in adapters {
        match a.search(&query).await {
            Ok(hits) => lists.push(hits),
            Err(e) => tracing::warn!("search on {} failed: {e}", a.id()),
        }
    }
    Ok(alternate(lists, |hit| hit.id.clone()))
}

fn alternate<T, K: Ord>(lists: Vec<Vec<T>>, key: impl Fn(&T) -> K) -> Vec<T> {
    let longest = lists.iter().map(Vec::len).max().unwrap_or(0);
    let mut lists: Vec<_> = lists.into_iter().map(Vec::into_iter).collect();
    let mut seen = std::collections::BTreeSet::new();
    let mut out = Vec::new();
    for _ in 0..longest {
        let row = lists.iter_mut().filter_map(Iterator::next);
        out.extend(row.filter(|item| seen.insert(key(item))));
    }
    out
}

/// Why something on the watchlist cannot be streamed. The UI translates `reason`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WatchReason {
    /// Not `EXCHANGE:SYMBOL`. Not saved.
    InvalidId,
    /// The provider does not offer this asset. Not saved.
    UnknownAsset,
    /// No provider serves this exchange yet. Saved.
    NoProvider,
    /// The provider needs a key and none is saved. Saved.
    KeyMissing,
    /// The provider's program has to be installed first. Saved.
    ServiceNotInstalled,
    RateLimited,
    Network,
    Rejected,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchProblem {
    pub asset: Option<String>,
    pub provider: Option<&'static str>,
    pub reason: WatchReason,
    /// English detail for bug reports.
    pub detail: Option<String>,
}

impl WatchProblem {
    fn asset(asset: String, reason: WatchReason) -> Self {
        Self {
            asset: Some(asset),
            provider: None,
            reason,
            detail: None,
        }
    }
}

/// The saved watchlist.
#[tauri::command]
pub fn get_watchlist(store: State<'_, Store>) -> Vec<String> {
    store.get().watchlist
}

/// Replaces and saves the watchlist. Returns what cannot be streamed and why.
#[tauri::command]
pub async fn set_watchlist(
    core: State<'_, Core>,
    scenery: State<'_, Scenery>,
    store: State<'_, Store>,
    assets: Vec<String>,
) -> Result<Vec<WatchProblem>, String> {
    let mut watching = core.watching.lock().await;
    let (parsed, mut problems) = parse_assets(assets);
    let (known, unknown) = drop_unknown(&core, parsed).await;
    problems.extend(unknown);
    let saved = store.update(|s| s.watchlist = known.iter().map(ToString::to_string).collect());
    // Stream even if saving failed, so quotes always match `get_watchlist`.
    problems.extend(follow(&core, &scenery, &store, &mut watching, known).await);
    saved?;
    Ok(problems)
}

/// What moves the picture (decision 0024).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Scene {
    source: SceneSource,
    mood: Mood,
}

#[tauri::command]
pub fn get_scene_source(store: State<'_, Store>) -> Scene {
    let saved = store.get();
    Scene {
        source: saved.scene_source(),
        mood: saved.mood,
    }
}

/// Chooses and saves what moves the picture. The ambient source closes every
/// connection to a market; the watchlist stays saved. Returns what cannot be streamed.
#[tauri::command]
pub async fn set_scene_source(
    core: State<'_, Core>,
    scenery: State<'_, Scenery>,
    store: State<'_, Store>,
    scene: Scene,
) -> Result<Vec<WatchProblem>, String> {
    let mut watching = core.watching.lock().await;
    let saved = store.update(|s| {
        s.source = Some(scene.source);
        s.mood = scene.mood;
    });
    let (assets, _) = parse_assets(store.get().watchlist);
    let unchanged = scene.source == SceneSource::Market && *watching == assets;
    let problems = if unchanged {
        scenery.set_source(scene.source, scene.mood);
        Vec::new()
    } else {
        follow(&core, &scenery, &store, &mut watching, assets).await
    };
    saved?;
    Ok(problems)
}

/// Streams `assets` when the market moves the picture, and nothing otherwise.
async fn follow(
    core: &Core,
    scenery: &Scenery,
    store: &Store,
    watching: &mut Vec<AssetId>,
    assets: Vec<AssetId>,
) -> Vec<WatchProblem> {
    let saved = store.get();
    let source = saved.scene_source();
    scenery.set_source(source, saved.mood);
    *watching = match source {
        SceneSource::Market => assets,
        SceneSource::Ambient => Vec::new(),
    };
    stream(core, scenery, watching).await
}

/// At startup: hands saved keys to their adapters, then streams a list
/// without checking or saving it.
pub async fn start(
    core: &Core,
    scenery: &Scenery,
    keys: &Keys,
    assets: Vec<String>,
) -> Vec<WatchProblem> {
    let mut watching = core.watching.lock().await;
    let adapters = core.hub.lock().await.adapters().to_vec();
    for a in adapters.iter().filter(|a| a.needs_key()) {
        // `load` logs failures; the watchlist then reports a missing key.
        if let Ok(key) = keys.load(a.id()).await {
            a.set_key(key);
        }
    }
    let (parsed, mut problems) = parse_assets(assets);
    problems.extend(stream(core, scenery, &parsed).await);
    *watching = parsed;
    problems
}

/// Splits the list into asset ids, without repeats, and malformed entries.
fn parse_assets(assets: Vec<String>) -> (Vec<AssetId>, Vec<WatchProblem>) {
    let mut parsed = Vec::new();
    let mut problems = Vec::new();
    for a in assets {
        match a.parse::<AssetId>() {
            Ok(id) if parsed.contains(&id) => {}
            Ok(id) => parsed.push(id),
            Err(_) => problems.push(WatchProblem::asset(a, WatchReason::InvalidId)),
        }
    }
    (parsed, problems)
}

/// Asks each provider which assets it does not offer. If it cannot answer, its assets stay.
async fn drop_unknown(core: &Core, assets: Vec<AssetId>) -> (Vec<AssetId>, Vec<WatchProblem>) {
    let adapters = core.hub.lock().await.adapters().to_vec();
    let mut unknown = Vec::new();
    for adapter in adapters {
        let served = adapter.exchanges();
        let own: Vec<AssetId> = assets
            .iter()
            .filter(|a| served.contains(&a.exchange()))
            .cloned()
            .collect();
        if own.is_empty() {
            continue;
        }
        match adapter.unknown_assets(&own).await {
            Ok(mut list) => unknown.append(&mut list),
            Err(e) => tracing::warn!("cannot check assets on {}: {e}", adapter.id()),
        }
    }
    let known = assets
        .into_iter()
        .filter(|a| !unknown.contains(a))
        .collect();
    let problems = unknown
        .into_iter()
        .map(|a| WatchProblem::asset(a.to_string(), WatchReason::UnknownAsset))
        .collect();
    (known, problems)
}

/// Points both the data hub and the signal engine at `assets`.
async fn stream(core: &Core, scenery: &Scenery, assets: &[AssetId]) -> Vec<WatchProblem> {
    let mut hub = core.hub.lock().await;
    // Before subscribing, so the first quotes are not dropped.
    let routed = assets.iter().filter_map(|a| {
        let market = market_of(a, hub.route(a)?.markets())?;
        Some((a.clone(), market))
    });
    scenery.set_watchlist(routed.collect());
    let errors = hub.set_watchlist(assets).await;
    errors
        .into_iter()
        .map(|e| match e {
            WatchError::NoProvider(a) => {
                WatchProblem::asset(a.to_string(), WatchReason::NoProvider)
            }
            WatchError::Adapter { provider, error } => WatchProblem {
                asset: None,
                provider: Some(provider),
                reason: match &error {
                    AdapterError::KeyMissing => WatchReason::KeyMissing,
                    AdapterError::ServiceNotInstalled => WatchReason::ServiceNotInstalled,
                    AdapterError::RateLimited => WatchReason::RateLimited,
                    AdapterError::Network(_) => WatchReason::Network,
                    _ => WatchReason::Rejected,
                },
                detail: Some(error.to_string()),
            },
        })
        .collect()
}

/// Forwards every quote to the settings window only (never to wallpaper windows).
pub fn start_quote_forwarding(
    app: AppHandle,
    mut rx: tokio::sync::broadcast::Receiver<tickerscape_provider::Quote>,
) {
    tauri::async_runtime::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(q) => {
                    if let Err(e) = app.emit_to("settings", "data://quote", &q) {
                        tracing::warn!("cannot emit quote: {e}");
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                    tracing::warn!("settings UI skipped {n} quotes");
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
            }
        }
    });
}

/// Returns the current connection health state of all tracked providers (`get_health`).
#[tauri::command]
pub async fn get_health(
    core: State<'_, Core>,
) -> Result<Vec<tickerscape_hub::HealthEvent>, String> {
    Ok(core.hub.lock().await.health_snapshot())
}

/// Periodically checks active streams for disconnects/timeouts and probes
/// failed-over primaries for sustained recovery (W02). Network probes run
/// outside the hub mutex so UI commands never stall during slow networks.
pub fn start_health_watchdog(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        interval.tick().await; // skip immediate tick at startup
        loop {
            interval.tick().await;
            let now = || {
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |d| d.as_millis() as i64)
            };
            let plan = {
                let core = tauri::Manager::state::<Core>(&app);
                let mut hub = core.hub.lock().await;
                hub.begin_health_check(now())
            };
            let report = tickerscape_hub::execute_health_probes(plan).await;
            let core = tauri::Manager::state::<Core>(&app);
            let mut hub = core.hub.lock().await;
            hub.finish_health_check(report, now()).await;
        }
    });
}

/// Forwards provider connection health events (`data://health`) to the settings window.
pub fn start_health_forwarding(
    app: AppHandle,
    mut rx: tokio::sync::broadcast::Receiver<tickerscape_hub::HealthEvent>,
) {
    tauri::async_runtime::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(ev) => {
                    if let Err(e) = app.emit_to("settings", "data://health", &ev) {
                        tracing::warn!("cannot emit health: {e}");
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                    tracing::warn!("settings UI skipped {n} health events");
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
            }
        }
    });
}

/// Checks a folder of layer PNGs against docs/contracts/layer-pack.md.
/// Problems are returned as codes; the UI localizes them.
#[tauri::command]
pub async fn inspect_layer_pack(dir: PathBuf) -> Result<ImportReport, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_dir(&dir, &Rules::default()))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Validates a Layer Studio folder, saves metadata-stripped PNGs + `layers.json`
/// into the app data folder, and activates `layered-scene` as the live wallpaper.
#[tauri::command]
pub async fn apply_layer_pack(
    app: AppHandle,
    scenery: State<'_, Scenery>,
    store: State<'_, Store>,
    dir: PathBuf,
) -> Result<ImportReport, String> {
    let data_dir = crate::app_data_dir(&app)?;
    let report = tauri::async_runtime::spawn_blocking(move || {
        crate::layer_store::save_active(&data_dir, &dir)
    })
    .await
    .map_err(|e| e.to_string())??;
    if report.is_valid() {
        crate::scenery::apply_theme(
            app,
            scenery,
            store,
            crate::scenery::LAYERED_SCENE_THEME.to_string(),
        )?;
    }
    Ok(report)
}

/// Loads the saved active layer pack for delivery into the sandboxed wallpaper iframe.
#[tauri::command]
pub async fn get_active_layer_pack(
    app: AppHandle,
) -> Result<Option<crate::layer_store::ActiveLayerPack>, String> {
    let data_dir = crate::app_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::layer_store::load_active(&data_dir))
        .await
        .map_err(|e| e.to_string())?
}

/// Full-screen and battery state, for the settings UI and auto-pause (F08).
#[tauri::command]
pub fn get_power_state() -> tickerscape_wallpaper::PowerState {
    tickerscape_wallpaper::power_state()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tickerscape_provider::{
        LicenseInfo, LicenseTier, Market, QuoteSender, RateLimit, SubscriptionHandle,
    };

    /// Accepts only the key `good`.
    struct NeedsKey;

    #[async_trait::async_trait]
    impl ProviderAdapter for NeedsKey {
        fn id(&self) -> &'static str {
            "needs-key"
        }
        fn markets(&self) -> &[Market] {
            &[]
        }
        fn exchanges(&self) -> &[&'static str] {
            &[]
        }
        fn needs_key(&self) -> bool {
            true
        }
        fn license(&self) -> LicenseInfo {
            LicenseInfo {
                tier: LicenseTier::PersonalUse,
                needs_brokerage_account: false,
                delayed: false,
                attribution: None,
                terms_url: "",
                verified_on: "",
            }
        }
        fn rate_limit(&self) -> RateLimit {
            RateLimit {
                per_minute: None,
                per_day: None,
                max_subscriptions: None,
            }
        }
        async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
            Ok(match key.map(Secret::expose) {
                Some("good") => ProviderTestResult::Ok {
                    realtime: true,
                    asset_count: None,
                    quota_left: None,
                },
                _ => ProviderTestResult::InvalidKey,
            })
        }
        async fn search(&self, _: &str) -> Result<Vec<AssetInfo>, AdapterError> {
            Ok(vec![])
        }
        async fn subscribe(
            &self,
            _: &[AssetId],
            _: QuoteSender,
        ) -> Result<SubscriptionHandle, AdapterError> {
            Ok(SubscriptionHandle::new().0)
        }
    }

    #[tokio::test]
    async fn keys_are_trimmed_and_tested_before_saving() {
        let (key, result) = check_key(&NeedsKey, " good\n", None).await.unwrap();
        assert_eq!(key.expose(), "good");
        assert!(matches!(result, ProviderTestResult::Ok { .. }));
        let (_, result) = check_key(&NeedsKey, "bad", None).await.unwrap();
        assert_eq!(result, ProviderTestResult::InvalidKey);
        assert_eq!(
            check_key(&NeedsKey, "  ", None).await.unwrap_err(),
            "empty_key"
        );
        let gold = tickerscape_providers::gold_api::GoldApi::new();
        assert_eq!(
            check_key(&gold, "x", None).await.unwrap_err(),
            "key_not_needed"
        );
    }

    #[tokio::test]
    async fn some_keys_come_with_a_secret() {
        let dir = tempfile::tempdir().unwrap();
        let service = Arc::new(Service::new(dir.path().into()));
        let shioaji = tickerscape_providers::shioaji::Shioaji::new("http://127.0.0.1:9", service);
        for missing in [None, Some(" ")] {
            let refused = check_key(&shioaji, "abc", missing).await.unwrap_err();
            assert_eq!(refused, "empty_key");
        }
        let (key, result) = check_key(&shioaji, " abc ", Some("def\n")).await.unwrap();
        assert_eq!(key.expose(), "abc:def");
        assert_eq!(result, ProviderTestResult::ServiceNotInstalled);
    }

    /// gold-api checks symbols without the network.
    fn core() -> Core {
        let mut hub = DataHub::new();
        hub.register(Arc::new(tickerscape_providers::gold_api::GoldApi::new()));
        Core {
            hub: Mutex::new(hub),
            watching: Mutex::default(),
        }
    }

    #[tokio::test]
    async fn sorts_out_bad_entries_before_streaming() {
        let list = [
            "spot:xauusd",
            "SPOT:XAUUSD",
            "SPOT:FOOUSD",
            "no colon",
            "OIL:WTI",
        ];
        let (parsed, malformed) = parse_assets(list.map(String::from).to_vec());
        assert_eq!(parsed.len(), 3, "repeats are dropped");
        assert_eq!(malformed[0].asset.as_deref(), Some("no colon"));
        assert_eq!(malformed[0].reason, WatchReason::InvalidId);

        let (known, unknown) = drop_unknown(&core(), parsed).await;
        let names: Vec<String> = known.iter().map(ToString::to_string).collect();
        assert_eq!(names, ["SPOT:XAUUSD", "OIL:WTI"]);
        assert_eq!(unknown.len(), 1);
        assert_eq!(unknown[0].reason, WatchReason::UnknownAsset);
    }

    #[test]
    fn search_results_alternate_between_providers() {
        let lists = vec![vec![1, 2, 3], vec![], vec![10], vec![20, 2, 21]];
        assert_eq!(alternate(lists, |n| *n), [1, 10, 20, 2, 3, 21]);
    }

    #[test]
    fn problems_use_the_contract_codes() {
        let p = WatchProblem::asset("OIL:WTI".into(), WatchReason::NoProvider);
        assert_eq!(
            serde_json::to_value(p).unwrap(),
            serde_json::json!({"asset": "OIL:WTI", "provider": null, "reason": "no_provider", "detail": null})
        );
    }
}
