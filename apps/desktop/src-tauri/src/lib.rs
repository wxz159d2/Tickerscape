//! Tauri entry point. Commands follow docs/contracts/ipc.md.

mod autostart;
mod commands;
mod hotkey;
mod keys;
mod layer_store;
mod peek;
mod scenery;
mod settings;
mod tray;
mod wallpaper;

use commands::Core;
use keys::Keys;
use scenery::Scenery;
use settings::{SceneSource, Settings, Store};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};
use tickerscape_hub::DataHub;
use tickerscape_providers::shioaji_service::Service;

/// Builds and runs the Tauri application.
pub fn run() {
    #[cfg(windows)]
    limit_webview_memory();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !args.iter().any(|a| a == autostart::BACKGROUND_ARG) {
                tray::show_settings(app);
            }
        }))
        .plugin(hotkey::plugin())
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::list_providers,
            commands::get_health,
            commands::inspect_layer_pack,
            commands::apply_layer_pack,
            commands::get_active_layer_pack,
            commands::get_power_state,
            commands::test_provider,
            commands::save_api_key,
            commands::remove_api_key,
            commands::get_shioaji_service,
            commands::install_shioaji_service,
            commands::remove_shioaji_service,
            commands::search_assets,
            commands::get_watchlist,
            commands::set_watchlist,
            commands::get_scene_source,
            commands::set_scene_source,
            scenery::list_themes,
            scenery::apply_theme,
            scenery::get_wallpaper_state,
            scenery::set_wallpaper_preview,
            scenery::get_bindings,
            scenery::set_bindings,
            scenery::reset_bindings,
            scenery::get_rotation,
            scenery::set_rotation,
            scenery::get_volume_statuses,
            tray::get_locale,
            tray::set_locale,
            hotkey::get_boss_hotkey,
            hotkey::set_boss_hotkey,
            hotkey::set_boss_hotkey_suspended,
            hotkey::set_freeze,
            hotkey::get_peek_hotkey,
            hotkey::set_peek_hotkey,
            peek::get_peek,
            peek::show_peek,
            autostart::get_autostart,
            autostart::set_autostart,
            wallpaper::set_wallpaper_enabled,
            wallpaper::set_quality,
        ])
        .setup(|app| {
            let config_dir = settings_dir(app.handle())?;
            let store = Store::open(&config_dir);
            let saved = store.get();
            let initial_theme = match saved.theme_id.as_deref() {
                Some(scenery::LAYERED_SCENE_THEME) if !layer_store::has_active(&config_dir) => None,
                _ => saved.theme_id.clone(),
            };
            app.manage(store);
            app.manage(hotkey::HotkeyState::default());
            app.manage(peek::Peek::default());
            app.manage(wallpaper::Switch::default());
            app.manage(wallpaper::Pauses::default());
            app.manage(Keys::new(keychain_service()));
            let mut hub = DataHub::new();
            let shioaji = Arc::new(Service::new(programs_dir(app.handle())?.join("shioaji")));
            app.manage(shioaji.clone());
            for adapter in tickerscape_providers::all(shioaji) {
                hub.register(adapter);
            }
            commands::start_quote_forwarding(app.handle().clone(), hub.quotes());
            commands::start_health_forwarding(app.handle().clone(), hub.health());
            let scene = starting_scenery(initial_theme, &saved.bindings)?;
            let (source, watchlist) = starting_source(&saved);
            scene.set_source(source, saved.mood);
            app.manage(scene);
            scenery::start(app.handle().clone(), hub.quotes(), hub.source_changes());
            app.manage(Core {
                hub: tokio::sync::Mutex::new(hub),
                watching: tokio::sync::Mutex::default(),
            });
            start_watchlist(app.handle().clone(), watchlist);
            commands::start_health_watchdog(app.handle().clone());
            wallpaper::setup(app.handle(), saved.wallpaper_enabled);
            hotkey::setup(app.handle(), saved.clone());
            tray::setup(
                app.handle(),
                wallpaper::is_open(app.handle()),
                saved.locale.as_deref(),
            )?;
            autostart::refresh(app.handle());
            if !std::env::args().any(|a| a == autostart::BACKGROUND_ARG) {
                tray::show_settings(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(err) => {
            eprintln!("tickerscape failed to start: {err}");
            std::process::exit(1);
        }
    };
    app.run(|handle, event| match event {
        // Closing settings really closes it, which frees its browser; the tray opens a new one.
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } if label == "settings" && !tray::is_quitting() => {
            // It may have closed in the middle of recording a new shortcut.
            let _ = hotkey::set_boss_hotkey_suspended(handle.clone(), handle.state(), false);
        }
        // Keep the app alive in the tray without any window until Quit is chosen.
        RunEvent::ExitRequested { api, .. } if !tray::is_quitting() => {
            api.prevent_exit();
        }
        RunEvent::Exit => {
            hotkey::teardown(handle);
            if let Some(shioaji) = handle.try_state::<Arc<Service>>() {
                shioaji.stop();
            }
            wallpaper::close_all_sync(handle);
            wallpaper::teardown();
        }
        _ => {}
    });
}

pub(crate) fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    settings_dir(app).map_err(|e| e.to_string())
}

/// WebView2 reads this once, when the first window is made, and all windows share the result.
#[cfg(windows)]
const WEBVIEW_ARGS_VAR: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";

/// Keeps the area where scripts make short-lived objects at 1 MB. By default it grows to tens of
/// megabytes per window before anything is collected, more after each theme change
/// (docs/conventions/performance.md). An engine that does not know the flag ignores it.
#[cfg(windows)]
fn limit_webview_memory() {
    let args = webview_args(std::env::var(WEBVIEW_ARGS_VAR).ok().as_deref());
    std::env::set_var(WEBVIEW_ARGS_VAR, args);
}

/// Adds our flag to what the user or a developer has set already.
#[cfg(windows)]
fn webview_args(existing: Option<&str>) -> String {
    const FLAG: &str = "--js-flags=--max-semi-space-size=1";
    match existing.map(str::trim) {
        None | Some("") => FLAG.to_owned(),
        Some(args) if args.contains("--js-flags") => args.to_owned(),
        Some(args) => format!("{args} {FLAG}"),
    }
}

/// `TICKERSCAPE_CONFIG_DIR` keeps development and test runs away from real settings.
fn settings_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    match std::env::var_os("TICKERSCAPE_CONFIG_DIR") {
        Some(dir) => Ok(dir.into()),
        None => app.path().app_config_dir(),
    }
}

/// Where programs downloaded for the user live; never synced between computers.
fn programs_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    match std::env::var_os("TICKERSCAPE_CONFIG_DIR") {
        Some(dir) => Ok(PathBuf::from(dir).join("programs")),
        None => Ok(app.path().app_local_data_dir()?.join("programs")),
    }
}

/// Runs with their own settings folder also keep their keys apart.
fn keychain_service() -> &'static str {
    match std::env::var_os("TICKERSCAPE_CONFIG_DIR") {
        Some(_) => "Tickerscape (development)",
        None => "Tickerscape",
    }
}

/// `TICKERSCAPE_THEME` picks a theme for one run. A saved theme that no longer
/// exists falls back to the default.
fn starting_scenery(
    saved: Option<String>,
    saved_bindings: &std::collections::BTreeMap<String, Vec<tickerscape_bindings::Binding>>,
) -> Result<Scenery, String> {
    if let Ok(theme) = std::env::var("TICKERSCAPE_THEME") {
        let custom = saved_bindings.get(&theme).map(Vec::as_slice);
        return Scenery::new_with_bindings(&theme, custom);
    }
    let id = saved.as_deref().unwrap_or(scenery::DEFAULT_THEME);
    let custom = saved_bindings.get(id).map(Vec::as_slice);
    Scenery::new_with_bindings(id, custom).or_else(|_| {
        let def_custom = saved_bindings
            .get(scenery::DEFAULT_THEME)
            .map(Vec::as_slice);
        Scenery::new_with_bindings(scenery::DEFAULT_THEME, def_custom)
    })
}

/// What moves the picture and which assets that needs. `TICKERSCAPE_WATCHLIST=BINANCE:BTCUSDT,TWSE:2330`
/// follows those for one run, for development.
fn starting_source(saved: &Settings) -> (SceneSource, Vec<String>) {
    if let Ok(list) = std::env::var("TICKERSCAPE_WATCHLIST") {
        let list = list.split(',').map(str::trim).filter(|s| !s.is_empty());
        return (SceneSource::Market, list.map(String::from).collect());
    }
    match saved.scene_source() {
        SceneSource::Market => (SceneSource::Market, saved.watchlist.clone()),
        SceneSource::Ambient => (SceneSource::Ambient, Vec::new()),
    }
}

/// Hands saved keys to their adapters and streams the assets.
fn start_watchlist(app: AppHandle, assets: Vec<String>) {
    tauri::async_runtime::spawn(async move {
        let (core, scenery, keys) = (
            app.state::<Core>(),
            app.state::<Scenery>(),
            app.state::<Keys>(),
        );
        let problems = commands::start(&core, &scenery, &keys, assets).await;
        for p in problems {
            eprintln!("watchlist problem: {p:?}");
        }
    });
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    fn allowed(capability: &str) -> BTreeSet<String> {
        let file: serde_json::Value = serde_json::from_str(capability).unwrap();
        let list = file["permissions"].as_array().unwrap().iter();
        list.filter_map(|p| p.as_str()?.strip_prefix("allow-"))
            .map(|c| c.replace('-', "_"))
            .collect()
    }

    /// Names between `start` and `end` in a source file, one per line.
    fn listed(source: &str, start: &str, end: &str) -> BTreeSet<String> {
        let body = source
            .split_once(start)
            .unwrap()
            .1
            .split_once(end)
            .unwrap()
            .0;
        body.lines()
            .map(|l| l.trim().trim_matches(|c| c == ',' || c == '"'))
            .filter(|l| !l.is_empty())
            .map(|l| l.rsplit("::").next().unwrap().to_string())
            .collect()
    }

    #[test]
    fn every_command_is_restricted_and_wallpapers_only_read_their_state() {
        let handled = listed(include_str!("lib.rs"), "generate_handler![", "])");
        let restricted = listed(include_str!("../build.rs"), "&[&str] = &[", "];");
        assert_eq!(handled, restricted, "list new commands in build.rs too");
        let settings = allowed(include_str!("../capabilities/default.json"));
        let peek = allowed(include_str!("../capabilities/peek.json"));
        assert_eq!(peek, BTreeSet::from(["get_peek".to_string()]));
        assert_eq!(settings, &handled - &peek);
        let wallpaper = allowed(include_str!("../capabilities/wallpaper.json"));
        let own = ["get_active_layer_pack", "get_wallpaper_state"].map(String::from);
        assert_eq!(wallpaper, BTreeSet::from(own));
    }

    #[cfg(windows)]
    #[test]
    fn webview_arguments_keep_what_was_already_set() {
        let flag = "--js-flags=--max-semi-space-size=1";
        assert_eq!(super::webview_args(None), flag);
        assert_eq!(super::webview_args(Some(" ")), flag);
        assert_eq!(super::webview_args(Some("--a=1")), format!("--a=1 {flag}"));
        assert_eq!(
            super::webview_args(Some("--js-flags=--expose-gc")),
            "--js-flags=--expose-gc"
        );
    }
}
