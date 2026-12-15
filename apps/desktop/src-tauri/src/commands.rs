//! IPC commands exposed to the settings UI (docs/contracts/ipc.md).

use crate::scenery::{market_of, Scenery};
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, State};
use tickerscape_hub::{DataHub, WatchError};
use tickerscape_layerpack::{inspect_dir, ImportReport, Rules};
use tickerscape_provider::{AssetId, AssetInfo, ProviderInfo, ProviderTestResult};
use tokio::sync::Mutex;

/// Shared core state managed by Tauri.
pub struct Core {
    pub hub: Mutex<DataHub>,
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
pub async fn list_providers(core: State<'_, Core>) -> Result<Vec<ProviderInfo>, String> {
    let hub = core.hub.lock().await;
    Ok(hub
        .adapters()
        .iter()
        .map(|a| ProviderInfo {
            id: a.id(),
            markets: a.markets().to_vec(),
            needs_key: a.needs_key(),
            license: a.license(),
            rate_limit: a.rate_limit(),
            guide_id: a.id(),
        })
        .collect())
}

/// Checks that a provider is reachable (and, later, that its key works).
#[tauri::command]
pub async fn test_provider(
    core: State<'_, Core>,
    provider: String,
) -> Result<ProviderTestResult, String> {
    let adapter = {
        let hub = core.hub.lock().await;
        hub.adapters()
            .iter()
            .find(|a| a.id() == provider)
            .cloned()
            .ok_or_else(|| format!("unknown provider {provider}"))?
    };
    adapter.test(None).await.map_err(|e| e.to_string())
}

/// Searches every provider; results keep provider priority order.
#[tauri::command]
pub async fn search_assets(core: State<'_, Core>, query: String) -> Result<Vec<AssetInfo>, String> {
    let adapters = core.hub.lock().await.adapters().to_vec();
    let mut out = Vec::new();
    for a in adapters {
        match a.search(&query).await {
            Ok(mut hits) => out.append(&mut hits),
            Err(e) => tracing::warn!("search on {} failed: {e}", a.id()),
        }
    }
    Ok(out)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchProblem {
    pub asset: Option<String>,
    pub provider: Option<&'static str>,
    pub reason: String,
}

/// Replaces the watchlist. Returns assets that cannot be streamed and why.
#[tauri::command]
pub async fn set_watchlist(
    core: State<'_, Core>,
    scenery: State<'_, Scenery>,
    assets: Vec<String>,
) -> Result<Vec<WatchProblem>, String> {
    Ok(watch(&core, &scenery, assets).await)
}

/// Points both the data hub and the signal engine at `assets`.
pub async fn watch(core: &Core, scenery: &Scenery, assets: Vec<String>) -> Vec<WatchProblem> {
    let mut parsed = Vec::new();
    let mut problems = Vec::new();
    for a in assets {
        match a.parse::<AssetId>() {
            Ok(id) => parsed.push(id),
            Err(e) => problems.push(WatchProblem {
                asset: Some(a),
                provider: None,
                reason: e.to_string(),
            }),
        }
    }
    let mut hub = core.hub.lock().await;
    // Before subscribing, so the first quotes are not dropped.
    let routed = parsed.iter().filter_map(|a| {
        let market = market_of(a, hub.route(a)?.markets())?;
        Some((a.clone(), market))
    });
    scenery.set_watchlist(routed.collect());
    let errors = hub.set_watchlist(&parsed).await;
    problems.extend(errors.into_iter().map(|e| match e {
        WatchError::NoProvider(a) => WatchProblem {
            asset: Some(a.to_string()),
            provider: None,
            reason: "no_provider".into(),
        },
        WatchError::Adapter { provider, error } => WatchProblem {
            asset: None,
            provider: Some(provider),
            reason: error.to_string(),
        },
    }));
    problems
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

/// Checks a folder of layer PNGs against docs/contracts/layer-pack.md.
/// Problems are returned as codes; the UI localizes them.
#[tauri::command]
pub async fn inspect_layer_pack(dir: PathBuf) -> Result<ImportReport, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_dir(&dir, &Rules::default()))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Full-screen and battery state, for the settings UI and auto-pause (F08).
#[tauri::command]
pub fn get_power_state() -> tickerscape_wallpaper::PowerState {
    tickerscape_wallpaper::power_state()
}
