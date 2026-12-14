use std::collections::VecDeque;

/// Recent prices of one asset, oldest first, trimmed to `max_age_ms`.
#[derive(Debug, Clone)]
pub struct PriceWindow {
    max_age_ms: i64,
    points: VecDeque<(i64, f64)>,
}

impl PriceWindow {
    pub fn new(max_age_ms: i64) -> Self {
        Self {
            max_age_ms,
            points: VecDeque::new(),
        }
    }

    /// Adds a price. Out-of-order or non-positive prices are ignored.
    pub fn push(&mut self, ts: i64, price: f64) {
        if !(price.is_finite() && price > 0.0) {
            return;
        }
        if let Some(&(last, _)) = self.points.back() {
            if ts < last {
                return;
            }
            if ts == last {
                self.points.pop_back();
            }
        }
        self.points.push_back((ts, price));
        while let Some(&(first, _)) = self.points.front() {
            if ts - first > self.max_age_ms {
                self.points.pop_front();
            } else {
                break;
            }
        }
    }

    pub fn len(&self) -> usize {
        self.points.len()
    }

    pub fn is_empty(&self) -> bool {
        self.points.is_empty()
    }

    pub fn latest(&self) -> Option<(i64, f64)> {
        self.points.back().copied()
    }

    /// Percent change from the last price at or before `now - span_ms` to the latest.
    /// `None` until the window reaches back that far.
    pub fn change_pct(&self, now: i64, span_ms: i64) -> Option<f64> {
        let (_, last) = self.latest()?;
        let cutoff = now - span_ms;
        let (_, base) = self.points.iter().rev().find(|(t, _)| *t <= cutoff)?;
        Some((last / base - 1.0) * 100.0)
    }

    /// Standard deviation of log returns between consecutive points in the last
    /// `span_ms`, in percent. `None` with fewer than `min_returns` returns.
    pub fn volatility_pct(&self, now: i64, span_ms: i64, min_returns: usize) -> Option<f64> {
        let cutoff = now - span_ms;
        let prices: Vec<f64> = self
            .points
            .iter()
            .filter(|(t, _)| *t >= cutoff)
            .map(|(_, p)| *p)
            .collect();
        let returns: Vec<f64> = prices.windows(2).map(|w| (w[1] / w[0]).ln()).collect();
        if returns.len() < min_returns.max(2) {
            return None;
        }
        let n = returns.len() as f64;
        let mean = returns.iter().sum::<f64>() / n;
        let var = returns.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / (n - 1.0);
        Some(var.sqrt() * 100.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_old_points_and_ignores_bad_input() {
        let mut w = PriceWindow::new(1_000);
        w.push(0, 10.0);
        w.push(500, f64::NAN);
        w.push(600, 11.0);
        w.push(400, 99.0); // out of order
        w.push(1_500, 12.0);
        assert_eq!(w.len(), 2);
        assert_eq!(w.latest(), Some((1_500, 12.0)));
    }

    #[test]
    fn change_needs_enough_history() {
        let mut w = PriceWindow::new(10_000);
        w.push(0, 100.0);
        w.push(5_000, 102.0);
        assert_eq!(w.change_pct(5_000, 10_000), None);
        let c = w.change_pct(5_000, 5_000).unwrap();
        assert!((c - 2.0).abs() < 1e-9);
    }

    #[test]
    fn flat_prices_have_zero_volatility() {
        let mut w = PriceWindow::new(10_000);
        for t in 0..10 {
            w.push(t * 100, 50.0);
        }
        assert_eq!(w.volatility_pct(900, 10_000, 3), Some(0.0));
        assert_eq!(w.volatility_pct(900, 150, 3), None);
    }
}
