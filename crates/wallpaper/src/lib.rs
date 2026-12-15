//! Wallpaper hosting (W01). Puts an ordinary app window behind the desktop
//! icons and reports when rendering should pause.
//!
//! Windows: the window is re-parented into the desktop's `WorkerW` layer.
//! macOS: not implemented yet (no Mac available; see task S05).

use serde::Serialize;

mod platform;

/// A rectangle in physical screen pixels (virtual-desktop coordinates).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ScreenRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Reasons to slow down or stop rendering (design doc F08).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerState {
    /// A full-screen app, game or presentation is in front.
    pub fullscreen_app: bool,
    pub on_battery: bool,
    pub battery_saver: bool,
}

impl PowerState {
    /// Why the wallpaper should pause, if it should.
    pub fn pause_reason(&self) -> Option<PauseReason> {
        if self.fullscreen_app {
            Some(PauseReason::FullscreenApp)
        } else if self.battery_saver {
            Some(PauseReason::BatterySaver)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PauseReason {
    FullscreenApp,
    BatterySaver,
}

#[derive(Debug, thiserror::Error)]
pub enum WallpaperError {
    #[error("desktop icon layer not found")]
    NoDesktopHost,
    #[error("operating system call failed: {0}")]
    Os(String),
    #[error("wallpaper mode is not supported on this platform yet")]
    Unsupported,
}

/// Puts the window (raw `HWND` on Windows) behind the desktop icons, covering `rect`.
pub fn attach(raw_window: isize, rect: ScreenRect) -> Result<(), WallpaperError> {
    platform::attach(raw_window, rect)
}

/// Repaints the normal desktop wallpaper. Call after closing wallpaper windows,
/// otherwise the last frame can stay visible until the next repaint.
pub fn refresh_desktop() -> Result<(), WallpaperError> {
    platform::refresh_desktop()
}

/// Current power and full-screen state. Unknown parts read as "no reason to pause".
pub fn power_state() -> PowerState {
    platform::power_state()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pause_reasons() {
        let mut s = PowerState::default();
        assert_eq!(s.pause_reason(), None);
        s.on_battery = true;
        assert_eq!(s.pause_reason(), None);
        s.battery_saver = true;
        assert_eq!(s.pause_reason(), Some(PauseReason::BatterySaver));
        s.fullscreen_app = true;
        assert_eq!(s.pause_reason(), Some(PauseReason::FullscreenApp));
    }

    #[test]
    fn power_state_does_not_panic() {
        let _ = power_state();
    }
}
