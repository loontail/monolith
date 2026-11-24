//! Quitting (brief §6.6; review finding 13; ADR 0027; docs/design/session-runtime.md "Exit").
//!
//! Every quit goes through the UI: the window's close button without the tray (tray.rs), Quit in
//! the tray menu and the palette's command ([`app_quit_request`]) all end in [`request`], which
//! sends [`QuitRequested`] with the chats that would lose work ([`busy_sessions`]). The UI first
//! saves what saves itself; with nothing busy and nothing unsaved it answers at once, so a quiet
//! quit asks nothing and shows nothing. Otherwise it asks, in a window that is brought forward,
//! and answers with [`app_quit`]: `stopSessions: true` interrupts the chats whose turn runs (the
//! user's choice in that dialog), closes every chat's stdin at once, waits up to [`EXIT_GRACE`] in
//! total, ends what is left with the job objects and exits (BT-15); `false` cancels.
//!
//! A chat whose process only waits for the next message is not listed: closing it loses nothing.
//! Without an answer within [`ANSWER_WITHIN`] (the page does not react) the app exits only when
//! nothing was busy or unsaved and nothing is now; else the window is shown and stays.
//!
//! An exit that is not the user's (an error, the system shutting down) writes nothing to any
//! session: their stdin closes, then the job objects end what is left
//! ([`crate::runtime::Runtime::shutdown_blocking`]).

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use monolith_adapter_claude::structured::{CloseFacts, EXIT_GRACE, UserAction, end_all};
use monolith_core::SessionId;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_specta::Event as _;

use crate::notifications::Attention;
use crate::runtime::{CommandError, Runtime};
use crate::tray;
use crate::window::MAIN_LABEL;

/// How long the UI may take to answer a quit, or to ask about it.
const ANSWER_WITHIN: Duration = Duration::from_secs(3);

/// What a chat would lose, the strongest first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Busy {
    /// A card waits for the user.
    Card,
    /// A turn runs, or the process for one starts.
    Turn,
    /// A background command, agent or workflow runs.
    Background,
    /// A watcher runs.
    Watcher,
    /// A wakeup or a cron is pending.
    Schedule,
    /// Claude Code says it works, or has not answered yet.
    Cli,
}

/// One chat of the quit dialog.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BusySession {
    pub session_id: SessionId,
    pub title: String,
    pub busy: Vec<Busy>,
}

/// Emitted (event name `quit-requested`) when the user quits: the chats that would lose work.
/// Answer with `app_quit`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct QuitRequested {
    pub sessions: Vec<BusySession>,
}

/// The quit that waits for its answer (app state): a later request or an answer ends the wait.
#[derive(Debug, Default)]
pub struct Pending {
    current: AtomicU64,
}

impl Pending {
    fn next(&self) -> u64 {
        self.current.fetch_add(1, Ordering::AcqRel) + 1
    }

    fn waits_for(&self, request: u64) -> bool {
        self.current.load(Ordering::Acquire) == request
    }
}

/// What ending a chat's process now would lose. A process that starts is busy (a message waits for
/// it); one that is ending already has nothing left to ask about.
fn busy_of(starting: bool, facts: Option<CloseFacts>) -> Vec<Busy> {
    if starting {
        return vec![Busy::Turn];
    }
    let Some(facts) = facts.filter(|f| f.running) else { return Vec::new() };
    let mut out = Vec::new();
    if facts.open_cards > 0 {
        out.push(Busy::Card);
    }
    if facts.turn {
        out.push(Busy::Turn);
    }
    out.extend(facts.held_by().into_iter().map(|held| match held {
        "background" => Busy::Background,
        "watcher" => Busy::Watcher,
        "schedule" => Busy::Schedule,
        _ => Busy::Cli,
    }));
    // The predicate's last part: an answer of Claude Code is on its way.
    if out.is_empty() && facts.control_requests > 0 {
        out.push(Busy::Cli);
    }
    out
}

/// The chats that would lose work.
pub fn busy_sessions(rt: &Runtime) -> Vec<BusySession> {
    let mut out: Vec<BusySession> = rt
        .sessions
        .all()
        .into_iter()
        .filter_map(|s| {
            let busy = busy_of(s.chat.state() == "starting", s.chat.close_facts());
            if busy.is_empty() {
                return None;
            }
            let stored = rt.db().ok().and_then(|db| db.get_session(&s.id).ok().flatten());
            Some(BusySession { session_id: s.id.clone(), title: stored.map(|x| x.title).unwrap_or_default(), busy })
        })
        .collect();
    out.sort_by(|a, b| a.session_id.as_str().cmp(b.session_id.as_str()));
    out
}

/// Nothing would be lost, so nothing is asked.
fn quiet(busy: &[BusySession], unsaved: u32) -> bool {
    busy.is_empty() && unsaved == 0
}

/// The user wants to quit. The window comes forward only when there is something to ask, so a
/// quiet quit from the tray does not flash it.
pub fn request(app: &AppHandle) {
    let (Some(rt), Some(attention), Some(pending)) =
        (app.try_state::<Arc<Runtime>>(), app.try_state::<Arc<Attention>>(), app.try_state::<Pending>())
    else {
        return;
    };
    if rt.quit_confirmed.load(Ordering::Acquire) {
        return;
    }
    let sessions = busy_sessions(&rt);
    let unsaved = attention.facts().unsaved;
    let nothing = quiet(&sessions, unsaved);
    tracing::info!(busy = sessions.len(), unsaved, "quit requested");
    if !nothing {
        tray::bring_forward(app);
    }
    let request = pending.next();
    if let Err(e) = (QuitRequested { sessions }).emit(app) {
        tracing::warn!(error = %e, "cannot ask about quitting");
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(ANSWER_WITHIN).await;
        no_answer(&app, request, nothing);
    });
}

/// The UI did not answer `request` in time (while its dialog is open it has not either).
fn no_answer(app: &AppHandle, request: u64, nothing_to_ask: bool) {
    let (Some(rt), Some(attention), Some(pending)) =
        (app.try_state::<Arc<Runtime>>(), app.try_state::<Arc<Attention>>(), app.try_state::<Pending>())
    else {
        return;
    };
    if !pending.waits_for(request) || rt.quit_confirmed.load(Ordering::Acquire) {
        return;
    }
    if nothing_to_ask && quiet(&busy_sessions(&rt), attention.facts().unsaved) {
        tracing::warn!("no answer to the quit; nothing is busy and nothing is unsaved, so it goes on");
        app.exit(0);
        return;
    }
    let hidden = app.get_webview_window(MAIN_LABEL).is_some_and(|w| !w.is_visible().unwrap_or(true));
    if hidden {
        tray::bring_forward(app);
    }
}

/// "Quit Monolith" of the command palette: as Quit in the tray menu.
#[tauri::command]
#[specta::specta]
pub async fn app_quit_request(app: AppHandle) -> Result<(), CommandError> {
    tauri::async_runtime::spawn_blocking(move || request(&app)).await.map_err(CommandError::join)
}

/// The user's answer to `quit-requested`: `stop_sessions: true` ends every running chat
/// (a running turn is interrupted, every stdin closes at once, the job objects end what
/// is left after [`EXIT_GRACE`] in total) and quits; `false` cancels (the window stays
/// open, nothing is sent).
#[tauri::command]
#[specta::specta]
pub async fn app_quit(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    pending: State<'_, Pending>,
    stop_sessions: bool,
) -> Result<(), CommandError> {
    pending.next();
    if !stop_sessions {
        tracing::info!("quit cancelled");
        return Ok(());
    }
    rt.quit_confirmed.store(true, Ordering::Release);
    if busy_sessions(&rt).is_empty()
        && let Some(window) = app.get_webview_window(MAIN_LABEL)
    {
        // Nothing to watch end: the processes that only wait go away behind a closed window.
        let _ = window.hide();
    }
    let chats: Vec<_> =
        rt.sessions.all().into_iter().filter(|s| !s.has_exited()).map(|s| Arc::clone(&s.chat)).collect();
    tracing::info!(sessions = chats.len(), "quit confirmed; ending the chats");
    let by = UserAction::clicked("app_quit");
    let killed = end_all(&chats, Some(&by), EXIT_GRACE).await;
    if killed > 0 {
        tracing::warn!(killed, "chats the job objects had to end on quit");
    }
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn the_event_has_the_documented_name_and_shape() {
        assert_eq!(QuitRequested::NAME, "quit-requested");
        let e = QuitRequested {
            sessions: vec![BusySession {
                session_id: SessionId::new("s1"),
                title: "t".into(),
                busy: vec![Busy::Card, Busy::Background],
            }],
        };
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["sessions"][0]["sessionId"], "s1");
        assert_eq!(v["sessions"][0]["busy"], serde_json::json!(["card", "background"]));
        let all = [Busy::Card, Busy::Turn, Busy::Background, Busy::Watcher, Busy::Schedule, Busy::Cli];
        assert_eq!(
            serde_json::to_value(all).unwrap(),
            serde_json::json!(["card", "turn", "background", "watcher", "schedule", "cli"])
        );
    }

    /// Every field of the close predicate, alone and over an idle process.
    #[test]
    fn what_a_chat_would_lose_follows_the_close_facts() {
        let idle = CloseFacts { running: true, ..CloseFacts::default() };
        let cases: [(&str, CloseFacts, &[Busy]); 11] = [
            ("idle", idle, &[]),
            ("turn", CloseFacts { turn: true, ..idle }, &[Busy::Turn]),
            ("card", CloseFacts { open_cards: 2, ..idle }, &[Busy::Card]),
            ("control request", CloseFacts { control_requests: 1, ..idle }, &[Busy::Cli]),
            ("background", CloseFacts { background_tasks: 1, ..idle }, &[Busy::Background]),
            ("running task", CloseFacts { running_tasks: 1, ..idle }, &[Busy::Background]),
            ("watcher", CloseFacts { background_tasks: 1, ambient_tasks: 1, ..idle }, &[Busy::Watcher]),
            ("schedule", CloseFacts { scheduled: 1, ..idle }, &[Busy::Schedule]),
            ("unknown schedule", CloseFacts { schedule_unknown: true, ..idle }, &[Busy::Schedule]),
            ("cli", CloseFacts { cli_busy: true, ..idle }, &[Busy::Cli]),
            (
                "everything",
                CloseFacts {
                    running: true,
                    turn: true,
                    open_cards: 1,
                    control_requests: 1,
                    background_tasks: 2,
                    ambient_tasks: 1,
                    running_tasks: 1,
                    scheduled: 1,
                    schedule_unknown: true,
                    cli_busy: true,
                },
                &[Busy::Card, Busy::Turn, Busy::Background, Busy::Watcher, Busy::Schedule],
            ),
        ];
        for (name, facts, want) in cases {
            assert_eq!(busy_of(false, Some(facts)), want, "{name}");
            // A chat is listed exactly when its process may not be closed.
            assert_eq!(busy_of(false, Some(facts)).is_empty(), facts.may_close(), "{name}");
            // One that is ending already is not asked about, whatever it still says.
            assert!(busy_of(false, Some(CloseFacts { running: false, ..facts })).is_empty(), "{name}, ending");
        }
        // A process that starts has a message waiting for it; no process has nothing.
        assert_eq!(busy_of(true, None), [Busy::Turn]);
        assert_eq!(busy_of(true, Some(CloseFacts::default())), [Busy::Turn]);
        assert!(busy_of(false, None).is_empty());
    }

    #[test]
    fn a_quiet_quit_asks_nothing() {
        let busy = [BusySession { session_id: SessionId::new("s1"), title: String::new(), busy: vec![Busy::Turn] }];
        assert!(quiet(&[], 0));
        assert!(!quiet(&[], 1), "an unsaved file");
        assert!(!quiet(&busy, 0), "a busy chat");
    }

    #[test]
    fn no_open_chats_means_nothing_is_busy() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        assert!(busy_sessions(&rt).is_empty());
    }

    /// An answer, or the next request, ends the wait of the one before.
    #[test]
    fn only_the_latest_request_waits() {
        let pending = Pending::default();
        let first = pending.next();
        assert!(pending.waits_for(first));
        let second = pending.next();
        assert!(!pending.waits_for(first) && pending.waits_for(second));
        pending.next();
        assert!(!pending.waits_for(second));
    }
}
