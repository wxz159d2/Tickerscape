//! User settings that outlive the app, in one JSON file. Never holds API keys.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use tickerscape_bindings::Binding;

const FILE: &str = "settings.json";

/// Missing fields get defaults, so older files keep working.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub watchlist: Vec<String>,
    /// `None` until the user applies a theme.
    pub theme_id: Option<String>,
    pub wallpaper_enabled: bool,
    /// Per-theme custom binding overrides (`themeId -> Binding[]`).
    pub bindings: BTreeMap<String, Vec<Binding>>,
}

/// Settings state managed by Tauri. Saves on every change.
pub struct Store {
    path: PathBuf,
    current: Mutex<Settings>,
}

impl Store {
    /// Reads `settings.json` in `dir`. A damaged file is kept as `settings.bad.json`.
    pub fn open(dir: &Path) -> Self {
        let path = dir.join(FILE);
        let current = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
                tracing::warn!("settings file is damaged, starting fresh: {e}");
                if let Err(e) = std::fs::rename(&path, dir.join("settings.bad.json")) {
                    tracing::warn!("cannot keep the damaged settings file: {e}");
                }
                Settings::default()
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Settings::default(),
            Err(e) => {
                tracing::warn!("cannot read settings: {e}");
                Settings::default()
            }
        };
        Self {
            path,
            current: Mutex::new(current),
        }
    }

    pub fn get(&self) -> Settings {
        self.current
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// Changes the settings and writes them to disk. The change stays in
    /// effect for this run even if writing fails.
    pub fn update(&self, change: impl FnOnce(&mut Settings)) -> Result<(), String> {
        let mut current = self.current.lock().unwrap_or_else(PoisonError::into_inner);
        let before = current.clone();
        change(&mut current);
        if *current == before {
            return Ok(());
        }
        write(&self.path, &current).map_err(|e| format!("cannot save settings: {e}"))
    }
}

/// Writes a temporary file first, so a crash never leaves half a file.
fn write(path: &Path, settings: &Settings) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let temporary = path.with_extension("tmp");
    std::fs::write(&temporary, serde_json::to_vec_pretty(settings)?)?;
    std::fs::rename(&temporary, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("config");
        let store = Store::open(&nested);
        assert_eq!(store.get(), Settings::default());
        store
            .update(|s| s.watchlist = vec!["TWSE:2330".into()])
            .unwrap();
        store.update(|s| s.wallpaper_enabled = true).unwrap();

        let again = Store::open(&nested).get();
        assert_eq!(again.watchlist, ["TWSE:2330"]);
        assert!(again.wallpaper_enabled);
        assert_eq!(again.theme_id, None);
    }

    #[test]
    fn keeps_a_damaged_file_and_reads_old_ones() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        std::fs::write(&file, "{ not json").unwrap();
        assert_eq!(Store::open(dir.path()).get(), Settings::default());
        let kept = std::fs::read_to_string(dir.path().join("settings.bad.json")).unwrap();
        assert_eq!(kept, "{ not json");

        std::fs::write(&file, r#"{"themeId":"ink-flow","later":1}"#).unwrap();
        let s = Store::open(dir.path()).get();
        assert_eq!(s.theme_id.as_deref(), Some("ink-flow"));
        assert!(s.watchlist.is_empty());
    }
}
