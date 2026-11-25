//! "Open in terminal" (docs/design/redesign/chat.md 2.14, 6.4; ADR 0034): a chat's own CLI, the
//! installed one and unmodified, on the chat's conversation (`claude --resume <id>`) in a tab of the
//! terminal panel, in the chat's folder, with the account's environment.
//!
//! This file is the one bridge between the chats and the shells: the session modules know nothing
//! of shells and the shell host nothing of chats (the source scan of `shells/tests.rs`). It starts
//! the CLI as a program of the shell host with a `label`, a `tag` (the chat's id) and an
//! `on_exit`; from then on the program is the user's: only their keys and pastes reach it, through
//! the panel's own input path. Monolith writes nothing into it and reads nothing back from it.
//!
//! - **Order** of [`session_open_terminal`]: the checks of a launch (the account may launch and is
//!   signed in, the chat has a conversation, its worktree is there, its folder is trusted and runs
//!   no credential helper, the CLI and its gate, the policy's version range), then the chat's own
//!   process ends (quietly when idle; with `stopFirst` when work runs, else `chatWorking`), then
//!   the conversation's lock, then the start.
//! - **The lock** is the one a chat's launch takes (the chat's id and its conversation, one slot of
//!   the account), held until the program ends: the chat cannot start meanwhile (`conversationOpen`).
//! - **Its end** releases the lock and stores `chatTerminal {open: false}` on the chat, which the
//!   transcript shows as a divider; its start stored `{open: true}`. The app's exit ends it with
//!   every shell; one that a crash left open is closed at the next start ([`sweep`]).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use monolith_adapter_claude::adapter::AdapterError;
use monolith_core::SessionId;
use serde_json::json;
use tauri::State;
use tauri::ipc::Channel;

use crate::profiles::get_profile;
use crate::runtime::{CommandError, Runtime};
use crate::shells::{OnExit, ShellEvent, ShellHost, ShellInfo, ShellKind, ShellProgram, Started};
use crate::termio::{TerminalBytes, check_size};

/// The event a chat gets when its terminal starts and ends (`{open}`).
pub const EVENT: &str = "chatTerminal";
/// The chats whose terminal ran when the app last stopped (the core's own key).
const OPEN_KEY: &str = "chat.terminalsOpen";
/// The longest tab name.
const MAX_LABEL: usize = 200;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Ends a chat's terminal and what it started; false when none ran (blocking).
type End = Arc<dyn Fn() -> bool + Send + Sync>;

/// The chats whose CLI runs in a terminal now.
#[derive(Default)]
pub struct ChatTerminals {
    open: Mutex<HashMap<SessionId, End>>,
}

impl ChatTerminals {
    pub fn is_open(&self, id: &SessionId) -> bool {
        lock(&self.open).contains_key(id)
    }

    pub fn open_ids(&self) -> Vec<SessionId> {
        let mut ids: Vec<SessionId> = lock(&self.open).keys().cloned().collect();
        ids.sort();
        ids
    }

    /// Ends the chat's terminal (Archive and Delete, after the user's answer); false when none ran
    /// (blocking).
    pub fn end(&self, id: &SessionId) -> bool {
        // Not under the lock: the end comes back through `ended`.
        let end = lock(&self.open).get(id).cloned();
        end.is_some_and(|end| end())
    }

    fn opened(&self, rt: &Runtime, id: &SessionId, end: End) {
        lock(&self.open).insert(id.clone(), end);
        self.keep(rt);
    }

    fn ended(&self, rt: &Runtime, id: &SessionId) {
        lock(&self.open).remove(id);
        self.keep(rt);
    }

    /// What [`sweep`] reads at the next start.
    fn keep(&self, rt: &Runtime) {
        let ids: Vec<String> = self.open_ids().iter().map(ToString::to_string).collect();
        let stored = if ids.is_empty() {
            rt.store.setting_delete(OPEN_KEY)
        } else {
            rt.store.setting_set(OPEN_KEY, &json!(ids))
        };
        if let Err(e) = stored {
            tracing::warn!(error = %e, "cannot keep the chats open in a terminal");
        }
    }
}

/// At the app's start: a chat whose terminal ran when the app stopped without hearing its end (a
/// crash) gets that end now, so it is not locked and its transcript says where it left off.
pub fn sweep(rt: &Runtime) {
    let Ok(Some(value)) = rt.store.setting_get(OPEN_KEY) else { return };
    let ids: Vec<String> = serde_json::from_value(value).unwrap_or_default();
    for id in ids {
        let id = SessionId::new(id);
        if let Err(e) = crate::sessions::record_app_event(rt, &id, EVENT, json!({ "open": false })) {
            tracing::debug!(session = %id, error = %e, "a chat's terminal end could not be stored");
        }
    }
    if let Err(e) = rt.store.setting_delete(OPEN_KEY) {
        tracing::warn!(error = %e, "cannot clear the chats open in a terminal");
    }
}

/// A tab's name as the UI words it ("Claude: <title>"): printable, at most [`MAX_LABEL`].
fn checked_label(label: &str) -> Result<String, CommandError> {
    let label = monolith_adapter_claude::stream::clean_text(label.trim());
    if label.is_empty() || label.chars().count() > MAX_LABEL || label.chars().any(char::is_control) {
        return Err(CommandError::invalid(format!("the tab's name must be 1-{MAX_LABEL} printable characters")));
    }
    Ok(label)
}

/// The code of a refusal of the resume command, as the UI reads them (chat.md 6.4).
fn refusal(e: AdapterError) -> CommandError {
    match &e {
        AdapterError::NoInstallation { .. } => CommandError::refused("cliMissing", e.to_string()),
        AdapterError::Refused(_) => CommandError::refused("notStarted", e.to_string()),
        _ => CommandError::from_adapter(e),
    }
}

/// "Open in terminal" (the user's click in the chat menu; with `stopFirst` after "Stop and open"):
/// the chat's CLI on its conversation in a new tab of the terminal panel, named `label`. Refused
/// with `notStarted` (no conversation yet), `chatWorking` (work runs and `stopFirst` is false),
/// `conversationOpen` (its terminal runs already, or a process holds the conversation),
/// `worktreeRemoved`, `trustRequired`, `projectApiKeyHelper`, `cliMissing`, `belowGate`,
/// `policyVersionBlocked`, `notSignedIn`, `profileRemoved`, `profileBusy`, `tooManyShells`,
/// `devCdpActive` and `spawnFailed`. Returns the tab's shell, which the panel shows as any other.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn session_open_terminal(
    rt: State<'_, Arc<Runtime>>,
    host: State<'_, Arc<ShellHost>>,
    session_id: SessionId,
    stop_first: bool,
    label: String,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<ShellEvent>,
) -> Result<ShellInfo, CommandError> {
    let (rt, host) = (Arc::clone(&rt), Arc::clone(&host));
    check_size(cols, rows)?;
    let label = checked_label(&label)?;
    rt.check_cdp()?;
    rt.check_not_ending()?;
    if rt.chat_terminals.is_open(&session_id) {
        return Err(CommandError::refused("conversationOpen", "this chat is open in the terminal"));
    }
    let (session, profile, project, worktree, trusted) = {
        let (rt, id) = (Arc::clone(&rt), session_id.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<_, CommandError> {
            let db = rt.db()?;
            let session = db.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            let profile = get_profile(&rt, &session.profile_id)?;
            let project = db
                .get_project(&session.project_id)?
                .ok_or_else(|| CommandError::not_found(format!("no project {}", session.project_id)))?;
            let worktree =
                session.worktree_id.as_ref().map(|w| crate::worktrees::usable(&rt, &project, w)).transpose()?;
            let trusted = crate::trust::trusted_for(&rt, &project, &session);
            Ok((session, profile, project, worktree, trusted))
        })
        .await
        .map_err(CommandError::join)??
    };
    crate::sessions::lifecycle::check_launchable_profile(&rt, &profile.id)?;
    if rt.adapter.resume_target(&session, &profile).is_none() {
        return Err(CommandError::refused("notStarted", "the chat has no conversation yet"));
    }
    // No logout, removal or sign-in of the account while it starts (ops.rs).
    let _op = rt.profile_ops.begin(&profile.id, crate::ops::ProfileOp::Launch)?;
    let cwd = worktree.as_ref().map_or_else(|| project.path.clone(), monolith_core::Worktree::chat_dir);
    let command = {
        let (rt, session, profile, worktree) = (Arc::clone(&rt), session.clone(), profile.clone(), worktree.clone());
        tauri::async_runtime::spawn_blocking(move || {
            rt.adapter.resume_command_blocking(&session, &profile, worktree.as_ref(), &cwd, trusted.as_deref())
        })
        .await
        .map_err(CommandError::join)?
        .map_err(refusal)?
    };
    // The chat's own process ends first: two processes on one conversation lose messages.
    if let Some(live) = rt.sessions.find(&session_id)
        && live.chat.is_running()
    {
        let by = monolith_adapter_claude::structured::UserAction::clicked("session_open_terminal");
        if !live.chat.close_idle(&by).await {
            if !stop_first {
                let work = live.chat.close_facts().map(|f| f.held_by().join(", ")).unwrap_or_default();
                return Err(CommandError::refused("chatWorking", format!("work runs in this chat: {work}")));
            }
            if let Err(e) = live.handle.stop().await {
                tracing::debug!(error = %e, "stop before the terminal");
            }
        }
        live.wait_exited(rt.adapter.config().session.close_wait()).await;
    }
    let guard = rt
        .adapter
        .locks()
        .acquire(&profile.id, &[session_id.to_string(), command.conversation.clone()])
        .map_err(|e| CommandError::from_adapter(e.into()))?;
    let spec = command.spec;
    let cwd = spec.cwd.clone().ok_or_else(|| CommandError::invalid("the terminal needs the chat's folder"))?;
    let program = ShellProgram { kind: ShellKind::Chat, program: spec.program, args: spec.args };
    // The end waits until the start is told (a program may end at once): first `{open: true}`,
    // then `{open: false}`.
    let (told, start_told) = std::sync::mpsc::channel::<()>();
    let on_exit: OnExit = {
        let (rt, id) = (Arc::clone(&rt), session_id.clone());
        Box::new(move |exit_code| {
            let _ = start_told.recv();
            drop(guard);
            rt.chat_terminals.ended(&rt, &id);
            tracing::info!(session = %id, exit_code = ?exit_code, "a chat's terminal ended");
            if let Err(e) = crate::sessions::record_app_event(&rt, &id, EVENT, json!({ "open": false })) {
                tracing::warn!(session = %id, error = %e, "cannot store a chat's terminal end");
            }
        })
    };
    let started = Started { label: Some(label), tag: Some(session_id.to_string()), on_exit: Some(on_exit) };
    let shell = {
        let host = Arc::clone(&host);
        tauri::async_runtime::spawn_blocking(move || {
            host.open_program(program, spec.env, cwd, false, (cols, rows), on_output, on_events, started)
        })
        .await
        .map_err(CommandError::join)??
    };
    let end: End = {
        let (host, tag) = (Arc::clone(&host), session_id.to_string());
        Arc::new(move || host.close_tagged(&tag))
    };
    rt.chat_terminals.opened(&rt, &session_id, end);
    let recorded = {
        let (rt, id) = (Arc::clone(&rt), session_id.clone());
        tauri::async_runtime::spawn_blocking(move || {
            crate::sessions::record_app_event(&rt, &id, EVENT, json!({ "open": true }))
        })
        .await
    };
    let _ = told.send(());
    if let Ok(Err(e)) | Err(e) = recorded.map_err(CommandError::join) {
        tracing::warn!(session = %session_id, error = %e, "cannot store a chat's terminal start");
    }
    tracing::info!(session = %session_id, shell = %shell.id, "a chat opened in the terminal");
    Ok(shell.info())
}
