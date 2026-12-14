//! gold-api.com spot metals (tier A: terms §9 allow commercial use; no key).
//!
//! Asset ids are `SPOT:<metal><currency>`, e.g. `SPOT:XAUUSD`, `SPOT:XAGTWD`.
//! The free `/price` endpoint updates every 30 s and has no previous close, so
//! `change_pct` is measured from the first price seen in the current UTC day.
//! That reference resets when the app restarts; the hub's history cache (W02)
//! will replace it with the real previous close.

use async_trait::async_trait;
use rust_decimal::prelude::FromPrimitive;
use rust_decimal::Decimal;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::time::Duration;
use tickerscape_hub::RateLimiter;
use tickerscape_provider::*;

const BASE: &str = "https://api.gold-api.com";
const EXCHANGE: &str = "SPOT";
/// Terms: cache /price for 30 seconds; never several requests per second.
const POLL_EVERY: Duration = Duration::from_secs(30);
const DAY_MS: i64 = 86_400_000;

/// Metals in scope (decision 0005: precious metals).
const METALS: [(&str, &str); 4] = [
    ("XAU", "Gold"),
    ("XAG", "Silver"),
    ("XPT", "Platinum"),
    ("XPD", "Palladium"),
];

pub struct GoldApi {
    http: reqwest::Client,
    limiter: std::sync::Arc<RateLimiter>,
}

impl Default for GoldApi {
    fn default() -> Self {
        Self::new()
    }
}

impl GoldApi {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .user_agent(concat!("Tickerscape/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_default();
        Self {
            http,
            // Well under the stated 6 per second.
            limiter: std::sync::Arc::new(RateLimiter::per_minute(60, 2)),
        }
    }
}

/// Splits `XAUUSD` into (`XAU`, `USD`) if the metal is supported.
fn split_symbol(symbol: &str) -> Option<(&str, &str)> {
    if symbol.len() != 6 {
        return None;
    }
    let (metal, ccy) = symbol.split_at(3);
    METALS
        .iter()
        .any(|(m, _)| *m == metal)
        .then_some((metal, ccy))
        .filter(|(_, c)| c.bytes().all(|b| b.is_ascii_uppercase()))
}

#[derive(Deserialize)]
struct PriceResponse {
    price: f64,
    #[serde(rename = "updatedAt")]
    updated_at: String,
}

/// Parses a `/price` response into (price, timestamp ms).
pub fn parse_price(text: &str) -> Option<(Decimal, i64)> {
    let r: PriceResponse = serde_json::from_str(text).ok()?;
    let price = Decimal::from_f64(r.price)?.round_dp(6);
    if price <= Decimal::ZERO {
        return None;
    }
    Some((price, parse_utc(&r.updated_at)?))
}

/// `YYYY-MM-DDTHH:MM:SSZ` → Unix ms.
fn parse_utc(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[10] != b'T' || !s.ends_with('Z') {
        return None;
    }
    let n = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, m, d) = (n(0..4)?, n(5..7)?, n(8..10)?);
    let (hh, mm, ss) = (n(11..13)?, n(14..16)?, n(17..19)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || hh > 23 || mm > 59 || ss > 60 {
        return None;
    }
    // Days from civil date (Howard Hinnant's algorithm).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 24 + hh) * 60 + mm) * 60_000 + ss * 1_000)
}

/// Daily reference price per asset: first price seen in each UTC day.
#[derive(Default)]
struct DayRef(BTreeMap<AssetId, (i64, f64)>);

impl DayRef {
    fn change_pct(&mut self, asset: &AssetId, ts: i64, price: f64) -> f64 {
        let day = ts.div_euclid(DAY_MS);
        let entry = self.0.entry(asset.clone()).or_insert((day, price));
        if entry.0 != day {
            *entry = (day, price);
        }
        if entry.1 > 0.0 {
            (price / entry.1 - 1.0) * 100.0
        } else {
            0.0
        }
    }
}

async fn fetch(
    http: &reqwest::Client,
    limiter: &RateLimiter,
    metal: &str,
    ccy: &str,
) -> Result<String, AdapterError> {
    limiter.acquire().await;
    let resp = http
        .get(format!("{BASE}/price/{metal}/{ccy}"))
        .send()
        .await
        .map_err(|e| AdapterError::Network(e.to_string()))?;
    if resp.status().as_u16() == 429 {
        return Err(AdapterError::RateLimited);
    }
    if !resp.status().is_success() {
        return Err(AdapterError::Rejected(resp.status().to_string()));
    }
    resp.text()
        .await
        .map_err(|e| AdapterError::Network(e.to_string()))
}

#[async_trait]
impl ProviderAdapter for GoldApi {
    fn id(&self) -> &'static str {
        "gold-api"
    }

    fn markets(&self) -> &[Market] {
        &[Market::PreciousMetal]
    }

    fn exchanges(&self) -> &[&'static str] {
        &[EXCHANGE]
    }

    fn needs_key(&self) -> bool {
        false
    }

    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::ExplicitlyAllowed,
            needs_brokerage_account: false,
            delayed: false,
            attribution: None,
            terms_url: "https://gold-api.com/terms",
            verified_on: "2026-12-14",
        }
    }

    fn rate_limit(&self) -> RateLimit {
        RateLimit {
            per_minute: Some(60),
            per_day: None,
            max_subscriptions: None,
        }
    }

    async fn test(&self, _key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        match fetch(&self.http, &self.limiter, "XAU", "USD").await {
            Ok(text) if parse_price(&text).is_some() => Ok(ProviderTestResult::Ok {
                realtime: true,
                asset_count: Some(METALS.len() as u32),
                quota_left: None,
            }),
            Ok(_) => Err(AdapterError::Parse("unexpected /price response".into())),
            Err(AdapterError::Network(_)) => Ok(ProviderTestResult::Unreachable),
            Err(e) => Err(e),
        }
    }

    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError> {
        let q = query.trim().to_ascii_uppercase();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        Ok(METALS
            .iter()
            .filter(|(sym, name)| sym.contains(&q) || name.to_ascii_uppercase().contains(&q))
            .filter_map(|(sym, name)| {
                Some(AssetInfo {
                    id: AssetId::new(EXCHANGE, &format!("{sym}USD")).ok()?,
                    name: format!("{name} (USD/oz)"),
                    market: Market::PreciousMetal,
                })
            })
            .collect())
    }

    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError> {
        let mut targets = Vec::new();
        for a in assets {
            match (a.exchange() == EXCHANGE)
                .then(|| split_symbol(a.symbol()))
                .flatten()
            {
                Some((m, c)) => targets.push((a.clone(), m.to_string(), c.to_string())),
                None => return Err(AdapterError::UnsupportedAsset(a.clone())),
            }
        }
        let (handle, mut cancel) = SubscriptionHandle::new();
        let http = self.http.clone();
        let limiter = self.limiter.clone();
        tokio::spawn(async move {
            let mut day_ref = DayRef::default();
            loop {
                for (asset, metal, ccy) in &targets {
                    let text = tokio::select! {
                        _ = &mut cancel => return,
                        r = fetch(&http, &limiter, metal, ccy) => r,
                    };
                    let Some((price, ts)) = text.ok().as_deref().and_then(parse_price) else {
                        continue;
                    };
                    let p = price.try_into().unwrap_or(0.0);
                    let q = Quote {
                        asset: asset.clone(),
                        price,
                        change_pct: day_ref.change_pct(asset, ts, p),
                        volume: None,
                        ts,
                        delayed: false,
                    };
                    if tx.send(q).await.is_err() {
                        return;
                    }
                }
                tokio::select! {
                    _ = &mut cancel => return,
                    _ = tokio::time::sleep(POLL_EVERY) => {}
                }
            }
        });
        Ok(handle)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_recorded_price() {
        let text = include_str!("../tests/fixtures/gold_api/price_xau.json");
        let (price, ts) = parse_price(text).unwrap();
        assert_eq!(price.to_string(), "3659.429932");
        assert_eq!(ts, 1_797_268_741_000); // 2026-12-14T17:19:01Z
        assert!(parse_price(r#"{"error":"x"}"#).is_none());
    }

    #[test]
    fn parses_utc_timestamps() {
        assert_eq!(parse_utc("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_utc("2000-03-01T00:00:00Z"), Some(951_868_800_000));
        assert_eq!(parse_utc("2026-13-01T00:00:00Z"), None);
        assert_eq!(parse_utc("2026-12-14 17:19:01"), None);
    }

    #[test]
    fn symbols_and_day_reference() {
        assert_eq!(split_symbol("XAUUSD"), Some(("XAU", "USD")));
        assert_eq!(split_symbol("XAGTWD"), Some(("XAG", "TWD")));
        assert_eq!(split_symbol("HGUSD"), None);
        assert_eq!(split_symbol("BTCUSD"), None);

        let a: AssetId = "SPOT:XAUUSD".parse().unwrap();
        let mut r = DayRef::default();
        assert_eq!(r.change_pct(&a, 1_000, 100.0), 0.0);
        assert!((r.change_pct(&a, 2_000, 101.0) - 1.0).abs() < 1e-9);
        // Next UTC day: new reference.
        assert_eq!(r.change_pct(&a, DAY_MS + 1, 105.0), 0.0);
    }

    #[tokio::test]
    async fn search_is_local() {
        let hits = GoldApi::new().search("gold").await.unwrap();
        assert_eq!(hits[0].id.to_string(), "SPOT:XAUUSD");
        assert!(GoldApi::new().search("btc").await.unwrap().is_empty());
    }

    /// Talks to the real service; run with `--ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_quote() {
        let g = GoldApi::new();
        assert!(matches!(
            g.test(None).await,
            Ok(ProviderTestResult::Ok { .. })
        ));
        let (tx, mut rx) = tokio::sync::mpsc::channel(4);
        let _h = g
            .subscribe(&["SPOT:XAUUSD".parse().unwrap()], tx)
            .await
            .unwrap();
        let q = tokio::time::timeout(Duration::from_secs(20), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert!(q.price > Decimal::from(100));
    }
}
