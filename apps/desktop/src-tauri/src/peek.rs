//! The decoder card (F06): a shortcut shows the real numbers for a few seconds.
//!
//! The window exists only while it is shown, so it costs nothing the rest of the
//! time. It never takes the focus, and screen sharing and recordings leave it out.

use crate::hotkey::HotkeyState;
use crate::scenery::Scenery;
use crate::settings::{SceneSource, Store};
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{
    AppHandle, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tickerscape_provider::AssetId;

const LABEL: &str = "peek";
const SHOWN_FOR: Duration = Duration::from_secs(8);
/// More would be a list to study, not a glance.
const MAX_ROWS: usize = 10;
const WIDTH: f64 = 300.0;
const ROW_HEIGHT: f64 = 34.0;
const PADDING: f64 = 20.0;
const MARGIN: f64 = 16.0;
/// The card's own color, so it does not flash white while the page loads.
const BACKGROUND: tauri::window::Color = tauri::window::Color(22, 32, 29, 255);

/// Counts openings, so an old timer never closes a newer card.
#[derive(Default)]
pub struct Peek(AtomicU64);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeekRow {
    pub asset: String,
    /// `None` until the first quote arrives.
    pub price: Option<String>,
    pub change_pct: Option<f64>,
    pub delayed: bool,
    pub closed: bool,
}

#[derive(Debug, Serialize)]
pub struct PeekCard {
    source: SceneSource,
    locale: Option<String>,
    rows: Vec<PeekRow>,
    /// Watched assets that do not fit.
    more: usize,
}

/// The numbers behind the picture. Only the card itself may ask for them.
#[tauri::command]
pub fn get_peek(scenery: State<'_, Scenery>, store: State<'_, Store>) -> PeekCard {
    let saved = store.get();
    let source = saved.scene_source();
    let assets: Vec<AssetId> = match source {
        SceneSource::Market => saved
            .watchlist
            .iter()
            .filter_map(|a| a.parse().ok())
            .collect(),
        SceneSource::Ambient => Vec::new(),
    };
    PeekCard {
        source,
        locale: saved.locale,
        more: assets.len().saturating_sub(MAX_ROWS),
        rows: scenery.peek_rows(assets.into_iter().take(MAX_ROWS)),
    }
}

/// Shows the card from the settings window, so people can try it.
#[tauri::command]
pub fn show_peek(app: AppHandle) {
    close(&app);
    show(&app);
}

/// The shortcut: opens the card, or closes it early.
pub fn toggle(app: &AppHandle) {
    if app.get_webview_window(LABEL).is_some() {
        close(app);
    } else {
        show(app);
    }
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        if let Err(err) = window.destroy() {
            tracing::warn!("cannot close the card: {err}");
        }
    }
}

fn show(app: &AppHandle) {
    // The still picture means someone is near: no numbers then.
    if app.state::<HotkeyState>().is_frozen() {
        return;
    }
    let turn = app.state::<Peek>().0.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    // On Windows, creating a window inside an event handler deadlocks.
    std::thread::spawn(move || {
        // A card that was just closed may still hold the label for a moment.
        for _ in 0..20 {
            if app.get_webview_window(LABEL).is_none() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        if let Err(err) = open(&app) {
            tracing::warn!("cannot show the card: {err}");
            return;
        }
        std::thread::sleep(SHOWN_FOR);
        if app.state::<Peek>().0.load(Ordering::SeqCst) == turn {
            close(&app);
        }
    });
}

fn height(rows: usize, more: bool) -> f64 {
    PADDING + ROW_HEIGHT * (rows.clamp(1, MAX_ROWS) + usize::from(more)) as f64
}

fn open(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let saved = app.state::<Store>().get();
    let count = match saved.scene_source() {
        SceneSource::Market => saved.watchlist.len(),
        SceneSource::Ambient => 0,
    };
    let height = height(count, count > MAX_ROWS);
    // The screen the user is looking at is the one with the pointer.
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or(app.primary_monitor()?);
    let corner = monitor.map(|m| {
        let (area, scale) = (m.work_area(), m.scale_factor());
        let x = area.position.x + area.size.width as i32 - ((WIDTH + MARGIN) * scale) as i32;
        let y = area.position.y + area.size.height as i32 - ((height + MARGIN) * scale) as i32;
        (PhysicalPosition::new(x, y), scale)
    });
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("peek.html".into()))
        .title("Desktop Scenery")
        .inner_size(WIDTH, height)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        // Built visible: showing a hidden window later would take the focus.
        .focused(false)
        .focusable(false)
        .content_protected(true)
        .background_color(BACKGROUND);
    if let Some((corner, scale)) = corner {
        let at = corner.to_logical::<f64>(scale);
        builder = builder.position(at.x, at.y);
    }
    let window = builder.build()?;
    // Exact pixels, also when the screens use different scales.
    if let Some((corner, _)) = corner {
        window.set_position(corner)?;
    }
    Ok(window)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_card_fits_its_rows() {
        assert_eq!(height(0, false), height(1, false));
        assert_eq!(height(3, false), PADDING + 3.0 * ROW_HEIGHT);
        assert_eq!(height(40, true), PADDING + 11.0 * ROW_HEIGHT);
    }
}
