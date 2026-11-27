//! What every chat process shares: how it is timed ([`SessionOptions`]), the fan-out its
//! events go through ([`EventBus`]), the clock, the events Monolith itself adds to a chat,
//! and the removal of its runtime folder.

use std::collections::VecDeque;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Context, Poll};
use std::time::Duration;

use futures_core::Stream;
use monolith_core::{Event, EventKind, EventSource, EventStream, SessionId, Timestamp};
use serde_json::{Value, json};

/// How a chat process is timed.
#[derive(Clone, Debug)]
pub struct SessionOptions {
    /// How long a program has to exit after its input closed (Stop, the idle ceiling, "Stop
    /// idle chats", eviction, a restart) before the job ends it.
    pub stop_grace: Duration,
    /// How long a permission, question or plan card stays open before it is closed and the
    /// call denied (the control protocol itself never times out, B2 SDK-81).
    pub chat_decision_timeout: Duration,
    /// After this long with nothing running (no turn, card, control request or background
    /// task), the program's input is closed and the process ends; the next message resumes
    /// the conversation. `None` keeps the process until Stop or app exit.
    pub chat_idle_exit: Option<Duration>,
    /// How long a send waits for a starting process to be ready.
    pub chat_ready_wait: Duration,
    /// How long a control request (interrupt, model or mode change) waits for its response.
    pub chat_control_timeout: Duration,
    /// How long a send, an answer or a refusal waits for its line to be written to the
    /// program's stdin. A program that does not read holds up no caller: the line then counts
    /// as on its way and goes out when the program reads.
    pub chat_input_wait: Duration,
}

impl SessionOptions {
    /// How long to wait for a chat whose input was closed: the grace, then the job's end and
    /// the exit cleanup.
    pub fn close_wait(&self) -> Duration {
        self.stop_grace + Duration::from_secs(5)
    }
}

impl Default for SessionOptions {
    fn default() -> Self {
        SessionOptions {
            stop_grace: Duration::from_secs(8),
            chat_decision_timeout: Duration::from_secs(3600),
            chat_idle_exit: Some(Duration::from_secs(15 * 60)),
            chat_ready_wait: Duration::from_secs(15),
            chat_control_timeout: Duration::from_secs(10),
            chat_input_wait: Duration::from_secs(10),
        }
    }
}

/// Milliseconds since the epoch.
pub fn now() -> Timestamp {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0);
    Timestamp(ms)
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

// ---------------------------------------------------------------------------------------
// Event fan-out
// ---------------------------------------------------------------------------------------

/// Events of these kinds that a subscriber has not read yet are bounded
/// ([`MAX_QUEUED_OBSERVATIONS`]); lifecycle, status, interaction, conversation and warning
/// events are always kept.
fn is_observation(kind: &EventKind) -> bool {
    !matches!(
        kind,
        EventKind::ProcessStarted
            | EventKind::ProcessExited
            | EventKind::StatusChanged
            | EventKind::InteractionOpened
            | EventKind::InteractionAnswered
            | EventKind::InteractionClosed
            | EventKind::VendorSessionStarted
            | EventKind::UserPrompt
            | EventKind::TurnCompleted
            | EventKind::TurnFailed
            | EventKind::Warning
    )
}

/// Unread observation events one subscriber may have queued before new ones are dropped
/// (counted, then reported as one `eventsDropped` warning).
pub const MAX_QUEUED_OBSERVATIONS: usize = 20_000;

/// One subscriber's queue.
struct EventQueue {
    session: SessionId,
    capacity: usize,
    inner: Mutex<QueueState>,
}

#[derive(Default)]
struct QueueState {
    items: VecDeque<Event>,
    observations: usize,
    dropped: u64,
    closed: bool,
    /// The stream was dropped: nothing reads this queue any more.
    gone: bool,
    waker: Option<std::task::Waker>,
}

impl EventQueue {
    fn new(session: SessionId, capacity: usize) -> Arc<EventQueue> {
        Arc::new(EventQueue { session, capacity, inner: Mutex::new(QueueState::default()) })
    }

    /// Queues `e`; false when nobody reads the queue any more.
    fn push(&self, e: Event) -> bool {
        let mut q = lock(&self.inner);
        if q.gone {
            return false;
        }
        if is_observation(&e.kind) {
            if q.observations >= self.capacity {
                q.dropped += 1;
                return true;
            }
            q.observations += 1;
        }
        q.items.push_back(e);
        if let Some(w) = q.waker.take() {
            w.wake();
        }
        true
    }

    fn close(&self) {
        let mut q = lock(&self.inner);
        q.closed = true;
        if let Some(w) = q.waker.take() {
            w.wake();
        }
    }
}

struct QueueStream(Arc<EventQueue>);

impl Stream for QueueStream {
    type Item = Event;
    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Event>> {
        let queue = &self.0;
        let mut q = lock(&queue.inner);
        // Report drops once the reader has caught up a little.
        if q.dropped > 0 && q.observations <= queue.capacity / 2 {
            let count = std::mem::take(&mut q.dropped);
            return Poll::Ready(Some(app_event(
                &queue.session,
                EventKind::Warning,
                json!({
                    "code": "eventsDropped",
                    "count": count,
                    "message": "Some session events were dropped because they arrived faster than they could be stored.",
                }),
            )));
        }
        if let Some(e) = q.items.pop_front() {
            if is_observation(&e.kind) {
                q.observations -= 1;
            }
            return Poll::Ready(Some(e));
        }
        if q.closed {
            return Poll::Ready(None);
        }
        q.waker = Some(cx.waker().clone());
        Poll::Pending
    }
}

impl Drop for QueueStream {
    fn drop(&mut self) {
        lock(&self.0.inner).gone = true;
    }
}

/// Fan-out with bounded subscriber queues (review finding 10): every subscriber gets every
/// lifecycle, status, interaction and warning event published after it subscribed, and
/// observation events up to [`MAX_QUEUED_OBSERVATIONS`] unread ones. Events published
/// before the first subscription are kept for it (same bounds).
pub(crate) struct EventBus {
    session: SessionId,
    capacity: usize,
    inner: Mutex<BusInner>,
}

struct BusInner {
    subscribers: Vec<Arc<EventQueue>>,
    backlog: Option<Arc<EventQueue>>,
    closed: bool,
}

impl EventBus {
    pub(crate) fn new(session: SessionId) -> EventBus {
        EventBus::with_capacity(session, MAX_QUEUED_OBSERVATIONS)
    }

    fn with_capacity(session: SessionId, capacity: usize) -> EventBus {
        let backlog = Some(EventQueue::new(session.clone(), capacity));
        EventBus { session, capacity, inner: Mutex::new(BusInner { subscribers: Vec::new(), backlog, closed: false }) }
    }

    pub(crate) fn publish(&self, events: Vec<Event>) {
        if events.is_empty() {
            return;
        }
        let mut b = lock(&self.inner);
        if let Some(backlog) = &b.backlog {
            for e in events {
                backlog.push(e);
            }
            return;
        }
        for e in events {
            b.subscribers.retain(|s| s.push(e.clone()));
        }
    }

    pub(crate) fn subscribe(&self) -> EventStream {
        let mut b = lock(&self.inner);
        let queue = b.backlog.take().unwrap_or_else(|| EventQueue::new(self.session.clone(), self.capacity));
        if b.closed {
            queue.close();
        } else {
            b.subscribers.push(Arc::clone(&queue));
        }
        Box::pin(QueueStream(queue))
    }

    /// Ends every subscription (after the queued events).
    pub(crate) fn close(&self) {
        let mut b = lock(&self.inner);
        b.closed = true;
        for s in b.subscribers.drain(..) {
            s.close();
        }
        if let Some(backlog) = &b.backlog {
            backlog.close();
        }
    }
}

/// An event Monolith itself adds to a chat's log.
pub(crate) fn app_event(session: &SessionId, kind: EventKind, payload: Value) -> Event {
    Event::new(session.clone(), now(), kind, EventSource::App, payload)
}

/// A `warning` event (`{ code, message }`).
pub(crate) fn warning(session: &SessionId, code: &str, message: &str) -> Event {
    app_event(session, EventKind::Warning, json!({ "code": code, "message": message }))
}

/// Removes the runtime folder, retrying briefly while the exiting CLI releases its files.
pub(crate) fn remove_runtime_dir(dir: &std::path::Path) -> bool {
    for attempt in 0..10 {
        match std::fs::remove_dir_all(dir) {
            Ok(()) => return true,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return true,
            Err(_) if attempt < 9 => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => {}
        }
    }
    !dir.exists()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn ev(n: i64) -> Event {
        Event::new(SessionId::new("s"), Timestamp(n), EventKind::Warning, EventSource::App, json!({}))
    }

    async fn next(s: &mut EventStream) -> Option<Event> {
        std::future::poll_fn(|cx| s.as_mut().poll_next(cx)).await
    }

    #[tokio::test]
    async fn the_bus_keeps_early_events_and_fans_out_losslessly() {
        let bus = EventBus::new(SessionId::new("s"));
        bus.publish(vec![ev(1), ev(2)]);
        let mut a = bus.subscribe();
        bus.publish(vec![ev(3)]);
        let mut b = bus.subscribe();
        bus.publish(vec![ev(4)]);
        bus.close();
        let mut seen_a = Vec::new();
        while let Some(e) = next(&mut a).await {
            seen_a.push(e.ts.0);
        }
        let mut seen_b = Vec::new();
        while let Some(e) = next(&mut b).await {
            seen_b.push(e.ts.0);
        }
        assert_eq!(seen_a, vec![1, 2, 3, 4]);
        assert_eq!(seen_b, vec![4]);
        // After close a new subscription ends at once.
        let mut c = bus.subscribe();
        assert!(next(&mut c).await.is_none());
    }

    fn observation(n: i64) -> Event {
        Event::new(SessionId::new("s"), Timestamp(n), EventKind::AgentText, EventSource::Hook, json!({}))
    }

    /// Review finding 10: a slow reader gets every lifecycle, status, interaction and
    /// warning event, a bounded number of observations, and one `eventsDropped` warning.
    #[tokio::test]
    async fn the_bus_bounds_observations_but_never_drops_lifecycle_events() {
        let bus = EventBus::with_capacity(SessionId::new("s"), 4);
        let mut a = bus.subscribe();
        let mut batch: Vec<Event> = (0..10).map(observation).collect();
        batch.push(ev(100)); // a Warning: always kept
        batch.push(Event::new(
            SessionId::new("s"),
            Timestamp(101),
            EventKind::ProcessExited,
            EventSource::App,
            json!({}),
        ));
        bus.publish(batch);
        bus.close();
        let mut kinds = Vec::new();
        while let Some(e) = next(&mut a).await {
            kinds.push((
                e.kind.clone(),
                e.payload.get("code").and_then(Value::as_str).map(str::to_string),
                e.payload.get("count").cloned(),
            ));
        }
        let texts = kinds.iter().filter(|k| k.0 == EventKind::AgentText).count();
        assert_eq!(texts, 4, "{kinds:?}");
        let dropped: Vec<_> = kinds.iter().filter(|k| k.1.as_deref() == Some("eventsDropped")).collect();
        assert_eq!(dropped.len(), 1);
        assert_eq!(dropped[0].2, Some(json!(6)));
        assert!(kinds.iter().any(|k| k.0 == EventKind::ProcessExited));
        assert!(kinds.iter().any(|k| k.0 == EventKind::Warning && k.1.is_none()));
        // A dropped stream stops receiving.
        let bus = EventBus::new(SessionId::new("s"));
        let b = bus.subscribe();
        drop(b);
        bus.publish(vec![ev(1)]);
        assert!(lock(&bus.inner).subscribers.is_empty());
    }
}
