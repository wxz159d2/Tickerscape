//! Wallpaper windows (W01): one borderless window per monitor, placed behind
//! the desktop icons, plus a watcher that tells the UI when to pause (F08).
//!
//! The settings UI switches it with `set_wallpaper_enabled`; the choice is saved.
//! `TICKERSCAPE_WALLPAPER=1` forces it on for one run, for development.

use crate::settings::Store;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tickerscape_wallpaper::{attach, power_state, refresh_desktop, ScreenRect};
use tokio::sync::Mutex;

pub const PAUSE_EVENT: &str = "wallpaper://pause";
pub const ENABLED_EVENT: &str = "wallpaper://enabled";
const LABEL_PREFIX: &str = "wallpaper-";

/// Held while windows open or close, so two quick clicks cannot overlap.
#[derive(Default)]
pub struct Switch(Mutex<()>);

pub fn setup(app: &AppHandle, enabled: bool) {
    start_power_watch(app.clone());
    if enabled || std::env::var("TICKERSCAPE_WALLPAPER").as_deref() == Ok("1") {
        if let Err(err) = open(app) {
            tracing::warn!("cannot start the wallpaper: {err}");
        }
    }
}

/// Shows or removes the live wallpaper on every monitor and remembers the choice.
/// Async on purpose: creating windows in a sync command deadlocks on Windows.
#[tauri::command]
pub async fn set_wallpaper_enabled(
    app: AppHandle,
    switch: State<'_, Switch>,
    store: State<'_, Store>,
    enabled: bool,
) -> Result<(), String> {
    apply_enabled(&app, &switch, &store, enabled).await
}

/// Shared implementation used by both the IPC command and the system tray toggle.
pub async fn apply_enabled(
    app: &AppHandle,
    switch: &Switch,
    store: &Store,
    enabled: bool,
) -> Result<(), String> {
    let _one_at_a_time = switch.0.lock().await;
    if enabled != is_open(app) {
        if enabled {
            open(app)?;
        } else {
            close(app).await;
        }
    }
    let res = store.update(|s| s.wallpaper_enabled = enabled);
    let actual = is_open(app);
    crate::tray::sync_wallpaper_checked(app, actual);
    let _ = app.emit(ENABLED_EVENT, serde_json::json!({ "enabled": actual }));
    res
}

/// Destroys all wallpaper windows synchronously during app exit so none linger.
pub fn close_all_sync(app: &AppHandle) {
    for window in windows(app) {
        if let Err(err) = window.destroy() {
            tracing::warn!("cannot close {}: {err}", window.label());
        }
    }
}

fn windows(app: &AppHandle) -> Vec<WebviewWindow> {
    let all = app.webview_windows().into_iter();
    all.filter(|(label, _)| label.starts_with(LABEL_PREFIX))
        .map(|(_, window)| window)
        .collect()
}

pub fn is_open(app: &AppHandle) -> bool {
    !windows(app).is_empty()
}

/// Opens one window per monitor. Fails only if no monitor could show one.
fn open(app: &AppHandle) -> Result<(), String> {
    if !cfg!(target_os = "windows") {
        return Err("unsupported_platform".into());
    }
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let mut last_error = "no monitor found".to_string();
    let mut opened = 0;
    for (i, monitor) in monitors.iter().enumerate() {
        let pos = monitor.position();
        let size = monitor.size();
        let rect = ScreenRect {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };
        match open_on(app, i, rect) {
            Ok(()) => opened += 1,
            Err(err) => {
                tracing::warn!("wallpaper window {i} failed: {err}");
                last_error = err;
            }
        }
    }
    if opened == 0 {
        return Err(last_error);
    }
    Ok(())
}

/// Closes the windows and waits until they are gone, so they can open again.
async fn close(app: &AppHandle) {
    for window in windows(app) {
        if let Err(err) = window.destroy() {
            tracing::warn!("cannot close {}: {err}", window.label());
        }
    }
    for _ in 0..40 {
        if !is_open(app) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    teardown();
}

fn open_on(app: &AppHandle, index: usize, rect: ScreenRect) -> Result<(), String> {
    let window = WebviewWindowBuilder::new(
        app,
        format!("{LABEL_PREFIX}{index}"),
        WebviewUrl::App("wallpaper.html".into()),
    )
    .title("Desktop Scenery")
    .decorations(false)
    .shadow(false)
    .skip_taskbar(true)
    .resizable(false)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    let attached =
        raw_handle(&window).and_then(|hwnd| attach(hwnd, rect).map_err(|e| e.to_string()));
    if attached.is_err() {
        // Never leave a window behind that is not part of the desktop.
        let _ = window.destroy();
    }
    attached
}

#[cfg(target_os = "windows")]
fn raw_handle(window: &tauri::WebviewWindow) -> Result<isize, String> {
    window
        .hwnd()
        .map(|h| h.0 as isize)
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "windows"))]
fn raw_handle(_window: &tauri::WebviewWindow) -> Result<isize, String> {
    Err("wallpaper mode is not supported on this platform yet".into())
}

/// Emits `wallpaper://pause` whenever the pause reason changes.
fn start_power_watch(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last = None;
        loop {
            let reason = power_state().pause_reason();
            if reason != last {
                if let Err(err) = app.emit(PAUSE_EVENT, reason) {
                    tracing::warn!("cannot emit {PAUSE_EVENT}: {err}");
                }
                last = reason;
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}

/// Brings the normal wallpaper back.
pub fn teardown() {
    if let Err(err) = refresh_desktop() {
        tracing::warn!("desktop refresh failed: {err}");
    }
}
