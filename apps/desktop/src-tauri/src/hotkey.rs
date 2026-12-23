//! Global shortcuts (W10) powered by `tauri-plugin-global-shortcut` (ADR 0018).
//!
//! Pressing the registered shortcut atomically toggles freeze state and emits
//! `app://freeze` to all windows (wallpapers + settings) immediately (<100ms).
//! A second shortcut shows the decoder card, see [`crate::peek`].

use crate::settings::{Settings, Store};
use serde::Serialize;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};

pub const FREEZE_EVENT: &str = "app://freeze";
pub const DEFAULT_ACCELERATOR: &str = "Ctrl+Alt+Shift+F9";
pub const DEFAULT_PEEK_ACCELERATOR: &str = "Ctrl+Alt+Shift+F10";

/// What a global shortcut does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Freeze,
    Peek,
}

impl Action {
    const ALL: [Self; 2] = [Self::Freeze, Self::Peek];

    fn default_accelerator(self) -> &'static str {
        match self {
            Self::Freeze => DEFAULT_ACCELERATOR,
            Self::Peek => DEFAULT_PEEK_ACCELERATOR,
        }
    }

    fn saved(self, settings: &mut Settings) -> &mut Option<String> {
        match self {
            Self::Freeze => &mut settings.boss_hotkey,
            Self::Peek => &mut settings.peek_hotkey,
        }
    }
}

pub const ERR_INVALID_HOTKEY: &str = "invalid_hotkey";
pub const ERR_HOTKEY_CONFLICT: &str = "hotkey_conflict";
pub const ERR_HOTKEY_UNAVAILABLE: &str = "hotkey_unavailable";

#[derive(Clone, Serialize)]
pub struct FreezePayload {
    pub on: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BossHotkeyState {
    pub accelerator: Option<String>,
    pub frozen: bool,
    pub conflict: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PeekHotkeyState {
    pub accelerator: Option<String>,
    pub conflict: bool,
}

#[derive(Default)]
struct ActiveHotkey {
    accelerator: Option<String>,
    registered: Option<Shortcut>,
    conflict: bool,
    suspended: bool,
}

/// Shared freeze + global shortcut state managed by Tauri.
#[derive(Default)]
pub struct HotkeyState {
    frozen: AtomicBool,
    freeze: Mutex<ActiveHotkey>,
    peek: Mutex<ActiveHotkey>,
}

impl HotkeyState {
    fn active(&self, action: Action) -> MutexGuard<'_, ActiveHotkey> {
        let active = match action {
            Action::Freeze => &self.freeze,
            Action::Peek => &self.peek,
        };
        active.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn is_frozen(&self) -> bool {
        self.frozen.load(Ordering::SeqCst)
    }

    pub fn set_frozen(&self, on: bool) -> bool {
        self.frozen.store(on, Ordering::SeqCst);
        on
    }

    pub fn toggle_frozen(&self) -> bool {
        let prev = self.frozen.fetch_xor(true, Ordering::SeqCst);
        !prev
    }

    pub fn snapshot(&self) -> BossHotkeyState {
        let active = self.active(Action::Freeze);
        BossHotkeyState {
            accelerator: active.accelerator.clone(),
            frozen: self.is_frozen(),
            conflict: active.conflict,
        }
    }
}

/// Resolves the effective accelerator from a saved setting.
/// `None` uses the default shortcut; `Some("")` disables the global shortcut.
pub fn effective_accelerator<'a>(saved: Option<&'a str>, default: &'a str) -> Option<&'a str> {
    match saved {
        None => Some(default),
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        }
    }
}

fn is_function_key(code: Code) -> bool {
    matches!(
        code,
        Code::F1
            | Code::F2
            | Code::F3
            | Code::F4
            | Code::F5
            | Code::F6
            | Code::F7
            | Code::F8
            | Code::F9
            | Code::F10
            | Code::F11
            | Code::F12
            | Code::F13
            | Code::F14
            | Code::F15
            | Code::F16
            | Code::F17
            | Code::F18
            | Code::F19
            | Code::F20
            | Code::F21
            | Code::F22
            | Code::F23
            | Code::F24
    )
}

/// Parses and validates an accelerator string.
/// Rejects bare non-function keys (e.g. `"A"`) so users cannot hijack normal typing.
pub fn parse_accelerator(raw: &str) -> Result<Shortcut, &'static str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ERR_INVALID_HOTKEY);
    }
    let shortcut = Shortcut::from_str(trimmed).map_err(|_| ERR_INVALID_HOTKEY)?;
    if shortcut.mods.is_empty() && !is_function_key(shortcut.key) {
        return Err(ERR_INVALID_HOTKEY);
    }
    Ok(shortcut)
}

fn classify_register_error(err: &tauri_plugin_global_shortcut::Error) -> &'static str {
    let msg = err.to_string().to_ascii_lowercase();
    if msg.contains("already")
        || msg.contains("conflict")
        || msg.contains("register")
        || msg.contains("hot key")
        || msg.contains("hotkey")
    {
        ERR_HOTKEY_CONFLICT
    } else {
        ERR_HOTKEY_UNAVAILABLE
    }
}

fn emit_freeze(app: &AppHandle, on: bool) {
    if on {
        crate::peek::close(app);
    }
    if let Err(err) = app.emit(FREEZE_EVENT, FreezePayload { on }) {
        tracing::warn!("cannot emit {FREEZE_EVENT}: {err}");
    }
}

/// Builds the Tauri global-shortcut plugin with an immediate press handler.
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            let Some(state) = app.try_state::<HotkeyState>() else {
                return;
            };
            let pressed = |a: &Action| state.active(*a).registered == Some(*shortcut);
            match Action::ALL.into_iter().find(pressed) {
                Some(Action::Freeze) => {
                    let next = state.toggle_frozen();
                    emit_freeze(app, next);
                }
                Some(Action::Peek) => crate::peek::toggle(app),
                None => {}
            }
        })
        .build()
}

/// Registers the saved (or default) global shortcuts during app startup.
/// A conflict with another app is recorded in state instead of failing startup.
pub fn setup(app: &AppHandle, mut saved: Settings) {
    let state = app.state::<HotkeyState>();
    for action in Action::ALL {
        let saved = action.saved(&mut saved).as_deref();
        let Some(acc) = effective_accelerator(saved, action.default_accelerator()) else {
            continue;
        };
        if parse_accelerator(acc).is_err() {
            tracing::warn!("ignoring invalid saved shortcut '{acc}'");
            continue;
        }
        let mut active = state.active(action);
        active.accelerator = Some(acc.to_string());
        register_active(app, &mut active);
    }
}

/// Registers `active.accelerator` and records whether that worked.
fn register_active(app: &AppHandle, active: &mut ActiveHotkey) {
    let Some(shortcut) = active
        .accelerator
        .as_deref()
        .and_then(|a| parse_accelerator(a).ok())
    else {
        return;
    };
    match app.global_shortcut().register(shortcut) {
        Ok(()) => {
            active.registered = Some(shortcut);
            active.conflict = false;
        }
        Err(err) => {
            tracing::warn!("global shortcut registration failed: {err}");
            active.registered = None;
            active.conflict = true;
        }
    }
}

/// Unregisters all shortcuts cleanly when the application exits.
pub fn teardown(app: &AppHandle) {
    if let Err(err) = app.global_shortcut().unregister_all() {
        tracing::debug!("failed to unregister global shortcuts on exit: {err}");
    }
}

#[tauri::command]
pub fn get_boss_hotkey(state: State<'_, HotkeyState>) -> BossHotkeyState {
    state.snapshot()
}

#[tauri::command]
pub fn set_boss_hotkey(
    app: AppHandle,
    state: State<'_, HotkeyState>,
    store: State<'_, Store>,
    accelerator: String,
) -> Result<(), String> {
    set_hotkey(&app, &state, &store, Action::Freeze, &accelerator)
}

#[tauri::command]
pub fn get_peek_hotkey(state: State<'_, HotkeyState>) -> PeekHotkeyState {
    let active = state.active(Action::Peek);
    PeekHotkeyState {
        accelerator: active.accelerator.clone(),
        conflict: active.conflict,
    }
}

#[tauri::command]
pub fn set_peek_hotkey(
    app: AppHandle,
    state: State<'_, HotkeyState>,
    store: State<'_, Store>,
    accelerator: String,
) -> Result<(), String> {
    set_hotkey(&app, &state, &store, Action::Peek, &accelerator)
}

fn set_hotkey(
    app: &AppHandle,
    state: &HotkeyState,
    store: &Store,
    action: Action,
    accelerator: &str,
) -> Result<(), String> {
    let trimmed = accelerator.trim();
    if trimmed.is_empty() {
        let mut active = state.active(action);
        if let Some(prev) = active.registered.take() {
            let _ = app.global_shortcut().unregister(prev);
        }
        active.accelerator = None;
        active.conflict = false;
        active.suspended = false;
        drop(active);
        return store.update(|s| *action.saved(s) = Some(String::new()));
    }

    let next_shortcut = parse_accelerator(trimmed).map_err(str::to_string)?;
    let mut active = state.active(action);
    if active.registered == Some(next_shortcut) && !active.suspended {
        active.accelerator = Some(trimmed.to_string());
        active.conflict = false;
        drop(active);
        return store.update(|s| *action.saved(s) = Some(trimmed.to_string()));
    }

    if let Err(err) = app.global_shortcut().register(next_shortcut) {
        tracing::warn!("cannot register shortcut '{trimmed}': {err}");
        return Err(classify_register_error(&err).to_string());
    }

    if let Some(prev) = active.registered.replace(next_shortcut) {
        if prev != next_shortcut {
            let _ = app.global_shortcut().unregister(prev);
        }
    }
    active.accelerator = Some(trimmed.to_string());
    active.conflict = false;
    active.suspended = false;
    drop(active);

    store.update(|s| *action.saved(s) = Some(trimmed.to_string()))
}

/// Temporarily unregisters/re-registers both global shortcuts while the UI is
/// recording a new key combination, so pressing a current one is not intercepted.
#[tauri::command]
pub fn set_boss_hotkey_suspended(
    app: AppHandle,
    state: State<'_, HotkeyState>,
    suspended: bool,
) -> Result<(), String> {
    for action in Action::ALL {
        let mut active = state.active(action);
        if active.suspended == suspended {
            continue;
        }
        active.suspended = suspended;
        if !suspended {
            register_active(&app, &mut active);
        } else if let Some(prev) = active.registered.take() {
            let _ = app.global_shortcut().unregister(prev);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn set_freeze(app: AppHandle, state: State<'_, HotkeyState>, on: bool) {
    let next = state.set_frozen(on);
    emit_freeze(&app, next);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_default_custom_and_disabled_accelerators() {
        assert_eq!(
            effective_accelerator(None, DEFAULT_ACCELERATOR),
            Some(DEFAULT_ACCELERATOR)
        );
        assert_eq!(effective_accelerator(Some(""), DEFAULT_ACCELERATOR), None);
        assert_eq!(
            effective_accelerator(Some("   "), DEFAULT_ACCELERATOR),
            None
        );
        assert_eq!(
            effective_accelerator(Some("  Alt+Shift+P  "), DEFAULT_ACCELERATOR),
            Some("Alt+Shift+P")
        );
    }

    #[test]
    fn parses_valid_shortcuts_and_rejects_bare_keys() {
        assert!(parse_accelerator(DEFAULT_ACCELERATOR).is_ok());
        assert!(parse_accelerator(DEFAULT_PEEK_ACCELERATOR).is_ok());
        assert!(parse_accelerator("Alt+Shift+X").is_ok());
        assert!(parse_accelerator("CommandOrControl+Shift+L").is_ok());
        assert!(parse_accelerator("F9").is_ok());

        assert_eq!(parse_accelerator(""), Err(ERR_INVALID_HOTKEY));
        assert_eq!(parse_accelerator("A"), Err(ERR_INVALID_HOTKEY));
        assert_eq!(parse_accelerator("NotAKey+Z"), Err(ERR_INVALID_HOTKEY));
    }

    #[test]
    fn freeze_state_toggles_atomically_and_reflects_in_snapshot() {
        let state = HotkeyState::default();
        assert!(!state.is_frozen());
        assert!(state.toggle_frozen());
        assert!(state.snapshot().frozen);
        assert!(!state.toggle_frozen());
        assert!(!state.snapshot().frozen);
        assert!(state.set_frozen(true));
        assert!(state.is_frozen());
    }

    #[test]
    fn settings_persists_boss_hotkey_across_restart() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path());
        assert_eq!(store.get().boss_hotkey, None);

        store
            .update(|s| s.boss_hotkey = Some("Alt+Shift+F9".into()))
            .unwrap();
        assert_eq!(
            Store::open(dir.path()).get().boss_hotkey.as_deref(),
            Some("Alt+Shift+F9")
        );

        store
            .update(|s| s.boss_hotkey = Some(String::new()))
            .unwrap();
        assert_eq!(
            effective_accelerator(
                Store::open(dir.path()).get().boss_hotkey.as_deref(),
                DEFAULT_ACCELERATOR
            ),
            None
        );
    }
}
