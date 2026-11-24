//! Rate limit for `BridgeMessage::Rejected`, so that a flood of bad requests from another
//! local process cannot overwhelm the message queue or the log.
//!
//! Fixed one-second windows with at most `BURST` messages each. Rejections beyond that
//! are counted; the first admitted rejection of a later window reports how many were
//! suppressed in between. The server keeps one limiter for everything rejected before
//! authentication and one per registered session for what that session's token sends, so
//! a flood of unauthenticated requests cannot hide a session's own rejections.

use std::time::{Duration, Instant};

pub(crate) const WINDOW: Duration = Duration::from_secs(1);
pub(crate) const BURST: u32 = 20;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Admit {
    /// Emit this rejection; `suppressed` rejections were dropped since the last emitted one.
    Emit { suppressed: u64 },
    /// Count it only.
    Suppress,
}

#[derive(Debug)]
pub(crate) struct RejectLimiter {
    window_start: Instant,
    emitted_in_window: u32,
    suppressed: u64,
}

impl RejectLimiter {
    pub(crate) fn new(now: Instant) -> RejectLimiter {
        RejectLimiter { window_start: now, emitted_in_window: 0, suppressed: 0 }
    }

    pub(crate) fn admit(&mut self, now: Instant) -> Admit {
        if now.saturating_duration_since(self.window_start) >= WINDOW {
            self.window_start = now;
            self.emitted_in_window = 0;
        }
        if self.emitted_in_window < BURST {
            self.emitted_in_window += 1;
            Admit::Emit { suppressed: std::mem::take(&mut self.suppressed) }
        } else {
            self.suppressed = self.suppressed.saturating_add(1);
            Admit::Suppress
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn bursts_are_capped_and_suppressed_counts_reported_later() {
        let t0 = Instant::now();
        let mut l = RejectLimiter::new(t0);
        for _ in 0..BURST {
            assert_eq!(l.admit(t0), Admit::Emit { suppressed: 0 });
        }
        for _ in 0..100 {
            assert_eq!(l.admit(t0 + Duration::from_millis(500)), Admit::Suppress);
        }
        assert_eq!(l.admit(t0 + WINDOW), Admit::Emit { suppressed: 100 });
        assert_eq!(l.admit(t0 + WINDOW), Admit::Emit { suppressed: 0 });
    }
}
