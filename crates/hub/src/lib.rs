//! Data hub (W02): routes each watched asset to the adapter that serves its
//! exchange, keeps the latest quote per asset, reports connection health
//! (`data://health`), and uses a backup while the preferred provider is down.
//!
//! Adapters own their connections and reconnect with [`Backoff`]. The hub
//! therefore leaves a failing stream alone and runs the backup next to it:
//! subscribing again would reset the adapter's delays and, for SinoPac, log in
//! again. A stream that ends by itself needs the user (a wrong key, say) and is
//! not started again until the watchlist or a key changes.

mod backoff;
mod health;
mod ratelimit;
#[cfg(test)]
mod tests;

pub use backoff::Backoff;
pub use health::{HealthEvent, ProviderHealthState};
pub use ratelimit::RateLimiter;

use health::{Health, Link};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tickerscape_provider::{
    is_market_closed, AdapterError, AssetId, ProviderAdapter, ProviderTestResult, Quote,
    SubscriptionHandle,
};
use tokio::sync::{broadcast, mpsc};

const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
/// A new stream sends its first quotes within this time, market open or not.
const FIRST_QUOTE_MS: i64 = 30_000;
/// Probes may reach a provider whose quote feed is dead. After this long without
/// a quote in an open market, a backup is tried even if the probe succeeds.
const DEAD_FEED_MS: i64 = 5 * 60_000;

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

/// What a stream's forwarding task tells the hub.
struct Activity {
    last_quote_ms: AtomicI64,
    has_quoted: AtomicBool,
    ended: AtomicBool,
}

struct ActiveStream {
    adapter: Arc<dyn ProviderAdapter>,
    assets: Vec<AssetId>,
    activity: Arc<Activity>,
    _handle: SubscriptionHandle,
}

impl ActiveStream {
    fn waiting_ms(&self, now: i64) -> i64 {
        now - self.activity.last_quote_ms.load(Ordering::SeqCst)
    }

    fn market_is_open(&self, now: i64) -> bool {
        let market = self.adapter.markets().first();
        !market.is_some_and(|m| is_market_closed(*m, now))
    }

    /// Whether quotes are overdue, so a probe should tell if it still works.
    /// A closed market has none to send, except the first ones.
    fn is_silent(&self, now: i64, timeout_ms: i64) -> bool {
        if !self.activity.has_quoted.load(Ordering::SeqCst) {
            return self.waiting_ms(now) >= timeout_ms.min(FIRST_QUOTE_MS);
        }
        self.waiting_ms(now) >= timeout_ms && self.market_is_open(now)
    }

    /// Whether quotes should arrive all the time. Delayed ones, such as closing
    /// prices, come rarely, so silence says nothing about their feed.
    fn is_live(&self) -> bool {
        !self.adapter.license().delayed
    }

    /// Whether to give up on it whatever the probe says.
    fn is_dead(&self, now: i64) -> bool {
        self.is_live() && self.waiting_ms(now) >= DEAD_FEED_MS && self.market_is_open(now)
    }
}

/// Who serves each watched asset. `None` while every provider is down: then
/// the first one to send a quote does.
type Routes = BTreeMap<AssetId, Option<&'static str>>;

/// What one adapter should stream.
type Wanted = (Arc<dyn ProviderAdapter>, Vec<AssetId>);

/// Shared with the forwarding tasks.
struct Shared {
    latest: BTreeMap<AssetId, Quote>,
    routes: Routes,
    /// Last provider that actually served each asset, to detect failover/failback.
    last_provider: BTreeMap<AssetId, &'static str>,
    /// Quotes from providers that are not serving, for when they take over.
    held: BTreeMap<(&'static str, AssetId), Quote>,
    health: Health,
}

/// Where quotes, health events, and source-change notices go.
#[derive(Clone)]
struct Outputs {
    shared: Arc<Mutex<Shared>>,
    quotes: broadcast::Sender<Quote>,
    health: broadcast::Sender<HealthEvent>,
    source_changes: broadcast::Sender<AssetId>,
}

impl Outputs {
    fn lock(&self) -> MutexGuard<'_, Shared> {
        self.shared.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn report(&self, event: Option<HealthEvent>) {
        if let Some(event) = event {
            let _ = self.health.send(event);
        }
    }

    fn receive(&self, provider: &'static str, quote: Quote) {
        let mut shared = self.lock();
        match shared.routes.get(&quote.asset).copied() {
            None => return, // Not watched any more.
            Some(Some(serving)) if serving != provider => {
                shared.held.insert((provider, quote.asset.clone()), quote);
                return;
            }
            Some(Some(_)) => {}
            Some(None) => shared.health.mark_up(provider),
        }
        self.publish(&mut shared, provider, quote);
    }

    fn publish(&self, shared: &mut Shared, provider: &'static str, quote: Quote) {
        let state = if quote.delayed {
            ProviderHealthState::Delayed
        } else {
            ProviderHealthState::Ok
        };
        self.report(shared.health.show(provider, state));
        if let Some(prev) = shared.last_provider.insert(quote.asset.clone(), provider) {
            if prev != provider {
                let _ = self.source_changes.send(quote.asset.clone());
            }
        }
        shared.latest.insert(quote.asset.clone(), quote.clone());
        let _ = self.quotes.send(quote);
    }

    /// Applies new routes and passes on what the new providers already sent.
    fn set_routes(&self, routes: Routes) {
        let mut shared = self.lock();
        // Notify listeners whenever an asset switches from one serving provider to another,
        // even before the new provider sends its first quote (e.g. switching to a volumeless source).
        for (asset, next) in &routes {
            if let Some(next_id) = *next {
                let prev = shared
                    .routes
                    .get(asset)
                    .copied()
                    .flatten()
                    .or_else(|| shared.last_provider.get(asset).copied());
                if prev.is_some_and(|p| p != next_id) {
                    shared.last_provider.insert(asset.clone(), next_id);
                    let _ = self.source_changes.send(asset.clone());
                }
            }
        }
        shared.routes = routes;
        for ((provider, asset), quote) in std::mem::take(&mut shared.held) {
            match shared.routes.get(&asset).copied() {
                None => {}
                Some(Some(serving)) if serving == provider => {
                    let latest = shared.latest.get(&asset).map(|q| q.ts);
                    if latest.is_none_or(|ts| quote.ts >= ts) {
                        self.publish(&mut shared, provider, quote);
                    }
                }
                Some(_) => {
                    shared.held.insert((provider, asset), quote);
                }
            }
        }
    }
}

pub struct DataHub {
    /// Registration order is priority order.
    adapters: Vec<Arc<dyn ProviderAdapter>>,
    out: Outputs,
    quote_timeout_ms: i64,
    watched: Vec<AssetId>,
    streams: Vec<ActiveStream>,
    generation: u64,
}

/// Adapters to probe without holding the `DataHub` lock.
pub struct HealthProbePlan {
    generation: u64,
    adapters: Vec<Arc<dyn ProviderAdapter>>,
}

/// Results of [`execute_health_probes`].
pub struct HealthProbeReport {
    generation: u64,
    healthy: Vec<(&'static str, bool)>,
}

/// Probes outside any `DataHub` lock, so a slow network cannot block UI
/// commands (`list_providers`, `get_health`, `set_watchlist`).
pub async fn execute_health_probes(plan: HealthProbePlan) -> HealthProbeReport {
    let mut healthy = Vec::with_capacity(plan.adapters.len());
    for adapter in plan.adapters {
        let reply = tokio::time::timeout(PROBE_TIMEOUT, adapter.probe()).await;
        let ok = matches!(reply, Ok(Ok(ProviderTestResult::Ok { .. })));
        healthy.push((adapter.id(), ok));
    }
    HealthProbeReport {
        generation: plan.generation,
        healthy,
    }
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

    /// `quote_timeout_ms` without quotes makes the hub probe a provider;
    /// `recovery_hold_ms` is how long it must be healthy to serve again.
    pub fn with_timeouts(quote_timeout_ms: i64, recovery_hold_ms: i64) -> Self {
        Self {
            adapters: Vec::new(),
            out: Outputs {
                shared: Arc::new(Mutex::new(Shared {
                    latest: BTreeMap::new(),
                    routes: BTreeMap::new(),
                    last_provider: BTreeMap::new(),
                    held: BTreeMap::new(),
                    health: Health::new(recovery_hold_ms),
                })),
                quotes: broadcast::channel(1024).0,
                health: broadcast::channel(128).0,
                source_changes: broadcast::channel(256).0,
            },
            quote_timeout_ms: quote_timeout_ms.max(1),
            watched: Vec::new(),
            streams: Vec::new(),
            generation: 0,
        }
    }

    pub fn register(&mut self, adapter: Arc<dyn ProviderAdapter>) {
        self.adapters.push(adapter);
    }

    pub fn adapters(&self) -> &[Arc<dyn ProviderAdapter>] {
        &self.adapters
    }

    /// Every adapter that serves the asset's exchange, best first.
    fn candidates<'a>(
        &'a self,
        asset: &'a AssetId,
    ) -> impl Iterator<Item = &'a Arc<dyn ProviderAdapter>> {
        self.adapters.iter().filter(|a| serves(a, asset))
    }

    /// The best adapter for the asset that works, or else the best one.
    pub fn route(&self, asset: &AssetId) -> Option<&Arc<dyn ProviderAdapter>> {
        let shared = self.out.lock();
        let mut candidates = self.adapters.iter().filter(|a| serves(a, asset));
        let first = candidates.clone().next();
        candidates
            .find(|a| shared.health.link(a.id()) == Link::Up)
            .or(first)
    }

    /// Every quote received from now on.
    pub fn quotes(&self) -> broadcast::Receiver<Quote> {
        self.out.quotes.subscribe()
    }

    /// Provider connection health events (`data://health`).
    pub fn health(&self) -> broadcast::Receiver<HealthEvent> {
        self.out.health.subscribe()
    }

    /// Emits an asset id whenever its serving provider changes (failover or failback),
    /// so the signal engine can reset scale-dependent state such as volume pace.
    pub fn source_changes(&self) -> broadcast::Receiver<AssetId> {
        self.out.source_changes.subscribe()
    }

    /// Current health state of all tracked providers (`get_health`).
    pub fn health_snapshot(&self) -> Vec<HealthEvent> {
        self.out.lock().health.snapshot()
    }

    pub fn latest(&self, asset: &AssetId) -> Option<Quote> {
        self.out.lock().latest.get(asset).cloned()
    }

    /// Replaces all subscriptions and gives providers that stopped, for example
    /// because of a wrong key, another chance. Must run inside a Tokio runtime.
    /// Returns what cannot be streamed and why.
    pub async fn set_watchlist(&mut self, assets: &[AssetId]) -> Vec<WatchError> {
        self.generation = self.generation.wrapping_add(1);
        self.streams.clear();
        self.watched = assets.to_vec();
        {
            let mut shared = self.out.lock();
            shared.latest.retain(|k, _| assets.contains(k));
            shared.last_provider.retain(|k, _| assets.contains(k));
            shared.held.clear();
            shared.health.unblock_all();
        }
        let mut errors: Vec<WatchError> = assets
            .iter()
            .filter(|a| self.candidates(a).next().is_none())
            .map(|a| WatchError::NoProvider(a.clone()))
            .collect();
        for (provider, error) in self.reconcile().await {
            if self.matters(provider, &error) {
                errors.push(WatchError::Adapter { provider, error });
            }
        }
        errors
    }

    /// A provider the user has not set up is only a problem if nobody else
    /// serves its assets, and then only the preferred one is worth mentioning.
    fn matters(&self, provider: &str, error: &AdapterError) -> bool {
        if is_set_up(error) {
            return true;
        }
        let shared = self.out.lock();
        self.watched.iter().any(|asset| {
            let preferred = self.candidates(asset).next();
            preferred.is_some_and(|a| a.id() == provider)
                && self
                    .candidates(asset)
                    .all(|a| shared.health.link(a.id()) == Link::Blocked)
        })
    }

    /// Starts and stops streams until they match what the providers' health
    /// asks for. Streams that stay needed are left alone.
    async fn reconcile(&mut self) -> Vec<(&'static str, AdapterError)> {
        let mut refused = Vec::new();
        loop {
            let (wanted, routes) = self.plan();
            self.streams.retain(|s| {
                let needed = |w: &Wanted| w.0.id() == s.adapter.id() && w.1 == s.assets;
                wanted.iter().any(needed)
            });
            self.out.set_routes(routes);
            let mut blocked = false;
            for (adapter, assets) in wanted {
                let id = adapter.id();
                if self.streams.iter().any(|s| s.adapter.id() == id) {
                    continue;
                }
                let (tx, rx) = mpsc::channel(256);
                match adapter.subscribe(&assets, tx).await {
                    Ok(handle) => {
                        let stream = self.forward(adapter, assets, handle, rx);
                        self.streams.push(stream);
                    }
                    Err(error) => {
                        tracing::warn!("{id} does not stream: {error}");
                        let event = self.out.lock().health.block(id, is_set_up(&error));
                        self.out.report(event);
                        refused.push((id, error));
                        blocked = true;
                    }
                }
            }
            // Each further round has blocked at least one more provider.
            if !blocked {
                return refused;
            }
        }
    }

    /// Which adapters should stream what, and who serves each asset.
    fn plan(&self) -> (Vec<Wanted>, Routes) {
        let shared = self.out.lock();
        let mut wanted: Vec<Wanted> = Vec::new();
        let mut routes = Routes::new();
        for asset in &self.watched {
            let mut serving = None;
            for adapter in self.candidates(asset) {
                let link = shared.health.link(adapter.id());
                if link == Link::Blocked {
                    continue;
                }
                match wanted.iter_mut().find(|(a, _)| a.id() == adapter.id()) {
                    Some((_, list)) => list.push(asset.clone()),
                    None => wanted.push((adapter.clone(), vec![asset.clone()])),
                }
                // One that is down keeps trying next to its backup.
                if link == Link::Up {
                    serving = Some(adapter.id());
                    break;
                }
            }
            routes.insert(asset.clone(), serving);
        }
        (wanted, routes)
    }

    /// Passes a new stream's quotes on until it ends.
    fn forward(
        &self,
        adapter: Arc<dyn ProviderAdapter>,
        assets: Vec<AssetId>,
        handle: SubscriptionHandle,
        mut rx: mpsc::Receiver<Quote>,
    ) -> ActiveStream {
        let activity = Arc::new(Activity {
            last_quote_ms: AtomicI64::new(now_ms()),
            has_quoted: AtomicBool::new(false),
            ended: AtomicBool::new(false),
        });
        let (out, provider, seen) = (self.out.clone(), adapter.id(), activity.clone());
        tokio::spawn(async move {
            while let Some(quote) = rx.recv().await {
                seen.last_quote_ms.store(now_ms(), Ordering::SeqCst);
                seen.has_quoted.store(true, Ordering::SeqCst);
                out.receive(provider, quote);
            }
            // Nobody looks at this if the hub itself dropped the stream.
            seen.ended.store(true, Ordering::SeqCst);
        });
        ActiveStream {
            adapter,
            assets,
            activity,
            _handle: handle,
        }
    }

    /// Stage 1 of the periodic check (brief, no network): notices ended streams
    /// and lists the providers to probe, which are those that are silent or down.
    pub fn begin_health_check(&mut self, now: i64) -> HealthProbePlan {
        let mut adapters = Vec::new();
        let (out, timeout_ms) = (&self.out, self.quote_timeout_ms);
        self.streams.retain(|stream| {
            let id = stream.adapter.id();
            let mut shared = out.lock();
            if stream.activity.ended.load(Ordering::SeqCst) {
                tracing::warn!("{id} stopped streaming until its settings change");
                out.report(shared.health.block(id, true));
                return false;
            }
            if shared.health.link(id) != Link::Up || stream.is_silent(now, timeout_ms) {
                adapters.push(stream.adapter.clone());
            }
            true
        });
        HealthProbePlan {
            generation: self.generation,
            adapters,
        }
    }

    /// Stage 3, after [`execute_health_probes`]: updates health and switches
    /// providers where needed. Ignores results from before a watchlist change.
    pub async fn finish_health_check(&mut self, report: HealthProbeReport, now: i64) {
        if self.generation != report.generation {
            return;
        }
        for (id, healthy) in report.healthy {
            let Some(stream) = self.streams.iter().find(|s| s.adapter.id() == id) else {
                continue;
            };
            let has_backup = self.has_backup(stream);
            let silent = stream.is_silent(now, self.quote_timeout_ms);
            let mut shared = self.out.lock();
            if shared.health.link(id) == Link::Up {
                let dead = has_backup && stream.is_dead(now);
                if (silent && !healthy) || dead {
                    self.out.report(shared.health.mark_down(id));
                }
            } else if shared
                .health
                .probed(id, healthy && !(silent && stream.is_live()), now)
            {
                self.out
                    .report(shared.health.show(id, ProviderHealthState::Ok));
            }
        }
        self.reconcile().await;
    }

    /// Whether another provider could serve any of the stream's assets.
    fn has_backup(&self, stream: &ActiveStream) -> bool {
        let shared = self.out.lock();
        stream.assets.iter().any(|asset| {
            self.candidates(asset).any(|a| {
                a.id() != stream.adapter.id() && shared.health.link(a.id()) != Link::Blocked
            })
        })
    }

    /// Runs all three stages in a row.
    pub async fn check_health_and_reconcile(&mut self, now: i64) {
        let plan = self.begin_health_check(now);
        let report = execute_health_probes(plan).await;
        self.finish_health_check(report, now).await;
    }
}

fn serves(adapter: &Arc<dyn ProviderAdapter>, asset: &AssetId) -> bool {
    adapter.exchanges().contains(&asset.exchange())
}

/// False when the user has simply not set the provider up.
fn is_set_up(error: &AdapterError) -> bool {
    !matches!(
        error,
        AdapterError::KeyMissing | AdapterError::ServiceNotInstalled
    )
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}
