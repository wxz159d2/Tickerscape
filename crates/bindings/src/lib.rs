//! Binding engine (W06): maps signals to the 0..1 visual params a theme
//! declares, applies curves and smoothing, and fires theme events.
//!
//! Themes only ever receive the output of this crate (param name → 0..1, and
//! event names), never asset ids or prices; see AGENTS.md section 5.

mod codebook;

pub use codebook::{
    Binding, Codebook, Condition, Curve, EventRule, Op, ParseError, Span, CODEBOOK_VERSION,
};

use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use tickerscape_signals::SignalValue;

const DEFAULT_COOLDOWN_MS: u64 = 5 * 60_000;
const SIGMOID_STEEPNESS: f64 = 8.0;
const DEFAULT_STEPS: f64 = 5.0;
/// Volume signals (decision 0023). They only exist while volume is trustworthy.
const VOLUME_SIGNAL_SUFFIX: &str = ".volume_pace";

/// What the core sends to the theme on each tick (theme-protocol `params` and `event`).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Frame {
    pub params: BTreeMap<String, f64>,
    pub events: Vec<String>,
}

#[derive(Debug, Clone, Copy)]
struct EventState {
    armed: bool,
    last_played: Option<i64>,
    /// When the condition started holding continuously (Unix ms), for `hold`.
    held_since: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct BindingEngine {
    codebook: Codebook,
    /// Params the theme declared in its manifest; others are dropped.
    declared: BTreeSet<String>,
    /// Smoothed value per binding index.
    state: Vec<Option<f64>>,
    last_tick: Option<i64>,
    /// Per event rule state.
    events: Vec<EventState>,
}

impl BindingEngine {
    pub fn new(codebook: Codebook, declared: impl IntoIterator<Item = String>) -> Self {
        let n = codebook.bindings.len();
        let e = codebook.events.len();
        Self {
            codebook,
            declared: declared.into_iter().collect(),
            state: vec![None; n],
            last_tick: None,
            events: vec![
                EventState {
                    armed: true,
                    last_played: None,
                    held_since: None,
                };
                e
            ],
        }
    }

    /// Forgets the smoothed values, so the next tick shows its signals at once.
    /// Events keep their cooldown.
    pub fn restart(&mut self) {
        self.state.fill(None);
        self.last_tick = None;
    }

    pub fn codebook(&self) -> &Codebook {
        &self.codebook
    }

    /// Bindings whose param the theme does not declare; the UI can warn about them.
    pub fn undeclared_params(&self) -> Vec<&str> {
        self.codebook
            .bindings
            .iter()
            .map(|b| b.param.as_str())
            .filter(|p| !self.declared.contains(*p))
            .collect()
    }

    /// Advances to `now` (Unix ms) with the latest signals. Signals that are
    /// missing this tick keep their binding at its last value, except volume pace,
    /// which glides back to normal: after the close it would otherwise stay high.
    pub fn tick(&mut self, signals: &[SignalValue], now: i64) -> Frame {
        let by_key: BTreeMap<&str, &SignalValue> =
            signals.iter().map(|s| (s.key.as_str(), s)).collect();
        let dt = self
            .last_tick
            .map(|t| (now - t).max(0) as f64)
            .unwrap_or(0.0);
        self.last_tick = Some(now);

        // Several bindings may drive one param: average them.
        let mut sums: BTreeMap<&str, (f64, u32)> = BTreeMap::new();
        for (i, b) in self.codebook.bindings.iter().enumerate() {
            if !self.declared.contains(&b.param) {
                continue;
            }
            let target = match by_key.get(b.signal.as_str()) {
                Some(s) => Some(map_value(b, s)),
                None if b.signal.ends_with(VOLUME_SIGNAL_SUFFIX) && self.state[i].is_some() => {
                    Some(map_value(b, &normal_volume(&b.signal)))
                }
                None => None,
            };
            let current = match (self.state[i], target) {
                (None, Some(t)) => Some(t),
                (Some(prev), Some(t)) => Some(smooth(prev, t, dt, b.smooth)),
                (prev, None) => prev,
            };
            self.state[i] = current;
            if let Some(v) = current {
                let e = sums.entry(b.param.as_str()).or_insert((0.0, 0));
                e.0 += v;
                e.1 += 1;
            }
        }
        let params = sums
            .into_iter()
            .map(|(k, (sum, n))| (k.to_string(), sum / f64::from(n)))
            .collect();

        let mut events = Vec::new();
        for (i, rule) in self.codebook.events.iter().enumerate() {
            let Some(s) = by_key.get(rule.when.signal.as_str()) else {
                self.events[i].held_since = None;
                continue;
            };
            let holds = rule.when.op.holds(s.value, rule.when.value);
            let st = &mut self.events[i];
            let held_long_enough = if holds {
                let since = *st.held_since.get_or_insert(now);
                rule.hold.is_none_or(|h| now - since >= h.ms() as i64)
            } else {
                st.held_since = None;
                false
            };
            let cooldown = rule.cooldown.map_or(DEFAULT_COOLDOWN_MS, Span::ms) as i64;
            let cooled = st.last_played.is_none_or(|t| now - t >= cooldown);
            // A rule without `hold` that already holds on the first tick plays at once,
            // so the scene reflects the market as soon as the app opens.
            let fired = holds && held_long_enough && st.armed && cooled;
            if fired {
                events.push(rule.play.clone());
                st.last_played = Some(now);
                st.held_since = None;
            }
            let rearm_at = rule.rearm.unwrap_or(rule.when.value);
            st.armed = if fired {
                false
            } else {
                st.armed || !rule.when.op.holds(s.value, rearm_at)
            };
        }

        Frame { params, events }
    }
}

/// The pace of a normal minute: volume is neither above nor below its usual level.
fn normal_volume(key: &str) -> SignalValue {
    SignalValue {
        key: key.to_string(),
        value: 0.0,
        min: -1.0,
        max: 1.0,
    }
}

/// Signal value → 0..1 through range, invert and curve.
fn map_value(b: &Binding, s: &SignalValue) -> f64 {
    let [lo, hi] = b.range.unwrap_or([s.min, s.max]);
    let x = if hi > lo && s.value.is_finite() {
        ((s.value - lo) / (hi - lo)).clamp(0.0, 1.0)
    } else {
        0.5
    };
    let x = if b.invert { 1.0 - x } else { x };
    match b.curve {
        Curve::Linear => x,
        Curve::Sigmoid => {
            let f = |v: f64| 1.0 / (1.0 + (-SIGMOID_STEEPNESS * (v - 0.5)).exp());
            (f(x) - f(0.0)) / (f(1.0) - f(0.0))
        }
        Curve::Step => (x * (DEFAULT_STEPS - 1.0)).round() / (DEFAULT_STEPS - 1.0),
    }
}

/// Exponential approach with time constant `span`; no span means jump.
fn smooth(prev: f64, target: f64, dt_ms: f64, span: Option<Span>) -> f64 {
    match span {
        Some(s) if s.ms() > 0 => {
            let alpha = 1.0 - (-dt_ms / s.ms() as f64).exp();
            prev + (target - prev) * alpha
        }
        _ => target,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sig(key: &str, value: f64, min: f64, max: f64) -> SignalValue {
        SignalValue {
            key: key.into(),
            value,
            min,
            max,
        }
    }

    fn binding(signal: &str, param: &str, curve: Curve) -> Binding {
        Binding {
            signal: signal.into(),
            param: param.into(),
            curve,
            smooth: None,
            invert: false,
            range: None,
        }
    }

    fn engine(bindings: Vec<Binding>, events: Vec<EventRule>, declared: &[&str]) -> BindingEngine {
        BindingEngine::new(
            Codebook {
                version: CODEBOOK_VERSION,
                bindings,
                events,
            },
            declared.iter().map(|s| s.to_string()),
        )
    }

    #[test]
    fn curves_map_into_unit_range() {
        let s = |v| sig("a", v, -5.0, 5.0);
        let lin = binding("a", "p", Curve::Linear);
        assert_eq!(map_value(&lin, &s(0.0)), 0.5);
        assert_eq!(map_value(&lin, &s(99.0)), 1.0);
        let sg = binding("a", "p", Curve::Sigmoid);
        assert!(map_value(&sg, &s(-5.0)).abs() < 1e-12);
        assert!((map_value(&sg, &s(5.0)) - 1.0).abs() < 1e-12);
        assert!((map_value(&sg, &s(0.0)) - 0.5).abs() < 1e-12);
        // Small moves are amplified by the S-curve.
        assert!(map_value(&sg, &s(1.0)) > map_value(&lin, &s(1.0)));
        let st = binding("a", "p", Curve::Step);
        assert_eq!(map_value(&st, &s(1.4)), 0.75);
        let mut inv = binding("a", "p", Curve::Linear);
        inv.invert = true;
        inv.range = Some([0.0, 10.0]);
        assert_eq!(map_value(&inv, &s(2.5)), 0.75);
    }

    #[test]
    fn smoothing_and_undeclared_params() {
        let mut b = binding("a", "sun", Curve::Linear);
        b.smooth = Some(Span(10_000));
        let mut e = engine(
            vec![b, binding("a", "secret.price", Curve::Linear)],
            vec![],
            &["sun"],
        );
        assert_eq!(e.undeclared_params(), vec!["secret.price"]);

        let f = e.tick(&[sig("a", 0.0, 0.0, 1.0)], 0);
        assert_eq!(f.params.get("sun"), Some(&0.0));
        assert!(!f.params.contains_key("secret.price"));
        // One time constant later: about 63% of the way to 1.
        let f = e.tick(&[sig("a", 1.0, 0.0, 1.0)], 10_000);
        let v = f.params["sun"];
        assert!((v - (1.0 - (-1.0f64).exp())).abs() < 1e-9, "{v}");
        // Signal missing: value held.
        let f = e.tick(&[], 20_000);
        assert_eq!(f.params["sun"], v);
    }

    #[test]
    fn missing_volume_returns_to_normal() {
        let mut b = binding("watchlist.volume_pace", "rain", Curve::Linear);
        b.smooth = Some(Span(20_000));
        let mut e = engine(vec![b], vec![], &["rain"]);
        // Never had volume: the theme keeps its own default.
        assert!(!e.tick(&[], 0).params.contains_key("rain"));
        let busy = [sig("watchlist.volume_pace", 1.0, -1.0, 1.0)];
        assert_eq!(e.tick(&busy, 1_000).params["rain"], 1.0);
        // The market closes: glide, do not jump, and settle in the middle.
        let v = e.tick(&[], 11_000).params["rain"];
        assert!(v > 0.7 && v < 0.9, "{v}");
        let v = e.tick(&[], 400_000).params["rain"];
        assert!((v - 0.5).abs() < 1e-6, "{v}");
    }

    #[test]
    fn several_bindings_average() {
        let mut e = engine(
            vec![
                binding("a", "p", Curve::Linear),
                binding("b", "p", Curve::Linear),
            ],
            vec![],
            &["p"],
        );
        let f = e.tick(&[sig("a", 1.0, 0.0, 1.0), sig("b", 0.0, 0.0, 1.0)], 0);
        assert_eq!(f.params["p"], 0.5);
    }

    #[test]
    fn events_fire_on_rising_edge_with_cooldown() {
        let rule = EventRule {
            when: "gold.change_pct > 2%".parse().unwrap(),
            play: "egret_flyby".into(),
            cooldown: Some(Span(60_000)),
            rearm: None,
            hold: None,
        };
        let mut e = engine(vec![], vec![rule], &[]);
        let g = |v| [sig("gold.change_pct", v, -3.0, 3.0)];
        assert!(e.tick(&g(1.0), 0).events.is_empty());
        assert_eq!(e.tick(&g(2.5), 1_000).events, vec!["egret_flyby"]);
        assert!(e.tick(&g(2.6), 2_000).events.is_empty()); // still true, no edge
        assert!(e.tick(&g(1.0), 3_000).events.is_empty());
        assert!(e.tick(&g(2.5), 4_000).events.is_empty()); // cooling down
        assert!(e.tick(&g(1.0), 70_000).events.is_empty());
        assert_eq!(e.tick(&g(2.5), 71_000).events, vec!["egret_flyby"]);
    }

    #[test]
    fn rearm_needs_the_signal_to_go_back_and_first_tick_can_fire() {
        let rule = EventRule {
            when: "watchlist.strength <= -2".parse().unwrap(),
            play: "sickle_cut".into(),
            cooldown: Some(Span(1_000)),
            rearm: Some(-1.5),
            hold: None,
        };
        let mut e = engine(vec![], vec![rule], &[]);
        let z = |v| [sig("watchlist.strength", v, -3.0, 3.0)];
        // Already crashing when the app opens: plays at once.
        assert_eq!(e.tick(&z(-2.4), 0).events, vec!["sickle_cut"]);
        // Wobbling around the threshold does not replay it.
        assert!(e.tick(&z(-1.9), 10_000).events.is_empty());
        assert!(e.tick(&z(-2.1), 20_000).events.is_empty());
        // Back above -1.5 re-arms it.
        assert!(e.tick(&z(-1.2), 30_000).events.is_empty());
        assert_eq!(e.tick(&z(-2.2), 40_000).events, vec!["sickle_cut"]);
    }

    #[test]
    fn hold_requires_continuous_condition_and_respects_rearm_and_cooldown() {
        let rule = EventRule {
            when: "watchlist.volume_pace >= 0.75".parse().unwrap(),
            play: "volume_surge".into(),
            cooldown: Some(Span(600_000)),
            rearm: Some(0.4),
            hold: Some(Span(120_000)),
        };
        let mut e = engine(vec![], vec![rule], &[]);
        let p = |v| [sig("watchlist.volume_pace", v, -1.0, 1.0)];

        // Starts above 0.75 at t=0, drops at t=60s before reaching 2m hold -> never fires.
        assert!(e.tick(&p(0.80), 0).events.is_empty());
        assert!(e.tick(&p(0.85), 60_000).events.is_empty());
        assert!(e.tick(&p(0.70), 90_000).events.is_empty());

        // Holds continuously from t=100s to t=220s (2m) -> fires at t=220s.
        assert!(e.tick(&p(0.80), 100_000).events.is_empty());
        assert!(e.tick(&p(0.82), 219_000).events.is_empty());
        assert_eq!(e.tick(&p(0.82), 220_000).events, vec!["volume_surge"]);

        // Staying above rearm (0.4) does not re-arm even after cooldown.
        assert!(e.tick(&p(0.50), 900_000).events.is_empty());
        assert!(e.tick(&p(0.85), 910_000).events.is_empty());
        assert!(e.tick(&p(0.85), 1_050_000).events.is_empty());

        // Dropping below 0.4 re-arms, then holding 2m again fires.
        assert!(e.tick(&p(0.35), 1_100_000).events.is_empty());
        assert!(e.tick(&p(0.80), 1_110_000).events.is_empty());
        assert!(e.tick(&p(0.80), 1_229_000).events.is_empty());
        assert_eq!(e.tick(&p(0.80), 1_230_000).events, vec!["volume_surge"]);
    }
}
