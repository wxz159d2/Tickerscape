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

    /// Volatility per minute over the last `span_ms`, independent of how often
    /// quotes arrive: prices are reduced to the last one in each minute, and each
    /// log return is divided by the square root of the minutes it spans.
    ///
    /// Returns the root mean square of those returns (a fraction, not percent)
    /// and the minutes the returns cover. `None` with fewer than `min_returns`.
    pub fn minute_volatility(
        &self,
        now: i64,
        span_ms: i64,
        min_returns: usize,
    ) -> Option<(f64, f64)> {
        const MINUTE: i64 = 60_000;
        let cutoff = now - span_ms;
        let mut bars: Vec<(i64, f64)> = Vec::new();
        for &(t, p) in self.points.iter().filter(|(t, _)| *t >= cutoff) {
            let m = t.div_euclid(MINUTE);
            match bars.last_mut() {
                Some(last) if last.0 == m => last.1 = p,
                _ => bars.push((m, p)),
            }
        }
        let returns: Vec<(f64, f64)> = bars
            .windows(2)
            .map(|w| {
                let minutes = (w[1].0 - w[0].0) as f64;
                ((w[1].1 / w[0].1).ln() / minutes.sqrt(), minutes)
            })
            .collect();
        if returns.len() < min_returns.max(2) {
            return None;
        }
        let n = returns.len() as f64;
        let rms = (returns.iter().map(|(r, _)| r * r).sum::<f64>() / n).sqrt();
        let covered = returns.iter().map(|(_, m)| m).sum();
        Some((rms, covered))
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
    fn minute_volatility_ignores_quote_frequency() {
        // The same minute-by-minute path, once with one quote a minute and once
        // with six quotes a minute (the extra ones inside each minute).
        let path = [100.0, 101.0, 100.0, 101.0, 100.0, 101.0, 100.0];
        let mut sparse = PriceWindow::new(3_600_000);
        let mut dense = PriceWindow::new(3_600_000);
        for (i, p) in path.iter().enumerate() {
            let t = i as i64 * 60_000;
            sparse.push(t, *p);
            for k in 0..6 {
                dense.push(t + k * 10_000, p + if k < 5 { 0.4 } else { 0.0 });
            }
        }
        let now = 6 * 60_000 + 50_000;
        let (a, ma) = sparse.minute_volatility(now, 3_600_000, 5).unwrap();
        let (b, mb) = dense.minute_volatility(now, 3_600_000, 5).unwrap();
        assert!((a - b).abs() < 1e-12, "{a} vs {b}");
        assert_eq!((ma, mb), (6.0, 6.0));

        // A gap of four minutes counts as one return scaled by 1/sqrt(4).
        let mut gap = PriceWindow::new(3_600_000);
        for (i, p) in [100.0, 100.0, 100.0, 100.0, 100.0, 104.0]
            .iter()
            .enumerate()
        {
            let t = if i < 5 { i as i64 } else { 8 } * 60_000;
            gap.push(t, *p);
        }
        let (r, m) = gap.minute_volatility(8 * 60_000, 3_600_000, 5).unwrap();
        let expected = ((1.04f64).ln() / 2.0) / 5f64.sqrt();
        assert!((r - expected).abs() < 1e-12);
        assert_eq!(m, 8.0);
        assert!(gap.minute_volatility(8 * 60_000, 3_600_000, 6).is_none());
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
