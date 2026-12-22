//! Signal engine (W05): turns quotes into the standard signals listed in
//! docs/design.md ("標準訊號"). Signals are raw numbers plus a suggested
//! range; the binding engine (W06) maps them to 0..1 visual params.
//!
//! Signal keys follow the binding examples in the design doc:
//! `<ASSET>.<signal>` for one asset (`TWSE:2330.change_pct`),
//! `watchlist.<signal>` for the watchlist, and `portfolio_pnl`.

mod ambient;
mod volume;
mod window;

pub use ambient::{ambient, Mood};
pub use volume::{VolumeStatus, VolumeWindow};
pub use window::PriceWindow;

use rust_decimal::prelude::ToPrimitive;
use serde::Serialize;
use std::collections::BTreeMap;
use tickerscape_provider::{is_market_closed, AssetId, Market, Quote};

const MINUTE: i64 = 60_000;

#[derive(Debug, Clone)]
pub struct Config {
    /// How far back the intraday change looks.
    pub intraday_span_ms: i64,
    /// How far back volatility looks.
    pub volatility_span_ms: i64,
    pub min_volatility_returns: usize,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            intraday_span_ms: 15 * MINUTE,
            volatility_span_ms: 30 * MINUTE,
            min_volatility_returns: 5,
        }
    }
}

/// A computed signal and the range the binding engine should treat as full scale.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SignalValue {
    pub key: String,
    pub value: f64,
    pub min: f64,
    pub max: f64,
}

/// A normal day's move for a market: the standard deviation of daily returns,
/// in percent (decision 0022). Signals are measured in multiples of it, so a
/// usual day is visible on screen without needing any stored history.
pub fn daily_sigma(market: Market) -> f64 {
    match market {
        Market::Crypto => 3.0,
        Market::CrudeOil => 2.0,
        Market::UsStock | Market::TwStock => 1.5,
        Market::GlobalIndex => 1.0,
        Market::PreciousMetal => 0.9,
        Market::Fx => 0.5,
    }
}

/// Trading minutes in one day, to turn the daily sigma into a per-minute one.
pub fn trading_minutes(market: Market) -> f64 {
    match market {
        Market::Crypto | Market::Fx => 1440.0,
        Market::CrudeOil | Market::PreciousMetal => 1380.0,
        Market::UsStock | Market::GlobalIndex => 390.0,
        Market::TwStock => 270.0,
    }
}

/// Day strength (in sigmas) inside which an asset counts as flat for breadth.
const FLAT_BAND: f64 = 0.25;
/// A normal day's high-low range, in daily sigmas.
const NORMAL_RANGE: f64 = 1.6;
/// Full scale of `volatility`: twice the normal level.
const VOLATILITY_FULL: f64 = 2.0;
/// Scale of the S-curve from strength to `watchlist.change`.
const CHANGE_SOFTNESS: f64 = 1.5;
/// `watchlist.downside` on a flat day: a little haze, as in the theme previews.
const DOWNSIDE_REST: f64 = 0.28;

/// How gloomy the day is, 0..1, from its strength in sigmas (decision 0024). It
/// rises quickly on falling days and clears slowly on rising ones.
pub(crate) fn downside(strength: f64) -> f64 {
    let slope = if strength < 0.0 { 0.3 } else { 0.1 };
    (DOWNSIDE_REST - slope * strength).clamp(0.0, 1.0)
}

/// Once a market closes, its day keeps this share of its effect on the picture:
/// enough to tell how it went, without a storm that lasts all night.
const CLOSED_WEIGHT: f64 = 0.5;

/// Momentum is clamped to this many sigmas before it adds to strength.
const MOMENTUM_CLAMP: f64 = 1.5;
const MOMENTUM_WEIGHT: f64 = 0.5;

#[derive(Debug, Clone)]
struct Tracked {
    market: Market,
    window: PriceWindow,
    volume: VolumeWindow,
    last: Option<Quote>,
    /// Session high and low: the last range a source sent, widened by the
    /// prices seen since (live trade streams send no range).
    range: Option<DayRange>,
}

#[derive(Debug, Clone, Copy)]
struct DayRange {
    high: f64,
    low: f64,
    /// When the source last sent a range, Unix ms.
    since: i64,
}

/// A range older than this is from an earlier session and is dropped.
const RANGE_MAX_AGE_MS: i64 = 20 * 60 * MINUTE;

/// Holds recent quotes for the watchlist and computes signals on demand.
#[derive(Debug, Clone)]
pub struct SignalEngine {
    config: Config,
    assets: BTreeMap<AssetId, Tracked>,
    /// Quantity held per asset, for `portfolio_pnl`.
    holdings: BTreeMap<AssetId, f64>,
    /// Alert price per asset, for `distance_to_alert`.
    alerts: BTreeMap<AssetId, f64>,
}

impl SignalEngine {
    pub fn new(config: Config) -> Self {
        Self {
            config,
            assets: BTreeMap::new(),
            holdings: BTreeMap::new(),
            alerts: BTreeMap::new(),
        }
    }

    /// Replaces the watchlist; history of assets that stay is kept.
    pub fn set_watchlist(&mut self, assets: impl IntoIterator<Item = (AssetId, Market)>) {
        let max_age = self
            .config
            .intraday_span_ms
            .max(self.config.volatility_span_ms)
            + MINUTE;
        let mut next = BTreeMap::new();
        for (id, market) in assets {
            let tracked = self.assets.remove(&id).unwrap_or_else(|| Tracked {
                market,
                window: PriceWindow::new(max_age),
                volume: VolumeWindow::new(),
                last: None,
                range: None,
            });
            next.insert(id, Tracked { market, ..tracked });
        }
        self.assets = next;
    }

    pub fn last_quote(&self, asset: &AssetId) -> Option<&Quote> {
        self.assets.get(asset)?.last.as_ref()
    }

    /// Whether the market of a watched asset is closed at `now` (Unix ms).
    pub fn is_closed(&self, asset: &AssetId, now: i64) -> bool {
        let t = self.assets.get(asset);
        t.is_some_and(|t| is_market_closed(t.market, now))
    }

    /// Resets one asset's volume warm-up (e.g. when its data source changes on failover).
    pub fn reset_volume(&mut self, asset: &AssetId) {
        if let Some(t) = self.assets.get_mut(asset) {
            t.volume.reset();
        }
    }

    /// Resets volume warm-up for all watched assets (fallback when source-change notifications lag).
    pub fn reset_all_volumes(&mut self) {
        for t in self.assets.values_mut() {
            t.volume.reset();
        }
    }

    /// Returns an asset's volume-pace status at `now` (Unix ms) for UI display.
    pub fn volume_status(&self, asset: &AssetId, now: i64) -> VolumeStatus {
        self.assets
            .get(asset)
            .map_or(VolumeStatus::NoData, |t| t.volume.status(now))
    }

    /// Returns the volume-pace status for every watched asset at `now` (Unix ms).
    pub fn volume_statuses(&self, now: i64) -> BTreeMap<AssetId, VolumeStatus> {
        self.assets
            .iter()
            .map(|(id, t)| (id.clone(), t.volume.status(now)))
            .collect()
    }

    pub fn set_holdings(&mut self, holdings: impl IntoIterator<Item = (AssetId, f64)>) {
        self.holdings = holdings.into_iter().collect();
    }

    pub fn set_alerts(&mut self, alerts: impl IntoIterator<Item = (AssetId, f64)>) {
        self.alerts = alerts.into_iter().collect();
    }

    /// Feeds one quote. Quotes for assets not on the watchlist are ignored.
    pub fn ingest(&mut self, quote: Quote) {
        let Some(t) = self.assets.get_mut(&quote.asset) else {
            return;
        };
        let price = quote.price.to_f64();
        if let Some(p) = price {
            t.window.push(quote.ts, p);
        }
        if let Some(delta) = quote.volume_delta {
            t.volume.push(quote.ts, delta, quote.volume_is_ticks);
        }
        let sent = quote
            .day_high
            .and_then(|h| h.to_f64())
            .zip(quote.day_low.and_then(|l| l.to_f64()))
            .filter(|(h, l)| l.is_finite() && h.is_finite() && *l > 0.0 && h >= l);
        if let Some((high, low)) = sent {
            t.range = Some(DayRange {
                high,
                low,
                since: quote.ts,
            });
        } else if t
            .range
            .is_some_and(|r| quote.ts - r.since > RANGE_MAX_AGE_MS)
        {
            t.range = None;
        }
        if let (Some(r), Some(p)) = (t.range.as_mut(), price) {
            if p.is_finite() && p > 0.0 {
                r.high = r.high.max(p);
                r.low = r.low.min(p);
            }
        }
        t.last = Some(quote);
    }

    /// Every signal that has enough data at `now` (Unix ms).
    ///
    /// Everything is available from the first quote: strength comes from the
    /// day change, and volatility starts from it until enough minutes of
    /// in-memory quotes exist (decision 0022). Nothing is stored.
    pub fn compute(&self, now: i64) -> Vec<SignalValue> {
        let c = &self.config;
        let mut out = Vec::new();
        let mut strengths = Vec::new();
        let mut momenta = Vec::new();
        let mut vols = Vec::new();
        let mut paces = Vec::new();
        let (mut up, mut flat, mut closed) = (0usize, 0usize, 0usize);

        for (id, t) in &self.assets {
            let Some(q) = &t.last else { continue };
            if !q.change_pct.is_finite() {
                continue;
            }
            let sigma = daily_sigma(t.market);
            let z = q.change_pct / sigma;
            out.push(sig(
                format!("{id}.change_pct"),
                q.change_pct,
                -3.0 * sigma,
                3.0 * sigma,
            ));
            let shut = is_market_closed(t.market, now);
            let weight = if shut { CLOSED_WEIGHT } else { 1.0 };
            strengths.push(z * weight);
            closed += usize::from(shut);
            if z > FLAT_BAND {
                up += 1;
            } else if z >= -FLAT_BAND {
                flat += 1;
            }

            if let Some(v) = t.window.change_pct(now, c.intraday_span_ms) {
                out.push(sig(format!("{id}.change_intraday"), v, -sigma, sigma));
                momenta.push(v / sigma);
            }

            let vol = volatility(t, z, now, c);
            out.push(sig(format!("{id}.volatility"), vol, 0.0, VOLATILITY_FULL));
            vols.push((vol / VOLATILITY_FULL).min(1.0) * weight);

            if let Some(pace) = t.volume.pace(now) {
                out.push(sig(format!("{id}.volume_pace"), pace, -1.0, 1.0));
                paces.push(pace);
            }

            if let (Some(alert), Some(price)) = (self.alerts.get(id), q.price.to_f64()) {
                if alert.is_finite() && *alert > 0.0 {
                    let dist = ((price - alert).abs() / alert * 100.0 / (3.0 * sigma)).min(1.0);
                    out.push(sig(format!("{id}.distance_to_alert"), dist, 0.0, 1.0));
                }
            }
        }

        if !strengths.is_empty() {
            let n = strengths.len() as f64;
            out.push(sig(
                "watchlist.breadth".into(),
                (up as f64 + 0.5 * flat as f64) / n,
                0.0,
                1.0,
            ));
            out.push(sig("watchlist.closed".into(), closed as f64 / n, 0.0, 1.0));
            let mut strength = strengths.iter().sum::<f64>() / n;
            if !momenta.is_empty() {
                let m = momenta.iter().sum::<f64>() / momenta.len() as f64;
                out.push(sig("watchlist.momentum".into(), m, -1.0, 1.0));
                strength += MOMENTUM_WEIGHT * m.clamp(-MOMENTUM_CLAMP, MOMENTUM_CLAMP);
            }
            out.push(sig("watchlist.strength".into(), strength, -3.0, 3.0));
            out.push(sig(
                "watchlist.downside".into(),
                downside(strength),
                0.0,
                1.0,
            ));
            out.push(sig(
                "watchlist.change".into(),
                (strength / CHANGE_SOFTNESS).tanh(),
                -1.0,
                1.0,
            ));
        }
        if !vols.is_empty() {
            let mean = vols.iter().sum::<f64>() / vols.len() as f64;
            out.push(sig("watchlist.volatility".into(), mean, 0.0, 1.0));
        }
        if !paces.is_empty() {
            let mean = paces.iter().sum::<f64>() / paces.len() as f64;
            out.push(sig("watchlist.volume_pace".into(), mean, -1.0, 1.0));
        }
        if let Some(pnl) = self.portfolio_pnl() {
            out.push(sig("portfolio_pnl".into(), pnl, -5.0, 5.0));
        }
        out
    }

    /// Day P&L of the holdings, in percent of their value at the previous close.
    fn portfolio_pnl(&self) -> Option<f64> {
        let mut prev_total = 0.0;
        let mut now_total = 0.0;
        for (id, qty) in &self.holdings {
            let q = self.assets.get(id)?.last.as_ref()?;
            let price = q.price.to_f64()?;
            let prev = price / (1.0 + q.change_pct / 100.0);
            prev_total += qty * prev;
            now_total += qty * price;
        }
        (prev_total > 0.0).then(|| (now_total / prev_total - 1.0) * 100.0)
    }
}

/// Volatility as a multiple of a normal day's (1.0 = normal).
///
/// Starts from the day move, then blends in the minute-by-minute measure as
/// in-memory quotes cover more of the volatility span.
fn volatility(t: &Tracked, z: f64, now: i64, c: &Config) -> f64 {
    let sigma = daily_sigma(t.market);
    let mut instant = z.abs() / NORMAL_RANGE;
    // With the session range, use it: a day that swung both ways is volatile
    // even if it closes flat.
    let prev_close = t.last.as_ref().and_then(|q| {
        let p = q.price.to_f64()?;
        let prev = p / (1.0 + q.change_pct / 100.0);
        (prev.is_finite() && prev > 0.0).then_some(prev)
    });
    if let (Some(r), Some(prev)) = (t.range, prev_close) {
        let range_pct = (r.high - r.low) / prev * 100.0;
        instant = instant.max(range_pct / (NORMAL_RANGE * sigma));
    }
    let Some((per_minute, covered)) =
        t.window
            .minute_volatility(now, c.volatility_span_ms, c.min_volatility_returns)
    else {
        return instant;
    };
    let normal = sigma / 100.0 / trading_minutes(t.market).sqrt();
    let measured = per_minute / normal;
    let w = (covered * MINUTE as f64 / c.volatility_span_ms as f64).clamp(0.0, 1.0);
    instant * (1.0 - w) + measured * w
}

fn sig(key: String, value: f64, min: f64, max: f64) -> SignalValue {
    SignalValue {
        key,
        value,
        min,
        max,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::Decimal;

    fn id(s: &str) -> AssetId {
        s.parse().unwrap()
    }

    fn quote(asset: &str, price: i64, change_pct: f64, ts: i64) -> Quote {
        Quote {
            asset: id(asset),
            price: Decimal::from(price),
            change_pct,
            volume: None,
            ts,
            delayed: false,
            day_high: None,
            day_low: None,
            volume_delta: None,
            volume_is_ticks: false,
        }
    }

    fn get<'a>(v: &'a [SignalValue], key: &str) -> Option<&'a SignalValue> {
        v.iter().find(|s| s.key == key)
    }

    fn engine() -> SignalEngine {
        let mut e = SignalEngine::new(Config::default());
        e.set_watchlist([
            (id("TWSE:2330"), Market::TwStock),
            (id("BINANCE:BTCUSDT"), Market::Crypto),
        ]);
        e
    }

    /// Tuesday 2026-06-16 10:00 in Taipei, when every market used here is open.
    const OPEN: i64 = 1_781_575_200_000;

    #[test]
    fn per_asset_and_watchlist_signals() {
        let mut e = engine();
        e.ingest(quote("TWSE:2330", 1050, 2.0, OPEN));
        e.ingest(quote("BINANCE:BTCUSDT", 90_000, -4.0, OPEN));
        e.ingest(quote("NASDAQ:AAPL", 200, 1.0, OPEN)); // not watched

        let s = e.compute(OPEN);
        let tw = get(&s, "TWSE:2330.change_pct").unwrap();
        assert_eq!((tw.value, tw.min, tw.max), (2.0, -4.5, 4.5));
        assert_eq!(get(&s, "BINANCE:BTCUSDT.change_pct").unwrap().max, 9.0);
        assert!(get(&s, "NASDAQ:AAPL.change_pct").is_none());
        assert_eq!(get(&s, "watchlist.breadth").unwrap().value, 0.5);
        // (2/1.5 + -4/3) / 2 = 0 sigmas
        assert!(get(&s, "watchlist.strength").unwrap().value.abs() < 1e-9);
        assert!(get(&s, "watchlist.change").unwrap().value.abs() < 1e-9);
        assert!(get(&s, "portfolio_pnl").is_none());
    }

    #[test]
    fn intraday_change_and_volatility_need_history() {
        let mut e = engine();
        e.ingest(quote("TWSE:2330", 1000, 0.0, 0));
        assert!(get(&e.compute(0), "TWSE:2330.change_intraday").is_none());

        let prices = [1000, 1002, 999, 1004, 1001, 1006, 1003, 1010];
        for (i, p) in prices.iter().enumerate() {
            e.ingest(quote("TWSE:2330", *p, 1.0, i as i64 * 3 * MINUTE));
        }
        let now = 7 * 3 * MINUTE;
        let s = e.compute(now);
        let intraday = get(&s, "TWSE:2330.change_intraday").unwrap();
        // 15 minutes back from minute 21 is minute 6 (price 999).
        assert!((intraday.value - (1010.0 / 999.0 - 1.0) * 100.0).abs() < 1e-9);
        assert!(get(&s, "TWSE:2330.volatility").unwrap().value > 0.0);
        assert!(get(&s, "watchlist.volatility").is_some());
    }

    #[test]
    fn falling_days_are_gloomy() {
        assert!((downside(0.0) - 0.28).abs() < 1e-9);
        assert!((downside(-2.0) - 0.88).abs() < 1e-9);
        assert!((downside(2.0) - 0.08).abs() < 1e-9);
        assert_eq!(downside(-9.0), 1.0);
        assert_eq!(downside(9.0), 0.0);
        let mut e = SignalEngine::new(Config::default());
        assert!(e.compute(0).is_empty());
        e.set_watchlist([(id("TWSE:2330"), Market::TwStock)]);
        e.set_holdings([]);
        assert!(!e.compute(0).iter().any(|s| s.key == "watchlist.downside"));
    }

    #[test]
    fn a_closed_market_calms_down_but_still_tells_the_day() {
        // Ten hours later the market in Taipei is closed.
        let (open, shut) = (OPEN, OPEN + 600 * MINUTE);
        let mut e = SignalEngine::new(Config::default());
        e.set_watchlist([
            (id("TWSE:2330"), Market::TwStock),
            (id("TWSE:0050"), Market::TwStock),
        ]);
        e.ingest(quote("TWSE:2330", 1000, -4.5, open));
        e.ingest(quote("TWSE:0050", 100, -4.5, open));
        let at = |now, key| get(&e.compute(now), key).unwrap().value;
        assert_eq!(at(open, "watchlist.closed"), 0.0);
        assert_eq!(at(shut, "watchlist.closed"), 1.0);
        assert!((at(open, "watchlist.strength") + 3.0).abs() < 1e-9);
        assert!((at(shut, "watchlist.strength") + 1.5).abs() < 1e-9);
        assert!(at(shut, "watchlist.volatility") < at(open, "watchlist.volatility"));
        assert!(at(shut, "watchlist.downside") > downside(0.0) + 0.3);
        // The numbers of a single asset stay what they are.
        assert_eq!(at(shut, "TWSE:2330.change_pct"), -4.5);
        assert!(e.is_closed(&id("TWSE:2330"), shut) && !e.is_closed(&id("TWSE:2330"), open));
    }

    #[test]
    fn portfolio_and_alerts() {
        let mut e = engine();
        e.set_holdings([(id("TWSE:2330"), 1000.0)]);
        e.set_alerts([(id("TWSE:2330"), 1000.0)]);
        // Up 5% from 1000 to 1050.
        e.ingest(quote("TWSE:2330", 1050, 5.0, 0));
        let s = e.compute(0);
        assert!((get(&s, "portfolio_pnl").unwrap().value - 5.0).abs() < 1e-9);
        // 5% away from the alert, full scale 3 sigmas (4.5%) for Taiwan stocks.
        assert!((get(&s, "TWSE:2330.distance_to_alert").unwrap().value - 1.0).abs() < 1e-9);
    }

    #[test]
    fn a_usual_day_is_visible_from_the_first_quote() {
        let mut e = SignalEngine::new(Config::default());
        e.set_watchlist([(id("TWSE:2330"), Market::TwStock)]);
        // One normal day's move: one sigma.
        e.ingest(quote("TWSE:2330", 1015, 1.5, OPEN));
        let s = e.compute(OPEN);
        assert!((get(&s, "watchlist.strength").unwrap().value - 1.0).abs() < 1e-9);
        let change = get(&s, "watchlist.change").unwrap().value;
        // Mapped to 0..1 over -1..1 this is about 0.79, not 0.65 as with a ±5% scale.
        assert!(((change + 1.0) / 2.0 - 0.79).abs() < 0.01, "{change}");
        // Volatility exists at once, from the day move alone.
        let vol = get(&s, "TWSE:2330.volatility").unwrap().value;
        assert!((vol - 1.0 / NORMAL_RANGE).abs() < 1e-9);
    }

    #[test]
    fn opening_volatility_uses_the_session_range() {
        let mut e = SignalEngine::new(Config::default());
        e.set_watchlist([(id("TWSE:2330"), Market::TwStock)]);
        // Closes flat after swinging 2.4% (1000 → 1012 / 988): one normal range.
        let mut q = quote("TWSE:2330", 1000, 0.0, 0);
        q.day_high = Some(Decimal::from(1012));
        q.day_low = Some(Decimal::from(988));
        e.ingest(q);
        let vol = get(&e.compute(0), "TWSE:2330.volatility").unwrap().value;
        assert!((vol - 1.0).abs() < 1e-9, "{vol}");

        // A live trade without a range widens the kept one.
        e.ingest(quote("TWSE:2330", 1024, 2.4, MINUTE));
        let vol = get(&e.compute(MINUTE), "TWSE:2330.volatility")
            .unwrap()
            .value;
        let expected = (1024.0 - 988.0) / 1000.0 * 100.0 / (NORMAL_RANGE * 1.5);
        assert!((vol - expected).abs() < 1e-9, "{vol}");

        // A day later the old range is dropped.
        e.ingest(quote("TWSE:2330", 1024, 0.0, 24 * 60 * MINUTE));
        let vol = get(&e.compute(24 * 60 * MINUTE), "TWSE:2330.volatility")
            .unwrap()
            .value;
        assert!(vol.abs() < 1e-9, "{vol}");
    }

    #[test]
    fn breadth_counts_tiny_moves_as_flat() {
        let mut e = SignalEngine::new(Config::default());
        e.set_watchlist([
            (id("TWSE:2330"), Market::TwStock),
            (id("TWSE:2317"), Market::TwStock),
            (id("NASDAQ:AAPL"), Market::UsStock),
            (id("NASDAQ:MSFT"), Market::UsStock),
        ]);
        e.ingest(quote("TWSE:2330", 1, 0.01, 0));
        e.ingest(quote("TWSE:2317", 1, -0.02, 0));
        e.ingest(quote("NASDAQ:AAPL", 1, 1.0, 0));
        e.ingest(quote("NASDAQ:MSFT", 1, -1.0, 0));
        // Two flat (half each), one up, one down.
        let b = get(&e.compute(0), "watchlist.breadth").unwrap().value;
        assert!((b - 0.5).abs() < 1e-9, "{b}");
    }

    #[test]
    fn momentum_adds_to_strength_and_volatility_moves_to_measured() {
        let mut e = SignalEngine::new(Config::default());
        e.set_watchlist([(id("TWSE:2330"), Market::TwStock)]);
        // Flat day, then a steady climb of 0.1% a minute for 40 minutes.
        let mut p = 1000.0;
        for m in 0..=40 {
            let q = Quote {
                asset: id("TWSE:2330"),
                price: Decimal::from_f64_retain(p).unwrap(),
                change_pct: (p / 1000.0 - 1.0) * 100.0,
                volume: None,
                ts: m * MINUTE,
                delayed: false,
                day_high: None,
                day_low: None,
                volume_delta: None,
                volume_is_ticks: false,
            };
            e.ingest(q);
            p *= 1.001;
        }
        let s = e.compute(40 * MINUTE);
        let day = get(&s, "TWSE:2330.change_pct").unwrap().value / 1.5;
        let momentum = get(&s, "watchlist.momentum").unwrap().value;
        // 15 minutes of +0.1% is about 1.5% = one sigma.
        assert!((momentum - 1.0).abs() < 0.02, "{momentum}");
        let strength = get(&s, "watchlist.strength").unwrap().value;
        assert!((strength - (day + 0.5 * momentum)).abs() < 1e-9);
        // 30 minutes covered: volatility is fully the measured one, about
        // 0.1% a minute against a normal 1.5% / sqrt(270) = 0.091%.
        let vol = get(&s, "TWSE:2330.volatility").unwrap().value;
        let expected = 0.001_f64.ln_1p() / (0.015 / 270f64.sqrt());
        assert!((vol - expected).abs() < 0.01, "{vol} vs {expected}");
    }

    #[test]
    fn watchlist_change_keeps_history() {
        let mut e = engine();
        e.ingest(quote("TWSE:2330", 1000, 0.0, 0));
        e.set_watchlist([(id("TWSE:2330"), Market::TwStock)]);
        assert!(get(&e.compute(0), "TWSE:2330.change_pct").is_some());
        assert!(get(&e.compute(0), "BINANCE:BTCUSDT.change_pct").is_none());
    }

    #[test]
    fn volume_pace_averages_ready_assets_and_resets_per_asset() {
        let mut e = SignalEngine::new(Config::default());
        e.set_watchlist([
            (id("BINANCE:BTCUSDT"), Market::Crypto),
            (id("FX:EURUSD"), Market::Fx),
            (id("SPOT:XAUUSD"), Market::PreciousMetal),
        ]);

        // Feed 20 minutes: BTC steady (pace ~ 0), EURUSD ticks surge 4x (pace ~ +1), XAU no volume.
        for m in 0..20i64 {
            let mut btc = quote("BINANCE:BTCUSDT", 90_000, 0.0, m * MINUTE + 5_000);
            btc.volume_delta = Some(100.0);
            e.ingest(btc);

            let mut fx = quote("FX:EURUSD", 1, 0.0, m * MINUTE + 5_000);
            fx.volume_delta = Some(if m < 15 { 10.0 } else { 40.0 });
            fx.volume_is_ticks = true;
            e.ingest(fx);

            e.ingest(quote("SPOT:XAUUSD", 2600, 0.0, m * MINUTE + 5_000));
        }

        // During warm-up (14m), no volume_pace is emitted.
        let early = e.compute(14 * MINUTE);
        assert!(get(&early, "BINANCE:BTCUSDT.volume_pace").is_none());
        assert!(get(&early, "watchlist.volume_pace").is_none());

        // At 20m, BTC (~0) and FX (~+1) are ready; XAU has NoData and is excluded from the mean.
        let s = e.compute(20 * MINUTE);
        let btc_p = get(&s, "BINANCE:BTCUSDT.volume_pace").unwrap().value;
        let fx_p = get(&s, "FX:EURUSD.volume_pace").unwrap().value;
        let wl_p = get(&s, "watchlist.volume_pace").unwrap().value;
        assert!(btc_p.abs() < 1e-6, "btc_p={btc_p}");
        assert!(fx_p > 0.9, "fx_p={fx_p}");
        assert!((wl_p - (btc_p + fx_p) / 2.0).abs() < 1e-9);
        assert!(get(&s, "SPOT:XAUUSD.volume_pace").is_none());
        assert_eq!(
            e.volume_status(&id("SPOT:XAUUSD"), 20 * MINUTE),
            VolumeStatus::NoData
        );

        // Resetting FX returns it cleanly to NoData; BTC remains ready.
        e.reset_volume(&id("FX:EURUSD"));
        let after = e.compute(20 * MINUTE);
        assert!(get(&after, "FX:EURUSD.volume_pace").is_none());
        assert_eq!(
            e.volume_status(&id("FX:EURUSD"), 20 * MINUTE),
            VolumeStatus::NoData
        );
        assert!(get(&after, "BINANCE:BTCUSDT.volume_pace").is_some());
        assert!((get(&after, "watchlist.volume_pace").unwrap().value - btc_p).abs() < 1e-9);
    }
}
