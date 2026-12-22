//! SinoPac Shioaji through the official CLI's local HTTP service (tier C).
//!
//! With a saved key, Tickerscape runs the service itself (see
//! [`crate::shioaji_service`]). Without one, the adapter uses a service the
//! user started with `shioaji server start`, if there is one on the default
//! port. It never talks to SinoPac directly. The service also exposes order
//! and account endpoints, so every request goes through [`Endpoint::call`],
//! which allows market-data paths only.
//!
//! Asset ids: `TWSE:<code>` (TSE listed), `TPEX:<code>` (OTC); codes starting
//! with `IX` are indices, e.g. `TWSE:IX0001` (TAIEX), `TPEX:IX0043`.

use async_trait::async_trait;
use futures_util::StreamExt;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tickerscape_hub::Backoff;
use tickerscape_provider::*;

use crate::shioaji_service::{Lease, Service, StartError};
use crate::sse::SseParser;
use crate::time::local_to_ms;

/// Always the IPv4 loopback: `localhost` may resolve to `::1`, where another
/// program (often uTorrent) can be listening on the same port.
pub const DEFAULT_BASE: &str = "http://127.0.0.1:8080";
const SERVER_NAME: &str = "Shioaji API Server";
/// Per connection (docs/data-sources.md).
const MAX_SUBSCRIPTIONS: u32 = 200;
const TAIPEI_UTC_OFFSET: i64 = 8;
const REPLY_TIMEOUT: Duration = Duration::from_secs(15);
/// The stream sends a heartbeat every 30 seconds.
const MAX_SILENCE: Duration = Duration::from_secs(75);

/// Market-data endpoints this adapter may call. Anything else is refused.
const ALLOWED: [(&str, &str); 7] = [
    ("GET", "/api/v1/info"),
    ("GET", "/api/v1/health"),
    ("GET", "/api/v1/data/contracts/"),
    ("POST", "/api/v1/data/snapshots"),
    ("POST", "/api/v1/stream/subscribe"),
    ("POST", "/api/v1/stream/unsubscribe"),
    ("GET", "/api/v1/stream/data"),
];

fn allowed(method: &str, path: &str) -> bool {
    ALLOWED
        .iter()
        .any(|(m, p)| *m == method && (path == *p || (p.ends_with('/') && path.starts_with(p))))
        && !path.contains("..")
}

/// Never sends the key anywhere but this computer.
pub(crate) fn local_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(3))
        // The service is local: never route it through a system proxy.
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap_or_default()
}

/// One reachable Shioaji service.
pub(crate) struct Endpoint {
    base: String,
    http: reqwest::Client,
    key: Option<Secret>,
    /// Keeps a service that Tickerscape manages running.
    _lease: Option<Lease>,
}

impl Endpoint {
    pub(crate) fn new(base: &str, http: reqwest::Client) -> Self {
        Self {
            base: base.trim_end_matches('/').to_string(),
            http,
            key: None,
            _lease: None,
        }
    }

    pub(crate) fn managed(mut self, key: Secret, lease: Lease) -> Self {
        self._lease = Some(lease);
        self.key = Some(key);
        self
    }

    /// The same address, with the key sent along.
    pub(crate) fn with_key(&self, key: Secret) -> Self {
        let mut other = Self::new(&self.base, self.http.clone());
        other.key = Some(key);
        other
    }

    /// Whether anything speaks HTTP here. Sends no key.
    pub(crate) async fn answers(&self) -> bool {
        let Ok(request) = self.call("GET", "/api/v1/info") else {
            return false;
        };
        let reply = request.timeout(Duration::from_secs(3)).send().await;
        reply.is_ok()
    }

    /// Whether this is a Shioaji service that has logged in.
    pub(crate) async fn is_ready(&self) -> bool {
        matches!(self.check().await, Ok(ProviderTestResult::Ok { .. }))
    }

    fn call(&self, method: &str, path: &str) -> Result<reqwest::RequestBuilder, AdapterError> {
        if !allowed(method, path) {
            return Err(AdapterError::Rejected(format!(
                "{method} {path} is not allowed"
            )));
        }
        let url = format!("{}{path}", self.base);
        let request = match method {
            "POST" => self.http.post(url),
            _ => self.http.get(url),
        };
        Ok(match &self.key {
            Some(key) => request.bearer_auth(key.expose()),
            None => request,
        })
    }

    async fn json(&self, req: reqwest::RequestBuilder) -> Result<Value, AdapterError> {
        let mut req = req.timeout(REPLY_TIMEOUT);
        // Some security software resets a few local connections at random, and
        // every allowed request is safe to repeat.
        let mut tries_left = 2;
        let resp = loop {
            let again = req.try_clone().filter(|_| tries_left > 0);
            match (req.send().await, again) {
                (Ok(resp), _) => break resp,
                (Err(_), Some(again)) => req = again,
                (Err(e), None) => return Err(AdapterError::Network(e.to_string())),
            }
            tries_left -= 1;
        };
        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .map_err(|e| AdapterError::Parse(e.to_string()))?;
        if status.as_u16() == 429 {
            return Err(AdapterError::RateLimited);
        }
        if !status.is_success() {
            let msg = body["message"].as_str().unwrap_or("").to_string();
            return Err(AdapterError::Rejected(format!("{status} {msg}")));
        }
        Ok(body)
    }

    async fn snapshots(&self, assets: &[AssetId]) -> Result<Vec<Quote>, AdapterError> {
        let contracts: Vec<Value> = assets.iter().filter_map(contract).collect();
        let req = self
            .call("POST", "/api/v1/data/snapshots")?
            .json(&json!({ "contracts": contracts }));
        let body = self.json(req).await?;
        Ok(parse_snapshots(&body.to_string()))
    }

    /// Who answers, and is it logged in?
    async fn check(&self) -> Result<ProviderTestResult, AdapterError> {
        let info = match self.json(self.call("GET", "/api/v1/info")?).await {
            Ok(v) => v,
            Err(AdapterError::Network(_)) => return Ok(ProviderTestResult::ServiceNotLoggedIn),
            // Something else owns the port, so the service is not running there.
            Err(AdapterError::Parse(_) | AdapterError::Rejected(_)) => Value::Null,
            Err(e) => return Err(e),
        };
        if info["name"] != SERVER_NAME {
            tracing::warn!("another program answers on {}", self.base);
            return Ok(ProviderTestResult::ServiceNotLoggedIn);
        }
        let health = match self.json(self.call("GET", "/api/v1/health")?).await {
            Ok(v) => v,
            Err(AdapterError::Rejected(_)) => return Ok(ProviderTestResult::ServiceNotLoggedIn),
            Err(e) => return Err(e),
        };
        if health["status"] != "healthy" || health["token_stale"] == true {
            return Ok(ProviderTestResult::ServiceNotLoggedIn);
        }
        Ok(ProviderTestResult::Ok {
            realtime: info["simulation"] == false,
            asset_count: health["contract_count"].as_u64().map(|n| n as u32),
            quota_left: None,
        })
    }
}

/// Where the next request goes.
#[derive(Clone)]
struct Source {
    base: String,
    http: reqwest::Client,
    service: Arc<Service>,
    key: Option<Secret>,
}

impl Source {
    /// The service the user runs themselves.
    fn own_service(&self) -> Endpoint {
        Endpoint::new(&self.base, self.http.clone())
    }

    async fn endpoint(&self) -> Result<Endpoint, StartError> {
        match &self.key {
            Some(key) => self.service.endpoint(key).await,
            None => Ok(self.own_service()),
        }
    }
}

fn start_result(error: StartError) -> ProviderTestResult {
    match error {
        StartError::NotInstalled => ProviderTestResult::ServiceNotInstalled,
        StartError::InvalidKey => ProviderTestResult::InvalidKey,
        StartError::OnboardingIncomplete => ProviderTestResult::OnboardingIncomplete,
        StartError::Unreachable | StartError::TooManyStarts | StartError::Failed => {
            ProviderTestResult::Unreachable
        }
    }
}

pub struct Shioaji {
    /// Without the key, which changes.
    source: Source,
    key: Mutex<Option<Secret>>,
    /// Held by the running stream until it has unsubscribed, so it cannot
    /// cancel what the next one has just subscribed to.
    turn: Arc<tokio::sync::Mutex<()>>,
}

impl Shioaji {
    /// `base` is where a service the user runs themselves listens.
    pub fn new(base: &str, service: Arc<Service>) -> Self {
        Self {
            source: Source {
                base: base.into(),
                http: local_client(),
                service,
                key: None,
            },
            key: Mutex::default(),
            turn: Arc::default(),
        }
    }

    fn source(&self) -> Source {
        let key = self.key.lock().unwrap_or_else(PoisonError::into_inner);
        Source {
            key: key.clone(),
            ..self.source.clone()
        }
    }
}

/// Maps an asset id to the service's contract object.
fn contract(asset: &AssetId) -> Option<Value> {
    let exchange = match asset.exchange() {
        "TWSE" => "TSE",
        "TPEX" => "OTC",
        _ => return None,
    };
    let code = asset.symbol();
    let security_type = if code.starts_with("IX") { "IND" } else { "STK" };
    Some(json!({ "security_type": security_type, "exchange": exchange, "code": code }))
}

fn asset_id(exchange: &str, code: &str) -> Option<AssetId> {
    let ex = match exchange {
        "TSE" => "TWSE",
        "OTC" => "TPEX",
        _ => return None,
    };
    AssetId::new(ex, code).ok()
}

fn subscription(asset: &AssetId) -> Option<Value> {
    let mut c = contract(asset)?;
    // Indices only support Quote; Tick is the lighter stream for stocks.
    let quote_type = if c["security_type"] == "IND" {
        "Quote"
    } else {
        "Tick"
    };
    c["quote_type"] = json!(quote_type);
    Some(c)
}

fn pct(close: f64, reference: f64) -> f64 {
    if reference > 0.0 {
        (close / reference - 1.0) * 100.0
    } else {
        0.0
    }
}

#[derive(Deserialize)]
struct Snapshot {
    datetime: String,
    code: String,
    exchange: String,
    close: f64,
    change_price: f64,
    total_volume: f64,
    #[serde(default)]
    high: Option<f64>,
    #[serde(default)]
    low: Option<f64>,
}

/// Parses `/api/v1/data/snapshots`. Times are Taipei local.
pub fn parse_snapshots(text: &str) -> Vec<Quote> {
    let Ok(rows) = serde_json::from_str::<Vec<Value>>(text) else {
        return Vec::new();
    };
    rows.into_iter()
        .filter_map(|row| {
            let s: Snapshot = serde_json::from_value(row).ok()?;
            let (date, time) = s.datetime.split_once('T')?;
            let price = Decimal::from_f64(s.close)?.normalize();
            (price > Decimal::ZERO).then_some(())?;
            let (day_high, day_low) = crate::day_range(s.high, s.low);
            Some(Quote {
                asset: asset_id(&s.exchange, &s.code)?,
                price,
                change_pct: pct(s.close, s.close - s.change_price),
                volume: Some(s.total_volume),
                ts: local_to_ms(date, time, TAIPEI_UTC_OFFSET)?,
                delayed: false,
                day_high,
                day_low,
                volume_delta: None,
                volume_is_ticks: false,
            })
        })
        .collect()
}

#[derive(Deserialize)]
struct TickStk {
    code: String,
    date: String,
    time: String,
    close: String,
    price_chg: String,
    total_volume: f64,
    #[serde(default)]
    high: Option<String>,
    #[serde(default)]
    low: Option<String>,
    #[serde(default)]
    simtrade: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct QuoteIdx {
    #[serde(rename = "exchange")]
    exchange: String,
    #[serde(rename = "code")]
    code: String,
    date: String,
    time: String,
    reference: String,
    close: String,
    vol_sum: f64,
    #[serde(default)]
    high: Option<String>,
    #[serde(default)]
    low: Option<String>,
}

/// Fills `volume_delta` from the session total in `volume`.
fn add_volume_delta(totals: &mut crate::CumulativeVolume, q: &mut Quote) {
    q.volume_delta = q
        .volume
        .and_then(|total| totals.delta(&q.asset.to_string(), total));
}

/// Parses one SSE event. `exchanges` maps a stock code to its asset id,
/// because stock ticks carry no exchange field. Trial matching before the
/// open (`simtrade`) is skipped.
pub fn parse_event(event: &str, data: &str, exchanges: &HashMap<String, AssetId>) -> Option<Quote> {
    let parse_f64 = |opt: &Option<String>| opt.as_deref().and_then(|s| s.parse::<f64>().ok());
    match event {
        "tick_stk" => {
            let t: TickStk = serde_json::from_str(data).ok()?;
            if t.simtrade {
                return None;
            }
            let price = Decimal::from_str(&t.close).ok()?.normalize();
            let close: f64 = t.close.parse().ok()?;
            let chg: f64 = t.price_chg.parse().ok()?;
            let (day_high, day_low) = crate::day_range(parse_f64(&t.high), parse_f64(&t.low));
            Some(Quote {
                asset: exchanges.get(&t.code)?.clone(),
                price,
                change_pct: pct(close, close - chg),
                volume: Some(t.total_volume),
                ts: local_to_ms(&t.date, &t.time, TAIPEI_UTC_OFFSET)?,
                delayed: false,
                day_high,
                day_low,
                volume_delta: None,
                volume_is_ticks: false,
            })
        }
        "quote_idx" => {
            let q: QuoteIdx = serde_json::from_str(data).ok()?;
            let price = Decimal::from_str(&q.close).ok()?.normalize();
            let (day_high, day_low) = crate::day_range(parse_f64(&q.high), parse_f64(&q.low));
            Some(Quote {
                asset: asset_id(&q.exchange, &q.code)?,
                price,
                change_pct: pct(q.close.parse().ok()?, q.reference.parse().ok()?),
                volume: Some(q.vol_sum),
                ts: local_to_ms(&q.date, &q.time, TAIPEI_UTC_OFFSET)?,
                delayed: false,
                day_high,
                day_low,
                volume_delta: None,
                volume_is_ticks: false,
            })
        }
        _ => None,
    }
}

#[async_trait]
impl ProviderAdapter for Shioaji {
    fn id(&self) -> &'static str {
        "shioaji"
    }

    fn markets(&self) -> &[Market] {
        &[Market::TwStock]
    }

    fn exchanges(&self) -> &[&'static str] {
        &["TWSE", "TPEX"]
    }

    /// Not needed with a service the user runs themselves; see `test`.
    fn needs_key(&self) -> bool {
        true
    }

    fn needs_secret(&self) -> bool {
        true
    }

    fn set_key(&self, key: Option<Secret>) {
        let removed = key.is_none();
        *self.key.lock().unwrap_or_else(PoisonError::into_inner) = key;
        if removed {
            self.source.service.stop();
        }
    }

    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::PersonalUse,
            needs_brokerage_account: true,
            delayed: false,
            attribution: None,
            terms_url: "https://sinotrade.github.io/",
            verified_on: "2026-12-15",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: None,
            per_day: None,
            max_subscriptions: Some(MAX_SUBSCRIPTIONS),
        }
    }

    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        let endpoint = match key {
            Some(key) => match self.source.service.endpoint(key).await {
                Ok(endpoint) => endpoint,
                Err(e) => return Ok(start_result(e)),
            },
            None => self.source.own_service(),
        };
        let result = endpoint.check().await?;
        let nothing_there = key.is_none() && result == ProviderTestResult::ServiceNotLoggedIn;
        if nothing_there && !self.source.service.is_installed() {
            return Ok(ProviderTestResult::ServiceNotInstalled);
        }
        Ok(result)
    }

    /// Probes the currently active Shioaji endpoint without starting the
    /// managed service or triggering a new login.
    async fn probe(&self) -> Result<ProviderTestResult, AdapterError> {
        let source = self.source();
        if let Some(key) = source.key {
            let Some(endpoint) = source.service.running_endpoint(&key) else {
                return Ok(ProviderTestResult::ServiceNotLoggedIn);
            };
            return endpoint.check().await;
        }
        source.own_service().check().await
    }

    /// Looks up an exact code (no name search in the service; name search
    /// comes from the exchange OpenAPI lists).
    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        let code = query.trim().to_ascii_uppercase();
        if code.is_empty() || !code.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Ok(Vec::new());
        }
        let source = self.source();
        // Taiwanese stock codes start with a digit. Do not start the service
        // for other searches, such as "BTC".
        let local_code = code.starts_with("IX") || code.as_bytes()[0].is_ascii_digit();
        if source.key.is_some() && !local_code {
            return Ok(Vec::new());
        }
        let endpoint = source.endpoint().await?;
        let path = format!("/api/v1/data/contracts/{code}/info");
        let info = match endpoint.json(endpoint.call("GET", &path)?).await {
            Ok(v) => v,
            Err(AdapterError::Rejected(_)) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let Some(id) = asset_id(info["exchange"].as_str().unwrap_or(""), &code) else {
            return Ok(Vec::new());
        };
        if !matches!(info["security_type"].as_str(), Some("STK" | "IND")) {
            return Ok(Vec::new());
        }
        Ok(vec![AssetInfo {
            id,
            name: info["name"].as_str().unwrap_or(&code).to_string(),
            market: Market::TwStock,
        }])
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        if let Some(a) = assets.iter().find(|a| contract(a).is_none()) {
            return Err(AdapterError::UnsupportedAsset(a.clone()));
        }
        if assets.len() > MAX_SUBSCRIPTIONS as usize {
            return Err(AdapterError::Rejected(format!(
                "at most {MAX_SUBSCRIPTIONS} assets per connection"
            )));
        }
        let (handle, mut cancel) = SubscriptionHandle::new();
        if assets.is_empty() {
            return Ok(handle);
        }
        let source = self.source();
        if source.key.is_some() && !source.service.is_installed() {
            return Err(AdapterError::ServiceNotInstalled);
        }
        let turn = self.turn.clone();
        let assets = assets.to_vec();
        tokio::spawn(async move {
            let _turn = tokio::select! {
                _ = &mut cancel => return,
                turn = turn.lock_owned() => turn,
            };
            // Each retry of a managed service may log in again.
            let mut backoff = match source.key {
                Some(_) => Backoff::new(Duration::from_secs(5), Duration::from_secs(600)),
                None => Backoff::default(),
            };
            loop {
                let started = tokio::select! {
                    _ = &mut cancel => return,
                    started = source.endpoint() => started,
                };
                match started {
                    Ok(endpoint) => {
                        let keep_going = tokio::select! {
                            _ = &mut cancel => false,
                            k = endpoint.run_session(&assets, &tx, &mut backoff) => k,
                        };
                        if !keep_going {
                            endpoint.unsubscribe_all(&assets).await;
                            return;
                        }
                    }
                    // Trying again cannot help until the user does something,
                    // and that starts a new stream.
                    Err(StartError::InvalidKey | StartError::NotInstalled) => return,
                    Err(_) => {}
                }
                let delay = backoff.next_delay();
                tracing::info!("shioaji stream reconnecting in {delay:?}");
                tokio::select! {
                    _ = &mut cancel => return,
                    _ = tokio::time::sleep(delay) => {}
                }
            }
        });
        Ok(handle)
    }
}

impl Endpoint {
    /// Snapshot, subscribe, then read the SSE stream until it ends.
    /// Returns false when the quote receiver is gone.
    async fn run_session(
        &self,
        assets: &[AssetId],
        tx: &QuoteSender,
        backoff: &mut Backoff,
    ) -> bool {
        // Shioaji sends session totals; quotes carry what traded in between.
        let mut totals = crate::CumulativeVolume::default();
        match self.snapshots(assets).await {
            Ok(quotes) => {
                for mut q in quotes {
                    add_volume_delta(&mut totals, &mut q);
                    if tx.send(q).await.is_err() {
                        return false;
                    }
                }
            }
            Err(e) => {
                tracing::warn!("shioaji snapshot failed: {e}");
                return true;
            }
        }
        let codes: HashMap<String, AssetId> = assets
            .iter()
            .map(|a| (a.symbol().to_string(), a.clone()))
            .collect();
        for a in assets {
            let Some(body) = subscription(a) else {
                continue;
            };
            let req = match self.call("POST", "/api/v1/stream/subscribe") {
                Ok(r) => r.json(&body),
                Err(_) => return true,
            };
            if let Err(e) = self.json(req).await {
                tracing::warn!("shioaji subscribe {a} failed: {e}");
            }
        }
        let resp = match self.call("GET", "/api/v1/stream/data") {
            Ok(r) => tokio::time::timeout(REPLY_TIMEOUT, r.send()).await,
            Err(_) => return true,
        };
        let Ok(resp) = resp else {
            tracing::warn!("shioaji stream did not answer");
            return true;
        };
        let mut stream = match resp {
            Ok(r) if r.status().is_success() => r.bytes_stream(),
            Ok(r) => {
                tracing::warn!("shioaji stream refused: {}", r.status());
                return true;
            }
            Err(e) => {
                tracing::warn!("shioaji stream failed: {e}");
                return true;
            }
        };
        let mut parser = SseParser::default();
        while let Ok(Some(Ok(chunk))) = tokio::time::timeout(MAX_SILENCE, stream.next()).await {
            for ev in parser.push(&chunk) {
                if ev.event == "heartbeat" {
                    backoff.reset();
                    continue;
                }
                if let Some(mut q) = parse_event(&ev.event, &ev.data, &codes) {
                    add_volume_delta(&mut totals, &mut q);
                    backoff.reset();
                    if tx.send(q).await.is_err() {
                        return false;
                    }
                }
            }
        }
        true
    }

    async fn unsubscribe_all(&self, assets: &[AssetId]) {
        for a in assets {
            let Some(body) = subscription(a) else {
                continue;
            };
            if let Ok(req) = self.call("POST", "/api/v1/stream/unsubscribe") {
                if let Err(AdapterError::Network(_)) = self.json(req.json(&body)).await {
                    return; // The service is gone, and its subscriptions with it.
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sse::SseParser;

    fn id(s: &str) -> AssetId {
        s.parse().unwrap()
    }

    /// Nothing is installed.
    fn adapter(base: &str) -> Shioaji {
        let dir = std::env::temp_dir().join("tickerscape-not-installed");
        Shioaji::new(base, Arc::new(Service::new(dir)))
    }

    #[tokio::test]
    async fn a_saved_key_needs_the_managed_service() {
        let s = adapter("http://127.0.0.1:9");
        let key = Secret::new("AbCdEf123456:ZyXwVu987654");
        let result = s.test(Some(&key)).await.unwrap();
        assert_eq!(result, ProviderTestResult::ServiceNotInstalled);
        let half = s.test(Some(&Secret::new("AbCdEf123456"))).await.unwrap();
        assert_eq!(half, ProviderTestResult::InvalidKey);

        s.set_key(Some(key));
        let (tx, _rx) = tokio::sync::mpsc::channel(1);
        let refused = s.subscribe(&[id("TWSE:2330")], tx).await.err();
        assert!(matches!(refused, Some(AdapterError::ServiceNotInstalled)));
        // Other searches never start the service.
        assert!(s.search("BTC").await.unwrap().is_empty());
        assert!(s.search("2330").await.is_err());
    }

    #[test]
    fn only_market_data_paths_are_allowed() {
        assert!(allowed("GET", "/api/v1/info"));
        assert!(allowed("GET", "/api/v1/data/contracts/2330/info"));
        assert!(allowed("POST", "/api/v1/stream/subscribe"));
        assert!(!allowed("POST", "/api/v1/order/place_order"));
        assert!(!allowed("POST", "/api/v1/portfolio/account_balance"));
        assert!(!allowed("GET", "/api/v1/auth/accounts"));
        assert!(!allowed("GET", "/api/v1/data/contracts/../../order/trades"));
        assert!(!allowed("GET", "/api/v1/stream/subscribe"));
        let s = Endpoint::new(DEFAULT_BASE, local_client());
        assert!(s.call("POST", "/api/v1/order/place_order").is_err());
    }

    #[tokio::test]
    async fn another_program_on_the_port_means_not_running() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        for body in ["<html></html>", r#"{"name":"something else"}"#] {
            let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", server.local_addr().unwrap());
            tokio::spawn(async move {
                let (mut socket, _) = server.accept().await.unwrap();
                let _ = socket.read(&mut [0; 2048]).await;
                let reply = format!(
                    "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(reply.as_bytes()).await;
            });
            assert_eq!(
                adapter(&base).test(None).await.unwrap(),
                ProviderTestResult::ServiceNotInstalled
            );
        }
    }

    #[test]
    fn maps_assets_to_contracts() {
        assert_eq!(
            subscription(&id("TWSE:2330")).unwrap(),
            json!({"security_type":"STK","exchange":"TSE","code":"2330","quote_type":"Tick"})
        );
        assert_eq!(
            subscription(&id("TPEX:IX0043")).unwrap(),
            json!({"security_type":"IND","exchange":"OTC","code":"IX0043","quote_type":"Quote"})
        );
        assert!(contract(&id("BINANCE:BTCUSDT")).is_none());
    }

    #[test]
    fn parses_recorded_snapshots() {
        let q = parse_snapshots(include_str!("../tests/fixtures/shioaji/snapshots.json"));
        assert_eq!(q.len(), 2);
        assert_eq!(q[0].asset, id("TWSE:2330"));
        assert_eq!(q[0].price.to_string(), "2000");
        assert!((q[0].change_pct - (2000.0 / 2050.0 - 1.0) * 100.0).abs() < 1e-9);
        assert_eq!(q[0].day_high.unwrap().to_string(), "2015");
        assert_eq!(q[0].day_low.unwrap().to_string(), "1995");
        // 14:30 Taipei = 06:30 UTC.
        assert_eq!(q[0].ts, local_to_ms("2026-12-15", "06:30:00", 0).unwrap());
        assert_eq!(q[1].asset, id("TWSE:IX0001"));
        assert!((q[1].change_pct + 2.5).abs() < 0.01);
        assert_eq!(q[1].day_high.unwrap().to_string(), "36694.53");
        assert_eq!(q[1].day_low.unwrap().to_string(), "35980.87");
    }

    #[test]
    fn parses_stream_events() {
        let codes = HashMap::from([("2330".to_string(), id("TWSE:2330"))]);
        let mut p = SseParser::default();
        let events = p.push(include_bytes!("../tests/fixtures/shioaji/stream.txt"));
        let quotes: Vec<Quote> = events
            .iter()
            .filter_map(|e| parse_event(&e.event, &e.data, &codes))
            .collect();
        // Heartbeat ignored, trial-matching tick (simtrade: true) skipped.
        assert_eq!(quotes.len(), 2);
        assert_eq!(quotes[0].price.to_string(), "2010");
        assert!((quotes[0].change_pct - (2010.0 / 2050.0 - 1.0) * 100.0).abs() < 1e-9);
        assert_eq!(quotes[0].day_high.unwrap().to_string(), "2015");
        assert_eq!(quotes[0].day_low.unwrap().to_string(), "1995");
        assert_eq!(
            quotes[0].ts,
            local_to_ms("2026-12-15", "01:30:01.25", 0).unwrap()
        );
        assert_eq!(quotes[1].asset, id("TWSE:IX0001"));
        assert!((quotes[1].change_pct - (36102.06 / 37028.17 - 1.0) * 100.0).abs() < 1e-9);
        assert_eq!(quotes[1].day_high.unwrap().to_string(), "36694.53");
        assert_eq!(quotes[1].day_low.unwrap().to_string(), "35980.87");

        // Inverted or zero day range is dropped cleanly.
        let bad_range = r#"{"code":"2330","date":"2026-12-15","time":"09:30:01.250000","close":"2010","high":"1990","low":"2020","price_chg":"-40","total_volume":15000,"simtrade":false}"#;
        let q_bad = parse_event("tick_stk", bad_range, &codes).unwrap();
        assert_eq!((q_bad.day_high, q_bad.day_low), (None, None));

        // Session totals become the volume traded in between.
        let mut totals = crate::CumulativeVolume::default();
        let mut first = quotes[0].clone();
        add_volume_delta(&mut totals, &mut first);
        assert_eq!(first.volume_delta, None);
        let mut next = quotes[0].clone();
        next.volume = next.volume.map(|v| v + 7.0);
        add_volume_delta(&mut totals, &mut next);
        assert_eq!(next.volume_delta, Some(7.0));
    }

    /// Run by hand with your own key, after putting `SJ_API_KEY=...` and
    /// `SJ_SEC_KEY=...` in `.env.local`:
    /// `cargo test -p tickerscape-providers -- --ignored --nocapture live_managed`.
    /// Installs SinoPac's program where the app would, so that an exception in
    /// security software works for both.
    #[tokio::test]
    #[ignore = "needs your own SinoPac key"]
    async fn live_managed_service() {
        let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../../.env.local");
        let text = std::fs::read_to_string(file).expect("no .env.local in the repository root");
        let value = |name: &str| {
            let line = text.lines().find_map(|l| l.trim().strip_prefix(name));
            let value = line.and_then(|l| l.strip_prefix('='));
            let value = value.unwrap_or_else(|| panic!("no {name} line"));
            value.trim().trim_matches('"').to_string()
        };
        let key = Secret::new(format!("{}:{}", value("SJ_API_KEY"), value("SJ_SEC_KEY")));
        let data = if cfg!(target_os = "windows") {
            std::env::var("LOCALAPPDATA").unwrap()
        } else {
            format!(
                "{}/Library/Application Support",
                std::env::var("HOME").unwrap()
            )
        };
        let dir =
            std::path::Path::new(&data).join("io.github.tickerscape.desktop/programs/shioaji");
        let service = Arc::new(Service::new(dir));
        service.install(|_| {}).await.unwrap();
        println!("program: {:?}", service.state().program_path);
        let s = Shioaji::new("http://127.0.0.1:9", service.clone());
        let tested = s.test(Some(&key)).await.unwrap();
        println!("test: {tested:?}, problem: {:?}", service.state().problem);
        assert!(matches!(tested, ProviderTestResult::Ok { .. }));
        s.set_key(Some(key));
        assert_eq!(s.search("2330").await.unwrap()[0].name, "台積電");
        let (tx, mut rx) = tokio::sync::mpsc::channel(100);
        let wanted = [id("TWSE:2330"), id("TWSE:IX0001")];
        let _stream = s.subscribe(&wanted, tx).await.unwrap();
        let mut seen: HashMap<String, u32> = HashMap::new();
        let until = tokio::time::Instant::now() + Duration::from_secs(20);
        while let Ok(Some(q)) = tokio::time::timeout_at(until, rx.recv()).await {
            *seen.entry(q.asset.to_string()).or_default() += 1;
        }
        // More than one quote each means live trades arrived (09:00-13:30 Taipei).
        println!("quotes per asset: {seen:?}");
        assert_eq!(seen.len(), wanted.len());
        service.stop();
    }

    /// Needs a running, logged-in local Shioaji service:
    /// `cargo test -p tickerscape-providers shioaji -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_local_service() {
        let s = adapter(DEFAULT_BASE);
        assert!(matches!(
            s.test(None).await,
            Ok(ProviderTestResult::Ok { .. })
        ));
        let hits = s.search("2330").await.unwrap();
        assert_eq!(hits[0].name, "台積電");
        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let h = s
            .subscribe(&[id("TWSE:2330"), id("TWSE:IX0001")], tx)
            .await
            .unwrap();
        let q = tokio::time::timeout(Duration::from_secs(20), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(q.price > Decimal::ZERO);
        // Dropping the handle unsubscribes in the background; give it time.
        drop(h);
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}
