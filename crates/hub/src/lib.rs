//! Data hub (W02): routes each watched asset to the adapter that serves its
//! exchange, keeps the latest quote per asset, and fans quotes out to the
//! signal engine and the settings UI.
//!
//! Adapters own their connections and reconnect with [`Backoff`]; the hub
//! owns the subscription handles, so replacing the watchlist stops old streams.

mod backoff;
mod ratelimit;

pub use backoff::Backoff;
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
        Self {
            adapters: Vec::new(),
            latest: Arc::new(Mutex::new(BTreeMap::new())),
            out,
            subscriptions: Vec::new(),
        }
    }

    pub fn register(&mut self, adapter: Arc<dyn ProviderAdapter>) {
        self.adapters.push(adapter);
    }

    pub fn adapters(&self) -> &[Arc<dyn ProviderAdapter>] {
        &self.adapters
    }

    /// The first registered adapter that serves the asset's exchange.
    pub fn route(&self, asset: &AssetId) -> Option<&Arc<dyn ProviderAdapter>> {
        self.adapters
            .iter()
            .find(|a| a.exchanges().contains(&asset.exchange()))
    }

    /// Every quote received from now on.
    pub fn quotes(&self) -> broadcast::Receiver<Quote> {
        self.out.subscribe()
    }

    pub fn latest(&self, asset: &AssetId) -> Option<Quote> {
        self.latest.lock().ok()?.get(asset).cloned()
    }

    /// Replaces all subscriptions. Must run inside a Tokio runtime.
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
                    self.subscriptions.push(handle);
                    tokio::spawn(forward(rx, self.latest.clone(), self.out.clone()));
                }
                Err(error) => errors.push(WatchError::Adapter {
                    provider: adapter.id(),
                    error,
                }),
            }
        }
        errors
    }
}

async fn forward(
    mut rx: mpsc::Receiver<Quote>,
    latest: Arc<Mutex<BTreeMap<AssetId, Quote>>>,
    out: broadcast::Sender<Quote>,
) {
    while let Some(q) = rx.recv().await {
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
}
