//! System tray (W10): open settings, toggle live wallpaper, and cleanly quit.
//!
//! Closing the settings window hides it to the tray so the wallpaper keeps running.
//! Only choosing "Quit" exits the application and tears down wallpaper windows and
//! any managed background services.

use crate::settings::Store;
use crate::wallpaper::{self, Switch};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

pub const TRAY_ID: &str = "main-tray";
pub const MENU_OPEN_SETTINGS: &str = "tray-open-settings";
pub const MENU_TOGGLE_WALLPAPER: &str = "tray-toggle-wallpaper";
pub const MENU_QUIT: &str = "tray-quit";

/// Neutral tooltip that never reveals market or financial usage.
pub const TRAY_TOOLTIP: &str = "Desktop Scenery";

static QUITTING: AtomicBool = AtomicBool::new(false);

/// Holds the checkable wallpaper menu item so UI and tray stay in sync.
pub struct TrayState {
    wallpaper_item: CheckMenuItem<Wry>,
}

/// Returns true only after the user explicitly chooses Quit from the tray.
pub fn is_quitting() -> bool {
    QUITTING.load(Ordering::SeqCst)
}

/// Marks the app as explicitly quitting and asks Tauri to exit.
pub fn request_quit(app: &AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    app.exit(0);
}

/// Shows and focuses the settings window (hiding it on close keeps it alive in the tray).
pub fn show_settings(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// Updates the tray's "Live Wallpaper" checkmark to match the current state.
pub fn sync_wallpaper_checked(app: &AppHandle, enabled: bool) {
    if let Some(state) = app.try_state::<TrayState>() {
        if let Err(err) = state.wallpaper_item.set_checked(enabled) {
            tracing::warn!("cannot update tray wallpaper checkmark: {err}");
        }
    }
}

/// Builds the system tray icon and menu during Tauri setup.
pub fn setup(app: &AppHandle, wallpaper_enabled: bool) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, MENU_OPEN_SETTINGS, "Settings", true, None::<&str>)?;
    let wallpaper_item = CheckMenuItem::with_id(
        app,
        MENU_TOGGLE_WALLPAPER,
        "Live Wallpaper",
        true,
        wallpaper_enabled,
        None::<&str>,
    )?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &wallpaper_item, &sep, &quit_item])?;

    app.manage(TrayState { wallpaper_item });

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(TRAY_TOOLTIP)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_OPEN_SETTINGS => show_settings(app),
            MENU_TOGGLE_WALLPAPER => {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let next = !wallpaper::is_open(&handle);
                    let (switch, store) = (handle.state::<Switch>(), handle.state::<Store>());
                    if let Err(err) = wallpaper::apply_enabled(&handle, &switch, &store, next).await
                    {
                        tracing::warn!("tray wallpaper toggle failed: {err}");
                        sync_wallpaper_checked(&handle, wallpaper::is_open(&handle));
                    }
                });
            }
            MENU_QUIT => request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_settings(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_tooltip_stays_neutral() {
        let lower = TRAY_TOOLTIP.to_ascii_lowercase();
        for forbidden in ["stock", "ticker", "market", "finance", "crypto", "trade"] {
            assert!(
                !lower.contains(forbidden),
                "tray tooltip must not reveal financial purpose: {TRAY_TOOLTIP}"
            );
        }
    }

    #[test]
    fn quitting_flag_defaults_false() {
        QUITTING.store(false, Ordering::SeqCst);
        assert!(!is_quitting());
    }
}
