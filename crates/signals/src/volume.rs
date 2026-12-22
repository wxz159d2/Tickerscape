//! Per-minute volume pace tracker (decision 0023 §2).
//!
//! Keeps up to 40 one-minute buckets of traded volume (or tick counts for FX)
//! in memory, completely independent of quote arrival frequency.

use std::collections::VecDeque;

const MINUTE: i64 = 60_000;
/// Maximum one-minute buckets retained per asset (decision 0023 §2).
const MAX_MINUTES: usize = 40;
/// Gap longer than this clears history and restarts warm-up.
const MAX_GAP_MS: i64 = 5 * MINUTE;
/// Complete minutes required before outputting `volume_pace`.
const WARMUP_MINUTES: usize = 15;
/// Recent complete minutes averaged for fast pace F.
const FAST_MINUTES: usize = 5;
/// Minimum and maximum complete minutes preceding F used for baseline B.
const MIN_BASELINE_MINUTES: usize = 10;
const MAX_BASELINE_MINUTES: usize = 30;
/// Preceding consecutive zero-volume minutes needed to classify a spike as auction.
const AUCTION_QUIET_MINUTES: usize = 3;
/// Multiple of baseline above which a post-silence minute is excluded as auction.
const AUCTION_MULTIPLE: f64 = 10.0;
/// Noise reference standard deviation d0 for `min(1, d0 / d)`.
const NOISE_REF: f64 = 0.7;

/// Read-only status for UI display (decision 0023 §6).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum VolumeStatus {
    /// No `volume_delta` has been received for this asset.
    NoData,
    /// Receiving `volume_delta`, still inside the 15-minute warm-up or after a gap/reset.
    WarmingUp { is_ticks: bool },
    /// Warm-up is complete, but baseline volume is zero (almost no trading).
    Thin { is_ticks: bool },
    /// Enough complete minutes exist to compute `volume_pace`.
    Ready {
        /// Clamped -1..1 pace signal (`0` = normal, `+0.5` = 2x, `+1` = >=4x).
        pace: f64,
        /// Fast / baseline multiple (`(F + eps) / (B + eps)`).
        multiple: f64,
        /// True when built from FX price-update ticks rather than traded volume.
        is_ticks: bool,
    },
}

/// Rolling 40-minute volume buckets for one asset.
#[derive(Debug, Clone, Default)]
pub struct VolumeWindow {
    /// Minute index (`ts.div_euclid(MINUTE)`) of `buckets[0]`.
    start_minute: Option<i64>,
    /// Contiguous per-minute totals; empty minutes between quotes are 0.0.
    buckets: VecDeque<f64>,
    /// Timestamp (Unix ms) of the latest quote with `volume_delta`.
    last_ts: Option<i64>,
    /// Whether this asset's volume deltas are FX tick counts.
    is_ticks: bool,
    /// Whether at least one finite `volume_delta` has ever been seen since reset.
    ever_seen: bool,
}

impl VolumeWindow {
    pub fn new() -> Self {
        Self::default()
    }

    /// Clears all accumulated buckets and returns to `NoData` (e.g. on provider
    /// failover, where the new source may not carry volume at all).
    pub fn reset(&mut self) {
        self.clear_buckets();
        self.ever_seen = false;
        self.is_ticks = false;
    }

    fn clear_buckets(&mut self) {
        self.start_minute = None;
        self.buckets.clear();
        self.last_ts = None;
    }

    /// Records one `volume_delta` observation at `ts` (Unix ms).
    pub fn push(&mut self, ts: i64, delta: f64, is_ticks: bool) {
        if !(delta.is_finite() && delta >= 0.0) {
            return;
        }
        // Never mix FX tick counts and traded volume in the same baseline.
        if self.ever_seen && self.is_ticks != is_ticks {
            self.clear_buckets();
        }
        self.is_ticks = is_ticks;
        self.ever_seen = true;

        if let Some(prev_ts) = self.last_ts {
            if ts - prev_ts > MAX_GAP_MS {
                self.clear_buckets();
            }
        }

        let m = ts.div_euclid(MINUTE);
        match self.start_minute {
            None => {
                self.start_minute = Some(m);
                self.buckets.push_back(delta);
            }
            Some(start) => {
                if m < start {
                    // Older than our retained window; ignore.
                    return;
                }
                let idx = (m - start) as usize;
                while self.buckets.len() <= idx {
                    self.buckets.push_back(0.0);
                }
                self.buckets[idx] += delta;
                while self.buckets.len() > MAX_MINUTES {
                    self.buckets.pop_front();
                    self.start_minute = self.start_minute.map(|s| s + 1);
                }
            }
        }
        self.last_ts = Some(self.last_ts.map_or(ts, |prev| prev.max(ts)));
    }

    /// Computes `volume_pace` (-1..=1) at `now` (Unix ms), or `None` while warming up,
    /// disconnected, or thinly traded.
    pub fn pace(&self, now: i64) -> Option<f64> {
        match self.status(now) {
            VolumeStatus::Ready { pace, .. } => Some(pace),
            VolumeStatus::NoData | VolumeStatus::WarmingUp { .. } | VolumeStatus::Thin { .. } => {
                None
            }
        }
    }

    /// Returns the full volume status (for both signal calculation and settings UI).
    pub fn status(&self, now: i64) -> VolumeStatus {
        if !self.ever_seen {
            return VolumeStatus::NoData;
        }
        let (Some(start), Some(last_ts)) = (self.start_minute, self.last_ts) else {
            return VolumeStatus::WarmingUp {
                is_ticks: self.is_ticks,
            };
        };
        if now - last_ts > MAX_GAP_MS {
            return VolumeStatus::WarmingUp {
                is_ticks: self.is_ticks,
            };
        }

        // Only complete minutes strictly before `now`'s in-progress minute count.
        let last_complete = now.div_euclid(MINUTE) - 1;
        if last_complete < start {
            return VolumeStatus::WarmingUp {
                is_ticks: self.is_ticks,
            };
        }
        let total_complete = (last_complete - start + 1) as usize;
        if total_complete < WARMUP_MINUTES {
            return VolumeStatus::WarmingUp {
                is_ticks: self.is_ticks,
            };
        }

        // Materialize up to MAX_MINUTES most recent complete minutes (zero-filled for quiet tail).
        let take = total_complete.min(MAX_MINUTES);
        let first_m = last_complete - (take as i64) + 1;
        let mut complete = Vec::with_capacity(take);
        for m in first_m..=last_complete {
            let v = if m >= start {
                self.buckets
                    .get((m - start) as usize)
                    .copied()
                    .unwrap_or(0.0)
            } else {
                0.0
            };
            complete.push(v);
        }

        // Identify and exclude auction minutes: volume > 10x reference baseline AND
        // preceded by at least 3 consecutive zero-volume minutes.
        let filtered = exclude_auctions(&complete);
        if filtered.len() < FAST_MINUTES + MIN_BASELINE_MINUTES {
            return VolumeStatus::WarmingUp {
                is_ticks: self.is_ticks,
            };
        }

        let n = filtered.len();
        let fast_slice = &filtered[n - FAST_MINUTES..];
        let base_start = (n - FAST_MINUTES).saturating_sub(MAX_BASELINE_MINUTES);
        let base_slice = &filtered[base_start..n - FAST_MINUTES];

        let fast = fast_slice.iter().sum::<f64>() / FAST_MINUTES as f64;
        let baseline = trimmed_mean_drop_top_10pct(base_slice);
        if !(baseline.is_finite() && baseline > 0.0) {
            return VolumeStatus::Thin {
                is_ticks: self.is_ticks,
            };
        }

        let eps = 0.05 * baseline;
        let multiple = (fast + eps) / (baseline + eps);
        let raw_r = multiple.log2();

        // Noise adjustment: standard deviation d of ln(v + eps) across baseline minutes.
        let d = log_stddev(base_slice, eps);
        let scale = if d > 0.0 {
            (NOISE_REF / d).min(1.0)
        } else {
            1.0
        };
        let adjusted_r = raw_r * scale;
        let pace = adjusted_r.clamp(-2.0, 2.0) / 2.0;

        VolumeStatus::Ready {
            pace,
            multiple,
            is_ticks: self.is_ticks,
        }
    }
}

/// Excludes opening/closing auction minutes: a minute whose volume exceeds 10x
/// the typical baseline AND was preceded by at least 3 consecutive zero-volume minutes.
fn exclude_auctions(minutes: &[f64]) -> Vec<f64> {
    // Candidate auction indices: strictly positive after >= 3 consecutive zeros.
    let mut is_candidate = vec![false; minutes.len()];
    for i in AUCTION_QUIET_MINUTES..minutes.len() {
        if minutes[i] > 0.0
            && minutes[i - AUCTION_QUIET_MINUTES..i]
                .iter()
                .all(|&v| v == 0.0)
        {
            is_candidate[i] = true;
        }
    }

    // Reference baseline computed from non-candidate minutes so an auction spike
    // cannot mask itself.
    let non_candidates: Vec<f64> = minutes
        .iter()
        .enumerate()
        .filter(|&(i, _)| !is_candidate[i])
        .map(|(_, &v)| v)
        .collect();
    let ref_base = trimmed_mean_drop_top_10pct(&non_candidates);
    if !(ref_base.is_finite() && ref_base > 0.0) {
        return minutes.to_vec();
    }

    minutes
        .iter()
        .enumerate()
        .filter(|&(i, &v)| !(is_candidate[i] && v > AUCTION_MULTIPLE * ref_base))
        .map(|(_, &v)| v)
        .collect()
}

/// Drops the top 10% largest values from `values` and averages the remainder.
fn trimmed_mean_drop_top_10pct(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let drop = ((sorted.len() as f64) * 0.10).floor() as usize;
    let keep = sorted.len().saturating_sub(drop).max(1);
    sorted[..keep].iter().sum::<f64>() / keep as f64
}

/// Standard deviation of `ln(v + eps)` over `values`.
fn log_stddev(values: &[f64], eps: f64) -> f64 {
    if values.len() < 2 {
        return 0.0;
    }
    let logs: Vec<f64> = values.iter().map(|&v| (v + eps).ln()).collect();
    let n = logs.len() as f64;
    let mean = logs.iter().sum::<f64>() / n;
    let var = logs.iter().map(|&x| (x - mean).powi(2)).sum::<f64>() / n;
    var.sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_minutes(w: &mut VolumeWindow, start_min: i64, vols: &[f64], is_ticks: bool) {
        for (i, &v) in vols.iter().enumerate() {
            w.push((start_min + i as i64) * MINUTE + 10_000, v, is_ticks);
        }
    }

    #[test]
    fn volume_pace_ignores_quote_frequency() {
        // 15 baseline minutes of 100 + 5 fast minutes of 200 -> 2x -> pace = +0.5.
        let mut single = VolumeWindow::new();
        let mut frequent = VolumeWindow::new();
        for m in 0..20i64 {
            let total = if m < 15 { 100.0 } else { 200.0 };
            single.push(m * MINUTE + 5_000, total, false);
            for k in 0..10 {
                frequent.push(m * MINUTE + k * 5_000, total / 10.0, false);
            }
        }
        let now = 20 * MINUTE;
        let a = single.pace(now).unwrap();
        let b = frequent.pace(now).unwrap();
        assert!((a - b).abs() < 1e-12, "{a} vs {b}");
        // (200 + 5) / (100 + 5) ≈ 1.9524 -> log2 ≈ 0.9652 -> /2 ≈ 0.4826.
        assert!((a - 0.4826).abs() < 0.01, "pace={a}");
    }

    #[test]
    fn warmup_and_gap_reset() {
        let mut w = VolumeWindow::new();
        assert_eq!(w.status(0), VolumeStatus::NoData);

        // 14 complete minutes -> still warming up.
        push_minutes(&mut w, 0, &[100.0; 14], false);
        assert_eq!(w.pace(14 * MINUTE), None);
        assert!(matches!(
            w.status(14 * MINUTE),
            VolumeStatus::WarmingUp { is_ticks: false }
        ));

        // 15th complete minute -> ready, steady volume => pace ~ 0.
        w.push(14 * MINUTE + 10_000, 100.0, false);
        let p = w.pace(15 * MINUTE).unwrap();
        assert!(p.abs() < 1e-9, "steady pace={p}");

        // Data gap > 5 minutes clears history and restarts warm-up.
        w.push(22 * MINUTE + 10_000, 300.0, false);
        assert_eq!(w.pace(23 * MINUTE), None);
    }

    #[test]
    fn excludes_closing_auction_spike_after_silence() {
        let mut w = VolumeWindow::new();
        // 15 minutes of steady 100, then 4 silent minutes (0), then a 20x auction print (2000).
        // Keep feeding 0s every minute so it is not treated as a >5m disconnect.
        let mut vols = vec![100.0; 15];
        vols.extend_from_slice(&[0.0, 0.0, 0.0, 0.0, 2000.0]);
        push_minutes(&mut w, 0, &vols, false);

        // With the 2000 auction excluded, the fast window is [100, 0, 0, 0, 0] (not a surge!).
        let pace = w.pace(20 * MINUTE).unwrap();
        assert!(
            pace < 0.0,
            "closing auction after silence must not trigger a surge, got {pace}"
        );
    }

    #[test]
    fn noisy_baseline_damps_pace() {
        // Two assets both surge to 3x mean (300 vs 100), one steady and one very noisy.
        let mut calm = VolumeWindow::new();
        let mut noisy = VolumeWindow::new();
        let noisy_base = [
            10.0, 220.0, 15.0, 190.0, 20.0, 210.0, 12.0, 180.0, 25.0, 175.0, 15.0, 205.0, 18.0,
            195.0, 14.0,
        ];
        push_minutes(&mut calm, 0, &[100.0; 15], false);
        push_minutes(&mut noisy, 0, &noisy_base, false);
        push_minutes(&mut calm, 15, &[300.0; 5], false);
        push_minutes(&mut noisy, 15, &[300.0; 5], false);

        let p_calm = calm.pace(20 * MINUTE).unwrap();
        let p_noisy = noisy.pace(20 * MINUTE).unwrap();
        assert!(
            p_noisy < p_calm * 0.75,
            "noisy baseline should damp pace: calm={p_calm}, noisy={p_noisy}"
        );
    }

    #[test]
    fn baseline_drops_top_ten_percent_outlier() {
        let mut w = VolumeWindow::new();
        // 19 baseline minutes of 100 plus 1 past spike of 5000 (top 10% = 2 dropped),
        // followed by 5 fast minutes of 100 -> pace should still be ~0.
        let mut vols = vec![100.0; 20];
        vols[5] = 5000.0;
        vols.extend_from_slice(&[100.0; 5]);
        push_minutes(&mut w, 0, &vols, false);
        let pace = w.pace(25 * MINUTE).unwrap();
        assert!(
            pace.abs() < 0.05,
            "top-10% outlier inflated baseline: {pace}"
        );
    }

    #[test]
    fn ticks_use_the_same_algorithm() {
        let mut w = VolumeWindow::new();
        // FX ticks: 10 ticks/min for 15 min, then 40 ticks/min for 5 min -> 4x -> pace ~ +1.0.
        for m in 0..20i64 {
            let count = if m < 15 { 10 } else { 40 };
            for k in 0..count {
                w.push(m * MINUTE + k * 1_000, 1.0, true);
            }
        }
        match w.status(20 * MINUTE) {
            VolumeStatus::Ready {
                pace,
                multiple,
                is_ticks,
            } => {
                assert!(is_ticks);
                assert!(pace > 0.9, "4x ticks should approach +1.0, got {pace}");
                assert!(multiple > 3.5, "multiple={multiple}");
            }
            other => panic!("expected Ready, got {other:?}"),
        }
    }

    #[test]
    fn switching_is_ticks_resets_window_and_zero_baseline_reports_thin() {
        let mut w = VolumeWindow::new();
        push_minutes(&mut w, 0, &[100.0; 20], false);
        assert!(matches!(
            w.status(20 * MINUTE),
            VolumeStatus::Ready {
                is_ticks: false,
                ..
            }
        ));

        // Switching from traded volume to FX ticks clears old buckets instead of mixing scales.
        w.push(20 * MINUTE + 10_000, 1.0, true);
        assert_eq!(w.pace(21 * MINUTE), None);
        assert_eq!(
            w.status(21 * MINUTE),
            VolumeStatus::WarmingUp { is_ticks: true }
        );

        // Reset returns cleanly to NoData (so failover to a volumeless source does not stick on WarmingUp).
        w.reset();
        assert_eq!(w.status(21 * MINUTE), VolumeStatus::NoData);

        // Full warm-up with zero baseline reports Thin rather than WarmingUp.
        push_minutes(&mut w, 0, &[0.0; 20], false);
        assert_eq!(w.pace(20 * MINUTE), None);
        assert_eq!(
            w.status(20 * MINUTE),
            VolumeStatus::Thin { is_ticks: false }
        );
    }
}
