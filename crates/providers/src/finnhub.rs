//! Finnhub US stocks and ETFs (tier C: "Personal Use"; the user's own free key).
//!
//! Trades arrive over one WebSocket: the free plan streams 50 symbols and
//! allows a single connection per key. Trades carry no reference price, so
//! `/quote` supplies the previous close, and also the price of every symbol
//! beyond the first 50.
//!
//! The WebSocket takes the key in its address. Connection errors are therefore
//! logged by kind only, never with their full text.

use async_trait::async_trait;
use futures_util::{SinkExt, StreamExt};
use rust_decimal::prelude::FromPrimitive;
use rust_decimal::Decimal;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError, RwLock};
use std::time::Duration;
use tickerscape_hub::{Backoff, RateLimiter};
use tickerscape_provider::*;
use tokio::time::{timeout, Instant, MissedTickBehavior};
use tokio_tungstenite::tungstenite::{Error as WsError, Message};

const REST_BASE: &str = "https://finnhub.io/api/v1";
const WS_BASE: &str = "wss://ws.finnhub.io";
/// Exchange prefixes and the market codes (MIC) behind them.
const EXCHANGES: [(&str, &str); 5] = [
    ("NASDAQ", "XNAS"),
    ("NYSE", "XNYS"),
    ("AMEX", "XASE"),
    ("ARCA", "ARCX"),
    ("CBOE", "BATS"),
];
const PREFIXES: [&str; 5] = ["NASDAQ", "NYSE", "AMEX", "ARCA", "CBOE"];
/// Free plan; see https://finnhub.io/pricing.
const PER_MINUTE: u32 = 60;
const MAX_STREAMS: usize = 50;
/// The list is several megabytes and changes about once a day.
const SYMBOLS_MAX_AGE: Duration = Duration::from_secs(24 * 3600);
/// How often symbols beyond the streaming limit are polled, at best.
const POLL_EVERY: Duration = Duration::from_secs(30);
/// Refreshing picks up the new previous close each trading day.
const SNAPSHOT_MAX_AGE: Duration = Duration::from_secs(30 * 60);
/// Busy stocks trade many times per second; pass on the last price only.
const FLUSH_EVERY: Duration = Duration::from_millis(500);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// We ping when it is quiet, so longer silence means a dead connection.
const PING_EVERY: Duration = Duration::from_secs(60);
const SILENCE: Duration = Duration::from_secs(180);

/// One entry of `/stock/symbol?exchange=US`.
#[derive(Debug, Clone, Deserialize)]
pub struct Listing {
    symbol: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    mic: String,
}

/// The parts of `/quote` we use.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Snapshot {
    price: f64,
    previous_close: f64,
    /// Unix ms of the last trade.
    ts: i64,
    high: Option<f64>,
    low: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Trade {
    symbol: String,
    price: f64,
    ts: i64,
    /// Total size of this symbol's trades in the message.
    volume: f64,
}

type Listings = Arc<Vec<Listing>>;
type Snapshots = HashMap<String, (Instant, Snapshot)>;

/// Everything the background task shares with the adapter.
struct Client {
    http: reqwest::Client,
    rest_base: String,
    ws_base: String,
    limiter: RateLimiter,
    snapshots: Mutex<Snapshots>,
}

pub struct Finnhub {
    client: Arc<Client>,
    key: RwLock<Option<Secret>>,
    listings: tokio::sync::Mutex<Option<(Instant, Listings)>>,
}

impl Default for Finnhub {
    fn default() -> Self {
        Self::new()
    }
}

impl Finnhub {
    pub fn new() -> Self {
        Self::at(REST_BASE, WS_BASE)
    }

    fn at(rest_base: &str, ws_base: &str) -> Self {
        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(5))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        if rest_base.starts_with("http://127.0.0.1") || rest_base.starts_with("http://localhost") {
            builder = builder.no_proxy().pool_max_idle_per_host(0);
        }
        let http = builder.build().unwrap_or_default();
        Self {
            client: Arc::new(Client {
                http,
                rest_base: rest_base.into(),
                ws_base: ws_base.into(),
                // A little under the plan's limit, and far below 30 per second.
                limiter: RateLimiter::per_minute(PER_MINUTE - 10, 10),
                snapshots: Mutex::default(),
            }),
            key: RwLock::new(None),
            listings: tokio::sync::Mutex::new(None),
        }
    }

    fn key(&self) -> Option<Secret> {
        let key = self.key.read().unwrap_or_else(PoisonError::into_inner);
        key.clone()
    }

    /// Every US listing on the supported exchanges, cached.
    async fn listings(&self) -> Result<Listings, AdapterError> {
        let key = self.key().ok_or(AdapterError::KeyMissing)?;
        let mut cache = self.listings.lock().await;
        if let Some((at, list)) = cache.as_ref() {
            if at.elapsed() < SYMBOLS_MAX_AGE {
                return Ok(list.clone());
            }
        }
        let response = self.client.get("/stock/symbol?exchange=US", &key).await?;
        let mut list: Vec<Listing> = response.json().await.map_err(read_error)?;
        list.retain(|l| prefix(&l.mic).is_some());
        let list = Arc::new(list);
        *cache = Some((Instant::now(), list.clone()));
        Ok(list)
    }
}

impl Client {
    async fn get(&self, path: &str, key: &Secret) -> Result<reqwest::Response, AdapterError> {
        // The header keeps the key out of addresses, and so out of error texts.
        let mut token = reqwest::header::HeaderValue::from_str(key.expose())
            .map_err(|_| AdapterError::InvalidKey)?;
        token.set_sensitive(true);
        let request = self
            .http
            .get(format!("{}{path}", self.rest_base))
            .header("X-Finnhub-Token", token);
        let mut retried = false;
        let response = loop {
            self.limiter.acquire().await;
            let attempt = request
                .try_clone()
                .ok_or_else(|| AdapterError::Network("request cannot be repeated".into()))?;
            match attempt.send().await {
                Ok(response) => break response,
                // Some security software resets a few connections at random.
                Err(_) if !retried => retried = true,
                Err(e) => return Err(AdapterError::Network(e.to_string())),
            }
        };
        match response.status().as_u16() {
            200..=299 => Ok(response),
            429 => Err(AdapterError::RateLimited),
            401 => Err(AdapterError::InvalidKey),
            _ => Err(AdapterError::Rejected(response.status().to_string())),
        }
    }

    /// Price and previous close, from the cache if recent enough. Symbols come
    /// from an [`AssetId`], whose characters are all safe in an address.
    async fn snapshot(
        &self,
        symbol: &str,
        max_age: Duration,
        key: &Secret,
    ) -> Result<Option<Snapshot>, AdapterError> {
        if let Some((at, snapshot)) = self.cached(symbol) {
            if at.elapsed() < max_age {
                return Ok(Some(snapshot));
            }
        }
        let response = self.get(&format!("/quote?symbol={symbol}"), key).await?;
        let text = response.text().await.map_err(read_error)?;
        let snapshot = parse_quote(&text);
        if let Some(snapshot) = snapshot {
            self.lock_snapshots()
                .insert(symbol.into(), (Instant::now(), snapshot));
        }
        Ok(snapshot)
    }

    fn cached(&self, symbol: &str) -> Option<(Instant, Snapshot)> {
        self.lock_snapshots().get(symbol).copied()
    }

    fn lock_snapshots(&self) -> std::sync::MutexGuard<'_, Snapshots> {
        self.snapshots
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

fn read_error(error: reqwest::Error) -> AdapterError {
    if error.is_decode() {
        AdapterError::Parse(error.to_string())
    } else {
        AdapterError::Network(error.to_string())
    }
}

/// `XNAS` → `NASDAQ`.
fn prefix(mic: &str) -> Option<&'static str> {
    EXCHANGES.iter().find(|(_, m)| *m == mic).map(|(p, _)| *p)
}

/// Parses a `/quote` answer. Unknown symbols come back as all zeros.
pub fn parse_quote(text: &str) -> Option<Snapshot> {
    #[derive(Deserialize)]
    struct Raw {
        c: Option<f64>,
        pc: Option<f64>,
        t: Option<i64>,
        h: Option<f64>,
        l: Option<f64>,
    }
    let raw: Raw = serde_json::from_str(text).ok()?;
    let (price, previous_close) = (raw.c?, raw.pc?);
    (price > 0.0 && previous_close > 0.0).then(|| Snapshot {
        price,
        previous_close,
        ts: raw.t.unwrap_or(0) * 1000,
        high: raw.h.filter(|v| *v > 0.0),
        low: raw.l.filter(|v| *v > 0.0),
    })
}

/// Parses a stream message into the last trade of each symbol.
pub fn parse_trades(text: &str) -> Vec<Trade> {
    #[derive(Deserialize)]
    struct Raw {
        s: String,
        p: f64,
        t: i64,
        #[serde(default)]
        v: f64,
    }
    #[derive(Deserialize)]
    struct Envelope {
        #[serde(rename = "type")]
        kind: String,
        #[serde(default)]
        data: Vec<Raw>,
    }
    let Ok(envelope) = serde_json::from_str::<Envelope>(text) else {
        return Vec::new();
    };
    if envelope.kind != "trade" {
        return Vec::new();
    }
    let mut last: Vec<Trade> = Vec::new();
    for raw in envelope.data.into_iter().filter(|r| r.p > 0.0) {
        let size = if raw.v.is_finite() && raw.v > 0.0 {
            raw.v
        } else {
            0.0
        };
        let trade = Trade {
            symbol: raw.s,
            price: raw.p,
            ts: raw.t,
            volume: size,
        };
        match last.iter_mut().find(|t| t.symbol == trade.symbol) {
            Some(t) if t.ts <= trade.ts => {
                let total = t.volume + size;
                *t = trade;
                t.volume = total;
            }
            Some(t) => t.volume += size,
            None => last.push(trade),
        }
    }
    last
}

/// Ranks the exact ticker first, then companies whose name starts with the
/// query as a whole word, then tickers and names that merely start with it.
pub fn match_listings(listings: &[Listing], query: &str, limit: usize) -> Vec<AssetInfo> {
    let q = query.trim().to_ascii_uppercase();
    if q.is_empty() {
        return Vec::new();
    }
    let mut hits: Vec<(usize, &Listing)> = listings
        .iter()
        .filter_map(|l| {
            let name = l.description.to_ascii_uppercase();
            let rank = if l.symbol == q {
                0
            } else if name.split([' ', '-']).next() == Some(q.as_str()) {
                1
            } else if l.symbol.starts_with(&q) {
                2
            } else if name.starts_with(&q) {
                3
            } else if q.len() >= 3 && name.contains(&q) {
                4
            } else {
                return None;
            };
            Some((rank, l))
        })
        .collect();
    hits.sort_by_key(|(rank, l)| (*rank, l.description.len(), l.symbol.len()));
    hits.into_iter()
        .take(limit)
        .filter_map(|(_, l)| {
            Some(AssetInfo {
                id: AssetId::new(prefix(&l.mic)?, &l.symbol).ok()?,
                name: l.description.clone(),
                market: Market::UsStock,
            })
        })
        .collect()
}

fn quote(
    asset: &AssetId,
    price: f64,
    previous_close: f64,
    ts: i64,
    range: (Option<f64>, Option<f64>),
) -> Option<Quote> {
    let (day_high, day_low) = crate::day_range(range.0, range.1);
    Some(Quote {
        asset: asset.clone(),
        price: Decimal::from_f64(price)?.round_dp(6).normalize(),
        change_pct: (price / previous_close - 1.0) * 100.0,
        volume: None,
        ts,
        delayed: false,
        day_high,
        day_low,
        volume_delta: None,
        volume_is_ticks: false,
    })
}

#[async_trait]
impl ProviderAdapter for Finnhub {
    fn id(&self) -> &'static str {
        "finnhub"
    }

    fn markets(&self) -> &[Market] {
        &[Market::UsStock]
    }

    fn exchanges(&self) -> &[&'static str] {
        &PREFIXES
    }

    fn needs_key(&self) -> bool {
        true
    }

    fn set_key(&self, key: Option<Secret>) {
        *self.key.write().unwrap_or_else(PoisonError::into_inner) = key;
    }

    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::PersonalUse,
            needs_brokerage_account: false,
            delayed: false,
            attribution: None,
            terms_url: "https://finnhub.io/pricing",
            verified_on: "2026-12-15",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(PER_MINUTE),
            per_day: None,
            // Symbols beyond the 50 streamed ones are polled, so there is no cap.
            max_subscriptions: None,
        }
    }

    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        let Some(key) = key.filter(|k| usable(k)) else {
            return Ok(ProviderTestResult::InvalidKey);
        };
        match self.client.get("/quote?symbol=AAPL", key).await {
            Ok(_) => Ok(ProviderTestResult::Ok {
                realtime: true,
                asset_count: None,
                quota_left: None,
            }),
            Err(AdapterError::InvalidKey) => Ok(ProviderTestResult::InvalidKey),
            Err(AdapterError::Network(_)) => Ok(ProviderTestResult::Unreachable),
            Err(e) => Err(e),
        }
    }

    async fn probe(&self) -> Result<ProviderTestResult, AdapterError> {
        let key = self.key();
        self.test(key.as_ref()).await
    }

    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        match self.listings().await {
            Ok(listings) => Ok(match_listings(&listings, query, 50)),
            // Normal until the user adds a key.
            Err(AdapterError::KeyMissing) => Ok(Vec::new()),
            Err(e) => Err(e),
        }
    }

    /// Any supported exchange prefix is accepted for a listed ticker, because
    /// people often do not know which exchange lists a fund.
    async fn unknown_assets(&self, assets: &[AssetId]) -> Result<Vec<AssetId>, AdapterError> {
        let listings = match self.listings().await {
            Ok(listings) => listings,
            Err(AdapterError::KeyMissing) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let known: HashSet<&str> = listings.iter().map(|l| l.symbol.as_str()).collect();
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
        if let Some(a) = assets.iter().find(|a| !PREFIXES.contains(&a.exchange())) {
            return Err(AdapterError::UnsupportedAsset(a.clone()));
        }
        let key = self.key().ok_or(AdapterError::KeyMissing)?;
        if !usable(&key) {
            return Err(AdapterError::InvalidKey);
        }
        let (handle, cancel) = SubscriptionHandle::new();
        if assets.is_empty() {
            return Ok(handle);
        }
        let feed = Feed::new(self.client.clone(), key, assets, tx);
        tokio::spawn(async move {
            tokio::select! {
                _ = cancel => {}
                _ = async { tokio::join!(feed.poll(), feed.stream()) } => {}
            }
        });
        Ok(handle)
    }
}

/// Keys go into an address, so anything but letters and digits is refused.
fn usable(key: &Secret) -> bool {
    let key = key.expose();
    !key.is_empty() && key.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// One subscription: both halves end when the hub stops listening.
struct Feed {
    client: Arc<Client>,
    key: Secret,
    /// In watchlist order; the first [`MAX_STREAMS`] are streamed.
    symbols: Vec<String>,
    /// The same ticker can be watched under two exchange prefixes.
    assets: HashMap<String, Vec<AssetId>>,
    tx: QuoteSender,
}

impl Feed {
    fn new(client: Arc<Client>, key: Secret, assets: &[AssetId], tx: QuoteSender) -> Self {
        let mut symbols = Vec::new();
        let mut by_symbol: HashMap<String, Vec<AssetId>> = HashMap::new();
        for a in assets {
            let list = by_symbol.entry(a.symbol().into()).or_default();
            if list.is_empty() {
                symbols.push(a.symbol().to_string());
            }
            list.push(a.clone());
        }
        Self {
            client,
            key,
            symbols,
            assets: by_symbol,
            tx,
        }
    }

    /// Returns false when nobody is listening any more.
    async fn send(
        &self,
        symbol: &str,
        price: f64,
        previous_close: f64,
        ts: i64,
        range: (Option<f64>, Option<f64>),
        volume_delta: Option<f64>,
    ) -> bool {
        for asset in self.assets.get(symbol).into_iter().flatten() {
            if let Some(mut q) = quote(asset, price, previous_close, ts, range) {
                q.volume_delta = volume_delta;
                if self.tx.send(q).await.is_err() {
                    return false;
                }
            }
        }
        true
    }

    /// Keeps previous closes fresh and follows the symbols that are not streamed.
    async fn poll(&self) {
        let mut shown: HashSet<&str> = HashSet::new();
        loop {
            let round = Instant::now();
            for (i, symbol) in self.symbols.iter().enumerate() {
                let first = !shown.contains(symbol.as_str());
                // Streamed symbols only need a starting price.
                let follow = first || i >= MAX_STREAMS;
                let max_age = if i >= MAX_STREAMS && !first {
                    POLL_EVERY
                } else {
                    SNAPSHOT_MAX_AGE
                };
                match self.client.snapshot(symbol, max_age, &self.key).await {
                    Ok(Some(s)) => {
                        if follow
                            && !self
                                .send(
                                    symbol,
                                    s.price,
                                    s.previous_close,
                                    s.ts,
                                    (s.high, s.low),
                                    None,
                                )
                                .await
                        {
                            return;
                        }
                        shown.insert(symbol);
                    }
                    Ok(None) => tracing::debug!("finnhub has no price for {symbol}"),
                    // Only this symbol is refused.
                    Err(e @ (AdapterError::Rejected(_) | AdapterError::Parse(_))) => {
                        tracing::warn!("finnhub quote for {symbol} failed: {e}");
                    }
                    // The rest would fail the same way; try again next round.
                    Err(e) => {
                        tracing::warn!("finnhub quotes failed: {e}");
                        break;
                    }
                }
            }
            if self.tx.is_closed() {
                return;
            }
            tokio::time::sleep_until(round + POLL_EVERY).await;
        }
    }

    async fn stream(&self) {
        let mut backoff = Backoff::default();
        while self.session(&mut backoff).await {
            let delay = backoff.next_delay();
            tracing::info!("finnhub stream reconnecting in {delay:?}");
            tokio::time::sleep(delay).await;
        }
    }

    /// One WebSocket connection. Returns false when the receiver is gone.
    async fn session(&self, backoff: &mut Backoff) -> bool {
        let url = format!("{}/?token={}", self.client.ws_base, self.key.expose());
        let connecting = tokio_tungstenite::connect_async(&url);
        let mut ws = match timeout(CONNECT_TIMEOUT, connecting).await {
            Ok(Ok((ws, _))) => ws,
            Ok(Err(e)) => {
                tracing::warn!("finnhub connect failed: {}", kind(&e));
                return true;
            }
            Err(_) => return true,
        };
        for symbol in self.symbols.iter().take(MAX_STREAMS) {
            let request = serde_json::json!({"type": "subscribe", "symbol": symbol});
            if let Err(e) = ws.send(Message::text(request.to_string())).await {
                tracing::warn!("finnhub subscribe failed: {}", kind(&e));
                return true;
            }
        }
        let mut pending: HashMap<String, Trade> = HashMap::new();
        let mut flush = tokio::time::interval(FLUSH_EVERY);
        flush.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut ping = tokio::time::interval(PING_EVERY);
        let mut last_message = Instant::now();
        loop {
            tokio::select! {
                message = ws.next() => {
                    last_message = Instant::now();
                    match message {
                        Some(Ok(Message::Text(text))) => {
                            let trades = parse_trades(&text);
                            if !trades.is_empty() {
                                backoff.reset();
                            }
                            for mut trade in trades {
                                // Keep the newest price but every trade's size.
                                if let Some(old) = pending.remove(&trade.symbol) {
                                    if old.ts > trade.ts {
                                        let size = trade.volume;
                                        trade = old;
                                        trade.volume += size;
                                    } else {
                                        trade.volume += old.volume;
                                    }
                                }
                                pending.insert(trade.symbol.clone(), trade);
                            }
                        }
                        Some(Ok(Message::Close(_))) | None => return true,
                        Some(Ok(_)) => {}
                        Some(Err(e)) => {
                            tracing::warn!("finnhub stream error: {}", kind(&e));
                            return true;
                        }
                    }
                }
                _ = ping.tick() => {
                    if last_message.elapsed() > SILENCE {
                        tracing::warn!("finnhub stream went silent");
                        return true;
                    }
                    if ws.send(Message::Ping(Vec::new().into())).await.is_err() {
                        return true;
                    }
                }
                _ = flush.tick() => {
                    // Trades wait here until their previous close is known.
                    let ready: Vec<(Trade, f64)> = pending
                        .values()
                        .filter_map(|t| {
                            let (_, s) = self.client.cached(&t.symbol)?;
                            Some((t.clone(), s.previous_close))
                        })
                        .collect();
                    for (t, previous_close) in ready {
                        pending.remove(&t.symbol);
                        if !self
                            .send(
                                &t.symbol,
                                t.price,
                                previous_close,
                                t.ts,
                                (None, None),
                                Some(t.volume),
                            )
                            .await {
                            return false;
                        }
                    }
                }
            }
        }
    }
}

/// Names an error without its text, which could contain the address and key.
fn kind(error: &WsError) -> String {
    match error {
        WsError::Http(response) => format!("HTTP {}", response.status().as_u16()),
        WsError::Io(e) => format!("I/O {:?}", e.kind()),
        WsError::Tls(_) => "TLS".into(),
        WsError::ConnectionClosed | WsError::AlreadyClosed => "closed".into(),
        WsError::Protocol(_) => "protocol".into(),
        _ => "other".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    use tokio::sync::mpsc;

    const SYMBOLS: &str = include_str!("../tests/fixtures/finnhub/symbols.json");
    const QUOTE: &str = include_str!("../tests/fixtures/finnhub/quote.json");
    const TRADE: &str = include_str!("../tests/fixtures/finnhub/trade.json");

    fn id(s: &str) -> AssetId {
        s.parse().unwrap()
    }

    /// Answers like Finnhub's REST API, for the key `goodkey` only. The key
    /// counts only in the header, so a key in the address fails the test.
    async fn fake_rest() -> String {
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", server.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((socket, _)) = server.accept().await {
                tokio::spawn(answer(socket));
            }
        });
        base
    }

    async fn answer(mut socket: TcpStream) {
        let mut request = String::new();
        let mut buffer = [0; 4096];
        while !request.contains("\r\n\r\n") {
            match socket.read(&mut buffer).await {
                Ok(n) if n > 0 => request.push_str(&String::from_utf8_lossy(&buffer[..n])),
                _ => return,
            }
        }
        let (first, headers) = request.split_once("\r\n").unwrap_or_default();
        let (status, body) = if !headers.contains("goodkey") {
            ("401 Unauthorized", r#"{"error":"Invalid API key."}"#)
        } else if first.contains("/stock/symbol") {
            ("200 OK", SYMBOLS)
        } else {
            ("200 OK", QUOTE)
        };
        let reply = format!(
            "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        let _ = socket.write_all(reply.as_bytes()).await;
        let _ = socket.flush().await;
        // Let the client read the full response and close first; calling shutdown
        // before flushing/draining can trigger WSAECONNRESET on Windows loopback.
        while socket.read(&mut buffer).await.is_ok_and(|n| n > 0) {}
        let _ = socket.shutdown().await;
    }

    #[test]
    fn parses_quotes_and_trades() {
        let s = parse_quote(QUOTE).unwrap();
        assert_eq!((s.price, s.previous_close), (150.5, 150.0));
        assert_eq!(s.ts, 1_797_282_000_000);
        assert_eq!((s.high, s.low), (Some(151.2), Some(149.1)));
        let q = quote(
            &"NASDAQ:AAPL".parse().unwrap(),
            150.5,
            150.0,
            0,
            (s.high, s.low),
        )
        .unwrap();
        assert_eq!(q.day_high.unwrap().to_string(), "151.2");
        assert_eq!(q.day_low.unwrap().to_string(), "149.1");
        assert!(parse_quote(r#"{"c":0,"d":null,"dp":null,"pc":0,"t":0}"#).is_none());

        let trades = parse_trades(TRADE);
        assert_eq!(trades.len(), 2, "one per symbol");
        assert_eq!((trades[0].price, trades[0].ts), (153.0, 1_797_345_000_456));
        // Both AAPL trades' sizes count, not just the last one's.
        assert_eq!((trades[0].volume, trades[1].volume), (105.0, 1.0));
        assert!(parse_trades(r#"{"type":"ping"}"#).is_empty());
        assert!(parse_trades(r#"{"type":"error","msg":"x"}"#).is_empty());
    }

    #[test]
    fn search_ranks_the_company_first() {
        let mut list: Vec<Listing> = serde_json::from_str(SYMBOLS).unwrap();
        list.retain(|l| prefix(&l.mic).is_some());
        let ids = |q: &str| -> Vec<String> {
            let hits = match_listings(&list, q, 10);
            hits.into_iter().map(|h| h.id.to_string()).collect()
        };
        assert_eq!(ids("apple"), ["NASDAQ:AAPL", "NYSE:APLE", "NASDAQ:SNPT"]);
        assert_eq!(ids("spy"), ["ARCA:SPY"]);
        assert_eq!(ids("brk.b"), ["NYSE:BRK.B"]);
        assert!(ids(" ").is_empty());
    }

    #[tokio::test]
    async fn tells_good_keys_from_bad_ones() {
        let f = Finnhub::at(&fake_rest().await, "ws://127.0.0.1:1");
        let good = f.test(Some(&Secret::new("goodkey"))).await.unwrap();
        assert!(
            matches!(good, ProviderTestResult::Ok { .. }),
            "expected Ok for goodkey, got {good:?}"
        );
        for bad in ["badkey", "has space", "a&b=c"] {
            let r = f.test(Some(&Secret::new(bad))).await.unwrap();
            assert_eq!(r, ProviderTestResult::InvalidKey);
        }
        let offline = Finnhub::at("http://127.0.0.1:1", "ws://127.0.0.1:1");
        let r = offline.test(Some(&Secret::new("goodkey"))).await.unwrap();
        assert_eq!(r, ProviderTestResult::Unreachable);
    }

    #[tokio::test]
    async fn without_a_key_it_stays_quiet_until_streaming() {
        let f = Finnhub::new();
        assert!(f.search("apple").await.unwrap().is_empty());
        assert!(f.unknown_assets(&[id("NYSE:X")]).await.unwrap().is_empty());
        let (tx, _rx) = mpsc::channel(1);
        let r = f.subscribe(&[id("NASDAQ:AAPL")], tx).await;
        assert!(matches!(r, Err(AdapterError::KeyMissing)));
    }

    #[tokio::test]
    async fn streams_a_starting_price_then_trades() {
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let ws_base = format!("ws://{}", server.local_addr().unwrap());
        let (asked_tx, mut asked) = mpsc::channel(10);
        let (go, start_trading) = tokio::sync::oneshot::channel::<()>();
        let start_trading = Arc::new(tokio::sync::Mutex::new(Some(start_trading)));
        let ws_task = tokio::spawn(async move {
            while let Ok((socket, _)) = server.accept().await {
                let asked_tx = asked_tx.clone();
                let start_trading = start_trading.clone();
                tokio::spawn(async move {
                    // Fails unless the request line is well formed.
                    let Ok(mut ws) = tokio_tungstenite::accept_async(socket).await else {
                        return;
                    };
                    let Some(Ok(request)) = ws.next().await else {
                        return;
                    };
                    if asked_tx.send(request.to_string()).await.is_err() {
                        return;
                    }
                    let rx = start_trading.lock().await.take();
                    if let Some(start) = rx {
                        if start.await.is_err() {
                            return;
                        }
                    }
                    let _ = ws.send(Message::text(TRADE)).await;
                    while ws.next().await.is_some_and(|m| m.is_ok()) {}
                });
            }
        });
        let f = Finnhub::at(&fake_rest().await, &ws_base);
        f.set_key(Some(Secret::new("goodkey")));
        let wanted = [id("NASDAQ:AAPL"), id("NASDAQ:NOPE")];
        assert_eq!(f.unknown_assets(&wanted).await.unwrap(), &wanted[1..]);

        let (tx, mut rx) = mpsc::channel(10);
        let _handle = f.subscribe(&wanted[..1], tx).await.unwrap();
        let wait = Duration::from_secs(5);
        let first = timeout(wait, rx.recv()).await.unwrap().unwrap();
        assert_eq!(first.price.to_string(), "150.5");
        let request = timeout(wait, asked.recv()).await.unwrap().unwrap();
        assert!(request.contains("AAPL") && request.contains("subscribe"));
        go.send(()).unwrap();
        let second = timeout(wait, rx.recv()).await.unwrap().unwrap();
        assert_eq!(second.asset, id("NASDAQ:AAPL"));
        assert_eq!(second.price.to_string(), "153");
        assert!((second.change_pct - 2.0).abs() < 1e-9);
        ws_task.abort();
    }

    /// Run by hand with your own key as `FINNHUB_KEY=...` in `.env.local`:
    /// `cargo test -p tickerscape-providers -- --ignored live_finnhub`.
    #[tokio::test]
    #[ignore = "needs the network and your own key"]
    async fn live_finnhub() {
        let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../../.env.local");
        let text = std::fs::read_to_string(file).expect("no .env.local in the repository root");
        let key = text
            .lines()
            .find_map(|l| l.trim().strip_prefix("FINNHUB_KEY="))
            .expect("no FINNHUB_KEY line");
        let key = Secret::new(key.trim().trim_matches('"'));
        let f = Finnhub::new();
        let tested = f.test(Some(&key)).await.unwrap();
        assert!(
            matches!(tested, ProviderTestResult::Ok { .. }),
            "{tested:?}"
        );
        f.set_key(Some(key));

        let first = |hits: Vec<AssetInfo>| hits[0].id.to_string();
        assert_eq!(first(f.search("apple").await.unwrap()), "NASDAQ:AAPL");
        assert_eq!(first(f.search("spy").await.unwrap()), "ARCA:SPY");
        let wanted = [id("NASDAQ:AAPL"), id("ARCA:SPY"), id("NYSE:BRK.B")];
        assert!(f.unknown_assets(&wanted).await.unwrap().is_empty());
        let made_up = [id("NYSE:NOSUCHCO")];
        assert_eq!(f.unknown_assets(&made_up).await.unwrap(), made_up);

        let (tx, mut rx) = mpsc::channel(100);
        let _handle = f.subscribe(&wanted, tx).await.unwrap();
        let mut seen = HashMap::new();
        let until = Instant::now() + Duration::from_secs(20);
        while let Ok(Some(q)) = tokio::time::timeout_at(until, rx.recv()).await {
            *seen.entry(q.asset.to_string()).or_insert(0) += 1;
        }
        // More than one quote each means live trades arrived (market hours only).
        println!("quotes per asset: {seen:?}");
        assert_eq!(seen.len(), wanted.len());
    }
}
