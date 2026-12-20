//! System tray (W10): open settings, toggle live wallpaper, and cleanly quit.
//!
//! All user-visible strings are loaded directly from `locales/*/common.json`
//! so there are no hardcoded labels and the tray follows UI language switches.

use crate::settings::Store;
use crate::wallpaper::{self, Switch};
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WebviewWindowBuilder, Wry};

pub const TRAY_ID: &str = "main-tray";
pub const MENU_OPEN_SETTINGS: &str = "tray-open-settings";
pub const MENU_TOGGLE_WALLPAPER: &str = "tray-toggle-wallpaper";
pub const MENU_QUIT: &str = "tray-quit";

const LOCALE_EN: &str = include_str!("../../../../locales/en/common.json");
const LOCALE_ZH_TW: &str = include_str!("../../../../locales/zh-TW/common.json");
const LOCALE_ZH_CN: &str = include_str!("../../../../locales/zh-CN/common.json");
const LOCALE_JA: &str = include_str!("../../../../locales/ja/common.json");
const LOCALE_KO: &str = include_str!("../../../../locales/ko/common.json");

#[derive(Debug, Clone, Default, Deserialize)]
struct TrayStrings {
    #[serde(rename = "tray.tooltip")]
    tooltip: String,
    #[serde(rename = "tray.openSettings")]
    open_settings: String,
    #[serde(rename = "tray.liveWallpaper")]
    live_wallpaper: String,
    #[serde(rename = "tray.quit")]
    quit: String,
}

static QUITTING: AtomicBool = AtomicBool::new(false);

/// Holds tray menu items so language switches and wallpaper toggles stay in sync.
pub struct TrayState {
    open_item: MenuItem<Wry>,
    wallpaper_item: CheckMenuItem<Wry>,
    quit_item: MenuItem<Wry>,
}

/// Normalizes a locale tag (e.g. `zh_TW.UTF-8`, `ja-JP`) to one of our 5 supported locales.
pub fn normalize_locale(raw: &str) -> &'static str {
    let lower = raw.trim().to_ascii_lowercase().replace('_', "-");
    if lower.starts_with("zh-tw") || lower.starts_with("zh-hk") || lower.starts_with("zh-hant") {
        "zh-TW"
    } else if lower.starts_with("zh") {
        "zh-CN"
    } else if lower.starts_with("ja") {
        "ja"
    } else if lower.starts_with("ko") {
        "ko"
    } else {
        "en"
    }
}

fn raw_locale_json(locale: &str) -> &'static str {
    match normalize_locale(locale) {
        "zh-TW" => LOCALE_ZH_TW,
        "zh-CN" => LOCALE_ZH_CN,
        "ja" => LOCALE_JA,
        "ko" => LOCALE_KO,
        _ => LOCALE_EN,
    }
}

fn load_strings(locale: &str) -> TrayStrings {
    serde_json::from_str(raw_locale_json(locale))
        .or_else(|_| serde_json::from_str(LOCALE_EN))
        .unwrap_or_default()
}

fn detect_initial_locale(saved: Option<&str>) -> &'static str {
    if let Some(loc) = saved {
        return normalize_locale(loc);
    }
    for var in ["LC_ALL", "LANG", "LANGUAGE"] {
        if let Ok(val) = std::env::var(var) {
            if !val.trim().is_empty() {
                return normalize_locale(&val);
            }
        }
    }
    "en"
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

/// Shows and focuses the settings window, creating it if it was closed.
pub fn show_settings(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    // On Windows, creating a window inside an event handler deadlocks.
    let app = app.clone();
    std::thread::spawn(move || {
        let config = app.config().app.windows.iter();
        let Some(config) = config.clone().find(|w| w.label == "settings") else {
            return;
        };
        let built = WebviewWindowBuilder::from_config(&app, config).and_then(|b| b.build());
        match built {
            Ok(win) => {
                let _ = win.set_focus();
            }
            Err(err) => tracing::warn!("cannot open the settings window: {err}"),
        }
    });
}

/// Updates the tray's "Live Wallpaper" checkmark to match the current state.
pub fn sync_wallpaper_checked(app: &AppHandle, enabled: bool) {
    if let Some(state) = app.try_state::<TrayState>() {
        if let Err(err) = state.wallpaper_item.set_checked(enabled) {
            tracing::warn!("cannot update tray wallpaper checkmark: {err}");
        }
    }
}

/// Updates all tray menu labels and tooltip to match the given locale.
pub fn apply_locale(app: &AppHandle, locale: &str) {
    let strings = load_strings(locale);
    if let Some(state) = app.try_state::<TrayState>() {
        let _ = state.open_item.set_text(&strings.open_settings);
        let _ = state.wallpaper_item.set_text(&strings.live_wallpaper);
        let _ = state.quit_item.set_text(&strings.quit);
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(&strings.tooltip));
    }
}

/// Returns the saved UI locale (`None` if not yet persisted).
#[tauri::command]
pub fn get_locale(store: State<'_, Store>) -> Option<String> {
    store
        .get()
        .locale
        .as_deref()
        .map(|l| normalize_locale(l).to_string())
}

/// Persists UI locale and synchronizes system tray menu & tooltip strings.
#[tauri::command]
pub fn set_locale(app: AppHandle, store: State<'_, Store>, locale: String) -> Result<(), String> {
    let normalized = normalize_locale(&locale).to_string();
    apply_locale(&app, &normalized);
    store.update(|s| s.locale = Some(normalized))
}

/// Builds the system tray icon and menu during Tauri setup.
pub fn setup(
    app: &AppHandle,
    wallpaper_enabled: bool,
    saved_locale: Option<&str>,
) -> tauri::Result<()> {
    let strings = load_strings(detect_initial_locale(saved_locale));
    let open_item = MenuItem::with_id(
        app,
        MENU_OPEN_SETTINGS,
        &strings.open_settings,
        true,
        None::<&str>,
    )?;
    let wallpaper_item = CheckMenuItem::with_id(
        app,
        MENU_TOGGLE_WALLPAPER,
        &strings.live_wallpaper,
        true,
        wallpaper_enabled,
        None::<&str>,
    )?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, &strings.quit, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &wallpaper_item, &sep, &quit_item])?;

    app.manage(TrayState {
        open_item,
        wallpaper_item,
        quit_item,
    });

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(&strings.tooltip)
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
    fn all_five_locales_load_non_empty_neutral_tray_strings() {
        let forbidden = [
            "stock", "ticker", "market", "finance", "crypto", "trade", "股市", "行情", "股票",
            "株式", "주식",
        ];
        for loc in ["en", "zh-TW", "zh-CN", "ja", "ko"] {
            let s = load_strings(loc);
            assert!(!s.tooltip.trim().is_empty(), "{loc} tooltip empty");
            assert!(
                !s.open_settings.trim().is_empty(),
                "{loc} open_settings empty"
            );
            assert!(
                !s.live_wallpaper.trim().is_empty(),
                "{loc} live_wallpaper empty"
            );
            assert!(!s.quit.trim().is_empty(), "{loc} quit empty");
            let lower = s.tooltip.to_ascii_lowercase();
            for word in forbidden {
                assert!(
                    !lower.contains(word),
                    "{loc} tray tooltip must stay neutral: {}",
                    s.tooltip
                );
            }
        }
    }

    #[test]
    fn normalizes_locale_tags_with_fallback_to_en() {
        assert_eq!(normalize_locale("zh-TW"), "zh-TW");
        assert_eq!(normalize_locale("zh_HK.UTF-8"), "zh-TW");
        assert_eq!(normalize_locale("zh-CN"), "zh-CN");
        assert_eq!(normalize_locale("ja_JP.UTF-8"), "ja");
        assert_eq!(normalize_locale("ko-KR"), "ko");
        assert_eq!(normalize_locale("fr-FR"), "en");
    }
}
