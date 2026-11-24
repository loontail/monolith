//! MCP servers of the extension library (W4-07; docs/design/extensions.md "MCP servers and
//! registries"; D5): add, sign in to and remove a server, each through the CLI's own command,
//! on a click, after showing what will run.
//!
//! - `library_mcp_plan` and `library_mcp_remove_plan` say exactly what a click would run (no
//!   process). The run commands refuse anything else than the plan that was shown
//!   (`planNotShown`), and every guard of the adapter applies
//!   ([`dardanus_adapter_claude::extmcp`]).
//! - A registry entry is added from the page the user loaded (registry.rs): the webview names
//!   the entry and hands over the values typed for it, never a package, version or URL.
//! - Values the user typed live in the call only. They reach the CLI on stdin (a client secret
//!   in one child's environment), and are never logged, stored or returned.
//! - `library_mcp_sign_in` is the CLI's own `claude mcp login <name>` (as in a chat, W3-02a):
//!   its output is dropped, and Dardanus never sees a token.

use std::sync::Arc;
use std::time::Instant;

use dardanus_adapter_claude::extcli::{self, ExtFolder};
use dardanus_adapter_claude::mcp_login::{McpLoginFolder, check_server_name};
use dardanus_adapter_claude::structured::UserAction;
use dardanus_core::library::LibraryScope;
use dardanus_core::mcp_library::{McpAddRequest, McpDraft, McpOutcome, McpPlan, McpRemoval};
use dardanus_core::{Profile, ProfileId, ProjectId, SessionHandle};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use crate::extensions::{server_row, start_sign_in};
use crate::library::{account, folder};
use crate::ops::ProfileOp;
use crate::registry::Registries;
use crate::runtime::{CommandError, Runtime};
use crate::terminals::{LoginMode, TerminalBytes, TerminalEvent};

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(CommandError::join)?
}

/// The project a change runs in: only a project or local scope uses one, so a user-scope
/// change never needs the trust of the project the view happens to show.
fn scoped(scope: LibraryScope, project_id: Option<ProjectId>) -> Option<ProjectId> {
    project_id.filter(|_| scope.in_project())
}

/// The server a request names (blocking).
pub(crate) fn draft(rt: &Runtime, registries: &Registries, request: McpAddRequest) -> Result<McpDraft, CommandError> {
    match request {
        McpAddRequest::Manual { name, scope, server } => Ok(McpDraft { name, scope, server }),
        McpAddRequest::Registry { name, scope, registry_id, entry, version, option, inputs } => {
            crate::registry::turned_on(rt, &registry_id)?;
            let found = registries.entry(&registry_id, &entry, &version, Instant::now()).ok_or_else(|| {
                CommandError::refused("entryExpired", "this entry was read too long ago; search for it again")
            })?;
            let server = found.server(&option, &inputs.0).map_err(problem)?;
            Ok(McpDraft { name, scope, server })
        }
    }
}

fn problem(p: dardanus_core::mcp_library::McpProblem) -> CommandError {
    CommandError::refused(p.code, p.message)
}

/// Exactly what adding a server would run (no process). Secrets are masked. Refused:
/// `reservedName`, `mcpName`, `literalSecret`, `mcpInputMissing`, … (the server's checks),
/// `entryExpired`, `registryOff`, `needsProject`, `trustRequired`.
#[tauri::command]
#[specta::specta]
pub async fn library_mcp_plan(
    rt: State<'_, Arc<Runtime>>,
    registries: State<'_, Arc<Registries>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    request: McpAddRequest,
) -> Result<McpPlan, CommandError> {
    let (rt, registries) = (Arc::clone(&rt), Arc::clone(&registries));
    blocking(move || {
        let profile = account(&rt, &profile_id)?;
        let draft = draft(&rt, &registries, request)?;
        // The server's own checks come first: they need no project.
        draft.check().map_err(problem)?;
        let folder = folder(&rt, scoped(draft.scope, project_id).as_ref())?;
        Ok(rt.adapter.ext_mcp_plan(&profile, &folder, &draft)?)
    })
    .await
}

/// The account and the folder a run uses (fake-claude only under CDP).
async fn plan(
    rt: &Arc<Runtime>,
    profile_id: &ProfileId,
    project_id: Option<ProjectId>,
) -> Result<(Profile, ExtFolder), CommandError> {
    rt.check_cdp()?;
    let (rt, id) = (Arc::clone(rt), profile_id.clone());
    blocking(move || Ok((account(&rt, &id)?, folder(&rt, project_id.as_ref())?))).await
}

/// Adds a server, the user's click on the plan: one `claude mcp add-json <name> -` with the
/// configuration on stdin. Refused before anything runs: the plan's refusals, `planNotShown`,
/// `policyLocked`, `shareRequired`, `ownSetupConfirm`.
#[tauri::command]
#[specta::specta]
pub async fn library_mcp_add(
    rt: State<'_, Arc<Runtime>>,
    registries: State<'_, Arc<Registries>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    request: McpAddRequest,
    share: bool,
    own_setup_confirmed: bool,
) -> Result<McpOutcome, CommandError> {
    let by = UserAction::clicked("library_mcp_add");
    let (rt, registries) = (Arc::clone(&rt), Arc::clone(&registries));
    let (profile, folder) = plan(&rt, &profile_id, scoped(request.scope(), project_id)).await?;
    let draft = {
        let (rt, registries) = (Arc::clone(&rt), Arc::clone(&registries));
        blocking(move || draft(&rt, &registries, request)).await?
    };
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Library)?;
    Ok(rt.adapter.ext_mcp_add(&by, &profile, &folder, &draft, share, own_setup_confirmed).await?)
}

/// Exactly what removing a server would run (no process).
#[tauri::command]
#[specta::specta]
pub async fn library_mcp_remove_plan(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    removal: McpRemoval,
) -> Result<McpPlan, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let profile = account(&rt, &profile_id)?;
        let folder = folder(&rt, scoped(removal.scope, project_id).as_ref())?;
        Ok(rt.adapter.ext_mcp_remove_plan(&profile, &folder, &removal)?)
    })
    .await
}

/// Removes a server, the user's click on the plan: `claude mcp logout` first when it was
/// ticked, then `claude mcp remove`. A failed sign-out stops there (`signOutFailed`).
#[tauri::command]
#[specta::specta]
pub async fn library_mcp_remove(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    removal: McpRemoval,
    share: bool,
    own_setup_confirmed: bool,
) -> Result<McpOutcome, CommandError> {
    let by = UserAction::clicked("library_mcp_remove");
    let rt = Arc::clone(&rt);
    let (profile, folder) = plan(&rt, &profile_id, scoped(removal.scope, project_id)).await?;
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Library)?;
    Ok(rt.adapter.ext_mcp_remove(&by, &profile, &folder, &removal, share, own_setup_confirmed).await?)
}

/// What "Reconnect in open chats" did.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct McpReconnectView {
    /// Chats whose server was reconnected.
    pub reconnected: u32,
    /// Running chats that do not know the server yet: they get it at their next start.
    pub next_start: u32,
    /// Chats that refused or failed.
    pub failed: u32,
}

/// "Reconnect in open chats", the user's click: `mcp_reconnect` in every running chat of the
/// account that reported the server. A chat that did not gets it at its next start.
#[tauri::command]
#[specta::specta]
pub async fn library_mcp_reconnect(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    server: String,
) -> Result<McpReconnectView, CommandError> {
    let by = UserAction::clicked("library_mcp_reconnect");
    let rt = Arc::clone(&rt);
    check_server_name(&server)?;
    let mut out = McpReconnectView::default();
    for live in rt.sessions.all() {
        if live.chat.profile_id() != &profile_id || !live.chat.is_running() {
            continue;
        }
        if live.chat.mcp_server(&server).is_none() {
            out.next_start += 1;
            continue;
        }
        match live.chat.mcp_reconnect(&by, &server).await {
            Ok(_) => out.reconnected += 1,
            Err(e) => {
                tracing::info!(profile = %profile_id, error = %e, "a chat did not reconnect its server");
                out.failed += 1;
            }
        }
    }
    Ok(out)
}

/// Checks that a sign-in may start, and where it runs (blocking).
fn sign_in_plan(
    rt: &Runtime,
    profile_id: &ProfileId,
    project_id: Option<&ProjectId>,
    scope: LibraryScope,
    own_setup_confirmed: bool,
) -> Result<(Profile, McpLoginFolder), CommandError> {
    let profile = account(rt, profile_id)?;
    if extcli::is_own_setup(&profile) && !own_setup_confirmed {
        return Err(CommandError::refused(
            "ownSetupConfirm",
            "this changes your own Claude Code setup outside Dardanus; confirm it first",
        ));
    }
    if rt.terminals.login_of(profile_id).is_some() {
        return Err(CommandError::refused("signInRunning", "the account's own sign-in is running"));
    }
    if rt.terminals.mcp_sign_in_of(profile_id).is_some() {
        return Err(CommandError::refused("mcpSignInRunning", "an MCP sign-in of this account is running"));
    }
    if !scope.in_project() {
        return Ok((profile, McpLoginFolder::Profile));
    }
    let id = project_id.ok_or_else(|| {
        CommandError::refused("needsProject", "a project or local server signs in from its project; pick the project")
    })?;
    match folder(rt, Some(id))? {
        ExtFolder::Project { folder, trusted_fingerprint } => {
            Ok((profile, McpLoginFolder::Project { folder, trusted_fingerprint }))
        }
        ExtFolder::Account => Ok((profile, McpLoginFolder::Profile)),
    }
}

/// Which server to sign in to, and how.
#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct McpSignInRequest {
    /// The project of a local or project server.
    pub project_id: Option<ProjectId>,
    pub server: String,
    pub scope: LibraryScope,
    /// The user confirmed "This changes your own Claude Code setup outside Dardanus".
    pub own_setup_confirmed: bool,
    pub mode: LoginMode,
    /// The console's size (console mode).
    pub cols: u16,
    pub rows: u16,
}

/// "Sign in" to a remote server of the account, the user's click: `claude mcp login <server>`
/// with the account's environment, in browser mode or (the fallback) in the embedded console,
/// as `session_mcp_sign_in`. When it ends with 0, the account's running chats that know the
/// server reconnect it, as part of this click; `onEvents` then gets `mcpChatsReconnected`.
/// Refused: `ownSetupConfirm`, `needsProject`, `trustRequired`, `signInRunning`,
/// `mcpSignInRunning`. Returns the terminal id (`terminal_close` cancels it).
#[tauri::command]
#[specta::specta]
pub async fn library_mcp_sign_in(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    request: McpSignInRequest,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<String, CommandError> {
    let by = UserAction::clicked("library_mcp_sign_in");
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let McpSignInRequest { project_id, server, scope, own_setup_confirmed, mode, cols, rows } = request;
    check_server_name(&server)?;
    let (profile, folder) = {
        let (rt, id) = (Arc::clone(&rt), profile_id.clone());
        blocking(move || sign_in_plan(&rt, &id, project_id.as_ref(), scope, own_setup_confirmed)).await?
    };
    let terminal = rt.terminals.add_mcp_library_sign_in(&profile_id, &server, mode);
    terminal.attach(on_output, Some(on_events));
    let ended = match start_sign_in(&rt, &by, &terminal, &profile, &server, &folder, mode, cols, rows).await {
        Ok(ended) => ended,
        Err(e) => {
            rt.terminals.remove(&terminal.id);
            return Err(e);
        }
    };
    terminal.send_event(TerminalEvent::Started { mode });
    let (t, rt2) = (Arc::clone(&terminal), Arc::clone(&rt));
    tauri::async_runtime::spawn(async move {
        let code = ended.await.unwrap_or(None);
        tracing::info!(profile = %profile_id, exit_code = ?code, "mcp sign-in ended");
        t.mark_ended(code);
        t.send_event(TerminalEvent::Exited { exit_code: code });
        if code == Some(0) {
            let (mut reconnected, mut failed) = (0, 0);
            for live in rt2.sessions.all() {
                if live.chat.profile_id() != &profile_id
                    || !live.chat.is_running()
                    || server_row(live.chat.mcp_servers(), &server).is_none()
                {
                    continue;
                }
                // The same click: the server connects with the CLI's new token.
                match live.chat.mcp_reconnect(&by, &server).await {
                    Ok(_) => reconnected += 1,
                    Err(e) => {
                        tracing::info!(error = %e, "reconnect after the mcp sign-in failed");
                        failed += 1;
                    }
                }
            }
            t.send_event(TerminalEvent::McpChatsReconnected { reconnected, failed });
        }
        rt2.terminals.remove(&t.id);
    });
    Ok(terminal.id.clone())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// A user-scope change never runs in (or asks the trust of) the project on screen.
    #[test]
    fn only_project_scopes_run_in_the_project() {
        let p = || Some(ProjectId::new("p1"));
        assert_eq!(scoped(LibraryScope::User, p()), None);
        assert_eq!(scoped(LibraryScope::Local, p()), p());
        assert_eq!(scoped(LibraryScope::Project, p()), p());
        assert_eq!(scoped(LibraryScope::Local, None), None);
    }

    /// Nothing typed reaches the webview's own files: its form autofill is off.
    #[test]
    fn the_main_webview_keeps_no_typed_text() {
        let window = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/window.rs");
        assert!(std::fs::read_to_string(window).unwrap().contains(".general_autofill_enabled(false)"));
    }

    /// Accept: no secret in logs. The calls that carry values never name them in a log line,
    /// and the request's `Debug` shows none (core tests); nothing here stores anything.
    #[test]
    fn the_commands_log_and_store_no_value() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        for file in ["mcp_library.rs", "registry.rs"] {
            let text = std::fs::read_to_string(dir.join(file)).unwrap().replace("\r\n", "\n");
            let code = text.split("#[cfg(test)]").next().unwrap();
            for call in code.split("tracing::").skip(1) {
                let call = call.split(");").next().unwrap_or("");
                for word in ["request", "draft", "inputs", "query", "url", "value", "removal"] {
                    assert!(!call.contains(word), "{file}: {call}");
                }
            }
            if file == "mcp_library.rs" {
                assert!(!code.contains("setting_set") && !code.contains("std::fs::write"), "{file} stores something");
            }
        }
    }
}
