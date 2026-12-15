//! Signal engine (W05): turns quotes into the standard signals listed in
//! docs/design.md ("標準訊號"). Signals are raw numbers plus a suggested
//! range; the binding engine (W06) maps them to 0..1 visual params.
//!
//! Signal keys follow the binding examples in the design doc:
//! `<ASSET>.<signal>` for one asset (`TWSE:2330.change_pct`),
//! `watchlist.<signal>` for the watchlist, and `portfolio_pnl`.

mod window;

pub use window::PriceWindow;

use rust_decimal::prelude::ToPrimitive;
use serde::Serialize;
use std::collections::BTreeMap;
use tickerscape_provider::{AssetId, Market, Quote};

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

/// Default full-scale daily move, in percent, per market (design doc: stocks ±5%, crypto ±10%).
pub fn change_range(market: Market) -> f64 {
    match market {
        Market::Crypto => 10.0,
        Market::UsStock | Market::TwStock => 5.0,
        Market::CrudeOil => 4.0,
        Market::PreciousMetal | Market::GlobalIndex => 3.0,
        Market::Fx => 1.0,
    }
}

#[derive(Debug, Clone)]
struct Tracked {
    market: Market,
    window: PriceWindow,
    last: Option<Quote>,
}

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
                last: None,
            });
            next.insert(id, Tracked { market, ..tracked });
        }
        self.assets = next;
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
        if let Some(price) = quote.price.to_f64() {
            t.window.push(quote.ts, price);
        }
        t.last = Some(quote);
    }

    /// Every signal that has enough data at `now` (Unix ms).
    pub fn compute(&self, now: i64) -> Vec<SignalValue> {
        let c = &self.config;
        let mut out = Vec::new();
        let mut changes = Vec::new();
        let mut vols = Vec::new();

        for (id, t) in &self.assets {
            let Some(q) = &t.last else { continue };
            let range = change_range(t.market);
            out.push(sig(format!("{id}.change_pct"), q.change_pct, -range, range));
            changes.push(q.change_pct / range);

            if let Some(v) = t.window.change_pct(now, c.intraday_span_ms) {
                let r = range / 4.0;
                out.push(sig(format!("{id}.change_intraday"), v, -r, r));
            }
            if let Some(v) =
                t.window
                    .volatility_pct(now, c.volatility_span_ms, c.min_volatility_returns)
            {
                // Until 30-day history exists (W02 cache), scale against a fixed
                // fraction of the daily range instead of a percentile.
                let full = range / 10.0;
                out.push(sig(format!("{id}.volatility"), v, 0.0, full));
                vols.push((v / full).min(1.0));
            }
            if let (Some(alert), Some(price)) = (self.alerts.get(id), q.price.to_f64()) {
                if alert.is_finite() && *alert > 0.0 {
                    let dist = ((price - alert).abs() / alert * 100.0 / range).min(1.0);
                    out.push(sig(format!("{id}.distance_to_alert"), dist, 0.0, 1.0));
                }
            }
        }

        if !changes.is_empty() {
            let n = changes.len() as f64;
            let up = changes.iter().filter(|c| **c > 0.0).count() as f64;
            out.push(sig("watchlist.breadth".into(), up / n, 0.0, 1.0));
            let mean = changes.iter().sum::<f64>() / n;
            out.push(sig(
                "watchlist.change".into(),
                mean.clamp(-1.0, 1.0),
                -1.0,
                1.0,
            ));
        }
        if !vols.is_empty() {
            let mean = vols.iter().sum::<f64>() / vols.len() as f64;
            out.push(sig("watchlist.volatility".into(), mean, 0.0, 1.0));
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

    #[test]
    fn per_asset_and_watchlist_signals() {
        let mut e = engine();
        e.ingest(quote("TWSE:2330", 1050, 2.0, 0));
        e.ingest(quote("BINANCE:BTCUSDT", 90_000, -4.0, 0));
        e.ingest(quote("NASDAQ:AAPL", 200, 1.0, 0)); // not watched

        let s = e.compute(0);
        let tw = get(&s, "TWSE:2330.change_pct").unwrap();
        assert_eq!((tw.value, tw.min, tw.max), (2.0, -5.0, 5.0));
        assert_eq!(get(&s, "BINANCE:BTCUSDT.change_pct").unwrap().max, 10.0);
        assert!(get(&s, "NASDAQ:AAPL.change_pct").is_none());
        assert_eq!(get(&s, "watchlist.breadth").unwrap().value, 0.5);
        // (2/5 + -4/10) / 2 = 0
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
    fn portfolio_and_alerts() {
        let mut e = engine();
        e.set_holdings([(id("TWSE:2330"), 1000.0)]);
        e.set_alerts([(id("TWSE:2330"), 1000.0)]);
        // Up 5% from 1000 to 1050.
        e.ingest(quote("TWSE:2330", 1050, 5.0, 0));
        let s = e.compute(0);
        assert!((get(&s, "portfolio_pnl").unwrap().value - 5.0).abs() < 1e-9);
        // 5% away from the alert, full scale 5% for Taiwan stocks.
        assert!((get(&s, "TWSE:2330.distance_to_alert").unwrap().value - 1.0).abs() < 1e-9);
    }

    #[test]
    fn watchlist_change_keeps_history() {
        let mut e = engine();
        e.ingest(quote("TWSE:2330", 1000, 0.0, 0));
        e.set_watchlist([(id("TWSE:2330"), Market::TwStock)]);
        assert!(get(&e.compute(0), "TWSE:2330.change_pct").is_some());
        assert!(get(&e.compute(0), "BINANCE:BTCUSDT.change_pct").is_none());
    }
}
