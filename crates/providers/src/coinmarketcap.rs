//! CoinMarketCap Crypto Fear & Greed Index (tier A: free Basic plan permits
//! commercial/third-party use up to 100k users; see docs/data-sources.md).
//!
//! Calls `GET /v3/fear-and-greed/latest` with the user's key in the
//! `X-CMC_PRO_API_KEY` header. The index spans 0 (Extreme Fear) to 100
//! (Extreme Greed), centered at 50; `change_pct` maps `0..=100` linearly to
//! `-5.0%..=+5.0%` so it drives Tickerscape's mood curve naturally.
//!
//! Free Basic plan includes 15,000 credits/month (50 req/min). Because the
//! sentiment index updates slowly, we poll every 15 minutes (~2,880 credits/mo)
//! and `probe()` returns the cached health state without issuing HTTP requests.

use async_trait::async_trait;
use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer};
use std::sync::{Arc, Mutex, PoisonError, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tickerscape_hub::RateLimiter;
use tickerscape_provider::*;
use tokio::time::Instant;

use crate::time::local_to_ms;

const REST_BASE: &str = "https://pro-api.coinmarketcap.com";
const PREFIXES: [&str; 1] = ["CMC"];
const SYMBOL_FNG: &str = "FNG";
/// Free Basic plan: 50 req/min, 15,000 credits/month (docs/data-sources.md).
const PER_MINUTE: u32 = 50;
/// Cache TTL is slightly shorter than the 15-minute poll interval so each poll refreshes cleanly.
const CACHE_TTL: Duration = Duration::from_secs(14 * 60);
/// 15-minute polling uses ~2,880 credits/month (well under the 15,000 monthly free quota).
const POLL_EVERY: Duration = Duration::from_secs(15 * 60);
/// Starting backoff on transient network/5xx errors (doubles up to `POLL_EVERY`).
const RETRY_BASE: Duration = Duration::from_secs(30);

/// CoinMarketCap v3 returns `status.error_code` as a string (e.g. `"0"`, `"1002"`),
/// while some older endpoints use an integer. Accept both.
fn de_error_code<'de, D>(deserializer: D) -> Result<i64, D::Error>
where
    D: Deserializer<'de>,
{
    let val = serde_json::Value::deserialize(deserializer)?;
    match val {
        serde_json::Value::Number(n) => n
            .as_i64()
            .ok_or_else(|| serde::de::Error::custom("invalid numeric error_code")),
        serde_json::Value::String(s) => s
            .trim()
            .parse::<i64>()
            .map_err(|_| serde::de::Error::custom("invalid string error_code")),
        serde_json::Value::Null => Ok(0),
        _ => Err(serde::de::Error::custom("unexpected error_code type")),
    }
}

#[derive(Debug, Deserialize)]
struct FngEnvelope {
    data: Option<FngData>,
    #[serde(default)]
    status: Option<FngStatus>,
}

#[derive(Debug, Deserialize)]
struct FngStatus {
    #[serde(default, deserialize_with = "de_error_code")]
    error_code: i64,
}

#[derive(Debug, Clone, Deserialize)]
struct FngData {
    value: f64,
    #[serde(default)]
    timestamp: Option<serde_json::Value>,
    #[serde(default)]
    update_time: Option<String>,
}

#[derive(Debug, Clone, Copy)]
struct CachedReading {
    at: Instant,
    value: u32,
    ts: i64,
}

struct Client {
    http: reqwest::Client,
    rest_base: String,
    limiter: RateLimiter,
    cache: tokio::sync::Mutex<Option<CachedReading>>,
    /// Cached health outcome from the most recent poll or explicit test; `probe()`
    /// reads this without making any HTTP request so watchdog checks spend 0 credits.
    last_health: Mutex<Option<ProviderTestResult>>,
}

pub struct CoinMarketCap {
    client: Arc<Client>,
    key: RwLock<Option<Secret>>,
    poll_every: Duration,
    retry_base: Duration,
}

impl Default for CoinMarketCap {
    fn default() -> Self {
        Self::new()
    }
}

impl CoinMarketCap {
    pub fn new() -> Self {
        Self::with_timings(REST_BASE, POLL_EVERY, RETRY_BASE)
    }

    #[cfg(test)]
    fn at(rest_base: &str) -> Self {
        Self::with_timings(rest_base, POLL_EVERY, RETRY_BASE)
    }

    fn with_timings(rest_base: &str, poll_every: Duration, retry_base: Duration) -> Self {
        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        if rest_base.starts_with("http://127.0.0.1") || rest_base.starts_with("http://localhost") {
            builder = builder.no_proxy();
        }
        let http = builder.build().unwrap_or_default();
        Self {
            client: Arc::new(Client {
                http,
                rest_base: rest_base.trim_end_matches('/').into(),
                limiter: RateLimiter::per_minute(PER_MINUTE - 5, 5),
                cache: tokio::sync::Mutex::new(None),
                last_health: Mutex::new(None),
            }),
            key: RwLock::new(None),
            poll_every,
            retry_base,
        }
    }

    fn key(&self) -> Option<Secret> {
        self.key
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn parse_update_ts(data: &FngData) -> i64 {
    if let Some(raw) = data.update_time.as_deref() {
        let trimmed = raw.trim().trim_end_matches('Z');
        if let Some((date, time)) = trimmed.split_once('T') {
            if let Some(ms) = local_to_ms(date, time, 0) {
                return ms;
            }
        }
    }
    if let Some(ts_val) = &data.timestamp {
        if let Some(n) = ts_val.as_i64() {
            return if n > 10_000_000_000 { n } else { n * 1_000 };
        }
        if let Some(s) = ts_val.as_str() {
            if let Ok(n) = s.trim().parse::<i64>() {
                return if n > 10_000_000_000 { n } else { n * 1_000 };
            }
        }
    }
    now_ms()
}

fn build_quote(asset: AssetId, value: u32, ts: i64) -> Quote {
    let clamped = value.min(100);
    // Maps 0..=100 linearly to -5.0%..=+5.0% around neutral 50.
    let change_pct = (clamped as f64 - 50.0) / 10.0;
    Quote {
        asset,
        price: Decimal::from(clamped),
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
    fn record_health(&self, result: ProviderTestResult) {
        let mut slot = self
            .last_health
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        *slot = Some(result);
    }

    fn cached_health(&self) -> Option<ProviderTestResult> {
        self.last_health
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    async fn fetch_latest(
        &self,
        key: &Secret,
        bypass_cache: bool,
    ) -> Result<(u32, i64), AdapterError> {
        if !bypass_cache {
            let guard = self.cache.lock().await;
            if let Some(c) = *guard {
                if c.at.elapsed() < CACHE_TTL {
                    return Ok((c.value, c.ts));
                }
            }
        }

        let trimmed = key.expose().trim();
        if trimmed.is_empty() {
            self.record_health(ProviderTestResult::InvalidKey);
            return Err(AdapterError::InvalidKey);
        }
        let mut header_val = reqwest::header::HeaderValue::from_str(trimmed)
            .map_err(|_| AdapterError::InvalidKey)?;
        header_val.set_sensitive(true);

        let url = format!("{}/v3/fear-and-greed/latest", self.rest_base);
        let mut retried = false;
        let response = loop {
            self.limiter.acquire().await;
            let req = self
                .http
                .get(&url)
                .header("X-CMC_PRO_API_KEY", header_val.clone())
                .header("Accept", "application/json");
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
                Err(e) => {
                    self.record_health(ProviderTestResult::Unreachable);
                    return Err(http_error(e));
                }
            }
        };

        let status_code = response.status().as_u16();
        let body_text = response.text().await.unwrap_or_default();
        let envelope: Option<FngEnvelope> = serde_json::from_str(&body_text).ok();

        if let Some(st) = envelope.as_ref().and_then(|e| e.status.as_ref()) {
            if matches!(st.error_code, 1001..=1002) {
                self.record_health(ProviderTestResult::InvalidKey);
                return Err(AdapterError::InvalidKey);
            }
            if matches!(st.error_code, 1008..=1011) {
                self.record_health(ProviderTestResult::Unreachable);
                return Err(AdapterError::RateLimited);
            }
            if st.error_code != 0 {
                self.record_health(ProviderTestResult::Unreachable);
                return Err(AdapterError::Rejected(format!(
                    "CMC error {}",
                    st.error_code
                )));
            }
        }

        match status_code {
            200..=299 => {}
            401 | 403 => {
                self.record_health(ProviderTestResult::InvalidKey);
                return Err(AdapterError::InvalidKey);
            }
            429 => {
                self.record_health(ProviderTestResult::Unreachable);
                return Err(AdapterError::RateLimited);
            }
            code => {
                self.record_health(ProviderTestResult::Unreachable);
                return Err(AdapterError::Rejected(format!("HTTP {code}")));
            }
        }

        let envelope =
            envelope.ok_or_else(|| AdapterError::Parse("invalid CoinMarketCap JSON".into()))?;
        let data = envelope
            .data
            .ok_or_else(|| AdapterError::Parse("missing data field".into()))?;
        if !data.value.is_finite() {
            return Err(AdapterError::Parse("non-finite index value".into()));
        }
        let value = data.value.round().clamp(0.0, 100.0) as u32;
        let ts = parse_update_ts(&data);
        let mut guard = self.cache.lock().await;
        *guard = Some(CachedReading {
            at: Instant::now(),
            value,
            ts,
        });
        self.record_health(ProviderTestResult::Ok {
            realtime: false,
            asset_count: Some(1),
            quota_left: None,
        });
        Ok((value, ts))
    }
}

#[async_trait]
impl ProviderAdapter for CoinMarketCap {
    fn id(&self) -> &'static str {
        "coinmarketcap"
    }

    fn markets(&self) -> &[Market] {
        &[Market::Crypto]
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
        let mut health = self
            .client
            .last_health
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        *health = None;
    }

    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::ExplicitlyAllowed,
            needs_brokerage_account: false,
            delayed: false,
            attribution: Some("CoinMarketCap"),
            terms_url: "https://coinmarketcap.com/api/pricing/",
            verified_on: "2026-12-17",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(PER_MINUTE),
            per_day: Some(500),
            max_subscriptions: None,
        }
    }

    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        let owned = self.key();
        let Some(secret) = key.or(owned.as_ref()) else {
            return Ok(ProviderTestResult::InvalidKey);
        };
        match self.client.fetch_latest(secret, true).await {
            Ok(_) => Ok(ProviderTestResult::Ok {
                realtime: false,
                asset_count: Some(1),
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

    /// Returns the cached health result from the most recent poll or explicit
    /// test without making any HTTP requests, preserving the 15,000/month quota.
    async fn probe(&self) -> Result<ProviderTestResult, AdapterError> {
        if self.key().is_none() {
            return Ok(ProviderTestResult::InvalidKey);
        }
        Ok(self
            .client
            .cached_health()
            .unwrap_or(ProviderTestResult::Ok {
                realtime: false,
                asset_count: Some(1),
                quota_left: None,
            }))
    }

    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        let q = query.trim().to_ascii_lowercase();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let matches = ["fng", "fear", "greed", "sentiment", "cmc", "crypto"]
            .iter()
            .any(|kw| kw.contains(&q) || q.contains(kw));
        if !matches {
            return Ok(Vec::new());
        }
        let Ok(id) = AssetId::new("CMC", SYMBOL_FNG) else {
            return Ok(Vec::new());
        };
        Ok(vec![AssetInfo {
            id,
            name: "Crypto Fear & Greed Index".into(),
            market: Market::Crypto,
        }])
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        let secret = self.key().ok_or(AdapterError::KeyMissing)?;
        if assets.is_empty() {
            return Err(AdapterError::Rejected("no assets to subscribe".into()));
        }
        let mut target = None;
        for asset in assets {
            if asset.exchange() != "CMC" || asset.symbol() != SYMBOL_FNG {
                return Err(AdapterError::UnsupportedAsset(asset.clone()));
            }
            target = Some(asset.clone());
        }
        let asset = target.ok_or_else(|| AdapterError::Rejected("no assets".into()))?;

        let (handle, mut cancel) = SubscriptionHandle::new();
        let client = Arc::clone(&self.client);
        let poll_every = self.poll_every;
        let retry_base = self.retry_base;
        tokio::spawn(async move {
            let mut retry_delay = retry_base;
            loop {
                let wait = match client.fetch_latest(&secret, false).await {
                    Ok((value, ts)) => {
                        retry_delay = retry_base;
                        if tx
                            .send(build_quote(asset.clone(), value, ts))
                            .await
                            .is_err()
                        {
                            break;
                        }
                        poll_every
                    }
                    // Per ProviderAdapter::subscribe contract, key errors end the stream
                    // so the hub stops retrying until the user updates credentials.
                    Err(AdapterError::InvalidKey) => break,
                    // Rate-limited / quota exhausted: wait the full long poll interval.
                    Err(AdapterError::RateLimited) => {
                        retry_delay = retry_base;
                        poll_every
                    }
                    // Transient network/5xx/parse errors: retry faster with exponential backoff.
                    Err(_) => {
                        let d = retry_delay;
                        retry_delay = (retry_delay * 2).min(poll_every);
                        d
                    }
                };
                tokio::select! {
                    _ = &mut cancel => break,
                    _ = tokio::time::sleep(wait) => {}
                }
            }
        });
        Ok(handle)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const FIXTURE_LATEST: &str = include_str!("../tests/fixtures/coinmarketcap/latest.json");
    const FIXTURE_ERR_1002: &str = include_str!("../tests/fixtures/coinmarketcap/error_1002.json");
    const FIXTURE_ERR_1008: &str = include_str!("../tests/fixtures/coinmarketcap/error_1008.json");

    async fn spawn_mock(
        status: &str,
        body: String,
    ) -> (String, Arc<AtomicUsize>, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let status = status.to_string();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&hits);
        let handle = tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let status = status.clone();
                let body = body.clone();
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
        (format!("http://{addr}"), hits, handle)
    }

    #[tokio::test]
    async fn parses_string_and_numeric_error_codes_from_official_fixtures() {
        let (ok_url, _, h1) = spawn_mock("200 OK", FIXTURE_LATEST.into()).await;
        let cmc = CoinMarketCap::at(&ok_url);
        let key = Secret::new("cmc-demo-key");
        assert!(matches!(
            cmc.test(Some(&key)).await.unwrap(),
            ProviderTestResult::Ok {
                asset_count: Some(1),
                ..
            }
        ));

        let (unauth_url, _, h2) = spawn_mock("401 Unauthorized", FIXTURE_ERR_1002.into()).await;
        let cmc_401 = CoinMarketCap::at(&unauth_url);
        assert_eq!(
            cmc_401.test(Some(&key)).await.unwrap(),
            ProviderTestResult::InvalidKey
        );

        let (limit_url, _, h3) = spawn_mock("429 Too Many Requests", FIXTURE_ERR_1008.into()).await;
        let cmc_429 = CoinMarketCap::at(&limit_url);
        assert!(matches!(
            cmc_429.test(Some(&key)).await,
            Err(AdapterError::RateLimited)
        ));

        h1.abort();
        h2.abort();
        h3.abort();
    }

    #[tokio::test]
    async fn probe_never_issues_http_requests() {
        let (ok_url, hits, h) = spawn_mock("200 OK", FIXTURE_LATEST.into()).await;
        let cmc = CoinMarketCap::at(&ok_url);
        cmc.set_key(Some(Secret::new("cmc-demo-key")));

        for _ in 0..5 {
            assert!(matches!(
                cmc.probe().await.unwrap(),
                ProviderTestResult::Ok { .. }
            ));
        }
        assert_eq!(
            hits.load(Ordering::SeqCst),
            0,
            "probe() must not spend CoinMarketCap API credits"
        );
        h.abort();
    }

    #[tokio::test]
    async fn subscribes_and_retries_network_faster_than_rate_limit() {
        // 1. First response is 500 (transient error), second is 200 OK -> fast backoff delivers quote.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = Arc::clone(&hits);
        let srv = tokio::spawn(async move {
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
                    let attempt = hits_c.fetch_add(1, Ordering::SeqCst);
                    let (status, body) = if attempt == 0 {
                        ("400 Bad Request", r#"{"status":{"error_code":"500"}}"#)
                    } else {
                        ("200 OK", FIXTURE_LATEST)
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

        let cmc = CoinMarketCap::with_timings(
            &format!("http://{addr}"),
            POLL_EVERY,
            Duration::from_millis(30),
        );
        cmc.set_key(Some(Secret::new("cmc-demo-key")));
        let asset = AssetId::new("CMC", "FNG").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let handle = cmc
            .subscribe(std::slice::from_ref(&asset), tx)
            .await
            .unwrap();

        let q = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset, asset);
        assert_eq!(q.price, Decimal::from(75));
        assert!((q.change_pct - 2.5).abs() < 1e-6);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        drop(handle);
        srv.abort();

        // 2. Rate limit (429 / 1008) must NOT fast-retry; hits stays at 1 over 120ms.
        let (limit_url, limit_hits, h_limit) =
            spawn_mock("429 Too Many Requests", FIXTURE_ERR_1008.into()).await;
        let cmc_limit =
            CoinMarketCap::with_timings(&limit_url, POLL_EVERY, Duration::from_millis(20));
        cmc_limit.set_key(Some(Secret::new("cmc-demo-key")));
        let (tx2, _rx2) = tokio::sync::mpsc::channel(8);
        let handle2 = cmc_limit
            .subscribe(std::slice::from_ref(&asset), tx2)
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert_eq!(
            limit_hits.load(Ordering::SeqCst),
            1,
            "rate limit must wait the full poll interval instead of fast-retrying"
        );
        drop(handle2);
        h_limit.abort();
    }

    #[tokio::test]
    async fn search_matches_fear_and_greed_keywords() {
        let cmc = CoinMarketCap::at("http://127.0.0.1:1");
        let hits = cmc.search("greed").await.unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id.to_string(), "CMC:FNG");
        assert!(cmc.search("TSLA").await.unwrap().is_empty());
    }
}
