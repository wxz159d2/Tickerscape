//! Signals without a market (decision 0024): slow, made-up weather for people who
//! want a living picture and do not follow prices.
//!
//! They use the same keys as the watchlist signals, so every theme and binding works
//! unchanged. They depend only on the clock: nothing is stored and nothing is fetched.

use crate::{downside, sig, SignalValue, CHANGE_SOFTNESS};
use serde::{Deserialize, Serialize};

/// The character of the day, chosen with one click.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mood {
    /// Wanders through everything the picture can do.
    #[default]
    Wander,
    Serene,
    Sunny,
    Lively,
    Misty,
}

/// Resting level and how far it drifts to either side.
type Drift = (f64, f64);

struct Shape {
    /// In daily sigmas, like `watchlist.strength`.
    strength: Drift,
    volatility: Drift,
    pace: Drift,
}

impl Mood {
    fn shape(self) -> Shape {
        let (strength, volatility, pace) = match self {
            Self::Wander => ((0.2, 2.1), (0.42, 0.3), (0.0, 0.8)),
            Self::Serene => ((0.2, 0.5), (0.18, 0.1), (-0.45, 0.25)),
            Self::Sunny => ((1.5, 0.6), (0.35, 0.15), (0.05, 0.35)),
            Self::Lively => ((0.6, 1.0), (0.7, 0.2), (0.45, 0.5)),
            Self::Misty => ((-1.35, 0.5), (0.35, 0.15), (-0.1, 0.35)),
        };
        Shape {
            strength,
            volatility,
            pace,
        }
    }
}

/// Smooth wandering between -1 and 1. The periods share no small multiple, so
/// the same stretch does not come back within a day.
fn drift(elapsed: i64, seed: f64) -> f64 {
    let minutes = elapsed as f64 / 60_000.0;
    let wave = |period: f64, k: f64| (minutes / period * std::f64::consts::TAU + seed * k).sin();
    0.5 * wave(47.0, 1.0) + 0.3 * wave(18.7, 2.3) + 0.2 * wave(7.1, 3.9)
}

/// The signals of `mood`, `elapsed` ms after it was chosen or the app started.
/// It opens bright and calm: the first look should be a good one.
pub fn ambient(mood: Mood, elapsed: i64) -> Vec<SignalValue> {
    let shape = mood.shape();
    let at = |(rest, reach): Drift, seed: f64| rest + reach * drift(elapsed, seed);
    let strength = at(shape.strength, 0.7);
    let change = (strength / CHANGE_SOFTNESS).tanh();
    let volatility = at(shape.volatility, 2.9).clamp(0.0, 1.0);
    let pace = at(shape.pace, 5.3).clamp(-1.0, 1.0);
    vec![
        sig("watchlist.strength".into(), strength, -3.0, 3.0),
        sig("watchlist.change".into(), change, -1.0, 1.0),
        sig("watchlist.breadth".into(), 0.5 + 0.42 * change, 0.0, 1.0),
        sig("watchlist.downside".into(), downside(strength), 0.0, 1.0),
        // Never fully still, never closed.
        sig("watchlist.closed".into(), 0.1, 0.0, 1.0),
        sig("watchlist.volatility".into(), volatility, 0.0, 1.0),
        sig("watchlist.volume_pace".into(), pace, -1.0, 1.0),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    const MOODS: [Mood; 5] = [
        Mood::Wander,
        Mood::Serene,
        Mood::Sunny,
        Mood::Lively,
        Mood::Misty,
    ];

    /// Values of one signal over a day, every ten seconds.
    fn day(mood: Mood, key: &str) -> Vec<f64> {
        let value = |t: i64| {
            let all = ambient(mood, t * 10_000);
            all.into_iter().find(|s| s.key == key).unwrap().value
        };
        (0..8640).map(value).collect()
    }

    fn mean(values: &[f64]) -> f64 {
        values.iter().sum::<f64>() / values.len() as f64
    }

    #[test]
    fn stays_in_range_and_never_jumps() {
        for mood in MOODS {
            for s in ambient(mood, 0) {
                let values = day(mood, &s.key);
                assert!(
                    values.iter().all(|v| (s.min..=s.max).contains(v)),
                    "{}",
                    s.key
                );
                let step = values.windows(2).map(|w| (w[1] - w[0]).abs());
                let largest = step.fold(0.0, f64::max) / (s.max - s.min);
                assert!(largest < 0.05, "{mood:?} {} jumps by {largest}", s.key);
            }
        }
    }

    #[test]
    fn wandering_opens_bright_and_calm() {
        let first_minutes = &day(Mood::Wander, "watchlist.change")[..18];
        assert!(first_minutes.iter().all(|v| *v > 0.6));
        assert!(day(Mood::Wander, "watchlist.volatility")[0] < 0.6);
    }

    #[test]
    fn moods_look_different() {
        let change = |m| mean(&day(m, "watchlist.change"));
        assert!(change(Mood::Sunny) > 0.6);
        assert!(change(Mood::Misty) < -0.55);
        assert!(change(Mood::Serene).abs() < 0.25);
        let busy = |m| mean(&day(m, "watchlist.volatility"));
        assert!(busy(Mood::Lively) > busy(Mood::Serene) + 0.4);
        let wander = day(Mood::Wander, "watchlist.change");
        assert!(wander.iter().any(|v| *v > 0.8) && wander.iter().any(|v| *v < -0.7));
    }

    #[test]
    fn special_moments_are_rare_but_happen() {
        // Share of the day in which the rally event's condition holds.
        let share = |m: Mood, key: &str, at: f64| {
            let v = day(m, key);
            v.iter().filter(|x| **x >= at).count() as f64 / v.len() as f64
        };
        let wander = share(Mood::Wander, "watchlist.strength", 2.0);
        assert!(wander > 0.0 && wander < 0.1, "{wander}");
        assert_eq!(share(Mood::Serene, "watchlist.strength", 2.0), 0.0);
        let surges = share(Mood::Lively, "watchlist.volume_pace", 0.75);
        assert!(surges > 0.02 && surges < 0.4, "{surges}");
    }
}
