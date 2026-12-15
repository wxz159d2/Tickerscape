use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

/// Unified asset id `EXCHANGE:SYMBOL`, e.g. `TWSE:2330`, `BINANCE:BTCUSDT`, `FX:USDTWD`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct AssetId {
    exchange: String,
    symbol: String,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AssetIdError {
    #[error("asset id must look like EXCHANGE:SYMBOL")]
    Format,
    #[error("asset id contains an invalid character")]
    Character,
}

impl AssetId {
    pub fn new(exchange: &str, symbol: &str) -> Result<Self, AssetIdError> {
        fn part_ok(s: &str, extra: &[char]) -> bool {
            !s.is_empty()
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || extra.contains(&c))
        }
        if exchange.is_empty() || symbol.is_empty() {
            return Err(AssetIdError::Format);
        }
        if !part_ok(exchange, &['_']) || !part_ok(symbol, &['.', '-', '_', '/']) {
            return Err(AssetIdError::Character);
        }
        Ok(Self {
            exchange: exchange.to_ascii_uppercase(),
            symbol: symbol.to_ascii_uppercase(),
        })
    }

    pub fn exchange(&self) -> &str {
        &self.exchange
    }

    pub fn symbol(&self) -> &str {
        &self.symbol
    }
}

impl FromStr for AssetId {
    type Err = AssetIdError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let (ex, sym) = s.split_once(':').ok_or(AssetIdError::Format)?;
        Self::new(ex.trim(), sym.trim())
    }
}

impl TryFrom<String> for AssetId {
    type Error = AssetIdError;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        s.parse()
    }
}

impl From<AssetId> for String {
    fn from(a: AssetId) -> String {
        a.to_string()
    }
}

impl fmt::Display for AssetId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}", self.exchange, self.symbol)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalizes() {
        let a: AssetId = "twse:2330".parse().unwrap();
        assert_eq!(a.to_string(), "TWSE:2330");
        assert_eq!(a.exchange(), "TWSE");
        let fx: AssetId = "FX:USD/TWD".parse().unwrap();
        assert_eq!(fx.symbol(), "USD/TWD");
    }

    #[test]
    fn rejects_bad_ids() {
        assert_eq!("2330".parse::<AssetId>(), Err(AssetIdError::Format));
        assert_eq!("TWSE:".parse::<AssetId>(), Err(AssetIdError::Format));
        assert_eq!("TW SE:1".parse::<AssetId>(), Err(AssetIdError::Character));
    }

    #[test]
    fn serde_roundtrip_as_string() {
        let a: AssetId = "BINANCE:BTCUSDT".parse().unwrap();
        let json = serde_json::to_string(&a).unwrap();
        assert_eq!(json, "\"BINANCE:BTCUSDT\"");
        assert_eq!(serde_json::from_str::<AssetId>(&json).unwrap(), a);
        assert!(serde_json::from_str::<AssetId>("\"nope\"").is_err());
    }
}
