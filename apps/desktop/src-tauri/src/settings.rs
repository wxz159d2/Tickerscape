//! User settings that outlive the app, in one JSON file. Never holds API keys.

use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use tickerscape_bindings::Binding;
use tickerscape_signals::Mood;

const FILE: &str = "settings.json";

/// Deserializes `bindings` per-theme so one corrupted entry (e.g. invalid `curve`
/// or `smooth`) is dropped without resetting `watchlist`, `theme_id`, or other themes.
fn deserialize_bindings_tolerant<'de, D>(
    deserializer: D,
) -> Result<BTreeMap<String, Vec<Binding>>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = serde_json::Value::deserialize(deserializer)?;
    let Some(map) = raw.as_object() else {
        tracing::warn!("settings.bindings is not an object; ignoring damaged bindings");
        return Ok(BTreeMap::new());
    };
    let mut out = BTreeMap::new();
    for (theme_id, val) in map {
        match serde_json::from_value::<Vec<Binding>>(val.clone()) {
            Ok(list) => {
                out.insert(theme_id.clone(), list);
            }
            Err(err) => {
                tracing::warn!("ignoring damaged bindings for theme '{theme_id}': {err}");
            }
        }
    }
    Ok(out)
}

/// How much drawing effort the wallpaper may use.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Quality {
    /// Follows the measured GPU time.
    #[default]
    Auto,
    Low,
    Medium,
    High,
}

/// How the wallpaper moves between themes on its own.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RotationMode {
    /// Stays on the theme the user applied.
    #[default]
    Off,
    /// Goes through the chosen themes in gallery order.
    Sequential,
    /// Picks another chosen theme at random.
    Random,
}

pub const DEFAULT_ROTATION_MINUTES: u32 = 30;
pub const MIN_ROTATION_MINUTES: u32 = 1;
pub const MAX_ROTATION_MINUTES: u32 = 1440;

/// Theme rotation. Only time the wallpaper is actually shown counts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Rotation {
    pub mode: RotationMode,
    pub interval_minutes: u32,
    /// Themes taking part, in the order chosen; fewer than two means no rotation.
    pub themes: Vec<String>,
}

impl Default for Rotation {
    fn default() -> Self {
        Self {
            mode: RotationMode::Off,
            interval_minutes: DEFAULT_ROTATION_MINUTES,
            themes: Vec::new(),
        }
    }
}

/// What moves the picture (decision 0024).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SceneSource {
    /// Made-up slow changes; no connection to any market.
    Ambient,
    /// The quotes of the watchlist.
    Market,
}

/// An unknown value must not reset the other settings.
fn known_or_default<'de, D: Deserializer<'de>, T: serde::de::DeserializeOwned + Default>(
    deserializer: D,
) -> Result<T, D::Error> {
    let raw = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(raw).unwrap_or_default())
}

/// Missing fields get defaults, so older files keep working.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub watchlist: Vec<String>,
    /// `None` until the user applies a theme.
    pub theme_id: Option<String>,
    pub wallpaper_enabled: bool,
    /// Per-theme custom binding overrides (`themeId -> Binding[]`).
    #[serde(default, deserialize_with = "deserialize_bindings_tolerant")]
    pub bindings: BTreeMap<String, Vec<Binding>>,
    /// Last selected UI locale (`en`, `zh-TW`, `zh-CN`, `ja`, `ko`).
    pub locale: Option<String>,
    /// Global freeze shortcut accelerator (`None` = default, `Some("")` = disabled).
    pub boss_hotkey: Option<String>,
    /// Shortcut of the decoder card, saved the same way.
    pub peek_hotkey: Option<String>,
    #[serde(default, deserialize_with = "known_or_default")]
    pub quality: Quality,
    #[serde(default, deserialize_with = "known_or_default")]
    pub rotation: Rotation,
    /// `None` until the user chooses; see [`Settings::scene_source`].
    #[serde(default, deserialize_with = "known_or_default")]
    pub source: Option<SceneSource>,
    #[serde(default, deserialize_with = "known_or_default")]
    pub mood: Mood,
}

impl Settings {
    /// The user's choice, or else the market once there is something to watch.
    /// A new user sees a living picture without setting anything up.
    pub fn scene_source(&self) -> SceneSource {
        self.source.unwrap_or(if self.watchlist.is_empty() {
            SceneSource::Ambient
        } else {
            SceneSource::Market
        })
    }

    /// Settings saved before decision 0024 may bind `market_session` or `portfolio_pnl`,
    /// which never had a value. `watchlist.downside` replaces the latter; it grows on bad days.
    fn replace_dead_signals(&mut self) {
        for b in self.bindings.values_mut().flatten() {
            if b.signal == "market_session" {
                b.signal = "watchlist.closed".into();
                b.range = None;
            }
            if b.signal == "portfolio_pnl" {
                b.signal = "watchlist.downside".into();
                b.invert = !b.invert;
                b.range = None;
            }
        }
    }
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
        let mut current = match std::fs::read(&path) {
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
        current.replace_dead_signals();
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
    fn unknown_quality_keeps_the_other_settings() {
        let s: Settings =
            serde_json::from_str(r#"{"quality":"ultra","themeId":"aquarium"}"#).unwrap();
        assert_eq!(s.quality, Quality::Auto);
        assert_eq!(s.theme_id.as_deref(), Some("aquarium"));
        let s: Settings = serde_json::from_str(r#"{"quality":"low"}"#).unwrap();
        assert_eq!(s.quality, Quality::Low);
    }

    #[test]
    fn damaged_rotation_keeps_the_other_settings() {
        let s: Settings = serde_json::from_str(
            r#"{"rotation":{"mode":"shuffle"},"themeId":"aquarium","quality":"low"}"#,
        )
        .unwrap();
        assert_eq!(s.rotation, Rotation::default());
        assert_eq!(s.theme_id.as_deref(), Some("aquarium"));
        assert_eq!(s.quality, Quality::Low);
        let s: Settings = serde_json::from_str(
            r#"{"rotation":{"mode":"random","intervalMinutes":15,"themes":["aquarium","traveller"]}}"#,
        )
        .unwrap();
        assert_eq!(s.rotation.mode, RotationMode::Random);
        assert_eq!(s.rotation.interval_minutes, 15);
        assert_eq!(s.rotation.themes, ["aquarium", "traveller"]);
    }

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

    #[test]
    fn damaged_bindings_in_one_theme_preserve_all_other_settings() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        std::fs::write(
            &file,
            r#"{
              "watchlist": ["TWSE:2330"],
              "themeId": "aquarium",
              "wallpaperEnabled": true,
              "bindings": {
                "leek-field": [{"signal": "watchlist.change", "param": "growth", "curve": "not-a-curve"}],
                "aquarium": [{"signal": "watchlist.change", "param": "buoyancy", "invert": true}]
              }
            }"#,
        )
        .unwrap();

        let s = Store::open(dir.path()).get();
        assert_eq!(s.watchlist, ["TWSE:2330"]);
        assert_eq!(s.theme_id.as_deref(), Some("aquarium"));
        assert!(s.wallpaper_enabled);
        assert!(!s.bindings.contains_key("leek-field"));
        assert_eq!(s.bindings["aquarium"].len(), 1);
        assert!(s.bindings["aquarium"][0].invert);
    }

    #[test]
    fn the_scene_follows_the_market_only_when_there_is_one() {
        let mut s = Settings::default();
        assert_eq!(s.scene_source(), SceneSource::Ambient);
        s.watchlist = vec!["TWSE:2330".into()];
        assert_eq!(s.scene_source(), SceneSource::Market);
        s.source = Some(SceneSource::Ambient);
        assert_eq!(s.scene_source(), SceneSource::Ambient);
    }

    #[test]
    fn an_old_portfolio_binding_becomes_downside_and_bad_values_are_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let old = r#"{ "watchlist": ["TWSE:2330"], "source": "weather", "mood": 3,
            "bindings": { "glow-pond": [
                { "signal": "portfolio_pnl", "param": "mist", "invert": true }] } }"#;
        std::fs::write(dir.path().join(FILE), old).unwrap();
        let s = Store::open(dir.path()).get();
        assert_eq!(s.watchlist, ["TWSE:2330"]);
        assert_eq!((s.source, s.mood), (None, Mood::Wander));
        let b = &s.bindings["glow-pond"][0];
        assert_eq!((b.signal.as_str(), b.invert), ("watchlist.downside", false));
    }
}
