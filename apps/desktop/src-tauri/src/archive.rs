//! Chats that were not used for "Archive after" (`chat.archiveAfterDays`: 7, 30 or 90 days, or
//! never; 30 by default) archive by themselves (docs/design/redesign/chat.md 2.15, 6.5; plan R16):
//! 30 s after the app starts and then once a day by the wall clock, at most [`MAX_PER_PASS`] at a
//! time. Never a chat that is in the window's strip, whose process runs, that has an open card or
//! whose terminal runs. Nothing is deleted or stopped: an archived chat leaves the side bar and
//! Search still finds it.
//!
//! The first pass that archives anything says so once (`sessions-archived` with `first`), with
//! Undo (`sessions_unarchive`); later passes are silent.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime};

use monolith_core::{SessionId, Timestamp};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_specta::Event as _;

use crate::runtime::{CommandError, Runtime};
use crate::settings::SettingKey;

/// The most chats one pass archives.
pub const MAX_PER_PASS: usize = 200;
/// The first pass, after the app's start.
const FIRST_PASS: Duration = Duration::from_secs(30);
/// The passes after it.
const EVERY: Duration = Duration::from_secs(24 * 60 * 60);
/// How often the clock is looked at.
const TICK: Duration = Duration::from_secs(60);
/// What "Archive after" is while nothing is stored (settings.rs `ARCHIVE_DAYS`).
const DEFAULT_DAYS: u64 = 30;
/// Set once the user was told of a pass (the core's own key).
const NOTICED_KEY: &str = "chat.archiveNoticed";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Emitted (event name `sessions-archived`) when a pass archived chats.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct SessionsArchived {
    pub ids: Vec<SessionId>,
    /// The first pass that archived anything: the user is told, with Undo.
    pub first: bool,
}

/// The chats the window's strip shows (`sessions_keep`).
#[derive(Default)]
pub struct AutoArchive {
    kept: Mutex<HashSet<SessionId>>,
}

impl AutoArchive {
    pub fn keep(&self, ids: Vec<SessionId>) {
        *lock(&self.kept) = ids.into_iter().collect();
    }

    fn kept(&self, id: &SessionId) -> bool {
        lock(&self.kept).contains(id)
    }
}

/// What a pass knows of a chat that is not archived.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Candidate {
    pub id: SessionId,
    /// Its latest event, else when it was made.
    pub last_used: Timestamp,
    pub running: bool,
    pub open_card: bool,
    pub terminal: bool,
    /// In the window's strip.
    pub kept: bool,
}

/// The chats a pass archives at `now` with "Archive after" `days` (0: never), the least recently
/// used first, at most [`MAX_PER_PASS`].
pub fn due(now: Timestamp, days: u64, rows: &[Candidate]) -> Vec<SessionId> {
    if days == 0 {
        return Vec::new();
    }
    let cutoff = now.0.saturating_sub(i64::try_from(days).unwrap_or(i64::MAX).saturating_mul(DAY_MS));
    let mut old: Vec<&Candidate> = rows
        .iter()
        .filter(|r| r.last_used.0 < cutoff && !r.running && !r.open_card && !r.terminal && !r.kept)
        .collect();
    old.sort_by(|a, b| a.last_used.cmp(&b.last_used).then_with(|| a.id.cmp(&b.id)));
    old.into_iter().take(MAX_PER_PASS).map(|r| r.id.clone()).collect()
}

/// "Archive after" as stored; a value that is none of its choices reads as the default.
fn days(rt: &Runtime) -> u64 {
    let key = SettingKey::ChatArchiveAfterDays;
    rt.store
        .setting_get(key.as_str())
        .ok()
        .flatten()
        .filter(|v| key.validate(v).is_ok())
        .and_then(|v| v.as_u64())
        .unwrap_or(DEFAULT_DAYS)
}

/// One pass at `now`: the chats it archived.
pub fn pass(rt: &Runtime, now: Timestamp) -> Result<Vec<SessionId>, CommandError> {
    let days = days(rt);
    if days == 0 {
        return Ok(Vec::new());
    }
    let db = rt.db()?;
    let rows: Vec<Candidate> = db
        .list_sessions(&monolith_store::SessionFilter::default())?
        .into_iter()
        .map(|row| {
            let id = row.session.id.clone();
            Candidate {
                last_used: row.last_event_at.unwrap_or(row.session.created_at),
                running: rt.sessions.find(&id).is_some_and(|live| live.chat.is_running()),
                open_card: row.open_interactions > 0,
                terminal: rt.chat_terminals.is_open(&id),
                kept: rt.archive.kept(&id),
                id,
            }
        })
        .collect();
    let ids = due(now, days, &rows);
    for id in &ids {
        db.set_session_archived(id, true)?;
    }
    Ok(ids)
}

/// Whether the user is told of this pass: the first one that archived anything.
fn first_told(rt: &Runtime) -> bool {
    if rt.store.setting_get(NOTICED_KEY).ok().flatten().is_some() {
        return false;
    }
    if let Err(e) = rt.store.setting_set(NOTICED_KEY, &serde_json::Value::Bool(true)) {
        tracing::warn!(error = %e, "cannot keep that archived chats were told");
    }
    true
}

fn run_pass(app: &AppHandle, rt: &Runtime) {
    match pass(rt, monolith_adapter_claude::session::now()) {
        Ok(ids) if ids.is_empty() => {}
        Ok(ids) => {
            tracing::info!(count = ids.len(), "chats that were not used archived");
            let event = SessionsArchived { ids, first: first_told(rt) };
            if let Err(e) = event.emit(app) {
                tracing::warn!(error = %e, "cannot tell of archived chats");
            }
        }
        Err(e) => tracing::warn!(error = %e, "the archive pass failed"),
    }
}

/// Starts the passes on a thread of their own.
pub fn start(app: &AppHandle, rt: &Arc<Runtime>) {
    let (app, rt) = (app.clone(), Arc::clone(rt));
    let started = std::thread::Builder::new().name("auto-archive".into()).spawn(move || {
        let mut next = SystemTime::now() + FIRST_PASS;
        loop {
            if rt.is_ending() {
                return;
            }
            // The wall clock: a computer that slept is behind on a monotonic one.
            if SystemTime::now() >= next {
                run_pass(&app, &rt);
                next = SystemTime::now() + EVERY;
            }
            let left = next.duration_since(SystemTime::now()).unwrap_or_default();
            std::thread::sleep(left.clamp(Duration::from_secs(1), TICK));
        }
    });
    if let Err(e) = started {
        tracing::warn!(error = %e, "the archive passes cannot start");
    }
}

/// The chats in the window's strip, whenever it changes: no pass archives them.
#[tauri::command]
#[specta::specta]
pub async fn sessions_keep(rt: State<'_, Arc<Runtime>>, ids: Vec<SessionId>) -> Result<(), CommandError> {
    rt.archive.keep(ids);
    Ok(())
}

/// Undo of a pass (the user's click on its notice): the chats come back. One that is gone is left.
#[tauri::command]
#[specta::specta]
pub async fn sessions_unarchive(rt: State<'_, Arc<Runtime>>, ids: Vec<SessionId>) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || -> Result<(), CommandError> {
        let db = rt.db()?;
        for id in ids.iter().take(MAX_PER_PASS) {
            if db.get_session(id)?.is_some() {
                db.set_session_archived(id, false)?;
            }
        }
        Ok(())
    })
    .await
    .map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: Timestamp = Timestamp(1_000 * DAY_MS);

    fn chat(id: &str, days_ago: i64) -> Candidate {
        Candidate {
            id: SessionId::new(id),
            last_used: Timestamp(NOW.0 - days_ago * DAY_MS),
            running: false,
            open_card: false,
            terminal: false,
            kept: false,
        }
    }

    fn ids(list: &[SessionId]) -> Vec<&str> {
        list.iter().map(SessionId::as_str).collect()
    }

    #[test]
    fn chats_older_than_the_setting_archive_the_oldest_first() {
        let rows = [chat("new", 3), chat("old", 40), chat("older", 95), chat("edge", 30)];
        assert_eq!(ids(&due(NOW, 30, &rows)), ["older", "old"]);
        assert_eq!(ids(&due(NOW, 90, &rows)), ["older"]);
        assert_eq!(ids(&due(NOW, 7, &rows)), ["older", "old", "edge"]);
        assert!(due(NOW, 0, &rows).is_empty(), "never");
    }

    #[test]
    fn never_one_that_is_open_runs_waits_or_has_a_terminal() {
        let rows = [
            Candidate { kept: true, ..chat("open", 60) },
            Candidate { running: true, ..chat("running", 60) },
            Candidate { open_card: true, ..chat("waiting", 60) },
            Candidate { terminal: true, ..chat("terminal", 60) },
            chat("idle", 60),
        ];
        assert_eq!(ids(&due(NOW, 30, &rows)), ["idle"]);
    }

    #[test]
    fn a_pass_takes_at_most_two_hundred() {
        let rows: Vec<Candidate> = (0..250).map(|i| chat(&format!("c{i:03}"), 40 + i)).collect();
        let picked = due(NOW, 30, &rows);
        assert_eq!(picked.len(), MAX_PER_PASS);
        assert_eq!(picked[0].as_str(), "c249", "the least recently used first");
    }

    fn seed(db: &monolith_store::Store, id: &str, created: Timestamp) {
        use monolith_core::{Profile, ProfileId, Project, ProjectId, ProviderId, Session, SessionStatus};
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f8cff".into(),
            home_dir: None,
            env_allowlist: vec![],
            identity_pin: None,
            created_at: Timestamp(1),
        };
        db.upsert_profile(&profile).unwrap();
        let project =
            Project { id: ProjectId::new("p1"), name: "demo".into(), path: r"C:\src\demo".into(), repo: None };
        db.upsert_project(&project).unwrap();
        db.upsert_session(&Session {
            id: SessionId::new(id),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id,
            project_id: project.id,
            worktree_id: None,
            vendor_sessions: vec![],
            title: id.into(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: created,
            archived: false,
            started_identity: None,
            fork: None,
        })
        .unwrap();
    }

    #[test]
    fn a_pass_archives_in_the_store_and_says_so_once() {
        let tmp = tempfile::tempdir().unwrap();
        let rt = Runtime::for_tests(
            &monolith_core::Paths { root: tmp.path().join("home") },
            Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()),
        );
        let db = rt.db().unwrap();
        for (id, days_ago) in [("s-old", 50), ("s-new", 1), ("s-kept", 50)] {
            seed(db, id, Timestamp(NOW.0 - days_ago * DAY_MS));
        }
        rt.archive.keep(vec![SessionId::new("s-kept")]);
        assert_eq!(ids(&pass(&rt, NOW).unwrap()), ["s-old"]);
        assert!(db.get_session(&SessionId::new("s-old")).unwrap().unwrap().archived);
        assert!(!db.get_session(&SessionId::new("s-kept")).unwrap().unwrap().archived);
        assert!(pass(&rt, NOW).unwrap().is_empty(), "an archived chat is not archived again");
        rt.store.setting_set(SettingKey::ChatArchiveAfterDays.as_str(), &serde_json::json!(0)).unwrap();
        rt.archive.keep(Vec::new());
        assert!(pass(&rt, NOW).unwrap().is_empty(), "Never");
        rt.store.setting_set(SettingKey::ChatArchiveAfterDays.as_str(), &serde_json::json!(7)).unwrap();
        assert_eq!(ids(&pass(&rt, NOW).unwrap()), ["s-kept"]);
        assert!(first_told(&rt));
        assert!(!first_told(&rt), "later passes are silent");
    }
}
