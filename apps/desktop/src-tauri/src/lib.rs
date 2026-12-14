//! Tauri entry point. Commands follow docs/contracts/ipc.md.

mod commands;
mod wallpaper;

use commands::Core;
use tauri::{Manager, RunEvent};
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
        ])
        .setup(|app| {
            let mut hub = DataHub::new();
            for adapter in tickerscape_providers::all() {
                hub.register(adapter);
            }
            commands::start_quote_forwarding(app.handle().clone(), hub.quotes());
            app.manage(Core {
                hub: tokio::sync::Mutex::new(hub),
            });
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
    app.run(|_handle, event| {
        if let RunEvent::Exit = event {
            wallpaper::teardown();
        }
    });
}
