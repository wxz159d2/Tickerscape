//! SinoPac Shioaji through the official CLI's local HTTP service (tier C).
//!
//! The user runs `shioaji server start` with their own market-data key; this
//! adapter only talks to that local service, never to SinoPac directly, and
//! holds no key. The service also exposes order and account endpoints, so
//! every request goes through [`Shioaji::call`], which allows market-data
//! paths only.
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
use std::time::Duration;
use tickerscape_hub::Backoff;
use tickerscape_provider::*;

use crate::sse::SseParser;
use crate::time::local_to_ms;

/// Always the IPv4 loopback: `localhost` may resolve to `::1`, where another
/// program (often uTorrent) can be listening on the same port.
pub const DEFAULT_BASE: &str = "http://127.0.0.1:8080";
const SERVER_NAME: &str = "Shioaji API Server";
/// Per connection (docs/data-sources.md).
const MAX_SUBSCRIPTIONS: u32 = 200;
const TAIPEI_UTC_OFFSET: i64 = 8;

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

pub struct Shioaji {
    base: String,
    http: reqwest::Client,
}

impl Shioaji {
    pub fn new(base: &str) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(3))
            // The service is local: never route it through a system proxy.
            .no_proxy()
            .build()
            .unwrap_or_default();
        Self {
            base: base.trim_end_matches('/').to_string(),
            http,
        }
    }

    fn call(&self, method: &str, path: &str) -> Result<reqwest::RequestBuilder, AdapterError> {
        if !allowed(method, path) {
            return Err(AdapterError::Rejected(format!(
                "{method} {path} is not allowed"
            )));
        }
        let url = format!("{}{path}", self.base);
        Ok(match method {
            "POST" => self.http.post(url),
            _ => self.http.get(url),
        })
    }

    async fn json(&self, req: reqwest::RequestBuilder) -> Result<Value, AdapterError> {
        let resp = req
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(|e| AdapterError::Network(e.to_string()))?;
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
            Some(Quote {
                asset: asset_id(&s.exchange, &s.code)?,
                price,
                change_pct: pct(s.close, s.close - s.change_price),
                volume: Some(s.total_volume),
                ts: local_to_ms(date, time, TAIPEI_UTC_OFFSET)?,
                delayed: false,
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
}

/// Parses one SSE event. `exchanges` maps a stock code to its asset id,
/// because stock ticks carry no exchange field. Trial matching before the
/// open (`simtrade`) is skipped.
pub fn parse_event(event: &str, data: &str, exchanges: &HashMap<String, AssetId>) -> Option<Quote> {
    match event {
        "tick_stk" => {
            let t: TickStk = serde_json::from_str(data).ok()?;
            if t.simtrade {
                return None;
            }
            let price = Decimal::from_str(&t.close).ok()?.normalize();
            let close: f64 = t.close.parse().ok()?;
            let chg: f64 = t.price_chg.parse().ok()?;
            Some(Quote {
                asset: exchanges.get(&t.code)?.clone(),
                price,
                change_pct: pct(close, close - chg),
                volume: Some(t.total_volume),
                ts: local_to_ms(&t.date, &t.time, TAIPEI_UTC_OFFSET)?,
                delayed: false,
            })
        }
        "quote_idx" => {
            let q: QuoteIdx = serde_json::from_str(data).ok()?;
            let price = Decimal::from_str(&q.close).ok()?.normalize();
            Some(Quote {
                asset: asset_id(&q.exchange, &q.code)?,
                price,
                change_pct: pct(q.close.parse().ok()?, q.reference.parse().ok()?),
                volume: Some(q.vol_sum),
                ts: local_to_ms(&q.date, &q.time, TAIPEI_UTC_OFFSET)?,
                delayed: false,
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

    /// The key lives in the user's local Shioaji service, not in Tickerscape.
    fn needs_key(&self) -> bool {
        false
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

    async fn test(&self, _key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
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

    /// Looks up an exact code (no name search in the service; name search
    /// comes from the exchange OpenAPI lists).
    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        let code = query.trim().to_ascii_uppercase();
        if code.is_empty() || !code.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Ok(Vec::new());
        }
        let path = format!("/api/v1/data/contracts/{code}/info");
        let info = match self.json(self.call("GET", &path)?).await {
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
        let me = Shioaji {
            base: self.base.clone(),
            http: self.http.clone(),
        };
        let assets = assets.to_vec();
        tokio::spawn(async move {
            let mut backoff = Backoff::default();
            loop {
                let session = me.run_session(&assets, &tx, &mut backoff);
                let keep_going = tokio::select! {
                    _ = &mut cancel => { me.unsubscribe_all(&assets).await; return }
                    k = session => k,
                };
                if !keep_going {
                    me.unsubscribe_all(&assets).await;
                    return;
                }
                let delay = backoff.next_delay();
                tracing::info!("shioaji stream reconnecting in {delay:?}");
                tokio::select! {
                    _ = &mut cancel => { me.unsubscribe_all(&assets).await; return }
                    _ = tokio::time::sleep(delay) => {}
                }
            }
        });
        Ok(handle)
    }
}

impl Shioaji {
    /// Snapshot, subscribe, then read the SSE stream until it ends.
    /// Returns false when the quote receiver is gone.
    async fn run_session(
        &self,
        assets: &[AssetId],
        tx: &QuoteSender,
        backoff: &mut Backoff,
    ) -> bool {
        match self.snapshots(assets).await {
            Ok(quotes) => {
                for q in quotes {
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
            Ok(r) => r.send().await,
            Err(_) => return true,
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
        while let Some(chunk) = stream.next().await {
            let Ok(chunk) = chunk else { return true };
            for ev in parser.push(&chunk) {
                if ev.event == "heartbeat" {
                    backoff.reset();
                    continue;
                }
                if let Some(q) = parse_event(&ev.event, &ev.data, &codes) {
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
                let _ = self.json(req.json(&body)).await;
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
        let s = Shioaji::new(DEFAULT_BASE);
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
                Shioaji::new(&base).test(None).await.unwrap(),
                ProviderTestResult::ServiceNotLoggedIn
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
        // 14:30 Taipei = 06:30 UTC.
        assert_eq!(q[0].ts, local_to_ms("2026-12-15", "06:30:00", 0).unwrap());
        assert_eq!(q[1].asset, id("TWSE:IX0001"));
        assert!((q[1].change_pct + 2.5).abs() < 0.01);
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
        // Heartbeat ignored, trial-matching tick skipped.
        assert_eq!(quotes.len(), 2);
        assert_eq!(quotes[0].price.to_string(), "2010");
        assert!((quotes[0].change_pct - (2010.0 / 2050.0 - 1.0) * 100.0).abs() < 1e-9);
        assert_eq!(
            quotes[0].ts,
            local_to_ms("2026-12-15", "01:30:01.25", 0).unwrap()
        );
        assert_eq!(quotes[1].asset, id("TWSE:IX0001"));
        assert!((quotes[1].change_pct - (36102.06 / 37028.17 - 1.0) * 100.0).abs() < 1e-9);
    }

    /// Needs a running, logged-in local Shioaji service:
    /// `cargo test -p tickerscape-providers shioaji -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_local_service() {
        let s = Shioaji::new(DEFAULT_BASE);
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
