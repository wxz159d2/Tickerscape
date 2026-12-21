//! Binance public market data (tier B: no account, no key).
//!
//! Uses the market-data-only hosts `data-stream.binance.vision` (WebSocket) and
//! `data-api.binance.vision` (REST). Quotes come from the `@miniTicker`
//! stream; change is against the 24-hour rolling open, the usual reference for
//! crypto, which trades around the clock. Each asset also subscribes to
//! `@kline_1m` on the same connection: the miniTicker volume is a rolling
//! 24-hour total, so per-quote volume comes from the minute candles instead.

use async_trait::async_trait;
use futures_util::StreamExt;
use rust_decimal::Decimal;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;
use tickerscape_hub::Backoff;
use tickerscape_provider::*;
use tokio::sync::Mutex;
use tokio::time::Instant;
use tokio_tungstenite::tungstenite::Message;

const WS_BASE: &str = "wss://data-stream.binance.vision/stream?streams=";
const REST_BASE: &str = "https://data-api.binance.vision";
const EXCHANGE: &str = "BINANCE";
/// Binance closes stream connections after 24 hours; reconnect a bit earlier.
const MAX_CONNECTION: Duration = Duration::from_secs(23 * 3600);
const MAX_STREAMS: u32 = 1024;
/// `@miniTicker` and `@kline_1m` for each asset.
const STREAMS_PER_ASSET: u32 = 2;
const PAIRS_PATH: &str =
    "/api/v3/exchangeInfo?permissions=SPOT&symbolStatus=TRADING&showPermissionSets=false";
/// New listings are rare, and the list is a few megabytes.
const PAIRS_MAX_AGE: Duration = Duration::from_secs(3600);

type Pairs = Arc<Vec<Pair>>;

pub struct Binance {
    http: reqwest::Client,
    pairs: Mutex<Option<(Instant, Pairs)>>,
}

impl Default for Binance {
    fn default() -> Self {
        Self::new()
    }
}

impl Binance {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_default();
        Self {
            http,
            pairs: Mutex::new(None),
        }
    }

    /// Every pair trading now, cached.
    async fn pairs(&self) -> Result<Pairs, AdapterError> {
        let mut cache = self.pairs.lock().await;
        if let Some((at, pairs)) = cache.as_ref() {
            if at.elapsed() < PAIRS_MAX_AGE {
                return Ok(pairs.clone());
            }
        }
        let info: ExchangeInfo = self.get_json(PAIRS_PATH).await?;
        let pairs = Arc::new(info.symbols);
        *cache = Some((Instant::now(), pairs.clone()));
        Ok(pairs)
    }

    async fn get_json<T: for<'de> Deserialize<'de>>(&self, path: &str) -> Result<T, AdapterError> {
        let resp = self
            .http
            .get(format!("{REST_BASE}{path}"))
            .send()
            .await
            .map_err(|e| AdapterError::Network(e.to_string()))?;
        let status = resp.status();
        if status.as_u16() == 429 || status.as_u16() == 418 {
            return Err(AdapterError::RateLimited);
        }
        if !status.is_success() {
            return Err(AdapterError::Rejected(status.to_string()));
        }
        resp.json()
            .await
            .map_err(|e| AdapterError::Parse(e.to_string()))
    }
}

#[derive(Deserialize)]
struct Combined {
    data: MiniTicker,
}

#[derive(Deserialize)]
struct MiniTicker {
    #[serde(rename = "E")]
    event_time: i64,
    #[serde(rename = "s")]
    symbol: String,
    #[serde(rename = "c")]
    close: String,
    #[serde(rename = "o")]
    open: String,
    #[serde(rename = "v")]
    base_volume: String,
    #[serde(rename = "h", default)]
    high: Option<String>,
    #[serde(rename = "l", default)]
    low: Option<String>,
}

#[derive(Deserialize)]
struct KlineEvent {
    #[serde(rename = "s")]
    symbol: String,
    k: Kline,
}

#[derive(Deserialize)]
struct Kline {
    /// Candle start, Unix ms.
    t: i64,
    /// Base asset volume so far in this candle.
    v: String,
}

/// Parses one combined-stream `@kline_1m` message: symbol, candle start, volume so far.
pub fn parse_kline(text: &str) -> Option<(String, i64, f64)> {
    #[derive(Deserialize)]
    struct Envelope {
        data: KlineEvent,
    }
    let e = serde_json::from_str::<Envelope>(text).ok()?.data;
    let v: f64 = e.k.v.parse().ok()?;
    (v.is_finite() && v >= 0.0).then_some((e.symbol, e.k.t, v))
}

/// Turns minute-candle volume updates into volume traded between quotes.
#[derive(Debug, Default)]
pub struct VolumeTracker {
    /// Per symbol: current candle start, its volume at the last update, and
    /// volume not yet attached to a quote.
    by_symbol: HashMap<String, (i64, f64, f64)>,
}

impl VolumeTracker {
    pub fn on_kline(&mut self, symbol: &str, start: i64, volume: f64) {
        match self.by_symbol.get_mut(symbol) {
            Some((s, last, pending)) if start == *s => {
                *pending += (volume - *last).max(0.0);
                *last = volume;
            }
            Some((s, last, pending)) if start > *s => {
                *s = start;
                *pending += volume;
                *last = volume;
            }
            Some(_) => {} // an older candle, out of order
            None => {
                // Joined mid-candle: what traded before is not ours to count.
                self.by_symbol
                    .insert(symbol.to_string(), (start, volume, 0.0));
            }
        }
    }

    /// Volume since the last call for this symbol; `None` before its first candle.
    pub fn take(&mut self, symbol: &str) -> Option<f64> {
        let (_, _, pending) = self.by_symbol.get_mut(symbol)?;
        Some(std::mem::take(pending))
    }
}

/// Parses one combined-stream `@miniTicker` message.
pub fn parse_mini_ticker(text: &str) -> Option<Quote> {
    let m = serde_json::from_str::<Combined>(text).ok()?.data;
    let price = Decimal::from_str(&m.close).ok()?.normalize();
    let close: f64 = m.close.parse().ok()?;
    let open: f64 = m.open.parse().ok()?;
    let change_pct = if open > 0.0 {
        (close / open - 1.0) * 100.0
    } else {
        0.0
    };
    let num = |s: &Option<String>| s.as_deref().and_then(|v| v.parse::<f64>().ok());
    let (day_high, day_low) = crate::day_range(num(&m.high), num(&m.low));
    Some(Quote {
        asset: AssetId::new(EXCHANGE, &m.symbol).ok()?,
        price,
        change_pct,
        volume: m.base_volume.parse().ok(),
        ts: m.event_time,
        delayed: false,
        day_high,
        day_low,
        volume_delta: None,
        volume_is_ticks: false,
    })
}

/// One tradable pair from `/api/v3/exchangeInfo`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pair {
    symbol: String,
    base_asset: String,
    quote_asset: String,
}

#[derive(Deserialize)]
struct ExchangeInfo {
    symbols: Vec<Pair>,
}

/// Most used quote currencies first; search results follow this order.
const QUOTE_ORDER: [&str; 5] = ["USDT", "USDC", "FDUSD", "BTC", "ETH"];

/// Searches pairs: exact symbol, then pairs of that coin, then prefixes, then the rest.
pub fn match_pairs(pairs: &[Pair], query: &str, limit: usize) -> Vec<AssetInfo> {
    let q = query
        .trim()
        .to_ascii_uppercase()
        .replace(['/', '-', ' '], "");
    if q.is_empty() {
        return Vec::new();
    }
    let mut hits: Vec<&Pair> = pairs.iter().filter(|p| p.symbol.contains(&q)).collect();
    hits.sort_by_key(|p| {
        let quote = QUOTE_ORDER.iter().position(|c| *c == p.quote_asset);
        (
            p.symbol != q,
            p.base_asset != q,
            !p.symbol.starts_with(&q),
            quote.unwrap_or(QUOTE_ORDER.len()),
            p.symbol.len(),
        )
    });
    hits.into_iter()
        .take(limit)
        .filter_map(|p| {
            Some(AssetInfo {
                id: AssetId::new(EXCHANGE, &p.symbol).ok()?,
                name: format!("{}/{}", p.base_asset, p.quote_asset),
                market: Market::Crypto,
            })
        })
        .collect()
}

fn stream_url(assets: &[AssetId]) -> String {
    let streams: Vec<String> = assets
        .iter()
        .flat_map(|a| {
            let s = a.symbol().to_ascii_lowercase();
            [format!("{s}@miniTicker"), format!("{s}@kline_1m")]
        })
        .collect();
    format!("{WS_BASE}{}", streams.join("/"))
}

#[async_trait]
impl ProviderAdapter for Binance {
    fn id(&self) -> &'static str {
        "binance"
    }

    fn markets(&self) -> &[Market] {
        &[Market::Crypto]
    }

    fn exchanges(&self) -> &[&'static str] {
        &[EXCHANGE]
    }

    fn needs_key(&self) -> bool {
        false
    }

    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::PublicData,
            needs_brokerage_account: false,
            delayed: false,
            attribution: None,
            terms_url: "https://www.binance.com/en/terms",
            verified_on: "2026-12-14",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(1200),
            per_day: None,
            max_subscriptions: Some(MAX_STREAMS / STREAMS_PER_ASSET),
        }
    }

    async fn test(&self, _key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        match self.get_json::<serde_json::Value>("/api/v3/ping").await {
            Ok(_) => Ok(ProviderTestResult::Ok {
                realtime: true,
                asset_count: None,
                quota_left: None,
            }),
            Err(AdapterError::Network(_)) => Ok(ProviderTestResult::Unreachable),
            Err(e) => Err(e),
        }
    }

    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        Ok(match_pairs(&self.pairs().await?, query, 50))
    }

    async fn unknown_assets(&self, assets: &[AssetId]) -> Result<Vec<AssetId>, AdapterError> {
        let pairs = self.pairs().await?;
        let known: HashSet<&str> = pairs.iter().map(|p| p.symbol.as_str()).collect();
        Ok(assets
            .iter()
            .filter(|a| !known.contains(a.symbol()))
            .cloned()
            .collect())
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        if let Some(a) = assets.iter().find(|a| a.exchange() != EXCHANGE) {
            return Err(AdapterError::UnsupportedAsset(a.clone()));
        }
        if assets.len() * STREAMS_PER_ASSET as usize > MAX_STREAMS as usize {
            return Err(AdapterError::Rejected(format!(
                "at most {MAX_STREAMS} streams per connection"
            )));
        }
        let (handle, mut cancel) = SubscriptionHandle::new();
        if assets.is_empty() {
            return Ok(handle);
        }
        let url = stream_url(assets);
        tokio::spawn(async move {
            let mut backoff = Backoff::default();
            loop {
                let session = run_session(&url, &tx, &mut backoff);
                tokio::select! {
                    _ = &mut cancel => return,
                    keep_going = session => if !keep_going { return },
                }
                let delay = backoff.next_delay();
                tracing::info!("binance stream reconnecting in {delay:?}");
                tokio::select! {
                    _ = &mut cancel => return,
                    _ = tokio::time::sleep(delay) => {}
                }
            }
        });
        Ok(handle)
    }
}

/// One WebSocket connection. Returns false when the receiver is gone.
async fn run_session(url: &str, tx: &QuoteSender, backoff: &mut Backoff) -> bool {
    let (mut ws, _) = match tokio_tungstenite::connect_async(url).await {
        Ok(c) => c,
        Err(e) => {
            tracing::warn!("binance connect failed: {e}");
            return true;
        }
    };
    let started = Instant::now();
    let mut volumes = VolumeTracker::default();
    while let Some(msg) = ws.next().await {
        if started.elapsed() > MAX_CONNECTION {
            return true;
        }
        match msg {
            Ok(Message::Text(text)) => {
                if let Some((symbol, start, v)) = parse_kline(&text) {
                    volumes.on_kline(&symbol, start, v);
                } else if let Some(mut q) = parse_mini_ticker(&text) {
                    q.volume_delta = volumes.take(q.asset.symbol());
                    backoff.reset();
                    if tx.send(q).await.is_err() {
                        return false;
                    }
                }
            }
            // tungstenite answers pings itself.
            Ok(Message::Close(_)) => return true,
            Ok(_) => {}
            Err(e) => {
                tracing::warn!("binance stream error: {e}");
                return true;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("../tests/fixtures/binance/miniticker.json");
    const PAIRS: &str = include_str!("../tests/fixtures/binance/exchange_info.json");

    #[test]
    fn parses_recorded_mini_ticker() {
        let q = parse_mini_ticker(FIXTURE).unwrap();
        assert_eq!(q.asset.to_string(), "BINANCE:BTCUSDT");
        assert_eq!(q.price.to_string(), "91234.56");
        assert!((q.change_pct - (91234.56 / 90000.0 - 1.0) * 100.0).abs() < 1e-9);
        assert_eq!(q.ts, 1_797_264_000_123);
        assert_eq!(q.volume, Some(12_345.678));
        assert_eq!(q.day_high.unwrap().normalize().to_string(), "91500");
        assert_eq!(q.day_low.unwrap().normalize().to_string(), "89500");
        assert!(parse_mini_ticker(r#"{"result":null,"id":1}"#).is_none());
    }

    #[test]
    fn search_puts_the_usual_pair_first() {
        let pairs = serde_json::from_str::<ExchangeInfo>(PAIRS).unwrap().symbols;
        let names = |q: &str| -> Vec<String> {
            let hits = match_pairs(&pairs, q, 10);
            hits.into_iter().map(|h| h.name).collect()
        };
        assert_eq!(names("btc/usdt"), ["BTC/USDT", "WBTC/USDT"]);
        assert_eq!(
            names("eth"),
            [
                "ETH/USDT",
                "ETH/BTC",
                "ETH/EUR",
                "ETHFI/USDT",
                "SOL/ETH",
                "WBETH/ETH"
            ]
        );
        assert!(names(" ").is_empty());
    }

    #[test]
    fn minute_candles_become_volume_between_quotes() {
        let msg = |t: i64, v: &str| {
            format!(
                r#"{{"stream":"btcusdt@kline_1m","data":{{"e":"kline","E":1,"s":"BTCUSDT","k":{{"t":{t},"T":0,"s":"BTCUSDT","i":"1m","o":"1","c":"1","h":"1","l":"1","v":"{v}","n":1,"x":false,"q":"1","V":"0","Q":"0"}}}}}}"#
            )
        };
        assert_eq!(
            parse_kline(&msg(60_000, "2.5")),
            Some(("BTCUSDT".into(), 60_000, 2.5))
        );
        // A miniTicker is not a kline, and a kline is not a miniTicker.
        assert!(parse_kline(FIXTURE).is_none());
        assert!(parse_mini_ticker(&msg(60_000, "2.5")).is_none());

        let mut t = VolumeTracker::default();
        assert_eq!(t.take("BTCUSDT"), None);
        t.on_kline("BTCUSDT", 60_000, 2.5); // joined mid-candle
        assert_eq!(t.take("BTCUSDT"), Some(0.0));
        t.on_kline("BTCUSDT", 60_000, 3.0);
        t.on_kline("BTCUSDT", 60_000, 4.0);
        t.on_kline("BTCUSDT", 120_000, 0.5); // next candle
        t.on_kline("BTCUSDT", 60_000, 9.0); // late, ignored
        assert!((t.take("BTCUSDT").unwrap() - 2.0).abs() < 1e-12);
        assert_eq!(t.take("BTCUSDT"), Some(0.0));
    }

    #[test]
    fn builds_combined_stream_url() {
        let a: Vec<AssetId> = ["BINANCE:BTCUSDT", "BINANCE:ETHUSDT"]
            .iter()
            .map(|s| s.parse().unwrap())
            .collect();
        assert_eq!(
            stream_url(&a),
            "wss://data-stream.binance.vision/stream?streams=btcusdt@miniTicker/btcusdt@kline_1m/ethusdt@miniTicker/ethusdt@kline_1m"
        );
    }

    #[tokio::test]
    async fn refuses_other_exchanges() {
        let (tx, _rx) = tokio::sync::mpsc::channel(1);
        let r = Binance::new()
            .subscribe(&["TWSE:2330".parse().unwrap()], tx)
            .await;
        assert!(matches!(r, Err(AdapterError::UnsupportedAsset(_))));
    }

    /// Talks to the real service; run with `cargo test -p tickerscape-providers -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_stream_delivers_a_quote() {
        let b = Binance::new();
        assert!(matches!(
            b.test(None).await,
            Ok(ProviderTestResult::Ok { .. })
        ));
        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let _h = b
            .subscribe(&["BINANCE:BTCUSDT".parse().unwrap()], tx)
            .await
            .unwrap();
        let q = tokio::time::timeout(Duration::from_secs(20), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset.to_string(), "BINANCE:BTCUSDT");
        assert!(q.price > Decimal::ZERO);
        let hits = b.search("eth").await.unwrap();
        assert_eq!(hits[0].id.to_string(), "BINANCE:ETHUSDT");
        let assets = ["BINANCE:BTCUSDT", "BINANCE:NOSUCHCOIN"].map(|s| s.parse().unwrap());
        assert_eq!(b.unknown_assets(&assets).await.unwrap(), &assets[1..]);
    }
}
