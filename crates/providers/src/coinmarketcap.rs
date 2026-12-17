//! CoinMarketCap Crypto Fear & Greed Index (tier A: free Basic plan permits
//! commercial/third-party use up to 100k users; see docs/data-sources.md).
//!
//! Calls `GET /v3/fear-and-greed/latest` with the user's key in the
//! `X-CMC_PRO_API_KEY` header. The index spans 0 (Extreme Fear) to 100
//! (Extreme Greed), centered at 50; `change_pct` maps `0..=100` linearly to
//! `-5.0%..=+5.0%` so it drives Tickerscape's mood curve naturally.

use async_trait::async_trait;
use rust_decimal::Decimal;
use serde::Deserialize;
use std::sync::{Arc, PoisonError, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tickerscape_hub::RateLimiter;
use tickerscape_provider::*;
use tokio::time::{Instant, MissedTickBehavior};

use crate::time::local_to_ms;

const REST_BASE: &str = "https://pro-api.coinmarketcap.com";
const PREFIXES: [&str; 1] = ["CMC"];
const SYMBOL_FNG: &str = "FNG";
/// Free plan allows 50 requests/minute (docs/data-sources.md).
const PER_MINUTE: u32 = 50;
/// Cache responses for 15 seconds (matches upstream update cadence).
const CACHE_TTL: Duration = Duration::from_secs(15);
/// Poll once per minute during streaming to stay well within free monthly credits.
const POLL_EVERY: Duration = Duration::from_secs(60);

#[derive(Debug, Deserialize)]
struct FngEnvelope {
    data: Option<FngData>,
    #[serde(default)]
    status: Option<FngStatus>,
}

#[derive(Debug, Deserialize)]
struct FngStatus {
    #[serde(default)]
    error_code: i64,
}

#[derive(Debug, Clone, Deserialize)]
struct FngData {
    value: u32,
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
}

pub struct CoinMarketCap {
    client: Arc<Client>,
    key: RwLock<Option<Secret>>,
}

impl Default for CoinMarketCap {
    fn default() -> Self {
        Self::new()
    }
}

impl CoinMarketCap {
    pub fn new() -> Self {
        Self::at(REST_BASE)
    }

    fn at(rest_base: &str) -> Self {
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
                Err(e) => return Err(http_error(e)),
            }
        };

        match response.status().as_u16() {
            200..=299 => {}
            401 | 403 => return Err(AdapterError::InvalidKey),
            429 => return Err(AdapterError::RateLimited),
            code => return Err(AdapterError::Rejected(format!("HTTP {code}"))),
        }

        let envelope: FngEnvelope = response
            .json()
            .await
            .map_err(|_| AdapterError::Parse("invalid CoinMarketCap JSON".into()))?;
        if let Some(st) = envelope.status {
            if st.error_code == 1001 || st.error_code == 1002 {
                return Err(AdapterError::InvalidKey);
            }
            if st.error_code == 1008 || st.error_code == 1009 {
                return Err(AdapterError::RateLimited);
            }
            if st.error_code != 0 {
                return Err(AdapterError::Rejected(format!(
                    "CMC error {}",
                    st.error_code
                )));
            }
        }
        let data = envelope
            .data
            .ok_or_else(|| AdapterError::Parse("missing data field".into()))?;
        let ts = parse_update_ts(&data);
        let mut guard = self.cache.lock().await;
        *guard = Some(CachedReading {
            at: Instant::now(),
            value: data.value,
            ts,
        });
        Ok((data.value, ts))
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
            per_day: None,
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
                realtime: true,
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

    async fn probe(&self) -> Result<ProviderTestResult, AdapterError> {
        let key = self.key();
        self.test(key.as_ref()).await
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
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(POLL_EVERY);
            interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
            loop {
                tokio::select! {
                    _ = &mut cancel => break,
                    _ = interval.tick() => {
                        match client.fetch_latest(&secret, false).await {
                            Ok((value, ts)) => {
                                if tx.send(build_quote(asset.clone(), value, ts)).await.is_err() {
                                    break;
                                }
                            }
                            // Per ProviderAdapter::subscribe contract, key errors end the stream
                            // so the hub stops retrying until the user updates credentials.
                            Err(AdapterError::InvalidKey) => break,
                            Err(_) => {}
                        }
                    }
                }
            }
        });
        Ok(handle)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn spawn_mock(status: &str, body: String) -> String {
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
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn tests_valid_invalid_and_rate_limited_keys() {
        let ok_url = spawn_mock(
            "200 OK",
            r#"{"data":{"value":75,"value_classification":"Greed","update_time":"2026-12-17T00:00:00.000Z"},"status":{"error_code":0}}"#.into(),
        )
        .await;
        let cmc = CoinMarketCap::at(&ok_url);
        let key = Secret::new("cmc-demo-key");
        assert!(matches!(
            cmc.test(Some(&key)).await.unwrap(),
            ProviderTestResult::Ok {
                realtime: true,
                asset_count: Some(1),
                ..
            }
        ));

        let unauth_url = spawn_mock(
            "401 Unauthorized",
            r#"{"status":{"error_code":1001}}"#.into(),
        )
        .await;
        let cmc_401 = CoinMarketCap::at(&unauth_url);
        assert_eq!(
            cmc_401.test(Some(&key)).await.unwrap(),
            ProviderTestResult::InvalidKey
        );

        let limit_url = spawn_mock(
            "429 Too Many Requests",
            r#"{"status":{"error_code":1008}}"#.into(),
        )
        .await;
        let cmc_429 = CoinMarketCap::at(&limit_url);
        assert!(matches!(
            cmc_429.test(Some(&key)).await,
            Err(AdapterError::RateLimited)
        ));
    }

    #[tokio::test]
    async fn subscribes_and_maps_fear_greed_to_quote() {
        let ok_url = spawn_mock(
            "200 OK",
            r#"{"data":{"value":75,"value_classification":"Greed","update_time":"2026-12-17T00:00:00.000Z"},"status":{"error_code":0}}"#.into(),
        )
        .await;
        let cmc = CoinMarketCap::at(&ok_url);
        cmc.set_key(Some(Secret::new("cmc-demo-key")));

        let asset = AssetId::new("CMC", "FNG").unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let _handle = cmc
            .subscribe(std::slice::from_ref(&asset), tx)
            .await
            .unwrap();

        let q = tokio::time::timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q.asset, asset);
        assert_eq!(q.price, Decimal::from(75));
        assert!((q.change_pct - 2.5).abs() < 1e-6);
        assert!(!q.delayed);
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
