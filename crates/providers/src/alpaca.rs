//! Alpaca US stocks market data (tier C: personal account; Finnhub backup).
//!
//! Uses only Alpaca's Market Data v2 endpoints (`data.alpaca.markets` and
//! `stream.data.alpaca.markets/v2/iex`) — never trading or account endpoints.
//! The free Basic plan streams up to 30 IEX symbols over one WebSocket and
//! allows 200 REST requests/minute; symbols beyond 30 are polled via batch
//! `/v2/stocks/snapshots`.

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

use crate::time::local_to_ms;

const REST_BASE: &str = "https://data.alpaca.markets/v2";
const WS_BASE: &str = "wss://stream.data.alpaca.markets/v2/iex";
/// Same US exchange prefixes as Finnhub so Alpaca acts as its automatic backup.
const PREFIXES: [&str; 5] = ["NASDAQ", "NYSE", "AMEX", "ARCA", "CBOE"];
/// Free Basic plan: 200 REST req/min, 30 concurrent IEX WebSocket symbols.
const PER_MINUTE: u32 = 200;
const MAX_STREAMS: usize = 30;
const POLL_EVERY: Duration = Duration::from_secs(30);
const SNAPSHOT_MAX_AGE: Duration = Duration::from_secs(30 * 60);
/// Starting backoff interval for batch-retrying symbols still missing a previous close.
const MISSING_RETRY_BASE: Duration = Duration::from_secs(60);
const FLUSH_EVERY: Duration = Duration::from_millis(500);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const AUTH_TIMEOUT: Duration = Duration::from_secs(10);
const PING_EVERY: Duration = Duration::from_secs(60);
const SILENCE: Duration = Duration::from_secs(180);

/// Curated fallback catalog so `search()` works without touching trading hosts.
const COMMON_STOCKS: &[(&str, &str, &str)] = &[
    ("NASDAQ", "AAPL", "Apple Inc."),
    ("NASDAQ", "MSFT", "Microsoft Corporation"),
    ("NASDAQ", "NVDA", "NVIDIA Corporation"),
    ("NASDAQ", "AMZN", "Amazon.com, Inc."),
    ("NASDAQ", "GOOGL", "Alphabet Inc."),
    ("NASDAQ", "META", "Meta Platforms, Inc."),
    ("NASDAQ", "TSLA", "Tesla, Inc."),
    ("NASDAQ", "AVGO", "Broadcom Inc."),
    ("NASDAQ", "AMD", "Advanced Micro Devices, Inc."),
    ("NASDAQ", "NFLX", "Netflix, Inc."),
    ("NASDAQ", "QQQ", "Invesco QQQ Trust"),
    ("ARCA", "SPY", "SPDR S&P 500 ETF Trust"),
    ("ARCA", "VOO", "Vanguard S&P 500 ETF"),
    ("ARCA", "VTI", "Vanguard Total Stock Market ETF"),
    ("NYSE", "TSM", "Taiwan Semiconductor Manufacturing Co."),
    ("NYSE", "BRK.B", "Berkshire Hathaway Inc."),
    ("NYSE", "JPM", "JPMorgan Chase & Co."),
    ("NYSE", "V", "Visa Inc."),
];

#[derive(Debug, Clone, Deserialize)]
struct SnapshotPayload {
    #[serde(rename = "latestTrade")]
    latest_trade: Option<RestTrade>,
    #[serde(rename = "dailyBar")]
    daily_bar: Option<Bar>,
    #[serde(rename = "prevDailyBar")]
    prev_daily_bar: Option<Bar>,
}

#[derive(Debug, Clone, Deserialize)]
struct RestTrade {
    p: f64,
    #[serde(default)]
    s: Option<f64>,
    #[serde(default)]
    t: String,
}

#[derive(Debug, Clone, Deserialize)]
struct Bar {
    c: f64,
    #[serde(default)]
    v: Option<f64>,
    #[serde(default)]
    h: Option<f64>,
    #[serde(default)]
    l: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Snapshot {
    price: f64,
    previous_close: f64,
    volume: Option<f64>,
    ts: i64,
    high: Option<f64>,
    low: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
struct Trade {
    symbol: String,
    price: f64,
    volume: Option<f64>,
    ts: i64,
}

type Snapshots = HashMap<String, (Instant, Snapshot)>;

struct Client {
    http: reqwest::Client,
    rest_base: String,
    ws_base: String,
    limiter: RateLimiter,
    snapshots: Mutex<Snapshots>,
    poll_every: Duration,
    snapshot_max_age: Duration,
}

pub struct Alpaca {
    client: Arc<Client>,
    key: RwLock<Option<Secret>>,
}

impl Default for Alpaca {
    fn default() -> Self {
        Self::new()
    }
}

impl Alpaca {
    pub fn new() -> Self {
        Self::at_with_intervals(REST_BASE, WS_BASE, POLL_EVERY, SNAPSHOT_MAX_AGE)
    }

    #[cfg(test)]
    fn at(rest_base: &str, ws_base: &str) -> Self {
        Self::at_with_intervals(rest_base, ws_base, POLL_EVERY, SNAPSHOT_MAX_AGE)
    }

    fn at_with_intervals(
        rest_base: &str,
        ws_base: &str,
        poll_every: Duration,
        snapshot_max_age: Duration,
    ) -> Self {
        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        if rest_base.starts_with("http://127.0.0.1") || rest_base.starts_with("http://localhost") {
            builder = builder.no_proxy();
        }
        let http = builder.build().unwrap_or_default();
        Self {
            client: Arc::new(Client {
                http,
                rest_base: rest_base.trim_end_matches('/').into(),
                ws_base: ws_base.into(),
                limiter: RateLimiter::per_minute(PER_MINUTE - 20, 10),
                snapshots: Mutex::default(),
                poll_every,
                snapshot_max_age,
            }),
            key: RwLock::new(None),
        }
    }

    fn key(&self) -> Option<Secret> {
        let key = self.key.read().unwrap_or_else(PoisonError::into_inner);
        key.clone()
    }
}

/// Splits `"<api_key>:<api_secret>"` as stored by `commands::check_key`.
fn split_credentials(secret: &Secret) -> Option<(&str, &str)> {
    let (id, key) = secret.expose().split_once(':')?;
    let (id, key) = (id.trim(), key.trim());
    if id.is_empty() || key.is_empty() {
        return None;
    }
    Some((id, key))
}

fn parse_rfc3339_ms(raw: &str) -> Option<i64> {
    let trimmed = raw.trim().trim_end_matches('Z');
    let (date, time) = trimmed.split_once('T')?;
    local_to_ms(date, time, 0)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

impl Client {
    async fn get(&self, path: &str, secret: &Secret) -> Result<reqwest::Response, AdapterError> {
        let (key_id, key_secret) = split_credentials(secret).ok_or(AdapterError::InvalidKey)?;
        let mut h_id =
            reqwest::header::HeaderValue::from_str(key_id).map_err(|_| AdapterError::InvalidKey)?;
        h_id.set_sensitive(true);
        let mut h_secret = reqwest::header::HeaderValue::from_str(key_secret)
            .map_err(|_| AdapterError::InvalidKey)?;
        h_secret.set_sensitive(true);

        let url = format!("{}{path}", self.rest_base);
        let mut retried = false;
        let response = loop {
            self.limiter.acquire().await;
            let req = self
                .http
                .get(&url)
                .header("APCA-API-KEY-ID", h_id.clone())
                .header("APCA-API-SECRET-KEY", h_secret.clone());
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

    async fn fetch_snapshots(
        &self,
        symbols: &[String],
        secret: &Secret,
    ) -> Result<HashMap<String, Snapshot>, AdapterError> {
        if symbols.is_empty() {
            return Ok(HashMap::new());
        }
        let joined = symbols.join(",");
        let path = format!("/stocks/snapshots?symbols={joined}&feed=iex");
        let response = self.get(&path, secret).await?;
        let raw: HashMap<String, SnapshotPayload> = response.json().await.map_err(read_error)?;
        let mut out = HashMap::with_capacity(raw.len());
        let now = Instant::now();
        let fallback_ts = now_ms();
        let mut cache = self
            .snapshots
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        for (sym, payload) in raw {
            if let Some(snap) = snapshot_from_payload(&payload, fallback_ts) {
                cache.insert(sym.clone(), (now, snap));
                out.insert(sym, snap);
            }
        }
        Ok(out)
    }

    /// Pure in-memory lookup of the last known previous close. Never performs
    /// network I/O on the WebSocket flush path; periodic refreshes and backoff
    /// retries for missing symbols happen in `refresh_loop`.
    fn cached_prev_close(&self, symbol: &str) -> Option<f64> {
        let cache = self
            .snapshots
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        cache.get(symbol).map(|(_, s)| s.previous_close)
    }

    fn missing_prev_close(&self, symbols: &[String]) -> Vec<String> {
        let cache = self
            .snapshots
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        symbols
            .iter()
            .filter(|s| !cache.contains_key(s.as_str()))
            .cloned()
            .collect()
    }
}

fn snapshot_from_payload(payload: &SnapshotPayload, fallback_ts: i64) -> Option<Snapshot> {
    let (price, volume, ts) = if let Some(t) = &payload.latest_trade {
        let ts = parse_rfc3339_ms(&t.t).unwrap_or(fallback_ts);
        let vol = payload.daily_bar.as_ref().and_then(|b| b.v).or(t.s);
        (t.p, vol, ts)
    } else if let Some(b) = &payload.daily_bar {
        (b.c, b.v, fallback_ts)
    } else {
        return None;
    };
    if !price.is_finite() || price <= 0.0 {
        return None;
    }
    let previous_close = payload
        .prev_daily_bar
        .as_ref()
        .map(|b| b.c)
        .filter(|c| c.is_finite() && *c > 0.0)?;
    let day = payload.daily_bar.as_ref();
    Some(Snapshot {
        price,
        previous_close,
        volume,
        ts,
        high: day.and_then(|b| b.h),
        low: day.and_then(|b| b.l),
    })
}

fn build_quote(
    asset: AssetId,
    price: f64,
    prev_close: f64,
    volume: Option<f64>,
    ts: i64,
) -> Option<Quote> {
    if !price.is_finite() || price <= 0.0 {
        return None;
    }
    let decimal = Decimal::from_f64(price)?;
    let change_pct = if prev_close.is_finite() && prev_close > 0.0 {
        (price - prev_close) / prev_close * 100.0
    } else {
        0.0
    };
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

fn read_error(err: reqwest::Error) -> AdapterError {
    if err.is_decode() {
        AdapterError::Rejected("unexpected response format".into())
    } else {
        http_error(err)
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

/// Keeps the newest trade per symbol while adding up every trade's size.
fn merge_trade(pending: &mut HashMap<String, Trade>, mut t: Trade) {
    if let Some(old) = pending.remove(&t.symbol) {
        let size = match (old.volume, t.volume) {
            (None, None) => None,
            (a, b) => Some(a.unwrap_or(0.0) + b.unwrap_or(0.0)),
        };
        if old.ts > t.ts {
            t = old;
        }
        t.volume = size;
    }
    pending.insert(t.symbol.clone(), t);
}

fn parse_ws_messages(raw: &str) -> (bool, bool, Vec<Trade>) {
    let mut authed = false;
    let mut auth_failed = false;
    let mut trades = Vec::new();

    let Ok(items) = serde_json::from_str::<Vec<serde_json::Value>>(raw) else {
        return (false, false, trades);
    };

    for item in items {
        let Some(kind) = item.get("T").and_then(|v| v.as_str()) else {
            continue;
        };
        match kind {
            "success" => {
                if item.get("msg").and_then(|v| v.as_str()) == Some("authenticated") {
                    authed = true;
                }
            }
            "error" => {
                let code = item.get("code").and_then(|v| v.as_u64()).unwrap_or(0);
                if matches!(code, 401..=403) {
                    auth_failed = true;
                }
            }
            "t" => {
                let Some(symbol) = item.get("S").and_then(|v| v.as_str()) else {
                    continue;
                };
                let Some(price) = item.get("p").and_then(|v| v.as_f64()) else {
                    continue;
                };
                if !price.is_finite() || price <= 0.0 {
                    continue;
                }
                let volume = item.get("s").and_then(|v| v.as_f64());
                let ts = item
                    .get("t")
                    .and_then(|v| v.as_str())
                    .and_then(parse_rfc3339_ms)
                    .unwrap_or_else(now_ms);
                trades.push(Trade {
                    symbol: symbol.to_string(),
                    price,
                    volume,
                    ts,
                });
            }
            _ => {}
        }
    }

    (authed, auth_failed, trades)
}

#[async_trait]
impl ProviderAdapter for Alpaca {
    fn id(&self) -> &'static str {
        "alpaca"
    }

    fn markets(&self) -> &[Market] {
        &[Market::UsStock]
    }

    fn exchanges(&self) -> &[&'static str] {
        &PREFIXES
    }

    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::PersonalUse,
            needs_brokerage_account: false,
            delayed: false,
            attribution: None,
            terms_url: "https://alpaca.markets/data",
            verified_on: "2026-12-17",
        }
    }

    fn needs_key(&self) -> bool {
        true
    }

    fn needs_secret(&self) -> bool {
        true
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(PER_MINUTE),
            per_day: None,
            max_subscriptions: Some(MAX_STREAMS as u32),
        }
    }

    fn set_key(&self, key: Option<Secret>) {
        let mut slot = self.key.write().unwrap_or_else(PoisonError::into_inner);
        *slot = key;
    }

    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        let owned = self.key();
        let Some(secret) = key.or(owned.as_ref()) else {
            return Ok(ProviderTestResult::InvalidKey);
        };
        if split_credentials(secret).is_none() {
            return Ok(ProviderTestResult::InvalidKey);
        }
        match self
            .client
            .get("/stocks/snapshots?symbols=AAPL&feed=iex", secret)
            .await
        {
            Ok(_) => Ok(ProviderTestResult::Ok {
                realtime: true,
                asset_count: None,
                quota_left: None,
            }),
            Err(AdapterError::InvalidKey) => Ok(ProviderTestResult::InvalidKey),
            Err(AdapterError::RateLimited) => Err(AdapterError::RateLimited),
            Err(AdapterError::Network(_)) | Err(AdapterError::Rejected(_)) => {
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
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let upper = q.to_ascii_uppercase();
        let mut out: Vec<AssetInfo> = COMMON_STOCKS
            .iter()
            .filter(|(_, sym, name)| {
                sym.contains(&upper) || name.to_ascii_uppercase().contains(&upper)
            })
            .filter_map(|(ex, sym, name)| {
                let id = AssetId::new(ex, sym).ok()?;
                Some(AssetInfo {
                    id,
                    name: (*name).to_string(),
                    market: Market::UsStock,
                })
            })
            .collect();

        // If the query looks like a ticker not in the static table and a key is set,
        // verify it against the market-data snapshot endpoint (no trading host).
        let is_ticker = !upper.is_empty()
            && upper.len() <= 6
            && upper.chars().all(|c| c.is_ascii_uppercase() || c == '.');
        if is_ticker && !out.iter().any(|a| a.id.symbol() == upper) {
            if let Some(secret) = self.key() {
                if let Ok(snaps) = self
                    .client
                    .fetch_snapshots(std::slice::from_ref(&upper), &secret)
                    .await
                {
                    if snaps.contains_key(&upper) {
                        if let Ok(id) = AssetId::new("NASDAQ", &upper) {
                            out.insert(
                                0,
                                AssetInfo {
                                    id,
                                    name: upper,
                                    market: Market::UsStock,
                                },
                            );
                        }
                    }
                }
            }
        }

        out.truncate(20);
        Ok(out)
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        let secret = self.key().ok_or(AdapterError::KeyMissing)?;
        if split_credentials(&secret).is_none() {
            return Err(AdapterError::InvalidKey);
        }
        if assets.is_empty() {
            return Err(AdapterError::Rejected("no assets to subscribe".into()));
        }

        let mut by_symbol: HashMap<String, Vec<AssetId>> = HashMap::new();
        let mut ordered_symbols = Vec::new();
        for asset in assets {
            if !PREFIXES.contains(&asset.exchange()) {
                return Err(AdapterError::UnsupportedAsset(asset.clone()));
            }
            let sym = asset.symbol().to_string();
            let entry = by_symbol.entry(sym.clone()).or_insert_with(|| {
                ordered_symbols.push(sym);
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
                _ = run_session(client, secret, ordered_symbols, by_symbol, tx) => {}
            }
        });

        Ok(handle)
    }
}

async fn emit_snapshots(
    snaps: HashMap<String, Snapshot>,
    by_symbol: &HashMap<String, Vec<AssetId>>,
    tx: &tokio::sync::mpsc::Sender<Quote>,
) -> bool {
    for (sym, snap) in snaps {
        if let Some(assets) = by_symbol.get(&sym) {
            for asset in assets {
                if let Some(mut quote) = build_quote(
                    asset.clone(),
                    snap.price,
                    snap.previous_close,
                    snap.volume,
                    snap.ts,
                ) {
                    (quote.day_high, quote.day_low) = crate::day_range(snap.high, snap.low);
                    if tx.send(quote).await.is_err() {
                        return false;
                    }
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
    tx: tokio::sync::mpsc::Sender<Quote>,
) {
    // Seed reference closes & emit initial snapshots immediately.
    if let Ok(snaps) = client.fetch_snapshots(&symbols, &secret).await {
        if !emit_snapshots(snaps, &by_symbol, &tx).await {
            return;
        }
    }

    let (stream_syms, poll_syms) = if symbols.len() > MAX_STREAMS {
        (
            symbols[..MAX_STREAMS].to_vec(),
            symbols[MAX_STREAMS..].to_vec(),
        )
    } else {
        (symbols, Vec::new())
    };

    // Structured concurrency: all child loops live inside this future so
    // dropping `SubscriptionHandle` cancels them immediately with zero leaks.
    let ws_loop = async {
        let mut backoff = Backoff::default();
        while !tx.is_closed() {
            let outcome = stream_once(&client, &secret, &stream_syms, &by_symbol, &tx).await;
            match outcome {
                StreamOutcome::ChannelClosed | StreamOutcome::AuthFailed => break,
                StreamOutcome::Disconnected { saw_data } => {
                    if saw_data {
                        backoff.reset();
                    }
                    tokio::time::sleep(backoff.next_delay()).await;
                }
            }
        }
    };

    // Periodically refresh previous-close snapshots for streamed symbols (every
    // 30 minutes across trading days), and batch-retry any symbols still missing
    // a previous close with exponential backoff (starting at 1 minute, capped at
    // snapshot_max_age) so per-trade flushes never issue REST requests.
    let refresh_loop = async {
        let mut next_full = Instant::now() + client.snapshot_max_age;
        let mut missing_delay = MISSING_RETRY_BASE.min(client.snapshot_max_age);
        while !tx.is_closed() {
            let missing = client.missing_prev_close(&stream_syms);
            let now = Instant::now();
            if missing.is_empty() {
                missing_delay = MISSING_RETRY_BASE.min(client.snapshot_max_age);
                tokio::time::sleep_until(next_full).await;
                let _ = client.fetch_snapshots(&stream_syms, &secret).await;
                next_full = Instant::now() + client.snapshot_max_age;
            } else {
                let next_missing = now + missing_delay;
                if next_missing < next_full {
                    tokio::time::sleep_until(next_missing).await;
                    let _ = client.fetch_snapshots(&missing, &secret).await;
                    missing_delay = (missing_delay * 2).min(client.snapshot_max_age);
                } else {
                    tokio::time::sleep_until(next_full).await;
                    let _ = client.fetch_snapshots(&stream_syms, &secret).await;
                    next_full = Instant::now() + client.snapshot_max_age;
                }
            }
        }
    };

    // Poll symbols beyond the 30-symbol IEX WebSocket cap.
    let poll_loop = async {
        if poll_syms.is_empty() {
            return;
        }
        let mut interval = tokio::time::interval(client.poll_every);
        interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
        interval.tick().await;
        while !tx.is_closed() {
            interval.tick().await;
            if let Ok(snaps) = client.fetch_snapshots(&poll_syms, &secret).await {
                if !emit_snapshots(snaps, &by_symbol, &tx).await {
                    break;
                }
            }
        }
    };

    tokio::join!(ws_loop, refresh_loop, poll_loop);
}

enum StreamOutcome {
    ChannelClosed,
    AuthFailed,
    Disconnected { saw_data: bool },
}

async fn stream_once(
    client: &Client,
    secret: &Secret,
    symbols: &[String],
    by_symbol: &HashMap<String, Vec<AssetId>>,
    tx: &tokio::sync::mpsc::Sender<Quote>,
) -> StreamOutcome {
    let Some((key_id, key_secret)) = split_credentials(secret) else {
        return StreamOutcome::AuthFailed;
    };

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
        "action": "auth",
        "key": key_id,
        "secret": key_secret,
    })
    .to_string();
    if sink.send(Message::Text(auth_msg.into())).await.is_err() {
        return StreamOutcome::Disconnected { saw_data: false };
    }

    // Wait for `authenticated` within AUTH_TIMEOUT.
    let auth_deadline = Instant::now() + AUTH_TIMEOUT;
    let mut authed = false;
    while !authed {
        let remaining = auth_deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return StreamOutcome::Disconnected { saw_data: false };
        }
        match timeout(remaining, stream.next()).await {
            Ok(Some(Ok(Message::Text(text)))) => {
                let (ok, failed, _) = parse_ws_messages(&text);
                if failed {
                    return StreamOutcome::AuthFailed;
                }
                if ok {
                    authed = true;
                }
            }
            Ok(Some(Ok(Message::Ping(payload)))) => {
                if sink.send(Message::Pong(payload)).await.is_err() {
                    return StreamOutcome::Disconnected { saw_data: false };
                }
            }
            Ok(Some(Ok(_))) => {}
            _ => return StreamOutcome::Disconnected { saw_data: false },
        }
    }

    let sub_msg = json!({
        "action": "subscribe",
        "trades": symbols,
    })
    .to_string();
    if sink.send(Message::Text(sub_msg.into())).await.is_err() {
        return StreamOutcome::Disconnected { saw_data: false };
    }

    let mut pending: HashMap<String, Trade> = HashMap::new();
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
                        let (_, failed, trades) = parse_ws_messages(&text);
                        if failed {
                            return StreamOutcome::AuthFailed;
                        }
                        for t in trades {
                            saw_data = true;
                            merge_trade(&mut pending, t);
                        }
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        last_activity = Instant::now();
                        if sink.send(Message::Pong(payload)).await.is_err() {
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
                        tracing::debug!("alpaca websocket disconnected: {}", ws_error_kind(&e));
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
                            // Never emit a fabricated 0% quote or block the flush loop with REST.
                            continue;
                        };
                        for asset in assets {
                            // A trade's size is not the day's volume: it goes to
                            // `volume_delta` only (decision 0023).
                            if let Some(mut quote) = build_quote(asset.clone(), t.price, prev, None, t.ts) {
                                quote.volume_delta = t.volume;
                                if tx.send(quote).await.is_err() {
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

    async fn spawn_http_mock(status: &str, body: String) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let status = status.to_string();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let status = status.clone();
                let body = body.clone();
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
        format!("http://{addr}/v2")
    }

    async fn spawn_ws_mock(expected_key: &'static str, expected_secret: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            let Ok(mut ws) = tokio_tungstenite::accept_async(stream).await else {
                return;
            };
            let _ = ws
                .send(Message::Text(
                    r#"[{"T":"success","msg":"connected"}]"#.into(),
                ))
                .await;

            // Read auth message
            if let Some(Ok(Message::Text(txt))) = ws.next().await {
                let v: serde_json::Value = serde_json::from_str(&txt).unwrap_or_default();
                let ok = v.get("action").and_then(|x| x.as_str()) == Some("auth")
                    && v.get("key").and_then(|x| x.as_str()) == Some(expected_key)
                    && v.get("secret").and_then(|x| x.as_str()) == Some(expected_secret);
                if ok {
                    let _ = ws
                        .send(Message::Text(
                            r#"[{"T":"success","msg":"authenticated"}]"#.into(),
                        ))
                        .await;
                } else {
                    let _ = ws
                        .send(Message::Text(
                            r#"[{"T":"error","code":402,"msg":"auth failed"}]"#.into(),
                        ))
                        .await;
                    return;
                }
            }

            // Read subscribe message
            if let Some(Ok(Message::Text(_))) = ws.next().await {
                let _ = ws
                    .send(Message::Text(
                        r#"[{"T":"t","S":"AAPL","p":210.0,"s":100,"t":"2026-12-17T14:30:00.250000000Z"}]"#.into(),
                    ))
                    .await;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        });
        format!("ws://{addr}/v2/iex")
    }

    #[test]
    fn parses_rfc3339_safely() {
        assert_eq!(
            parse_rfc3339_ms("1970-01-01T00:00:00.250000000Z"),
            Some(250)
        );
        assert_eq!(parse_rfc3339_ms("not-a-timestamp"), None);
        assert_eq!(parse_rfc3339_ms("2026-12-17T10:00:00.日本語Z"), None);
    }

    #[tokio::test]
    async fn test_credentials_and_401_and_429() {
        let rest = spawn_http_mock(
            "200 OK",
            r#"{"AAPL":{"latestTrade":{"p":205.0,"s":50,"t":"2026-12-17T14:00:00Z"},"prevDailyBar":{"c":200.0,"v":1000}}}"#.into(),
        )
        .await;
        let adapter = Alpaca::at(&rest, "ws://127.0.0.1:1");
        let good = Secret::new("PK_TEST_KEY:SECRET_VALUE");
        assert!(matches!(
            adapter.test(Some(&good)).await.unwrap(),
            ProviderTestResult::Ok { realtime: true, .. }
        ));
        // Missing secret portion returns InvalidKey without hitting network.
        let malformed = Secret::new("PK_ONLY_NO_COLON");
        assert_eq!(
            adapter.test(Some(&malformed)).await.unwrap(),
            ProviderTestResult::InvalidKey
        );

        let rest_401 =
            spawn_http_mock("401 Unauthorized", r#"{"message":"forbidden"}"#.into()).await;
        let adapter_401 = Alpaca::at(&rest_401, "ws://127.0.0.1:1");
        assert_eq!(
            adapter_401.test(Some(&good)).await.unwrap(),
            ProviderTestResult::InvalidKey
        );

        let rest_429 =
            spawn_http_mock("429 Too Many Requests", r#"{"message":"limit"}"#.into()).await;
        let adapter_429 = Alpaca::at(&rest_429, "ws://127.0.0.1:1");
        assert!(matches!(
            adapter_429.test(Some(&good)).await,
            Err(AdapterError::RateLimited)
        ));
    }

    #[tokio::test]
    async fn streams_initial_snapshot_and_live_trade() {
        let rest = spawn_http_mock(
            "200 OK",
            r#"{"AAPL":{"latestTrade":{"p":204.0,"s":50,"t":"2026-12-17T14:00:00Z"},"dailyBar":{"c":204.0,"h":205.5,"l":199.5},"prevDailyBar":{"c":200.0,"v":1000}}}"#.into(),
        )
        .await;
        let ws = spawn_ws_mock("PK_DEMO", "SEC_DEMO").await;
        let adapter = Alpaca::at(&rest, &ws);
        adapter.set_key(Some(Secret::new("PK_DEMO:SEC_DEMO")));

        let aapl = AssetId::new("NASDAQ", "AAPL").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(16);
        let _handle = adapter
            .subscribe(std::slice::from_ref(&aapl), tx)
            .await
            .unwrap();

        let first = timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(first.asset, aapl);
        assert!((first.change_pct - 2.0).abs() < 1e-6);
        assert_eq!(first.day_high.unwrap().to_string(), "205.5");
        assert_eq!(first.day_low.unwrap().to_string(), "199.5");

        let second = timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(second.asset, aapl);
        assert_eq!(second.price, Decimal::from_f64(210.0).unwrap());
        assert!((second.change_pct - 5.0).abs() < 1e-6);
        assert!(!second.delayed);
        assert_eq!(second.volume, None);
        assert!(second.volume_delta.is_some_and(|v| v > 0.0));
    }

    #[test]
    fn coalesced_trades_keep_every_size() {
        let trade = |p: f64, v: f64, ts: i64| Trade {
            symbol: "AAPL".into(),
            price: p,
            volume: Some(v),
            ts,
        };
        let mut pending = HashMap::new();
        merge_trade(&mut pending, trade(210.0, 100.0, 2));
        merge_trade(&mut pending, trade(209.0, 50.0, 1)); // older, out of order
        merge_trade(&mut pending, trade(211.0, 5.0, 3));
        let t = &pending["AAPL"];
        assert_eq!((t.price, t.volume), (211.0, Some(155.0)));
    }

    #[tokio::test]
    async fn search_finds_common_stocks() {
        let adapter = Alpaca::at("http://127.0.0.1:1", "ws://127.0.0.1:1");
        let results = adapter.search("aapl").await.unwrap();
        assert!(results.iter().any(|r| r.id.to_string() == "NASDAQ:AAPL"));
    }

    #[tokio::test]
    async fn missing_prev_close_does_not_fetch_per_trade_and_other_symbols_flow() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        // Mock REST: AAPL has prevDailyBar, NEWIPO does NOT. Count every HTTP hit.
        let rest_hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&rest_hits);
        let rest_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let rest_addr = rest_listener.local_addr().unwrap();
        let rest_server = tokio::spawn(async move {
            let body = r#"{"AAPL":{"latestTrade":{"p":204.0,"s":50,"t":"2026-12-17T14:00:00Z"},"prevDailyBar":{"c":200.0,"v":1000}},"NEWIPO":{"latestTrade":{"p":25.0,"s":10,"t":"2026-12-17T14:00:00Z"}}}"#;
            while let Ok((mut sock, _)) = rest_listener.accept().await {
                let hits_c = Arc::clone(&hits_srv);
                tokio::spawn(async move {
                    let mut req = Vec::with_capacity(1024);
                    let mut buf = [0u8; 1024];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => req.extend_from_slice(&buf[..n]),
                        }
                    }
                    hits_c.fetch_add(1, Ordering::SeqCst);
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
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

        // Mock WS: sends 5 consecutive NEWIPO trades AND a live AAPL trade.
        let ws_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let ws_addr = ws_listener.local_addr().unwrap();
        let ws_server = tokio::spawn(async move {
            let Ok((stream, _)) = ws_listener.accept().await else {
                return;
            };
            let Ok(mut ws) = tokio_tungstenite::accept_async(stream).await else {
                return;
            };
            let _ = ws
                .send(Message::Text(
                    r#"[{"T":"success","msg":"connected"}]"#.into(),
                ))
                .await;
            let _ = ws.next().await; // auth
            let _ = ws
                .send(Message::Text(
                    r#"[{"T":"success","msg":"authenticated"}]"#.into(),
                ))
                .await;
            let _ = ws.next().await; // subscribe
            for i in 1..=5 {
                let price = 25.0 + f64::from(i);
                let frame = format!(
                    r#"[{{"T":"t","S":"NEWIPO","p":{price},"s":10,"t":"2026-12-17T14:30:0{i}.000Z"}}]"#
                );
                let _ = ws.send(Message::Text(frame.into())).await;
                tokio::time::sleep(Duration::from_millis(60)).await;
            }
            let _ = ws
                .send(Message::Text(
                    r#"[{"T":"t","S":"AAPL","p":210.0,"s":100,"t":"2026-12-17T14:30:10.000Z"}]"#
                        .into(),
                ))
                .await;
            tokio::time::sleep(Duration::from_secs(2)).await;
        });

        let adapter = Alpaca::at(
            &format!("http://{rest_addr}/v2"),
            &format!("ws://{ws_addr}/v2/iex"),
        );
        adapter.set_key(Some(Secret::new("PK_DEMO:SEC_DEMO")));

        let aapl = AssetId::new("NASDAQ", "AAPL").unwrap();
        let newipo = AssetId::new("NASDAQ", "NEWIPO").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(16);
        let handle = adapter
            .subscribe(&[aapl.clone(), newipo.clone()], tx)
            .await
            .unwrap();

        // Receive initial AAPL snapshot (204) + live AAPL trade (210); NEWIPO must never emit.
        let mut received = Vec::new();
        while let Ok(Some(q)) = timeout(Duration::from_millis(1200), rx.recv()).await {
            received.push(q);
            if received.len() >= 2 {
                break;
            }
        }
        assert!(received.iter().all(|q| q.asset == aapl));
        assert!(received
            .iter()
            .any(|q| q.price == Decimal::from_f64(210.0).unwrap()));
        // Only the single initial batch snapshot request should have been made (0 per-trade REST hits).
        assert_eq!(
            rest_hits.load(Ordering::SeqCst),
            1,
            "missing prev_close must not issue REST calls on every trade"
        );

        drop(handle);
        rest_server.abort();
        ws_server.abort();
    }

    #[tokio::test]
    async fn falls_back_from_keyless_finnhub_to_alpaca() {
        let rest = spawn_http_mock(
            "200 OK",
            r#"{"AAPL":{"latestTrade":{"p":204.0,"s":50,"t":"2026-12-17T14:00:00Z"},"prevDailyBar":{"c":200.0,"v":1000}}}"#.into(),
        )
        .await;
        let ws = spawn_ws_mock("PK_DEMO", "SEC_DEMO").await;

        let finnhub = Arc::new(crate::finnhub::Finnhub::new()); // no key -> KeyMissing
        let alpaca = Arc::new(Alpaca::at(&rest, &ws));
        alpaca.set_key(Some(Secret::new("PK_DEMO:SEC_DEMO")));

        let mut hub = tickerscape_hub::DataHub::new();
        hub.register(finnhub);
        hub.register(alpaca);

        let mut quotes = hub.quotes();
        let aapl = AssetId::new("NASDAQ", "AAPL").unwrap();
        let errors = hub.set_watchlist(std::slice::from_ref(&aapl)).await;
        assert!(errors.is_empty(), "unexpected watch errors: {errors:?}");

        let q = timeout(Duration::from_secs(3), quotes.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset, aapl);
        assert!((q.change_pct - 2.0).abs() < 1e-6);
    }

    #[tokio::test]
    async fn overflow_polling_stops_immediately_when_unsubscribed() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&hits);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let body = r#"{"SYM31":{"latestTrade":{"p":105.0,"s":10,"t":"2026-12-17T14:00:00Z"},"prevDailyBar":{"c":100.0,"v":500}}}"#;
            while let Ok((mut sock, _)) = listener.accept().await {
                let hits_c = Arc::clone(&hits_srv);
                tokio::spawn(async move {
                    let mut req = Vec::with_capacity(1024);
                    let mut buf = [0u8; 1024];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => req.extend_from_slice(&buf[..n]),
                        }
                    }
                    hits_c.fetch_add(1, Ordering::SeqCst);
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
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

        let rest = format!("http://{addr}/v2");
        let adapter = Alpaca::at_with_intervals(
            &rest,
            "ws://127.0.0.1:1",
            Duration::from_millis(40),
            SNAPSHOT_MAX_AGE,
        );
        adapter.set_key(Some(Secret::new("PK_DEMO:SEC_DEMO")));

        // 31 symbols -> 30 streamed + 1 overflow (SYM31) polled every 40ms.
        let assets: Vec<AssetId> = (1..=31)
            .map(|i| AssetId::new("NASDAQ", &format!("SYM{i}")).unwrap())
            .collect();
        let (tx, mut rx) = tokio::sync::mpsc::channel(64);
        let handle = adapter.subscribe(&assets, tx).await.unwrap();

        // Wait for initial snapshot + at least one overflow poll.
        let _ = timeout(Duration::from_secs(2), rx.recv()).await.unwrap();
        let _ = timeout(Duration::from_secs(2), rx.recv()).await.unwrap();
        assert!(hits.load(Ordering::SeqCst) >= 2);

        // Unsubscribe: polling must stop immediately and send zero further requests.
        drop(handle);
        tokio::time::sleep(Duration::from_millis(30)).await;
        let after_drop = hits.load(Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(160)).await;
        assert_eq!(
            hits.load(Ordering::SeqCst),
            after_drop,
            "overflow polling continued after SubscriptionHandle was dropped"
        );
        server.abort();
    }
}
