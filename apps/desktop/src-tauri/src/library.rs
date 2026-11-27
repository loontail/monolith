//! The CLI's own commands behind Settings, Tools (docs/design/redesign/context-tools.md 2.7, 2.8,
//! 6.10; D5): the plugin lists of Add, Plugin, a change's plan and its run, a plugin's options, and
//! "Check" of the MCP servers. The rows and switches are `tools.rs`.
//!
//! - `library_preview` says exactly what a click would run (no process).
//! - Everything that runs the CLI is a click: `library_lists` (when Add, Plugin opens),
//!   `library_run` (one change, one command), `library_options` and `library_options_save`, and
//!   `library_mcp_probe`. A change on the adopted default login needs `ownSetupConfirmed`, a
//!   project-scope install needs `share`, a declared command needs the hash the CLI showed (the
//!   adapter keeps it), and a managed policy refuses them all ([`monolith_adapter_claude::extcli`]).
//! - A project's folder is used only while Monolith's trust for it matches (`trustRequired`), and
//!   the trust follows a change of its settings that the CLI made on the user's click
//!   ([`crate::settings_files::own_change`]). Account-level commands run in the account's own empty
//!   folder.
//! - Option values reach the CLI on stdin only. They are never logged, stored or put on a
//!   command line, and they are dropped with the call.

use std::collections::BTreeMap;
use std::sync::Arc;

use monolith_adapter_claude::extcli::{self, ExtFolder};
use monolith_adapter_claude::extfiles;
use monolith_adapter_claude::settings_edit::SettingsFile;
use monolith_adapter_claude::structured::{UserAction, ViewOpen};
use monolith_core::library::{
    LibraryAction, LibraryLists, LibraryOutcome, LibraryPreview, LibraryScope, OptionsSaved, PluginOptions,
};
use monolith_core::{Profile, ProfileId, Project, ProjectId, Timestamp};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::ops::ProfileOp;
use crate::profiles::{get_profile, is_removed};
use crate::runtime::{CommandError, Runtime};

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
    Ok(extcli::lists(raw, &auto, monolith_adapter_claude::session::now()))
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
/// changes your own Claude Code setup outside Monolith". Refused before anything runs:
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
    let done = run_change(&rt, &by, &profile, &folder, &action, own_setup_confirmed).await?;
    if done.ok && !matches!(&action, LibraryAction::MarketplaceAdd { .. }) {
        // The account's chats restart with it, each at its next message.
        rt.adapter.tools_changed(&profile_id);
    }
    Ok(done)
}

/// One change in its folder; a project's trust follows the settings file the CLI changed in it.
pub(crate) async fn run_change(
    rt: &Arc<Runtime>,
    by: &UserAction,
    profile: &Profile,
    folder: &ExtFolder,
    action: &LibraryAction,
    own_setup_confirmed: bool,
) -> Result<LibraryOutcome, CommandError> {
    let change = async { Ok(rt.adapter.ext_change(by, profile, folder, action, own_setup_confirmed).await?) };
    let (ExtFolder::Project { folder: path, .. }, Some(scope)) = (folder, action.scope()) else { return change.await };
    let file = match scope {
        LibraryScope::Project => SettingsFile::shared(path.clone()),
        LibraryScope::Local => SettingsFile::local(path.clone()),
        LibraryScope::User => return change.await,
    };
    let project = project_at(rt, path)?;
    let expected = crate::settings_files::Expected::Settings { file, keys: cli_keys(action) };
    crate::settings_files::own_change(rt, project.as_ref(), expected, change).await
}

/// The keys of a project's settings file that a plugin's command of the CLI writes: its switch
/// (`enabledPlugins`), and for an install the marketplace it comes from.
fn cli_keys(action: &LibraryAction) -> &'static [&'static str] {
    match action {
        LibraryAction::Install { .. } => &["enabledPlugins", "extraKnownMarketplaces"],
        _ => &["enabledPlugins"],
    }
}

/// The stored project whose folder `path` is.
fn project_at(rt: &Runtime, path: &std::path::Path) -> Result<Option<ProjectId>, CommandError> {
    let key = monolith_store::path_key(path);
    Ok(rt.db()?.list_projects()?.into_iter().find(|p| monolith_store::path_key(&p.path) == key).map(|p| p.id))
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
    let done = rt.adapter.ext_save_options(&by, &profile, &folder, &plugin_id, &values, own_setup_confirmed).await?;
    rt.adapter.tools_changed(&profile_id);
    Ok(done)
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
/// servers and ends it ([`monolith_adapter_claude::extprobe`]). Hooks run and servers start, so a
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
    let (profile, folder) = plan(&rt, &profile_id, project_id.clone()).await?;
    crate::sessions::lifecycle::check_launchable_profile(&rt, &profile_id)?;
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Launch)?;
    let probe = rt.adapter.ext_probe(&by, &view, &profile, &folder).await.map_err(CommandError::from_core)?;
    let as_of = monolith_adapter_claude::session::now();
    crate::sessions::servers::checked(&rt, &profile_id, project_id.as_ref(), &probe.servers, as_of);
    Ok(McpProbeView { servers: probe.servers, pending: probe.pending, as_of })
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
}
