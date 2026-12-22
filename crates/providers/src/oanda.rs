//! OANDA v20 practice market-data streaming adapter (tier C: personal demo
//! access token; see docs/data-sources.md).
//!
//! Serves FX, crude oil, global index CFDs, and precious metals under the
//! `OANDA:<INSTRUMENT>` prefix (e.g. `OANDA:EUR_USD`, `OANDA:WTICO_USD`,
//! `OANDA:SPX500_USD`, `OANDA:XAU_USD`).
//!
//! **Market-data endpoints only**: every request path is checked against
//! [`is_allowed_path`], permitting only `/v3/accounts/<id>/pricing`,
//! `/v3/accounts/<id>/pricing/stream`, and `/v3/instruments/<sym>/candles`.
//! Order, trade, position, and account-mutation endpoints are never called.

use async_trait::async_trait;
use futures_util::StreamExt;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal::Decimal;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tickerscape_hub::{Backoff, RateLimiter};
use tickerscape_provider::*;
use tokio::time::{timeout, Instant};

use crate::time::local_to_ms;

const REST_BASE: &str = "https://api-fxpractice.oanda.com";
const STREAM_BASE: &str = "https://stream-fxpractice.oanda.com";
const PREFIXES: [&str; 1] = ["OANDA"];
/// Conservative client-side cap (OANDA allows 120 req/sec on REST).
const PER_MINUTE: u32 = 120;
/// OANDA streams a `HEARTBEAT` every 5 seconds; 30 seconds of silence means a dead stream.
const STREAM_SILENCE: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const CANDLE_REFRESH: Duration = Duration::from_secs(30 * 60);
const MISSING_RETRY_BASE: Duration = Duration::from_secs(60);

/// Curated catalog of OANDA instruments across FX, Crude Oil, Global Indices, and Precious Metals.
const CATALOG: &[(&str, &str, Market)] = &[
    ("EUR_USD", "EUR/USD", Market::Fx),
    ("USD_JPY", "USD/JPY", Market::Fx),
    ("GBP_USD", "GBP/USD", Market::Fx),
    ("AUD_USD", "AUD/USD", Market::Fx),
    ("USD_CAD", "USD/CAD", Market::Fx),
    ("USD_CHF", "USD/CHF", Market::Fx),
    ("USD_CNH", "USD/CNH", Market::Fx),
    ("EUR_JPY", "EUR/JPY", Market::Fx),
    ("WTICO_USD", "West Texas Oil (WTI)", Market::CrudeOil),
    ("BCO_USD", "Brent Crude Oil", Market::CrudeOil),
    ("SPX500_USD", "US S&P 500 CFD", Market::GlobalIndex),
    ("NAS100_USD", "US Nasdaq 100 CFD", Market::GlobalIndex),
    ("US30_USD", "US Wall St 30 CFD", Market::GlobalIndex),
    ("JP225_USD", "Japan 225 CFD", Market::GlobalIndex),
    ("HK33_HKD", "Hong Kong 33 CFD", Market::GlobalIndex),
    ("DE30_EUR", "Germany 30 CFD", Market::GlobalIndex),
    ("UK100_GBP", "UK 100 CFD", Market::GlobalIndex),
    ("XAU_USD", "Gold / USD", Market::PreciousMetal),
    ("XAG_USD", "Silver / USD", Market::PreciousMetal),
    ("XPT_USD", "Platinum / USD", Market::PreciousMetal),
    ("XPD_USD", "Palladium / USD", Market::PreciousMetal),
];

/// Strict allowlist ensuring only read-only market-data paths are ever called.
fn is_allowed_path(path: &str) -> bool {
    if path.contains("..") {
        return false;
    }
    let without_query = path.split('?').next().unwrap_or("");
    if let Some(rest) = without_query.strip_prefix("/v3/accounts/") {
        if let Some((acct, tail)) = rest.split_once('/') {
            let valid_acct =
                !acct.is_empty() && acct.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
            return valid_acct && (tail == "pricing" || tail == "pricing/stream");
        }
        return false;
    }
    if let Some(rest) = without_query.strip_prefix("/v3/instruments/") {
        if let Some((sym, tail)) = rest.split_once('/') {
            let valid_sym =
                !sym.is_empty() && sym.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
            return valid_sym && tail == "candles";
        }
    }
    false
}

/// Splits `"<account_id>:<access_token>"` as stored by `commands::check_key`.
fn split_credentials(secret: &Secret) -> Option<(&str, &str)> {
    let (account_id, token) = secret.expose().split_once(':')?;
    let (account_id, token) = (account_id.trim(), token.trim());
    if account_id.is_empty()
        || token.is_empty()
        || !account_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return None;
    }
    Some((account_id, token))
}

#[derive(Debug, Deserialize)]
struct PriceBucket {
    price: String,
}

#[derive(Debug, Deserialize)]
struct StreamMessage {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    instrument: Option<String>,
    #[serde(default)]
    time: Option<String>,
    #[serde(default)]
    bids: Vec<PriceBucket>,
    #[serde(default)]
    asks: Vec<PriceBucket>,
    #[serde(rename = "closeoutBid", default)]
    closeout_bid: Option<String>,
    #[serde(rename = "closeoutAsk", default)]
    closeout_ask: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CandlesResponse {
    #[serde(default)]
    candles: Vec<Candle>,
}

#[derive(Debug, Deserialize)]
struct Candle {
    #[serde(default)]
    complete: bool,
    #[serde(default)]
    mid: Option<CandleOhlc>,
}

#[derive(Debug, Deserialize)]
struct CandleOhlc {
    c: String,
}

struct Client {
    http: reqwest::Client,
    stream_http: reqwest::Client,
    rest_base: String,
    stream_base: String,
    limiter: RateLimiter,
    prev_closes: Mutex<HashMap<String, f64>>,
    /// Latest stream `(price, ts)` received before `prev_closes` was populated.
    pending_prices: Mutex<HashMap<String, (f64, i64)>>,
}

pub struct Oanda {
    client: Arc<Client>,
    key: RwLock<Option<Secret>>,
}

impl Default for Oanda {
    fn default() -> Self {
        Self::new()
    }
}

impl Oanda {
    pub fn new() -> Self {
        Self::at(REST_BASE, STREAM_BASE)
    }

    fn at(rest_base: &str, stream_base: &str) -> Self {
        let local =
            rest_base.starts_with("http://127.0.0.1") || rest_base.starts_with("http://localhost");
        let mut rest_builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        let mut stream_builder = reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        if local {
            rest_builder = rest_builder.no_proxy();
            stream_builder = stream_builder.no_proxy();
        }
        Self {
            client: Arc::new(Client {
                http: rest_builder.build().unwrap_or_default(),
                stream_http: stream_builder.build().unwrap_or_default(),
                rest_base: rest_base.trim_end_matches('/').into(),
                stream_base: stream_base.trim_end_matches('/').into(),
                limiter: RateLimiter::per_minute(PER_MINUTE - 20, 10),
                prev_closes: Mutex::default(),
                pending_prices: Mutex::default(),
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

fn parse_rfc3339_ms(raw: &str) -> Option<i64> {
    let trimmed = raw.trim().trim_end_matches('Z');
    let (date, time) = trimmed.split_once('T')?;
    local_to_ms(date, time, 0)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn parse_mid_price(msg: &StreamMessage) -> Option<f64> {
    let bid = msg
        .bids
        .first()
        .and_then(|b| b.price.parse::<f64>().ok())
        .or_else(|| {
            msg.closeout_bid
                .as_deref()
                .and_then(|s| s.parse::<f64>().ok())
        });
    let ask = msg
        .asks
        .first()
        .and_then(|a| a.price.parse::<f64>().ok())
        .or_else(|| {
            msg.closeout_ask
                .as_deref()
                .and_then(|s| s.parse::<f64>().ok())
        });
    let mid = match (bid, ask) {
        (Some(b), Some(a)) => (b + a) * 0.5,
        (Some(b), None) => b,
        (None, Some(a)) => a,
        (None, None) => return None,
    };
    if mid.is_finite() && mid > 0.0 {
        Some(mid)
    } else {
        None
    }
}

fn build_quote(asset: AssetId, price: f64, prev_close: f64, ts: i64) -> Option<Quote> {
    if !price.is_finite() || price <= 0.0 || !prev_close.is_finite() || prev_close <= 0.0 {
        return None;
    }
    let decimal = Decimal::from_f64(price)?;
    let change_pct = (price - prev_close) / prev_close * 100.0;
    Some(Quote {
        asset,
        price: decimal,
        change_pct,
        volume: None,
        ts,
        delayed: false,
        day_high: None,
        day_low: None,
        volume_delta: None,
        volume_is_ticks: false,
    })
}

fn bearer_header(token: &str) -> Result<reqwest::header::HeaderValue, AdapterError> {
    let mut val = reqwest::header::HeaderValue::from_str(&format!("Bearer {token}"))
        .map_err(|_| AdapterError::InvalidKey)?;
    val.set_sensitive(true);
    Ok(val)
}

/// Distinguishes OANDA HTTP 400 invalid-accountID errors from instrument errors.
fn is_invalid_account_error(body: &str) -> bool {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(body) else {
        return false;
    };
    val.get("errorMessage")
        .and_then(|v| v.as_str())
        .is_some_and(|msg| msg.contains("accountID"))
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

impl Client {
    async fn rest_get(&self, path: &str, token: &str) -> Result<reqwest::Response, AdapterError> {
        if !is_allowed_path(path) {
            return Err(AdapterError::Rejected("endpoint not allowed".into()));
        }
        let auth = bearer_header(token)?;
        let url = format!("{}{path}", self.rest_base);
        let mut retried = false;
        let response = loop {
            self.limiter.acquire().await;
            let req = self
                .http
                .get(&url)
                .header(reqwest::header::AUTHORIZATION, auth.clone())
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
            400 => {
                let body = response.text().await.unwrap_or_default();
                if is_invalid_account_error(&body) {
                    Err(AdapterError::InvalidKey)
                } else {
                    Err(AdapterError::Rejected("HTTP 400".into()))
                }
            }
            429 => Err(AdapterError::RateLimited),
            code => Err(AdapterError::Rejected(format!("HTTP {code}"))),
        }
    }

    /// Probes whether one instrument is available on the user's OANDA account.
    /// Returns `Ok(false)` when OANDA rejects that instrument with HTTP 400.
    async fn instrument_available(
        &self,
        account_id: &str,
        instrument: &str,
        token: &str,
    ) -> Result<bool, AdapterError> {
        let path = format!("/v3/accounts/{account_id}/pricing?instruments={instrument}");
        match self.rest_get(&path, token).await {
            Ok(_) => Ok(true),
            Err(AdapterError::Rejected(msg)) if msg == "HTTP 400" => Ok(false),
            Err(AdapterError::InvalidKey) => Err(AdapterError::InvalidKey),
            // Transient network/rate-limit errors shouldn't permanently drop an instrument.
            Err(_) => Ok(true),
        }
    }

    async fn fetch_prev_close(&self, instrument: &str, token: &str) -> Result<f64, AdapterError> {
        let path = format!("/v3/instruments/{instrument}/candles?granularity=D&count=2&price=M");
        let resp = self.rest_get(&path, token).await?;
        let parsed: CandlesResponse = resp
            .json()
            .await
            .map_err(|_| AdapterError::Parse("invalid OANDA candles JSON".into()))?;
        let prev = parsed
            .candles
            .iter()
            .rev()
            .find(|c| c.complete)
            .or_else(|| parsed.candles.first())
            .and_then(|c| c.mid.as_ref())
            .and_then(|m| m.c.parse::<f64>().ok())
            .filter(|v| v.is_finite() && *v > 0.0)
            .ok_or_else(|| AdapterError::Parse("missing previous daily close".into()))?;
        let mut cache = self
            .prev_closes
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        cache.insert(instrument.to_string(), prev);
        Ok(prev)
    }

    fn cached_prev_close(&self, instrument: &str) -> Option<f64> {
        self.prev_closes
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(instrument)
            .copied()
    }

    fn buffer_price(&self, instrument: &str, price: f64, ts: i64) {
        self.pending_prices
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(instrument.to_string(), (price, ts));
    }

    fn take_buffered_price(&self, instrument: &str) -> Option<(f64, i64)> {
        self.pending_prices
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(instrument)
    }

    fn missing_prev_closes(&self, instruments: &[String]) -> Vec<String> {
        let cache = self
            .prev_closes
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        instruments
            .iter()
            .filter(|s| !cache.contains_key(s.as_str()))
            .cloned()
            .collect()
    }
}

#[async_trait]
impl ProviderAdapter for Oanda {
    fn id(&self) -> &'static str {
        "oanda"
    }

    fn markets(&self) -> &[Market] {
        &[
            Market::Fx,
            Market::CrudeOil,
            Market::GlobalIndex,
            Market::PreciousMetal,
        ]
    }

    fn exchanges(&self) -> &[&'static str] {
        &PREFIXES
    }

    fn needs_key(&self) -> bool {
        true
    }

    fn needs_secret(&self) -> bool {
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
            terms_url: "https://developer.oanda.com/rest-live-v20/introduction/",
            verified_on: "2026-12-17",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(PER_MINUTE),
            per_day: None,
            max_subscriptions: None,
        }
    }

    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        let owned = self.key();
        let Some(secret) = key.or(owned.as_ref()) else {
            return Ok(ProviderTestResult::InvalidKey);
        };
        let Some((account_id, token)) = split_credentials(secret) else {
            return Ok(ProviderTestResult::InvalidKey);
        };
        let path = format!("/v3/accounts/{account_id}/pricing?instruments=EUR_USD");
        match self.client.rest_get(&path, token).await {
            Ok(_) => Ok(ProviderTestResult::Ok {
                realtime: true,
                asset_count: Some(CATALOG.len() as u32),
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
        let q = query.trim().to_ascii_uppercase().replace(['/', ' '], "_");
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let compact = q.replace('_', "");
        let mut out: Vec<AssetInfo> = CATALOG
            .iter()
            .filter(|(sym, name, _)| {
                sym.contains(&q)
                    || sym.replace('_', "").contains(&compact)
                    || name.to_ascii_uppercase().contains(&compact)
            })
            .filter_map(|(sym, name, market)| {
                let id = AssetId::new("OANDA", sym).ok()?;
                Some(AssetInfo {
                    id,
                    name: (*name).to_string(),
                    market: *market,
                })
            })
            .collect();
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

        let mut by_instrument: HashMap<String, AssetId> = HashMap::new();
        let mut instruments = Vec::new();
        for asset in assets {
            if asset.exchange() != "OANDA" {
                return Err(AdapterError::UnsupportedAsset(asset.clone()));
            }
            let sym = asset.symbol().to_string();
            if by_instrument.insert(sym.clone(), asset.clone()).is_none() {
                instruments.push(sym);
            }
        }

        let (handle, cancel) = SubscriptionHandle::new();
        let client = Arc::clone(&self.client);
        tokio::spawn(async move {
            tokio::select! {
                _ = cancel => {}
                _ = run_session(client, secret, instruments, by_instrument, tx) => {}
            }
        });
        Ok(handle)
    }
}

enum StreamOutcome {
    ChannelClosed,
    AuthFailed,
    BadInstruments,
    Disconnected { saw_data: bool },
}

async fn flush_buffered_price(
    client: &Client,
    by_instrument: &HashMap<String, AssetId>,
    tx: &QuoteSender,
    sym: &str,
    prev: f64,
) -> bool {
    if let (Some(asset), Some((price, ts))) = (
        by_instrument.get(sym).cloned(),
        client.take_buffered_price(sym),
    ) {
        if let Some(q) = build_quote(asset, price, prev, ts) {
            return tx.send(q).await.is_ok();
        }
    }
    true
}

async fn run_session(
    client: Arc<Client>,
    secret: Secret,
    instruments: Vec<String>,
    by_instrument: HashMap<String, AssetId>,
    tx: QuoteSender,
) {
    let Some((account_id, token)) = split_credentials(&secret) else {
        return;
    };
    let account_id = account_id.to_string();
    let token = token.to_string();

    // Fetch daily previous closes concurrently while the pricing stream connects
    // immediately — slow or failing candle lookups never delay streaming. When a
    // prev_close arrives after a stream PRICE was already buffered, emit it now.
    let refresh_loop = async {
        for sym in &instruments {
            match client.fetch_prev_close(sym, &token).await {
                Ok(prev) => {
                    if !flush_buffered_price(&client, &by_instrument, &tx, sym, prev).await {
                        return;
                    }
                }
                Err(AdapterError::InvalidKey) => return,
                Err(_) => {}
            }
        }
        let mut next_full = Instant::now() + CANDLE_REFRESH;
        let mut missing_delay = MISSING_RETRY_BASE;
        while !tx.is_closed() {
            let missing = client.missing_prev_closes(&instruments);
            let now = Instant::now();
            if missing.is_empty() {
                missing_delay = MISSING_RETRY_BASE;
                tokio::time::sleep_until(next_full).await;
                for sym in &instruments {
                    if let Err(AdapterError::InvalidKey) =
                        client.fetch_prev_close(sym, &token).await
                    {
                        return;
                    }
                }
                next_full = Instant::now() + CANDLE_REFRESH;
            } else {
                let next_missing = now + missing_delay;
                tokio::time::sleep_until(next_missing.min(next_full)).await;
                for sym in &missing {
                    match client.fetch_prev_close(sym, &token).await {
                        Ok(prev) => {
                            if !flush_buffered_price(&client, &by_instrument, &tx, sym, prev).await
                            {
                                return;
                            }
                        }
                        Err(AdapterError::InvalidKey) => return,
                        Err(_) => {}
                    }
                }
                missing_delay = (missing_delay * 2).min(CANDLE_REFRESH);
            }
        }
    };

    let stream_loop = async {
        let mut active = instruments.clone();
        let mut backoff = Backoff::default();
        while !tx.is_closed() && !active.is_empty() {
            match stream_once(&client, &secret, &active, &by_instrument, &tx).await {
                StreamOutcome::ChannelClosed | StreamOutcome::AuthFailed => break,
                StreamOutcome::BadInstruments => {
                    // One or more regional instruments are unavailable: probe individually
                    // and exclude unavailable ones so the remaining instruments keep streaming.
                    let mut filtered = Vec::with_capacity(active.len());
                    for sym in &active {
                        match client.instrument_available(&account_id, sym, &token).await {
                            Ok(true) => filtered.push(sym.clone()),
                            Ok(false) => {}
                            Err(AdapterError::InvalidKey) => return,
                            Err(_) => filtered.push(sym.clone()),
                        }
                    }
                    if filtered.is_empty() {
                        break;
                    }
                    let removed_any = filtered.len() < active.len();
                    active = filtered;
                    if !removed_any {
                        tokio::time::sleep(backoff.next_delay()).await;
                    }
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

    // select! ensures AuthFailed in stream_loop exits the entire session (no lingering refresh_loop).
    tokio::select! {
        _ = stream_loop => {}
        _ = refresh_loop => {}
    }
}

async fn stream_once(
    client: &Client,
    secret: &Secret,
    instruments: &[String],
    by_instrument: &HashMap<String, AssetId>,
    tx: &QuoteSender,
) -> StreamOutcome {
    let Some((account_id, token)) = split_credentials(secret) else {
        return StreamOutcome::AuthFailed;
    };
    let Ok(auth) = bearer_header(token) else {
        return StreamOutcome::AuthFailed;
    };
    let joined = instruments.join("%2C");
    let path = format!("/v3/accounts/{account_id}/pricing/stream?instruments={joined}");
    if !is_allowed_path(&path) {
        return StreamOutcome::AuthFailed;
    }
    let url = format!("{}{path}", client.stream_base);

    let Ok(Ok(resp)) = timeout(
        CONNECT_TIMEOUT,
        client
            .stream_http
            .get(&url)
            .header(reqwest::header::AUTHORIZATION, auth)
            .send(),
    )
    .await
    else {
        return StreamOutcome::Disconnected { saw_data: false };
    };

    match resp.status().as_u16() {
        200..=299 => {}
        401 | 403 => return StreamOutcome::AuthFailed,
        400 => {
            let body = resp.text().await.unwrap_or_default();
            if is_invalid_account_error(&body) {
                return StreamOutcome::AuthFailed;
            }
            return StreamOutcome::BadInstruments;
        }
        _ => return StreamOutcome::Disconnected { saw_data: false },
    }

    let mut body = resp.bytes_stream();
    let mut buf = String::new();
    let mut saw_data = false;

    loop {
        let next = timeout(STREAM_SILENCE, body.next()).await;
        let chunk = match next {
            Ok(Some(Ok(bytes))) => bytes,
            _ => return StreamOutcome::Disconnected { saw_data },
        };
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buf.find('\n') {
            let line = buf[..pos].trim().to_string();
            buf.drain(..=pos);
            if line.is_empty() {
                continue;
            }
            let Ok(msg) = serde_json::from_str::<StreamMessage>(&line) else {
                continue;
            };
            if msg.kind == "HEARTBEAT" {
                saw_data = true;
                continue;
            }
            if msg.kind != "PRICE" {
                continue;
            }
            saw_data = true;
            let Some(sym) = msg.instrument.as_deref() else {
                continue;
            };
            let Some(asset) = by_instrument.get(sym) else {
                continue;
            };
            let Some(price) = parse_mid_price(&msg) else {
                continue;
            };
            let ts = msg
                .time
                .as_deref()
                .and_then(parse_rfc3339_ms)
                .unwrap_or_else(now_ms);
            let Some(prev) = client.cached_prev_close(sym) else {
                // Buffer the latest price so weekend/closed-market startups emit
                // as soon as the concurrent candle lookup returns prev_close.
                client.buffer_price(sym, price, ts);
                continue;
            };
            if let Some(mut quote) = build_quote(asset.clone(), price, prev, ts) {
                // FX has no traded volume; each streamed price update counts
                // as one tick of activity (decision 0023).
                quote.volume_delta = Some(1.0);
                quote.volume_is_ticks = true;
                if tx.send(quote).await.is_err() {
                    return StreamOutcome::ChannelClosed;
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

    const FIXTURE_PRICING: &str = include_str!("../tests/fixtures/oanda/pricing.json");
    const FIXTURE_CANDLES: &str = include_str!("../tests/fixtures/oanda/candles.json");
    const FIXTURE_STREAM_PRICE: &str = include_str!("../tests/fixtures/oanda/stream_price.json");
    const FIXTURE_STREAM_HB: &str = include_str!("../tests/fixtures/oanda/stream_heartbeat.json");
    const FIXTURE_ERR_ACCOUNT: &str =
        include_str!("../tests/fixtures/oanda/error_invalid_account.json");

    async fn spawn_rest_mock() -> (String, tokio::task::JoinHandle<()>) {
        spawn_rest_mock_with_candle_delay(Duration::ZERO).await
    }

    async fn spawn_rest_mock_with_candle_delay(
        candle_delay: Duration,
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
                    let req_str = String::from_utf8_lossy(&req);
                    if req_str.contains("/candles") && !candle_delay.is_zero() {
                        tokio::time::sleep(candle_delay).await;
                    }
                    let (status, body) = if !req_str.contains("Bearer demo-token") {
                        ("401 Unauthorized", r#"{"errorMessage":"Unauthorized"}"#)
                    } else if req_str.contains("/accounts/bad-account/") {
                        ("400 Bad Request", FIXTURE_ERR_ACCOUNT)
                    } else if req_str.contains("REGIONAL_BLOCKED") {
                        (
                            "400 Bad Request",
                            r#"{"errorMessage":"Invalid value specified for 'instruments'"}"#,
                        )
                    } else if req_str.contains("/candles") {
                        ("200 OK", FIXTURE_CANDLES)
                    } else {
                        ("200 OK", FIXTURE_PRICING)
                    };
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
        (format!("http://{addr}"), handle)
    }

    async fn spawn_stream_mock() -> (String, tokio::task::JoinHandle<()>) {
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
                    let req_str = String::from_utf8_lossy(&req);
                    if req_str.contains("REGIONAL_BLOCKED") {
                        let body =
                            r#"{"errorMessage":"Invalid value specified for 'instruments'"}"#;
                        let resp = format!(
                            "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        );
                        let _ = sock.write_all(resp.as_bytes()).await;
                        let _ = sock.flush().await;
                        let mut drain = [0u8; 64];
                        while matches!(sock.read(&mut drain).await, Ok(n) if n > 0) {}
                        let _ = sock.shutdown().await;
                        return;
                    }
                    // Send heartbeat + single price immediately (no artificial sleep).
                    let payload = format!(
                        "{}\n{}\n",
                        FIXTURE_STREAM_HB.trim(),
                        FIXTURE_STREAM_PRICE.trim()
                    );
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\r\n{payload}"
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.flush().await;
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        (format!("http://{addr}"), handle)
    }

    #[test]
    fn allowlist_permits_only_market_data_endpoints() {
        assert!(is_allowed_path(
            "/v3/accounts/101-001-123/pricing?instruments=EUR_USD"
        ));
        assert!(is_allowed_path(
            "/v3/accounts/101-001-123/pricing/stream?instruments=EUR_USD"
        ));
        assert!(is_allowed_path(
            "/v3/instruments/EUR_USD/candles?granularity=D&count=2&price=M"
        ));
        // Order, trade, position, and account endpoints must always be refused.
        assert!(!is_allowed_path("/v3/accounts/101-001-123/orders"));
        assert!(!is_allowed_path("/v3/accounts/101-001-123/positions"));
        assert!(!is_allowed_path("/v3/accounts/101-001-123/trades"));
        assert!(!is_allowed_path("/v3/accounts/101-001-123/summary"));
        assert!(!is_allowed_path("/v3/accounts/101-001-123/../orders"));
    }

    #[tokio::test]
    async fn tests_valid_and_invalid_credentials() {
        let (rest, h) = spawn_rest_mock().await;
        let oanda = Oanda::at(&rest, "http://127.0.0.1:1");
        let good = Secret::new("101-001-123:demo-token");
        let bad = Secret::new("101-001-123:wrong-token");
        let malformed = Secret::new("token-without-account");

        assert!(matches!(
            oanda.test(Some(&good)).await.unwrap(),
            ProviderTestResult::Ok { realtime: true, .. }
        ));
        assert_eq!(
            oanda.test(Some(&bad)).await.unwrap(),
            ProviderTestResult::InvalidKey
        );
        assert_eq!(
            oanda.test(Some(&malformed)).await.unwrap(),
            ProviderTestResult::InvalidKey
        );
        h.abort();
    }

    #[tokio::test]
    async fn streams_heartbeat_and_price_with_candle_prev_close() {
        let (rest, h1) = spawn_rest_mock().await;
        let (stream, h2) = spawn_stream_mock().await;
        let oanda = Oanda::at(&rest, &stream);
        oanda.set_key(Some(Secret::new("101-001-123:demo-token")));

        let eur = AssetId::new("OANDA", "EUR_USD").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let handle = oanda
            .subscribe(std::slice::from_ref(&eur), tx)
            .await
            .unwrap();

        let q = timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset, eur);
        // Mid price of 1.09070 / 1.09090 = 1.09080 vs prev close 1.08000 = +1.0%
        assert!(
            (q.change_pct - 1.0).abs() < 1e-4,
            "change_pct={}",
            q.change_pct
        );
        // Either the streamed price (one tick) or the buffered one flushed
        // after the candle lookup (count unknown).
        if q.volume_delta.is_some() {
            assert_eq!(q.volume_delta, Some(1.0));
            assert!(q.volume_is_ticks);
        }
        assert!(!q.delayed);

        drop(handle);
        h1.abort();
        h2.abort();
    }

    #[tokio::test]
    async fn search_covers_fx_oil_indices_and_metals() {
        let oanda = Oanda::at("http://127.0.0.1:1", "http://127.0.0.1:1");
        assert!(oanda
            .search("eur/usd")
            .await
            .unwrap()
            .iter()
            .any(|a| a.id.to_string() == "OANDA:EUR_USD"));
        assert!(oanda
            .search("wti")
            .await
            .unwrap()
            .iter()
            .any(|a| a.id.to_string() == "OANDA:WTICO_USD"));
        assert!(oanda
            .search("spx500")
            .await
            .unwrap()
            .iter()
            .any(|a| a.id.to_string() == "OANDA:SPX500_USD"));
    }

    #[tokio::test]
    async fn invalid_account_id_400_returns_invalid_key_unlike_instrument_400() {
        let (rest, h) = spawn_rest_mock().await;
        let oanda = Oanda::at(&rest, "http://127.0.0.1:1");
        let bad_account = Secret::new("bad-account:demo-token");
        assert_eq!(
            oanda.test(Some(&bad_account)).await.unwrap(),
            ProviderTestResult::InvalidKey
        );
        // Instrument-400 must NOT be misclassified as InvalidKey.
        assert!(!is_invalid_account_error(
            r#"{"errorMessage":"Invalid value specified for 'instruments'"}"#
        ));
        assert!(is_invalid_account_error(FIXTURE_ERR_ACCOUNT));
        h.abort();
    }

    #[tokio::test]
    async fn excludes_unavailable_instrument_on_400_and_streams_remaining() {
        let (rest, h1) = spawn_rest_mock().await;
        let (stream, h2) = spawn_stream_mock().await;
        let oanda = Oanda::at(&rest, &stream);
        oanda.set_key(Some(Secret::new("101-001-123:demo-token")));

        let eur = AssetId::new("OANDA", "EUR_USD").unwrap();
        let blocked = AssetId::new("OANDA", "REGIONAL_BLOCKED").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let handle = oanda.subscribe(&[eur.clone(), blocked], tx).await.unwrap();

        let q = timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset, eur);
        assert!((q.change_pct - 1.0).abs() < 1e-4);

        drop(handle);
        h1.abort();
        h2.abort();
    }

    #[tokio::test]
    async fn emits_buffered_price_when_prev_close_arrives_later() {
        // Candles delayed 120ms while stream emits only ONE price immediately (simulating closed market).
        let (rest, h1) = spawn_rest_mock_with_candle_delay(Duration::from_millis(120)).await;
        let (stream, h2) = spawn_stream_mock().await;
        let oanda = Oanda::at(&rest, &stream);
        oanda.set_key(Some(Secret::new("101-001-123:demo-token")));

        let eur = AssetId::new("OANDA", "EUR_USD").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let handle = oanda
            .subscribe(std::slice::from_ref(&eur), tx)
            .await
            .unwrap();

        let q = timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset, eur);
        assert!((q.change_pct - 1.0).abs() < 1e-4);

        drop(handle);
        h1.abort();
        h2.abort();
    }
}
