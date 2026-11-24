//! The extension library of an account (W4-06; docs/design/extensions.md "Library"; D5).
//!
//! - `library_open` is what opening the view reads: the account's and the project's extension
//!   folders and settings keys. It starts no process and reaches nothing (C12).
//! - `library_preview` says exactly what a click would run (no process either).
//! - Everything that runs the CLI is a click: `library_lists` (the CLI's own lists, on a click
//!   until V2 shows they stay offline), `library_run` (one change, one command),
//!   `library_options` and `library_options_save`, `library_mcp_list` and
//!   `library_mcp_probe`. A change on the adopted default login needs `ownSetupConfirmed`,
//!   a project-scope install needs `share`, a declared command needs the hash the CLI
//!   showed (the adapter keeps it), and a managed policy refuses them all
//!   ([`dardanus_adapter_claude::extcli`]).
//! - A project's folder is used only while Dardanus's trust for it matches (`trustRequired`).
//!   Account-level commands run in the account's own empty folder.
//! - Option values reach the CLI on stdin only. They are never logged, stored or put on a
//!   command line, and they are dropped with the call.

use std::collections::BTreeMap;
use std::sync::Arc;

use dardanus_adapter_claude::extcli::{self, ExtFolder, LISTS_OFFLINE_VERIFIED};
use dardanus_adapter_claude::extfiles;
use dardanus_adapter_claude::structured::{ReloadKind, UserAction, ViewOpen};
use dardanus_core::library::{
    LibraryAction, LibraryFiles, LibraryLists, LibraryOutcome, LibraryPreview, LibraryScope, OFFICIAL_SOURCE,
    OptionsSaved, PluginOptions,
};
use dardanus_core::{Profile, ProfileId, Project, ProjectId, SessionHandle, Timestamp};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::ops::ProfileOp;
use crate::profiles::{get_profile, is_removed};
use crate::runtime::{CommandError, Runtime};

/// The settings key that says the official marketplace was offered to an account (and
/// dismissed or added): it is offered once.
fn offered_key(id: &ProfileId) -> String {
    format!("library.officialOffered.{id}")
}

/// Whether the official marketplace is still to be offered to `id`.
fn official_offer(rt: &Runtime, id: &ProfileId) -> bool {
    !matches!(rt.store.setting_get(&offered_key(id)), Ok(Some(Value::Bool(true))))
}

fn set_offered(rt: &Runtime, id: &ProfileId) -> Result<(), CommandError> {
    rt.store.setting_set(&offered_key(id), &Value::Bool(true))?;
    Ok(())
}

/// The account, refused once it was removed.
pub(crate) fn account(rt: &Runtime, id: &ProfileId) -> Result<Profile, CommandError> {
    let profile = get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the account was removed"));
    }
    Ok(profile)
}

fn project(rt: &Runtime, id: &ProjectId) -> Result<Project, CommandError> {
    rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))
}

/// Where a command runs (blocking): the project's folder while its trust matches
/// (`trustRequired` otherwise), else the account's own.
pub(crate) fn folder(rt: &Runtime, project_id: Option<&ProjectId>) -> Result<ExtFolder, CommandError> {
    match project_id {
        None => Ok(ExtFolder::Account),
        Some(id) => {
            let project = project(rt, id)?;
            let fingerprint = crate::trust::require_trusted_in(rt, &project, None)?;
            Ok(ExtFolder::Project { folder: project.path, trusted_fingerprint: Some(fingerprint) })
        }
    }
}

/// The project a change runs in: only a project or local scope uses one, so a user-scope
/// change never loads (or needs the trust of) the project the view happens to show.
fn change_project(action: &LibraryAction, project_id: Option<ProjectId>) -> Option<ProjectId> {
    project_id.filter(|_| action.scope().is_some_and(LibraryScope::in_project))
}

/// A project-scope change writes the repository's committed settings: only with the
/// explicit share.
fn check_share(action: &LibraryAction, share: bool) -> Result<(), CommandError> {
    if matches!(action, LibraryAction::Install { scope: LibraryScope::Project, .. }) && !share {
        return Err(CommandError::refused(
            "shareRequired",
            "a project install is shared with everyone who uses the repository; choose that explicitly",
        ));
    }
    Ok(())
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(CommandError::join)?
}

/// The account and the folder a CLI command runs with (fake-claude only under CDP).
async fn plan(
    rt: &Arc<Runtime>,
    profile_id: &ProfileId,
    project_id: Option<ProjectId>,
) -> Result<(Profile, ExtFolder), CommandError> {
    rt.check_cdp()?;
    let (rt, id) = (Arc::clone(rt), profile_id.clone());
    blocking(move || Ok((account(&rt, &id)?, folder(&rt, project_id.as_ref())?))).await
}

/// What opening the library shows.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LibraryOpenView {
    pub files: LibraryFiles,
    /// The adopted default login: every change asks once more (D5).
    pub own_setup: bool,
    /// Offer the official marketplace (once per account; nothing happens until a click).
    pub official_offer: bool,
    /// The CLI's lists may be read when the view opens (false until V2 shows they stay
    /// offline): the view lists on a click.
    pub lists_on_open: bool,
}

/// Opening the library for an account (and a project): its extension folders and settings
/// keys, read from disk. No process starts and nothing is fetched.
#[tauri::command]
#[specta::specta]
pub async fn library_open(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
) -> Result<LibraryOpenView, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let profile = account(&rt, &profile_id)?;
        let path = project_id.map(|id| project(&rt, &id)).transpose()?.map(|p| p.path);
        Ok(LibraryOpenView {
            files: rt.adapter.ext_files(&profile, path.as_deref()),
            own_setup: extcli::is_own_setup(&profile),
            official_offer: official_offer(&rt, &profile_id),
            lists_on_open: LISTS_OFFLINE_VERIFIED,
        })
    })
    .await
}

/// What the CLI lists for the account (and project): its plugins, what its marketplaces
/// offer and the marketplaces, on the user's click. Refused: `trustRequired`.
#[tauri::command]
#[specta::specta]
pub async fn library_lists(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
) -> Result<LibraryLists, CommandError> {
    let rt = Arc::clone(&rt);
    let (profile, folder) = plan(&rt, &profile_id, project_id.clone()).await?;
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Library)?;
    // Auto-update: what the settings files say, read now.
    let auto = {
        let (rt, p) = (Arc::clone(&rt), profile.clone());
        blocking(move || {
            let path = project_id.map(|id| project(&rt, &id)).transpose()?.map(|p| p.path);
            Ok(extfiles::auto_update(&rt.adapter.ext_files(&p, path.as_deref())))
        })
        .await?
    };
    let raw = rt.adapter.ext_lists(&profile, &folder).await;
    Ok(extcli::lists(raw, &auto, dardanus_adapter_claude::session::now()))
}

/// Exactly what a click on `action` will run, and where (no process; D5).
#[tauri::command]
#[specta::specta]
pub async fn library_preview(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    action: LibraryAction,
) -> Result<LibraryPreview, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let profile = account(&rt, &profile_id)?;
        let folder = folder(&rt, change_project(&action, project_id).as_ref())?;
        Ok(rt.adapter.ext_preview(&profile, &folder, &action)?)
    })
    .await
}

/// One change, the user's click after the preview: exactly one CLI command. `share`: the
/// user chose to share a project install. `ownSetupConfirmed`: the user confirmed "This
/// changes your own Claude Code setup outside Dardanus". Refused before anything runs:
/// `ownSetupConfirm`, `policyLocked`, `shareRequired`, `needsProject`, `trustRequired`,
/// `commandNotShown`, `invalid`, `profileRemoved`, `signInRunning`, `authStillRunning`.
#[tauri::command]
#[specta::specta]
pub async fn library_run(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    action: LibraryAction,
    share: bool,
    own_setup_confirmed: bool,
) -> Result<LibraryOutcome, CommandError> {
    let by = UserAction::clicked("library_run");
    let rt = Arc::clone(&rt);
    check_share(&action, share)?;
    let (profile, folder) = plan(&rt, &profile_id, change_project(&action, project_id)).await?;
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Library)?;
    let done = rt.adapter.ext_change(&by, &profile, &folder, &action, own_setup_confirmed).await?;
    if done.ok && matches!(&action, LibraryAction::MarketplaceAdd { source } if source == OFFICIAL_SOURCE) {
        set_offered(&rt, &profile_id)?;
    }
    Ok(done)
}

/// A plugin's options, when the user opens its form. Sensitive values are never read.
#[tauri::command]
#[specta::specta]
pub async fn library_options(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    plugin_id: String,
) -> Result<PluginOptions, CommandError> {
    let rt = Arc::clone(&rt);
    let (profile, folder) = plan(&rt, &profile_id, project_id).await?;
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Library)?;
    Ok(rt.adapter.ext_options(&profile, &folder, &plugin_id).await?)
}

/// Saves option values the user typed: handed to the CLI on stdin, never logged or kept.
/// The guards of [`library_run`] apply.
#[tauri::command]
#[specta::specta]
pub async fn library_options_save(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    plugin_id: String,
    values: BTreeMap<String, String>,
    own_setup_confirmed: bool,
) -> Result<OptionsSaved, CommandError> {
    let by = UserAction::clicked("library_options_save");
    let rt = Arc::clone(&rt);
    let (profile, folder) = plan(&rt, &profile_id, project_id).await?;
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Library)?;
    Ok(rt.adapter.ext_save_options(&by, &profile, &folder, &plugin_id, &values, own_setup_confirmed).await?)
}

/// "Not now" on the official-marketplace offer: it is not offered to this account again.
#[tauri::command]
#[specta::specta]
pub async fn library_official_dismiss(rt: State<'_, Arc<Runtime>>, profile_id: ProfileId) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        account(&rt, &profile_id)?;
        set_offered(&rt, &profile_id)
    })
    .await
}

/// What "Reload in open chats of this account" did.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LibraryReloadView {
    /// Chats whose plugins were reloaded.
    pub reloaded: u32,
    /// Chats where Claude Code held the reload (it would re-read the conversation without
    /// its cache): the chat's own Extensions tab asks.
    pub held: u32,
    /// Chats that refused or failed (busy, not ready).
    pub failed: u32,
}

/// "Reload in open chats of this account", the user's click: `reload_plugins` with the hold
/// on cache impact in every running chat of the account.
#[tauri::command]
#[specta::specta]
pub async fn library_reload_chats(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
) -> Result<LibraryReloadView, CommandError> {
    let by = UserAction::clicked("library_reload_chats");
    let rt = Arc::clone(&rt);
    let mut out = LibraryReloadView::default();
    for live in rt.sessions.all() {
        if live.chat.profile_id() != &profile_id || !live.chat.is_running() {
            continue;
        }
        match live.chat.reload_extensions(&by, ReloadKind::Plugins, true).await {
            Ok(Some(r)) if r.held => out.held += 1,
            Ok(_) => out.reloaded += 1,
            Err(e) => {
                tracing::info!(profile = %profile_id, error = %e, "a chat did not reload its plugins");
                out.failed += 1;
            }
        }
    }
    Ok(out)
}

/// `claude mcp list` as the CLI printed it.
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct McpListView {
    /// Cleaned text, shown verbatim; it can hold secrets, so it is never logged or kept.
    pub text: String,
    pub as_of: Timestamp,
}

impl std::fmt::Debug for McpListView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpListView").field("bytes", &self.text.len()).finish()
    }
}

/// `claude mcp list` on the user's click (it health-checks, so the account's stdio servers
/// start). Refused: `trustRequired`.
#[tauri::command]
#[specta::specta]
pub async fn library_mcp_list(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
) -> Result<McpListView, CommandError> {
    let rt = Arc::clone(&rt);
    let (profile, folder) = plan(&rt, &profile_id, project_id).await?;
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Library)?;
    let text = rt.adapter.ext_mcp_list(&profile, &folder).await?;
    Ok(McpListView { text, as_of: dardanus_adapter_claude::session::now() })
}

/// What the MCP probe found.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct McpProbeView {
    /// `McpServerView` rows (docs/design/extensions.md), never a server's `config`.
    pub servers: Vec<Value>,
    /// Some servers were still connecting when the probe ended.
    pub pending: bool,
    pub as_of: Timestamp,
}

/// "Check now", the user's click: starts Claude Code without a message, asks for its MCP
/// servers and ends it ([`dardanus_adapter_claude::extprobe`]). Hooks run and servers start, so a
/// project's folder must be trusted. Refused: `trustRequired`, `notSignedIn`, `profileBusy`.
#[tauri::command]
#[specta::specta]
pub async fn library_mcp_probe(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
) -> Result<McpProbeView, CommandError> {
    let by = UserAction::clicked("library_mcp_probe");
    let view = ViewOpen::visible("library_mcp_probe");
    let rt = Arc::clone(&rt);
    let (profile, folder) = plan(&rt, &profile_id, project_id).await?;
    crate::sessions::lifecycle::check_launchable_profile(&rt, &profile_id)?;
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Launch)?;
    let probe = rt.adapter.ext_probe(&by, &view, &profile, &folder).await.map_err(CommandError::from_core)?;
    Ok(McpProbeView { servers: probe.servers, pending: probe.pending, as_of: dardanus_adapter_claude::session::now() })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn install(scope: LibraryScope) -> LibraryAction {
        LibraryAction::Install { id: "f@m".into(), scope, accept_sha256: None }
    }

    /// D5 and research §4.6 rule 5: a project install only with the explicit share.
    #[test]
    fn a_project_install_needs_the_explicit_share() {
        let e = check_share(&install(LibraryScope::Project), false).unwrap_err();
        assert_eq!(e.code.as_deref(), Some("shareRequired"));
        assert!(check_share(&install(LibraryScope::Project), true).is_ok());
        for scope in [LibraryScope::User, LibraryScope::Local] {
            assert!(check_share(&install(scope), false).is_ok());
        }
    }

    /// A user-scope change never runs in (or asks the trust of) the project on screen.
    #[test]
    fn only_project_scopes_run_in_the_project() {
        let p = || Some(ProjectId::new("p1"));
        assert_eq!(change_project(&install(LibraryScope::User), p()), None);
        assert_eq!(change_project(&install(LibraryScope::Local), p()), p());
        assert_eq!(change_project(&install(LibraryScope::Project), p()), p());
        assert_eq!(change_project(&LibraryAction::MarketplaceUpdate { name: "m".into() }, p()), None);
        assert_eq!(change_project(&install(LibraryScope::Local), None), None);
    }

    /// The lists wait for a click until V2: the UI's switch mirrors the runtime's.
    #[test]
    fn the_ui_mirrors_the_lists_switch() {
        let model = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/lib/library/model.ts"),
        )
        .unwrap();
        assert!(
            model.contains(&format!("export const LISTS_OFFLINE_VERIFIED = {LISTS_OFFLINE_VERIFIED};")),
            "model.ts disagrees"
        );
        assert!(
            !format!("{:?}", McpListView { text: "fake-secret".into(), as_of: Timestamp(1) }).contains("fake-secret")
        );
    }
}
