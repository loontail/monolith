//! Quitting with running sessions (brief §6.6; review finding 13).
//!
//! Closing the main window or quitting the app while any session runs does not stop the
//! sessions on its own: the close or exit is prevented and the UI gets one app event,
//! [`QuitRequested`], listing the running sessions. The UI asks the user and answers with
//! [`app_quit`]: `stopSessions: true` sends each session the CLI's own exit keys (the
//! user's choice in that dialog), waits, ends what is left with the job objects and exits;
//! `false` cancels. Without an answer the window stays open. An exit that is not the
//! user's (an error, the system shutting down) writes nothing to any session: the job
//! objects end them ([`crate::runtime::Runtime::shutdown_blocking`]).

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use dardanus_core::{SessionId, SessionStatus};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_specta::Event as _;

use crate::runtime::{CommandError, Runtime};

/// How long the confirmed quit waits for the sessions to exit on their own.
pub const QUIT_GRACE: Duration = Duration::from_secs(10);

/// One running session in the quit dialog.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RunningSession {
    pub session_id: SessionId,
    pub title: String,
    pub status: SessionStatus,
}

/// Emitted (event name `quit-requested`) when the user closes the window or quits while
/// sessions run; the close was prevented. Answer with `app_quit`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct QuitRequested {
    pub sessions: Vec<RunningSession>,
}

/// The sessions that still run (starting, working, blocked or idle).
pub fn running_sessions(rt: &Runtime) -> Vec<RunningSession> {
    let mut out: Vec<RunningSession> = rt
        .sessions
        .all()
        .into_iter()
        .filter(|s| !s.has_exited())
        .map(|s| {
            let stored = rt.db().ok().and_then(|db| db.get_session(&s.id).ok().flatten());
            RunningSession {
                session_id: s.id.clone(),
                title: stored.as_ref().map(|x| x.title.clone()).unwrap_or_default(),
                status: stored.map_or(SessionStatus::Starting, |x| x.status),
            }
        })
        .filter(|s| !matches!(s.status, SessionStatus::Exited | SessionStatus::Failed))
        .collect();
    out.sort_by(|a, b| a.session_id.as_str().cmp(b.session_id.as_str()));
    out
}

/// A close or quit request from the user: true when it must be prevented (sessions run
/// and the user has not confirmed yet); the UI then gets [`QuitRequested`].
pub fn intercept(app: &AppHandle, rt: &Runtime) -> bool {
    if rt.quit_confirmed.load(Ordering::Acquire) {
        return false;
    }
    let sessions = running_sessions(rt);
    if sessions.is_empty() {
        return false;
    }
    tracing::info!(sessions = sessions.len(), "quit requested with running sessions; asking the user");
    if let Err(e) = (QuitRequested { sessions }).emit(app) {
        tracing::warn!(error = %e, "cannot ask about quitting");
    }
    true
}

/// The user's answer to `quit-requested`: `stop_sessions: true` stops every running
/// session (the CLI's own exit keys, then the job objects after a grace period) and quits;
/// `false` cancels (the window stays open, nothing is sent).
#[tauri::command]
#[specta::specta]
pub async fn app_quit(app: AppHandle, rt: State<'_, Arc<Runtime>>, stop_sessions: bool) -> Result<(), CommandError> {
    if !stop_sessions {
        tracing::info!("quit cancelled");
        return Ok(());
    }
    rt.quit_confirmed.store(true, Ordering::Release);
    let live: Vec<_> = rt.sessions.all().into_iter().filter(|s| !s.has_exited()).collect();
    tracing::info!(sessions = live.len(), "quit confirmed; stopping the sessions");
    let mut tasks = Vec::new();
    for s in &live {
        let s = Arc::clone(s);
        tasks.push(tauri::async_runtime::spawn(async move {
            let _ = s.handle.stop().await;
            if !s.wait_exited(QUIT_GRACE).await {
                let _ = tokio::time::timeout(Duration::from_secs(5), s.handle.terminate()).await;
            }
        }));
    }
    for t in tasks {
        let _ = t.await;
    }
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_event_has_the_documented_name_and_shape() {
        assert_eq!(QuitRequested::NAME, "quit-requested");
        let e = QuitRequested {
            sessions: vec![RunningSession {
                session_id: SessionId::new("s1"),
                title: "t".into(),
                status: SessionStatus::Working,
            }],
        };
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["sessions"][0]["sessionId"], "s1");
        assert!(v["sessions"][0].get("status").is_some());
    }

    #[test]
    fn no_running_sessions_means_no_dialog() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = dardanus_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        assert!(running_sessions(&rt).is_empty());
        rt.quit_confirmed.store(true, Ordering::Release);
        assert!(running_sessions(&rt).is_empty());
    }
}
