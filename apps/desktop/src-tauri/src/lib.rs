//! Tauri entry point. Commands follow docs/contracts/ipc.md.

mod commands;
mod scenery;
mod wallpaper;

use commands::Core;
use scenery::Scenery;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};
use tickerscape_hub::DataHub;

/// Builds and runs the Tauri application.
pub fn run() {
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::list_providers,
            commands::inspect_layer_pack,
            commands::get_power_state,
            commands::test_provider,
            commands::search_assets,
            commands::set_watchlist,
            scenery::list_themes,
            scenery::apply_theme,
            scenery::get_wallpaper_state,
        ])
        .setup(|app| {
            let mut hub = DataHub::new();
            for adapter in tickerscape_providers::all() {
                hub.register(adapter);
            }
            commands::start_quote_forwarding(app.handle().clone(), hub.quotes());
            let theme = std::env::var("TICKERSCAPE_THEME")
                .unwrap_or_else(|_| scenery::DEFAULT_THEME.to_string());
            app.manage(Scenery::new(&theme)?);
            scenery::start(app.handle().clone(), hub.quotes());
            app.manage(Core {
                hub: tokio::sync::Mutex::new(hub),
            });
            start_dev_watchlist(app.handle().clone());
            wallpaper::setup(app.handle());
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
        // Until there is a tray icon, closing settings quits the app; otherwise
        // wallpaper windows would keep it running with no way to stop it.
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } if label == "settings" => handle.exit(0),
        RunEvent::Exit => wallpaper::teardown(),
        _ => {}
    });
}

/// `TICKERSCAPE_WATCHLIST=BINANCE:BTCUSDT,TWSE:2330` starts streaming at
/// launch. For development, until the settings UI saves a watchlist (W09).
fn start_dev_watchlist(app: AppHandle) {
    let Ok(list) = std::env::var("TICKERSCAPE_WATCHLIST") else {
        return;
    };
    let assets: Vec<String> = list
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    tauri::async_runtime::spawn(async move {
        let problems = commands::watch(&app.state::<Core>(), &app.state::<Scenery>(), assets).await;
        for p in problems {
            eprintln!("watchlist problem: {p:?}");
        }
    });
}
