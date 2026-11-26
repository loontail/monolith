//! What a chat loaded, and MCP sign-in (docs/design/extensions.md).
//!
//! - `session_extensions_view` is the call of a Context panel the user opened and that is on
//!   screen: `opened` when it opens, its window comes back or a turn ended, then the follow-ups the
//!   answer's `nextInMs` asks for, while a server is pending (D1, ADR 0009). The proof of it
//!   ([`ViewOpen`]) is made here and nowhere else; the runtime enforces the schedule, so another
//!   call writes nothing.
//! - `session_extensions_choose` changes what the chat turned off, on the user's click: kept in the
//!   chat's options for every later launch (its generated `--settings`); a skill also goes to the
//!   running process ([`ChatSession::choose`]), a server or a plugin with a restart at the next
//!   message.
//! - `session_extensions_reload`, `session_mcp_reconnect` and `session_mcp_enable` are clicks.
//! - `session_mcp_sign_in` runs the CLI's own `claude mcp login <server>` on the user's
//!   click, in browser mode or in the embedded console, and reconnects the server when it
//!   ends with 0, as part of the same click. Monolith never sees a token.

use std::sync::Arc;

use monolith_adapter_claude::mcp_login::{McpLoginFolder, needs_project_folder};
use monolith_adapter_claude::structured::{ChoiceResult, McpViewRead, UserAction, ViewOpen};
use monolith_core::{ExtensionChange, ExtensionChoices, Profile, ProfileId, SessionHandle, SessionId};
use serde::Serialize;
use serde_json::Value;
use tauri::State;
use tauri::ipc::Channel;

use crate::profiles::get_profile;
use crate::runtime::{CommandError, Runtime};
use crate::terminals::{LoginMode, Terminal, TerminalBytes, TerminalEvent};

/// What a Context panel's call (or an MCP click) did.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct McpViewReadView {
    /// `mcp_status` was written now.
    pub asked: bool,
    /// When the open view may call again (a server is pending), in ms; `None`: not again.
    pub next_in_ms: Option<u32>,
}

impl From<McpViewRead> for McpViewReadView {
    fn from(r: McpViewRead) -> Self {
        McpViewReadView { asked: r.asked, next_in_ms: r.next_in_ms.map(|ms| u32::try_from(ms).unwrap_or(u32::MAX)) }
    }
}

/// The read of a Context panel that the user opened and that is on screen (D1): `opened` when it
/// opens, its window comes back, a turn ended or on its Try again, then only the follow-ups the
/// answer's `nextInMs` asks for. The runtime sends `mcp_status` only on its schedule; the answer
/// arrives as `mcpStatusChanged`. A chat that is not open, or has no process, asks for nothing.
/// Refused with `controlRequestRefused` or `controlFailed` when Claude Code did not answer.
#[tauri::command]
#[specta::specta]
pub async fn session_extensions_view(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    opened: bool,
) -> Result<McpViewReadView, CommandError> {
    let Some(live) = rt.sessions.find(&session_id) else {
        return Ok(McpViewReadView { asked: false, next_in_ms: None });
    };
    let by = ViewOpen::visible("session_extensions_view");
    live.chat.mcp_view(&by, opened).await.map(Into::into).map_err(CommandError::from_core)
}

/// What a choice did (`session_extensions_choose`).
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChoiceView {
    /// The chat's choices after the change.
    pub choices: ExtensionChoices,
    /// The running process lacks some of the choices: it restarts at the next message.
    pub pending: bool,
}

impl From<ChoiceResult> for ChoiceView {
    fn from(r: ChoiceResult) -> Self {
        ChoiceView { choices: r.choices, pending: r.pending }
    }
}

/// Keeps the chat's choices with its options (what its next launches use).
fn keep_choices(rt: &Runtime, id: &SessionId, choices: &ExtensionChoices) {
    let mut o = crate::sessions::options::load_options(rt, id);
    o.extensions = (!choices.is_empty()).then(|| choices.clone());
    crate::sessions::options::save_options(rt, id, &o);
}

/// "Turn off here" and "Turn on here", the user's click: a plugin, a skill or an MCP server off for
/// this chat, or on again. Kept for every later launch; a skill goes to the running process now, a
/// server or a plugin with a restart at the chat's next message. No settings file is written.
/// Refused without a write: `invalid`, `policyLocked`, `nothingToResume`; a CLI error reply is
/// `controlRequestRefused`.
#[tauri::command]
#[specta::specta]
pub async fn session_extensions_choose(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    change: ExtensionChange,
) -> Result<ChoiceView, CommandError> {
    let by = UserAction::clicked("session_extensions_choose");
    let rt = Arc::clone(&rt);
    let live = crate::sessions::lifecycle::open_or_reopen(&rt, &session_id).await?;
    let done = live.chat.choose(&by, change).await.map_err(CommandError::from_core)?;
    keep_choices(&rt, &session_id, &done.choices);
    Ok(done.into())
}

/// Loads the chat's plugins again, the user's click on a failed plugin's Reload. Refused:
/// `notRunning`, `controlRequestRefused`.
#[tauri::command]
#[specta::specta]
pub async fn session_extensions_reload(rt: State<'_, Arc<Runtime>>, session_id: SessionId) -> Result<(), CommandError> {
    let by = UserAction::clicked("session_extensions_reload");
    let live = rt.sessions.get(&session_id)?;
    live.chat.reload_plugins(&by).await.map_err(CommandError::from_core)
}

/// "Turn on" for a server that Claude Code itself keeps off for the project (`mcp_toggle`), the
/// user's click; then one `mcp_status`. The CLI remembers it for the project, so on the adopted
/// default login it asks once more (`ownSetupConfirm`; D5). Refused: `notRunning`,
/// `unknownServer`, `policyLocked`, `controlRequestRefused`.
#[tauri::command]
#[specta::specta]
pub async fn session_mcp_enable(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    server: String,
    own_setup_confirmed: bool,
) -> Result<McpViewReadView, CommandError> {
    let by = UserAction::clicked("session_mcp_enable");
    let live = rt.sessions.get(&session_id)?;
    let (rt, id) = (Arc::clone(&rt), live.chat.profile_id().clone());
    let profile =
        tauri::async_runtime::spawn_blocking(move || get_profile(&rt, &id)).await.map_err(CommandError::join)??;
    check_own_setup(&profile, own_setup_confirmed)?;
    let done = live.chat.mcp_enable(&by, &server).await.map_err(CommandError::from_core)?;
    Ok(done.into())
}

/// Reconnect (`mcp_reconnect`), the user's click; then one `mcp_status`.
#[tauri::command]
#[specta::specta]
pub async fn session_mcp_reconnect(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    server: String,
) -> Result<McpViewReadView, CommandError> {
    let by = UserAction::clicked("session_mcp_reconnect");
    let live = rt.sessions.get(&session_id)?;
    let done = live.chat.mcp_reconnect(&by, &server).await.map_err(CommandError::from_core)?;
    Ok(done.into())
}

/// The latest `mcp_status` row of a chat's server (a sign-in needs one: the tab read it).
pub(crate) fn server_row(servers: Option<Vec<Value>>, server: &str) -> Option<Value> {
    servers?.into_iter().find(|s| s.get("name").and_then(Value::as_str) == Some(server))
}

/// Where a server's sign-in may run (blocking: reads the store and the chat's folder): a
/// `project` or `local` server in the chat's folder, once Monolith's trust for it matches
/// (`trustRequired` otherwise); every other server in the profile's own folder.
fn sign_in_folder(rt: &Runtime, session_id: &SessionId, row: &Value) -> Result<McpLoginFolder, CommandError> {
    let scope = row.get("scope").and_then(Value::as_str);
    let source = row.get("source").and_then(Value::as_str);
    if !needs_project_folder(scope, source) {
        return Ok(McpLoginFolder::Profile);
    }
    let db = rt.db()?;
    let session =
        db.get_session(session_id)?.ok_or_else(|| CommandError::not_found(format!("no session {session_id}")))?;
    let project = db
        .get_project(&session.project_id)?
        .ok_or_else(|| CommandError::not_found(format!("no project {}", session.project_id)))?;
    let worktree = session.worktree_id.as_ref().map(|w| crate::worktrees::usable(rt, &project, w)).transpose()?;
    let fingerprint = crate::trust::require_trusted_in(rt, &project, worktree.as_ref())?;
    let folder = worktree.as_ref().map_or_else(|| project.path.clone(), monolith_core::Worktree::chat_dir);
    Ok(McpLoginFolder::Project { folder, trusted_fingerprint: Some(fingerprint) })
}

/// The adopted default login asks once more before a sign-in: the CLI keeps the token in the
/// user's own setup (D5).
pub(crate) fn check_own_setup(profile: &Profile, confirmed: bool) -> Result<(), CommandError> {
    if monolith_adapter_claude::extcli::is_own_setup(profile) && !confirmed {
        return Err(CommandError::refused(
            "ownSetupConfirm",
            "this changes your own Claude Code setup outside Monolith; confirm it first",
        ));
    }
    Ok(())
}

/// Checks a sign-in may start for `server` of the chat; returns the profile and the folder.
fn sign_in_plan(
    rt: &Runtime,
    session_id: &SessionId,
    profile_id: &ProfileId,
    servers: Option<Vec<Value>>,
    server: &str,
    own_setup_confirmed: bool,
) -> Result<(monolith_core::Profile, McpLoginFolder), CommandError> {
    let row = server_row(servers, server)
        .ok_or_else(|| CommandError::refused("unknownServer", "this chat reported no MCP server of that name"))?;
    if row.get("transport").and_then(Value::as_str) == Some("claudeai-proxy")
        || row.get("source").and_then(Value::as_str) == Some("claudeai")
    {
        return Err(CommandError::refused(
            "accountConnector",
            "an account connector is signed in from the account's connector settings",
        ));
    }
    if row.get("status").and_then(Value::as_str) != Some("needs-auth") {
        return Err(CommandError::refused("signInNotNeeded", "this MCP server does not ask for a sign-in"));
    }
    if rt.terminals.login_of(profile_id).is_some() {
        return Err(CommandError::refused("signInRunning", "the account's own sign-in is running"));
    }
    if rt.terminals.mcp_sign_in_of(profile_id).is_some() {
        return Err(CommandError::refused("mcpSignInRunning", "an MCP sign-in of this account is running"));
    }
    let profile = get_profile(rt, profile_id)?;
    check_own_setup(&profile, own_setup_confirmed)?;
    let folder = sign_in_folder(rt, session_id, &row)?;
    Ok((profile, folder))
}

/// "Sign in" for an MCP server the chat's latest status reports `needs-auth` (the user's
/// click): `claude mcp login <server>` with the profile's environment.
///
/// - `mode: browser`: on pipes, no console; the CLI opens the system browser. `onEvents`
///   gets `started`, then `exited`; `onOutput` stays silent (the output is dropped, never
///   parsed or stored).
/// - `mode: console` (the fallback): the same command in the embedded console of `cols` x
///   `rows`, which the user drives.
///
/// When it ends with 0, the chat reconnects the server and reads its status, as part of
/// this click; `onEvents` then gets `mcpReconnected` with the server's status and when an open
/// Context view may read again. Refused:
/// `unknownServer`, `accountConnector` (a link-out instead), `signInNotNeeded`,
/// `trustRequired` (a project server's folder is not trusted), `signInRunning`,
/// `mcpSignInRunning`, `ownSetupConfirm` (the adopted default login, until the user confirmed
/// "This changes your own Claude Code setup outside Monolith"; D5). Returns the terminal id
/// (`terminal_close` cancels it).
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn session_mcp_sign_in(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    server: String,
    own_setup_confirmed: bool,
    mode: LoginMode,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<String, CommandError> {
    let by = UserAction::clicked("session_mcp_sign_in");
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    monolith_adapter_claude::mcp_login::check_server_name(&server)?;
    let live = rt.sessions.get(&session_id)?;
    let profile_id = live.chat.profile_id().clone();
    let servers = live.chat.mcp_servers();
    let (profile, folder) = {
        let (rt, id, p, s) = (Arc::clone(&rt), session_id.clone(), profile_id.clone(), server.clone());
        tauri::async_runtime::spawn_blocking(move || sign_in_plan(&rt, &id, &p, servers, &s, own_setup_confirmed))
            .await
            .map_err(CommandError::join)??
    };
    let terminal = rt.terminals.add_mcp_sign_in(&session_id, &profile_id, &server, mode);
    terminal.attach(on_output, Some(on_events));
    let started = start_sign_in(&rt, &by, &terminal, &profile, &server, &folder, mode, cols, rows).await;
    let ended_rx = match started {
        Ok(ended) => ended,
        Err(e) => {
            rt.terminals.remove(&terminal.id);
            return Err(e);
        }
    };
    terminal.send_event(TerminalEvent::Started { mode });
    tracing::info!(session = %session_id, profile = %profile_id, ?mode, "mcp sign-in started");
    let (t, rt2) = (Arc::clone(&terminal), Arc::clone(&rt));
    tauri::async_runtime::spawn(async move {
        let code = ended_rx.await.unwrap_or(None);
        tracing::info!(session = %session_id, exit_code = ?code, "mcp sign-in ended");
        t.mark_ended(code);
        t.send_event(TerminalEvent::Exited { exit_code: code });
        if code == Some(0) {
            // The same click: the server connects with the CLI's new token.
            let (status, next_in_ms) = match rt2.sessions.find(&session_id) {
                Some(live) => match live.chat.mcp_reconnect(&by, &server).await {
                    Ok(read) => (
                        server_row(live.chat.mcp_servers(), &server)
                            .and_then(|r| r.get("status").and_then(Value::as_str).map(str::to_string)),
                        McpViewReadView::from(read).next_in_ms,
                    ),
                    Err(e) => {
                        tracing::info!(session = %session_id, error = %e, "reconnect after the mcp sign-in failed");
                        (None, None)
                    }
                },
                None => (None, None),
            };
            t.send_event(TerminalEvent::McpReconnected { status, next_in_ms });
        }
        rt2.terminals.remove(&t.id);
    });
    Ok(terminal.id.clone())
}

/// Starts `claude mcp login <server>` for a terminal of the registry, in browser mode (no
/// console, output dropped) or in the embedded console; the receiver gets its exit code. The
/// user's click (`by`) is the caller's.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn start_sign_in(
    rt: &Arc<Runtime>,
    by: &UserAction,
    terminal: &Arc<Terminal>,
    profile: &Profile,
    server: &str,
    folder: &McpLoginFolder,
    mode: LoginMode,
    cols: u16,
    rows: u16,
) -> Result<tokio::sync::oneshot::Receiver<Option<u32>>, CommandError> {
    tracing::debug!(by = by.command(), ?mode, "mcp sign-in starts");
    // When the CLI's sign-in ends: its exit code.
    let (ended_tx, ended_rx) = tokio::sync::oneshot::channel::<Option<u32>>();
    let server = server.to_string();
    let started = match mode {
        LoginMode::Browser => {
            let (adapter, p, s, f) = (Arc::clone(&rt.adapter), profile.clone(), server.clone(), folder.clone());
            let spawned = tauri::async_runtime::spawn_blocking(move || adapter.mcp_login_process(&p, &s, &f))
                .await
                .map_err(CommandError::join)?;
            spawned.map(|login| {
                let login = Arc::new(login);
                rt.terminals.set_login_process(terminal, Arc::clone(&login));
                tauri::async_runtime::spawn(async move {
                    let code = tauri::async_runtime::spawn_blocking(move || login.wait(None)).await.unwrap_or(None);
                    let _ = ended_tx.send(code);
                });
            })
        }
        LoginMode::Console => {
            let (adapter, p, s, f) = (Arc::clone(&rt.adapter), profile.clone(), server.clone(), folder.clone());
            let spec = tauri::async_runtime::spawn_blocking(move || adapter.mcp_login_command(&p, &s, &f))
                .await
                .map_err(CommandError::join)?;
            match spec {
                Err(e) => Err(e),
                Ok(spec) => {
                    let sink_terminal = Arc::clone(terminal);
                    let ended = Arc::new(std::sync::Mutex::new(Some(ended_tx)));
                    let make_sink = move || -> monolith_pty::EventSink {
                        let t = Arc::clone(&sink_terminal);
                        let ended = Arc::clone(&ended);
                        // The console's output is not parsed: the bytes go to the view only.
                        Box::new(move |event| match event {
                            monolith_pty::PtyEvent::Output(bytes) => t.push_output(&bytes),
                            monolith_pty::PtyEvent::Exited(code) => {
                                let tx = ended.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take();
                                if let Some(tx) = tx {
                                    let _ = tx.send(code);
                                }
                            }
                        })
                    };
                    let adapter = Arc::clone(&rt.adapter);
                    let (cols, rows) = crate::terminals::clamp_size(cols, rows);
                    let spawned = tauri::async_runtime::spawn_blocking(move || {
                        adapter.spawn_terminal(&spec, cols, rows, &make_sink)
                    })
                    .await
                    .map_err(CommandError::join)?;
                    spawned.map(|process| rt.terminals.set_login_pty(terminal, Arc::new(process.pty)))
                }
            }
        }
    };
    started?;
    Ok(ended_rx)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use serde_json::json;

    #[test]
    fn the_server_row_is_found_by_name() {
        let servers = Some(vec![json!({ "name": "docs", "status": "needs-auth" }), json!({ "name": "x" })]);
        assert_eq!(server_row(servers.clone(), "docs").unwrap()["status"], "needs-auth");
        assert!(server_row(servers, "nope").is_none());
        assert!(server_row(None, "docs").is_none());
    }

    fn profile(id: &str, home: Option<&str>) -> Profile {
        Profile {
            id: ProfileId::new(id),
            provider_id: monolith_core::ProviderId::new("claude"),
            label: id.to_string(),
            color: "#5b8def".into(),
            home_dir: home.map(std::path::PathBuf::from),
            env_allowlist: vec![],
            identity_pin: None,
            created_at: monolith_core::Timestamp(1),
        }
    }

    /// A runtime with the adopted default login and one Monolith account.
    fn runtime() -> (tempfile::TempDir, Arc<Runtime>, ProfileId, ProfileId) {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let add = |p: Profile| {
            rt.db().unwrap().upsert_profile(&p).unwrap();
            p.id
        };
        let own = add(profile("default", None));
        let work = add(profile("ab12cd34", Some(r"C:\dh\profiles\ab12cd34\claude")));
        (tmp, rt, own, work)
    }

    /// D5: a chat's sign-in asks once more on the adopted default login, before anything starts;
    /// a Monolith account does not.
    #[test]
    fn a_sign_in_on_the_default_login_asks_once_more() {
        let (_tmp, rt, own, work) = runtime();
        let rows = || Some(vec![json!({ "name": "docs", "status": "needs-auth", "source": "user", "scope": "user" })]);
        let plan =
            |id: &ProfileId, confirmed: bool| sign_in_plan(&rt, &SessionId::new("s1"), id, rows(), "docs", confirmed);
        let e = plan(&own, false).unwrap_err();
        assert_eq!(e.code.as_deref(), Some("ownSetupConfirm"));
        assert_eq!(plan(&own, true).unwrap().1, McpLoginFolder::Profile);
        assert!(plan(&work, false).is_ok());
        // The other refusals come first: the question is asked only for a sign-in that can start.
        let e = sign_in_plan(&rt, &SessionId::new("s1"), &own, rows(), "nope", false).unwrap_err();
        assert_eq!(e.code.as_deref(), Some("unknownServer"));
    }

    #[test]
    fn a_choice_answers_with_the_chats_choices() {
        let mut choices = ExtensionChoices::default();
        choices.servers_off.insert("docs".into(), false);
        let v: ChoiceView = ChoiceResult { choices, pending: true }.into();
        assert_eq!(
            serde_json::to_value(&v).unwrap(),
            json!({ "choices": { "pluginsOff": [], "skillsOff": [], "serversOff": { "docs": false } }, "pending": true })
        );
    }

    #[test]
    fn the_view_read_reports_milliseconds() {
        let v: McpViewReadView = McpViewRead { asked: true, next_in_ms: Some(2_000) }.into();
        assert!(v.asked);
        assert_eq!(v.next_in_ms, Some(2_000));
        let v: McpViewReadView = McpViewRead { asked: false, next_in_ms: Some(u64::MAX) }.into();
        assert_eq!(v.next_in_ms, Some(u32::MAX));
    }
}
