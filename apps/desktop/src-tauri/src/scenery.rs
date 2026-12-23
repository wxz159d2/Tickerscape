//! Live scenery: quotes → signals (W05) → bindings (W06) → wallpaper windows.
//!
//! Wallpaper windows only ever receive a theme id, 0..1 visual params and
//! event names. Asset ids and prices stay in this module (AGENTS.md section 5).

use crate::peek::PeekRow;
use crate::settings::{
    Rotation, RotationMode, SceneSource, Store, MAX_ROTATION_MINUTES, MIN_ROTATION_MINUTES,
};
use crate::wallpaper;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, EventTarget, Manager, State};
use tickerscape_bindings::{Binding, BindingEngine, Codebook, Frame};
use tickerscape_provider::{AssetId, Market, Quote};
use tickerscape_signals::{ambient, Config, Mood, SignalEngine, SignalValue, VolumeStatus};
use tokio::sync::broadcast::{error::RecvError, Receiver};

pub const FRAME_EVENT: &str = "wallpaper://frame";
pub const THEME_EVENT: &str = "wallpaper://theme";
/// Tells the settings window which theme the wallpaper now shows.
pub const ACTIVE_THEME_EVENT: &str = "wallpaper://active-theme";
pub const DEFAULT_THEME: &str = "leek-field";
pub const LAYERED_SCENE_THEME: &str = "layered-scene";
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

const THEMES: [BuiltinTheme; 10] = [
    builtin!("leek-field"),
    builtin!("city-night"),
    builtin!("aquarium"),
    builtin!("ink-flow"),
    builtin!("starry-lake"),
    builtin!("glow-pond"),
    builtin!("traveller"),
    builtin!("dusk-field"),
    builtin!("deep-reef"),
    builtin!("layered-scene"),
];

#[derive(Deserialize)]
struct Manifest {
    params: Vec<ManifestParam>,
}

#[derive(Deserialize)]
struct ManifestParam {
    name: String,
}

fn find_theme(theme_id: &str) -> Result<&'static BuiltinTheme, String> {
    THEMES
        .iter()
        .find(|t| t.id == theme_id)
        .ok_or_else(|| format!("unknown theme {theme_id}"))
}

fn declared_params(theme: &BuiltinTheme) -> Result<BTreeSet<String>, String> {
    let manifest: Manifest = serde_json::from_str(theme.manifest).map_err(|e| e.to_string())?;
    Ok(manifest.params.into_iter().map(|p| p.name).collect())
}

/// Validates user-supplied bindings against a theme's declared manifest params.
pub fn validate_bindings(theme_id: &str, bindings: &[Binding]) -> Result<(), String> {
    let theme = find_theme(theme_id)?;
    let declared = declared_params(theme)?;
    for b in bindings {
        if b.signal.trim().is_empty() {
            return Err("binding signal cannot be empty".into());
        }
        if b.param.trim().is_empty() || !declared.contains(&b.param) {
            return Err(format!(
                "unknown param '{}' for theme '{theme_id}'",
                b.param
            ));
        }
        if let Some([lo, hi]) = b.range {
            if !lo.is_finite() || !hi.is_finite() || lo >= hi {
                return Err(format!("invalid range for param '{}'", b.param));
            }
        }
    }
    Ok(())
}

/// Returns the default bindings shipped with a built-in theme.
pub fn default_bindings(theme_id: &str) -> Result<Vec<Binding>, String> {
    let theme = find_theme(theme_id)?;
    let codebook = Codebook::from_json(theme.bindings).map_err(|e| e.to_string())?;
    Ok(codebook.bindings)
}

/// Loads saved bindings for `theme_id` if valid, otherwise falls back to defaults.
pub fn resolve_bindings(
    saved: &BTreeMap<String, Vec<Binding>>,
    theme_id: &str,
) -> Result<Vec<Binding>, String> {
    if let Some(custom) = saved.get(theme_id) {
        if validate_bindings(theme_id, custom).is_ok() {
            return Ok(custom.clone());
        }
        tracing::warn!("saved bindings for {theme_id} are invalid; falling back to defaults");
    }
    default_bindings(theme_id)
}

fn load_engine(
    theme_id: &str,
    custom_bindings: Option<&[Binding]>,
) -> Result<(&'static str, BindingEngine), String> {
    let theme = find_theme(theme_id)?;
    let declared = declared_params(theme)?;
    let mut codebook = Codebook::from_json(theme.bindings).map_err(|e| e.to_string())?;
    if let Some(custom) = custom_bindings {
        if validate_bindings(theme_id, custom).is_ok() {
            codebook.bindings = custom.to_vec();
        } else {
            tracing::warn!("ignoring invalid custom bindings for {theme_id}; using defaults");
        }
    }
    Ok((theme.id, BindingEngine::new(codebook, declared)))
}

const DEFAULT_PREVIEW_SECS: u64 = 180;
const MIN_PREVIEW_SECS: u64 = 10;
const MAX_PREVIEW_SECS: u64 = 600;

struct PreviewOverride {
    params: BTreeMap<String, f64>,
    expires_at: i64,
}

struct Inner {
    signals: SignalEngine,
    source: SceneSource,
    mood: Mood,
    /// The ambient source starts from here, so it always opens on a bright moment.
    ambient_since: i64,
    theme_id: &'static str,
    bindings: BindingEngine,
    /// Latest params, so a window that loads late starts from the current look.
    params: BTreeMap<String, f64>,
    /// Temporary user-selected preview override shown on the live wallpaper.
    preview: Option<PreviewOverride>,
    /// A preview just ended; the wallpaper still shows it until it gets live params.
    preview_ended: bool,
    /// Seconds the current theme has been shown, for rotation.
    shown_secs: u64,
}

impl Inner {
    fn current_signals(&self, now: i64) -> Vec<SignalValue> {
        match self.source {
            SceneSource::Ambient => ambient(self.mood, now - self.ambient_since),
            SceneSource::Market => self.signals.compute(now),
        }
    }
}

/// Shared scenery state managed by Tauri.
pub struct Scenery(Mutex<Inner>);

impl Scenery {
    #[cfg(test)]
    pub fn new(theme_id: &str) -> Result<Self, String> {
        Self::new_with_bindings(theme_id, None)
    }

    pub fn new_with_bindings(
        theme_id: &str,
        custom_bindings: Option<&[Binding]>,
    ) -> Result<Self, String> {
        let (theme_id, bindings) = load_engine(theme_id, custom_bindings)?;
        Ok(Self(Mutex::new(Inner {
            signals: SignalEngine::new(Config::default()),
            source: SceneSource::Market,
            mood: Mood::default(),
            ambient_since: 0,
            theme_id,
            bindings,
            params: BTreeMap::new(),
            preview: None,
            preview_ended: false,
            shown_secs: 0,
        })))
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Chooses what moves the picture. A change shows at once instead of easing in.
    pub fn set_source(&self, source: SceneSource, mood: Mood) {
        let mut inner = self.lock();
        if (inner.source, inner.mood) == (source, mood) {
            return;
        }
        inner.source = source;
        inner.mood = mood;
        inner.ambient_since = now_ms();
        inner.bindings.restart();
        inner.params.clear();
    }

    pub fn set_watchlist(&self, assets: Vec<(AssetId, Market)>) {
        self.lock().signals.set_watchlist(assets);
    }

    fn ingest(&self, quote: Quote) {
        self.lock().signals.ingest(quote);
    }

    fn reset_volume(&self, asset: &AssetId) {
        self.lock().signals.reset_volume(asset);
    }

    fn reset_all_volumes(&self) {
        self.lock().signals.reset_all_volumes();
    }

    /// The last quotes of `assets`, for the decoder card.
    pub fn peek_rows(&self, assets: impl Iterator<Item = AssetId>) -> Vec<PeekRow> {
        let inner = self.lock();
        let now = now_ms();
        assets
            .map(|id| {
                let quote = inner.signals.last_quote(&id);
                PeekRow {
                    price: quote.map(|q| q.price.to_string()),
                    change_pct: quote.map(|q| q.change_pct).filter(|c| c.is_finite()),
                    delayed: quote.is_some_and(|q| q.delayed),
                    closed: inner.signals.is_closed(&id, now),
                    asset: id.to_string(),
                }
            })
            .collect()
    }

    fn volume_statuses(&self, now: i64) -> BTreeMap<String, VolumeStatusInfo> {
        self.lock()
            .signals
            .volume_statuses(now)
            .into_iter()
            .map(|(id, status)| (id.to_string(), VolumeStatusInfo::from(status)))
            .collect()
    }

    fn tick(&self, now: i64) -> Frame {
        let mut inner = self.lock();
        if let Some(preview) = &inner.preview {
            if now < preview.expires_at {
                let params = preview.params.clone();
                inner.params.clone_from(&params);
                return Frame {
                    params,
                    events: Vec::new(),
                };
            }
            inner.preview = None;
            inner.preview_ended = true;
        }
        let signals = inner.current_signals(now);
        let frame = inner.bindings.tick(&signals, now);
        inner.params.clone_from(&frame.params);
        frame
    }

    fn set_preview(
        &self,
        params: Option<BTreeMap<String, f64>>,
        duration_secs: Option<u64>,
        event: Option<String>,
        now: i64,
    ) -> Result<(Option<i64>, Frame), String> {
        let mut inner = self.lock();
        let Some(raw) = params else {
            inner.preview_ended |= inner.preview.take().is_some();
            let signals = inner.current_signals(now);
            let frame = inner.bindings.tick(&signals, now);
            inner.params.clone_from(&frame.params);
            return Ok((None, frame));
        };
        let theme = find_theme(inner.theme_id)?;
        let declared = declared_params(theme)?;
        let mut filtered = BTreeMap::new();
        for (k, v) in raw {
            if declared.contains(&k) && v.is_finite() {
                filtered.insert(k, v.clamp(0.0, 1.0));
            }
        }
        let secs = duration_secs
            .unwrap_or(DEFAULT_PREVIEW_SECS)
            .clamp(MIN_PREVIEW_SECS, MAX_PREVIEW_SECS);
        let expires_at = now.saturating_add((secs as i64).saturating_mul(1_000));
        inner.params.clone_from(&filtered);
        inner.preview_ended = false;
        inner.preview = Some(PreviewOverride {
            params: filtered.clone(),
            expires_at,
        });
        let events = event
            .map(|e| e.trim().to_string())
            .filter(|e| !e.is_empty())
            .into_iter()
            .collect();
        Ok((
            Some(expires_at),
            Frame {
                params: filtered,
                events,
            },
        ))
    }

    /// Whether a preview ended since the last call, leaving the wallpaper on the
    /// previewed look. With no live params to replace it, the wallpaper must reload.
    fn take_preview_ended(&self) -> Option<&'static str> {
        let mut inner = self.lock();
        let ended = std::mem::take(&mut inner.preview_ended);
        (ended && inner.params.is_empty()).then_some(inner.theme_id)
    }

    fn apply_theme(
        &self,
        theme_id: &str,
        custom_bindings: Option<&[Binding]>,
    ) -> Result<&'static str, String> {
        let (theme_id, bindings) = load_engine(theme_id, custom_bindings)?;
        let mut inner = self.lock();
        inner.theme_id = theme_id;
        inner.bindings = bindings;
        inner.params.clear();
        inner.preview = None;
        inner.preview_ended = false;
        inner.shown_secs = 0;
        Ok(theme_id)
    }

    /// Starts the rotation interval again from now.
    fn restart_rotation(&self) {
        self.lock().shown_secs = 0;
    }

    /// Counts `secs` of showing time and returns the theme to switch to once the
    /// interval is reached. Time does not count while `showing` is false or a
    /// preview is on, so the user always gets the full interval of each theme.
    fn rotation_due(
        &self,
        rotation: &Rotation,
        showing: bool,
        secs: u64,
        now: i64,
    ) -> Option<&'static str> {
        let mut inner = self.lock();
        let previewing = inner.preview.as_ref().is_some_and(|p| now < p.expires_at);
        if rotation.mode == RotationMode::Off || !showing || previewing {
            return None;
        }
        inner.shown_secs = inner.shown_secs.saturating_add(secs);
        let interval = u64::from(rotation.interval_minutes.max(MIN_ROTATION_MINUTES)) * 60;
        if inner.shown_secs < interval {
            return None;
        }
        inner.shown_secs = 0;
        next_in_rotation(inner.theme_id, rotation, seed(now))
    }

    /// Hot-swaps bindings if `theme_id` is currently active and returns an immediate frame.
    fn reload_active_bindings(
        &self,
        theme_id: &str,
        bindings: &[Binding],
        now: i64,
    ) -> Result<Option<Frame>, String> {
        let mut inner = self.lock();
        if inner.theme_id != theme_id {
            return Ok(None);
        }
        let (_, engine) = load_engine(theme_id, Some(bindings))?;
        inner.bindings = engine;
        inner.params.clear();
        let signals = inner.current_signals(now);
        let frame = inner.bindings.tick(&signals, now);
        inner.params.clone_from(&frame.params);
        Ok(Some(frame))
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
    frozen: bool,
    quality: crate::settings::Quality,
    preview_expires_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperPreviewResult {
    expires_at: Option<i64>,
}

fn emit_to_wallpapers<P: Serialize + Clone>(app: &AppHandle, event: &str, payload: P) {
    let result = app.emit_filter(event, payload, |target| {
        matches!(target, EventTarget::WebviewWindow { label } if label.starts_with("wallpaper-"))
    });
    if let Err(e) = result {
        tracing::warn!("cannot emit {event}: {e}");
    }
}

/// Feeds quotes and provider failover notices to the signal engine and pushes one frame per second.
pub fn start(app: AppHandle, mut rx: Receiver<Quote>, mut source_changes: Receiver<AssetId>) {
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
                changed = source_changes.recv() => match changed {
                    Ok(asset) => app.state::<Scenery>().reset_volume(&asset),
                    Err(RecvError::Lagged(_)) => app.state::<Scenery>().reset_all_volumes(),
                    Err(RecvError::Closed) => return,
                },
                _ = ticker.tick() => {
                    let t = now_ms();
                    let frame = app.state::<Scenery>().tick(t);
                    if !frame.params.is_empty() || !frame.events.is_empty() {
                        emit_to_wallpapers(&app, FRAME_EVENT, FramePayload { t, frame });
                    }
                    reload_after_preview(&app);
                    rotate_if_due(&app);
                }
            }
        }
    });
}

/// After a preview, a wallpaper with no live params would keep the previewed look;
/// reloading the theme returns it to the theme's own resting look.
fn reload_after_preview(app: &AppHandle) {
    if let Some(theme_id) = app.state::<Scenery>().take_preview_ended() {
        emit_to_wallpapers(app, THEME_EVENT, ThemePayload { theme_id });
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Keeps known gallery themes once each, in order, and a sensible interval.
pub fn normalize_rotation(rotation: Rotation) -> Rotation {
    let gallery = list_themes();
    let mut themes: Vec<String> = Vec::new();
    for id in rotation.themes {
        if gallery.contains(&id.as_str()) && !themes.contains(&id) {
            themes.push(id);
        }
    }
    Rotation {
        mode: rotation.mode,
        interval_minutes: rotation
            .interval_minutes
            .clamp(MIN_ROTATION_MINUTES, MAX_ROTATION_MINUTES),
        themes,
    }
}

/// The theme after `current`: the next one in the list, or any other one at random.
/// `None` when there is no other theme to go to.
fn next_in_rotation(current: &str, rotation: &Rotation, seed: u64) -> Option<&'static str> {
    let list: Vec<&'static str> = normalize_rotation(rotation.clone())
        .themes
        .iter()
        .filter_map(|id| find_theme(id).ok().map(|t| t.id))
        .collect();
    let others: Vec<&'static str> = list.iter().copied().filter(|id| *id != current).collect();
    if others.is_empty() {
        return None;
    }
    match rotation.mode {
        RotationMode::Off => None,
        RotationMode::Sequential => Some(match list.iter().position(|id| *id == current) {
            Some(i) => list[(i + 1) % list.len()],
            None => list[0],
        }),
        RotationMode::Random => Some(others[(seed % others.len() as u64) as usize]),
    }
}

/// Spreads the clock's bits so nearby times pick different themes.
fn seed(now: i64) -> u64 {
    let mut z = (now as u64).wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Switches to the next theme when the rotation interval has passed.
fn rotate_if_due(app: &AppHandle) {
    let store = app.state::<Store>();
    let saved = store.get();
    if saved.rotation.mode == RotationMode::Off {
        return;
    }
    let showing = wallpaper::is_open(app)
        && !app.state::<crate::hotkey::HotkeyState>().is_frozen()
        && !wallpaper::all_stopped(app);
    let scenery = app.state::<Scenery>();
    let Some(next) = scenery.rotation_due(&saved.rotation, showing, TICK.as_secs(), now_ms())
    else {
        return;
    };
    let custom = saved.bindings.get(next).map(Vec::as_slice);
    match scenery.apply_theme(next, custom) {
        Ok(theme_id) => {
            emit_to_wallpapers(app, THEME_EVENT, ThemePayload { theme_id });
            if let Err(e) = app.emit(ACTIVE_THEME_EVENT, ThemePayload { theme_id }) {
                tracing::warn!("cannot emit {ACTIVE_THEME_EVENT}: {e}");
            }
            if let Err(e) = store.update(|s| s.theme_id = Some(theme_id.into())) {
                tracing::warn!("{e}");
            }
        }
        Err(e) => tracing::warn!("cannot rotate to {next}: {e}"),
    }
}

/// Per-asset volume pace status returned by `get_volume_statuses` (IPC contract).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum VolumeStatusInfo {
    NoData,
    WarmingUp {
        #[serde(rename = "isTicks")]
        is_ticks: bool,
    },
    Thin {
        #[serde(rename = "isTicks")]
        is_ticks: bool,
    },
    Ready {
        multiple: f64,
        #[serde(rename = "isTicks")]
        is_ticks: bool,
    },
}

impl From<VolumeStatus> for VolumeStatusInfo {
    fn from(status: VolumeStatus) -> Self {
        match status {
            VolumeStatus::NoData => Self::NoData,
            VolumeStatus::WarmingUp { is_ticks } => Self::WarmingUp { is_ticks },
            VolumeStatus::Thin { is_ticks } => Self::Thin { is_ticks },
            VolumeStatus::Ready {
                multiple, is_ticks, ..
            } => Self::Ready { multiple, is_ticks },
        }
    }
}

/// Returns the current volume-pace status for every watched asset (settings UI only).
#[tauri::command]
pub fn get_volume_statuses(scenery: State<'_, Scenery>) -> BTreeMap<String, VolumeStatusInfo> {
    scenery.volume_statuses(now_ms())
}

/// Returns the saved theme rotation.
#[tauri::command]
pub fn get_rotation(store: State<'_, Store>) -> Rotation {
    normalize_rotation(store.get().rotation)
}

/// Saves the theme rotation and starts its interval again from now.
/// Returns what was saved: unknown themes dropped, the interval kept in range.
#[tauri::command]
pub fn set_rotation(
    scenery: State<'_, Scenery>,
    store: State<'_, Store>,
    rotation: Rotation,
) -> Result<Rotation, String> {
    let rotation = normalize_rotation(rotation);
    scenery.restart_rotation();
    let saved = rotation.clone();
    store.update(|s| s.rotation = saved)?;
    Ok(rotation)
}

/// Ids of the standard gallery themes (`layered-scene` is applied from Layer Studio).
#[tauri::command]
pub fn list_themes() -> Vec<&'static str> {
    THEMES
        .iter()
        .filter(|t| t.id != LAYERED_SCENE_THEME)
        .map(|t| t.id)
        .collect()
}

/// Switches the theme on every wallpaper window and remembers it.
#[tauri::command]
pub fn apply_theme(
    app: AppHandle,
    scenery: State<'_, Scenery>,
    store: State<'_, Store>,
    theme_id: String,
) -> Result<(), String> {
    let saved = store.get();
    let custom = saved.bindings.get(&theme_id).map(Vec::as_slice);
    let theme_id = scenery.apply_theme(&theme_id, custom)?;
    emit_to_wallpapers(&app, THEME_EVENT, ThemePayload { theme_id });
    store.update(|s| s.theme_id = Some(theme_id.into()))
}

/// Returns the user's saved bindings for `theme_id`, falling back to defaults if
/// none are saved or if the stored entry is damaged.
#[tauri::command]
pub fn get_bindings(store: State<'_, Store>, theme_id: String) -> Result<Vec<Binding>, String> {
    resolve_bindings(&store.get().bindings, &theme_id)
}

/// Validates and atomically persists custom bindings for `theme_id`.
/// If `theme_id` is active, immediately updates the live wallpaper frame.
#[tauri::command]
pub fn set_bindings(
    app: AppHandle,
    scenery: State<'_, Scenery>,
    store: State<'_, Store>,
    theme_id: String,
    bindings: Vec<Binding>,
) -> Result<(), String> {
    validate_bindings(&theme_id, &bindings)?;
    let defaults = default_bindings(&theme_id)?;
    let is_default = bindings == defaults;
    let t = now_ms();
    if let Some(frame) = scenery.reload_active_bindings(&theme_id, &bindings, t)? {
        if !frame.params.is_empty() || !frame.events.is_empty() {
            emit_to_wallpapers(&app, FRAME_EVENT, FramePayload { t, frame });
        }
    }
    store.update(|s| {
        if is_default {
            s.bindings.remove(&theme_id);
        } else {
            s.bindings.insert(theme_id, bindings);
        }
    })
}

/// Clears custom binding overrides for `theme_id` and restores the theme's built-in
/// `bindings.default.json`, immediately updating the wallpaper if active.
#[tauri::command]
pub fn reset_bindings(
    app: AppHandle,
    scenery: State<'_, Scenery>,
    store: State<'_, Store>,
    theme_id: String,
) -> Result<Vec<Binding>, String> {
    let defaults = reset_bindings_inner(&scenery, &store, &theme_id, now_ms())?;
    let t = now_ms();
    let frame = scenery.tick(t);
    if scenery.lock().theme_id == theme_id && (!frame.params.is_empty() || !frame.events.is_empty())
    {
        emit_to_wallpapers(&app, FRAME_EVENT, FramePayload { t, frame });
    }
    Ok(defaults)
}

fn reset_bindings_inner(
    scenery: &Scenery,
    store: &Store,
    theme_id: &str,
    now: i64,
) -> Result<Vec<Binding>, String> {
    let defaults = default_bindings(theme_id)?;
    scenery.reload_active_bindings(theme_id, &defaults, now)?;
    store.update(|s| {
        s.bindings.remove(theme_id);
    })?;
    Ok(defaults)
}

/// Temporarily displays the settings preview state on the live wallpaper and
/// automatically reverts to real-time market signals when the timer expires.
#[tauri::command]
pub fn set_wallpaper_preview(
    app: AppHandle,
    scenery: State<'_, Scenery>,
    params: Option<BTreeMap<String, f64>>,
    duration_secs: Option<u64>,
    event: Option<String>,
) -> Result<WallpaperPreviewResult, String> {
    let t = now_ms();
    let (expires_at, frame) = scenery.set_preview(params, duration_secs, event, t)?;
    if !frame.params.is_empty() || !frame.events.is_empty() {
        emit_to_wallpapers(&app, FRAME_EVENT, FramePayload { t, frame });
    }
    reload_after_preview(&app);
    Ok(WallpaperPreviewResult { expires_at })
}

/// What a wallpaper window needs when it loads, and what the settings UI shows.
#[tauri::command]
pub fn get_wallpaper_state(
    app: AppHandle,
    window: tauri::WebviewWindow,
    scenery: State<'_, Scenery>,
    hotkey: State<'_, crate::hotkey::HotkeyState>,
    store: State<'_, crate::settings::Store>,
) -> WallpaperState {
    let enabled = wallpaper::is_open(&app);
    let pause = wallpaper::current_pause(&window);
    let now = now_ms();
    let mut inner = scenery.lock();
    if inner.preview.as_ref().is_some_and(|p| now >= p.expires_at) {
        inner.preview = None;
    }
    WallpaperState {
        enabled,
        theme_id: inner.theme_id,
        params: inner.params.clone(),
        pause,
        frozen: hotkey.is_frozen(),
        quality: store.get().quality,
        preview_expires_at: inner.preview.as_ref().map(|p| p.expires_at),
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
            day_high: None,
            day_low: None,
            volume_delta: None,
            volume_is_ticks: false,
        }
    }

    #[test]
    fn ambient_moves_every_param_of_every_theme_without_quotes() {
        for t in &THEMES {
            let scenery = Scenery::new(t.id).unwrap();
            assert!(scenery.tick(0).params.is_empty(), "no market, no signals");
            scenery.set_source(SceneSource::Ambient, Mood::Misty);
            let misty = scenery.tick(1_000).params;
            assert_eq!(
                misty.len(),
                scenery.lock().bindings.codebook().bindings.len()
            );
            scenery.set_source(SceneSource::Ambient, Mood::Sunny);
            let sunny = scenery.tick(2_000).params;
            assert_ne!(misty, sunny, "{} shows the new mood at once", t.id);
        }
    }

    /// Every default binding must have a signal behind it once quotes arrive;
    /// volume alone needs time to warm up.
    #[test]
    fn no_default_binding_is_dead() {
        for t in &THEMES {
            let scenery = Scenery::new(t.id).unwrap();
            scenery.set_watchlist(vec![("TWSE:2330".parse().unwrap(), Market::TwStock)]);
            scenery.ingest(quote("TWSE:2330", -3.0));
            let params = scenery.tick(2_000).params;
            for b in default_bindings(t.id).unwrap() {
                let waits = b.signal.ends_with("volume_pace");
                assert!(
                    waits || params.contains_key(&b.param),
                    "{} {}",
                    t.id,
                    b.param
                );
            }
        }
    }

    #[test]
    fn every_builtin_theme_binds_only_declared_params() {
        for t in &THEMES {
            let (_, engine) = load_engine(t.id, None).unwrap();
            assert!(engine.undeclared_params().is_empty(), "{}", t.id);
            assert!(!engine.codebook().bindings.is_empty(), "{}", t.id);
            let manifest: serde_json::Value = serde_json::from_str(t.manifest).unwrap();
            let declared: BTreeSet<&str> = manifest["events"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|e| e["name"].as_str())
                .collect();
            for rule in &engine.codebook().events {
                assert!(
                    declared.contains(rule.play.as_str()),
                    "{}: {}",
                    t.id,
                    rule.play
                );
            }
        }
        assert!(load_engine("nope", None).is_err());
    }

    #[test]
    fn quotes_move_params_and_leak_nothing() {
        let s = Scenery::new("leek-field").unwrap();
        assert!(s.tick(1_000).params.is_empty(), "no data, no params");
        let id: AssetId = "TWSE:2330".parse().unwrap();
        s.set_watchlist(vec![(id, Market::Crypto)]);

        // +8% is 2.67 sigmas in a market that never closes: the first value applies at once.
        s.ingest(quote("TWSE:2330", 8.0));
        let up = s.tick(2_000);
        let high = 0.5 + 0.5 * (8.0f64 / 3.0 / 1.5).tanh();
        assert!((up.params["growth"] - high).abs() < 1e-9);
        assert!(up.events.is_empty());
        // Then the 20 s smoothing eases toward the new value, and the crash
        // plays the harvest event at once.
        s.ingest(quote("TWSE:2330", -8.0));
        let down = s.tick(3_000);
        let low = 1.0 - high;
        let eased = high + (low - high) * (1.0 - (-1_000.0f64 / 20_000.0).exp());
        assert!((down.params["growth"] - eased).abs() < 1e-9);
        assert_eq!(down.events, vec!["sickle_cut"]);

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
        s.set_watchlist(vec![("TWSE:2330".parse().unwrap(), Market::Crypto)]);
        s.ingest(quote("TWSE:2330", 10.0));
        s.tick(2_000);
        assert_eq!(s.apply_theme("aquarium", None), Ok("aquarium"));
        assert!(s.lock().params.is_empty());
        let f = s.tick(3_000);
        let expected = 0.5 + 0.5 * (10.0f64 / 3.0 / 1.5).tanh();
        assert!((f.params["buoyancy"] - expected).abs() < 1e-9);
        assert!(!f.params.contains_key("growth"));
        assert!(s.apply_theme("nope", None).is_err());
        assert_eq!(s.lock().theme_id, "aquarium");
    }

    #[test]
    fn validates_bindings_rejects_unknown_params_and_falls_back_when_damaged() {
        let defaults = default_bindings("leek-field").unwrap();
        assert!(validate_bindings("leek-field", &defaults).is_ok());

        // Reject unknown theme
        assert!(validate_bindings("nonexistent", &defaults).is_err());

        // Reject undeclared param
        let mut bad_param = defaults.clone();
        bad_param[0].param = "does_not_exist".into();
        assert!(validate_bindings("leek-field", &bad_param).is_err());

        // Reject empty signal
        let mut empty_sig = defaults.clone();
        empty_sig[0].signal = "   ".into();
        assert!(validate_bindings("leek-field", &empty_sig).is_err());

        // Reject invalid range (lo >= hi)
        let mut bad_range = defaults.clone();
        bad_range[0].range = Some([5.0, 2.0]);
        assert!(validate_bindings("leek-field", &bad_range).is_err());

        // Damaged saved bindings fall back cleanly to defaults
        let mut saved = BTreeMap::new();
        saved.insert("leek-field".into(), bad_param);
        assert_eq!(resolve_bindings(&saved, "leek-field").unwrap(), defaults);
    }

    #[test]
    fn reloading_active_bindings_immediately_reflects_in_next_frame() {
        let s = Scenery::new("leek-field").unwrap();
        s.set_watchlist(vec![("TWSE:2330".parse().unwrap(), Market::TwStock)]);
        s.ingest(quote("TWSE:2330", 4.0));
        let before = s.tick(2_000);
        assert!(before.params["growth"] > 0.8);

        // Invert `growth` binding -> frame should immediately flip to low growth
        let mut custom = default_bindings("leek-field").unwrap();
        for b in &mut custom {
            if b.param == "growth" {
                b.invert = true;
            }
        }
        let after = s
            .reload_active_bindings("leek-field", &custom, 3_000)
            .unwrap()
            .expect("active theme should emit immediate frame");
        assert!(after.params["growth"] < 0.2);
    }

    #[test]
    fn reset_bindings_restores_exact_default_and_clears_custom_entry() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path());
        let s = Scenery::new("leek-field").unwrap();

        let defaults = default_bindings("leek-field").unwrap();
        let mut custom = defaults.clone();
        custom[0].invert = true;
        store
            .update(|st| {
                st.bindings.insert("leek-field".into(), custom.clone());
            })
            .unwrap();
        assert!(store.get().bindings.contains_key("leek-field"));

        let restored = reset_bindings_inner(&s, &store, "leek-field", 2_000).unwrap();
        assert_eq!(restored, defaults);
        assert!(!store.get().bindings.contains_key("leek-field"));
        // Verify on-disk persistence after reopening store
        assert!(!Store::open(dir.path())
            .get()
            .bindings
            .contains_key("leek-field"));
    }

    fn rotation(mode: RotationMode, minutes: u32, themes: &[&str]) -> Rotation {
        Rotation {
            mode,
            interval_minutes: minutes,
            themes: themes.iter().map(|t| (*t).to_string()).collect(),
        }
    }

    #[test]
    fn rotation_keeps_known_gallery_themes_once() {
        let r = normalize_rotation(rotation(
            RotationMode::Random,
            0,
            &["aquarium", "nope", "layered-scene", "aquarium", "traveller"],
        ));
        assert_eq!(r.themes, ["aquarium", "traveller"]);
        assert_eq!(r.interval_minutes, MIN_ROTATION_MINUTES);
        let r = normalize_rotation(rotation(RotationMode::Sequential, 99_999, &[]));
        assert_eq!(r.interval_minutes, MAX_ROTATION_MINUTES);
    }

    #[test]
    fn sequential_rotation_wraps_and_random_never_repeats() {
        let list = ["starry-lake", "aquarium", "traveller"];
        let seq = rotation(RotationMode::Sequential, 5, &list);
        assert_eq!(next_in_rotation("starry-lake", &seq, 0), Some("aquarium"));
        assert_eq!(next_in_rotation("traveller", &seq, 0), Some("starry-lake"));
        assert_eq!(next_in_rotation("ink-flow", &seq, 0), Some("starry-lake"));
        let random = rotation(RotationMode::Random, 5, &list);
        let mut seen = BTreeSet::new();
        for n in 0..200 {
            let next = next_in_rotation("aquarium", &random, seed(n)).unwrap();
            assert_ne!(next, "aquarium");
            seen.insert(next);
        }
        assert_eq!(seen.len(), 2);
        let one = rotation(RotationMode::Random, 5, &["aquarium"]);
        assert_eq!(next_in_rotation("aquarium", &one, 1), None);
        assert_eq!(
            next_in_rotation("aquarium", &rotation(RotationMode::Off, 5, &list), 1),
            None
        );
    }

    #[test]
    fn rotation_counts_only_shown_time() {
        let s = Scenery::new("starry-lake").unwrap();
        let r = rotation(RotationMode::Sequential, 1, &["starry-lake", "aquarium"]);
        for _ in 0..59 {
            assert_eq!(s.rotation_due(&r, true, 1, 0), None);
        }
        // Hidden or previewed time does not count.
        assert_eq!(s.rotation_due(&r, false, 1, 0), None);
        s.set_preview(
            Some(BTreeMap::from([("waves".into(), 0.5)])),
            Some(60),
            None,
            0,
        )
        .unwrap();
        assert_eq!(s.rotation_due(&r, true, 1, 1_000), None);
        assert_eq!(s.rotation_due(&r, true, 1, 61_000), Some("aquarium"));
        // Applying a theme by hand starts the interval again.
        s.apply_theme("aquarium", None).unwrap();
        assert_eq!(s.rotation_due(&r, true, 59, 70_000), None);
        assert_eq!(s.rotation_due(&r, true, 1, 71_000), Some("starry-lake"));
        let off = rotation(RotationMode::Off, 1, &["starry-lake", "aquarium"]);
        assert_eq!(s.rotation_due(&off, true, 600, 80_000), None);
    }

    #[test]
    fn taiwan_indices_use_the_index_range() {
        let m = |s: &str| market_of(&s.parse().unwrap(), &[Market::TwStock]);
        assert_eq!(m("TWSE:IX0001"), Some(Market::GlobalIndex));
        assert_eq!(m("TWSE:2330"), Some(Market::TwStock));
    }

    #[test]
    fn wallpaper_preview_overrides_until_expiry_and_clears_cleanly() {
        let s = Scenery::new("traveller").unwrap();
        let mut params = BTreeMap::new();
        params.insert("warmth".into(), 1.5); // clamped to 1.0
        params.insert("clouds".into(), -0.5); // clamped to 0.0
        params.insert("undeclared".into(), 0.5); // ignored

        let (expires_at, immediate) = s
            .set_preview(Some(params), Some(60), Some("petal_gust".into()), 10_000)
            .unwrap();
        assert_eq!(expires_at, Some(70_000));
        assert_eq!(immediate.params.get("warmth"), Some(&1.0));
        assert_eq!(immediate.params.get("clouds"), Some(&0.0));
        assert!(!immediate.params.contains_key("undeclared"));
        assert_eq!(immediate.events, vec!["petal_gust"]);

        // Active before expiry
        let during = s.tick(30_000);
        assert_eq!(during.params.get("warmth"), Some(&1.0));
        assert!(during.events.is_empty());

        // Auto-reverts once expired
        let after = s.tick(70_000);
        assert!(s.lock().preview.is_none());
        assert_ne!(after.params.get("warmth"), Some(&1.0));

        // Explicit clear with None
        let (exp2, _) = s
            .set_preview(
                Some(BTreeMap::from([("warmth".into(), 0.08)])),
                Some(120),
                None,
                80_000,
            )
            .unwrap();
        assert_eq!(exp2, Some(200_000));
        let (cleared, _) = s.set_preview(None, None, None, 81_000).unwrap();
        assert_eq!(cleared, None);
        assert!(s.lock().preview.is_none());
        // No quotes yet, so nothing replaces the previewed look: the wallpaper must reload once.
        assert_eq!(s.take_preview_ended(), Some("traveller"));
        assert_eq!(s.take_preview_ended(), None);
    }

    #[test]
    fn volume_statuses_serialize_matching_ipc_contract() {
        let s = Scenery::new("traveller").unwrap();
        let btc: AssetId = "BINANCE:BTCUSDT".parse().unwrap();
        let eur: AssetId = "FX:EURUSD".parse().unwrap();
        s.set_watchlist(vec![
            (btc.clone(), Market::Crypto),
            (eur.clone(), Market::Fx),
        ]);

        let initial = s.volume_statuses(60_000);
        assert_eq!(
            initial.get("BINANCE:BTCUSDT"),
            Some(&VolumeStatusInfo::NoData)
        );
        assert_eq!(initial.get("FX:EURUSD"), Some(&VolumeStatusInfo::NoData));

        s.ingest(Quote {
            asset: eur.clone(),
            price: "1.08".parse().unwrap(),
            change_pct: 0.1,
            volume: None,
            ts: 60_000,
            delayed: false,
            day_high: None,
            day_low: None,
            volume_delta: Some(1.0),
            volume_is_ticks: true,
        });
        let warming = s.volume_statuses(120_000);
        assert_eq!(
            warming.get("FX:EURUSD"),
            Some(&VolumeStatusInfo::WarmingUp { is_ticks: true })
        );
        let json = serde_json::to_value(warming.get("FX:EURUSD").unwrap()).unwrap();
        assert_eq!(json["state"], "warming_up");
        assert_eq!(json["isTicks"], true);
    }
}
