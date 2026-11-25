//! Output coalescing (brief 6.2; S1: ConPTY delivers output in ~100-byte chunks).
//!
//! Frames are at least `interval` apart: after an idle period the first output is due at
//! once (keystroke echo stays fast), later output waits until `interval` has passed since
//! the previous frame. A frame is also due as soon as `max_bytes` of output are pending,
//! and no `Output` event is larger than `max_bytes`.

use std::time::{Duration, Instant};

use crate::PtyEvent;

pub(crate) struct Frames {
    interval: Duration,
    max_bytes: usize,
    output: Vec<u8>,
    last_flush: Option<Instant>,
}

impl Frames {
    /// `max_bytes` must be at least 1 (checked by the config validation).
    pub(crate) fn new(interval: Duration, max_bytes: usize) -> Frames {
        Frames { interval, max_bytes: max_bytes.max(1), output: Vec::new(), last_flush: None }
    }

    pub(crate) fn push_output(&mut self, bytes: Vec<u8>) {
        if self.output.is_empty() {
            self.output = bytes;
        } else {
            self.output.extend_from_slice(&bytes);
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.output.is_empty()
    }

    /// How long until the pending frame is due; `None` when nothing is pending.
    pub(crate) fn wait_time(&self, now: Instant) -> Option<Duration> {
        if self.is_empty() {
            return None;
        }
        if self.output.len() >= self.max_bytes {
            return Some(Duration::ZERO);
        }
        Some(match self.last_flush {
            None => Duration::ZERO,
            Some(at) => (at + self.interval).saturating_duration_since(now),
        })
    }

    pub(crate) fn due(&self, now: Instant) -> bool {
        self.wait_time(now) == Some(Duration::ZERO)
    }

    /// Takes the pending frame (possibly empty) and starts the next interval at `now`.
    pub(crate) fn take(&mut self, now: Instant) -> Vec<PtyEvent> {
        let mut frame = Vec::new();
        if self.output.len() > self.max_bytes {
            frame.extend(self.output.chunks(self.max_bytes).map(|c| PtyEvent::Output(c.to_vec())));
            self.output.clear();
        } else if !self.output.is_empty() {
            frame.push(PtyEvent::Output(std::mem::take(&mut self.output)));
        }
        self.last_flush = Some(now);
        frame
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    const MS: Duration = Duration::from_millis(1);

    #[test]
    fn nothing_pending_waits_forever() {
        let f = Frames::new(16 * MS, 1024);
        assert_eq!(f.wait_time(Instant::now()), None);
        assert!(!f.due(Instant::now()));
    }

    #[test]
    fn first_output_after_idle_is_due_at_once_then_frames_are_spaced() {
        let t0 = Instant::now();
        let mut f = Frames::new(16 * MS, 1024);
        f.push_output(b"a".to_vec());
        assert!(f.due(t0));
        assert_eq!(f.take(t0), vec![PtyEvent::Output(b"a".to_vec())]);
        f.push_output(b"b".to_vec());
        f.push_output(b"c".to_vec());
        assert_eq!(f.wait_time(t0 + 5 * MS), Some(11 * MS));
        assert!(!f.due(t0 + 15 * MS));
        assert!(f.due(t0 + 16 * MS));
        assert_eq!(f.take(t0 + 16 * MS), vec![PtyEvent::Output(b"bc".to_vec())]);
        // Idle for longer than the interval: due at once again.
        f.push_output(b"d".to_vec());
        assert!(f.due(t0 + 100 * MS));
    }

    #[test]
    fn max_bytes_makes_a_frame_due_and_bounds_each_output_event() {
        let t0 = Instant::now();
        let mut f = Frames::new(16 * MS, 4);
        f.push_output(b"x".to_vec());
        let _ = f.take(t0);
        f.push_output(b"abc".to_vec());
        assert!(!f.due(t0 + MS));
        f.push_output(b"defghij".to_vec());
        assert!(f.due(t0 + MS));
        assert_eq!(
            f.take(t0 + MS),
            vec![
                PtyEvent::Output(b"abcd".to_vec()),
                PtyEvent::Output(b"efgh".to_vec()),
                PtyEvent::Output(b"ij".to_vec())
            ]
        );
        assert!(f.is_empty());
    }

    #[test]
    fn zero_interval_flushes_every_push() {
        let t0 = Instant::now();
        let mut f = Frames::new(Duration::ZERO, 1024);
        f.push_output(b"a".to_vec());
        let _ = f.take(t0);
        f.push_output(b"b".to_vec());
        assert!(f.due(t0));
    }
}
