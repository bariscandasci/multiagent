//! Hub kenar katmanı: sayaçlar ve sınırlar (`/rust/metrics`).
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

pub static OPEN: AtomicU64 = AtomicU64::new(0);
pub static FRAMES_IN: AtomicU64 = AtomicU64::new(0);
pub static FRAMES_OUT: AtomicU64 = AtomicU64::new(0);
pub static DROPPED: AtomicU64 = AtomicU64::new(0);
pub static OVERSIZE: AtomicU64 = AtomicU64::new(0);
pub static SIGNALS_FAST: AtomicU64 = AtomicU64::new(0);
pub static RATE_CLOSED: AtomicU64 = AtomicU64::new(0);

fn env_f(name: &str, default: f64) -> f64 { std::env::var(name).ok().and_then(|v| v.parse().ok()).filter(|v: &f64| *v > 0.0).unwrap_or(default) }

pub fn max_frame() -> usize { env_f("HUB_MAX_FRAME", 1_048_576.0) as usize }

/// Token bucket: saniyede `rate` kare, `burst` ani birikim. Boş kovada kare düşer; art arda
/// `STRIKES` düşüşte bağlantı kapanır (1008).
pub struct Bucket { tokens: f64, rate: f64, burst: f64, last: std::time::Instant, strikes: u32 }

pub enum Verdict { Pass, Drop, Close }
const STRIKES: u32 = 50;

impl Bucket {
    pub fn new() -> Self {
        let rate = env_f("HUB_RATE", 120.0);
        let burst = env_f("HUB_BURST", 240.0);
        Bucket { tokens: burst, rate, burst, last: std::time::Instant::now(), strikes: 0 }
    }
    pub fn take(&mut self) -> Verdict {
        let now = std::time::Instant::now();
        self.tokens = (self.tokens + now.duration_since(self.last).as_secs_f64() * self.rate).min(self.burst);
        self.last = now;
        if self.tokens >= 1.0 { self.tokens -= 1.0; self.strikes = 0; return Verdict::Pass; }
        self.strikes += 1;
        if self.strikes >= STRIKES { Verdict::Close } else { Verdict::Drop }
    }
}

pub fn snapshot() -> serde_json::Value {
    serde_json::json!({
        "open": OPEN.load(Relaxed), "frames_in": FRAMES_IN.load(Relaxed), "frames_out": FRAMES_OUT.load(Relaxed),
        "dropped": DROPPED.load(Relaxed), "oversize": OVERSIZE.load(Relaxed), "rate_closed": RATE_CLOSED.load(Relaxed),
        "signals_fast": SIGNALS_FAST.load(Relaxed), "max_frame": max_frame(),
    })
}
