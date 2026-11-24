//! The bounded message queue between the bridge and the app.
//!
//! Observation messages (`Hook`, `Relay`, `ModBatch`, `Otlp`, `Rejected`) are capped twice:
//! by count (`BridgeConfig::message_capacity`) and by weight (`message_bytes`, the raw
//! request size plus a fixed overhead per message). One that does not fit is dropped and
//! counted; the gap is reported in place, as `BridgeMessage::Dropped { count }`, so the
//! receiver sees where observations went missing and how many. Consecutive drops share
//! one `Dropped` entry, so gap markers never outnumber the messages around them.
//!
//! `Decision` and `DecisionClosed` are never dropped and never wait: they bypass the caps.
//! They are bounded on their own, by `max_session_decisions` per session and by one
//! `DecisionClosed` per `Decision`.
//!
//! When the receiver is dropped, everything queued is freed and every later push reports
//! `NoReceiver` (decisions are then handed back at once). When the bridge and every
//! request handler are gone, `recv` returns `None` once the queue is empty.

use std::collections::VecDeque;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard};

use tokio::sync::Notify;

use crate::BridgeMessage;

/// Weight counted for every capped message on top of its request size.
pub(crate) const MESSAGE_OVERHEAD: usize = 512;

/// What became of a capped push.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Push {
    Queued,
    /// Over a cap: counted in the next `Dropped` entry.
    Dropped,
    /// The receiver is gone.
    NoReceiver,
}

struct Entry {
    message: BridgeMessage,
    /// `Some` for capped messages: the weight counted against `budget`.
    weight: Option<usize>,
}

#[derive(Default)]
struct State {
    entries: VecDeque<Entry>,
    /// Capped messages queued and their total weight.
    observations: usize,
    bytes: usize,
    dropped_total: u64,
    receiver_gone: bool,
    senders_gone: bool,
}

pub(crate) struct Queue {
    state: Mutex<State>,
    ready: Notify,
    capacity: usize,
    budget: usize,
}

/// A new queue and its receiving end.
pub(crate) fn channel(capacity: usize, budget: usize) -> (Arc<Queue>, BridgeReceiver) {
    let queue = Arc::new(Queue {
        state: Mutex::new(State::default()),
        ready: Notify::new(),
        capacity: capacity.max(1),
        budget,
    });
    (queue.clone(), BridgeReceiver { queue })
}

impl Queue {
    /// The state; a poisoned lock still yields the data (no code path panics while
    /// holding it).
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Queues an observation message of `weight` bytes (its request size), or counts it
    /// as dropped when a cap is reached.
    pub(crate) fn push_observation(&self, message: BridgeMessage, weight: usize) -> Push {
        let weight = weight.saturating_add(MESSAGE_OVERHEAD);
        let mut st = self.state();
        if st.receiver_gone {
            return Push::NoReceiver;
        }
        if st.observations >= self.capacity || st.bytes.saturating_add(weight) > self.budget {
            st.dropped_total = st.dropped_total.saturating_add(1);
            match st.entries.back_mut() {
                Some(Entry { message: BridgeMessage::Dropped { count }, .. }) => *count = count.saturating_add(1),
                _ => st.entries.push_back(Entry { message: BridgeMessage::Dropped { count: 1 }, weight: None }),
            }
            drop(st);
            self.ready.notify_one();
            return Push::Dropped;
        }
        st.observations += 1;
        st.bytes += weight;
        st.entries.push_back(Entry { message, weight: Some(weight) });
        drop(st);
        self.ready.notify_one();
        Push::Queued
    }

    /// Queues a `Decision` or `DecisionClosed`, past the caps. False when the receiver is
    /// gone.
    pub(crate) fn push_decision(&self, message: BridgeMessage) -> bool {
        let mut st = self.state();
        if st.receiver_gone {
            return false;
        }
        st.entries.push_back(Entry { message, weight: None });
        drop(st);
        self.ready.notify_one();
        true
    }

    pub(crate) fn dropped_total(&self) -> u64 {
        self.state().dropped_total
    }

    /// Called when the bridge's shared state is dropped: no message can follow.
    pub(crate) fn close_senders(&self) {
        self.state().senders_gone = true;
        self.ready.notify_one();
    }

    fn pop(&self) -> Option<BridgeMessage> {
        let mut st = self.state();
        let entry = st.entries.pop_front()?;
        if let Some(w) = entry.weight {
            st.observations -= 1;
            st.bytes -= w;
        }
        Some(entry.message)
    }
}

/// The receiving end of the bridge's messages (single consumer).
pub struct BridgeReceiver {
    queue: Arc<Queue>,
}

impl BridgeReceiver {
    /// The next message; `None` once the bridge is gone and everything queued was read.
    pub async fn recv(&mut self) -> Option<BridgeMessage> {
        loop {
            if let Some(m) = self.queue.pop() {
                return Some(m);
            }
            if self.queue.state().senders_gone {
                // A message pushed just before the flag was set is still read.
                return self.queue.pop();
            }
            // `notify_one` keeps a permit when nobody waits, so a push between the checks
            // above and this await is not missed.
            self.queue.ready.notified().await;
        }
    }

    /// The next message if one is queued.
    pub fn try_recv(&mut self) -> Option<BridgeMessage> {
        self.queue.pop()
    }
}

impl Drop for BridgeReceiver {
    fn drop(&mut self) {
        let mut st = self.queue.state();
        st.receiver_gone = true;
        st.entries.clear();
        st.observations = 0;
        st.bytes = 0;
    }
}

impl fmt::Debug for BridgeReceiver {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BridgeReceiver").finish_non_exhaustive()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use monolith_core::{RequestId, SessionId};

    fn rejected(n: u64) -> BridgeMessage {
        BridgeMessage::Rejected { reason: format!("r{n}"), session: None }
    }

    fn decision(n: u64) -> BridgeMessage {
        BridgeMessage::DecisionClosed { session: SessionId::new("s"), request: RequestId::new(format!("q{n}")) }
    }

    fn drain(rx: &mut BridgeReceiver) -> Vec<BridgeMessage> {
        std::iter::from_fn(|| rx.try_recv()).collect()
    }

    #[test]
    fn observations_over_the_cap_become_one_gap_marker_and_decisions_always_pass() {
        let (q, mut rx) = channel(2, usize::MAX);
        assert_eq!(q.push_observation(rejected(1), 0), Push::Queued);
        assert_eq!(q.push_observation(rejected(2), 0), Push::Queued);
        assert_eq!(q.push_observation(rejected(3), 0), Push::Dropped);
        assert_eq!(q.push_observation(rejected(4), 0), Push::Dropped);
        assert!(q.push_decision(decision(1)));
        assert_eq!(q.push_observation(rejected(5), 0), Push::Dropped);
        assert_eq!(q.dropped_total(), 3);
        assert_eq!(
            drain(&mut rx),
            vec![
                rejected(1),
                rejected(2),
                BridgeMessage::Dropped { count: 2 },
                decision(1),
                BridgeMessage::Dropped { count: 1 }
            ]
        );
        // Reading frees the capacity again.
        assert_eq!(q.push_observation(rejected(6), 0), Push::Queued);
        assert_eq!(drain(&mut rx), vec![rejected(6)]);
    }

    #[test]
    fn the_weight_budget_drops_large_messages() {
        let (q, mut rx) = channel(100, 3 * MESSAGE_OVERHEAD + 1000);
        assert_eq!(q.push_observation(rejected(1), 1000), Push::Queued);
        assert_eq!(q.push_observation(rejected(2), 1000), Push::Dropped);
        assert_eq!(q.push_observation(rejected(3), 0), Push::Queued);
        assert_eq!(q.push_observation(rejected(4), 0), Push::Queued);
        assert_eq!(q.push_observation(rejected(5), 0), Push::Dropped);
        assert_eq!(drain(&mut rx).len(), 5);
        assert_eq!(q.push_observation(rejected(6), 1000), Push::Queued);
    }

    #[test]
    fn a_dropped_receiver_frees_the_queue() {
        let (q, rx) = channel(10, usize::MAX);
        assert_eq!(q.push_observation(rejected(1), 0), Push::Queued);
        drop(rx);
        assert_eq!(q.push_observation(rejected(2), 0), Push::NoReceiver);
        assert!(!q.push_decision(decision(1)));
        assert!(q.state().entries.is_empty());
    }

    #[tokio::test]
    async fn recv_waits_and_ends_after_the_senders() {
        let (q, mut rx) = channel(10, usize::MAX);
        let pusher = q.clone();
        let task = tokio::spawn(async move {
            tokio::task::yield_now().await;
            pusher.push_decision(decision(1));
            pusher.close_senders();
        });
        assert_eq!(rx.recv().await, Some(decision(1)));
        assert_eq!(rx.recv().await, None);
        task.await.unwrap();
    }
}
