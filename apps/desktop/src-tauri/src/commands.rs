//! IPC commands exposed to the settings UI (docs/contracts/ipc.md).

use serde::Serialize;
use std::path::PathBuf;
use tickerscape_layerpack::{inspect_dir, ImportReport, Rules};
use tickerscape_provider::ProviderInfo;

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

/// Every supported data provider. Empty until adapters land (W03).
#[tauri::command]
pub fn list_providers() -> Vec<ProviderInfo> {
    Vec::new()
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
