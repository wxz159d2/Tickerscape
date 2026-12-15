//! Windows desktop embedding via the `WorkerW` window behind the desktop icons.
//!
//! Sending the undocumented message 0x052C to `Progman` makes Explorer create a
//! `WorkerW` between the wallpaper and the icons. Before Windows 11 24H2 it is a
//! top-level window right after the one holding `SHELLDLL_DefView`; from 24H2 it
//! is a child of `Progman`. Both layouts are handled.
#![allow(unsafe_code)] // Win32 FFI; every call is checked and documented below.

use crate::{PowerState, ScreenRect, WallpaperError};
use windows::core::{w, BOOL};
use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::UI::Shell::{
    SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, FindWindowW, GetWindowLongPtrW, GetWindowRect, SendMessageTimeoutW,
    SetParent, SetWindowLongPtrW, SetWindowPos, SystemParametersInfoW, GWL_STYLE, SMTO_NORMAL,
    SPI_GETDESKWALLPAPER, SPI_SETDESKWALLPAPER, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOZORDER,
    SWP_SHOWWINDOW, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WS_BORDER, WS_CAPTION, WS_CHILD,
    WS_DLGFRAME, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
};

const SPAWN_WORKERW: u32 = 0x052C;

fn os_err(e: windows::core::Error) -> WallpaperError {
    WallpaperError::Os(e.message())
}

/// Finds (creating if needed) the `WorkerW` that sits behind the desktop icons.
fn desktop_host() -> Result<HWND, WallpaperError> {
    // SAFETY: class names are static wide strings; FindWindowW has no other inputs.
    let progman =
        unsafe { FindWindowW(w!("Progman"), None) }.map_err(|_| WallpaperError::NoDesktopHost)?;
    for (wp, lp) in [(0xD, 0x1), (0, 0)] {
        // SAFETY: plain message send with a timeout; no pointers are passed.
        unsafe {
            SendMessageTimeoutW(
                progman,
                SPAWN_WORKERW,
                WPARAM(wp),
                LPARAM(lp),
                SMTO_NORMAL,
                1000,
                None,
            );
        }
    }

    // Windows 11 24H2 and later: WorkerW is a child of Progman.
    // SAFETY: progman is a live window handle from FindWindowW.
    if let Ok(worker) = unsafe { FindWindowExW(Some(progman), None, w!("WorkerW"), None) } {
        return Ok(worker);
    }

    // Older layout: the WorkerW right after the top-level window that holds the icons.
    let mut found = HWND::default();
    // SAFETY: the callback only reads handles and writes through the LPARAM, which
    // points at `found` and outlives the EnumWindows call.
    unsafe {
        let _ = EnumWindows(Some(find_worker), LPARAM(&mut found as *mut HWND as isize));
    }
    if found.is_invalid() {
        Err(WallpaperError::NoDesktopHost)
    } else {
        Ok(found)
    }
}

unsafe extern "system" fn find_worker(top: HWND, out: LPARAM) -> BOOL {
    // SAFETY: called by EnumWindows with valid top-level handles.
    let icons = unsafe { FindWindowExW(Some(top), None, w!("SHELLDLL_DefView"), None) };
    if icons.is_ok() {
        // SAFETY: as above; `top` is a sibling hint for the search.
        if let Ok(worker) = unsafe { FindWindowExW(None, Some(top), w!("WorkerW"), None) } {
            // SAFETY: `out` is the pointer desktop_host passed in.
            unsafe { *(out.0 as *mut HWND) = worker };
            return BOOL(0);
        }
    }
    BOOL(1)
}

pub(crate) fn attach(raw_window: isize, rect: ScreenRect) -> Result<(), WallpaperError> {
    let window = HWND(raw_window as *mut core::ffi::c_void);
    let host = desktop_host()?;
    // Drop every frame style so the client area (and the web view in it) fills the
    // rect exactly; undecorated windows still keep a resize frame otherwise.
    let frame = WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_BORDER | WS_DLGFRAME | WS_SYSMENU;
    // SAFETY: window is a live handle owned by the caller; styles are plain bit flags.
    unsafe {
        let style = GetWindowLongPtrW(window, GWL_STYLE) as u32;
        let style = (style & !frame.0) | WS_CHILD.0;
        SetWindowLongPtrW(window, GWL_STYLE, style as isize);
    }
    // SAFETY: both handles are live windows; the caller owns `window`.
    unsafe { SetParent(window, Some(host)) }.map_err(os_err)?;

    // Child coordinates are relative to the host, whose origin can be negative
    // on multi-monitor setups.
    let mut host_rect = RECT::default();
    // SAFETY: host is a live window; host_rect is a valid out pointer.
    unsafe { GetWindowRect(host, &mut host_rect) }.map_err(os_err)?;
    let width = i32::try_from(rect.width).map_err(|_| WallpaperError::Os("width".into()))?;
    let height = i32::try_from(rect.height).map_err(|_| WallpaperError::Os("height".into()))?;
    // SAFETY: window is a live child of host.
    unsafe {
        SetWindowPos(
            window,
            None,
            rect.x - host_rect.left,
            rect.y - host_rect.top,
            width,
            height,
            SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
        )
    }
    .map_err(os_err)
}

pub(crate) fn refresh_desktop() -> Result<(), WallpaperError> {
    // Re-apply the current wallpaper path without writing it to the user profile.
    let mut path = [0u16; 1024];
    // SAFETY: the buffer is writable and its length in characters is passed.
    unsafe {
        SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            path.len() as u32,
            Some(path.as_mut_ptr().cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    }
    .map_err(os_err)?;
    // SAFETY: path is NUL-terminated by the previous call and lives across this one.
    unsafe {
        SystemParametersInfoW(
            SPI_SETDESKWALLPAPER,
            0,
            Some(path.as_mut_ptr().cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    }
    .map_err(os_err)
}

pub(crate) fn power_state() -> PowerState {
    // SAFETY: no inputs; returns a value.
    let fullscreen_app = match unsafe { SHQueryUserNotificationState() } {
        Ok(s) => s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE,
        Err(_) => false,
    };
    let mut status = SYSTEM_POWER_STATUS::default();
    // SAFETY: status is a valid out pointer.
    let (on_battery, battery_saver) = match unsafe { GetSystemPowerStatus(&mut status) } {
        Ok(()) => (status.ACLineStatus == 0, status.SystemStatusFlag == 1),
        Err(_) => (false, false),
    };
    PowerState {
        fullscreen_app,
        on_battery,
        battery_saver,
    }
}
