//! Provider adapters (W03). One module per data source; each implements
//! `tickerscape_provider::ProviderAdapter`. Licensing values must match
//! docs/data-sources.md.

pub mod alpaca;
pub mod binance;
pub mod coinbase;
pub mod coinmarketcap;
pub mod finnhub;
pub mod fugle;
pub mod gold_api;
pub mod oanda;
pub mod shioaji;
pub mod shioaji_service;
mod sse;
mod time;
pub mod twse_openapi;

use std::sync::Arc;
use tickerscape_provider::ProviderAdapter;

/// Every adapter, in priority order (primary sources first).
pub fn all(shioaji: Arc<shioaji_service::Service>) -> Vec<Arc<dyn ProviderAdapter>> {
    vec![
        Arc::new(binance::Binance::new()),
        Arc::new(coinbase::Coinbase::new()),
        Arc::new(coinmarketcap::CoinMarketCap::new()),
        Arc::new(gold_api::GoldApi::new()),
        Arc::new(oanda::Oanda::new()),
        Arc::new(finnhub::Finnhub::new()),
        Arc::new(alpaca::Alpaca::new()),
        Arc::new(shioaji::Shioaji::new(shioaji::DEFAULT_BASE, shioaji)),
        Arc::new(fugle::Fugle::new()),
        Arc::new(twse_openapi::TwseOpenApi::new()),
    ]
}

/// Session high/low as decimals, kept only when both are positive and ordered.
pub(crate) fn day_range(
    high: Option<f64>,
    low: Option<f64>,
) -> (Option<rust_decimal::Decimal>, Option<rust_decimal::Decimal>) {
    use rust_decimal::prelude::FromPrimitive;
    match (high, low) {
        (Some(h), Some(l)) if h.is_finite() && l.is_finite() && l > 0.0 && h >= l => (
            rust_decimal::Decimal::from_f64(h).map(|d| d.normalize()),
            rust_decimal::Decimal::from_f64(l).map(|d| d.normalize()),
        ),
        _ => (None, None),
    }
}
