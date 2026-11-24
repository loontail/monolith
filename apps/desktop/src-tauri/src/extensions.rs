//! What a chat loaded, and MCP sign-in (W3-02a; docs/design/extensions.md).
//!
//! - `session_extensions_view` is the call of an Extensions view the user opened and that
//!   is on screen (the panel's Extensions tab, the Session popover): `opened` when it opens,
//!   then the follow-ups the answer's `nextInMs` asks for, while a server is pending (D1,
//!   ADR 0009). The proof of it ([`ViewOpen`]) is made here and nowhere else; the runtime
//!   enforces the schedule, so another call writes nothing.
//! - `session_mcp_toggle` and `session_mcp_reconnect` are the user's clicks.
//! - `session_mcp_sign_in` runs the CLI's own `claude mcp login <server>` on the user's
//!   click, in browser mode or in the embedded console, and reconnects the server when it
//!   ends with 0, as part of the same click. Monolith never sees a token.
//!
//! Per-chat choices (W3-02b; docs/design/extensions.md "Per-chat choices"):
//!
//! - `session_extensions_choose` (and, for MCP servers, `session_mcp_toggle`) changes the
//!   chat's choices on the user's click: kept in the chat's options for every later launch
//!   (its generated `--settings`) and applied to the running process where the CLI
//!   documents it ([`ChatSession::choose`]).
//! - `session_extensions_plugins` lists the plugins the chat's account has installed
//!   (`claude plugin list --json` in the chat's trusted folder): an open Extensions view's
//!   read, so a plugin can be turned on for one chat only when it is installed.
//! - `session_extensions_reload` (Reload, and "Apply now" in the held-reload dialog) and
//!   `session_extensions_restart` ("Apply now" for choices only a launch applies) are clicks.

use std::sync::Arc;

use monolith_adapter_claude::choices::InstalledPlugin;
use monolith_adapter_claude::mcp_login::{McpLoginFolder, needs_project_folder};
use monolith_adapter_claude::structured::{
    CacheImpact, ChoiceResult, MCP_TOGGLE_LIVE, McpViewRead, PluginReload, ReloadKind, UserAction, ViewOpen,
};
use monolith_core::{ExtensionChange, ExtensionChoices, Profile, ProfileId, SessionHandle, SessionId};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;
use tauri::ipc::Channel;

use crate::profiles::get_profile;
use crate::runtime::{CommandError, Runtime};
use crate::terminals::{LoginMode, Terminal, TerminalBytes, TerminalEvent};

/// What an Extensions view's call (or an MCP click) did.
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

/// The read of an Extensions view (the Extensions tab, the Session popover) that the user
/// opened and that is on screen (D1): `opened` when it opens, then only the follow-ups the
/// answer's `nextInMs` asks for. The runtime sends `mcp_status` only on its schedule; the
/// answer arrives as `mcpStatusChanged`. A chat that is not open, or has no process, asks
/// for nothing.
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
    Ok(live.chat.mcp_view(&by, opened).await.into())
}

/// An MCP server off or on for this chat, the user's click (W3-02b): kept in the chat's
/// choices for every later launch (`deniedMcpServers`, and `disabledMcpjsonServers` for a
/// project server). While `MCP_TOGGLE_LIVE` is on (until V2 shows whether `mcp_toggle`
/// writes `.claude.json`), the same click turns it off or on in the running CLI
/// (`mcp_toggle`, W3-02a) and reads the status once (`choice.mcp`). Refused:
/// `unknownServer`, `policyLocked`, `controlRequestRefused`, `ownSetupConfirm` (the adopted
/// default login, until the user confirmed "This changes your own Claude Code setup outside
/// Monolith"; D5).
#[tauri::command]
#[specta::specta]
pub async fn session_mcp_toggle(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    server: String,
    enabled: bool,
    own_setup_confirmed: bool,
) -> Result<ChoiceView, CommandError> {
    let by = UserAction::clicked("session_mcp_toggle");
    let rt = Arc::clone(&rt);
    let live = crate::sessions::lifecycle::open_or_reopen(&rt, &session_id).await?;
    let change = ExtensionChange::Server { name: server, off: !enabled };
    guard_choice(&rt, live.chat.profile_id(), &change, own_setup_confirmed).await?;
    let done = live.chat.choose(&by, change).await.map_err(CommandError::from_core)?;
    keep_choices(&rt, &session_id, &done.choices);
    Ok(done.into())
}

/// A choice that can change the user's own setup asks once more on the adopted default login
/// (D5): a server's switch, which goes to the running CLI (`mcp_toggle`), and the CLI may keep it
/// in `.claude.json` (V2). Asked whether or not a process runs now: one can start meanwhile.
fn check_choice(profile: &Profile, change: &ExtensionChange, own_setup_confirmed: bool) -> Result<(), CommandError> {
    match change {
        ExtensionChange::Server { .. } if MCP_TOGGLE_LIVE => check_own_setup(profile, own_setup_confirmed),
        _ => Ok(()),
    }
}

/// [`check_choice`] for the chat's account, before anything is written.
async fn guard_choice(
    rt: &Arc<Runtime>,
    profile_id: &ProfileId,
    change: &ExtensionChange,
    own_setup_confirmed: bool,
) -> Result<(), CommandError> {
    let (rt, id) = (Arc::clone(rt), profile_id.clone());
    let profile =
        tauri::async_runtime::spawn_blocking(move || get_profile(&rt, &id)).await.map_err(CommandError::join)??;
    check_choice(&profile, change, own_setup_confirmed)
}

/// What a choice did (`session_extensions_choose`, `session_mcp_toggle`).
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChoiceView {
    /// `now` (the running process took it), `nextStart`, or `held` (a plugin reload the CLI
    /// held: the user picks "Apply now" or "At the next start").
    pub applied: String,
    /// The chat's choices after the change.
    pub choices: ExtensionChoices,
    /// The running process lacks some of the choices: "Apply now" restarts it.
    pub pending: bool,
    /// A held plugin reload's impact.
    pub cache_impact: Option<CacheImpactView>,
    /// Plugins turned on that the account does not have installed (not sent).
    pub skipped: Vec<String>,
    /// An MCP switch's live toggle: when the open view may read again.
    pub mcp: Option<McpViewReadView>,
}

/// What a held plugin reload would change.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CacheImpactView {
    pub servers_added: Vec<String>,
    pub servers_removed: Vec<String>,
    /// `adds`, `may-add`, `removes` or `may-remove`.
    pub lsp_tool_change: Option<String>,
}

impl From<CacheImpact> for CacheImpactView {
    fn from(c: CacheImpact) -> Self {
        CacheImpactView {
            servers_added: c.servers_added,
            servers_removed: c.servers_removed,
            lsp_tool_change: c.lsp_tool_change,
        }
    }
}

impl From<ChoiceResult> for ChoiceView {
    fn from(r: ChoiceResult) -> Self {
        ChoiceView {
            applied: r.applied.as_str().to_string(),
            choices: r.choices,
            pending: r.pending,
            cache_impact: r.cache_impact.map(Into::into),
            skipped: r.skipped,
            mcp: r.mcp.map(Into::into),
        }
    }
}

/// Keeps the chat's choices with its options (what its next launches use).
fn keep_choices(rt: &Runtime, id: &SessionId, choices: &ExtensionChoices) {
    let mut o = crate::sessions::options::load_options(rt, id);
    o.extensions = (!choices.is_empty()).then(|| choices.clone());
    crate::sessions::options::save_options(rt, id, &o);
}

/// One change of the chat's extension choices, the user's click (W3-02b; module docs):
/// a plugin off or on (on only when installed), a skill's state, every account connector
/// off, an agent off, the output style. Kept for every later launch; plugins (with the held
/// reload) and skills go to the running process now. Refused without a write: `invalid`,
/// `policyLocked`, `nothingToResume`, `ownSetupConfirm` (a server's switch on the adopted default
/// login); a CLI error reply is `controlRequestRefused`.
#[tauri::command]
#[specta::specta]
pub async fn session_extensions_choose(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    change: ExtensionChange,
) -> Result<ChoiceView, CommandError> {
    let by = UserAction::clicked("session_extensions_choose");
    let rt = Arc::clone(&rt);
    if matches!(change, ExtensionChange::Plugin { on: Some(true), .. }) {
        // Turning a plugin on runs `plugin list --json` (the CLI): fake-claude only under CDP.
        rt.check_cdp()?;
    }
    let live = crate::sessions::lifecycle::open_or_reopen(&rt, &session_id).await?;
    // A server's switch comes with its question: `session_mcp_toggle` only, on the default login.
    guard_choice(&rt, live.chat.profile_id(), &change, false).await?;
    let done = live.chat.choose(&by, change).await.map_err(CommandError::from_core)?;
    keep_choices(&rt, &session_id, &done.choices);
    Ok(done.into())
}

/// What `session_extensions_reload` reloads.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ExtensionReload {
    Plugins,
    Skills,
    OutputStyles,
}

/// What a reload did.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ReloadView {
    /// A plugin reload the CLI held (the dialog asks again).
    pub held: bool,
    pub cache_impact: Option<CacheImpactView>,
    /// Plugin load errors the CLI counted.
    pub error_count: u32,
}

impl From<Option<PluginReload>> for ReloadView {
    fn from(r: Option<PluginReload>) -> Self {
        let r = r.unwrap_or_default();
        ReloadView {
            held: r.held,
            cache_impact: r.cache_impact.map(Into::into),
            error_count: u32::try_from(r.error_count).unwrap_or(u32::MAX),
        }
    }
}

/// Reload plugins, skills or output styles, the user's click (the Extensions tab's Reload,
/// or "Apply now" in the held-reload dialog: plugins with `hold: false`, which re-reads the
/// conversation without its cache). Refused: `notRunning`, `controlRequestRefused`.
#[tauri::command]
#[specta::specta]
pub async fn session_extensions_reload(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    what: ExtensionReload,
    hold: bool,
) -> Result<ReloadView, CommandError> {
    let by = UserAction::clicked("session_extensions_reload");
    let live = rt.sessions.get(&session_id)?;
    let kind = match what {
        ExtensionReload::Plugins => ReloadKind::Plugins,
        ExtensionReload::Skills => ReloadKind::Skills,
        ExtensionReload::OutputStyles => ReloadKind::OutputStyles,
    };
    let done = live.chat.reload_extensions(&by, kind, hold).await.map_err(CommandError::from_core)?;
    Ok(done.into())
}

/// "Apply now" for choices only a launch applies (agents, the output style, account
/// connectors), the user's click in the restart dialog, which says approvals given in this
/// chat will be asked again: the process ends and a new one resumes the conversation with
/// the chat's choices. Refused without a write: `notRunning`, `chatBusy` (a turn, a card or
/// background work), and the launch's own refusals.
#[tauri::command]
#[specta::specta]
pub async fn session_extensions_restart(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
) -> Result<(), CommandError> {
    let by = UserAction::clicked("session_extensions_restart");
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let live = rt.sessions.get(&session_id)?;
    let profile = live.chat.profile_id().clone();
    crate::sessions::lifecycle::check_launchable_profile(&rt, &profile)?;
    let _op = rt.profile_ops.begin(&profile, crate::ops::ProfileOp::Launch)?;
    live.chat.restart_for_choices(&by).await.map_err(CommandError::from_core)
}

/// One plugin the chat's account has installed (`plugin list --json`, reduced).
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPluginView {
    /// `name@marketplace`.
    pub id: String,
    /// The name part (what the chat's init lists).
    pub name: String,
    pub scope: Option<String>,
    pub version: Option<String>,
    /// On in the account's and the project's settings.
    pub enabled: bool,
    pub errors: u32,
}

impl From<InstalledPlugin> for InstalledPluginView {
    fn from(p: InstalledPlugin) -> Self {
        InstalledPluginView {
            name: p.name().to_string(),
            id: p.id,
            scope: p.scope,
            version: p.version,
            enabled: p.enabled,
            errors: u32::try_from(p.errors).unwrap_or(u32::MAX),
        }
    }
}

/// The chat's folder once its trust matches (blocking): where `plugin list --json` runs.
fn trusted_chat_folder(rt: &Runtime, session_id: &SessionId) -> Result<std::path::PathBuf, CommandError> {
    let db = rt.db()?;
    let session =
        db.get_session(session_id)?.ok_or_else(|| CommandError::not_found(format!("no session {session_id}")))?;
    let project = db
        .get_project(&session.project_id)?
        .ok_or_else(|| CommandError::not_found(format!("no project {}", session.project_id)))?;
    let worktree = session.worktree_id.as_ref().map(|w| crate::worktrees::usable(rt, &project, w)).transpose()?;
    crate::trust::require_trusted_in(rt, &project, worktree.as_ref())?;
    Ok(worktree.as_ref().map_or_else(|| project.path.clone(), monolith_core::Worktree::chat_dir))
}

/// The plugins the chat's account has installed, as its CLI lists them in the chat's
/// folder (an open Extensions view's read, once per open; `claude plugin list --json` with
/// the profile's environment, under its CLI lock). Only ids, scopes, versions, the enabled
/// flag and error counts come back; the plugins' server definitions are dropped unread.
/// Refused: `trustRequired` (the folder is not trusted now), `authStillRunning`.
#[tauri::command]
#[specta::specta]
pub async fn session_extensions_plugins(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
) -> Result<Vec<InstalledPluginView>, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let live = rt.sessions.get(&session_id)?;
    let profile = get_profile(&rt, live.chat.profile_id())?;
    let folder = {
        let (rt, id) = (Arc::clone(&rt), session_id.clone());
        tauri::async_runtime::spawn_blocking(move || trusted_chat_folder(&rt, &id))
            .await
            .map_err(CommandError::join)??
    };
    let cwd = monolith_adapter_claude::adapter::normalize_cwd(&folder)?;
    let list = rt.adapter.installed_plugins(&profile, &cwd).await?;
    Ok(list.into_iter().map(Into::into).collect())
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
/// this click; `onEvents` then gets `mcpReconnected` with the server's status. Refused:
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
            let status = match rt2.sessions.find(&session_id) {
                Some(live) => match live.chat.mcp_reconnect(&by, &server).await {
                    Ok(_) => server_row(live.chat.mcp_servers(), &server)
                        .and_then(|r| r.get("status").and_then(Value::as_str).map(str::to_string)),
                    Err(e) => {
                        tracing::info!(session = %session_id, error = %e, "reconnect after the mcp sign-in failed");
                        None
                    }
                },
                None => None,
            };
            t.send_event(TerminalEvent::McpReconnected { status });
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
                            monolith_pty::PtyEvent::Title(_)
                            | monolith_pty::PtyEvent::Bell
                            | monolith_pty::PtyEvent::Status(_)
                            | monolith_pty::PtyEvent::StatusProbe => {}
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
            policy_flags: Default::default(),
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

    /// D5: a server's switch goes to the running CLI, which may keep it in the user's own setup:
    /// on the adopted default login it asks once more, before anything is written.
    #[test]
    fn a_server_switch_on_the_default_login_asks_once_more() {
        let (_tmp, rt, own, work) = runtime();
        let guard = |id: &ProfileId, change: &ExtensionChange, confirmed: bool| {
            tauri::async_runtime::block_on(guard_choice(&rt, id, change, confirmed))
        };
        for off in [true, false] {
            let change = ExtensionChange::Server { name: "docs".into(), off };
            let e = guard(&own, &change, false).unwrap_err();
            assert_eq!(e.code.as_deref(), Some("ownSetupConfirm"));
            assert!(guard(&own, &change, true).is_ok());
            assert!(guard(&work, &change, false).is_ok());
        }
        // A choice that stays in Monolith and the chat's generated settings asks nothing.
        for change in [
            ExtensionChange::Connectors { off: true },
            ExtensionChange::Agent { name: "reviewer".into(), off: true },
            ExtensionChange::OutputStyle { style: None },
        ] {
            assert!(guard(&own, &change, false).is_ok());
        }
        assert!(guard(&ProfileId::new("gone"), &ExtensionChange::Connectors { off: true }, true).is_err());
    }

    /// Every call that writes a choice runs the guard first, and only the toggle command hands it
    /// the user's answer.
    #[test]
    fn every_choice_is_guarded() {
        let source = include_str!("extensions.rs").replace("\r\n", "\n");
        let code = source.split("#[cfg(test)]").next().unwrap();
        let mut seen = 0;
        for body in code.split("\npub async fn ").skip(1) {
            let Some(write) = body.find(".chat.choose(") else { continue };
            let guard = body.find("guard_choice(&rt, live.chat.profile_id(), &change, ").expect("a guard");
            assert!(guard < write, "the guard comes first");
            let answer = if body.starts_with("session_mcp_toggle(") { "own_setup_confirmed" } else { "false" };
            let call = format!("guard_choice(&rt, live.chat.profile_id(), &change, {answer}).await?;");
            assert!(body[guard..].starts_with(&call), "{}", &body[..40]);
            seen += 1;
        }
        assert_eq!(seen, 2);
        assert_eq!(code.matches(".chat.choose(").count(), 2);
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

    /// W3-02b: the UI's `MCP_TOGGLE_LIVE` (whether a server's switch also goes live) mirrors
    /// the runtime's, so the row never offers what the runtime does not do.
    #[test]
    fn the_ui_mirrors_the_mcp_toggle_switch() {
        let model = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/lib/extensions/model.ts"),
        )
        .unwrap();
        let live = monolith_adapter_claude::structured::MCP_TOGGLE_LIVE;
        assert!(model.contains(&format!("export const MCP_TOGGLE_LIVE = {live};")), "model.ts disagrees");
    }

    #[test]
    fn choice_views_carry_the_applied_word_and_the_choices() {
        use monolith_adapter_claude::structured::{ChoiceApplied, ChoiceResult};
        let mut choices = ExtensionChoices::default();
        choices.agents_off.insert("reviewer".into());
        let v: ChoiceView = ChoiceResult {
            applied: ChoiceApplied::Held,
            choices: choices.clone(),
            pending: true,
            cache_impact: Some(CacheImpact {
                servers_added: vec![],
                servers_removed: vec!["plugin:issue-kit:tracker".into()],
                lsp_tool_change: None,
            }),
            skipped: vec![],
            mcp: None,
        }
        .into();
        let json = serde_json::to_value(&v).unwrap();
        assert_eq!(json["applied"], "held");
        assert_eq!(json["choices"]["agentsOff"], json!(["reviewer"]));
        assert_eq!(json["cacheImpact"]["serversRemoved"], json!(["plugin:issue-kit:tracker"]));
        assert_eq!(json["pending"], true);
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
