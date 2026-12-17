//! Provider health (`data://health`) and which providers may serve quotes.

use serde::Serialize;
use std::collections::BTreeMap;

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

/// Whether the hub may rely on a provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Link {
    Up,
    /// Unreachable. Its stream keeps reconnecting by itself while a backup serves.
    Down {
        /// Since when probes have succeeded again without a break.
        healthy_since: Option<i64>,
    },
    /// Cannot work until the user changes something, such as a wrong key.
    /// Never retried automatically.
    Blocked,
}

/// Remembers every provider's link and the last state shown to the user.
#[derive(Debug)]
pub(crate) struct Health {
    /// How long a provider must stay healthy before it takes over again, so a
    /// flickering one does not cause constant switching.
    recovery_hold_ms: i64,
    links: BTreeMap<&'static str, Link>,
    shown: BTreeMap<&'static str, ProviderHealthState>,
}

impl Health {
    pub fn new(recovery_hold_ms: i64) -> Self {
        Self {
            recovery_hold_ms: recovery_hold_ms.max(0),
            links: BTreeMap::new(),
            shown: BTreeMap::new(),
        }
    }

    pub fn link(&self, provider: &str) -> Link {
        self.links.get(provider).copied().unwrap_or(Link::Up)
    }

    /// Returns an event only when the state changed.
    pub fn show(
        &mut self,
        provider: &'static str,
        state: ProviderHealthState,
    ) -> Option<HealthEvent> {
        (self.shown.insert(provider, state) != Some(state)).then_some(HealthEvent {
            provider,
            state,
            quota_left: None,
        })
    }

    pub fn mark_up(&mut self, provider: &'static str) {
        self.links.insert(provider, Link::Up);
    }

    pub fn mark_down(&mut self, provider: &'static str) -> Option<HealthEvent> {
        let down = Link::Down {
            healthy_since: None,
        };
        self.links.insert(provider, down);
        self.show(provider, ProviderHealthState::Down)
    }

    /// `set_up` is false for a provider the user has not set up. That is no
    /// failure, so it is only shown if the provider worked before.
    pub fn block(&mut self, provider: &'static str, set_up: bool) -> Option<HealthEvent> {
        self.links.insert(provider, Link::Blocked);
        if !set_up && !self.shown.contains_key(provider) {
            return None;
        }
        self.show(provider, ProviderHealthState::Down)
    }

    /// The user changed something, so blocked providers get another chance.
    pub fn unblock_all(&mut self) {
        self.links.retain(|_, link| *link != Link::Blocked);
    }

    /// Records a probe of a provider that is down. Returns true once it has
    /// been healthy long enough to serve again.
    pub fn probed(&mut self, provider: &'static str, healthy: bool, now_ms: i64) -> bool {
        let Some(Link::Down { healthy_since }) = self.links.get_mut(provider) else {
            return false;
        };
        if !healthy {
            *healthy_since = None;
            return false;
        }
        let since = *healthy_since.get_or_insert(now_ms);
        let recovered = now_ms - since >= self.recovery_hold_ms;
        if recovered {
            self.mark_up(provider);
        }
        recovered
    }

    pub fn snapshot(&self) -> Vec<HealthEvent> {
        self.shown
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
    fn recovery_must_last_before_switching_back() {
        let mut health = Health::new(30_000);
        let event = health.mark_down("p").unwrap();
        assert_eq!(event.state, ProviderHealthState::Down);
        assert!(health.mark_down("p").is_none(), "only changes are events");

        assert!(!health.probed("p", true, 10_000));
        assert!(!health.probed("p", true, 35_000));
        // A failure in between starts the wait again.
        assert!(!health.probed("p", false, 36_000));
        assert!(!health.probed("p", true, 40_000));
        assert!(!health.probed("p", true, 69_999));
        assert!(health.probed("p", true, 70_000));
        assert_eq!(health.link("p"), Link::Up);
    }

    #[test]
    fn blocked_providers_wait_for_the_user() {
        let mut health = Health::new(0);
        assert!(health.block("no_key", false).is_none());
        assert!(health.block("bad_key", true).is_some());
        assert!(!health.probed("bad_key", true, 1));
        assert_eq!(health.link("bad_key"), Link::Blocked);
        health.unblock_all();
        assert_eq!(health.link("bad_key"), Link::Up);
    }
}
