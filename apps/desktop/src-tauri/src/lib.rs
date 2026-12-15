//! Tauri entry point. Commands follow docs/contracts/ipc.md.

mod commands;

/// Builds and runs the Tauri application.
pub fn run() {
    let result = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::list_providers,
            commands::inspect_layer_pack,
        ])
        .run(tauri::generate_context!());
    if let Err(err) = result {
        eprintln!("tickerscape failed to start: {err}");
        std::process::exit(1);
    }
}
