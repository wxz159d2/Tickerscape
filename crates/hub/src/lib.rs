//! Data hub (W02): routes each watched asset to the adapter that serves its
//! exchange, keeps the latest quote per asset, monitors connection health
//! (`data://health`), and fails over to backup adapters with anti-flap hysteresis.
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
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tickerscape_provider::{
    AdapterError, AssetId, Market, ProviderAdapter, ProviderTestResult, Quote, SubscriptionHandle,
};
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

struct ActiveStream {
    provider: &'static str,
    market: Market,
    last_quote_ms: Arc<Mutex<i64>>,
    disconnected: Arc<AtomicBool>,
    cancelled: Arc<AtomicBool>,
    _handle: SubscriptionHandle,
}

pub struct DataHub {
    /// Registration order is priority order.
    adapters: Vec<Arc<dyn ProviderAdapter>>,
    latest: Arc<Mutex<BTreeMap<AssetId, Quote>>>,
    out: broadcast::Sender<Quote>,
    health_out: broadcast::Sender<HealthEvent>,
    fallback: Arc<Mutex<FallbackTracker>>,
    quote_timeout_ms: i64,
    watched: Vec<AssetId>,
    streams: Vec<ActiveStream>,
}

impl Default for DataHub {
    fn default() -> Self {
        Self::new()
    }
}

impl DataHub {
    pub fn new() -> Self {
        Self::with_timeouts(90_000, 30_000)
    }

    /// Creates a hub with custom quote timeout and anti-flap recovery hold durations.
    pub fn with_timeouts(quote_timeout_ms: i64, recovery_hold_ms: i64) -> Self {
        let (out, _) = broadcast::channel(1024);
        let (health_out, _) = broadcast::channel(128);
        Self {
            adapters: Vec::new(),
            latest: Arc::new(Mutex::new(BTreeMap::new())),
            out,
            health_out,
            fallback: Arc::new(Mutex::new(FallbackTracker::new(recovery_hold_ms))),
            quote_timeout_ms: quote_timeout_ms.max(1),
            watched: Vec::new(),
            streams: Vec::new(),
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

    /// Current health state of all tracked providers (`get_health`).
    pub fn health_snapshot(&self) -> Vec<HealthEvent> {
        self.fallback
            .lock()
            .map(|fb| fb.snapshot())
            .unwrap_or_default()
    }

    pub fn latest(&self, asset: &AssetId) -> Option<Quote> {
        self.latest.lock().ok()?.get(asset).cloned()
    }

    fn stop_streams(&mut self) {
        for s in &self.streams {
            s.cancelled.store(true, Ordering::SeqCst);
        }
        self.streams.clear();
    }

    fn spawn_stream(
        &mut self,
        adapter: &Arc<dyn ProviderAdapter>,
        handle: SubscriptionHandle,
        rx: mpsc::Receiver<Quote>,
        now_ms: i64,
    ) {
        let last_quote_ms = Arc::new(Mutex::new(now_ms));
        let disconnected = Arc::new(AtomicBool::new(false));
        let cancelled = Arc::new(AtomicBool::new(false));
        let market = adapter.markets().first().copied().unwrap_or(Market::Crypto);
        let provider = adapter.id();

        tokio::spawn(forward(ForwardArgs {
            provider,
            rx,
            latest: self.latest.clone(),
            out: self.out.clone(),
            health_out: self.health_out.clone(),
            fallback: self.fallback.clone(),
            last_quote_ms: last_quote_ms.clone(),
            disconnected: disconnected.clone(),
            cancelled: cancelled.clone(),
        }));

        self.streams.push(ActiveStream {
            provider,
            market,
            last_quote_ms,
            disconnected,
            cancelled,
            _handle: handle,
        });
    }

    /// Replaces all subscriptions. Does not emit `ok` until the first real quote
    /// arrives; on immediate rate-limit/network failure, falls back to the next
    /// adapter serving the same exchange. Must run inside a Tokio runtime.
    pub async fn set_watchlist(&mut self, assets: &[AssetId]) -> Vec<WatchError> {
        self.stop_streams();
        self.watched = assets.to_vec();
        if let Ok(mut l) = self.latest.lock() {
            l.retain(|k, _| assets.contains(k));
        }

        let now = now_ms();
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
                    self.spawn_stream(&adapter, handle, rx, now);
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
                                    self.spawn_stream(&b_adapter, handle, brx, now);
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

    /// Periodic watchdog: detects disconnected/timed-out active streams (ignoring
    /// closed markets and probing before flagging quiet illiquid symbols), probes
    /// failed-over primaries for sustained recovery, and re-routes subscriptions
    /// automatically on failover or switchback.
    pub async fn check_health_and_reconcile(&mut self, now: i64) {
        let mut needs_reroute = false;

        // 1. Inspect active streams for unexpected disconnect or silence timeout.
        let checks: Vec<(&'static str, Market, i64, bool)> = self
            .streams
            .iter()
            .map(|s| {
                let last = s.last_quote_ms.lock().map(|g| *g).unwrap_or(now);
                (
                    s.provider,
                    s.market,
                    last,
                    s.disconnected.load(Ordering::SeqCst),
                )
            })
            .collect();

        for (provider, market, last_ms, disconnected) in checks {
            if disconnected {
                if let Ok(mut fb) = self.fallback.lock() {
                    if let Some(ev) = fb.mark_down(provider) {
                        let _ = self.health_out.send(ev);
                    }
                }
                needs_reroute = true;
                continue;
            }
            // Silence timeout: skip when market is closed; otherwise probe before flagging
            // down so quiet/illiquid symbols on a healthy connection do not false-trigger.
            if !tickerscape_provider::is_market_closed(market, now)
                && now - last_ms >= self.quote_timeout_ms
            {
                let healthy = self.probe_adapter(provider).await;
                if !healthy {
                    if let Ok(mut fb) = self.fallback.lock() {
                        if let Some(ev) =
                            fb.check_timeout(provider, market, last_ms, now, self.quote_timeout_ms)
                        {
                            let _ = self.health_out.send(ev);
                        }
                    }
                    needs_reroute = true;
                }
            }
        }

        // 2. Probe failed-over primaries and switch back after sustained recovery.
        let failed: Vec<&'static str> = self
            .fallback
            .lock()
            .map(|fb| fb.failed_primaries())
            .unwrap_or_default();

        for primary in failed {
            if self.probe_adapter(primary).await {
                let recovered = self
                    .fallback
                    .lock()
                    .map(|mut fb| fb.report_recovery(primary, now))
                    .unwrap_or(false);
                if recovered {
                    needs_reroute = true;
                }
            } else if let Ok(mut fb) = self.fallback.lock() {
                fb.reset_recovery(primary);
            }
        }

        if needs_reroute && !self.watched.is_empty() {
            let assets = self.watched.clone();
            let _ = self.set_watchlist(&assets).await;
        }
    }

    async fn probe_adapter(&self, id: &str) -> bool {
        let Some(adapter) = self.adapters.iter().find(|a| a.id() == id).cloned() else {
            return false;
        };
        matches!(adapter.test(None).await, Ok(ProviderTestResult::Ok { .. }))
    }
}

struct ForwardArgs {
    provider: &'static str,
    rx: mpsc::Receiver<Quote>,
    latest: Arc<Mutex<BTreeMap<AssetId, Quote>>>,
    out: broadcast::Sender<Quote>,
    health_out: broadcast::Sender<HealthEvent>,
    fallback: Arc<Mutex<FallbackTracker>>,
    last_quote_ms: Arc<Mutex<i64>>,
    disconnected: Arc<AtomicBool>,
    cancelled: Arc<AtomicBool>,
}

async fn forward(mut args: ForwardArgs) {
    while let Some(q) = args.rx.recv().await {
        if let Ok(mut ts) = args.last_quote_ms.lock() {
            *ts = now_ms();
        }
        let state = if q.delayed {
            ProviderHealthState::Delayed
        } else {
            ProviderHealthState::Ok
        };
        if let Ok(mut fb) = args.fallback.lock() {
            if let Some(ev) = fb.record_state(args.provider, state, None) {
                let _ = args.health_out.send(ev);
            }
        }
        if let Ok(mut l) = args.latest.lock() {
            l.insert(q.asset.clone(), q.clone());
        }
        let _ = args.out.send(q);
    }
    if !args.cancelled.load(Ordering::SeqCst) {
        args.disconnected.store(true, Ordering::SeqCst);
        if let Ok(mut fb) = args.fallback.lock() {
            if let Some(ev) = fb.mark_down(args.provider) {
                let _ = args.health_out.send(ev);
            }
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use async_trait::async_trait;
    use rust_decimal::Decimal;
    use tickerscape_provider::*;

    /// Sends one quote per asset with `price`, then waits until cancelled.
    struct Fake(&'static str, &'static [&'static str], i64);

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
            Ok(ProviderTestResult::Ok {
                realtime: true,
                asset_count: Some(1),
                quota_left: None,
            })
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
            let price = self.2;
            tokio::spawn(async move {
                for a in assets {
                    let q = Quote {
                        asset: a,
                        price: Decimal::from(price),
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
        hub.register(Arc::new(Fake("first", &["BINANCE"], 100)));
        hub.register(Arc::new(Fake("second", &["BINANCE", "COINBASE"], 200)));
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

    /// Controllable primary adapter for testing disconnect -> backup -> recovery -> switchback.
    struct SwitchablePrimary {
        healthy: Arc<AtomicBool>,
        drop_after_first: Arc<AtomicBool>,
    }

    #[async_trait]
    impl ProviderAdapter for SwitchablePrimary {
        fn id(&self) -> &'static str {
            "primary"
        }
        fn markets(&self) -> &[Market] {
            &[Market::Crypto]
        }
        fn exchanges(&self) -> &[&'static str] {
            &["BINANCE"]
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
            if self.healthy.load(Ordering::SeqCst) {
                Ok(ProviderTestResult::Ok {
                    realtime: true,
                    asset_count: Some(1),
                    quota_left: None,
                })
            } else {
                Ok(ProviderTestResult::Unreachable)
            }
        }
        async fn search(&self, _: &str) -> Result<Vec<AssetInfo>, AdapterError> {
            Ok(vec![])
        }
        async fn subscribe(
            &self,
            assets: &[AssetId],
            tx: QuoteSender,
        ) -> Result<SubscriptionHandle, AdapterError> {
            if !self.healthy.load(Ordering::SeqCst) {
                return Err(AdapterError::Network("primary offline".into()));
            }
            let (handle, cancel) = SubscriptionHandle::new();
            let assets = assets.to_vec();
            let drop_soon = self.drop_after_first.load(Ordering::SeqCst);
            tokio::spawn(async move {
                for a in assets {
                    let _ = tx
                        .send(Quote {
                            asset: a,
                            price: Decimal::from(101),
                            change_pct: 1.0,
                            volume: None,
                            ts: 0,
                            delayed: false,
                        })
                        .await;
                }
                if !drop_soon {
                    let _ = cancel.await;
                }
            });
            Ok(handle)
        }
    }

    #[tokio::test]
    async fn full_lifecycle_disconnect_failover_recovery_and_switchback() {
        let healthy = Arc::new(AtomicBool::new(true));
        let drop_after_first = Arc::new(AtomicBool::new(true));

        let mut hub = DataHub::with_timeouts(50, 10_000);
        hub.register(Arc::new(SwitchablePrimary {
            healthy: healthy.clone(),
            drop_after_first: drop_after_first.clone(),
        }));
        hub.register(Arc::new(Fake("backup", &["BINANCE"], 202)));

        let mut quotes_rx = hub.quotes();
        let errors = hub.set_watchlist(&[id("BINANCE:BTCUSDT")]).await;
        assert!(errors.is_empty());

        // 1. Primary sends initial quote (101), then drops its stream unexpectedly
        let q1 = quotes_rx.recv().await.unwrap();
        assert_eq!(q1.price, Decimal::from(101));
        healthy.store(false, Ordering::SeqCst);
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;

        // 2. Watchdog detects unexpected disconnect -> switches to backup (price 202)
        hub.check_health_and_reconcile(100_000).await;
        assert_eq!(hub.route(&id("BINANCE:BTCUSDT")).unwrap().id(), "backup");
        let q_backup = quotes_rx.recv().await.unwrap();
        assert_eq!(q_backup.price, Decimal::from(202));
        let snap = hub.health_snapshot();
        assert!(snap
            .iter()
            .any(|e| e.provider == "primary" && e.state == ProviderHealthState::Down));

        // 3. Primary recovers, but first probe starts hold-off window (anti-flap: stays on backup!)
        healthy.store(true, Ordering::SeqCst);
        drop_after_first.store(false, Ordering::SeqCst);
        hub.check_health_and_reconcile(105_000).await;
        assert_eq!(hub.route(&id("BINANCE:BTCUSDT")).unwrap().id(), "backup");

        // 4. After sustained 10s healthy window, switches back to primary (price 101)
        hub.check_health_and_reconcile(115_000).await;
        assert_eq!(hub.route(&id("BINANCE:BTCUSDT")).unwrap().id(), "primary");
        let q_back = quotes_rx.recv().await.unwrap();
        assert_eq!(q_back.price, Decimal::from(101));
    }
}
