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
    /// The session is locked, so nobody can see the desktop.
    pub locked: bool,
}

impl PowerState {
    /// Why a wallpaper window should pause, if it should. `covered` says whether
    /// other windows hide it completely, see [`covered`].
    pub fn pause_reason(&self, covered: bool) -> Option<PauseReason> {
        if self.locked {
            Some(PauseReason::Locked)
        } else if self.fullscreen_app {
            Some(PauseReason::FullscreenApp)
        } else if covered {
            Some(PauseReason::Covered)
        } else if self.battery_saver {
            Some(PauseReason::BatterySaver)
        } else if self.on_battery {
            Some(PauseReason::OnBattery)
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
    OnBattery,
    Covered,
    Locked,
}

impl PauseReason {
    /// Whether drawing stops, as opposed to only getting slower.
    pub fn stops(self) -> bool {
        !matches!(self, Self::BatterySaver | Self::OnBattery)
    }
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

/// Whether each wallpaper window (raw `HWND` on Windows) is completely hidden
/// behind other windows, such as a maximized one or two placed side by side.
/// Windows that may be see-through do not count. Unknown reads as "visible".
pub fn covered(raw_windows: &[isize]) -> Vec<bool> {
    platform::covered(raw_windows)
}

/// Edges of a rectangle in screen pixels; `right` and `bottom` are exclusive.
#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Area {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[cfg_attr(not(any(test, target_os = "windows")), allow(dead_code))]
impl Area {
    fn is_empty(&self) -> bool {
        self.left >= self.right || self.top >= self.bottom
    }

    /// Adds the parts of `self` that `other` does not hide.
    fn subtract(&self, other: &Area, out: &mut Vec<Area>) {
        let hit = Area {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.min(other.right),
            bottom: self.bottom.min(other.bottom),
        };
        if hit.is_empty() {
            out.push(*self);
            return;
        }
        #[rustfmt::skip]
        let parts = [
            Area { bottom: hit.top, ..*self },
            Area { top: hit.bottom, ..*self },
            Area { top: hit.top, bottom: hit.bottom, right: hit.left, ..*self },
            Area { top: hit.top, bottom: hit.bottom, left: hit.right, ..*self },
        ];
        out.extend(parts.into_iter().filter(|part| !part.is_empty()));
    }

    fn is_covered_by(self, others: &[Area]) -> bool {
        let mut visible = vec![self];
        for other in others {
            let mut rest = Vec::new();
            for part in &visible {
                part.subtract(other, &mut rest);
            }
            if rest.is_empty() {
                return true;
            }
            visible = rest;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(left: i32, top: i32, right: i32, bottom: i32) -> Area {
        Area {
            left,
            top,
            right,
            bottom,
        }
    }

    #[test]
    fn covered_by_one_window_or_by_several_together() {
        let screen = area(-1920, 0, 0, 1040);
        assert!(!screen.is_covered_by(&[]));
        assert!(screen.is_covered_by(&[area(-1920, 0, 0, 1040)]));
        assert!(screen.is_covered_by(&[area(-1920, 0, -900, 1040), area(-960, 0, 0, 1080)]));
        assert!(!screen.is_covered_by(&[area(-1920, 0, -960, 1040), area(-959, 0, 0, 1040)]));
        assert!(!screen.is_covered_by(&[area(0, 0, 1920, 1040)]));
        // A hole in the middle of four windows keeps the desktop visible.
        assert!(!area(0, 0, 30, 30).is_covered_by(&[
            area(0, 0, 30, 10),
            area(0, 20, 30, 30),
            area(0, 0, 10, 30),
            area(20, 0, 30, 30),
        ]));
    }

    #[test]
    fn pause_reasons() {
        let mut s = PowerState::default();
        assert_eq!(s.pause_reason(false), None);
        assert_eq!(s.pause_reason(true), Some(PauseReason::Covered));
        s.on_battery = true;
        assert_eq!(s.pause_reason(false), Some(PauseReason::OnBattery));
        s.battery_saver = true;
        assert_eq!(s.pause_reason(false), Some(PauseReason::BatterySaver));
        // Covered stops drawing completely, so it wins over drawing slowly.
        assert_eq!(s.pause_reason(true), Some(PauseReason::Covered));
        s.fullscreen_app = true;
        assert_eq!(s.pause_reason(true), Some(PauseReason::FullscreenApp));
        s.locked = true;
        assert_eq!(s.pause_reason(true), Some(PauseReason::Locked));
    }

    #[test]
    fn power_state_does_not_panic() {
        let _ = power_state();
        assert_eq!(covered(&[0]), vec![false]);
    }
}
