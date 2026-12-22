//! Fugle MarketData v1.0 Taiwan stocks adapter (tier C: personal account;
//! real-time quotes require a partner brokerage or paid plan; see
//! docs/data-sources.md).
//!
//! Serves `TWSE:<CODE>` and `TPEX:<CODE>` as an alternative real-time source
//! behind SinoPac Shioaji and ahead of the zero-key TWSE/TPEx EOD OpenAPI.
//!
//! Market-data endpoints only:
//! - REST: `GET /marketdata/v1.0/stock/intraday/quote/{symbol}` (`X-API-KEY`)
//! - WS:   `wss://api.fugle.tw/marketdata/v1.0/stock/streaming` (`trades`)

use async_trait::async_trait;
use futures_util::{SinkExt, StreamExt};
use rust_decimal::prelude::FromPrimitive;
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tickerscape_hub::{Backoff, RateLimiter};
use tickerscape_provider::*;
use tokio::time::{timeout, Instant, MissedTickBehavior};
use tokio_tungstenite::tungstenite::{Error as WsError, Message};

const REST_BASE: &str = "https://api.fugle.tw/marketdata/v1.0";
const WS_BASE: &str = "wss://api.fugle.tw/marketdata/v1.0/stock/streaming";
const PREFIXES: [&str; 2] = ["TWSE", "TPEX"];
/// Free basic plan: 60 REST req/min, 5 concurrent WebSocket subscriptions.
const PER_MINUTE: u32 = 60;
const MAX_STREAMS: usize = 5;
const POLL_EVERY: Duration = Duration::from_secs(30);
const REFRESH_EVERY: Duration = Duration::from_secs(30 * 60);
const MISSING_RETRY_BASE: Duration = Duration::from_secs(60);
/// Longer wait when Fugle rejects a connection with "Maximum number of connections reached".
const MAX_CONN_RETRY_WAIT: Duration = Duration::from_secs(60);
const FLUSH_EVERY: Duration = Duration::from_millis(500);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const AUTH_TIMEOUT: Duration = Duration::from_secs(10);
const PING_EVERY: Duration = Duration::from_secs(60);
const SILENCE: Duration = Duration::from_secs(180);

#[derive(Debug, Deserialize)]
struct QuotePayload {
    #[serde(default)]
    symbol: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    exchange: String,
    #[serde(rename = "previousClose", default)]
    previous_close: Option<f64>,
    #[serde(rename = "referencePrice", default)]
    reference_price: Option<f64>,
    #[serde(rename = "closePrice", default)]
    close_price: Option<f64>,
    #[serde(rename = "closeTime", default)]
    close_time: Option<i64>,
    #[serde(rename = "highPrice", default)]
    high_price: Option<f64>,
    #[serde(rename = "lowPrice", default)]
    low_price: Option<f64>,
    #[serde(default)]
    total: Option<TotalBlock>,
    #[serde(rename = "lastTrade", default)]
    last_trade: Option<LastTradeBlock>,
}

#[derive(Debug, Deserialize)]
struct TotalBlock {
    #[serde(rename = "tradeVolume", default)]
    trade_volume: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct LastTradeBlock {
    #[serde(default)]
    price: Option<f64>,
    #[serde(default)]
    time: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
struct Trade {
    symbol: String,
    price: f64,
    /// Session volume so far (`volume`), when the frame carries it.
    volume: Option<f64>,
    /// Size of the trade (`size`); summed when trades are coalesced.
    size: Option<f64>,
    ts: i64,
}

#[derive(Debug, Clone, Copy)]
struct CachedSnapshot {
    price: f64,
    previous_close: f64,
    volume: Option<f64>,
    ts: i64,
    high: Option<f64>,
    low: Option<f64>,
}

struct Client {
    http: reqwest::Client,
    rest_base: String,
    ws_base: String,
    limiter: RateLimiter,
    prev_closes: Mutex<HashMap<String, f64>>,
    poll_every: Duration,
    missing_retry_base: Duration,
}

pub struct Fugle {
    client: Arc<Client>,
    key: RwLock<Option<Secret>>,
}

impl Default for Fugle {
    fn default() -> Self {
        Self::new()
    }
}

impl Fugle {
    pub fn new() -> Self {
        Self::at_with_timings(REST_BASE, WS_BASE, POLL_EVERY, MISSING_RETRY_BASE)
    }

    #[cfg(test)]
    fn at(rest_base: &str, ws_base: &str) -> Self {
        Self::at_with_timings(rest_base, ws_base, POLL_EVERY, MISSING_RETRY_BASE)
    }

    fn at_with_timings(
        rest_base: &str,
        ws_base: &str,
        poll_every: Duration,
        missing_retry_base: Duration,
    ) -> Self {
        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        if rest_base.starts_with("http://127.0.0.1") || rest_base.starts_with("http://localhost") {
            builder = builder.no_proxy();
        }
        Self {
            client: Arc::new(Client {
                http: builder.build().unwrap_or_default(),
                rest_base: rest_base.trim_end_matches('/').into(),
                ws_base: ws_base.into(),
                limiter: RateLimiter::per_minute(PER_MINUTE - 10, 10),
                prev_closes: Mutex::default(),
                poll_every,
                missing_retry_base,
            }),
            key: RwLock::new(None),
        }
    }

    fn key(&self) -> Option<Secret> {
        self.key
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

/// Fugle timestamps arrive in microseconds (`> 10^15`) or milliseconds; normalize to Unix ms.
fn normalize_ts_ms(raw: i64) -> i64 {
    if raw > 10_000_000_000_000 {
        raw / 1_000
    } else if raw > 0 {
        raw
    } else {
        now_ms()
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Keeps the newest trade per symbol, its session total, and the sum of sizes.
fn merge_trade(pending: &mut HashMap<String, Trade>, mut t: Trade) {
    if let Some(old) = pending.remove(&t.symbol) {
        let size = match (old.size, t.size) {
            (None, None) => None,
            (a, b) => Some(a.unwrap_or(0.0) + b.unwrap_or(0.0)),
        };
        if old.ts > t.ts {
            t = old;
        }
        t.size = size;
    }
    pending.insert(t.symbol.clone(), t);
}

fn build_quote(
    asset: AssetId,
    price: f64,
    prev_close: f64,
    volume: Option<f64>,
    ts: i64,
) -> Option<Quote> {
    if !price.is_finite() || price <= 0.0 || !prev_close.is_finite() || prev_close <= 0.0 {
        return None;
    }
    let decimal = Decimal::from_f64(price)?;
    let change_pct = (price - prev_close) / prev_close * 100.0;
    Some(Quote {
        asset,
        price: decimal,
        change_pct,
        volume,
        ts,
        delayed: false,
        day_high: None,
        day_low: None,
        volume_delta: None,
        volume_is_ticks: false,
    })
}

fn http_error(err: reqwest::Error) -> AdapterError {
    if err.is_timeout() {
        AdapterError::Network("request timed out".into())
    } else if err.is_connect() {
        AdapterError::Network("could not connect".into())
    } else {
        AdapterError::Network("request failed".into())
    }
}

fn ws_error_kind(err: &WsError) -> &'static str {
    match err {
        WsError::ConnectionClosed | WsError::AlreadyClosed => "connection closed",
        WsError::Io(_) => "io error",
        WsError::Tls(_) => "tls error",
        WsError::Http(_) => "http handshake rejected",
        WsError::Protocol(_) => "protocol error",
        _ => "websocket error",
    }
}

#[derive(Debug, Clone, PartialEq)]
enum WsFrame {
    Authenticated,
    /// Permanent credential or plan failure — stop stream so another provider takes over.
    StopPermanent,
    /// Connection cap reached — wait longer before retrying.
    RetrySlow,
    /// Transient server/auth-service error (e.g. code 1011) — reconnect with normal backoff.
    RetryBackoff,
    Trade(Trade),
    Ignore,
}

fn classify_ws_error(code: Option<u64>, message: &str) -> WsFrame {
    // Per Fugle MarketData WebSocket docs:
    // - 1011 ("Auth service unavailable") and "No authentication request received" are transient.
    // - "Invalid authentication credentials" and "Your plan does not support..." must stop.
    // - "Maximum number of connections reached" backs off slowly.
    if code == Some(1011) || message.contains("No authentication request received") {
        return WsFrame::RetryBackoff;
    }
    if message.contains("Invalid authentication credentials")
        || message.contains("Your plan does not support")
    {
        return WsFrame::StopPermanent;
    }
    if message.contains("Maximum number of connections reached") {
        return WsFrame::RetrySlow;
    }
    WsFrame::RetryBackoff
}

fn parse_ws_frame(raw: &str) -> WsFrame {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) else {
        return WsFrame::Ignore;
    };
    let Some(event) = val.get("event").and_then(|v| v.as_str()) else {
        return WsFrame::Ignore;
    };
    match event {
        "authenticated" => WsFrame::Authenticated,
        "error" => {
            let code = val.get("code").and_then(|v| v.as_u64());
            let msg = val
                .get("data")
                .and_then(|d| d.get("message"))
                .and_then(|m| m.as_str())
                .unwrap_or("");
            classify_ws_error(code, msg)
        }
        "data" | "snapshot" => {
            let Some(data) = val.get("data") else {
                return WsFrame::Ignore;
            };
            // Skip pre-open / pre-close simulated auction trial prices.
            if data.get("isTrial").and_then(|v| v.as_bool()) == Some(true) {
                return WsFrame::Ignore;
            }
            let Some(symbol) = data.get("symbol").and_then(|v| v.as_str()) else {
                return WsFrame::Ignore;
            };
            let Some(price) = data.get("price").and_then(|v| v.as_f64()) else {
                return WsFrame::Ignore;
            };
            if !price.is_finite() || price <= 0.0 {
                return WsFrame::Ignore;
            }
            let volume = data.get("volume").and_then(|v| v.as_f64());
            let size = data.get("size").and_then(|v| v.as_f64());
            let ts = data
                .get("time")
                .and_then(|v| v.as_i64())
                .map(normalize_ts_ms)
                .unwrap_or_else(now_ms);
            WsFrame::Trade(Trade {
                symbol: symbol.to_string(),
                price,
                volume,
                size,
                ts,
            })
        }
        _ => WsFrame::Ignore,
    }
}

impl Client {
    async fn rest_get(&self, path: &str, key: &Secret) -> Result<reqwest::Response, AdapterError> {
        let trimmed = key.expose().trim();
        if trimmed.is_empty() {
            return Err(AdapterError::InvalidKey);
        }
        let mut h_key = reqwest::header::HeaderValue::from_str(trimmed)
            .map_err(|_| AdapterError::InvalidKey)?;
        h_key.set_sensitive(true);

        let url = format!("{}{path}", self.rest_base);
        let mut retried = false;
        let response = loop {
            self.limiter.acquire().await;
            let req = self
                .http
                .get(&url)
                .header("X-API-KEY", h_key.clone())
                .header(reqwest::header::ACCEPT, "application/json");
            match req.send().await {
                Ok(r) if r.status().is_server_error() && !retried => {
                    retried = true;
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                Ok(r) => break r,
                Err(e) if !retried && (e.is_timeout() || e.is_connect()) => {
                    retried = true;
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                Err(e) => return Err(http_error(e)),
            }
        };

        match response.status().as_u16() {
            200..=299 => Ok(response),
            401 | 403 => Err(AdapterError::InvalidKey),
            429 => Err(AdapterError::RateLimited),
            code => Err(AdapterError::Rejected(format!("HTTP {code}"))),
        }
    }

    async fn fetch_quote(
        &self,
        symbol: &str,
        key: &Secret,
    ) -> Result<(QuotePayload, Option<CachedSnapshot>), AdapterError> {
        let path = format!("/stock/intraday/quote/{symbol}");
        let resp = self.rest_get(&path, key).await?;
        let payload: QuotePayload = resp
            .json()
            .await
            .map_err(|_| AdapterError::Parse("invalid Fugle quote JSON".into()))?;

        let prev = payload
            .previous_close
            .or(payload.reference_price)
            .filter(|v| v.is_finite() && *v > 0.0);
        if let Some(p) = prev {
            self.prev_closes
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .insert(symbol.to_string(), p);
        }

        // Use only actual trade or official close price (skip `lastPrice`, which includes trial prices).
        let price = payload
            .last_trade
            .as_ref()
            .and_then(|t| t.price)
            .or(payload.close_price)
            .filter(|v| v.is_finite() && *v > 0.0);
        let ts = payload
            .last_trade
            .as_ref()
            .and_then(|t| t.time)
            .or(payload.close_time)
            .map(normalize_ts_ms)
            .unwrap_or_else(now_ms);
        let volume = payload.total.as_ref().and_then(|t| t.trade_volume);

        let snap = match (price, prev) {
            (Some(price), Some(previous_close)) => Some(CachedSnapshot {
                price,
                previous_close,
                volume,
                ts,
                high: payload.high_price,
                low: payload.low_price,
            }),
            _ => None,
        };
        Ok((payload, snap))
    }

    fn cached_prev_close(&self, symbol: &str) -> Option<f64> {
        self.prev_closes
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(symbol)
            .copied()
    }

    fn missing_prev_closes(&self, symbols: &[String]) -> Vec<String> {
        let cache = self
            .prev_closes
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        symbols
            .iter()
            .filter(|s| !cache.contains_key(s.as_str()))
            .cloned()
            .collect()
    }
}

#[async_trait]
impl ProviderAdapter for Fugle {
    fn id(&self) -> &'static str {
        "fugle"
    }

    fn markets(&self) -> &[Market] {
        &[Market::TwStock]
    }

    fn exchanges(&self) -> &[&'static str] {
        &PREFIXES
    }

    fn needs_key(&self) -> bool {
        true
    }

    fn set_key(&self, key: Option<Secret>) {
        let mut slot = self.key.write().unwrap_or_else(PoisonError::into_inner);
        *slot = key;
    }

    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::PersonalUse,
            needs_brokerage_account: false,
            delayed: false,
            attribution: None,
            terms_url: "https://developer.fugle.tw/docs/data/intro",
            verified_on: "2026-12-17",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(PER_MINUTE),
            per_day: None,
            max_subscriptions: Some(MAX_STREAMS as u32),
        }
    }

    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        let owned = self.key();
        let Some(secret) = key.or(owned.as_ref()) else {
            return Ok(ProviderTestResult::InvalidKey);
        };
        match self
            .client
            .rest_get("/stock/intraday/quote/2330", secret)
            .await
        {
            Ok(_) => Ok(ProviderTestResult::Ok {
                realtime: true,
                asset_count: None,
                quota_left: None,
            }),
            Err(AdapterError::InvalidKey) => Ok(ProviderTestResult::InvalidKey),
            Err(AdapterError::RateLimited) => Err(AdapterError::RateLimited),
            Err(AdapterError::Network(_) | AdapterError::Rejected(_)) => {
                Ok(ProviderTestResult::Unreachable)
            }
            Err(e) => Err(e),
        }
    }

    async fn probe(&self) -> Result<ProviderTestResult, AdapterError> {
        let key = self.key();
        self.test(key.as_ref()).await
    }

    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        let code = query.trim().to_ascii_uppercase();
        if code.is_empty()
            || code.len() > 8
            || !code.chars().all(|c| c.is_ascii_alphanumeric())
            || !code.as_bytes()[0].is_ascii_digit()
        {
            return Ok(Vec::new());
        }
        let Some(secret) = self.key() else {
            return Ok(Vec::new());
        };
        let Ok((payload, _)) = self.client.fetch_quote(&code, &secret).await else {
            return Ok(Vec::new());
        };
        let exchange = match payload.exchange.to_ascii_uppercase().as_str() {
            "TPEX" | "OTC" => "TPEX",
            _ => "TWSE",
        };
        let sym = if payload.symbol.is_empty() {
            code.as_str()
        } else {
            payload.symbol.as_str()
        };
        let Ok(id) = AssetId::new(exchange, sym) else {
            return Ok(Vec::new());
        };
        Ok(vec![AssetInfo {
            id,
            name: if payload.name.is_empty() {
                sym.to_string()
            } else {
                payload.name
            },
            market: Market::TwStock,
        }])
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        let secret = self.key().ok_or(AdapterError::KeyMissing)?;
        if secret.expose().trim().is_empty() {
            return Err(AdapterError::InvalidKey);
        }
        if assets.is_empty() {
            return Err(AdapterError::Rejected("no assets to subscribe".into()));
        }

        let mut by_symbol: HashMap<String, Vec<AssetId>> = HashMap::new();
        let mut symbols = Vec::new();
        for asset in assets {
            if !PREFIXES.contains(&asset.exchange()) {
                return Err(AdapterError::UnsupportedAsset(asset.clone()));
            }
            let sym = asset.symbol().to_string();
            let entry = by_symbol.entry(sym.clone()).or_insert_with(|| {
                symbols.push(sym);
                Vec::new()
            });
            if !entry.contains(asset) {
                entry.push(asset.clone());
            }
        }

        let (handle, cancel) = SubscriptionHandle::new();
        let client = Arc::clone(&self.client);
        tokio::spawn(async move {
            tokio::select! {
                _ = cancel => {}
                _ = run_session(client, secret, symbols, by_symbol, tx) => {}
            }
        });
        Ok(handle)
    }
}

enum StreamOutcome {
    ChannelClosed,
    StopPermanent,
    RetrySlow,
    Disconnected { saw_data: bool },
}

async fn emit_snap(
    sym: &str,
    snap: CachedSnapshot,
    by_symbol: &HashMap<String, Vec<AssetId>>,
    tx: &QuoteSender,
) -> bool {
    if let Some(assets) = by_symbol.get(sym) {
        for asset in assets {
            if let Some(mut q) = build_quote(
                asset.clone(),
                snap.price,
                snap.previous_close,
                snap.volume,
                snap.ts,
            ) {
                (q.day_high, q.day_low) = crate::day_range(snap.high, snap.low);
                if tx.send(q).await.is_err() {
                    return false;
                }
            }
        }
    }
    true
}

async fn run_session(
    client: Arc<Client>,
    secret: Secret,
    symbols: Vec<String>,
    by_symbol: HashMap<String, Vec<AssetId>>,
    tx: QuoteSender,
) {
    let (stream_syms, poll_syms) = if symbols.len() > MAX_STREAMS {
        (
            symbols[..MAX_STREAMS].to_vec(),
            symbols[MAX_STREAMS..].to_vec(),
        )
    } else {
        (symbols, Vec::new())
    };

    // Start WebSocket immediately without waiting for initial REST snapshots.
    let ws_loop = async {
        let mut backoff = Backoff::default();
        while !tx.is_closed() {
            match stream_once(&client, &secret, &stream_syms, &by_symbol, &tx).await {
                StreamOutcome::ChannelClosed | StreamOutcome::StopPermanent => break,
                StreamOutcome::RetrySlow => {
                    let wait = backoff.next_delay().max(MAX_CONN_RETRY_WAIT);
                    tokio::time::sleep(wait).await;
                }
                StreamOutcome::Disconnected { saw_data } => {
                    if saw_data {
                        backoff.reset();
                    }
                    tokio::time::sleep(backoff.next_delay()).await;
                }
            }
        }
    };

    // Fetch initial previous closes concurrently and refresh every 30 min (backoff for missing).
    let refresh_loop = async {
        for sym in &stream_syms {
            match client.fetch_quote(sym, &secret).await {
                Ok((_, Some(snap))) => {
                    if !emit_snap(sym, snap, &by_symbol, &tx).await {
                        return;
                    }
                }
                Err(AdapterError::InvalidKey) => return,
                _ => {}
            }
        }
        let mut next_full = Instant::now() + REFRESH_EVERY;
        let mut missing_delay = client.missing_retry_base;
        while !tx.is_closed() {
            let missing = client.missing_prev_closes(&stream_syms);
            let now = Instant::now();
            if missing.is_empty() {
                missing_delay = client.missing_retry_base;
                tokio::time::sleep_until(next_full).await;
                for sym in &stream_syms {
                    if let Err(AdapterError::InvalidKey) = client.fetch_quote(sym, &secret).await {
                        return;
                    }
                }
                next_full = Instant::now() + REFRESH_EVERY;
            } else {
                tokio::time::sleep_until((now + missing_delay).min(next_full)).await;
                for sym in &missing {
                    match client.fetch_quote(sym, &secret).await {
                        Ok((_, Some(snap))) => {
                            if !emit_snap(sym, snap, &by_symbol, &tx).await {
                                return;
                            }
                        }
                        Err(AdapterError::InvalidKey) => return,
                        _ => {}
                    }
                }
                missing_delay = (missing_delay * 2).min(REFRESH_EVERY);
            }
        }
    };

    // Poll symbols beyond the 5-subscription WebSocket cap.
    let poll_loop = async {
        if poll_syms.is_empty() {
            std::future::pending::<()>().await;
            return;
        }
        let mut interval = tokio::time::interval(client.poll_every);
        interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
        while !tx.is_closed() {
            interval.tick().await;
            for sym in &poll_syms {
                match client.fetch_quote(sym, &secret).await {
                    Ok((_, Some(snap))) => {
                        if !emit_snap(sym, snap, &by_symbol, &tx).await {
                            return;
                        }
                    }
                    Err(AdapterError::InvalidKey) => return,
                    _ => {}
                }
            }
        }
    };

    // select! ensures AuthFailed in any loop ends the entire session cleanly.
    tokio::select! {
        _ = ws_loop => {}
        _ = refresh_loop => {}
        _ = poll_loop => {}
    }
}

async fn stream_once(
    client: &Client,
    secret: &Secret,
    symbols: &[String],
    by_symbol: &HashMap<String, Vec<AssetId>>,
    tx: &QuoteSender,
) -> StreamOutcome {
    let Ok(Ok((ws, _))) = timeout(
        CONNECT_TIMEOUT,
        tokio_tungstenite::connect_async(&client.ws_base),
    )
    .await
    else {
        return StreamOutcome::Disconnected { saw_data: false };
    };

    let (mut sink, mut stream) = ws.split();
    let auth_msg = json!({
        "event": "auth",
        "data": { "apikey": secret.expose().trim() }
    })
    .to_string();
    if sink.send(Message::Text(auth_msg.into())).await.is_err() {
        return StreamOutcome::Disconnected { saw_data: false };
    }

    let auth_deadline = Instant::now() + AUTH_TIMEOUT;
    let mut authed = false;
    while !authed {
        let remaining = auth_deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return StreamOutcome::Disconnected { saw_data: false };
        }
        match timeout(remaining, stream.next()).await {
            Ok(Some(Ok(Message::Text(text)))) => match parse_ws_frame(&text) {
                WsFrame::Authenticated => authed = true,
                WsFrame::StopPermanent => return StreamOutcome::StopPermanent,
                WsFrame::RetrySlow => return StreamOutcome::RetrySlow,
                WsFrame::RetryBackoff => return StreamOutcome::Disconnected { saw_data: false },
                WsFrame::Trade(_) | WsFrame::Ignore => {}
            },
            Ok(Some(Ok(Message::Ping(p)))) => {
                if sink.send(Message::Pong(p)).await.is_err() {
                    return StreamOutcome::Disconnected { saw_data: false };
                }
            }
            Ok(Some(Ok(_))) => {}
            _ => return StreamOutcome::Disconnected { saw_data: false },
        }
    }

    for sym in symbols {
        let sub_msg = json!({
            "event": "subscribe",
            "data": { "channel": "trades", "symbol": sym }
        })
        .to_string();
        if sink.send(Message::Text(sub_msg.into())).await.is_err() {
            return StreamOutcome::Disconnected { saw_data: false };
        }
    }

    let mut pending: HashMap<String, Trade> = HashMap::new();
    let mut totals = crate::CumulativeVolume::default();
    let mut flush = tokio::time::interval(FLUSH_EVERY);
    flush.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let mut ping = tokio::time::interval(PING_EVERY);
    ping.set_missed_tick_behavior(MissedTickBehavior::Delay);
    ping.tick().await;
    let mut last_activity = Instant::now();
    let mut saw_data = false;

    loop {
        tokio::select! {
            msg = stream.next() => {
                match msg {
                    Some(Ok(Message::Text(text))) => {
                        last_activity = Instant::now();
                        match parse_ws_frame(&text) {
                            WsFrame::StopPermanent => return StreamOutcome::StopPermanent,
                            WsFrame::RetrySlow => return StreamOutcome::RetrySlow,
                            WsFrame::RetryBackoff => {
                                return StreamOutcome::Disconnected { saw_data };
                            }
                            WsFrame::Trade(t) => {
                                saw_data = true;
                                merge_trade(&mut pending, t);
                            }
                            WsFrame::Authenticated | WsFrame::Ignore => {}
                        }
                    }
                    Some(Ok(Message::Ping(p))) => {
                        last_activity = Instant::now();
                        if sink.send(Message::Pong(p)).await.is_err() {
                            return StreamOutcome::Disconnected { saw_data };
                        }
                    }
                    Some(Ok(Message::Pong(_))) => {
                        last_activity = Instant::now();
                    }
                    Some(Ok(Message::Close(_))) | None => {
                        return StreamOutcome::Disconnected { saw_data };
                    }
                    Some(Err(e)) => {
                        tracing::debug!("fugle websocket disconnected: {}", ws_error_kind(&e));
                        return StreamOutcome::Disconnected { saw_data };
                    }
                    Some(Ok(_)) => {}
                }
            }
            _ = flush.tick() => {
                if !pending.is_empty() {
                    let drained: Vec<Trade> = pending.drain().map(|(_, t)| t).collect();
                    for t in drained {
                        let Some(assets) = by_symbol.get(&t.symbol) else {
                            continue;
                        };
                        let Some(prev) = client.cached_prev_close(&t.symbol) else {
                            continue;
                        };
                        // The session total when the frame has it; else the summed sizes.
                        let delta = match t.volume {
                            Some(total) => totals.delta(&t.symbol, total),
                            None => t.size,
                        };
                        for asset in assets {
                            if let Some(mut q) = build_quote(asset.clone(), t.price, prev, t.volume, t.ts) {
                                q.volume_delta = delta;
                                if tx.send(q).await.is_err() {
                                    return StreamOutcome::ChannelClosed;
                                }
                            }
                        }
                    }
                }
            }
            _ = ping.tick() => {
                if last_activity.elapsed() >= SILENCE {
                    return StreamOutcome::Disconnected { saw_data };
                }
                if sink.send(Message::Ping(Vec::new().into())).await.is_err() {
                    return StreamOutcome::Disconnected { saw_data };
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

    const FIXTURE_QUOTE: &str = include_str!("../tests/fixtures/fugle/quote_2330.json");
    const FIXTURE_WS_TRADE: &str = include_str!("../tests/fixtures/fugle/ws_trade_2330.json");
    const FIXTURE_WS_SNAPSHOT: &str = include_str!("../tests/fixtures/fugle/ws_snapshot_2330.json");
    const FIXTURE_WS_TRIAL: &str = include_str!("../tests/fixtures/fugle/ws_trial_2330.json");
    const FIXTURE_WS_ERR_AUTH: &str =
        include_str!("../tests/fixtures/fugle/ws_error_auth_invalid.json");
    const FIXTURE_WS_ERR_1011: &str = include_str!("../tests/fixtures/fugle/ws_error_1011.json");
    const FIXTURE_WS_ERR_PLAN: &str = include_str!("../tests/fixtures/fugle/ws_error_plan.json");

    async fn spawn_http_mock(
        status: &'static str,
        body: &'static str,
    ) -> (String, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut req = Vec::with_capacity(1024);
                    let mut buf = [0u8; 1024];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => req.extend_from_slice(&buf[..n]),
                        }
                    }
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.flush().await;
                    let mut drain = [0u8; 64];
                    while matches!(sock.read(&mut drain).await, Ok(n) if n > 0) {}
                    let _ = sock.shutdown().await;
                });
            }
        });
        (format!("http://{addr}/marketdata/v1.0"), handle)
    }

    async fn spawn_ws_mock(expected_key: &'static str) -> (String, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            let Ok(mut ws) = tokio_tungstenite::accept_async(stream).await else {
                return;
            };
            if let Some(Ok(Message::Text(txt))) = ws.next().await {
                let v: serde_json::Value = serde_json::from_str(&txt).unwrap_or_default();
                let ok = v.get("event").and_then(|x| x.as_str()) == Some("auth")
                    && v.get("data")
                        .and_then(|d| d.get("apikey"))
                        .and_then(|k| k.as_str())
                        == Some(expected_key);
                if ok {
                    let _ = ws
                        .send(Message::Text(
                            r#"{"event":"authenticated","data":{"message":"Authenticated successfully"}}"#.into(),
                        ))
                        .await;
                } else {
                    let _ = ws
                        .send(Message::Text(FIXTURE_WS_ERR_AUTH.trim().into()))
                        .await;
                    return;
                }
            }
            if let Some(Ok(Message::Text(_))) = ws.next().await {
                tokio::time::sleep(Duration::from_millis(60)).await;
                let _ = ws.send(Message::Text(FIXTURE_WS_TRADE.trim().into())).await;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        });
        (
            format!("ws://{addr}/marketdata/v1.0/stock/streaming"),
            handle,
        )
    }

    #[tokio::test]
    async fn tests_valid_401_and_429_keys() {
        let (ok_url, h1) = spawn_http_mock("200 OK", FIXTURE_QUOTE).await;
        let fugle = Fugle::at(&ok_url, "ws://127.0.0.1:1");
        let key = Secret::new("fugle-demo-key");
        assert!(matches!(
            fugle.test(Some(&key)).await.unwrap(),
            ProviderTestResult::Ok { realtime: true, .. }
        ));

        let (unauth, h2) =
            spawn_http_mock("401 Unauthorized", r#"{"message":"Unauthorized"}"#).await;
        let f401 = Fugle::at(&unauth, "ws://127.0.0.1:1");
        assert_eq!(
            f401.test(Some(&key)).await.unwrap(),
            ProviderTestResult::InvalidKey
        );

        let (limit, h3) = spawn_http_mock("429 Too Many Requests", r#"{"message":"Limit"}"#).await;
        let f429 = Fugle::at(&limit, "ws://127.0.0.1:1");
        assert!(matches!(
            f429.test(Some(&key)).await,
            Err(AdapterError::RateLimited)
        ));

        h1.abort();
        h2.abort();
        h3.abort();
    }

    #[test]
    fn coalesced_trades_keep_the_total_and_every_size() {
        let trade = |p: f64, total: f64, size: f64, ts: i64| Trade {
            symbol: "2330".into(),
            price: p,
            volume: Some(total),
            size: Some(size),
            ts,
        };
        let mut pending = HashMap::new();
        merge_trade(&mut pending, trade(1050.0, 1000.0, 10.0, 1));
        merge_trade(&mut pending, trade(1055.0, 1030.0, 30.0, 2));
        let t = &pending["2330"];
        assert_eq!(
            (t.price, t.volume, t.size),
            (1055.0, Some(1030.0), Some(40.0))
        );
    }

    #[tokio::test]
    async fn streams_initial_quote_and_live_ws_trade() {
        let (rest, h1) = spawn_http_mock("200 OK", FIXTURE_QUOTE).await;
        let (ws, h2) = spawn_ws_mock("fugle-demo-key").await;
        let fugle = Fugle::at(&rest, &ws);
        fugle.set_key(Some(Secret::new("fugle-demo-key")));

        let tsmc = AssetId::new("TWSE", "2330").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(16);
        let handle = fugle
            .subscribe(std::slice::from_ref(&tsmc), tx)
            .await
            .unwrap();

        let q1 = timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q1.asset, tsmc);
        assert!((q1.change_pct - 2.0).abs() < 1e-6);
        assert_eq!(q1.day_high, Some(Decimal::from(1025)));
        assert_eq!(q1.day_low, Some(Decimal::from(1005)));

        let q2 = timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q2.asset, tsmc);
        assert_eq!(q2.price, Decimal::from_f64(1050.0).unwrap());
        assert!((q2.change_pct - 5.0).abs() < 1e-6);
        assert!(!q2.delayed);
        // Live trades carry no session range; the signal engine extends the last one.
        assert_eq!(q2.day_high, None);

        drop(handle);
        h1.abort();
        h2.abort();
    }

    #[tokio::test]
    async fn search_looks_up_taiwan_numeric_code() {
        let (rest, h) = spawn_http_mock("200 OK", FIXTURE_QUOTE).await;
        let fugle = Fugle::at(&rest, "ws://127.0.0.1:1");
        fugle.set_key(Some(Secret::new("fugle-demo-key")));

        let hits = fugle.search("2330").await.unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id.to_string(), "TWSE:2330");
        assert!(fugle.search("AAPL").await.unwrap().is_empty());
        h.abort();
    }

    #[test]
    fn classifies_official_ws_errors_and_skips_trial_and_parses_snapshot() {
        assert!(matches!(
            parse_ws_frame(FIXTURE_WS_ERR_AUTH),
            WsFrame::StopPermanent
        ));
        assert!(matches!(
            parse_ws_frame(FIXTURE_WS_ERR_PLAN),
            WsFrame::StopPermanent
        ));
        assert!(matches!(
            parse_ws_frame(FIXTURE_WS_ERR_1011),
            WsFrame::RetryBackoff
        ));
        assert!(matches!(
            parse_ws_frame(
                r#"{"event":"error","data":{"message":"No authentication request received"}}"#
            ),
            WsFrame::RetryBackoff
        ));
        assert!(matches!(
            parse_ws_frame(
                r#"{"event":"error","data":{"message":"Maximum number of connections reached"}}"#
            ),
            WsFrame::RetrySlow
        ));
        assert!(matches!(parse_ws_frame(FIXTURE_WS_TRIAL), WsFrame::Ignore));

        match parse_ws_frame(FIXTURE_WS_SNAPSHOT) {
            WsFrame::Trade(t) => {
                assert_eq!(t.symbol, "2330");
                assert!((t.price - 1040.0).abs() < 1e-6);
            }
            other => panic!("expected Trade from snapshot fixture, got {other:?}"),
        }

        // REST quote with only simulated `lastPrice` (no `lastTrade.price` or `closePrice`)
        // must not synthesize a trade price.
        let trial_only_rest: QuotePayload =
            serde_json::from_str(r#"{"symbol":"2330","previousClose":1000.0,"lastPrice":1050.0}"#)
                .unwrap();
        assert!(trial_only_rest.last_trade.is_none());
        assert!(trial_only_rest.close_price.is_none());
    }

    #[tokio::test]
    async fn refresh_loop_retry_emits_quote_after_initial_rest_failure() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_srv = Arc::clone(&calls);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let h_rest = tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let n = calls_srv.fetch_add(1, Ordering::SeqCst);
                tokio::spawn(async move {
                    let mut req = Vec::with_capacity(1024);
                    let mut buf = [0u8; 1024];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(r) => req.extend_from_slice(&buf[..r]),
                        }
                    }
                    let (status, body) = if n == 0 {
                        ("503 Service Unavailable", r#"{"message":"unavailable"}"#)
                    } else {
                        ("200 OK", FIXTURE_QUOTE)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.flush().await;
                    let mut drain = [0u8; 64];
                    while matches!(sock.read(&mut drain).await, Ok(r) if r > 0) {}
                    let _ = sock.shutdown().await;
                });
            }
        });

        let rest_url = format!("http://{addr}/marketdata/v1.0");
        let fugle = Fugle::at_with_timings(
            &rest_url,
            "ws://127.0.0.1:1",
            POLL_EVERY,
            Duration::from_millis(30),
        );
        fugle.set_key(Some(Secret::new("fugle-demo-key")));

        let tsmc = AssetId::new("TWSE", "2330").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let handle = fugle
            .subscribe(std::slice::from_ref(&tsmc), tx)
            .await
            .unwrap();

        let q = timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset, tsmc);
        assert!((q.change_pct - 2.0).abs() < 1e-6);
        assert!(calls.load(Ordering::SeqCst) >= 2);

        drop(handle);
        h_rest.abort();
    }
}
