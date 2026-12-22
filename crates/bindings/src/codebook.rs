//! The codebook (密碼本): a user's private bindings for one theme.
//! Format follows the JSON example in docs/design.md ("綁定規則").

use serde::{de, Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::str::FromStr;

pub const CODEBOOK_VERSION: u32 = 0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Codebook {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub bindings: Vec<Binding>,
    #[serde(default)]
    pub events: Vec<EventRule>,
}

impl Codebook {
    pub fn from_json(s: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(s)
    }

    pub fn to_json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(self)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Binding {
    /// Signal key, e.g. `TWSE:2330.change_pct` or `watchlist.volatility`.
    pub signal: String,
    /// Visual parameter declared by the theme, e.g. `sun.altitude`.
    pub param: String,
    #[serde(default)]
    pub curve: Curve,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub smooth: Option<Span>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub invert: bool,
    /// Overrides the signal's suggested full-scale range.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<[f64; 2]>,
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Curve {
    #[default]
    Linear,
    /// S-curve: small moves are visible, big ones do not saturate abruptly.
    Sigmoid,
    /// Quantized to 5 levels (0, 0.25, 0.5, 0.75, 1).
    Step,
}

/// When `when` becomes true (and stays true for `hold`, if set), the theme plays `play`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EventRule {
    pub when: Condition,
    pub play: String,
    /// Minimum time between two plays of this rule. Default 5 minutes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cooldown: Option<Span>,
    /// After playing, the rule fires again only once the signal has gone back
    /// past this value (hysteresis). Without it, the rule re-arms as soon as
    /// the condition stops holding.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rearm: Option<f64>,
    /// How long the condition must hold continuously before playing (e.g. `"2m"`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hold: Option<Span>,
}

/// `<signal> <op> <number>[%]`, e.g. `XAUUSD.change_pct > 2%`.
/// `%` is cosmetic: percent signals are already in percent.
#[derive(Debug, Clone, PartialEq)]
pub struct Condition {
    pub signal: String,
    pub op: Op,
    pub value: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Gt,
    Ge,
    Lt,
    Le,
}

impl Op {
    fn symbol(self) -> &'static str {
        match self {
            Op::Gt => ">",
            Op::Ge => ">=",
            Op::Lt => "<",
            Op::Le => "<=",
        }
    }

    pub fn holds(self, a: f64, b: f64) -> bool {
        match self {
            Op::Gt => a > b,
            Op::Ge => a >= b,
            Op::Lt => a < b,
            Op::Le => a <= b,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("cannot parse {what}: {input:?}")]
pub struct ParseError {
    what: &'static str,
    input: String,
}

impl FromStr for Condition {
    type Err = ParseError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let err = || ParseError {
            what: "condition",
            input: s.to_string(),
        };
        let parts: Vec<&str> = s.split_whitespace().collect();
        let [signal, op, value] = parts.as_slice() else {
            return Err(err());
        };
        let op = match *op {
            ">" => Op::Gt,
            ">=" => Op::Ge,
            "<" => Op::Lt,
            "<=" => Op::Le,
            _ => return Err(err()),
        };
        let value: f64 = value.trim_end_matches('%').parse().map_err(|_| err())?;
        if !value.is_finite() || signal.is_empty() {
            return Err(err());
        }
        Ok(Self {
            signal: signal.to_string(),
            op,
            value,
        })
    }
}

impl fmt::Display for Condition {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} {} {}", self.signal, self.op.symbol(), self.value)
    }
}

/// A duration written as `500ms`, `30s` or `5m`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Span(pub u64);

impl Span {
    pub fn ms(self) -> u64 {
        self.0
    }
}

impl FromStr for Span {
    type Err = ParseError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let err = || ParseError {
            what: "duration",
            input: s.to_string(),
        };
        let s = s.trim();
        let (num, mult) = if let Some(n) = s.strip_suffix("ms") {
            (n, 1)
        } else if let Some(n) = s.strip_suffix('s') {
            (n, 1_000)
        } else if let Some(n) = s.strip_suffix('m') {
            (n, 60_000)
        } else {
            return Err(err());
        };
        let n: u64 = num.trim().parse().map_err(|_| err())?;
        n.checked_mul(mult).map(Span).ok_or_else(err)
    }
}

impl fmt::Display for Span {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.0 {
            ms if ms % 60_000 == 0 && ms > 0 => write!(f, "{}m", ms / 60_000),
            ms if ms % 1_000 == 0 && ms > 0 => write!(f, "{}s", ms / 1_000),
            ms => write!(f, "{ms}ms"),
        }
    }
}

macro_rules! string_serde {
    ($t:ty) => {
        impl Serialize for $t {
            fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                s.collect_str(self)
            }
        }
        impl<'de> Deserialize<'de> for $t {
            fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
                let s = String::deserialize(d)?;
                s.parse().map_err(de::Error::custom)
            }
        }
    };
}
string_serde!(Condition);
string_serde!(Span);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_design_doc_example() {
        let json = r#"{
          "bindings": [
            { "signal": "TWSE:IX0001.change_pct", "param": "sun.altitude", "curve": "sigmoid", "smooth": "30s" },
            { "signal": "watchlist.volatility",   "param": "fog.density",  "curve": "linear",  "smooth": "60s" },
            { "signal": "BINANCE:BTCUSDT.volume_pace", "param": "waterfall.flow", "curve": "linear" }
          ],
          "events": [
            { "when": "XAUUSD.change_pct > 2%", "play": "egret_flyby" },
            { "when": "portfolio_pnl < -3%",   "play": "light_rain" },
            { "when": "watchlist.volume_pace >= 0.75", "play": "surge", "hold": "2m", "rearm": 0.4, "cooldown": "10m" }
          ]
        }"#;
        let cb = Codebook::from_json(json).unwrap();
        assert_eq!(cb.bindings.len(), 3);
        assert_eq!(cb.bindings[0].curve, Curve::Sigmoid);
        assert_eq!(cb.bindings[0].smooth, Some(Span(30_000)));
        assert_eq!(cb.bindings[2].smooth, None);
        assert_eq!(cb.events[1].when.op, Op::Lt);
        assert_eq!(cb.events[1].when.value, -3.0);
        assert_eq!(cb.events[2].hold, Some(Span(120_000)));
        assert_eq!(cb.events[2].rearm, Some(0.4));
        assert_eq!(cb.events[2].cooldown, Some(Span(600_000)));

        let again = Codebook::from_json(&cb.to_json().unwrap()).unwrap();
        assert_eq!(again, cb);
    }

    #[test]
    fn rejects_bad_text() {
        for s in ["x >", "x == 1", "x > abc", "x > 1 2"] {
            assert!(s.parse::<Condition>().is_err(), "{s}");
        }
        for s in ["10", "5h", "s", "-1s"] {
            assert!(s.parse::<Span>().is_err(), "{s}");
        }
        assert_eq!("500ms".parse::<Span>().unwrap().ms(), 500);
        assert_eq!("5m".parse::<Span>().unwrap().to_string(), "5m");
    }
}
