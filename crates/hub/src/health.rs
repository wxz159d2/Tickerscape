//! Provider health events (`data://health`) and anti-flap failover tracking (W02).

use serde::Serialize;
use std::collections::BTreeMap;
use tickerscape_provider::{is_market_closed, Market};

/// Connection health state matching `docs/contracts/ipc.md` (`data://health`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderHealthState {
    Ok,
    Delayed,
    Down,
}

/// Payload emitted as `data://health`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthEvent {
    pub provider: &'static str,
    pub state: ProviderHealthState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quota_left: Option<u32>,
}

/// Tracks primary/backup failover with hysteresis so a flickering primary
/// does not cause rapid back-and-forth switching.
#[derive(Debug)]
pub struct FallbackTracker {
    /// Minimum continuous healthy duration before switching back from backup to primary.
    recovery_hold_ms: i64,
    /// Primary provider id -> timestamp when it became healthy again (or `None` if still down).
    failed_primaries: BTreeMap<&'static str, Option<i64>>,
    /// Last emitted health state per provider to suppress duplicate events.
    last_state: BTreeMap<&'static str, ProviderHealthState>,
}

impl Default for FallbackTracker {
    fn default() -> Self {
        Self::new(30_000)
    }
}

impl FallbackTracker {
    pub fn new(recovery_hold_ms: i64) -> Self {
        Self {
            recovery_hold_ms: recovery_hold_ms.max(0),
            failed_primaries: BTreeMap::new(),
            last_state: BTreeMap::new(),
        }
    }

    /// Records a health state transition and returns `Some(HealthEvent)` only when
    /// the state changed (or quota changed).
    pub fn record_state(
        &mut self,
        provider: &'static str,
        state: ProviderHealthState,
        quota_left: Option<u32>,
    ) -> Option<HealthEvent> {
        let prev = self.last_state.insert(provider, state);
        if prev == Some(state) && quota_left.is_none() {
            return None;
        }
        Some(HealthEvent {
            provider,
            state,
            quota_left,
        })
    }

    /// Marks `primary` as down so routing switches to the next available backup.
    pub fn mark_down(&mut self, primary: &'static str) -> Option<HealthEvent> {
        self.failed_primaries.insert(primary, None);
        self.record_state(primary, ProviderHealthState::Down, None)
    }

    /// Evaluates a quote timeout for `provider` serving `market` at `now_ms`.
    /// When the market is closed, silence is expected and never marks the provider down.
    pub fn check_timeout(
        &mut self,
        provider: &'static str,
        market: Market,
        last_quote_ms: i64,
        now_ms: i64,
        timeout_ms: i64,
    ) -> Option<HealthEvent> {
        if is_market_closed(market, now_ms) {
            return None;
        }
        if now_ms - last_quote_ms >= timeout_ms {
            return self.mark_down(provider);
        }
        None
    }

    /// Returns `true` if `primary` is currently failed over to a backup.
    pub fn is_failed_over(&self, primary: &'static str) -> bool {
        self.failed_primaries.contains_key(primary)
    }

    /// Reports a healthy heartbeat/probe from a previously down `primary`.
    /// Returns `true` ONLY once `primary` has stayed healthy continuously for
    /// `recovery_hold_ms`, preventing flapping on brief recoveries.
    pub fn report_recovery(&mut self, primary: &'static str, now_ms: i64) -> bool {
        let Some(healthy_since) = self.failed_primaries.get_mut(primary) else {
            return false;
        };
        match *healthy_since {
            None => {
                *healthy_since = Some(now_ms);
                false
            }
            Some(since) if now_ms - since >= self.recovery_hold_ms => {
                self.failed_primaries.remove(primary);
                true
            }
            Some(_) => false,
        }
    }

    /// Resets any pending recovery timer if `primary` drops again during hold-off.
    pub fn reset_recovery(&mut self, primary: &'static str) {
        if let Some(slot) = self.failed_primaries.get_mut(primary) {
            *slot = None;
        }
    }

    /// Returns all currently failed-over primary provider ids.
    pub fn failed_primaries(&self) -> Vec<&'static str> {
        self.failed_primaries.keys().copied().collect()
    }

    /// Snapshot of every tracked provider's latest health state (`get_health`).
    pub fn snapshot(&self) -> Vec<HealthEvent> {
        self.last_state
            .iter()
            .map(|(&provider, &state)| HealthEvent {
                provider,
                state,
                quota_left: None,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anti_flap_hysteresis_requires_sustained_recovery_before_switchback() {
        let mut tracker = FallbackTracker::new(30_000);
        let ev = tracker.mark_down("primary").unwrap();
        assert_eq!(ev.state, ProviderHealthState::Down);
        assert!(tracker.is_failed_over("primary"));

        // First healthy probe starts the hold timer, does NOT switch back yet
        assert!(!tracker.report_recovery("primary", 10_000));
        assert!(tracker.is_failed_over("primary"));

        // Still inside 30s hold window
        assert!(!tracker.report_recovery("primary", 35_000));
        assert!(tracker.is_failed_over("primary"));

        // Flicker resets the hold timer!
        tracker.reset_recovery("primary");
        assert!(!tracker.report_recovery("primary", 40_000));
        assert!(!tracker.report_recovery("primary", 69_999));

        // Sustained 30s healthy from 40_000 -> switches back at 70_000
        assert!(tracker.report_recovery("primary", 70_000));
        assert!(!tracker.is_failed_over("primary"));
    }

    #[test]
    fn timeout_marks_open_market_down_but_ignores_closed_market_silence() {
        let mut tracker = FallbackTracker::new(10_000);
        // Crypto is always open: 65s silence exceeds 60s timeout -> Down
        let ev = tracker.check_timeout("binance", Market::Crypto, 0, 65_000, 60_000);
        assert_eq!(ev.unwrap().state, ProviderHealthState::Down);

        // Taiwan stock on 2026-12-25 (official holiday) 10:00 TST (02:00 UTC) -> Closed!
        // Silence must NOT mark shioaji Down.
        let holiday_ms = 1_798_164_000_000; // 2026-12-25 02:00 UTC
        let ev_closed = tracker.check_timeout(
            "shioaji",
            Market::TwStock,
            holiday_ms - 120_000,
            holiday_ms,
            60_000,
        );
        assert!(ev_closed.is_none());
        assert!(!tracker.is_failed_over("shioaji"));
    }
}
