//! Types shared by the data hub and every provider adapter.
//!
//! Source of truth: `docs/contracts/provider-adapter.md` (draft v0).
//! Licensing values must match `docs/data-sources.md`.

mod asset;
mod calendar;
mod secret;

pub use asset::{AssetId, AssetIdError};
pub use calendar::{
    is_market_closed, market_session, MarketSession, SessionInfo, HOLIDAY_YEARS_COVERED,
};
pub use secret::Secret;

use async_trait::async_trait;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

/// The seven launch markets (decision 0005).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Market {
    Crypto,
    UsStock,
    PreciousMetal,
    Fx,
    CrudeOil,
    GlobalIndex,
    TwStock,
}

/// Licensing tier. "Unsupported" sources never get an adapter, so it has no variant.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum LicenseTier {
    /// A: terms explicitly allow use in third-party software.
    #[serde(rename = "A")]
    ExplicitlyAllowed,
    /// B: public market data, no account or key.
    #[serde(rename = "B")]
    PublicData,
    /// C: personal use only, not confirmed in writing.
    #[serde(rename = "C")]
    PersonalUse,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseInfo {
    pub tier: LicenseTier,
    pub needs_brokerage_account: bool,
    pub delayed: bool,
    pub attribution: Option<&'static str>,
    pub terms_url: &'static str,
    pub verified_on: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimit {
    pub per_minute: Option<u32>,
    pub per_day: Option<u32>,
    /// Maximum concurrent streaming subscriptions, if the provider caps them.
    pub max_subscriptions: Option<u32>,
}

/// What the settings UI shows for each provider (`list_providers`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInfo {
    pub id: &'static str,
    pub markets: Vec<Market>,
    pub needs_key: bool,
    /// Whether the key comes with a secret, entered in a second field.
    pub needs_secret: bool,
    /// Whether a key is saved. The key itself never reaches the UI.
    pub has_key: bool,
    pub license: LicenseInfo,
    pub rate_limit: RateLimit,
    /// Tutorial page id in the UI.
    pub guide_id: &'static str,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Quote {
    pub asset: AssetId,
    pub price: Decimal,
    /// Versus the previous session close, in percent.
    pub change_pct: f64,
    pub volume: Option<f64>,
    /// Unix time in milliseconds.
    pub ts: i64,
    pub delayed: bool,
    /// Session high and low so far, when the source sends them (decision 0022).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub day_high: Option<Decimal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub day_low: Option<Decimal>,
    /// Volume traded since this adapter's previous quote for the asset, in the
    /// source's units (decision 0023). `None` when unknown. Signals use this,
    /// never `volume`, whose meaning differs between sources.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub volume_delta: Option<f64>,
    /// `volume_delta` counts price updates, not traded volume (FX streams).
    #[serde(default, skip_serializing_if = "is_false")]
    pub volume_is_ticks: bool,
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInfo {
    pub id: AssetId,
    pub name: String,
    pub market: Market,
}

/// Readable state reported by `ProviderAdapter::test`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "state"
)]
pub enum ProviderTestResult {
    Ok {
        realtime: bool,
        asset_count: Option<u32>,
        quota_left: Option<u32>,
    },
    InvalidKey,
    /// Local-service providers (Shioaji): the official CLI is not installed.
    ServiceNotInstalled,
    /// Local-service providers: installed but not running or not logged in.
    ServiceNotLoggedIn,
    /// Broker onboarding incomplete (e.g. SinoPac API agreement or simulation test).
    OnboardingIncomplete,
    Unreachable,
}

/// Errors never contain key material; see `Secret`.
#[derive(Debug, thiserror::Error)]
pub enum AdapterError {
    #[error("network error: {0}")]
    Network(String),
    #[error("provider rejected the request: {0}")]
    Rejected(String),
    #[error("no API key saved")]
    KeyMissing,
    #[error("the provider does not accept the API key")]
    InvalidKey,
    #[error("the provider's local service is not installed")]
    ServiceNotInstalled,
    #[error("rate limit reached")]
    RateLimited,
    #[error("unsupported asset: {0}")]
    UnsupportedAsset(AssetId),
    #[error("unexpected response: {0}")]
    Parse(String),
}

pub type QuoteSender = mpsc::Sender<Quote>;

/// Dropping the handle ends the subscription.
pub struct SubscriptionHandle {
    cancel: Option<tokio::sync::oneshot::Sender<()>>,
}

impl SubscriptionHandle {
    /// Returns a handle and the receiver an adapter task watches to stop.
    pub fn new() -> (Self, tokio::sync::oneshot::Receiver<()>) {
        let (tx, rx) = tokio::sync::oneshot::channel();
        (Self { cancel: Some(tx) }, rx)
    }
}

impl Drop for SubscriptionHandle {
    fn drop(&mut self) {
        if let Some(tx) = self.cancel.take() {
            let _ = tx.send(());
        }
    }
}

#[async_trait]
pub trait ProviderAdapter: Send + Sync {
    fn id(&self) -> &'static str;
    fn markets(&self) -> &[Market];
    /// Exchange prefixes of the asset ids this adapter serves, e.g. `["BINANCE"]`.
    fn exchanges(&self) -> &[&'static str];
    fn needs_key(&self) -> bool;
    /// The provider issues a key and a secret. They are handled as one [`Secret`],
    /// `<key>:<secret>`.
    fn needs_secret(&self) -> bool {
        false
    }
    /// Hands over the user's saved key, or `None` after it is removed. Applies to
    /// later calls; running subscriptions keep the key they started with.
    fn set_key(&self, _key: Option<Secret>) {}
    fn license(&self) -> LicenseInfo;
    fn rate_limit(&self) -> RateLimit;
    async fn test(&self, key: Option<&Secret>) -> Result<ProviderTestResult, AdapterError>;
    /// Health check using the adapter's currently saved credentials and active
    /// connection, without starting new services or prompting a re-login.
    /// Defaults to `test(None)` for keyless public adapters.
    async fn probe(&self) -> Result<ProviderTestResult, AdapterError> {
        self.test(None).await
    }
    async fn search(&self, query: &str) -> Result<Vec<AssetInfo>, AdapterError>;
    /// Which of `assets` this provider does not offer. Adapters that cannot
    /// tell return an empty list.
    async fn unknown_assets(&self, _assets: &[AssetId]) -> Result<Vec<AssetId>, AdapterError> {
        Ok(Vec::new())
    }
    /// Returns at once, without waiting for the network. The stream reconnects
    /// by itself after connection problems. An error, or a stream that ends by
    /// itself, means that only the user can help (a wrong key, for example): the
    /// hub then uses the next provider and does not subscribe again on its own.
    async fn subscribe(
        &self,
        assets: &[AssetId],
        tx: QuoteSender,
    ) -> Result<SubscriptionHandle, AdapterError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn license_tier_serializes_as_letter() {
        let json = serde_json::to_string(&LicenseTier::PersonalUse).unwrap();
        assert_eq!(json, "\"C\"");
    }

    #[test]
    fn test_result_is_tagged_for_the_ui() {
        let json = serde_json::to_string(&ProviderTestResult::ServiceNotInstalled).unwrap();
        assert_eq!(json, r#"{"state":"serviceNotInstalled"}"#);
        let ok = ProviderTestResult::Ok {
            realtime: true,
            asset_count: Some(4),
            quota_left: None,
        };
        assert_eq!(
            serde_json::to_string(&ok).unwrap(),
            r#"{"state":"ok","realtime":true,"assetCount":4,"quotaLeft":null}"#
        );
    }

    #[tokio::test]
    async fn dropping_handle_cancels() {
        let (handle, rx) = SubscriptionHandle::new();
        drop(handle);
        assert!(rx.await.is_ok());
    }
}
