//! macOS and others: not implemented yet. macOS needs a borderless window at
//! the desktop window level (kCGDesktopWindowLevel); tracked in W01 / S05.

use crate::{PowerState, ScreenRect, WallpaperError};

pub(crate) fn attach(_raw_window: isize, _rect: ScreenRect) -> Result<(), WallpaperError> {
    Err(WallpaperError::Unsupported)
}

pub(crate) fn refresh_desktop() -> Result<(), WallpaperError> {
    Ok(())
}

pub(crate) fn covered(raw_windows: &[isize]) -> Vec<bool> {
    vec![false; raw_windows.len()]
}

pub(crate) fn power_state() -> PowerState {
    PowerState::default()
}
