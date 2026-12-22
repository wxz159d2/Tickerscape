//! TWSE & TPEx Official OpenAPI (tier B: public government/exchange open data,
//! no account, no key, end-of-day delayed quotes).
//!
//! Serves `TWSE:<CODE>` and `TPEX:<CODE>` as a zero-key Taiwan stock source and
//! automatic EOD backup behind SinoPac Shioaji.
//!
//! Official endpoints:
//! - TWSE: <https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL>
//! - TPEx: <https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes>

use async_trait::async_trait;
use rust_decimal::Decimal;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::str::FromStr;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tickerscape_provider::*;
use tokio::sync::Mutex;
use tokio::time::Instant;

use crate::time::local_to_ms;

const DEFAULT_TWSE_URL: &str = "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL";
const DEFAULT_TPEX_URL: &str = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes";
/// Cache TTL is shorter than the 30-minute poll interval so every scheduled poll refreshes cleanly.
const CACHE_MAX_AGE: Duration = Duration::from_secs(25 * 60);
const POLL_INTERVAL: Duration = Duration::from_secs(30 * 60);
/// Starting backoff when initial or partial download fails (doubles up to `POLL_INTERVAL`).
const RETRY_BASE: Duration = Duration::from_secs(30);
const TAIPEI_UTC_OFFSET: i64 = 8;

#[derive(Debug, Clone)]
pub struct StockSnapshot {
    pub asset: AssetId,
    pub name: String,
    pub quote: Quote,
}

#[derive(Debug, Default, Clone)]
struct ExchangeData {
    quotes: HashMap<AssetId, StockSnapshot>,
    known: HashSet<AssetId>,
}

/// Separate tracking of listed codes vs. stocks that actually traded today, plus
/// whether each exchange's feed loaded cleanly (so a failed TPEx fetch never
/// flags valid TPEx assets as unknown).
#[derive(Debug, Default)]
struct MarketData {
    quotes: HashMap<AssetId, StockSnapshot>,
    known: HashSet<AssetId>,
    twse_loaded: bool,
    tpex_loaded: bool,
}

#[derive(Default)]
struct ExchangeCache {
    twse: Option<(Instant, ExchangeData)>,
    tpex: Option<(Instant, ExchangeData)>,
}

struct Client {
    twse_url: String,
    tpex_url: String,
    http: reqwest::Client,
    cache: Mutex<ExchangeCache>,
}

pub struct TwseOpenApi {
    client: Arc<Client>,
    poll_interval: Duration,
    retry_base: Duration,
}

impl Default for TwseOpenApi {
    fn default() -> Self {
        Self::new()
    }
}

impl TwseOpenApi {
    pub fn new() -> Self {
        Self::with_timings(
            DEFAULT_TWSE_URL,
            DEFAULT_TPEX_URL,
            POLL_INTERVAL,
            RETRY_BASE,
        )
    }

    pub fn with_endpoints(
        twse_url: impl Into<String>,
        tpex_url: impl Into<String>,
        poll_interval: Duration,
    ) -> Self {
        Self::with_timings(
            twse_url,
            tpex_url,
            poll_interval,
            RETRY_BASE.min(poll_interval),
        )
    }

    fn with_timings(
        twse_url: impl Into<String>,
        tpex_url: impl Into<String>,
        poll_interval: Duration,
        retry_base: Duration,
    ) -> Self {
        let twse_url = twse_url.into();
        let tpex_url = tpex_url.into();
        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        if twse_url.starts_with("http://127.0.0.1")
            || twse_url.starts_with("http://localhost")
            || tpex_url.starts_with("http://127.0.0.1")
            || tpex_url.starts_with("http://localhost")
        {
            builder = builder.no_proxy();
        }
        let http = builder.build().unwrap_or_default();
        Self {
            client: Arc::new(Client {
                twse_url,
                tpex_url,
                http,
                cache: Mutex::new(ExchangeCache::default()),
            }),
            poll_interval,
            retry_base,
        }
    }
}

impl Client {
    async fn snapshots(&self) -> Result<Arc<MarketData>, AdapterError> {
        let mut guard = self.cache.lock().await;
        let fallback_ts = now_ms();
        let mut last_err = None;

        // Cache TWSE and TPEx independently so retrying a failed exchange never
        // re-downloads the exchange that already succeeded.
        let twse_fresh = guard
            .twse
            .as_ref()
            .is_some_and(|(at, _)| at.elapsed() < CACHE_MAX_AGE);
        if !twse_fresh {
            match self.fetch_json::<Vec<TwseRow>>(&self.twse_url).await {
                Ok(rows) => {
                    let mut ex = ExchangeData::default();
                    for row in rows {
                        if let Ok(id) = AssetId::new("TWSE", row.code.trim()) {
                            ex.known.insert(id);
                        }
                        if let Some(snap) = parse_twse_row(&row, fallback_ts) {
                            ex.quotes.insert(snap.asset.clone(), snap);
                        }
                    }
                    guard.twse = Some((Instant::now(), ex));
                }
                Err(e) => {
                    guard.twse = None;
                    last_err = Some(e);
                }
            }
        }

        let tpex_fresh = guard
            .tpex
            .as_ref()
            .is_some_and(|(at, _)| at.elapsed() < CACHE_MAX_AGE);
        if !tpex_fresh {
            match self.fetch_json::<Vec<TpexRow>>(&self.tpex_url).await {
                Ok(rows) => {
                    let mut ex = ExchangeData::default();
                    for row in rows {
                        if let Ok(id) = AssetId::new("TPEX", row.code.trim()) {
                            ex.known.insert(id);
                        }
                        if let Some(snap) = parse_tpex_row(&row, fallback_ts) {
                            ex.quotes.insert(snap.asset.clone(), snap);
                        }
                    }
                    guard.tpex = Some((Instant::now(), ex));
                }
                Err(e) => {
                    guard.tpex = None;
                    if last_err.is_none() {
                        last_err = Some(e);
                    }
                }
            }
        }

        let mut data = MarketData::default();
        if let Some((_, twse)) = &guard.twse {
            data.twse_loaded = true;
            data.known.extend(twse.known.iter().cloned());
            data.quotes
                .extend(twse.quotes.iter().map(|(k, v)| (k.clone(), v.clone())));
        }
        if let Some((_, tpex)) = &guard.tpex {
            data.tpex_loaded = true;
            data.known.extend(tpex.known.iter().cloned());
            data.quotes
                .extend(tpex.quotes.iter().map(|(k, v)| (k.clone(), v.clone())));
        }

        if !data.twse_loaded && !data.tpex_loaded {
            return Err(last_err.unwrap_or_else(|| AdapterError::Network("fetch failed".into())));
        }

        Ok(Arc::new(data))
    }

    async fn fetch_json<T: for<'de> Deserialize<'de>>(&self, url: &str) -> Result<T, AdapterError> {
        let resp = self
            .http
            .get(url)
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

#[derive(Deserialize)]
struct TwseRow {
    #[serde(rename = "Date", default)]
    date: String,
    #[serde(rename = "Code")]
    code: String,
    #[serde(rename = "Name")]
    name: String,
    #[serde(rename = "ClosingPrice")]
    closing_price: String,
    #[serde(rename = "Change")]
    change: String,
    #[serde(rename = "TradeVolume", default)]
    trade_volume: String,
    #[serde(rename = "HighestPrice", default)]
    high: String,
    #[serde(rename = "LowestPrice", default)]
    low: String,
}

#[derive(Deserialize)]
struct TpexRow {
    #[serde(rename = "Date", default)]
    date: String,
    #[serde(rename = "SecuritiesCompanyCode")]
    code: String,
    #[serde(rename = "CompanyName")]
    name: String,
    #[serde(rename = "Close")]
    close: String,
    #[serde(rename = "Change")]
    change: String,
    #[serde(rename = "TradingShares", default)]
    trading_shares: String,
    #[serde(rename = "High", default)]
    high: String,
    #[serde(rename = "Low", default)]
    low: String,
}

/// Converts a ROC (Minguo) date string (`"1151216"` or `"115/12/16"`) into the
/// Taiwan stock market closing timestamp (`13:30:00+08:00`) in Unix ms.
fn parse_roc_close_ms(raw: &str) -> Option<i64> {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() < 6 || digits.len() > 7 {
        return None;
    }
    let split = digits.len() - 4;
    let roc_year: i64 = digits.get(..split)?.parse().ok()?;
    let month: i64 = digits.get(split..split + 2)?.parse().ok()?;
    let day: i64 = digits.get(split + 2..split + 4)?.parse().ok()?;
    if roc_year <= 0 || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let year = roc_year + 1911;
    let iso_date = format!("{year:04}-{month:02}-{day:02}");
    local_to_ms(&iso_date, "13:30:00", TAIPEI_UTC_OFFSET)
}

fn clean_number(s: &str) -> Option<String> {
    let trimmed = s.trim().replace(',', "");
    if trimmed.is_empty()
        || trimmed == "--"
        || trimmed == "---"
        || trimmed.starts_with('X')
        || trimmed.starts_with('x')
    {
        return None;
    }
    Some(trimmed.trim_start_matches('+').to_string())
}

struct RawRow<'a> {
    exchange: &'a str,
    code: &'a str,
    name: &'a str,
    close: &'a str,
    change: &'a str,
    volume: &'a str,
    high: &'a str,
    low: &'a str,
    roc_date: &'a str,
}

fn build_snapshot(raw: RawRow<'_>, fallback_ts: i64) -> Option<StockSnapshot> {
    let code = raw.code.trim();
    if code.is_empty() {
        return None;
    }
    let close_clean = clean_number(raw.close)?;
    let price = Decimal::from_str(&close_clean).ok()?.normalize();
    let close_f: f64 = close_clean.parse().ok()?;
    if close_f <= 0.0 {
        return None;
    }
    let change_f: f64 = clean_number(raw.change)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0.0);
    let prev_close = close_f - change_f;
    let change_pct = if prev_close > 0.0 {
        (change_f / prev_close) * 100.0
    } else {
        0.0
    };
    let volume = clean_number(raw.volume).and_then(|s| s.parse::<f64>().ok());
    let ts = parse_roc_close_ms(raw.roc_date).unwrap_or(fallback_ts);
    let asset = AssetId::new(raw.exchange, code).ok()?;
    let num = |s: &str| clean_number(s).and_then(|v| v.parse::<f64>().ok());
    let (day_high, day_low) = crate::day_range(num(raw.high), num(raw.low));
    Some(StockSnapshot {
        asset: asset.clone(),
        name: raw.name.trim().to_string(),
        quote: Quote {
            asset,
            price,
            change_pct,
            volume,
            ts,
            delayed: true,
            day_high,
            day_low,
            volume_delta: None,
            volume_is_ticks: false,
        },
    })
}

fn parse_twse_row(row: &TwseRow, fallback_ts: i64) -> Option<StockSnapshot> {
    build_snapshot(
        RawRow {
            exchange: "TWSE",
            code: &row.code,
            name: &row.name,
            close: &row.closing_price,
            change: &row.change,
            volume: &row.trade_volume,
            high: &row.high,
            low: &row.low,
            roc_date: &row.date,
        },
        fallback_ts,
    )
}

fn parse_tpex_row(row: &TpexRow, fallback_ts: i64) -> Option<StockSnapshot> {
    build_snapshot(
        RawRow {
            exchange: "TPEX",
            code: &row.code,
            name: &row.name,
            close: &row.close,
            change: &row.change,
            volume: &row.trading_shares,
            high: &row.high,
            low: &row.low,
            roc_date: &row.date,
        },
        fallback_ts,
    )
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn is_taiwan_index(asset: &AssetId) -> bool {
    asset.symbol().starts_with("IX")
}

#[async_trait]
impl ProviderAdapter for TwseOpenApi {
    fn id(&self) -> &'static str {
        "twse-openapi"
    }

    fn markets(&self) -> &[Market] {
        &[Market::TwStock]
    }

    fn exchanges(&self) -> &[&'static str] {
        &["TWSE", "TPEX"]
    }

    fn needs_key(&self) -> bool {
        false
    }

    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::PublicData,
            needs_brokerage_account: false,
            delayed: true,
            attribution: Some("TWSE / TPEx OpenAPI"),
            terms_url: "https://openapi.twse.com.tw/",
            verified_on: "2026-12-17",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(12),
            per_day: None,
            max_subscriptions: None,
        }
    }

    async fn test(&self, _key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        match self.client.snapshots().await {
            Ok(data) => Ok(ProviderTestResult::Ok {
                realtime: false,
                asset_count: Some(data.known.len() as u32),
                quota_left: None,
            }),
            Err(AdapterError::Network(_) | AdapterError::Rejected(_)) => {
                Ok(ProviderTestResult::Unreachable)
            }
            Err(e) => Err(e),
        }
    }

    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        let q = query.trim().to_ascii_uppercase();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let data = self.client.snapshots().await?;
        let mut hits: Vec<&StockSnapshot> = data
            .quotes
            .values()
            .filter(|s| s.asset.symbol().contains(&q) || s.name.to_ascii_uppercase().contains(&q))
            .collect();
        hits.sort_by(|a, b| {
            let a_exact = a.asset.symbol() == q;
            let b_exact = b.asset.symbol() == q;
            b_exact
                .cmp(&a_exact)
                .then_with(|| a.asset.symbol().cmp(b.asset.symbol()))
        });
        hits.truncate(20);
        Ok(hits
            .into_iter()
            .map(|s| AssetInfo {
                id: s.asset.clone(),
                name: s.name.clone(),
                market: Market::TwStock,
            })
            .collect())
    }

    async fn unknown_assets(&self, assets: &[AssetId]) -> Result<Vec<AssetId>, AdapterError> {
        let data = self.client.snapshots().await?;
        Ok(assets
            .iter()
            .filter(|a| {
                // Taiwan indices (e.g. TWSE:IX0001) are not in stock EOD files,
                // but are valid on Shioaji — never drop them from the watchlist.
                if is_taiwan_index(a) {
                    return false;
                }
                let exchange_loaded = match a.exchange() {
                    "TWSE" => data.twse_loaded,
                    "TPEX" => data.tpex_loaded,
                    _ => false,
                };
                exchange_loaded && !data.known.contains(*a)
            })
            .cloned()
            .collect())
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        for a in assets {
            if a.exchange() != "TWSE" && a.exchange() != "TPEX" {
                return Err(AdapterError::UnsupportedAsset(a.clone()));
            }
        }
        let (handle, mut cancel) = SubscriptionHandle::new();
        if assets.is_empty() {
            return Ok(handle);
        }

        // Return immediately without waiting for network (matches ProviderAdapter::subscribe contract).
        let client = Arc::clone(&self.client);
        let assets = assets.to_vec();
        let poll_interval = self.poll_interval;
        let retry_base = self.retry_base;
        tokio::spawn(async move {
            let mut retry_delay = retry_base;
            loop {
                let complete = match client.snapshots().await {
                    Ok(data) => {
                        for a in &assets {
                            if let Some(snap) = data.quotes.get(a) {
                                if tx.send(snap.quote.clone()).await.is_err() {
                                    return;
                                }
                            }
                        }
                        data.twse_loaded && data.tpex_loaded
                    }
                    Err(_) => false,
                };

                let wait = if complete {
                    retry_delay = retry_base;
                    poll_interval
                } else {
                    let d = retry_delay;
                    retry_delay = (retry_delay * 2).min(poll_interval);
                    d
                };

                tokio::select! {
                    _ = &mut cancel => return,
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
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn serve_json(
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
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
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

    #[test]
    fn parses_roc_date_to_taipei_market_close() {
        let expected = local_to_ms("2026-12-16", "13:30:00", 8).unwrap();
        assert_eq!(parse_roc_close_ms("1151216"), Some(expected));
        assert_eq!(parse_roc_close_ms("115/12/16"), Some(expected));
        assert_eq!(parse_roc_close_ms(""), None);
        assert_eq!(parse_roc_close_ms("1151399"), None);
    }

    #[test]
    fn parses_twse_and_tpex_rows_and_skips_placeholders() {
        let expected_ts = local_to_ms("2026-12-16", "13:30:00", 8).unwrap();
        let twse = TwseRow {
            date: "1151216".into(),
            code: "2330".into(),
            name: "台積電".into(),
            closing_price: "1,050.00".into(),
            change: "+50.00".into(),
            trade_volume: "32,100,000".into(),
            high: "1,060.00".into(),
            low: "1,010.00".into(),
        };
        let snap = parse_twse_row(&twse, 1000).unwrap();
        assert_eq!(snap.quote.day_high, Some(Decimal::from(1060)));
        assert_eq!(snap.quote.day_low, Some(Decimal::from(1010)));
        assert_eq!(snap.asset.to_string(), "TWSE:2330");
        assert_eq!(snap.quote.price, Decimal::from(1050));
        assert!((snap.quote.change_pct - 5.0).abs() < 1e-6);
        assert_eq!(snap.quote.ts, expected_ts);
        assert!(snap.quote.delayed);

        let placeholder = TwseRow {
            date: "1151216".into(),
            code: "9999".into(),
            name: "測試".into(),
            closing_price: "--".into(),
            change: "X0.00".into(),
            trade_volume: "0".into(),
            high: "--".into(),
            low: "--".into(),
        };
        assert!(parse_twse_row(&placeholder, 1000).is_none());
    }

    #[tokio::test]
    async fn fetches_twse_and_tpex_eod_from_local_mock_servers() {
        let (twse_url, h1) = serve_json(
            "200 OK",
            r#"[{"Date":"1151216","Code":"2330","Name":"台積電","ClosingPrice":"1050.00","Change":"+50.00","TradeVolume":"30000000"}]"#,
        )
        .await;
        let (tpex_url, h2) = serve_json(
            "200 OK",
            r#"[{"Date":"1151216","SecuritiesCompanyCode":"8069","CompanyName":"元太","Close":"280.00","Change":"-7.00","TradingShares":"5000000"}]"#,
        )
        .await;

        let expected_ts = local_to_ms("2026-12-16", "13:30:00", 8).unwrap();
        let adapter = TwseOpenApi::with_endpoints(twse_url, tpex_url, Duration::from_secs(60));
        let hits = adapter.search("2330").await.unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id.to_string(), "TWSE:2330");

        let (tx, mut rx) = tokio::sync::mpsc::channel(8);
        let handle = adapter
            .subscribe(
                &["TWSE:2330".parse().unwrap(), "TPEX:8069".parse().unwrap()],
                tx,
            )
            .await
            .unwrap();

        let q1 = tokio::time::timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        let q2 = tokio::time::timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(q1.asset.to_string(), "TWSE:2330");
        assert_eq!(q1.price, Decimal::from(1050));
        assert_eq!(q1.ts, expected_ts);
        assert_eq!(q2.asset.to_string(), "TPEX:8069");
        assert_eq!(q2.price, Decimal::from(280));
        assert_eq!(q2.ts, expected_ts);
        assert!(q2.delayed);
        drop(handle);
        h1.abort();
        h2.abort();
    }

    #[tokio::test]
    async fn unknown_assets_keeps_indices_untraded_stocks_and_failed_exchange() {
        // Case 1 & 2: indices (TWSE:IX0001) and listed-but-untraded stocks (TPEX:2235 with "--")
        // must NOT be marked unknown, while truly nonexistent codes ARE marked unknown.
        let (twse_url, h1) = serve_json(
            "200 OK",
            r#"[{"Date":"1151216","Code":"2330","Name":"台積電","ClosingPrice":"1050.00","Change":"+50.00","TradeVolume":"30000000"}]"#,
        )
        .await;
        let (tpex_url, h2) = serve_json(
            "200 OK",
            r#"[{"Date":"1151216","SecuritiesCompanyCode":"2235","CompanyName":"謚源","Close":"--","Change":"0.00","TradingShares":"0"}]"#,
        )
        .await;

        let adapter =
            TwseOpenApi::with_endpoints(twse_url.clone(), tpex_url, Duration::from_secs(60));
        let query = vec![
            "TWSE:2330".parse().unwrap(),
            "TWSE:IX0001".parse().unwrap(),
            "TPEX:IX0043".parse().unwrap(),
            "TPEX:2235".parse().unwrap(),
            "TWSE:999999".parse().unwrap(),
        ];
        let unknown = adapter.unknown_assets(&query).await.unwrap();
        assert_eq!(unknown, vec!["TWSE:999999".parse::<AssetId>().unwrap()]);

        // Case 3: when TPEx fails to download (HTTP 500), TPEX assets must NOT be marked unknown.
        let (tpex_fail_url, h3) = serve_json("500 Internal Server Error", "error").await;
        let adapter_tpex_down =
            TwseOpenApi::with_endpoints(twse_url, tpex_fail_url, Duration::from_secs(60));
        let query2 = vec![
            "TWSE:2330".parse().unwrap(),
            "TPEX:8069".parse().unwrap(),
            "TWSE:999999".parse().unwrap(),
        ];
        let unknown2 = adapter_tpex_down.unknown_assets(&query2).await.unwrap();
        assert_eq!(unknown2, vec!["TWSE:999999".parse::<AssetId>().unwrap()]);

        h1.abort();
        h2.abort();
        h3.abort();
    }

    #[tokio::test]
    async fn falls_back_from_uninstalled_shioaji_to_twse_openapi_eod() {
        let (twse_url, h1) = serve_json(
            "200 OK",
            r#"[{"Date":"1151216","Code":"2330","Name":"台積電","ClosingPrice":"1050.00","Change":"+50.00","TradeVolume":"30000000"}]"#,
        )
        .await;
        let (tpex_url, h2) = serve_json(
            "200 OK",
            r#"[{"Date":"1151216","SecuritiesCompanyCode":"8069","CompanyName":"元太","Close":"280.00","Change":"-7.00","TradingShares":"5000000"}]"#,
        )
        .await;

        let empty_dir =
            std::env::temp_dir().join(format!("tickerscape-twse-fallback-{}", std::process::id()));
        let service = Arc::new(crate::shioaji_service::Service::new(empty_dir));
        let shioaji = Arc::new(crate::shioaji::Shioaji::new("http://127.0.0.1:1", service));
        // Saved key but service not installed -> Shioaji returns ServiceNotInstalled,
        // and DataHub (#55) automatically falls back to TwseOpenApi EOD.
        shioaji.set_key(Some(Secret::new("demo_key:demo_secret")));

        let twse = Arc::new(TwseOpenApi::with_endpoints(
            twse_url,
            tpex_url,
            Duration::from_secs(60),
        ));

        let mut hub = tickerscape_hub::DataHub::new();
        hub.register(shioaji);
        hub.register(twse);

        let mut quotes = hub.quotes();
        let errors = hub
            .set_watchlist(&["TWSE:2330".parse().unwrap(), "TPEX:8069".parse().unwrap()])
            .await;
        assert!(errors.is_empty(), "unexpected watch errors: {errors:?}");

        let q1 = tokio::time::timeout(Duration::from_secs(3), quotes.recv())
            .await
            .unwrap()
            .unwrap();
        let q2 = tokio::time::timeout(Duration::from_secs(3), quotes.recv())
            .await
            .unwrap()
            .unwrap();
        let ids: HashSet<String> = [q1.asset.to_string(), q2.asset.to_string()]
            .into_iter()
            .collect();
        assert!(ids.contains("TWSE:2330"));
        assert!(ids.contains("TPEX:8069"));
        assert!(q1.delayed && q2.delayed);

        h1.abort();
        h2.abort();
    }

    #[tokio::test]
    async fn retries_quickly_after_failure_without_refetching_cached_exchange() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        // TWSE succeeds immediately on attempt 1; count hits to ensure it is NOT re-fetched on retry.
        let twse_hits = Arc::new(AtomicUsize::new(0));
        let twse_hits_srv = Arc::clone(&twse_hits);
        let twse_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let twse_addr = twse_listener.local_addr().unwrap();
        let h1 = tokio::spawn(async move {
            let body = r#"[{"Date":"1151216","Code":"2330","Name":"台積電","ClosingPrice":"1050.00","Change":"+50.00","TradeVolume":"30000000"}]"#;
            while let Ok((mut sock, _)) = twse_listener.accept().await {
                let hits = Arc::clone(&twse_hits_srv);
                tokio::spawn(async move {
                    let mut req = Vec::with_capacity(1024);
                    let mut buf = [0u8; 1024];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => req.extend_from_slice(&buf[..n]),
                        }
                    }
                    hits.fetch_add(1, Ordering::SeqCst);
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

        // TPEx fails with HTTP 500 on attempt 1, then succeeds on attempt 2.
        let tpex_hits = Arc::new(AtomicUsize::new(0));
        let tpex_hits_srv = Arc::clone(&tpex_hits);
        let tpex_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let tpex_addr = tpex_listener.local_addr().unwrap();
        let h2 = tokio::spawn(async move {
            let ok_body = r#"[{"Date":"1151216","SecuritiesCompanyCode":"8069","CompanyName":"元太","Close":"280.00","Change":"-7.00","TradingShares":"5000000"}]"#;
            while let Ok((mut sock, _)) = tpex_listener.accept().await {
                let hits = Arc::clone(&tpex_hits_srv);
                tokio::spawn(async move {
                    let mut req = Vec::with_capacity(1024);
                    let mut buf = [0u8; 1024];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut buf).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => req.extend_from_slice(&buf[..n]),
                        }
                    }
                    let attempt = hits.fetch_add(1, Ordering::SeqCst);
                    let (status, body) = if attempt == 0 {
                        ("500 Internal Server Error", "temporary outage")
                    } else {
                        ("200 OK", ok_body)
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

        // Poll interval is 30 minutes, retry base is 30ms -> retry must succeed well under 1s.
        let adapter = TwseOpenApi::with_timings(
            format!("http://{twse_addr}"),
            format!("http://{tpex_addr}"),
            POLL_INTERVAL,
            Duration::from_millis(30),
        );
        let (tx, mut rx) = tokio::sync::mpsc::channel(16);
        let handle = adapter
            .subscribe(
                &["TWSE:2330".parse().unwrap(), "TPEX:8069".parse().unwrap()],
                tx,
            )
            .await
            .unwrap();

        let mut seen = HashSet::new();
        let deadline = Instant::now() + Duration::from_secs(2);
        while seen.len() < 2 {
            let q = tokio::time::timeout_at(deadline, rx.recv())
                .await
                .unwrap()
                .unwrap();
            seen.insert(q.asset.to_string());
        }
        assert!(seen.contains("TWSE:2330"));
        assert!(seen.contains("TPEX:8069"));
        // TWSE succeeded on attempt 1 and was served from cache during TPEx retry.
        assert_eq!(twse_hits.load(Ordering::SeqCst), 1);
        assert_eq!(tpex_hits.load(Ordering::SeqCst), 2);

        drop(handle);
        h1.abort();
        h2.abort();
    }
}
