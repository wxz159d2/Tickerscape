//! Wallpaper windows (W01): one borderless window per monitor, placed behind
//! the desktop icons, plus a watcher that tells the UI when to pause (F08).
//!
//! Until the settings UI can switch it on (W09), wallpaper mode is opt-in with
//! the environment variable `TICKERSCAPE_WALLPAPER=1`, so development runs do
//! not take over the desktop.

use std::time::Duration;
use tauri::{AppHandle, Emitter, WebviewUrl, WebviewWindowBuilder};
use tickerscape_wallpaper::{attach, power_state, refresh_desktop, ScreenRect};

pub const PAUSE_EVENT: &str = "wallpaper://pause";

pub fn setup(app: &AppHandle) {
    start_power_watch(app.clone());
    if std::env::var("TICKERSCAPE_WALLPAPER").as_deref() != Ok("1") {
        return;
    }
    let monitors = match app.available_monitors() {
        Ok(m) => m,
        Err(err) => {
            tracing::warn!("cannot list monitors: {err}");
            return;
        }
    };
    for (i, monitor) in monitors.iter().enumerate() {
        let pos = monitor.position();
        let size = monitor.size();
        let rect = ScreenRect {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        };
        if let Err(err) = open_on(app, i, rect) {
            tracing::warn!("wallpaper window {i} failed: {err}");
        }
    }
}

fn open_on(app: &AppHandle, index: usize, rect: ScreenRect) -> Result<(), String> {
    let window = WebviewWindowBuilder::new(
        app,
        format!("wallpaper-{index}"),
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
    raw_handle(&window).and_then(|hwnd| attach(hwnd, rect).map_err(|e| e.to_string()))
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

pub fn teardown() {
    if let Err(err) = refresh_desktop() {
        tracing::warn!("desktop refresh failed: {err}");
    }
}
