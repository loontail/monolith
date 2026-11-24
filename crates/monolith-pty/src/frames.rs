//! Output coalescing (brief 6.2; S1: ConPTY delivers output in ~100-byte chunks).
//!
//! Frames are at least `interval` apart: after an idle period the first output is due at
//! once (keystroke echo stays fast), later output waits until `interval` has passed since
//! the previous frame. A frame is also due as soon as `max_bytes` of output are pending,
//! and no `Output` event is larger than `max_bytes`.
//!
//! A frame is the pending output followed by the pending events. Within one frame titles
//! collapse to the latest, and `Bell` and `StatusProbe` to one each (they are hints; a
//! flood of them must not flood the UI); status reports are all kept, in order.

use std::time::{Duration, Instant};

use crate::PtyEvent;

pub(crate) struct Frames {
    interval: Duration,
    max_bytes: usize,
    output: Vec<u8>,
    events: Vec<PtyEvent>,
    last_flush: Option<Instant>,
}

impl Frames {
    /// `max_bytes` must be at least 1 (checked by the config validation).
    pub(crate) fn new(interval: Duration, max_bytes: usize) -> Frames {
        Frames { interval, max_bytes: max_bytes.max(1), output: Vec::new(), events: Vec::new(), last_flush: None }
    }

    pub(crate) fn push_output(&mut self, bytes: Vec<u8>) {
        if self.output.is_empty() {
            self.output = bytes;
        } else {
            self.output.extend_from_slice(&bytes);
        }
    }

    pub(crate) fn push_event(&mut self, event: PtyEvent) {
        match &event {
            PtyEvent::Title(_) => self.events.retain(|e| !matches!(e, PtyEvent::Title(_))),
            PtyEvent::Bell | PtyEvent::StatusProbe if self.events.contains(&event) => return,
            _ => {}
        }
        self.events.push(event);
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.output.is_empty() && self.events.is_empty()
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
        let mut frame = Vec::with_capacity(self.events.len() + 1);
        if self.output.len() > self.max_bytes {
            frame.extend(self.output.chunks(self.max_bytes).map(|c| PtyEvent::Output(c.to_vec())));
            self.output.clear();
        } else if !self.output.is_empty() {
            frame.push(PtyEvent::Output(std::mem::take(&mut self.output)));
        }
        frame.append(&mut self.events);
        self.last_flush = Some(now);
        frame
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use crate::StatusReport;

    const MS: Duration = Duration::from_millis(1);

    fn status(state: &str) -> PtyEvent {
        PtyEvent::Status(StatusReport { pairs: vec![("state".into(), state.into())] })
    }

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
    fn events_follow_the_output_and_collapse() {
        let t0 = Instant::now();
        let mut f = Frames::new(16 * MS, 1024);
        f.push_event(PtyEvent::Title("one".into()));
        f.push_output(b"x".to_vec());
        f.push_event(PtyEvent::Bell);
        f.push_event(status("working"));
        f.push_event(PtyEvent::Bell);
        f.push_event(PtyEvent::StatusProbe);
        f.push_event(PtyEvent::Title("two".into()));
        f.push_event(status("done"));
        f.push_event(PtyEvent::StatusProbe);
        f.push_output(b"y".to_vec());
        assert_eq!(
            f.take(t0),
            vec![
                PtyEvent::Output(b"xy".to_vec()),
                PtyEvent::Bell,
                status("working"),
                PtyEvent::StatusProbe,
                PtyEvent::Title("two".into()),
                status("done"),
            ]
        );
        // The next frame gets its own bell.
        f.push_event(PtyEvent::Bell);
        assert_eq!(f.take(t0 + 20 * MS), vec![PtyEvent::Bell]);
    }

    #[test]
    fn events_alone_follow_the_same_timing() {
        let t0 = Instant::now();
        let mut f = Frames::new(16 * MS, 1024);
        f.push_event(PtyEvent::Bell);
        assert!(f.due(t0));
        let _ = f.take(t0);
        f.push_event(status("idle"));
        assert!(!f.due(t0 + MS));
        assert!(f.due(t0 + 16 * MS));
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
