//! The engine's events on their way to the UI. A page decides how often it changes its title,
//! navigates or asks for something refused, so events wait for a moment and are joined: one
//! entry per tab's state and download, one per kind of refusal, and an upper bound on the rest.
//! Questions are never left out; the engine keeps them few. Nor is what the user does in a page (a
//! chord, Tab out of it), which a page cannot make, or where the keyboard focus is: the UI keeps the
//! window focused by it (browser.md 2.0 rule 6), so the focus events that wait are joined into as
//! few as say the same, never more than one per tab and one more.

use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use monolith_browser::EngineEvent;
use serde::{Deserialize, Serialize};

/// How long events wait for each other.
pub const FLUSH_EVERY: Duration = Duration::from_millis(50);
/// Events kept between two flushes; the rest of the refusals is counted.
const MAX_PENDING: usize = 256;

/// Emitted (event name `browser-changed`) to the main window: what the engine reported since
/// the last one, oldest first.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct BrowserChanged {
    pub events: Vec<EngineEvent>,
    /// Refusals and links left out because there were too many at once.
    pub dropped: u32,
}

#[derive(Default)]
struct Pending {
    events: Vec<EngineEvent>,
    dropped: u32,
    closed: bool,
}

/// The queue between the engine (UI thread) and the emitting thread.
#[derive(Default)]
pub struct EventQueue {
    pending: Mutex<Pending>,
    wake: Condvar,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `new` says the same thing as `old`, later.
fn is_newer(new: &EngineEvent, old: &EngineEvent) -> bool {
    match (new, old) {
        (EngineEvent::Tab { tab }, EngineEvent::Tab { tab: waiting }) => tab.id == waiting.id,
        (EngineEvent::Find { tab, .. }, EngineEvent::Find { tab: waiting, .. }) => tab == waiting,
        (EngineEvent::Download { download }, EngineEvent::Download { download: waiting }) => download.id == waiting.id,
        _ => false,
    }
}

fn is_focus(event: &EngineEvent) -> bool {
    matches!(event, EngineEvent::Focused { .. } | EngineEvent::Blurred { .. })
}

impl Pending {
    /// Joins a focus event to those that wait, so that they leave the focus where all of them would:
    /// in one tab (`Focused`), in none (that tab's `Blurred` after it), or taken from each tab that
    /// had it (a `Blurred` each). Whether it is a change.
    fn focus(&mut self, event: EngineEvent) -> bool {
        if let EngineEvent::Blurred { tab } = &event {
            let focused = self.events.iter().find_map(|e| match e {
                EngineEvent::Focused { tab } => Some(*tab),
                _ => None,
            });
            // Another tab has it by what waits, or this one lost it already: nothing changes.
            if focused.is_some_and(|f| f != *tab) || self.events.contains(&event) {
                return false;
            }
        } else {
            // Whatever waits, this tab has it now.
            self.events.retain(|e| !is_focus(e));
        }
        self.events.push(event);
        true
    }
}

impl EventQueue {
    pub fn push(&self, event: EngineEvent) {
        let mut p = lock(&self.pending);
        match &event {
            // The latest state of a tab, its search or a download replaces the one that waits.
            EngineEvent::Tab { .. } | EngineEvent::Find { .. } | EngineEvent::Download { .. } => {
                let same = p.events.iter_mut().find(|e| is_newer(&event, e));
                if let Some(waiting) = same {
                    *waiting = event;
                } else {
                    p.events.push(event);
                }
            }
            EngineEvent::Closed { .. }
            | EngineEvent::Prompt { .. }
            | EngineEvent::PromptGone { .. }
            | EngineEvent::Accelerator { .. }
            | EngineEvent::FocusLeaves { .. } => {
                p.events.push(event);
            }
            EngineEvent::Focused { .. } | EngineEvent::Blurred { .. } => {
                if !p.focus(event) {
                    return;
                }
            }
            EngineEvent::Refused { .. } | EngineEvent::Link { .. } => {
                let refusal = matches!(event, EngineEvent::Refused { .. });
                if refusal && p.events.contains(&event) {
                    return;
                }
                if p.events.len() >= MAX_PENDING {
                    p.dropped = p.dropped.saturating_add(1);
                    return;
                }
                p.events.push(event);
            }
        }
        drop(p);
        self.wake.notify_one();
    }

    /// Waits for events; `None` when the queue was closed.
    fn next(&self) -> Option<BrowserChanged> {
        let mut p = lock(&self.pending);
        while p.events.is_empty() && !p.closed {
            p = self.wake.wait(p).unwrap_or_else(PoisonError::into_inner);
        }
        if p.closed {
            return None;
        }
        drop(p);
        std::thread::sleep(FLUSH_EVERY);
        let mut p = lock(&self.pending);
        let events = std::mem::take(&mut p.events);
        let dropped = std::mem::take(&mut p.dropped);
        Some(BrowserChanged { events, dropped })
    }

    /// Starts the emitting thread.
    pub fn start(self: &Arc<Self>, emit: impl Fn(BrowserChanged) + Send + 'static) -> std::io::Result<()> {
        let queue = Arc::clone(self);
        std::thread::Builder::new().name("browser-events".into()).spawn(move || {
            while let Some(changed) = queue.next() {
                emit(changed);
            }
        })?;
        Ok(())
    }

    pub fn close(&self) {
        lock(&self.pending).closed = true;
        self.wake.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use monolith_browser::{
        Ask, BlockReason, Chord, CloseReason, DownloadInfo, DownloadState, Identity, Prompt, PromptId, Refused,
        SiteFeature, SiteOrigin, TabId, TabInfo,
    };

    use super::*;

    fn tab(id: u32, title: &str) -> EngineEvent {
        EngineEvent::Tab {
            tab: TabInfo {
                id: TabId(id),
                identity: Identity::Private,
                opener: None,
                local: false,
                web: Vec::new(),
                url: "about:blank".into(),
                title: title.into(),
                loading: false,
                can_go_back: false,
                can_go_forward: false,
                error: None,
                crashed: false,
                zoom: 100,
                ready: true,
                document: 1,
            },
        }
    }

    fn refused(id: u32, host: &str) -> EngineEvent {
        EngineEvent::Refused {
            tab: TabId(id),
            what: Refused::Request,
            reason: Some(BlockReason::Vendor),
            host: Some(host.into()),
        }
    }

    #[test]
    fn a_page_cannot_flood_the_ui() {
        let q = EventQueue::default();
        for i in 0..10_000 {
            q.push(tab(1, &format!("title {i}")));
            q.push(refused(1, "claude.ai"));
            q.push(refused(1, &format!("{i}.claude.ai")));
            q.push(EngineEvent::Find { tab: TabId(1), text: "needle".into(), active: 1, count: i });
        }
        for n in 0..1000u32 {
            q.push(EngineEvent::Link { tab: TabId(1), url: format!("https://x.example/{n}") });
            let received = f64::from(n);
            q.push(EngineEvent::Download {
                download: DownloadInfo {
                    id: PromptId(7),
                    tab: TabId(1),
                    file_name: "a.zip".into(),
                    received,
                    total: None,
                    state: DownloadState::Running,
                },
            });
        }
        let ask = Ask::Feature {
            feature: SiteFeature::Camera,
            origin: SiteOrigin::of(&tauri::Url::parse("https://x.example/").unwrap()).unwrap(),
        };
        q.push(EngineEvent::Prompt { prompt: Prompt { id: PromptId(9), tab: TabId(1), ask } });
        q.push(EngineEvent::PromptGone { tab: TabId(1), prompt: PromptId(9) });
        q.push(EngineEvent::Closed { tab: TabId(1), reason: CloseReason::Page });
        let changed = q.next().unwrap();
        assert!(changed.events.len() <= MAX_PENDING + 5, "{}", changed.events.len());
        let downloads = changed.events.iter().filter_map(|e| match e {
            EngineEvent::Download { download } => Some(download.received),
            _ => None,
        });
        assert_eq!(downloads.collect::<Vec<_>>(), [999.0]);
        let found = changed.events.iter().filter(|e| matches!(e, EngineEvent::Find { .. }));
        assert_eq!(
            found.collect::<Vec<_>>(),
            [&EngineEvent::Find { tab: TabId(1), text: "needle".into(), active: 1, count: 9_999 }],
            "the latest only"
        );
        assert!(changed.events.iter().any(|e| matches!(e, EngineEvent::Prompt { .. })), "never dropped");
        assert!(changed.dropped > 9_000);
        assert_eq!(changed.events[0], tab(1, "title 9999"), "the latest state, in the place of the first");
        assert!(matches!(changed.events.last(), Some(EngineEvent::Closed { .. })), "never dropped");
        // Nothing is left over.
        q.push(tab(2, "x"));
        assert_eq!(q.next().unwrap(), BrowserChanged { events: vec![tab(2, "x")], dropped: 0 });
        q.close();
        assert_eq!(q.next(), None);
    }

    /// Where the UI has the focus after `events` (stores/browser `focusedTab`), from `at`.
    fn focus_after(events: &[EngineEvent], mut at: Option<TabId>) -> Option<TabId> {
        for event in events {
            match event {
                EngineEvent::Focused { tab } => at = Some(*tab),
                EngineEvent::Blurred { tab } | EngineEvent::Closed { tab, .. } if at == Some(*tab) => at = None,
                _ => {}
            }
        }
        at
    }

    #[test]
    fn a_flood_of_refusals_loses_neither_the_focus_nor_the_users_keys() {
        let q = EventQueue::default();
        q.push(EngineEvent::Focused { tab: TabId(1) });
        for i in 0..10_000 {
            q.push(refused(1, &format!("{i}.claude.ai")));
        }
        // The user's chord, Tab out of the page, then the page loses the focus.
        let chord = Chord { ctrl: true, shift: false, alt: false, key: 0x54 };
        q.push(EngineEvent::Accelerator { tab: TabId(1), chord });
        q.push(EngineEvent::FocusLeaves { tab: TabId(1), forward: true });
        q.push(EngineEvent::Blurred { tab: TabId(1) });
        let changed = q.next().unwrap();
        assert!(changed.dropped > 9_000);
        let kept: Vec<_> = changed.events.iter().filter(|e| !matches!(e, EngineEvent::Refused { .. })).collect();
        assert_eq!(
            kept,
            [
                &EngineEvent::Focused { tab: TabId(1) },
                &EngineEvent::Accelerator { tab: TabId(1), chord },
                &EngineEvent::FocusLeaves { tab: TabId(1), forward: true },
                &EngineEvent::Blurred { tab: TabId(1) },
            ]
        );
        assert_eq!(focus_after(&changed.events, None), None);
    }

    #[test]
    fn the_focus_events_that_wait_are_joined_into_what_they_say() {
        // Every sequence of focus changes over three tabs, with some tabs closing, from every place
        // the focus may be: what is emitted leaves it where all of them would, in a few events.
        let mut seed: u64 = 0x2545_f491_4f6c_dd1d;
        let mut next = move |n: u64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed % n
        };
        for _ in 0..2_000 {
            let q = EventQueue::default();
            let mut sent = Vec::new();
            for _ in 0..next(40) {
                let tab = TabId(u32::try_from(next(3)).unwrap());
                let event = match next(10) {
                    0..=4 => EngineEvent::Focused { tab },
                    5..=8 => EngineEvent::Blurred { tab },
                    _ => EngineEvent::Closed { tab, reason: CloseReason::Page },
                };
                q.push(event.clone());
                sent.push(event);
            }
            // What the next flush sends, without its wait.
            let waited = std::mem::take(&mut *lock(&q.pending));
            for at in [None, Some(TabId(0)), Some(TabId(1)), Some(TabId(2))] {
                assert_eq!(focus_after(&waited.events, at), focus_after(&sent, at), "{sent:?} from {at:?}");
            }
            let focus = waited.events.iter().filter(|e| is_focus(e)).count();
            assert!(focus <= 3, "{focus} focus events of {sent:?}");
            assert_eq!(waited.dropped, 0);
        }
    }

    #[test]
    fn the_thread_emits_and_ends() {
        let q = Arc::new(EventQueue::default());
        let (tx, rx) = std::sync::mpsc::channel();
        q.start(move |c| drop(tx.send(c))).unwrap();
        q.push(refused(3, "claude.ai"));
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap().events, vec![refused(3, "claude.ai")]);
        q.close();
        assert!(rx.recv_timeout(Duration::from_secs(5)).is_err(), "the sender is gone");
    }

    #[test]
    fn the_event_has_the_documented_name() {
        use tauri_specta::Event as _;
        assert_eq!(BrowserChanged::NAME, "browser-changed");
    }
}
