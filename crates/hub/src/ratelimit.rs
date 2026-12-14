use std::time::Duration;
use tokio::sync::Mutex;
use tokio::time::Instant;

/// Token bucket shared by all requests to one provider.
#[derive(Debug)]
pub struct RateLimiter {
    capacity: f64,
    per_sec: f64,
    state: Mutex<(f64, Instant)>,
}

impl RateLimiter {
    /// `per_minute` requests per minute, allowing bursts of up to `burst`.
    pub fn per_minute(per_minute: u32, burst: u32) -> Self {
        let capacity = f64::from(burst.max(1));
        Self {
            capacity,
            per_sec: f64::from(per_minute.max(1)) / 60.0,
            state: Mutex::new((capacity, Instant::now())),
        }
    }

    /// Waits until a request may be sent.
    pub async fn acquire(&self) {
        loop {
            let wait = {
                let mut s = self.state.lock().await;
                let now = Instant::now();
                let refilled =
                    (s.0 + now.duration_since(s.1).as_secs_f64() * self.per_sec).min(self.capacity);
                *s = (refilled, now);
                if refilled >= 1.0 {
                    s.0 -= 1.0;
                    return;
                }
                Duration::from_secs_f64((1.0 - refilled) / self.per_sec)
            };
            tokio::time::sleep(wait).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn bursts_then_waits() {
        let rl = RateLimiter::per_minute(60, 2); // one per second after a burst of two
        let start = Instant::now();
        rl.acquire().await;
        rl.acquire().await;
        assert!(start.elapsed() < Duration::from_millis(10));
        rl.acquire().await;
        let e = start.elapsed();
        assert!(
            e >= Duration::from_millis(990) && e < Duration::from_millis(1100),
            "{e:?}"
        );
    }
}
