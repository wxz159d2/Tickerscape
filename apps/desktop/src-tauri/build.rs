/// Every command of the app. Listing them here makes Tauri deny each one unless a
/// capability allows it; otherwise any window could call them all.
const COMMANDS: &[&str] = &[
    "app_info",
    "list_providers",
    "get_health",
    "inspect_layer_pack",
    "apply_layer_pack",
    "get_active_layer_pack",
    "get_power_state",
    "test_provider",
    "save_api_key",
    "remove_api_key",
    "get_shioaji_service",
    "install_shioaji_service",
    "remove_shioaji_service",
    "search_assets",
    "get_watchlist",
    "set_watchlist",
    "get_scene_source",
    "set_scene_source",
    "list_themes",
    "apply_theme",
    "get_wallpaper_state",
    "set_wallpaper_preview",
    "get_bindings",
    "set_bindings",
    "reset_bindings",
    "get_rotation",
    "set_rotation",
    "get_volume_statuses",
    "get_locale",
    "set_locale",
    "get_boss_hotkey",
    "set_boss_hotkey",
    "set_boss_hotkey_suspended",
    "set_freeze",
    "get_peek_hotkey",
    "set_peek_hotkey",
    "get_peek",
    "show_peek",
    "get_autostart",
    "set_autostart",
    "set_wallpaper_enabled",
    "set_quality",
];

fn main() {
    let app = tauri_build::AppManifest::new().commands(COMMANDS);
    let attributes = tauri_build::Attributes::new().app_manifest(app);
    if let Err(e) = tauri_build::try_build(attributes) {
        eprintln!("{e:#}");
        std::process::exit(1);
    }
}
