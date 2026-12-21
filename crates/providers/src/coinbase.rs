//! Coinbase Exchange public market data (tier B: no account, no key).
//!
//! Uses the public market-data endpoints `wss://ws-feed.exchange.coinbase.com`
//! (`ticker` channel) and `https://api.exchange.coinbase.com/products`.
//! Serves `COINBASE:<PRODUCT_ID>` (e.g. `COINBASE:BTC-USD`) as a no-key backup
//! crypto source alongside Binance.

use async_trait::async_trait;
use futures_util::{SinkExt, StreamExt};
use rust_decimal::Decimal;
use serde::Deserialize;
use std::collections::HashSet;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;
use tickerscape_hub::Backoff;
use tickerscape_provider::*;
use tokio::sync::Mutex;
use tokio::time::{timeout, Instant, MissedTickBehavior};
use tokio_tungstenite::tungstenite::Message;

use crate::time::local_to_ms;

const DEFAULT_WS_URL: &str = "wss://ws-feed.exchange.coinbase.com";
const DEFAULT_REST_BASE: &str = "https://api.exchange.coinbase.com";
const EXCHANGE: &str = "COINBASE";
const PRODUCTS_PATH: &str = "/products";
const PRODUCTS_MAX_AGE: Duration = Duration::from_secs(3600);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const PING_EVERY: Duration = Duration::from_secs(60);
const SILENCE: Duration = Duration::from_secs(180);

type Products = Arc<Vec<Product>>;

pub struct Coinbase {
    rest_base: String,
    ws_url: String,
    http: reqwest::Client,
    products: Mutex<Option<(Instant, Products)>>,
}

impl Default for Coinbase {
    fn default() -> Self {
        Self::new()
    }
}

impl Coinbase {
    pub fn new() -> Self {
        Self::with_endpoints(DEFAULT_REST_BASE, DEFAULT_WS_URL)
    }

    pub fn with_endpoints(rest_base: impl Into<String>, ws_url: impl Into<String>) -> Self {
        let rest_base = rest_base.into().trim_end_matches('/').to_string();
        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        if rest_base.starts_with("http://127.0.0.1") || rest_base.starts_with("http://localhost") {
            builder = builder.no_proxy();
        }
        let http = builder.build().unwrap_or_default();
        Self {
            rest_base,
            ws_url: ws_url.into(),
            http,
            products: Mutex::new(None),
        }
    }

    async fn products(&self) -> Result<Products, AdapterError> {
        let mut cache = self.products.lock().await;
        if let Some((at, list)) = cache.as_ref() {
            if at.elapsed() < PRODUCTS_MAX_AGE {
                return Ok(list.clone());
            }
        }
        let all: Vec<Product> = self.get_json(PRODUCTS_PATH).await?;
        let online: Vec<Product> = all
            .into_iter()
            .filter(|p| p.status.as_deref().unwrap_or("online") == "online")
            .collect();
        let arc = Arc::new(online);
        *cache = Some((Instant::now(), arc.clone()));
        Ok(arc)
    }

    async fn get_json<T: for<'de> Deserialize<'de>>(&self, path: &str) -> Result<T, AdapterError> {
        let resp = self
            .http
            .get(format!("{}{path}", self.rest_base))
            .send()
            .await
            .map_err(|e| AdapterError::Network(e.to_string()))?;
        let status = resp.status();
        if status.as_u16() == 429 {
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

#[derive(Debug, Clone, Deserialize)]
pub struct Product {
    pub id: String,
    pub base_currency: String,
    pub quote_currency: String,
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Deserialize)]
struct TickerMessage {
    #[serde(rename = "type")]
    kind: String,
    product_id: Option<String>,
    price: Option<String>,
    open_24h: Option<String>,
    volume_24h: Option<String>,
    high_24h: Option<String>,
    low_24h: Option<String>,
    /// Size of the trade this message reports; one ticker message per match.
    last_size: Option<String>,
    time: Option<String>,
}

/// Parses one Coinbase Exchange `ticker` WebSocket message into a normalized [`Quote`].
pub fn parse_ticker(text: &str) -> Option<Quote> {
    let m: TickerMessage = serde_json::from_str(text).ok()?;
    if m.kind != "ticker" {
        return None;
    }
    let product_id = m.product_id?;
    let price_str = m.price?;
    let price = Decimal::from_str(&price_str).ok()?.normalize();
    let close: f64 = price_str.parse().ok()?;
    let open: f64 = m
        .open_24h
        .as_deref()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0.0);
    let change_pct = if open > 0.0 {
        (close / open - 1.0) * 100.0
    } else {
        0.0
    };
    let volume = m.volume_24h.as_deref().and_then(|s| s.parse().ok());
    let ts = m.time.as_deref().and_then(parse_iso8601_ms).unwrap_or(0);
    let num = |s: &Option<String>| s.as_deref().and_then(|v| v.parse::<f64>().ok());
    let (day_high, day_low) = crate::day_range(num(&m.high_24h), num(&m.low_24h));
    Some(Quote {
        asset: AssetId::new(EXCHANGE, &product_id).ok()?,
        price,
        change_pct,
        volume,
        ts,
        delayed: false,
        day_high,
        day_low,
        volume_delta: m
            .last_size
            .as_deref()
            .and_then(|s| s.parse::<f64>().ok())
            .filter(|v| v.is_finite() && *v >= 0.0),
        volume_is_ticks: false,
    })
}

/// Parses an RFC 3339 UTC timestamp (`YYYY-MM-DDTHH:MM:SS[.fff...]Z`) into Unix ms.
fn parse_iso8601_ms(s: &str) -> Option<i64> {
    let s = s.strip_suffix('Z')?;
    let (date, time) = s.split_once('T')?;
    local_to_ms(date, time, 0)
}

const QUOTE_ORDER: [&str; 4] = ["USD", "USDC", "USDT", "EUR"];

pub fn match_products(products: &[Product], query: &str, limit: usize) -> Vec<AssetInfo> {
    let q = query.trim().to_ascii_uppercase().replace(['/', ' '], "-");
    if q.is_empty() {
        return Vec::new();
    }
    let compact = q.replace('-', "");
    let mut hits: Vec<&Product> = products
        .iter()
        .filter(|p| {
            p.id.contains(&q)
                || p.base_currency.contains(&compact)
                || p.id.replace('-', "").contains(&compact)
        })
        .collect();
    hits.sort_by_key(|p| {
        let exact = p.id != q;
        let base_exact = p.base_currency != compact;
        let quote_rank = QUOTE_ORDER
            .iter()
            .position(|&c| c == p.quote_currency)
            .unwrap_or(QUOTE_ORDER.len());
        (exact, base_exact, quote_rank, p.id.as_str())
    });
    hits.into_iter()
        .take(limit)
        .filter_map(|p| {
            Some(AssetInfo {
                id: AssetId::new(EXCHANGE, &p.id).ok()?,
                name: format!("{}/{}", p.base_currency, p.quote_currency),
                market: Market::Crypto,
            })
        })
        .collect()
}

pub fn subscribe_payload(assets: &[AssetId]) -> Result<String, AdapterError> {
    let mut product_ids = Vec::with_capacity(assets.len());
    for a in assets {
        if a.exchange() != EXCHANGE {
            return Err(AdapterError::UnsupportedAsset(a.clone()));
        }
        product_ids.push(a.symbol().to_string());
    }
    serde_json::to_string(&serde_json::json!({
        "type": "subscribe",
        "product_ids": product_ids,
        "channels": ["ticker"],
    }))
    .map_err(|e| AdapterError::Parse(e.to_string()))
}

#[async_trait]
impl ProviderAdapter for Coinbase {
    fn id(&self) -> &'static str {
        "coinbase"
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
            terms_url: "https://docs.cdp.coinbase.com/exchange/docs/welcome",
            verified_on: "2026-12-15",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(600),
            per_day: None,
            max_subscriptions: Some(500),
        }
    }

    async fn test(&self, _key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        match self.products().await {
            Ok(list) => Ok(ProviderTestResult::Ok {
                realtime: true,
                asset_count: Some(list.len() as u32),
                quota_left: None,
            }),
            Err(AdapterError::Network(_) | AdapterError::Rejected(_)) => {
                Ok(ProviderTestResult::Unreachable)
            }
            Err(e) => Err(e),
        }
    }

    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        let list = self.products().await?;
        Ok(match_products(&list, query, 20))
    }

    async fn unknown_assets(&self, assets: &[AssetId]) -> Result<Vec<AssetId>, AdapterError> {
        let list = self.products().await?;
        let known: HashSet<&str> = list.iter().map(|p| p.id.as_str()).collect();
        Ok(assets
            .iter()
            .filter(|a| a.exchange() == EXCHANGE && !known.contains(a.symbol()))
            .cloned()
            .collect())
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        if assets.is_empty() {
            let (handle, _) = SubscriptionHandle::new();
            return Ok(handle);
        }
        let sub_msg = subscribe_payload(assets)?;
        let ws_url = self.ws_url.clone();
        let (handle, mut cancel) = SubscriptionHandle::new();
        tokio::spawn(async move {
            let mut backoff = Backoff::default();
            loop {
                match run_stream(&ws_url, &sub_msg, &tx, &mut cancel).await {
                    StreamEnd::Cancelled => return,
                    StreamEnd::Disconnected(had_quote) => {
                        if had_quote {
                            backoff.reset();
                        }
                        let wait = backoff.next_delay();
                        tokio::select! {
                            _ = &mut cancel => return,
                            _ = tokio::time::sleep(wait) => {}
                        }
                    }
                }
            }
        });
        Ok(handle)
    }
}

enum StreamEnd {
    Cancelled,
    Disconnected(bool),
}

async fn run_stream(
    url: &str,
    sub_msg: &str,
    tx: &QuoteSender,
    cancel: &mut tokio::sync::oneshot::Receiver<()>,
) -> StreamEnd {
    let connected = tokio::select! {
        _ = &mut *cancel => return StreamEnd::Cancelled,
        res = timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(url)) => res,
    };
    let Ok(Ok((mut ws, _))) = connected else {
        return StreamEnd::Disconnected(false);
    };
    if ws.send(Message::Text(sub_msg.into())).await.is_err() {
        return StreamEnd::Disconnected(false);
    }
    let mut had_quote = false;
    let mut last_activity = Instant::now();
    let mut ping = tokio::time::interval(PING_EVERY);
    ping.set_missed_tick_behavior(MissedTickBehavior::Delay);
    ping.tick().await;
    loop {
        tokio::select! {
            _ = &mut *cancel => {
                let _ = ws.close(None).await;
                return StreamEnd::Cancelled;
            }
            msg = ws.next() => match msg {
                Some(Ok(Message::Text(text))) => {
                    last_activity = Instant::now();
                    if let Some(q) = parse_ticker(text.as_ref()) {
                        had_quote = true;
                        if tx.send(q).await.is_err() {
                            return StreamEnd::Cancelled;
                        }
                    }
                }
                Some(Ok(Message::Ping(p))) => {
                    last_activity = Instant::now();
                    let _ = ws.send(Message::Pong(p)).await;
                }
                Some(Ok(Message::Pong(_))) => {
                    last_activity = Instant::now();
                }
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => {
                    return StreamEnd::Disconnected(had_quote);
                }
                _ => {}
            },
            _ = ping.tick() => {
                if last_activity.elapsed() >= SILENCE {
                    return StreamEnd::Disconnected(had_quote);
                }
                if ws.send(Message::Ping(Vec::new().into())).await.is_err() {
                    return StreamEnd::Disconnected(had_quote);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn parses_coinbase_ticker_message() {
        let raw = r#"{
          "type": "ticker",
          "product_id": "BTC-USD",
          "price": "96000.50",
          "open_24h": "92000.00",
          "volume_24h": "14231.25",
          "high_24h": "97000.00",
          "low_24h": "91000.00",
          "last_size": "0.25",
          "time": "2026-12-17T01:00:00.250000Z"
        }"#;
        let q = parse_ticker(raw).unwrap();
        assert_eq!(q.asset.to_string(), "COINBASE:BTC-USD");
        assert_eq!(q.price, Decimal::from_str("96000.5").unwrap());
        assert!((q.change_pct - ((96000.5 / 92000.0 - 1.0) * 100.0)).abs() < 1e-6);
        assert_eq!(q.volume, Some(14231.25));
        assert_eq!(q.day_high, Some(Decimal::from(97000)));
        assert_eq!(q.day_low, Some(Decimal::from(91000)));
        assert_eq!(q.volume_delta, Some(0.25));
        assert!(!q.delayed);
        assert!(q.ts > 0);
        // Subscriptions ack is ignored cleanly
        assert!(parse_ticker(r#"{"type":"subscriptions","channels":[]}"#).is_none());
    }

    #[test]
    fn refuses_non_coinbase_exchanges() {
        let bad: AssetId = "BINANCE:BTCUSDT".parse().unwrap();
        assert!(matches!(
            subscribe_payload(&[bad]),
            Err(AdapterError::UnsupportedAsset(_))
        ));
    }

    #[test]
    fn search_ranks_usd_pairs_first() {
        let list = vec![
            Product {
                id: "BTC-EUR".into(),
                base_currency: "BTC".into(),
                quote_currency: "EUR".into(),
                status: Some("online".into()),
            },
            Product {
                id: "BTC-USD".into(),
                base_currency: "BTC".into(),
                quote_currency: "USD".into(),
                status: Some("online".into()),
            },
        ];
        let hits = match_products(&list, "btc", 10);
        assert_eq!(hits[0].id.to_string(), "COINBASE:BTC-USD");
        assert_eq!(hits[1].id.to_string(), "COINBASE:BTC-EUR");
    }

    #[test]
    fn parse_iso8601_handles_non_ascii_without_panicking() {
        assert_eq!(
            parse_iso8601_ms("2026-12-17T01:00:00.250000Z"),
            Some(1_797_469_200_250)
        );
        assert_eq!(parse_iso8601_ms("2026-12-17T01:00:00.日本語Z"), None);
    }

    #[tokio::test]
    async fn streams_quotes_from_local_mock_ws_and_handles_http_search() {
        // Local mock HTTP server for /products: reads complete request headers
        // until \r\n\r\n and waits for client EOF before dropping the socket so
        // the OS never sends TCP RST while reqwest is still reading.
        let http_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let http_addr = http_listener.local_addr().unwrap();
        let http_server = tokio::spawn(async move {
            while let Ok((mut sock, _)) = http_listener.accept().await {
                tokio::spawn(async move {
                    let mut req = Vec::with_capacity(1024);
                    let mut buf = [0u8; 1024];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => req.extend_from_slice(&buf[..n]),
                        }
                    }
                    let body = r#"[{"id":"BTC-USD","base_currency":"BTC","quote_currency":"USD","status":"online"}]"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.flush().await;
                    // Wait for the client to finish reading the Content-Length body
                    // and close its side (Connection: close) before shutting down
                    // so Windows loopback never races FIN/RST with SendRequest.
                    let mut drain = [0u8; 64];
                    while matches!(sock.read(&mut drain).await, Ok(n) if n > 0) {}
                    let _ = sock.shutdown().await;
                });
            }
        });

        // Local mock WebSocket server for ticker stream
        let ws_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let ws_addr = ws_listener.local_addr().unwrap();
        let ws_server = tokio::spawn(async move {
            if let Ok((stream, _)) = ws_listener.accept().await {
                let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
                // Read subscribe frame
                let sub = ws.next().await.unwrap().unwrap();
                assert!(sub.to_text().unwrap().contains("BTC-USD"));
                let tick = r#"{"type":"ticker","product_id":"BTC-USD","price":"95000.00","open_24h":"95000.00","volume_24h":"100","time":"2026-12-17T01:00:00.000Z"}"#;
                ws.send(Message::Text(tick.into())).await.unwrap();
                // Keep open until client cancels
                let _ = ws.next().await;
            }
        });

        let cb = Coinbase::with_endpoints(format!("http://{http_addr}"), format!("ws://{ws_addr}"));
        let hits = cb.search("btc").await.unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id.to_string(), "COINBASE:BTC-USD");

        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let handle = cb
            .subscribe(&["COINBASE:BTC-USD".parse().unwrap()], tx)
            .await
            .unwrap();
        let q = tokio::time::timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset.to_string(), "COINBASE:BTC-USD");
        assert_eq!(q.price, Decimal::from(95000));
        drop(handle);
        http_server.abort();
        ws_server.abort();
    }
}
