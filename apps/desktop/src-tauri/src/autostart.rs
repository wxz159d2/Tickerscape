//! Starts the app when the user signs in (W25), only after the user turns it on.
//!
//! Windows: a value under the user's own `Run` key. macOS: a LaunchAgent file.
//! Neither needs administrator rights. The app starts with [`BACKGROUND_ARG`],
//! so only the wallpaper and the tray icon appear, not the settings window.

use std::path::Path;
use tauri::AppHandle;

/// Start without opening the settings window.
pub const BACKGROUND_ARG: &str = "--background";

/// Test runs with their own settings folder leave the real entry alone.
fn entry_name() -> &'static str {
    match std::env::var_os("TICKERSCAPE_CONFIG_DIR") {
        Some(_) => "Tickerscape (development)",
        None => "Tickerscape",
    }
}

fn this_program() -> Result<std::path::PathBuf, String> {
    std::env::current_exe().map_err(|e| e.to_string())
}

/// Whether the app starts at sign-in, as the system sees it.
#[tauri::command]
pub fn get_autostart(app: AppHandle) -> bool {
    platform::is_enabled(&app)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    if enabled {
        platform::enable(&app, &this_program()?)
    } else {
        platform::disable(&app)
    }
}

/// Points an existing entry at this copy, after an update or a moved folder.
pub fn refresh(app: &AppHandle) {
    let result = this_program().and_then(|exe| platform::refresh(app, &exe));
    if let Err(err) = result {
        tracing::warn!("cannot refresh the sign-in entry: {err}");
    }
}

#[cfg(target_os = "windows")]
mod platform {
    // Registry calls have no safe wrapper in the `windows` crate this project already uses.
    #![allow(unsafe_code)]

    use super::{entry_name, AppHandle, Path, BACKGROUND_ARG};
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, WIN32_ERROR};
    use windows::Win32::System::Registry::{
        RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_ROUTINE_FLAGS,
        REG_SZ, RRF_RT_REG_BINARY, RRF_RT_REG_SZ,
    };

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    /// Where Task Manager and Settings note that the user switched an entry off.
    const APPROVED: &str =
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    pub fn is_enabled(_app: &AppHandle) -> bool {
        read_text(RUN, entry_name()).is_some() && !switched_off(APPROVED, entry_name())
    }

    pub fn enable(_app: &AppHandle, exe: &Path) -> Result<(), String> {
        write_text(RUN, entry_name(), &command(exe))?;
        delete(APPROVED, entry_name())
    }

    pub fn disable(_app: &AppHandle) -> Result<(), String> {
        delete(RUN, entry_name())
    }

    pub fn refresh(_app: &AppHandle, exe: &Path) -> Result<(), String> {
        match read_text(RUN, entry_name()) {
            Some(saved) if saved != command(exe) => write_text(RUN, entry_name(), &command(exe)),
            _ => Ok(()),
        }
    }

    fn command(exe: &Path) -> String {
        format!("\"{}\" {BACKGROUND_ARG}", exe.display())
    }

    fn check(code: WIN32_ERROR) -> Result<(), String> {
        if code == ERROR_SUCCESS || code == ERROR_FILE_NOT_FOUND {
            Ok(())
        } else {
            Err(code.to_hresult().message())
        }
    }

    fn read(key: &str, name: &str, kind: REG_ROUTINE_FLAGS) -> Option<Vec<u8>> {
        let (key, name) = (HSTRING::from(key), HSTRING::from(name));
        let mut data = vec![0u8; 4096];
        let mut size = data.len() as u32;
        // SAFETY: `data` is writable for `size` bytes, and both strings outlive the call.
        let code = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &key,
                &name,
                kind,
                None,
                Some(data.as_mut_ptr().cast()),
                Some(&mut size),
            )
        };
        data.truncate(size as usize);
        (code == ERROR_SUCCESS).then_some(data)
    }

    pub(super) fn read_text(key: &str, name: &str) -> Option<String> {
        let units: Vec<u16> = read(key, name, RRF_RT_REG_SZ)?
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| u16::from_le_bytes(*b))
            .take_while(|u| *u != 0)
            .collect();
        String::from_utf16(&units).ok()
    }

    /// The first byte is odd when the user switched the entry off.
    pub(super) fn switched_off(key: &str, name: &str) -> bool {
        read(key, name, RRF_RT_REG_BINARY).is_some_and(|d| d.first().is_some_and(|b| b % 2 == 1))
    }

    pub(super) fn write_text(key: &str, name: &str, text: &str) -> Result<(), String> {
        let units: Vec<u16> = text.encode_utf16().chain([0]).collect();
        let (key, name) = (HSTRING::from(key), HSTRING::from(name));
        // SAFETY: the data pointer is valid for the length given in bytes.
        check(unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                &key,
                &name,
                REG_SZ.0,
                Some(units.as_ptr().cast()),
                (units.len() * 2) as u32,
            )
        })
    }

    pub(super) fn delete(key: &str, name: &str) -> Result<(), String> {
        let (key, name) = (HSTRING::from(key), HSTRING::from(name));
        // SAFETY: both strings outlive the call.
        check(unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &key, &name) })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows::Win32::System::Registry::{RegDeleteKeyW, REG_BINARY};

        #[test]
        fn entries_are_written_read_and_removed() {
            // Never the real Run key.
            let key = format!(r"Software\TickerscapeTest{}", std::process::id());
            assert_eq!(read_text(&key, "a"), None);
            assert!(delete(&key, "a").is_ok(), "removing nothing is fine");

            let text = command(Path::new(r"C:\使用者\My Apps\Tickerscape.exe"));
            assert_eq!(text, r#""C:\使用者\My Apps\Tickerscape.exe" --background"#);
            write_text(&key, "a", &text).unwrap();
            assert_eq!(read_text(&key, "a"), Some(text));

            assert!(!switched_off(&key, "b"));
            for (first, off) in [(2u8, false), (3, true)] {
                let data = [first, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
                let (k, n) = (HSTRING::from(&key), HSTRING::from("b"));
                // SAFETY: `data` is valid for its length.
                let code = unsafe {
                    RegSetKeyValueW(
                        HKEY_CURRENT_USER,
                        &k,
                        &n,
                        REG_BINARY.0,
                        Some(data.as_ptr().cast()),
                        data.len() as u32,
                    )
                };
                check(code).unwrap();
                assert_eq!(switched_off(&key, "b"), off);
            }

            delete(&key, "a").unwrap();
            assert_eq!(read_text(&key, "a"), None);
            // SAFETY: the string outlives the call.
            check(unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, &HSTRING::from(&key)) }).unwrap();
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{agent, entry_name, AppHandle, Path};
    use std::path::PathBuf;
    use tauri::Manager;

    fn file(app: &AppHandle) -> Result<PathBuf, String> {
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        let label = label(app);
        Ok(home.join(format!("Library/LaunchAgents/{label}.plist")))
    }

    fn label(app: &AppHandle) -> String {
        let id = &app.config().identifier;
        if entry_name() == "Tickerscape" {
            id.clone()
        } else {
            format!("{id}.development")
        }
    }

    pub fn is_enabled(app: &AppHandle) -> bool {
        file(app).is_ok_and(|f| f.exists())
    }

    pub fn enable(app: &AppHandle, exe: &Path) -> Result<(), String> {
        let file = file(app)?;
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(file, agent(&label(app), exe)).map_err(|e| e.to_string())
    }

    pub fn disable(app: &AppHandle) -> Result<(), String> {
        match std::fs::remove_file(file(app)?) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }

    pub fn refresh(app: &AppHandle, exe: &Path) -> Result<(), String> {
        let saved = std::fs::read_to_string(file(app)?);
        match saved {
            Ok(text) if text != agent(&label(app), exe) => enable(app, exe),
            _ => Ok(()),
        }
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod platform {
    use super::{AppHandle, Path};

    pub fn is_enabled(_app: &AppHandle) -> bool {
        false
    }

    pub fn enable(_app: &AppHandle, _exe: &Path) -> Result<(), String> {
        Err("unsupported_platform".into())
    }

    pub fn disable(_app: &AppHandle) -> Result<(), String> {
        Ok(())
    }

    pub fn refresh(_app: &AppHandle, _exe: &Path) -> Result<(), String> {
        Ok(())
    }
}

/// The LaunchAgent that starts `exe` at sign-in.
#[cfg(any(test, target_os = "macos"))]
fn agent(label: &str, exe: &Path) -> String {
    let exe = exe.display().to_string();
    let exe = exe
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>{label}</string>
  <key>ProgramArguments</key>
  <array><string>{exe}</string><string>{BACKGROUND_ARG}</string></array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_macos_entry_escapes_the_path() {
        let text = agent("a.b", Path::new("/Apps/R&D <1>/Tickerscape"));
        assert!(text.contains("<string>/Apps/R&amp;D &lt;1&gt;/Tickerscape</string>"));
        assert!(text.contains("<string>--background</string>"));
    }
}
