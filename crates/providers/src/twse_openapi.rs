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

const DEFAULT_TWSE_URL: &str = "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL";
const DEFAULT_TPEX_URL: &str = "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes";
const CACHE_MAX_AGE: Duration = Duration::from_secs(300);
const POLL_INTERVAL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone)]
pub struct StockSnapshot {
    pub asset: AssetId,
    pub name: String,
    pub quote: Quote,
}

type SnapshotMap = Arc<HashMap<AssetId, StockSnapshot>>;

pub struct TwseOpenApi {
    twse_url: String,
    tpex_url: String,
    http: reqwest::Client,
    cache: Mutex<Option<(Instant, SnapshotMap)>>,
    poll_interval: Duration,
}

impl Default for TwseOpenApi {
    fn default() -> Self {
        Self::new()
    }
}

impl TwseOpenApi {
    pub fn new() -> Self {
        Self::with_endpoints(DEFAULT_TWSE_URL, DEFAULT_TPEX_URL, POLL_INTERVAL)
    }

    pub fn with_endpoints(
        twse_url: impl Into<String>,
        tpex_url: impl Into<String>,
        poll_interval: Duration,
    ) -> Self {
        let twse_url = twse_url.into();
        let tpex_url = tpex_url.into();
        let mut builder = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")));
        if twse_url.starts_with("http://127.0.0.1") || twse_url.starts_with("http://localhost") {
            builder = builder.no_proxy();
        }
        let http = builder.build().unwrap_or_default();
        Self {
            twse_url,
            tpex_url,
            http,
            cache: Mutex::new(None),
            poll_interval,
        }
    }

    async fn snapshots(&self) -> Result<SnapshotMap, AdapterError> {
        let mut guard = self.cache.lock().await;
        if let Some((at, map)) = guard.as_ref() {
            if at.elapsed() < CACHE_MAX_AGE {
                return Ok(map.clone());
            }
        }
        let now = now_ms();
        let mut map = HashMap::new();
        let twse_rows: Vec<TwseRow> = self.fetch_json(&self.twse_url).await?;
        for row in twse_rows {
            if let Some(snap) = parse_twse_row(&row, now) {
                map.insert(snap.asset.clone(), snap);
            }
        }
        // TPEx is fetched best-effort when TWSE succeeds so one endpoint hiccup
        // does not drop all TWSE quotes.
        if let Ok(tpex_rows) = self.fetch_json::<Vec<TpexRow>>(&self.tpex_url).await {
            for row in tpex_rows {
                if let Some(snap) = parse_tpex_row(&row, now) {
                    map.insert(snap.asset.clone(), snap);
                }
            }
        }
        let arc = Arc::new(map);
        *guard = Some((Instant::now(), arc.clone()));
        Ok(arc)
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
}

#[derive(Deserialize)]
struct TpexRow {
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
}

fn clean_number(s: &str) -> Option<String> {
    let trimmed = s.trim().replace(',', "");
    if trimmed.is_empty() || trimmed == "--" || trimmed == "---" || trimmed.starts_with('X') {
        return None;
    }
    Some(trimmed)
}

fn build_snapshot(
    exchange: &str,
    code: &str,
    name: &str,
    close_raw: &str,
    change_raw: &str,
    volume_raw: &str,
    ts: i64,
) -> Option<StockSnapshot> {
    let code = code.trim();
    if code.is_empty() {
        return None;
    }
    let asset = AssetId::new(exchange, code).ok()?;
    let close_clean = clean_number(close_raw)?;
    let price = Decimal::from_str(&close_clean).ok()?.normalize();
    let close_f: f64 = close_clean.parse().ok()?;
    if close_f <= 0.0 {
        return None;
    }
    let change_f: f64 = clean_number(change_raw)
        .and_then(|c| c.parse().ok())
        .unwrap_or(0.0);
    let prev_close = close_f - change_f;
    let change_pct = if prev_close > 0.0 {
        (change_f / prev_close) * 100.0
    } else {
        0.0
    };
    let volume = clean_number(volume_raw).and_then(|v| v.parse().ok());
    Some(StockSnapshot {
        asset: asset.clone(),
        name: name.trim().to_string(),
        quote: Quote {
            asset,
            price,
            change_pct,
            volume,
            ts,
            delayed: true,
        },
    })
}

fn parse_twse_row(row: &TwseRow, ts: i64) -> Option<StockSnapshot> {
    build_snapshot(
        "TWSE",
        &row.code,
        &row.name,
        &row.closing_price,
        &row.change,
        &row.trade_volume,
        ts,
    )
}

fn parse_tpex_row(row: &TpexRow, ts: i64) -> Option<StockSnapshot> {
    build_snapshot(
        "TPEX",
        &row.code,
        &row.name,
        &row.close,
        &row.change,
        &row.trading_shares,
        ts,
    )
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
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
            verified_on: "2026-12-15",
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
        match self.snapshots().await {
            Ok(map) => Ok(ProviderTestResult::Ok {
                realtime: false,
                asset_count: Some(map.len() as u32),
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
        let map = self.snapshots().await?;
        let mut hits: Vec<&StockSnapshot> = map
            .values()
            .filter(|s| s.asset.symbol().contains(&q) || s.name.to_ascii_uppercase().contains(&q))
            .collect();
        hits.sort_by_key(|s| (s.asset.symbol() != q, s.asset.symbol()));
        Ok(hits
            .into_iter()
            .take(20)
            .map(|s| AssetInfo {
                id: s.asset.clone(),
                name: s.name.clone(),
                market: Market::TwStock,
            })
            .collect())
    }

    async fn unknown_assets(&self, assets: &[AssetId]) -> Result<Vec<AssetId>, AdapterError> {
        let map = self.snapshots().await?;
        let known: HashSet<&AssetId> = map.keys().collect();
        Ok(assets
            .iter()
            .filter(|a| matches!(a.exchange(), "TWSE" | "TPEX") && !known.contains(*a))
            .cloned()
            .collect())
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        for a in assets {
            if !matches!(a.exchange(), "TWSE" | "TPEX") {
                return Err(AdapterError::UnsupportedAsset(a.clone()));
            }
        }
        let (handle, mut cancel) = SubscriptionHandle::new();
        if assets.is_empty() {
            return Ok(handle);
        }

        // Prime initial snapshot synchronously so callers get immediate feedback on errors.
        let initial = self.snapshots().await?;
        let assets = assets.to_vec();
        let twse_url = self.twse_url.clone();
        let tpex_url = self.tpex_url.clone();
        let http = self.http.clone();
        let poll_interval = self.poll_interval;

        tokio::spawn(async move {
            for a in &assets {
                if let Some(snap) = initial.get(a) {
                    if tx.send(snap.quote.clone()).await.is_err() {
                        return;
                    }
                }
            }
            let mut ticker = tokio::time::interval(poll_interval);
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            ticker.tick().await; // skip immediate tick
            loop {
                tokio::select! {
                    _ = &mut cancel => return,
                    _ = ticker.tick() => {
                        let ts = now_ms();
                        let mut fresh = HashMap::new();
                        if let Ok(resp) = http.get(&twse_url).send().await {
                            if let Ok(rows) = resp.json::<Vec<TwseRow>>().await {
                                for r in rows {
                                    if let Some(s) = parse_twse_row(&r, ts) {
                                        fresh.insert(s.asset.clone(), s);
                                    }
                                }
                            }
                        }
                        if let Ok(resp) = http.get(&tpex_url).send().await {
                            if let Ok(rows) = resp.json::<Vec<TpexRow>>().await {
                                for r in rows {
                                    if let Some(s) = parse_tpex_row(&r, ts) {
                                        fresh.insert(s.asset.clone(), s);
                                    }
                                }
                            }
                        }
                        for a in &assets {
                            if let Some(snap) = fresh.get(a) {
                                if tx.send(snap.quote.clone()).await.is_err() {
                                    return;
                                }
                            }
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

    async fn serve_once(body: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            if let Ok((mut sock, _)) = listener.accept().await {
                let mut buf = [0u8; 1024];
                let _ = sock.read(&mut buf).await;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = sock.write_all(resp.as_bytes()).await;
                let _ = sock.flush().await;
                let _ = sock.shutdown().await;
            }
        });
        format!("http://{addr}")
    }

    #[test]
    fn parses_twse_and_tpex_rows_and_skips_placeholders() {
        let twse = TwseRow {
            code: "2330".into(),
            name: "台積電".into(),
            closing_price: "1,050.00".into(),
            change: "+50.00".into(),
            trade_volume: "32,100,000".into(),
        };
        let snap = parse_twse_row(&twse, 1000).unwrap();
        assert_eq!(snap.asset.to_string(), "TWSE:2330");
        assert_eq!(snap.quote.price, Decimal::from(1050));
        assert!((snap.quote.change_pct - 5.0).abs() < 1e-6);
        assert!(snap.quote.delayed);

        let placeholder = TwseRow {
            code: "9999".into(),
            name: "測試".into(),
            closing_price: "--".into(),
            change: "X0.00".into(),
            trade_volume: "0".into(),
        };
        assert!(parse_twse_row(&placeholder, 1000).is_none());
    }

    #[tokio::test]
    async fn fetches_twse_and_tpex_eod_from_local_mock_servers() {
        let twse_url = serve_once(
            r#"[{"Code":"2330","Name":"台積電","ClosingPrice":"1050.00","Change":"+50.00","TradeVolume":"30000000"}]"#,
        )
        .await;
        let tpex_url = serve_once(
            r#"[{"SecuritiesCompanyCode":"8069","CompanyName":"元太","Close":"280.00","Change":"-7.00","TradingShares":"5000000"}]"#,
        )
        .await;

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

        let q1 = rx.recv().await.unwrap();
        let q2 = rx.recv().await.unwrap();
        assert_eq!(q1.asset.to_string(), "TWSE:2330");
        assert_eq!(q1.price, Decimal::from(1050));
        assert_eq!(q2.asset.to_string(), "TPEX:8069");
        assert_eq!(q2.price, Decimal::from(280));
        assert!(q2.delayed);
        drop(handle);
    }
}
