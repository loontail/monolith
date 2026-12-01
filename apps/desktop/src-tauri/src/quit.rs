//! Quitting.
//!
//! Every quit goes through the UI: the window's close button without the tray (tray.rs), Quit in
//! the tray menu and Search's command ([`app_quit_request`]) all end in [`request`], which
//! sends [`QuitRequested`] with the chats that would lose work ([`busy_sessions`]). The UI first
//! saves what saves itself; with nothing busy and nothing unsaved it answers at once, so a quiet
//! quit asks nothing and shows nothing. Otherwise it asks, in a window that is brought forward. It
//! answers with [`app_quit`]: `asking` (its dialog is open, the user takes their time), `cancel`, or
//! `quit` with the chats the user was asked about. A quit interrupts the chats whose turn runs (the
//! user's choice in that dialog), closes every chat's stdin at once, waits up to [`EXIT_GRACE`] in
//! total, ends what is left with the job objects and exits.
//!
//! **Only what was asked about ends.** The list is of the moment the user quit; a chat that began to
//! work since then is not in it. The answer is checked against the chats as they are, with every
//! new start held off ([`Runtime::set_ending`]), and one that is busy and was not listed is asked
//! about first ([`QuitOutcome::Ask`]). A chat whose process only waits for the next message is not
//! listed: closing it loses nothing.
//!
//! **From the answer on the app only ends** ([`leave`]): nothing starts, nothing brings the window
//! back (tray.rs), the tray icon goes, and another start waits for the end and takes this process's
//! place (instance.rs).
//!
//! **A page that does not react** within [`ANSWER_WITHIN`], neither with an answer nor with its
//! dialog: the app exits only when nothing was busy or unsaved and nothing is now. Else the window
//! is shown and a dialog of the system's own asks ([`ask_outside`]): the user's click decides there
//! too, so a page that hangs can neither end work nor keep the app from ending.
//!
//! **Restart to update** ([`request_update`], updates.rs) is a quit like any other, with the
//! version it starts: the same question, and a confirmed one ends the app the same way; the new
//! version starts once it has ended ([`crate::updates::finish`]).
//!
//! An exit that is not the user's (an error, the system shutting down) writes nothing to any
//! session: their stdin closes, then the job objects end what is left
//! ([`crate::runtime::Runtime::shutdown_blocking`]).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use monolith_adapter_claude::structured::{ChatSession, CloseFacts, EXIT_GRACE, UserAction, end_all};
use monolith_core::SessionId;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_specta::Event as _;

use crate::instance::InstanceLock;
use crate::ipc::folders::window_handle;
use crate::notifications::Attention;
use crate::runtime::{CommandError, Runtime};
use crate::window::MAIN_LABEL;
use crate::{platform, tray, window_state};

/// How long the UI may take to answer a quit, or to ask about it. The page's saves and drafts of a
/// quit end before this (`QUIT_ANSWER_MS`, lib/workspace/store.svelte.ts).
const ANSWER_WITHIN: Duration = Duration::from_secs(3);
/// How long a session start that is under way when the user's answer comes takes to show itself.
const START_SHOWS: Duration = Duration::from_millis(150);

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
/// Answer with `app_quit` and the number.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct QuitRequested {
    /// Which quit this is (the latest has the highest number).
    pub request: u32,
    pub sessions: Vec<BusySession>,
    /// The quit restarts the app into this version of its update.
    pub update: Option<String>,
}

/// What the UI answers to `quit-requested`.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum QuitAnswer {
    /// Its dialog is open.
    Asking,
    /// The user goes on.
    Cancel,
    /// Quit. `stop`: the chats the user was asked about (none when nothing was asked).
    Quit { stop: Vec<SessionId> },
}

/// What became of an answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum QuitOutcome {
    /// Heard; the app goes on.
    Noted,
    /// The app ends.
    Ends,
    /// A chat that was not asked about works by now: nothing was ended, ask about these (as after a
    /// `quit-requested`).
    Ask { request: u32, sessions: Vec<BusySession> },
}

/// The quit that waits for a word of the page (app state). A later request ends the wait of the one
/// before, anything the page says about it its own.
#[derive(Debug, Default)]
pub struct Pending {
    latest: Mutex<Waiting>,
}

#[derive(Debug, Default)]
struct Waiting {
    request: u32,
    waits: bool,
    /// The version the quit restarts into.
    update: Option<String>,
}

impl Pending {
    fn lock(&self) -> MutexGuard<'_, Waiting> {
        self.latest.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn next(&self, update: Option<String>) -> u32 {
        let mut latest = self.lock();
        latest.request = latest.request.wrapping_add(1);
        latest.waits = true;
        latest.update = update;
        latest.request
    }

    /// The version `request` restarts into, when it is the latest quit and one of an update.
    fn update_of(&self, request: u32) -> Option<String> {
        let latest = self.lock();
        if latest.request == request { latest.update.clone() } else { None }
    }

    /// The page said something about `request`.
    fn heard(&self, request: u32) {
        let mut latest = self.lock();
        if latest.request == request {
            latest.waits = false;
        }
    }

    fn waits_for(&self, request: u32) -> bool {
        let latest = self.lock();
        latest.request == request && latest.waits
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

/// What `chat` would lose if its process ended now.
pub(crate) fn busy_now(chat: &ChatSession) -> Vec<Busy> {
    busy_of(chat.state() == "starting", chat.close_facts())
}

/// The chats that would lose work.
pub fn busy_sessions(rt: &Runtime) -> Vec<BusySession> {
    let mut out: Vec<BusySession> = rt
        .sessions
        .all()
        .into_iter()
        .filter_map(|s| {
            let busy = busy_now(&s.chat);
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

/// A chat that would lose work and was not asked about.
fn unasked(busy: &[BusySession], stop: &[SessionId]) -> bool {
    busy.iter().any(|s| !stop.contains(&s.session_id))
}

/// Asks about the chats that would lose work now: the window comes forward only when there is
/// something to ask, so a quiet quit from the tray does not flash it, and the page has
/// [`ANSWER_WITHIN`] to say something. `None` when the app is not up yet or is ending. `update`:
/// the version the quit restarts into.
fn ask(app: &AppHandle, update: Option<String>) -> Option<QuitRequested> {
    let (rt, attention, pending) =
        (app.try_state::<Arc<Runtime>>()?, app.try_state::<Arc<Attention>>()?, app.try_state::<Pending>()?);
    if rt.is_ending() {
        return None;
    }
    let sessions = busy_sessions(&rt);
    let unsaved = attention.facts().unsaved;
    let nothing = quiet(&sessions, unsaved);
    let request = pending.next(update.clone());
    tracing::info!(request, busy = sessions.len(), unsaved, update = update.is_some(), "quit requested");
    if !nothing {
        tray::bring_forward(app);
    }
    let late = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(ANSWER_WITHIN).await;
        no_answer(&late, request, nothing);
    });
    Some(QuitRequested { request, sessions, update })
}

fn emit(app: &AppHandle, quit: Option<QuitRequested>) {
    if let Some(quit) = quit
        && let Err(e) = quit.emit(app)
    {
        tracing::warn!(error = %e, "cannot ask about quitting");
    }
}

/// The user wants to quit.
pub fn request(app: &AppHandle) {
    emit(app, ask(app, None));
}

/// The user wants to restart into `version`, the update that is ready (updates.rs).
pub fn request_update(app: &AppHandle, version: String) {
    emit(app, ask(app, Some(version)));
}

/// The app ends now: for a restart into an update, the new version starts after it (updates.rs).
fn ends(app: &AppHandle, update: Option<&str>) {
    if let Some(version) = update {
        crate::updates::confirm_restart(app, version);
    }
}

/// The page neither answered `request` in time nor opened its dialog.
fn no_answer(app: &AppHandle, request: u32, nothing_to_ask: bool) {
    let (Some(rt), Some(attention), Some(pending)) =
        (app.try_state::<Arc<Runtime>>(), app.try_state::<Arc<Attention>>(), app.try_state::<Pending>())
    else {
        return;
    };
    if !pending.waits_for(request) || rt.is_ending() {
        return;
    }
    let update = pending.update_of(request);
    if nothing_to_ask && quiet(&busy_sessions(&rt), attention.facts().unsaved) {
        tracing::warn!("no answer to the quit; nothing is busy and nothing is unsaved, so it goes on");
        leave(app, &rt);
        ends(app, update.as_deref());
        app.exit(0);
        return;
    }
    tracing::warn!("no answer to the quit; asking outside the page");
    ask_outside(app, NO_RESPONSE, update);
}

/// The question when the page does not react.
const NO_RESPONSE: &str = "Monolith does not respond.\n\nQuit anyway? Work in the chats stops, and edits that are \
                           not saved are lost.";
/// The question when the window lost its page for good.
const NO_PAGE: &str = "Monolith's window has stopped working. The chats go on, but cannot be shown.\n\nQuit now? \
                       Work in the chats stops; they can be continued after the next start.";

/// The main window has no page any more and cannot get one (window.rs).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn window_lost(app: &AppHandle) {
    if app.try_state::<Arc<Runtime>>().is_some_and(|rt| !rt.is_ending()) {
        ask_outside(app, NO_PAGE, None);
    }
}

/// The page cannot ask, so the system does, over the window; only the user's click there ends the
/// app. Nothing is written to any chat then: this is an exit like any other, their input closes.
/// `update`: the version the quit restarts into.
fn ask_outside(app: &AppHandle, question: &'static str, update: Option<String>) {
    /// One question at a time.
    static OPEN: AtomicBool = AtomicBool::new(false);
    if OPEN.swap(true, Ordering::AcqRel) {
        return;
    }
    tray::bring_forward(app);
    let app = app.clone();
    drop(tauri::async_runtime::spawn_blocking(move || {
        let owner = app.get_webview_window(MAIN_LABEL).map_or(0, |w| window_handle(&w));
        let answer = platform::ask_yes_no(owner, "Monolith", question);
        OPEN.store(false, Ordering::Release);
        match answer {
            Ok(true) => {
                tracing::warn!("the user quits without the page");
                if let Some(rt) = app.try_state::<Arc<Runtime>>() {
                    leave(&app, &rt);
                }
                ends(&app, update.as_deref());
                hide(&app);
                app.exit(0);
            }
            Ok(false) => tracing::info!("the user waits for the page"),
            Err(e) => tracing::warn!(error = %e, "cannot ask about quitting"),
        }
    }));
}

/// From here on the app only ends: see the module docs. Also for an exit that is not the user's.
pub fn leave(app: &AppHandle, rt: &Runtime) {
    rt.set_ending(true);
    if let Some(lock) = app.try_state::<Arc<InstanceLock>>()
        && let Err(e) = lock.mark_ending()
    {
        tracing::warn!(error = %e, "cannot say in the lock file that the app is ending");
    }
    tray::leave(app);
}

/// Hides the window: nothing in it answers any more while the rest of the app ends, which can take
/// some seconds. Its place is kept first; hidden it has none.
pub fn hide(app: &AppHandle) {
    window_state::keep(app);
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.hide();
    }
}

/// "Quit Monolith" of Search's commands: as Quit in the tray menu.
#[tauri::command]
#[specta::specta]
pub async fn app_quit_request(app: AppHandle) -> Result<(), CommandError> {
    tauri::async_runtime::spawn_blocking(move || request(&app)).await.map_err(CommandError::join)
}

/// The answer to `quit-requested`. `quit` ends every running chat (a running turn is interrupted,
/// every stdin closes at once, the job objects end what is left after [`EXIT_GRACE`] in total) and
/// the app, unless a chat that is not in `stop` works by now: then nothing ends and the result says
/// what to ask about. `cancel` and `asking` end nothing and send nothing.
#[tauri::command]
#[specta::specta]
pub async fn app_quit(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    pending: State<'_, Pending>,
    request: u32,
    answer: QuitAnswer,
) -> Result<QuitOutcome, CommandError> {
    let update = pending.update_of(request);
    pending.heard(request);
    let stop = match answer {
        QuitAnswer::Asking => return Ok(QuitOutcome::Noted),
        QuitAnswer::Cancel => {
            tracing::info!("quit cancelled");
            return Ok(QuitOutcome::Noted);
        }
        QuitAnswer::Quit { stop } => stop,
    };
    // Nothing starts from here on, so what works now is all there is to ask about. A start that was
    // let through before shows itself in a moment.
    rt.set_ending(true);
    if rt.profile_ops.launching() {
        tokio::time::sleep(START_SHOWS).await;
    }
    let busy = busy_sessions(&rt);
    if unasked(&busy, &stop) {
        tracing::info!("a chat works that was not asked about; asking again");
        rt.set_ending(false);
        let again = ask(&app, update.clone()).unwrap_or(QuitRequested { request, sessions: busy, update });
        return Ok(QuitOutcome::Ask { request: again.request, sessions: again.sessions });
    }
    leave(&app, &rt);
    if busy.is_empty() {
        // Nothing to watch end: the processes that only wait go away behind a closed window.
        hide(&app);
    }
    let chats: Vec<_> =
        rt.sessions.all().into_iter().filter(|s| !s.has_exited()).map(|s| Arc::clone(&s.chat)).collect();
    tracing::info!(sessions = chats.len(), "quit confirmed; ending the chats");
    let by = UserAction::clicked("app_quit");
    let killed = end_all(&chats, Some(&by), EXIT_GRACE).await;
    if killed > 0 {
        tracing::warn!(killed, "chats the job objects had to end on quit");
    }
    ends(&app, update.as_deref());
    hide(&app);
    app.exit(0);
    Ok(QuitOutcome::Ends)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn working(id: &str) -> BusySession {
        BusySession { session_id: SessionId::new(id), title: "t".into(), busy: vec![Busy::Turn] }
    }

    #[test]
    fn the_event_and_the_answers_have_the_documented_shape() {
        assert_eq!(QuitRequested::NAME, "quit-requested");
        let card = BusySession { busy: vec![Busy::Card, Busy::Background], ..working("s1") };
        let e = QuitRequested { request: 3, sessions: vec![card.clone()], update: None };
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["request"], 3);
        assert_eq!(v["update"], serde_json::Value::Null);
        assert_eq!(v["sessions"][0]["sessionId"], "s1");
        assert_eq!(v["sessions"][0]["busy"], serde_json::json!(["card", "background"]));
        for (json, want) in [
            (serde_json::json!({ "kind": "asking" }), QuitAnswer::Asking),
            (serde_json::json!({ "kind": "cancel" }), QuitAnswer::Cancel),
            (
                serde_json::json!({ "kind": "quit", "stop": ["s1"] }),
                QuitAnswer::Quit { stop: vec![SessionId::new("s1")] },
            ),
        ] {
            assert_eq!(serde_json::from_value::<QuitAnswer>(json).unwrap(), want);
        }
        // A quit always says which chats were asked about.
        assert!(serde_json::from_value::<QuitAnswer>(serde_json::json!({ "kind": "quit" })).is_err());
        let again = serde_json::to_value(QuitOutcome::Ask { request: 4, sessions: vec![card] }).unwrap();
        assert_eq!((&again["kind"], &again["request"]), (&serde_json::json!("ask"), &serde_json::json!(4)));
        assert_eq!(serde_json::to_value(QuitOutcome::Ends).unwrap(), serde_json::json!({ "kind": "ends" }));
        assert_eq!(serde_json::to_value(QuitOutcome::Noted).unwrap(), serde_json::json!({ "kind": "noted" }));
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
        let busy = [working("s1")];
        assert!(quiet(&[], 0));
        assert!(!quiet(&[], 1), "an unsaved file");
        assert!(!quiet(&busy, 0), "a busy chat");
    }

    /// A quit ends only what the user was asked about: a chat that began to work since then is asked
    /// about first. One that was listed and is done by now needs no second question.
    #[test]
    fn a_chat_that_was_not_asked_about_is_asked_about_first() {
        let ids = |ids: &[&str]| ids.iter().map(|id| SessionId::new(*id)).collect::<Vec<_>>();
        assert!(!unasked(&[], &[]), "a quiet quit");
        assert!(!unasked(&[working("s1")], &ids(&["s1"])));
        assert!(!unasked(&[working("s1")], &ids(&["s1", "s2"])), "s2 is done");
        assert!(!unasked(&[], &ids(&["s1"])));
        assert!(unasked(&[working("s1")], &[]), "a message sent while a quiet quit saved the files");
        assert!(unasked(&[working("s1"), working("s2")], &ids(&["s1"])));
    }

    /// While the app ends nothing starts; it takes that back when it has to ask again.
    #[test]
    fn an_ending_app_starts_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let launch = || {
            rt.profile_ops
                .begin(&monolith_core::ProfileId::new("ab12cd34"), crate::ops::ProfileOp::Launch)
                .map(drop)
                .map_err(|e| e.code.unwrap_or_default())
        };
        assert!(!rt.is_ending() && rt.check_not_ending().is_ok() && launch().is_ok());
        rt.set_ending(true);
        assert!(rt.is_ending());
        assert_eq!(rt.check_not_ending().unwrap_err().code.as_deref(), Some("quitting"));
        assert_eq!(launch(), Err("quitting".into()));
        rt.set_ending(false);
        assert!(!rt.is_ending() && rt.check_not_ending().is_ok() && launch().is_ok());
    }

    #[test]
    fn no_open_chats_means_nothing_is_busy() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        assert!(busy_sessions(&rt).is_empty());
    }

    /// The next request, or a word of the page, ends the wait: an open dialog is not asked again, and
    /// its window may be hidden meanwhile. An old word ends nothing new.
    #[test]
    fn only_the_latest_request_waits_and_only_for_a_first_word() {
        let pending = Pending::default();
        assert!(!pending.waits_for(0), "nothing was asked");
        let first = pending.next(None);
        assert!(pending.waits_for(first));
        let second = pending.next(None);
        assert!(!pending.waits_for(first) && pending.waits_for(second));
        pending.heard(first);
        assert!(pending.waits_for(second), "a word about the one before");
        pending.heard(second);
        assert!(!pending.waits_for(second));
        let third = pending.next(None);
        assert!(third > second && pending.waits_for(third));
    }

    /// A restart into an update is the latest quit's: a quit after it (Quit in the tray) is a plain
    /// one, and an answer to an older request restarts nothing.
    #[test]
    fn only_the_latest_quit_restarts_into_its_update() {
        let pending = Pending::default();
        let update = pending.next(Some("0.1.7".into()));
        assert_eq!(pending.update_of(update).as_deref(), Some("0.1.7"));
        pending.heard(update);
        assert_eq!(pending.update_of(update).as_deref(), Some("0.1.7"), "heard, it is still that quit");
        let plain = pending.next(None);
        assert_eq!(pending.update_of(plain), None);
        assert_eq!(pending.update_of(update), None, "an older request");
    }

    /// Hard constraint 4: the dialog outside the page ends the app like any other exit; it writes to
    /// no chat.
    #[test]
    fn the_dialog_outside_the_page_writes_nothing() {
        let source = include_str!("quit.rs").replace("\r\n", "\n");
        let body = |name: &str| {
            let rest = source.split(&format!("\nfn {name}(")).nth(1).unwrap();
            rest.split("\n}\n").next().unwrap().to_string()
        };
        for name in ["ask_outside", "no_answer"] {
            for forbidden in ["UserAction", "end_all", ".chat.", "interrupt", ".answer(", "stdin"] {
                assert!(!body(name).contains(forbidden), "{name} must not use {forbidden}");
            }
        }
    }
}
