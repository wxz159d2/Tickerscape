use super::*;
use async_trait::async_trait;
use rust_decimal::Decimal;
use std::sync::atomic::AtomicUsize;
use tickerscape_provider::*;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    /// Sends one quote per asset, then waits.
    Works,
    /// Stays open and sends nothing, like an adapter that keeps reconnecting.
    Offline,
    /// Ends by itself, like SinoPac after a wrong key.
    Ends,
    KeyMissing,
}

struct Fake {
    id: &'static str,
    exchanges: &'static [&'static str],
    market: Market,
    price: i64,
    mode: Mutex<Mode>,
    subscribed: AtomicUsize,
    /// The current stream, to send more quotes.
    stream: Mutex<Option<(QuoteSender, Vec<AssetId>)>>,
}

impl Fake {
    fn new(
        id: &'static str,
        exchanges: &'static [&'static str],
        price: i64,
        mode: Mode,
    ) -> Arc<Self> {
        Arc::new(Self {
            id,
            exchanges,
            market: if exchanges == ["TWSE"] {
                Market::TwStock
            } else {
                Market::Crypto
            },
            price,
            mode: Mutex::new(mode),
            subscribed: AtomicUsize::new(0),
            stream: Mutex::default(),
        })
    }

    fn set(&self, mode: Mode) {
        *self.mode.lock().unwrap() = mode;
    }

    fn mode(&self) -> Mode {
        *self.mode.lock().unwrap()
    }

    fn subscribed(&self) -> usize {
        self.subscribed.load(Ordering::SeqCst)
    }

    fn quote(&self, asset: AssetId) -> Quote {
        Quote {
            asset,
            price: Decimal::from(self.price),
            change_pct: 1.0,
            volume: None,
            ts: 0,
            delayed: false,
            day_high: None,
            day_low: None,
            volume_delta: None,
            volume_is_ticks: false,
        }
    }

    /// Sends quotes on the stream that is already open.
    async fn speak(&self) {
        let (tx, assets) = self.stream.lock().unwrap().clone().unwrap();
        for a in assets {
            tx.send(self.quote(a)).await.unwrap();
        }
        settle().await;
    }
}

#[async_trait]
impl ProviderAdapter for Fake {
    fn id(&self) -> &'static str {
        self.id
    }
    fn markets(&self) -> &[Market] {
        std::slice::from_ref(&self.market)
    }
    fn exchanges(&self) -> &[&'static str] {
        self.exchanges
    }
    fn needs_key(&self) -> bool {
        true
    }
    fn license(&self) -> LicenseInfo {
        LicenseInfo {
            tier: LicenseTier::PublicData,
            needs_brokerage_account: false,
            delayed: self.id == "closing_prices",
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
    /// Like real ones, refuses when asked without a key.
    async fn test(&self, _: Option<&Secret>) -> Result<ProviderTestResult, AdapterError> {
        Ok(ProviderTestResult::InvalidKey)
    }
    async fn probe(&self) -> Result<ProviderTestResult, AdapterError> {
        Ok(match self.mode() {
            Mode::Works => ProviderTestResult::Ok {
                realtime: true,
                asset_count: None,
                quota_left: None,
            },
            _ => ProviderTestResult::Unreachable,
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
        self.subscribed.fetch_add(1, Ordering::SeqCst);
        let mode = self.mode();
        if mode == Mode::KeyMissing {
            return Err(AdapterError::KeyMissing);
        }
        let (handle, _) = SubscriptionHandle::new();
        if mode == Mode::Ends {
            return Ok(handle);
        }
        *self.stream.lock().unwrap() = Some((tx.clone(), assets.to_vec()));
        if mode == Mode::Works {
            for a in assets {
                let _ = tx.send(self.quote(a.clone())).await;
            }
        }
        Ok(handle)
    }
}

fn id(s: &str) -> AssetId {
    s.parse().unwrap()
}

/// Lets the forwarding tasks run.
async fn settle() {
    tokio::time::sleep(Duration::from_millis(30)).await;
}

fn drain(rx: &mut broadcast::Receiver<Quote>) -> Vec<String> {
    std::iter::from_fn(|| rx.try_recv().ok())
        .map(|q| q.price.to_string())
        .collect()
}

const BTC: &str = "BINANCE:BTCUSDT";
const MINUTE: i64 = 60_000;
/// 10:00 in Taipei on 2026-12-25. The day before is an ordinary one.
const HOLIDAY: i64 = 1_798_164_000_000;

/// Quotes time out after 90 s; recovery takes 30 s.
fn hub(adapters: &[&Arc<Fake>]) -> DataHub {
    let mut hub = DataHub::new();
    for a in adapters {
        hub.register((*a).clone());
    }
    hub
}

fn served_by(hub: &DataHub, asset: &str) -> &'static str {
    hub.route(&id(asset)).unwrap().id()
}

fn state(hub: &DataHub, provider: &str) -> Option<ProviderHealthState> {
    let all = hub.health_snapshot();
    all.iter().find(|e| e.provider == provider).map(|e| e.state)
}

/// Pretends the provider's last quote came at `time`.
fn quoted_at(hub: &DataHub, provider: &str, time: i64) {
    let stream = hub.streams.iter().find(|s| s.adapter.id() == provider);
    let activity = &stream.unwrap().activity;
    activity.last_quote_ms.store(time, Ordering::SeqCst);
}

#[tokio::test]
async fn routes_by_exchange_and_fans_out() {
    let first = Fake::new("first", &["BINANCE"], 100, Mode::Works);
    let second = Fake::new("second", &["BINANCE", "COINBASE"], 200, Mode::Works);
    let mut hub = hub(&[&first, &second]);
    let mut rx = hub.quotes();
    let list = [id(BTC), id("COINBASE:BTC-USD"), id("TWSE:2330")];
    let errors = hub.set_watchlist(&list).await;
    assert!(
        matches!(errors.as_slice(), [WatchError::NoProvider(a)] if a.to_string() == "TWSE:2330")
    );
    settle().await;
    let mut got = drain(&mut rx);
    got.sort();
    assert_eq!(got, ["100", "200"]);
    assert!(hub.latest(&id(BTC)).is_some());
    assert_eq!(served_by(&hub, BTC), "first");
    assert_eq!(served_by(&hub, "COINBASE:BTC-USD"), "second");
}

#[tokio::test]
async fn backup_serves_until_the_first_choice_is_stable_again() {
    let main = Fake::new("main", &["BINANCE"], 1, Mode::Works);
    let backup = Fake::new("backup", &["BINANCE"], 2, Mode::Works);
    let mut hub = hub(&[&main, &backup]);
    let mut rx = hub.quotes();
    assert!(hub.set_watchlist(&[id(BTC)]).await.is_empty());
    settle().await;
    assert_eq!(drain(&mut rx), ["1"]);

    // Quiet but reachable: nothing changes.
    let t = now_ms() + 2 * MINUTE;
    hub.check_health_and_reconcile(t).await;
    assert_eq!((served_by(&hub, BTC), backup.subscribed()), ("main", 0));

    // Quiet and unreachable: the backup takes over.
    main.set(Mode::Offline);
    hub.check_health_and_reconcile(t).await;
    settle().await;
    assert_eq!(drain(&mut rx), ["2"]);
    assert_eq!(served_by(&hub, BTC), "backup");
    assert_eq!(state(&hub, "main"), Some(ProviderHealthState::Down));

    // Reachable again, but its quote feed is still dead.
    main.set(Mode::Works);
    for i in 0..5 {
        hub.check_health_and_reconcile(t + i * 15_000).await;
    }
    assert_eq!(served_by(&hub, BTC), "backup");

    // Back again, by its own reconnecting. Its quotes wait meanwhile.
    let t = t + 2 * MINUTE;
    main.speak().await;
    quoted_at(&hub, "main", t);
    hub.check_health_and_reconcile(t + 1_000).await;
    hub.check_health_and_reconcile(t + 30_000).await;
    assert!(drain(&mut rx).is_empty());
    assert_eq!(served_by(&hub, BTC), "backup");
    hub.check_health_and_reconcile(t + 31_000).await;
    assert_eq!(drain(&mut rx), ["1"], "the waiting quote");
    assert_eq!(served_by(&hub, BTC), "main");
    assert_eq!(state(&hub, "main"), Some(ProviderHealthState::Ok));
    assert_eq!((main.subscribed(), backup.subscribed()), (1, 1));
    assert_eq!(hub.streams.len(), 1, "the backup has stopped");
}

#[tokio::test]
async fn a_dead_feed_is_replaced_even_if_probes_succeed() {
    let main = Fake::new("main", &["BINANCE"], 1, Mode::Works);
    let backup = Fake::new("backup", &["BINANCE"], 2, Mode::Works);
    let mut with_backup = hub(&[&main, &backup]);
    let mut alone = hub(&[&main]);
    for hub in [&mut with_backup, &mut alone] {
        hub.set_watchlist(&[id(BTC)]).await;
        settle().await;
        let t = now_ms();
        hub.check_health_and_reconcile(t + 4 * MINUTE).await;
        assert_eq!(state(hub, "main"), Some(ProviderHealthState::Ok));
        hub.check_health_and_reconcile(t + 6 * MINUTE).await;
    }
    assert_eq!(served_by(&with_backup, BTC), "backup");
    assert_eq!(state(&alone, "main"), Some(ProviderHealthState::Ok));
}

#[tokio::test]
async fn a_reachable_provider_without_quotes_keeps_its_turn() {
    let main = Fake::new("main", &["TWSE"], 1, Mode::Offline);
    let backup = Fake::new("backup", &["TWSE"], 2, Mode::Works);
    let mut hub = hub(&[&main, &backup]);
    hub.set_watchlist(&[id("TWSE:2330")]).await;
    main.set(Mode::Works); // Only probes succeed.
    for (now, waiting) in [(HOLIDAY, 60 * MINUTE), (HOLIDAY - 24 * 60 * MINUTE, MINUTE)] {
        quoted_at(&hub, "main", now - waiting);
        hub.check_health_and_reconcile(now).await;
        assert_eq!(served_by(&hub, "TWSE:2330"), "main");
    }
}

#[tokio::test]
async fn closing_prices_may_be_quiet_for_hours() {
    let main = Fake::new("main", &["BINANCE"], 1, Mode::Offline);
    let backup = Fake::new("closing_prices", &["BINANCE"], 2, Mode::Works);
    let mut hub = hub(&[&main, &backup]);
    hub.set_watchlist(&[id(BTC)]).await;
    let t = now_ms();
    for i in 1..60 {
        hub.check_health_and_reconcile(t + i * MINUTE).await;
        settle().await;
        assert_eq!(served_by(&hub, BTC), "closing_prices");
    }
    let quiet = state(&hub, "closing_prices");
    assert_eq!(quiet, Some(ProviderHealthState::Ok));
}

#[tokio::test]
async fn an_outage_without_backup_never_subscribes_again() {
    let only = Fake::new("only", &["BINANCE"], 1, Mode::Offline);
    let mut hub = hub(&[&only]);
    let mut rx = hub.quotes();
    hub.set_watchlist(&[id(BTC)]).await;
    for i in 1..20 {
        hub.check_health_and_reconcile(now_ms() + i * MINUTE).await;
    }
    assert_eq!(only.subscribed(), 1);
    assert_eq!(state(&hub, "only"), Some(ProviderHealthState::Down));
    // Its own reconnecting succeeds: nothing to wait for.
    only.speak().await;
    assert_eq!(drain(&mut rx), ["1"]);
    assert_eq!(state(&hub, "only"), Some(ProviderHealthState::Ok));
}

#[tokio::test]
async fn a_stream_that_ended_waits_for_the_user() {
    let main = Fake::new("main", &["BINANCE", "TWSE"], 1, Mode::Ends);
    let backup = Fake::new("backup", &["BINANCE"], 2, Mode::Works);
    let mut hub = hub(&[&main, &backup]);
    let mut rx = hub.quotes();
    let list = [id(BTC), id("TWSE:2330")];
    hub.set_watchlist(&list).await;
    settle().await;
    for i in 0..20 {
        hub.check_health_and_reconcile(now_ms() + i * MINUTE).await;
    }
    settle().await;
    assert_eq!((main.subscribed(), backup.subscribed()), (1, 1));
    assert_eq!(drain(&mut rx), ["2"]);
    assert_eq!(state(&hub, "main"), Some(ProviderHealthState::Down));

    // Saving a corrected key sets the watchlist again.
    main.set(Mode::Works);
    hub.set_watchlist(&list).await;
    settle().await;
    assert_eq!(drain(&mut rx), ["1", "1"]);
    assert_eq!(served_by(&hub, BTC), "main");
}

#[tokio::test]
async fn uses_the_next_provider_when_the_first_is_not_set_up() {
    let main = Fake::new("main", &["NASDAQ"], 1, Mode::KeyMissing);
    let backup = Fake::new("backup", &["NASDAQ"], 2, Mode::Works);
    let mut hub = hub(&[&main, &backup]);
    let mut rx = hub.quotes();
    let list = [id("NASDAQ:AAPL")];
    assert!(hub.set_watchlist(&list).await.is_empty());
    settle().await;
    assert_eq!(drain(&mut rx), ["2"]);
    assert_eq!(served_by(&hub, "NASDAQ:AAPL"), "backup");
    assert_eq!(state(&hub, "main"), None, "not set up is no failure");

    backup.set(Mode::KeyMissing);
    let errors = hub.set_watchlist(&list).await;
    assert!(matches!(
        errors.as_slice(),
        [WatchError::Adapter {
            provider: "main",
            error: AdapterError::KeyMissing
        }]
    ));
    assert_eq!(served_by(&hub, "NASDAQ:AAPL"), "main");
}

#[tokio::test]
async fn when_all_are_down_the_first_to_speak_serves() {
    let main = Fake::new("main", &["BINANCE"], 1, Mode::Offline);
    let backup = Fake::new("backup", &["BINANCE"], 2, Mode::Offline);
    let mut hub = hub(&[&main, &backup]);
    let mut rx = hub.quotes();
    hub.set_watchlist(&[id(BTC)]).await;
    let t = now_ms() + MINUTE;
    hub.check_health_and_reconcile(t).await;
    hub.check_health_and_reconcile(t).await;
    assert_eq!(state(&hub, "backup"), Some(ProviderHealthState::Down));
    backup.speak().await;
    assert_eq!(drain(&mut rx), ["2"]);
    hub.check_health_and_reconcile(t).await;
    assert_eq!(served_by(&hub, BTC), "backup");
    assert_eq!((main.subscribed(), backup.subscribed()), (1, 1));
}

#[tokio::test]
async fn silence_is_normal_while_the_market_is_closed() {
    let main = Fake::new("main", &["TWSE"], 1, Mode::Works);
    let mut hub = hub(&[&main]);
    hub.set_watchlist(&[id("TWSE:2330")]).await;
    settle().await;
    main.set(Mode::Offline);
    let activity = hub.streams[0].activity.clone();
    for (now, expected) in [
        (HOLIDAY, ProviderHealthState::Ok),
        (HOLIDAY - 24 * 60 * MINUTE, ProviderHealthState::Down),
    ] {
        let before = now - 10 * MINUTE;
        activity.last_quote_ms.store(before, Ordering::SeqCst);
        hub.check_health_and_reconcile(now).await;
        assert_eq!(state(&hub, "main"), Some(expected));
    }
}

#[tokio::test]
async fn results_from_before_a_watchlist_change_are_ignored() {
    let main = Fake::new("main", &["BINANCE"], 1, Mode::Offline);
    let mut hub = hub(&[&main]);
    hub.set_watchlist(&[id(BTC)]).await;
    let t = now_ms() + 2 * MINUTE;
    let report = execute_health_probes(hub.begin_health_check(t)).await;
    hub.set_watchlist(&[id("BINANCE:ETHUSDT")]).await;
    hub.finish_health_check(report, t).await;
    assert_eq!(state(&hub, "main"), None);
}

#[tokio::test]
async fn source_changes_fires_on_failover_and_failback() {
    let main = Fake::new("main", &["BINANCE"], 100, Mode::Works);
    let backup = Fake::new("backup", &["BINANCE"], 200, Mode::Works);
    let mut hub = hub(&[&main, &backup]);
    let mut changes = hub.source_changes();
    let mut quotes = hub.quotes();

    hub.set_watchlist(&[id(BTC)]).await;
    settle().await;
    let first = quotes.try_recv().unwrap();
    assert_eq!(first.price, Decimal::from(100));
    assert!(changes.try_recv().is_err());

    // Primary goes offline and silent -> failover to backup emits BTC.
    main.set(Mode::Offline);
    let t = now_ms() + 2 * MINUTE;
    hub.check_health_and_reconcile(t).await;
    assert_eq!(changes.try_recv().unwrap(), id(BTC));

    // Primary recovers for the full recovery hold -> failback emits BTC again.
    let t2 = t + 2 * MINUTE;
    main.set(Mode::Works);
    main.speak().await;
    quoted_at(&hub, "main", t2);
    hub.check_health_and_reconcile(t2 + 1_000).await;
    assert!(changes.try_recv().is_err());
    hub.check_health_and_reconcile(t2 + 31_000).await;
    assert_eq!(changes.try_recv().unwrap(), id(BTC));
}

#[tokio::test]
async fn editing_the_watchlist_is_not_a_source_change() {
    // The preferred provider has no key, so each edit tries it and falls back.
    let main = Fake::new("main", &["BINANCE"], 100, Mode::KeyMissing);
    let backup = Fake::new("backup", &["BINANCE"], 200, Mode::Works);
    let mut hub = hub(&[&main, &backup]);
    let mut changes = hub.source_changes();

    hub.set_watchlist(&[id(BTC)]).await;
    settle().await;
    assert!(changes.try_recv().is_err());

    hub.set_watchlist(&[id(BTC), id("BINANCE:ETHUSDT")]).await;
    settle().await;
    assert!(changes.try_recv().is_err());

    // A key for the preferred provider does move the asset over.
    main.set(Mode::Works);
    hub.set_watchlist(&[id(BTC)]).await;
    settle().await;
    assert_eq!(changes.try_recv().unwrap(), id(BTC));
    assert!(changes.try_recv().is_err());
}
