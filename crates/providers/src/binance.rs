//! Binance public market data (tier B: no account, no key).
//!
//! Uses the market-data-only hosts `data-stream.binance.vision` (WebSocket) and
//! `data-api.binance.vision` (REST). Quotes come from the `@miniTicker`
//! stream; change is against the 24-hour rolling open, the usual reference for
//! crypto, which trades around the clock.

use async_trait::async_trait;
use futures_util::StreamExt;
use rust_decimal::Decimal;
use serde::Deserialize;
use std::str::FromStr;
use std::time::Duration;
use tickerscape_hub::Backoff;
use tickerscape_provider::*;
use tokio_tungstenite::tungstenite::Message;

const WS_BASE: &str = "wss://data-stream.binance.vision/stream?streams=";
const REST_BASE: &str = "https://data-api.binance.vision";
const EXCHANGE: &str = "BINANCE";
/// Binance closes stream connections after 24 hours; reconnect a bit earlier.
const MAX_CONNECTION: Duration = Duration::from_secs(23 * 3600);
const MAX_STREAMS: u32 = 1024;

pub struct Binance {
    http: reqwest::Client,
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
        Self { http }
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
}

/// Parses one combined-stream `@miniTicker` message.
pub fn parse_mini_ticker(text: &str) -> Option<Quote> {
    let m = serde_json::from_str::<Combined>(text).ok()?.data;
    let price = Decimal::from_str(&m.close).ok()?;
    let close: f64 = m.close.parse().ok()?;
    let open: f64 = m.open.parse().ok()?;
    let change_pct = if open > 0.0 {
        (close / open - 1.0) * 100.0
    } else {
        0.0
    };
    Some(Quote {
        asset: AssetId::new(EXCHANGE, &m.symbol).ok()?,
        price,
        change_pct,
        volume: m.base_volume.parse().ok(),
        ts: m.event_time,
        delayed: false,
    })
}

#[derive(Deserialize)]
struct TickerPrice {
    symbol: String,
}

/// Filters `/api/v3/ticker/price` symbols by a search query.
pub fn match_symbols(text: &str, query: &str, limit: usize) -> Vec<AssetInfo> {
    let Ok(list) = serde_json::from_str::<Vec<TickerPrice>>(text) else {
        return Vec::new();
    };
    let q = query
        .trim()
        .to_ascii_uppercase()
        .replace(['/', '-', ' '], "");
    if q.is_empty() {
        return Vec::new();
    }
    let mut hits: Vec<&TickerPrice> = list.iter().filter(|t| t.symbol.contains(&q)).collect();
    // Exact and prefix matches first, then shorter symbols.
    hits.sort_by_key(|t| (t.symbol != q, !t.symbol.starts_with(&q), t.symbol.len()));
    hits.into_iter()
        .take(limit)
        .filter_map(|t| {
            Some(AssetInfo {
                id: AssetId::new(EXCHANGE, &t.symbol).ok()?,
                name: t.symbol.clone(),
                market: Market::Crypto,
            })
        })
        .collect()
}

fn stream_url(assets: &[AssetId]) -> String {
    let streams: Vec<String> = assets
        .iter()
        .map(|a| format!("{}@miniTicker", a.symbol().to_ascii_lowercase()))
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
            max_subscriptions: Some(MAX_STREAMS),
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
        let resp = self
            .http
            .get(format!("{REST_BASE}/api/v3/ticker/price"))
            .send()
            .await
            .map_err(|e| AdapterError::Network(e.to_string()))?;
        let text = resp
            .text()
            .await
            .map_err(|e| AdapterError::Network(e.to_string()))?;
        Ok(match_symbols(&text, query, 50))
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        if let Some(a) = assets.iter().find(|a| a.exchange() != EXCHANGE) {
            return Err(AdapterError::UnsupportedAsset(a.clone()));
        }
        if assets.len() > MAX_STREAMS as usize {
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
    let started = tokio::time::Instant::now();
    while let Some(msg) = ws.next().await {
        if started.elapsed() > MAX_CONNECTION {
            return true;
        }
        match msg {
            Ok(Message::Text(text)) => {
                if let Some(q) = parse_mini_ticker(&text) {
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
    const PRICES: &str = include_str!("../tests/fixtures/binance/ticker_price.json");

    #[test]
    fn parses_recorded_mini_ticker() {
        let q = parse_mini_ticker(FIXTURE).unwrap();
        assert_eq!(q.asset.to_string(), "BINANCE:BTCUSDT");
        assert_eq!(q.price.to_string(), "91234.56000000");
        assert!((q.change_pct - (91234.56 / 90000.0 - 1.0) * 100.0).abs() < 1e-9);
        assert_eq!(q.ts, 1_797_264_000_123);
        assert_eq!(q.volume, Some(12_345.678));
        assert!(parse_mini_ticker(r#"{"result":null,"id":1}"#).is_none());
    }

    #[test]
    fn search_ranks_exact_and_prefix_first() {
        let hits = match_symbols(PRICES, "btc/usdt", 10);
        assert_eq!(hits[0].id.to_string(), "BINANCE:BTCUSDT");
        let hits = match_symbols(PRICES, "eth", 10);
        let names: Vec<&str> = hits.iter().map(|h| h.name.as_str()).collect();
        assert_eq!(names, ["ETHBTC", "ETHUSDT", "STETHETH"]);
        assert!(match_symbols(PRICES, " ", 10).is_empty());
    }

    #[test]
    fn builds_combined_stream_url() {
        let a: Vec<AssetId> = ["BINANCE:BTCUSDT", "BINANCE:ETHUSDT"]
            .iter()
            .map(|s| s.parse().unwrap())
            .collect();
        assert_eq!(
            stream_url(&a),
            "wss://data-stream.binance.vision/stream?streams=btcusdt@miniTicker/ethusdt@miniTicker"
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
        assert!(!b.search("btc").await.unwrap().is_empty());
    }
}
