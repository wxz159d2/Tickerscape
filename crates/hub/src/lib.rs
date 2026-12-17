//! Data hub (W02): routes each watched asset to the adapter that serves its
//! exchange, keeps the latest quote per asset, and fans quotes out to the
//! signal engine and the settings UI.
//!
//! Adapters own their connections and reconnect with [`Backoff`]; the hub
//! owns the subscription handles, so replacing the watchlist stops old streams.

mod backoff;
mod health;
mod ratelimit;

pub use backoff::Backoff;
pub use health::{FallbackTracker, HealthEvent, ProviderHealthState};
pub use ratelimit::RateLimiter;

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use tickerscape_provider::{AdapterError, AssetId, ProviderAdapter, Quote, SubscriptionHandle};
use tokio::sync::{broadcast, mpsc};

/// Why an asset is not being streamed.
#[derive(Debug)]
pub enum WatchError {
    /// No registered adapter serves this exchange.
    NoProvider(AssetId),
    /// The adapter refused the subscription.
    Adapter {
        provider: &'static str,
        error: AdapterError,
    },
}

pub struct DataHub {
    /// Registration order is priority order.
    adapters: Vec<Arc<dyn ProviderAdapter>>,
    latest: Arc<Mutex<BTreeMap<AssetId, Quote>>>,
    out: broadcast::Sender<Quote>,
    health_out: broadcast::Sender<HealthEvent>,
    fallback: Arc<Mutex<FallbackTracker>>,
    subscriptions: Vec<SubscriptionHandle>,
}

impl Default for DataHub {
    fn default() -> Self {
        Self::new()
    }
}

impl DataHub {
    pub fn new() -> Self {
        let (out, _) = broadcast::channel(1024);
        let (health_out, _) = broadcast::channel(128);
        Self {
            adapters: Vec::new(),
            latest: Arc::new(Mutex::new(BTreeMap::new())),
            out,
            health_out,
            fallback: Arc::new(Mutex::new(FallbackTracker::default())),
            subscriptions: Vec::new(),
        }
    }

    pub fn register(&mut self, adapter: Arc<dyn ProviderAdapter>) {
        self.adapters.push(adapter);
    }

    pub fn adapters(&self) -> &[Arc<dyn ProviderAdapter>] {
        &self.adapters
    }

    /// The highest-priority healthy adapter that serves the asset's exchange,
    /// skipping primaries currently failed over to a backup when a backup exists.
    pub fn route(&self, asset: &AssetId) -> Option<&Arc<dyn ProviderAdapter>> {
        let candidates: Vec<&Arc<dyn ProviderAdapter>> = self
            .adapters
            .iter()
            .filter(|a| a.exchanges().contains(&asset.exchange()))
            .collect();
        if candidates.is_empty() {
            return None;
        }
        if let Ok(fb) = self.fallback.lock() {
            if let Some(healthy) = candidates.iter().find(|a| !fb.is_failed_over(a.id())) {
                return Some(*healthy);
            }
        }
        candidates.first().copied()
    }

    /// All registered adapters serving `asset`'s exchange in priority order.
    fn candidates_for(&self, asset: &AssetId) -> Vec<Arc<dyn ProviderAdapter>> {
        self.adapters
            .iter()
            .filter(|a| a.exchanges().contains(&asset.exchange()))
            .cloned()
            .collect()
    }

    /// Every quote received from now on.
    pub fn quotes(&self) -> broadcast::Receiver<Quote> {
        self.out.subscribe()
    }

    /// Provider connection health events (`data://health`).
    pub fn health(&self) -> broadcast::Receiver<HealthEvent> {
        self.health_out.subscribe()
    }

    fn emit_health(&self, provider: &'static str, state: ProviderHealthState) {
        if let Ok(mut fb) = self.fallback.lock() {
            if let Some(ev) = fb.record_state(provider, state, None) {
                let _ = self.health_out.send(ev);
            }
        }
    }

    pub fn latest(&self, asset: &AssetId) -> Option<Quote> {
        self.latest.lock().ok()?.get(asset).cloned()
    }

    /// Replaces all subscriptions. On primary rate-limit/network failure, falls
    /// back to the next registered adapter serving the same exchange and emits
    /// `data://health` transitions. Must run inside a Tokio runtime.
    pub async fn set_watchlist(&mut self, assets: &[AssetId]) -> Vec<WatchError> {
        self.subscriptions.clear();
        if let Ok(mut l) = self.latest.lock() {
            l.retain(|k, _| assets.contains(k));
        }

        let mut groups: Vec<(Arc<dyn ProviderAdapter>, Vec<AssetId>)> = Vec::new();
        let mut errors = Vec::new();
        for asset in assets {
            let Some(adapter) = self.route(asset).cloned() else {
                errors.push(WatchError::NoProvider(asset.clone()));
                continue;
            };
            match groups.iter_mut().find(|(a, _)| a.id() == adapter.id()) {
                Some((_, list)) => list.push(asset.clone()),
                None => groups.push((adapter, vec![asset.clone()])),
            }
        }

        for (adapter, list) in groups {
            let (tx, rx) = mpsc::channel(256);
            match adapter.subscribe(&list, tx).await {
                Ok(handle) => {
                    let init_state = if adapter.license().delayed {
                        ProviderHealthState::Delayed
                    } else {
                        ProviderHealthState::Ok
                    };
                    self.emit_health(adapter.id(), init_state);
                    self.subscriptions.push(handle);
                    tokio::spawn(forward(
                        adapter.id(),
                        rx,
                        self.latest.clone(),
                        self.out.clone(),
                        self.health_out.clone(),
                        self.fallback.clone(),
                    ));
                }
                Err(error) => {
                    let failover_eligible =
                        matches!(error, AdapterError::RateLimited | AdapterError::Network(_));
                    if failover_eligible {
                        if let Ok(mut fb) = self.fallback.lock() {
                            if let Some(ev) = fb.mark_down(adapter.id()) {
                                let _ = self.health_out.send(ev);
                            }
                        }
                        // Attempt backup adapter for each affected asset
                        let mut backup_groups: Vec<(Arc<dyn ProviderAdapter>, Vec<AssetId>)> =
                            Vec::new();
                        let mut unhandled = false;
                        for asset in &list {
                            let backup = self
                                .candidates_for(asset)
                                .into_iter()
                                .find(|c| c.id() != adapter.id());
                            if let Some(b) = backup {
                                match backup_groups.iter_mut().find(|(a, _)| a.id() == b.id()) {
                                    Some((_, blist)) => blist.push(asset.clone()),
                                    None => backup_groups.push((b, vec![asset.clone()])),
                                }
                            } else {
                                unhandled = true;
                            }
                        }
                        let mut backup_ok = !backup_groups.is_empty() && !unhandled;
                        for (b_adapter, blist) in backup_groups {
                            let (btx, brx) = mpsc::channel(256);
                            match b_adapter.subscribe(&blist, btx).await {
                                Ok(handle) => {
                                    let b_state = if b_adapter.license().delayed {
                                        ProviderHealthState::Delayed
                                    } else {
                                        ProviderHealthState::Ok
                                    };
                                    self.emit_health(b_adapter.id(), b_state);
                                    self.subscriptions.push(handle);
                                    tokio::spawn(forward(
                                        b_adapter.id(),
                                        brx,
                                        self.latest.clone(),
                                        self.out.clone(),
                                        self.health_out.clone(),
                                        self.fallback.clone(),
                                    ));
                                }
                                Err(b_err) => {
                                    backup_ok = false;
                                    errors.push(WatchError::Adapter {
                                        provider: b_adapter.id(),
                                        error: b_err,
                                    });
                                }
                            }
                        }
                        if !backup_ok {
                            errors.push(WatchError::Adapter {
                                provider: adapter.id(),
                                error,
                            });
                        }
                    } else {
                        errors.push(WatchError::Adapter {
                            provider: adapter.id(),
                            error,
                        });
                    }
                }
            }
        }
        errors
    }
}

async fn forward(
    provider: &'static str,
    mut rx: mpsc::Receiver<Quote>,
    latest: Arc<Mutex<BTreeMap<AssetId, Quote>>>,
    out: broadcast::Sender<Quote>,
    health_out: broadcast::Sender<HealthEvent>,
    fallback: Arc<Mutex<FallbackTracker>>,
) {
    while let Some(q) = rx.recv().await {
        let state = if q.delayed {
            ProviderHealthState::Delayed
        } else {
            ProviderHealthState::Ok
        };
        if let Ok(mut fb) = fallback.lock() {
            if let Some(ev) = fb.record_state(provider, state, None) {
                let _ = health_out.send(ev);
            }
        }
        if let Ok(mut l) = latest.lock() {
            l.insert(q.asset.clone(), q.clone());
        }
        // No receivers is fine: nobody is listening yet.
        let _ = out.send(q);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use async_trait::async_trait;
    use rust_decimal::Decimal;
    use tickerscape_provider::*;

    /// Sends one quote per asset, then waits until cancelled.
    struct Fake(&'static str, &'static [&'static str]);

    #[async_trait]
    impl ProviderAdapter for Fake {
        fn id(&self) -> &'static str {
            self.0
        }
        fn markets(&self) -> &[Market] {
            &[Market::Crypto]
        }
        fn exchanges(&self) -> &[&'static str] {
            self.1
        }
        fn needs_key(&self) -> bool {
            false
        }
        fn license(&self) -> LicenseInfo {
            LicenseInfo {
                tier: LicenseTier::PublicData,
                needs_brokerage_account: false,
                delayed: false,
                attribution: None,
                terms_url: "",
                verified_on: "",
            }
        }
        fn rate_limit(&self) -> RateLimit {
            RateLimit {
                per_minute: None,
                per_day: None,
                max_subscriptions: None,
            }
        }
        async fn test(&self, _: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
            Ok(ProviderTestResult::Unreachable)
        }
        async fn search(&self, _: &str) -> Result<Vec<AssetInfo>, AdapterError> {
            Ok(vec![])
        }
        async fn subscribe(
            &self,
            assets: &[AssetId],
            tx: QuoteSender,
        ) -> Result<SubscriptionHandle, AdapterError> {
            let (handle, cancel) = SubscriptionHandle::new();
            let assets = assets.to_vec();
            tokio::spawn(async move {
                for a in assets {
                    let q = Quote {
                        asset: a,
                        price: Decimal::from(100),
                        change_pct: 1.0,
                        volume: None,
                        ts: 0,
                        delayed: false,
                    };
                    let _ = tx.send(q).await;
                }
                let _ = cancel.await;
            });
            Ok(handle)
        }
    }

    fn id(s: &str) -> AssetId {
        s.parse().unwrap()
    }

    #[tokio::test]
    async fn routes_by_exchange_and_fans_out() {
        let mut hub = DataHub::new();
        hub.register(Arc::new(Fake("first", &["BINANCE"])));
        hub.register(Arc::new(Fake("second", &["BINANCE", "COINBASE"])));
        assert_eq!(hub.route(&id("BINANCE:BTCUSDT")).unwrap().id(), "first");
        assert_eq!(hub.route(&id("COINBASE:BTC-USD")).unwrap().id(), "second");

        let mut rx = hub.quotes();
        let errors = hub
            .set_watchlist(&[
                id("BINANCE:BTCUSDT"),
                id("COINBASE:BTC-USD"),
                id("TWSE:2330"),
            ])
            .await;
        assert!(
            matches!(errors.as_slice(), [WatchError::NoProvider(a)] if a.to_string() == "TWSE:2330")
        );

        let mut got = vec![
            rx.recv().await.unwrap().asset.to_string(),
            rx.recv().await.unwrap().asset.to_string(),
        ];
        got.sort();
        assert_eq!(got, ["BINANCE:BTCUSDT", "COINBASE:BTC-USD"]);
        assert!(hub.latest(&id("BINANCE:BTCUSDT")).is_some());
    }

    struct Failing(&'static str, &'static [&'static str], fn() -> AdapterError);

    #[async_trait]
    impl ProviderAdapter for Failing {
        fn id(&self) -> &'static str {
            self.0
        }
        fn markets(&self) -> &[Market] {
            &[Market::Crypto]
        }
        fn exchanges(&self) -> &[&'static str] {
            self.1
        }
        fn needs_key(&self) -> bool {
            false
        }
        fn license(&self) -> LicenseInfo {
            LicenseInfo {
                tier: LicenseTier::PublicData,
                needs_brokerage_account: false,
                delayed: false,
                attribution: None,
                terms_url: "",
                verified_on: "",
            }
        }
        fn rate_limit(&self) -> RateLimit {
            RateLimit {
                per_minute: None,
                per_day: None,
                max_subscriptions: None,
            }
        }
        async fn test(&self, _: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
            Ok(ProviderTestResult::Unreachable)
        }
        async fn search(&self, _: &str) -> Result<Vec<AssetInfo>, AdapterError> {
            Ok(vec![])
        }
        async fn subscribe(
            &self,
            _: &[AssetId],
            _: QuoteSender,
        ) -> Result<SubscriptionHandle, AdapterError> {
            Err((self.2)())
        }
    }

    #[tokio::test]
    async fn falls_back_to_backup_on_rate_limit_and_disconnect_and_emits_health() {
        for err_fn in [
            (|| AdapterError::RateLimited) as fn() -> AdapterError,
            (|| AdapterError::Network("connection reset".into())) as fn() -> AdapterError,
        ] {
            let mut hub = DataHub::new();
            hub.register(Arc::new(Failing("primary", &["BINANCE"], err_fn)));
            hub.register(Arc::new(Fake("backup", &["BINANCE"])));

            let mut health_rx = hub.health();
            let mut quotes_rx = hub.quotes();
            let errors = hub.set_watchlist(&[id("BINANCE:BTCUSDT")]).await;
            assert!(errors.is_empty(), "backup should absorb primary failure");

            let h1 = health_rx.recv().await.unwrap();
            let h2 = health_rx.recv().await.unwrap();
            assert_eq!(h1.provider, "primary");
            assert_eq!(h1.state, ProviderHealthState::Down);
            assert_eq!(h2.provider, "backup");
            assert_eq!(h2.state, ProviderHealthState::Ok);

            // Subsequent route prefers backup until primary recovers
            assert_eq!(hub.route(&id("BINANCE:BTCUSDT")).unwrap().id(), "backup");
            assert_eq!(
                quotes_rx.recv().await.unwrap().asset.to_string(),
                "BINANCE:BTCUSDT"
            );
        }
    }
}
