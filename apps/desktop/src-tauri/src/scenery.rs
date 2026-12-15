//! Live scenery: quotes → signals (W05) → bindings (W06) → wallpaper windows.
//!
//! Wallpaper windows only ever receive a theme id, 0..1 visual params and
//! event names. Asset ids and prices stay in this module (AGENTS.md section 5).

use crate::settings::Store;
use crate::wallpaper;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, EventTarget, Manager, State};
use tickerscape_bindings::{BindingEngine, Codebook, Frame};
use tickerscape_provider::{AssetId, Market, Quote};
use tickerscape_signals::{Config, SignalEngine};
use tokio::sync::broadcast::{error::RecvError, Receiver};

pub const FRAME_EVENT: &str = "wallpaper://frame";
pub const THEME_EVENT: &str = "wallpaper://theme";
pub const DEFAULT_THEME: &str = "leek-field";
/// theme-protocol: params are pushed about once per second; themes interpolate.
const TICK: Duration = Duration::from_secs(1);

struct BuiltinTheme {
    id: &'static str,
    manifest: &'static str,
    bindings: &'static str,
}

macro_rules! builtin {
    ($id:literal) => {
        BuiltinTheme {
            id: $id,
            manifest: include_str!(concat!("../../../../themes/", $id, "/manifest.json")),
            bindings: include_str!(concat!(
                "../../../../themes/",
                $id,
                "/bindings.default.json"
            )),
        }
    };
}

/// `layered-scene` is missing on purpose: it needs an imported layer pack first.
const THEMES: [BuiltinTheme; 4] = [
    builtin!("leek-field"),
    builtin!("city-night"),
    builtin!("aquarium"),
    builtin!("ink-flow"),
];

#[derive(Deserialize)]
struct Manifest {
    params: Vec<ManifestParam>,
}

#[derive(Deserialize)]
struct ManifestParam {
    name: String,
}

fn load_engine(theme_id: &str) -> Result<(&'static str, BindingEngine), String> {
    let theme = THEMES
        .iter()
        .find(|t| t.id == theme_id)
        .ok_or_else(|| format!("unknown theme {theme_id}"))?;
    let manifest: Manifest = serde_json::from_str(theme.manifest).map_err(|e| e.to_string())?;
    let codebook = Codebook::from_json(theme.bindings).map_err(|e| e.to_string())?;
    let declared = manifest.params.into_iter().map(|p| p.name);
    Ok((theme.id, BindingEngine::new(codebook, declared)))
}

struct Inner {
    signals: SignalEngine,
    theme_id: &'static str,
    bindings: BindingEngine,
    /// Latest params, so a window that loads late starts from the current look.
    params: BTreeMap<String, f64>,
}

/// Shared scenery state managed by Tauri.
pub struct Scenery(Mutex<Inner>);

impl Scenery {
    pub fn new(theme_id: &str) -> Result<Self, String> {
        let (theme_id, bindings) = load_engine(theme_id)?;
        Ok(Self(Mutex::new(Inner {
            signals: SignalEngine::new(Config::default()),
            theme_id,
            bindings,
            params: BTreeMap::new(),
        })))
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn set_watchlist(&self, assets: Vec<(AssetId, Market)>) {
        self.lock().signals.set_watchlist(assets);
    }

    fn ingest(&self, quote: Quote) {
        self.lock().signals.ingest(quote);
    }

    fn tick(&self, now: i64) -> Frame {
        let mut inner = self.lock();
        let signals = inner.signals.compute(now);
        let frame = inner.bindings.tick(&signals, now);
        inner.params.clone_from(&frame.params);
        frame
    }

    fn apply_theme(&self, theme_id: &str) -> Result<&'static str, String> {
        let (theme_id, bindings) = load_engine(theme_id)?;
        let mut inner = self.lock();
        inner.theme_id = theme_id;
        inner.bindings = bindings;
        inner.params.clear();
        Ok(theme_id)
    }
}

/// Signals scale by market, and indices move less than single stocks.
pub fn market_of(asset: &AssetId, provider_markets: &[Market]) -> Option<Market> {
    let taiwan = matches!(asset.exchange(), "TWSE" | "TPEX");
    if taiwan && asset.symbol().starts_with("IX") {
        return Some(Market::GlobalIndex);
    }
    provider_markets.first().copied()
}

#[derive(Clone, Serialize)]
struct FramePayload {
    t: i64,
    #[serde(flatten)]
    frame: Frame,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ThemePayload {
    theme_id: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperState {
    /// Whether wallpaper windows are open.
    enabled: bool,
    theme_id: &'static str,
    params: BTreeMap<String, f64>,
    pause: Option<tickerscape_wallpaper::PauseReason>,
}

fn emit_to_wallpapers<P: Serialize + Clone>(app: &AppHandle, event: &str, payload: P) {
    let result = app.emit_filter(event, payload, |target| {
        matches!(target, EventTarget::WebviewWindow { label } if label.starts_with("wallpaper-"))
    });
    if let Err(e) = result {
        tracing::warn!("cannot emit {event}: {e}");
    }
}

/// Feeds quotes to the signal engine and pushes one frame per second.
pub fn start(app: AppHandle, mut rx: Receiver<Quote>) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(TICK);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                quote = rx.recv() => match quote {
                    Ok(q) => app.state::<Scenery>().ingest(q),
                    Err(RecvError::Lagged(n)) => tracing::warn!("scenery skipped {n} quotes"),
                    Err(RecvError::Closed) => return,
                },
                _ = ticker.tick() => {
                    let t = now_ms();
                    let frame = app.state::<Scenery>().tick(t);
                    if !frame.params.is_empty() || !frame.events.is_empty() {
                        emit_to_wallpapers(&app, FRAME_EVENT, FramePayload { t, frame });
                    }
                }
            }
        }
    });
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Ids of the themes that can be applied now.
#[tauri::command]
pub fn list_themes() -> Vec<&'static str> {
    THEMES.iter().map(|t| t.id).collect()
}

/// Switches the theme on every wallpaper window and remembers it.
#[tauri::command]
pub fn apply_theme(
    app: AppHandle,
    scenery: State<'_, Scenery>,
    store: State<'_, Store>,
    theme_id: String,
) -> Result<(), String> {
    let theme_id = scenery.apply_theme(&theme_id)?;
    emit_to_wallpapers(&app, THEME_EVENT, ThemePayload { theme_id });
    store.update(|s| s.theme_id = Some(theme_id.into()))
}

/// What a wallpaper window needs when it loads, and what the settings UI shows.
#[tauri::command]
pub fn get_wallpaper_state(app: AppHandle, scenery: State<'_, Scenery>) -> WallpaperState {
    let enabled = wallpaper::is_open(&app);
    let inner = scenery.lock();
    WallpaperState {
        enabled,
        theme_id: inner.theme_id,
        params: inner.params.clone(),
        pause: tickerscape_wallpaper::power_state().pause_reason(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn quote(asset: &str, change_pct: f64) -> Quote {
        Quote {
            asset: asset.parse().unwrap(),
            price: 1234.into(),
            change_pct,
            volume: None,
            ts: 1_000,
            delayed: false,
        }
    }

    #[test]
    fn every_builtin_theme_binds_only_declared_params() {
        for t in &THEMES {
            let (_, engine) = load_engine(t.id).unwrap();
            assert!(engine.undeclared_params().is_empty(), "{}", t.id);
            assert!(!engine.codebook().bindings.is_empty(), "{}", t.id);
        }
        assert!(load_engine("nope").is_err());
    }

    #[test]
    fn quotes_move_params_and_leak_nothing() {
        let s = Scenery::new("leek-field").unwrap();
        assert!(s.tick(1_000).params.is_empty(), "no data, no params");
        let id: AssetId = "TWSE:2330".parse().unwrap();
        s.set_watchlist(vec![(id, Market::TwStock)]);

        s.ingest(quote("TWSE:2330", 4.0));
        let up = s.tick(2_000);
        assert!((up.params["growth"] - 0.9).abs() < 1e-9);
        s.ingest(quote("TWSE:2330", -4.0));
        let down = s.tick(3_000);
        assert!((down.params["growth"] - 0.1).abs() < 1e-9);

        let names: BTreeSet<&str> = down.params.keys().map(String::as_str).collect();
        assert!(names.is_subset(&BTreeSet::from(["growth", "wind", "sunlight", "rain"])));
        let json = serde_json::to_string(&FramePayload {
            t: 3_000,
            frame: down,
        })
        .unwrap();
        assert!(!json.contains("2330") && !json.contains("1234"), "{json}");
    }

    #[test]
    fn switching_theme_drops_old_params() {
        let s = Scenery::new("leek-field").unwrap();
        s.set_watchlist(vec![("TWSE:2330".parse().unwrap(), Market::TwStock)]);
        s.ingest(quote("TWSE:2330", 5.0));
        s.tick(2_000);
        assert_eq!(s.apply_theme("aquarium"), Ok("aquarium"));
        assert!(s.lock().params.is_empty());
        let f = s.tick(3_000);
        assert!((f.params["buoyancy"] - 1.0).abs() < 1e-9);
        assert!(!f.params.contains_key("growth"));
        assert!(s.apply_theme("nope").is_err());
        assert_eq!(s.lock().theme_id, "aquarium");
    }

    #[test]
    fn taiwan_indices_use_the_index_range() {
        let m = |s: &str| market_of(&s.parse().unwrap(), &[Market::TwStock]);
        assert_eq!(m("TWSE:IX0001"), Some(Market::GlobalIndex));
        assert_eq!(m("TWSE:2330"), Some(Market::TwStock));
    }
}
