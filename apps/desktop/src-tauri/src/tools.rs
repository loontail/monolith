//! Settings, Tools (docs/design/redesign/context-tools.md 2.7, 2.8, 6.10, 6.11): an account's MCP
//! servers, skills, plugins and hooks as rows, read from files without a chat, and the user's changes
//! of them.
//!
//! - `tools_open` reads files only ([`monolith_adapter_claude::tools`]); the known servers are what
//!   the account's chats and "Check" reported (`sessions/servers.rs`).
//! - A page names a row by its id; the core reads the files again and finds what the row is, so the
//!   page never names a file or a value. A row that is gone is `unknownRow`; a file that is not what
//!   the page saw is `settingsChanged` and nothing is written.
//! - Every change is the user's click ([`UserAction`]): a switch, Remove of a skill or a hook, a
//!   hook's form, a skill made or copied. Settings files change through the settings writer
//!   ([`crate::settings_files::edit`]); a plugin's switch is the CLI's `plugin enable|disable`.
//! - A hook's switch takes the handler out of its file and keeps it in the database (the CLI cannot
//!   turn one hook off), and puts it back at its place. A handler that holds a credential is not
//!   kept (`hookHoldsKey`). What puts it back is kept before the file changes, and a change the app
//!   did not finish is settled at the next read ([`settle`]), so the handler is always in one of the
//!   two places. A project's kept hooks are every account's, and go back before the project is
//!   forgotten ([`put_back_project`]); the account's own go back before its folder is left
//!   ([`put_back_account`]).
//! - Server and plugin changes restart each idle chat of the account at its next message (its
//!   tools epoch); skills, hooks and rules are read by the CLI from the files.
//! - Every change answers with the rows read again, so every etag the page holds is the file's.

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use monolith_adapter_claude::extcli::{self, ExtFolder};
use monolith_adapter_claude::rules::ProjectFolder;
use monolith_adapter_claude::settings_edit::{
    self as writer, HookEntry, HookPlace, SettingsError, SettingsFile, SettingsOp, hook_digest,
};
use monolith_adapter_claude::skills_admin::{self, SkillError, SkillPlace};
use monolith_adapter_claude::structured::UserAction;
use monolith_adapter_claude::tools::{self, Listed, ParkedRow, Target};
use monolith_core::context::HookKind;
use monolith_core::library::LibraryAction;
use monolith_core::workspace::{RootInfo, RootKind};
use monolith_core::{
    HookDraft, PolicyEffect, Profile, ProfileId, Project, ProjectId, ServerDraft, ServerKind, SessionHandle,
    SettingsPlace, ToolRow, ToolsView,
};
use monolith_store::{ParkState, ParkedHook, ParkedOf};
use monolith_workspace::{RootSpec, Workspace};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::ipc::AppState;
use crate::ipc::folders::{PickerSlot, window_handle};
use crate::library::{account, folder, run_change};
use crate::platform;
use crate::runtime::{CommandError, Runtime};
use crate::sessions::servers;
use crate::settings_files::{self, Expected, Known, ShownFile, ToolsChanged, layer_part, own_change, refused};
use crate::workspace::{WsScope, build_roots};

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(CommandError::join)?
}

/// The writer's put-back operation, as a parked hook keeps it.
#[derive(Serialize, Deserialize)]
struct Parked {
    at: HookPlace,
    entry: HookEntry,
}

impl Parked {
    fn of(stored: &ParkedHook) -> Result<Parked, CommandError> {
        serde_json::from_str(&stored.entry).map_err(|_| CommandError::refused("unknownRow", "this hook cannot be read"))
    }

    /// The [`hook_digest`] of its handler.
    fn digest(&self) -> Option<String> {
        serde_json::from_str::<serde_json::Value>(self.entry.handler()).ok().map(|h| hook_digest(&h))
    }
}

/// The project of a settings file, if it is a project's.
fn file_project(place: &SettingsPlace) -> Option<ProjectId> {
    match place {
        SettingsPlace::Project { project_id } | SettingsPlace::Local { project_id } => Some(project_id.clone()),
        SettingsPlace::User | SettingsPlace::Managed { .. } | SettingsPlace::McpJson { .. } => None,
    }
}

/// Whose a kept hook is, by the file it came from: the account's own, or the project's.
fn parked_of(place: &SettingsPlace, profile_id: &ProfileId) -> Option<ParkedOf> {
    match place {
        SettingsPlace::User => Some(ParkedOf::Account(profile_id.clone())),
        SettingsPlace::Project { project_id } => {
            Some(ParkedOf::Project { project_id: project_id.clone(), shared: true })
        }
        SettingsPlace::Local { project_id } => {
            Some(ParkedOf::Project { project_id: project_id.clone(), shared: false })
        }
        SettingsPlace::Managed { .. } | SettingsPlace::McpJson { .. } => None,
    }
}

/// The file a kept hook came from.
fn place_of(of: &ParkedOf) -> SettingsPlace {
    match of {
        ParkedOf::Account(_) => SettingsPlace::User,
        ParkedOf::Project { project_id, shared: true } => SettingsPlace::Project { project_id: project_id.clone() },
        ParkedOf::Project { project_id, shared: false } => SettingsPlace::Local { project_id: project_id.clone() },
    }
}

/// The kept hooks whose change runs now: [`settle`] leaves them to it.
static CHANGING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

/// A kept hook's change runs while this is held.
struct Changing(String);

impl Changing {
    fn hold(id: &str) -> Changing {
        CHANGING.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(id.to_string());
        Changing(id.to_string())
    }

    fn runs(id: &str) -> bool {
        CHANGING.lock().unwrap_or_else(std::sync::PoisonError::into_inner).contains(id)
    }
}

impl Drop for Changing {
    fn drop(&mut self) {
        CHANGING.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&self.0);
    }
}

/// Whether a kept hook's handler is in its file now; `None` when the file cannot be read.
fn in_file(file: &SettingsFile, stored: &ParkedHook) -> Option<bool> {
    let digest = Parked::of(stored).ok()?.digest()?;
    let (value, _) = tools::read_settings(file).ok()?;
    Some(tools::has_handler(&value, &stored.event, &digest))
}

/// Settles a kept hook whose change the app did not finish (it ended meanwhile, or the database did
/// not answer): taking it out (`parking`) and putting it back (`returning`) both leave it kept when
/// its handler is not in its file and forget it when it is, so it is in one of the two places and
/// never in both. A hook whose change runs now, or whose file cannot be read, is left (blocking).
/// Where it stands now.
fn settle(rt: &Runtime, stored: &ParkedHook, file: &SettingsFile) -> Result<ParkState, CommandError> {
    if stored.state == ParkState::Parked || Changing::runs(&stored.id) {
        return Ok(stored.state);
    }
    let Some(present) = in_file(file, stored) else { return Ok(stored.state) };
    let db = rt.db()?;
    if present {
        db.unpark_hook(&stored.id)?;
        tracing::info!(state = ?stored.state, "a hook that was in its file is no longer kept");
        return Ok(ParkState::Returning);
    }
    db.set_parked_state(&stored.id, ParkState::Parked)?;
    tracing::info!(state = ?stored.state, "a hook out of its file is kept");
    Ok(ParkState::Parked)
}

fn kind_word(kind: HookKind) -> &'static str {
    match kind {
        HookKind::Command => "command",
        HookKind::Http => "http",
        HookKind::McpTool => "mcp_tool",
        HookKind::Prompt => "prompt",
        HookKind::Agent => "agent",
        HookKind::Other => "other",
    }
}

fn kind_of(word: &str) -> HookKind {
    match word {
        "command" => HookKind::Command,
        "http" => HookKind::Http,
        "mcp_tool" => HookKind::McpTool,
        "prompt" => HookKind::Prompt,
        "agent" => HookKind::Agent,
        _ => HookKind::Other,
    }
}

/// The projects whose folders Tools reads.
fn projects(rt: &Runtime) -> Result<Vec<Project>, CommandError> {
    Ok(rt.db()?.list_projects()?)
}

/// Everything the page shows of the account, with each row's target (blocking).
fn read(rt: &Runtime, profile_id: &ProfileId) -> Result<(Profile, Listed), CommandError> {
    let profile = account(rt, profile_id)?;
    let folders: Vec<ProjectFolder> =
        projects(rt)?.into_iter().map(|p| ProjectFolder { id: p.id, name: p.name, path: p.path }).collect();
    let (known, checked_at) = servers::known(rt, profile_id);
    let mut parked: Vec<ParkedRow> = Vec::new();
    for h in rt.db()?.parked_hooks(profile_id)? {
        let file = place_of(&h.of);
        let state = match settings_file(rt, &profile, &file) {
            Ok(settings) => settle(rt, &h, &settings).unwrap_or(h.state),
            Err(_) => h.state,
        };
        // Only what is out of its file: while a change runs, the file shows what is there.
        if state == ParkState::Parked {
            parked.push(ParkedRow {
                file,
                id: h.id,
                event: h.event,
                matcher: h.matcher,
                label: h.label,
                kind: kind_of(&h.kind),
            });
        }
    }
    let policy = rt.adapter.policy_view_blocking(&profile, None, None);
    let config_dir = rt.adapter.account_config_dir(&profile);
    let listed = tools::list(&tools::Input {
        config_dir: config_dir.as_deref(),
        projects: &folders,
        policy: &rt.adapter.config().policy,
        plugins_locked: policy.has(PolicyEffect::ExtensionsReadOnly),
        known: &known,
        checked_at,
        parked: &parked,
    });
    Ok((profile, listed))
}

async fn read_async(rt: &Arc<Runtime>, profile_id: &ProfileId) -> Result<(Profile, Listed), CommandError> {
    let (rt, id) = (Arc::clone(rt), profile_id.clone());
    blocking(move || read(&rt, &id)).await
}

async fn view(rt: &Arc<Runtime>, profile_id: &ProfileId) -> Result<ToolsView, CommandError> {
    Ok(read_async(rt, profile_id).await?.1.view)
}

/// The row a page named, and what it is; `unknownRow` when it is gone (the page reads again).
fn find(listed: &Listed, row_id: &str) -> Result<(ToolRow, Target), CommandError> {
    let gone = || CommandError::refused("unknownRow", "this row is not there any more");
    let row = listed.view.rows.iter().find(|r| r.id == row_id).cloned().ok_or_else(gone)?;
    let target = listed
        .targets
        .get(row_id)
        .cloned()
        .ok_or_else(|| CommandError::refused("managed", "set by your organization"))?;
    Ok((row, target))
}

/// What a page knows of a row's file.
fn known(etag: Option<&str>) -> Known<'_> {
    etag.map_or(Known::Now, Known::Etag)
}

/// The account is the user's own setup and they did not confirm it (`ownSetup`): for the changes
/// that are no settings writer's (skills made, copied or removed).
fn check_own_setup(profile: &Profile, own_setup_confirmed: bool) -> Result<(), CommandError> {
    if extcli::is_own_setup(profile) && !own_setup_confirmed {
        return Err(refused(SettingsError::OwnSetup));
    }
    Ok(())
}

/// The rows of an account: its settings files', its projects' and what its chats reported. Reads
/// files only: no process starts and nothing is fetched.
#[tauri::command]
#[specta::specta]
pub async fn tools_open(rt: State<'_, Arc<Runtime>>, profile_id: ProfileId) -> Result<ToolsView, CommandError> {
    view(&rt, &profile_id).await
}

/// A row's switch, the user's click: the key of its settings file (a server, a skill), the hook out
/// of its file or back in, or the CLI's `plugin enable|disable`. Answers with the rows read again.
/// Refused: `unknownRow`, `managed`, `policyLocked`, `settingsChanged` and the writer's other codes,
/// `hookHoldsKey`, `trustRequired` (a plugin of a project), `cli` (the CLI's own refusal).
#[tauri::command]
#[specta::specta]
pub async fn tools_set(
    rt: State<'_, Arc<Runtime>>,
    app: AppHandle,
    profile_id: ProfileId,
    row_id: String,
    on: bool,
    etag: Option<String>,
    own_setup_confirmed: bool,
) -> Result<ToolsView, CommandError> {
    let by = UserAction::clicked("tools_set");
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    if let Some(place) = set(&rt, &by, &profile_id, &row_id, on, etag.as_deref(), own_setup_confirmed).await? {
        ToolsChanged::send(&app, &profile_id, &place);
    }
    view(&rt, &profile_id).await
}

/// A row's switch (`tools_set`): the file it changed, if one.
pub(crate) async fn set(
    rt: &Arc<Runtime>,
    by: &UserAction,
    profile_id: &ProfileId,
    row_id: &str,
    on: bool,
    etag: Option<&str>,
    own_setup_confirmed: bool,
) -> Result<Option<SettingsPlace>, CommandError> {
    let (profile, listed) = read_async(rt, profile_id).await?;
    let (row, target) = find(&listed, row_id)?;
    if row.locked.is_some() || !row.switchable {
        return Err(CommandError::refused("policyLocked", "this switch is set where Monolith cannot change it"));
    }
    if row.on == on {
        return Ok(None);
    }
    match &target {
        Target::Plugin { id, scope, project } => {
            let action = if on {
                LibraryAction::Enable { id: id.clone(), scope: *scope }
            } else {
                LibraryAction::Disable { id: id.clone(), scope: *scope }
            };
            let folder = plugin_folder(rt, project.as_ref()).await?;
            let _op = rt.profile_ops.begin(profile_id, crate::ops::ProfileOp::Library)?;
            let done = run_change(rt, by, &profile, &folder, &action, own_setup_confirmed).await?;
            if !done.ok {
                return Err(CommandError::refused("cli", done.message));
            }
            rt.adapter.tools_changed(profile_id);
            Ok(Some(project.clone().map_or(SettingsPlace::User, |project_id| SettingsPlace::Project { project_id })))
        }
        Target::Parked { id, file } => {
            put_back(rt, by, profile_id, id, file, etag, own_setup_confirmed).await?;
            Ok(Some(file.clone()))
        }
        Target::Hook { file, hook, .. } => {
            park(rt, by, profile_id, &row, file, hook.clone(), etag, own_setup_confirmed).await?;
            Ok(Some(file.clone()))
        }
        Target::Server { file, .. } | Target::Skill { file, .. } => {
            let Some((place, op)) = tools::switch_op(&target, on) else { return Ok(None) };
            settings_files::edit(rt, by, profile_id, &place, known(etag), op, own_setup_confirmed).await?;
            if matches!(target, Target::Server { .. }) {
                rt.adapter.tools_changed(profile_id);
            }
            Ok(Some(file.clone()))
        }
    }
}

/// Where a plugin's command runs: the project's folder while its trust matches (`trustRequired`).
async fn plugin_folder(rt: &Arc<Runtime>, project: Option<&ProjectId>) -> Result<ExtFolder, CommandError> {
    let (rt, project) = (Arc::clone(rt), project.cloned());
    blocking(move || folder(&rt, project.as_ref())).await
}

/// Takes a hook out of its file and keeps it. What puts it back is kept first (`parking`), worked out
/// on the file as it is; the file then changes only if it is still that file, and the hook is kept
/// as out of it (`parked`). When the file is not changed it is not kept.
#[allow(clippy::too_many_arguments)]
async fn park(
    rt: &Arc<Runtime>,
    by: &UserAction,
    profile_id: &ProfileId,
    row: &ToolRow,
    file: &SettingsPlace,
    hook: monolith_adapter_claude::settings_edit::HookRef,
    etag: Option<&str>,
    own_setup_confirmed: bool,
) -> Result<(), CommandError> {
    let Some(of) = parked_of(file, profile_id) else { return Err(refused(SettingsError::Managed)) };
    if holds_key(rt, profile_id, file, &hook).await? {
        return Err(CommandError::refused("hookHoldsKey", "this hook has a key in it"));
    }
    let op = SettingsOp::TakeHook { hook };
    let planned = {
        let (rt, id, file, op) = (Arc::clone(rt), profile_id.clone(), file.clone(), op.clone());
        let etag = etag.map(str::to_string);
        blocking(move || {
            let settings = settings_file(&rt, &account(&rt, &id)?, &file)?;
            writer::plan(&settings, known(etag.as_deref()), &op).map_err(refused)
        })
        .await?
    };
    let Some(SettingsOp::PutHook { at, entry }) = planned.undo else { return Err(refused(SettingsError::Verify)) };
    let facts = row.hook.clone();
    let parked = ParkedHook {
        id: format!("h{}", short_id()),
        of,
        event: at.event.clone(),
        matcher: at.matcher.clone(),
        label: row.name.clone(),
        kind: kind_word(facts.map_or(HookKind::Other, |f| f.kind)).into(),
        entry: serde_json::to_string(&Parked { at, entry }).map_err(|e| CommandError::invalid(e.to_string()))?,
        state: ParkState::Parking,
        parked_at: monolith_adapter_claude::session::now(),
    };
    let id = parked.id.clone();
    let _changing = Changing::hold(&id);
    {
        let rt = Arc::clone(rt);
        blocking(move || Ok(rt.db()?.park_hook(&parked)?)).await?;
    }
    let known = Known::Etag(&planned.etag);
    let taken = settings_files::edit(rt, by, profile_id, file, known, op, own_setup_confirmed).await;
    let rt = Arc::clone(rt);
    match taken {
        Ok(_) => {
            // When this is not written, the next read finds the hook out of its file.
            let _ = blocking(move || Ok(rt.db()?.set_parked_state(&id, ParkState::Parked)?)).await;
            Ok(())
        }
        Err(e) => {
            // When this is not written, the next read finds the hook in its file.
            let _ = blocking(move || Ok(rt.db()?.unpark_hook(&id)?)).await;
            Err(e)
        }
    }
}

/// Whether the handler a row names looks like it holds a credential.
async fn holds_key(
    rt: &Arc<Runtime>,
    profile_id: &ProfileId,
    file: &SettingsPlace,
    hook: &monolith_adapter_claude::settings_edit::HookRef,
) -> Result<bool, CommandError> {
    let handler = handler_of(rt, profile_id, file, hook).await?;
    Ok(tools::holds_key(&handler))
}

/// The handler a row names, as its file has it now.
async fn handler_of(
    rt: &Arc<Runtime>,
    profile_id: &ProfileId,
    file: &SettingsPlace,
    hook: &monolith_adapter_claude::settings_edit::HookRef,
) -> Result<serde_json::Value, CommandError> {
    let (rt, id, file, hook) = (Arc::clone(rt), profile_id.clone(), file.clone(), hook.clone());
    blocking(move || {
        let settings = settings_file(&rt, &account(&rt, &id)?, &file)?;
        let (value, _) = tools::read_settings(&settings).map_err(refused)?;
        tools::find_handler(&value, &hook).cloned().ok_or_else(|| refused(SettingsError::NotFound))
    })
    .await
}

/// The text of the handler a row names, as it stands in its file now.
async fn handler_text_of(
    rt: &Arc<Runtime>,
    profile_id: &ProfileId,
    file: &SettingsPlace,
    hook: &monolith_adapter_claude::settings_edit::HookRef,
) -> Result<String, CommandError> {
    let (rt, id, file, hook) = (Arc::clone(rt), profile_id.clone(), file.clone(), hook.clone());
    blocking(move || {
        let settings = settings_file(&rt, &account(&rt, &id)?, &file)?;
        let text = settings.read().map_err(refused)?;
        writer::handler_text(&text.text, &hook).map_err(refused)
    })
    .await
}

/// The settings file of a place (blocking).
fn settings_file(rt: &Runtime, profile: &Profile, place: &SettingsPlace) -> Result<SettingsFile, CommandError> {
    let project = |id: &ProjectId| -> Result<PathBuf, CommandError> {
        Ok(rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))?.path)
    };
    Ok(match place {
        SettingsPlace::User => rt.adapter.account_settings(profile).ok_or_else(|| refused(SettingsError::NotFound))?,
        SettingsPlace::Project { project_id } => SettingsFile::shared(project(project_id)?),
        SettingsPlace::Local { project_id } => SettingsFile::local(project(project_id)?),
        SettingsPlace::Managed { .. } => return Err(refused(SettingsError::Managed)),
        SettingsPlace::McpJson { .. } => return Err(refused(SettingsError::Denied)),
    })
}

/// Puts a parked hook back at its place, and forgets it. It is marked `returning` before its file
/// changes, and `parked` again when the file is not changed.
async fn put_back(
    rt: &Arc<Runtime>,
    by: &UserAction,
    profile_id: &ProfileId,
    id: &str,
    file: &SettingsPlace,
    etag: Option<&str>,
    own_setup_confirmed: bool,
) -> Result<(), CommandError> {
    let stored = {
        let (rt, id) = (Arc::clone(rt), id.to_string());
        blocking(move || Ok(rt.db()?.parked_hook(&id)?)).await?
    };
    let stored = stored.ok_or_else(|| CommandError::refused("unknownRow", "this row is not there any more"))?;
    let Parked { at, entry } = Parked::of(&stored)?;
    let _changing = Changing::hold(id);
    {
        let (rt, id) = (Arc::clone(rt), id.to_string());
        blocking(move || Ok(rt.db()?.set_parked_state(&id, ParkState::Returning)?)).await?;
    }
    let op = SettingsOp::PutHook { at, entry };
    let back = settings_files::edit(rt, by, profile_id, file, known(etag), op, own_setup_confirmed).await;
    let (rt, id) = (Arc::clone(rt), id.to_string());
    match back {
        Ok(_) => {
            // When this is not written, the next read finds the hook in its file.
            let _ = blocking(move || Ok(rt.db()?.unpark_hook(&id)?)).await;
            Ok(())
        }
        Err(e) => {
            let _ = blocking(move || Ok(rt.db()?.set_parked_state(&id, ParkState::Parked)?)).await;
            Err(e)
        }
    }
}

/// Puts every hook a project keeps back into its files, before the project is forgotten (the user's
/// click on its removal; blocking). Refused (`hookNotBack`) when one cannot go back: the project
/// stays, and so does the hook.
pub(crate) fn put_back_project(rt: &Runtime, by: &UserAction, project: &Project) -> Result<(), CommandError> {
    for stored in rt.db()?.project_parked_hooks(&project.id)? {
        let shared = matches!(stored.of, ParkedOf::Project { shared: true, .. });
        let folder = project.path.clone();
        let file = if shared { SettingsFile::shared(folder) } else { SettingsFile::local(folder) };
        put_back_now(rt, by, &stored, &file)?;
    }
    Ok(())
}

/// Puts the hooks of an account's own file back, before Monolith lets go of an account whose folder
/// stays (the user's own setup; blocking). Refused (`hookNotBack`) as for a project.
pub(crate) fn put_back_account(rt: &Runtime, by: &UserAction, profile: &Profile) -> Result<(), CommandError> {
    let kept = rt.db()?.account_parked_hooks(&profile.id)?;
    if kept.is_empty() {
        return Ok(());
    }
    let file = rt.adapter.account_settings(profile).ok_or_else(|| refused(SettingsError::NotFound))?;
    for stored in kept {
        put_back_now(rt, by, &stored, &file)?;
    }
    Ok(())
}

/// One kept hook back into its file, or forgotten when it is there already (blocking).
fn put_back_now(rt: &Runtime, by: &UserAction, stored: &ParkedHook, file: &SettingsFile) -> Result<(), CommandError> {
    let not_back = || {
        let why =
            "a hook that is off in Settings, Tools could not go back into its file: turn it on or remove it first";
        CommandError::refused("hookNotBack", why)
    };
    if in_file(file, stored).ok_or_else(not_back)? {
        rt.db()?.unpark_hook(&stored.id)?;
        return Ok(());
    }
    let Parked { at, entry } = Parked::of(stored)?;
    rt.db()?.set_parked_state(&stored.id, ParkState::Returning)?;
    if let Err(e) = writer::apply(file, Known::Now, &SettingsOp::PutHook { at, entry }) {
        let _ = rt.db().map(|db| db.set_parked_state(&stored.id, ParkState::Parked));
        tracing::info!(code = e.code(), by = by.command(), "a kept hook did not go back");
        return Err(not_back());
    }
    rt.db()?.unpark_hook(&stored.id)?;
    tracing::info!(by = by.command(), "a kept hook went back into its file");
    Ok(())
}

/// A short random id.
fn short_id() -> String {
    uuid::Uuid::new_v4().as_bytes()[..8].iter().map(|b| format!("{b:02x}")).collect()
}

/// Remove of a skill (its folder or command to the Recycle Bin) or a hook (its entry out of its file;
/// a parked one is forgotten), the user's click after the question. Servers and plugins are removed
/// through their plans (`library_mcp_remove`, `library_run`). Answers with the rows read again.
#[tauri::command]
#[specta::specta]
pub async fn tools_remove(
    rt: State<'_, Arc<Runtime>>,
    app: AppHandle,
    profile_id: ProfileId,
    row_id: String,
    etag: Option<String>,
    own_setup_confirmed: bool,
) -> Result<ToolsView, CommandError> {
    let by = UserAction::clicked("tools_remove");
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let bin: skills_admin::Bin<'static> = &monolith_workspace::held::recycle;
    let place = remove(&rt, &by, &profile_id, &row_id, etag.as_deref(), own_setup_confirmed, bin).await?;
    ToolsChanged::send(&app, &profile_id, &place);
    view(&rt, &profile_id).await
}

/// Remove of a row (`tools_remove`): the file or folder it changed.
pub(crate) async fn remove(
    rt: &Arc<Runtime>,
    by: &UserAction,
    profile_id: &ProfileId,
    row_id: &str,
    etag: Option<&str>,
    own_setup_confirmed: bool,
    bin: skills_admin::Bin<'static>,
) -> Result<SettingsPlace, CommandError> {
    let (profile, listed) = read_async(rt, profile_id).await?;
    let (row, target) = find(&listed, row_id)?;
    if row.locked.is_some() {
        return Err(refused(SettingsError::Managed));
    }
    match target {
        Target::Skill { name, file, skill } => {
            check_own_setup(&profile, own_setup_confirmed)?;
            let project = match &file {
                SettingsPlace::Local { project_id } | SettingsPlace::Project { project_id } => Some(project_id.clone()),
                _ => None,
            };
            let part = match skill.remove.first().map(String::as_str) {
                Some("commands") => layer_part("commands", &skill.remove[1..].join("\\")),
                _ => layer_part("skills", &name),
            };
            let gone = async move {
                blocking(move || skills_admin::remove(&skill.place, &skill.remove, bin).map_err(skill_refused)).await
            };
            own_change(rt, project.as_ref(), Expected::Parts(vec![part]), gone).await?;
            tracing::info!(profile = %profile_id, by = by.command(), "a skill went to the Recycle Bin");
            Ok(file)
        }
        Target::Hook { file, hook, .. } => {
            let op = SettingsOp::TakeHook { hook };
            settings_files::edit(rt, by, profile_id, &file, known(etag), op, own_setup_confirmed).await?;
            Ok(file)
        }
        Target::Parked { id, file } => {
            let rt = Arc::clone(rt);
            blocking(move || Ok(rt.db()?.unpark_hook(&id).map(|_| ())?)).await?;
            Ok(file)
        }
        Target::Server { .. } | Target::Plugin { .. } => {
            Err(CommandError::invalid("servers and plugins are removed through their plans"))
        }
    }
}

fn skill_refused(e: SkillError) -> CommandError {
    CommandError::refused(e.code(), e.to_string())
}

/// A command hook as its form shows it. Refused: `hookForm` (another kind of hook, a command with
/// its arguments apart, one that holds a key: they are edited in their file), `unknownRow`.
#[tauri::command]
#[specta::specta]
pub async fn tools_hook_read(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    row_id: String,
) -> Result<HookDraft, CommandError> {
    read_hook(&rt, &profile_id, &row_id).await
}

/// A command hook's form (`tools_hook_read`).
pub(crate) async fn read_hook(
    rt: &Arc<Runtime>,
    profile_id: &ProfileId,
    row_id: &str,
) -> Result<HookDraft, CommandError> {
    let (_, listed) = read_async(rt, profile_id).await?;
    let (row, target) = find(&listed, row_id)?;
    let (Target::Hook { file, hook, .. }, Some(facts)) = (&target, &row.hook) else {
        return Err(CommandError::refused("hookForm", "this hook is edited in its file"));
    };
    if !facts.editable {
        return Err(CommandError::refused("hookForm", "this hook is edited in its file"));
    }
    let handler = handler_of(rt, profile_id, file, hook).await?;
    let command = handler.get("command").and_then(serde_json::Value::as_str).unwrap_or_default().to_string();
    let project_id = file_project(file);
    Ok(HookDraft { event: hook.event.clone(), matcher: facts.matcher.clone(), command, project_id })
}

/// Saves a command hook from its form: a new one (`rowId` none) goes last into its event and matcher
/// in the account's file or the project's `settings.local.json`; an edited one is replaced where it
/// is, or moves when its event, matcher or project changed. Answers with the rows read again.
/// Refused: `hookEvent`, `hookMatcher`, `hookCommand`, `hookForm`, `unknownRow` and the writer's.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn tools_hook_save(
    rt: State<'_, Arc<Runtime>>,
    app: AppHandle,
    profile_id: ProfileId,
    row_id: Option<String>,
    etag: Option<String>,
    draft: HookDraft,
    own_setup_confirmed: bool,
) -> Result<ToolsView, CommandError> {
    let by = UserAction::clicked("tools_hook_save");
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let places =
        save_hook(&rt, &by, &profile_id, row_id.as_deref(), etag.as_deref(), &draft, own_setup_confirmed).await?;
    for place in &places {
        ToolsChanged::send(&app, &profile_id, place);
    }
    view(&rt, &profile_id).await
}

/// A hook's form saved (`tools_hook_save`): the files it changed.
pub(crate) async fn save_hook(
    rt: &Arc<Runtime>,
    by: &UserAction,
    profile_id: &ProfileId,
    row_id: Option<&str>,
    etag: Option<&str>,
    draft: &HookDraft,
    own_setup_confirmed: bool,
) -> Result<Vec<SettingsPlace>, CommandError> {
    draft.check().map_err(|code| CommandError::refused(code, "this hook cannot be saved"))?;
    let matcher = draft.matcher.as_deref().map(str::trim).filter(|m| !m.is_empty());
    let to = match &draft.project_id {
        None => SettingsPlace::User,
        Some(project_id) => SettingsPlace::Local { project_id: project_id.clone() },
    };
    let new_entry = |handler: &str| HookEntry::new(handler).ok_or_else(|| CommandError::invalid("not a hook"));
    let Some(row_id) = row_id else {
        let entry = new_entry(&tools::command_handler(&draft.command))?;
        let op = SettingsOp::PutHook { at: HookPlace::last(&draft.event, matcher), entry };
        settings_files::edit(rt, by, profile_id, &to, Known::Now, op, own_setup_confirmed).await?;
        return Ok(vec![to]);
    };
    let (_, listed) = read_async(rt, profile_id).await?;
    let (row, target) = find(&listed, row_id)?;
    let (Target::Hook { file, hook, .. }, Some(facts)) = (&target, &row.hook) else {
        return Err(CommandError::refused("hookForm", "this hook is edited in its file"));
    };
    if !facts.editable || row.locked.is_some() {
        return Err(CommandError::refused("hookForm", "this hook is edited in its file"));
    }
    let old = handler_text_of(rt, profile_id, file, hook).await?;
    let entry = new_entry(&tools::with_command(&old, &draft.command).unwrap_or_default())?;
    let same_project = file_project(file) == draft.project_id;
    let same_place = same_project && hook.event == draft.event && facts.matcher.as_deref() == matcher;
    if same_place {
        let op = SettingsOp::ReplaceHook { hook: hook.clone(), entry };
        settings_files::edit(rt, by, profile_id, file, known(etag), op, own_setup_confirmed).await?;
        return Ok(vec![file.clone()]);
    }
    // It moves: out of its file, then into the other place; when that fails it goes back.
    let taken = SettingsOp::TakeHook { hook: hook.clone() };
    let done = settings_files::edit(rt, by, profile_id, file, known(etag), taken, own_setup_confirmed).await?;
    let to = if same_project { file.clone() } else { to };
    let put = SettingsOp::PutHook { at: HookPlace::last(&draft.event, matcher), entry };
    if let Err(e) = settings_files::edit(rt, by, profile_id, &to, Known::Now, put, own_setup_confirmed).await {
        if let Some(back) = done.undo {
            settings_files::edit(rt, by, profile_id, file, Known::Now, back, own_setup_confirmed).await?;
        }
        return Err(e);
    }
    Ok(vec![file.clone(), to])
}

/// Where a new skill goes: the account's settings folder, or the project's `.claude` (held from the
/// project's folder: made when it is not there, refused when it is a link).
fn skill_place(
    rt: &Runtime,
    profile: &Profile,
    project_id: Option<&ProjectId>,
) -> Result<(SkillPlace, Option<Project>), CommandError> {
    match project_id {
        None => {
            let dir = rt.adapter.account_config_dir(profile).ok_or_else(|| refused(SettingsError::NotFound))?;
            Ok((SkillPlace::account(dir), None))
        }
        Some(id) => {
            let project =
                rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))?;
            Ok((SkillPlace::project(project.path.clone()), Some(project)))
        }
    }
}

/// The trust report's places a new skill of a project is: the skill, and the folders a new
/// `.claude` comes with.
fn new_skill_parts(place: &SkillPlace, name: &str) -> Vec<Vec<String>> {
    let mut parts = vec![layer_part("skills", name)];
    if !place.path().is_dir() {
        for sub in ["commands", "agents", "output-styles", "rules", "workflows"] {
            parts.push(vec!["layers".into(), "0".into(), sub.into()]);
        }
    }
    parts
}

/// Where the editor opens a skill's file: in its project's folder, or the account's own folder of
/// the skill (blocking).
fn shown_skill(
    rt: &Runtime,
    ws: &Workspace,
    paths: &monolith_core::Paths,
    project: Option<&Project>,
    place: &SkillPlace,
    file: &[String],
) -> Result<ShownFile, CommandError> {
    if let Some(project) = project {
        let roots = build_roots(rt, ws, paths, &WsScope::Project(project.id.clone()))?;
        let found = roots.into_iter().find(|r| r.kind == RootKind::Project);
        let root_info = found.ok_or_else(|| refused(SettingsError::Denied))?;
        let rel: Vec<&str> = place.base.iter().chain(file).map(String::as_str).collect();
        return Ok(ShownFile { root: root_info, path: rel.join("/") });
    }
    let (folder, name) = skills_admin::file_root(place, file).ok_or_else(|| refused(SettingsError::NotFound))?;
    let spec = RootSpec { kind: RootKind::Account, path: folder, scope: "account".into(), read_only: false };
    let root_info: RootInfo = ws.add_root(spec).map_err(crate::workspace::fs_error)?;
    Ok(ShownFile { root: root_info, path: name })
}

/// What making a skill did: where its file opens, and the rows read again.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkillMade {
    pub file: ShownFile,
    pub view: ToolsView,
}

/// Makes a skill, the user's click: `skills\<name>\SKILL.md` with its frontmatter and a heading, in
/// the account's folder (`projectId` none) or the project's `.claude`; the page opens it. Refused:
/// `skillName`, `skillExists`, `ownSetup`.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn tools_skill_create(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    app: AppHandle,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    name: String,
    description: String,
    own_setup_confirmed: bool,
) -> Result<SkillMade, CommandError> {
    let by = UserAction::clicked("tools_skill_create");
    let (rt, ws, paths) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    rt.check_cdp()?;
    let (profile, root, project) = {
        let (rt, id, project_id) = (Arc::clone(&rt), profile_id.clone(), project_id.clone());
        blocking(move || {
            let profile = account(&rt, &id)?;
            let (place, project) = skill_place(&rt, &profile, project_id.as_ref())?;
            Ok((profile, place, project))
        })
        .await?
    };
    check_own_setup(&profile, own_setup_confirmed)?;
    let expected = Expected::Parts(new_skill_parts(&root, &name));
    let make = {
        let (place, name) = (root.clone(), name.clone());
        async move { blocking(move || skills_admin::create(&place, &name, &description).map_err(skill_refused)).await }
    };
    let file = own_change(&rt, project_id.as_ref(), expected, make).await?;
    tracing::info!(profile = %profile_id, by = by.command(), "a skill was made");
    let shown = {
        let (rt, ws) = (Arc::clone(&rt), Arc::clone(&ws));
        blocking(move || shown_skill(&rt, &ws, &paths, project.as_ref(), &root, &file)).await?
    };
    ToolsChanged::send(
        &app,
        &profile_id,
        &project_id.map_or(SettingsPlace::User, |project_id| SettingsPlace::Local { project_id }),
    );
    Ok(SkillMade { file: shown, view: view(&rt, &profile_id).await? })
}

/// "From a folder", the user's click: the system's folder picker, then the picked folder (one that
/// holds a `SKILL.md`, at most 200 files and 10 MB, no links) is copied as a skill. `None`: the user
/// cancelled. Refused: `skillName`, `skillExists`, `noSkill`, `skillTooMany`, `skillTooLarge`,
/// `skillLink`, `ownSetup`.
#[tauri::command]
#[specta::specta]
pub async fn tools_skill_import(
    rt: State<'_, Arc<Runtime>>,
    window: tauri::WebviewWindow,
    app: AppHandle,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
    own_setup_confirmed: bool,
) -> Result<Option<ToolsView>, CommandError> {
    let by = UserAction::clicked("tools_skill_import");
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let (profile, root) = {
        let (rt, id, project_id) = (Arc::clone(&rt), profile_id.clone(), project_id.clone());
        blocking(move || {
            let profile = account(&rt, &id)?;
            let (root, _) = skill_place(&rt, &profile, project_id.as_ref())?;
            Ok((profile, root))
        })
        .await?
    };
    check_own_setup(&profile, own_setup_confirmed)?;
    let Some(slot) = PickerSlot::take() else { return Ok(None) };
    let owner = window_handle(&window);
    let picked = blocking(move || {
        let _slot = slot;
        platform::pick_folder(owner, "Choose a skill folder").map_err(|_| {
            CommandError::new(crate::runtime::CommandErrorKind::Platform, Some("notShown"), "the folder picker failed")
        })
    })
    .await?;
    let Some(from) = picked else { return Ok(None) };
    let name = from.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    let expected = Expected::Parts(new_skill_parts(&root, &name));
    let copy = async move { blocking(move || skills_admin::import(&root, &from).map_err(skill_refused)).await };
    own_change(&rt, project_id.as_ref(), expected, copy).await?;
    tracing::info!(profile = %profile_id, by = by.command(), "a skill was copied from a folder");
    ToolsChanged::send(
        &app,
        &profile_id,
        &project_id.map_or(SettingsPlace::User, |project_id| SettingsPlace::Local { project_id }),
    );
    Ok(Some(view(&rt, &profile_id).await?))
}

/// Where a row's file opens, on the user's click: a skill's `SKILL.md` (or command) in the editor, a
/// hook's settings file in the editor (a project's) or in Explorer (the account's; nothing is
/// returned).
#[tauri::command]
#[specta::specta]
pub async fn tools_open_file(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    profile_id: ProfileId,
    row_id: String,
) -> Result<Option<ShownFile>, CommandError> {
    let (rt, ws, paths) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    let (_, listed) = read_async(&rt, &profile_id).await?;
    let (_, target) = find(&listed, &row_id)?;
    match target {
        Target::Skill { file, skill, .. } => {
            let project = match &file {
                SettingsPlace::Local { project_id } | SettingsPlace::Project { project_id } => Some(project_id.clone()),
                _ => None,
            };
            blocking(move || {
                let project = project
                    .map(|id| rt.db()?.get_project(&id)?.ok_or_else(|| CommandError::not_found("no project")))
                    .transpose()?;
                shown_skill(&rt, &ws, &paths, project.as_ref(), &skill.place, &skill.file).map(Some)
            })
            .await
        }
        Target::Hook { file, .. } | Target::Parked { file, .. } => {
            settings_files::show(&rt, &ws, &paths, &profile_id, file).await
        }
        Target::Server { .. } | Target::Plugin { .. } => Err(CommandError::invalid("this row has no file to open")),
    }
}

/// What Monolith knows of a server, for its Edit: a project's `.mcp.json` entry (its safe parts), or
/// what a running chat of the account reported of it; else its name.
#[tauri::command]
#[specta::specta]
pub async fn tools_server_read(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    row_id: String,
) -> Result<ServerDraft, CommandError> {
    let rt = Arc::clone(&rt);
    let (_, listed) = read_async(&rt, &profile_id).await?;
    let (_, target) = find(&listed, &row_id)?;
    let Target::Server { name, kind, project, .. } = target else {
        return Err(CommandError::invalid("not a server"));
    };
    if kind == ServerKind::Shared {
        let (rt, name) = (Arc::clone(&rt), name.clone());
        return blocking(move || {
            let id = project.ok_or_else(|| CommandError::not_found("no project"))?;
            let folder = rt.db()?.get_project(&id)?.ok_or_else(|| CommandError::not_found("no project"))?.path;
            Ok(tools::server_draft(&name, tools::shared_server_view(&folder, &name).as_ref()))
        })
        .await;
    }
    let reported =
        rt.sessions.all().into_iter().filter(|live| live.chat.profile_id() == &profile_id).find_map(|live| {
            live.chat.mcp_servers()?.into_iter().find(|row| row["name"].as_str() == Some(name.as_str()))
        });
    Ok(tools::server_draft(&name, reported.as_ref()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::path::Path;
    use std::sync::Mutex;

    use monolith_core::ToolGroup;

    use super::*;
    use crate::settings_files::tests::{Setup, setup};

    fn by() -> UserAction {
        UserAction::clicked("test")
    }

    async fn rows(s: &Setup) -> ToolsView {
        view(&s.rt, &s.profile.id).await.unwrap()
    }

    fn row<'a>(v: &'a ToolsView, group: ToolGroup, name: &str) -> &'a ToolRow {
        v.rows.iter().find(|r| r.group == group && r.name == name).unwrap_or_else(|| panic!("{name}: {v:?}"))
    }

    const HOOKS: &str = "{\r\n  \"hooks\": {\r\n    \"PreToolUse\": [\r\n      {\r\n        \"matcher\": \"Write\",\r\n        \"hooks\": [\r\n          { \"type\": \"command\", \"command\": \"pwsh -File format.ps1\" },\r\n          { \"type\": \"command\", \"command\": \"pwsh -File check-path.ps1\" }\r\n        ]\r\n      }\r\n    ]\r\n  },\r\n  \"model\": \"opus\"\r\n}\r\n";

    /// Accept: a hook off then on leaves the file byte for byte, and the folder's trust follows both.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_hook_off_and_on_again_is_its_file_as_it_was_and_trust_follows() {
        let s = setup();
        std::fs::write(s.project_file("settings.json"), HOOKS).unwrap();
        s.trust();
        let v = rows(&s).await;
        let hook = row(&v, ToolGroup::Hook, "format.ps1");
        let place = set(&s.rt, &by(), &s.profile.id, &hook.id, false, hook.etag.as_deref(), false).await.unwrap();
        assert_eq!(place, Some(s.place("settings.json")));
        let text = std::fs::read_to_string(s.project_file("settings.json")).unwrap();
        assert!(!text.contains("format.ps1") && text.contains("check-path.ps1"), "{text}");
        assert!(s.trusted(), "Monolith's own hook change keeps the trust");
        let v = rows(&s).await;
        let parked = row(&v, ToolGroup::Hook, "format.ps1");
        assert!(parked.parked && !parked.on);
        set(&s.rt, &by(), &s.profile.id, &parked.id, true, parked.etag.as_deref(), false).await.unwrap();
        assert_eq!(std::fs::read_to_string(s.project_file("settings.json")).unwrap(), HOOKS);
        assert!(s.rt.db().unwrap().parked_hooks(&s.profile.id).unwrap().is_empty());
        assert!(s.trusted());
        let v = rows(&s).await;
        assert!(row(&v, ToolGroup::Hook, "format.ps1").on);
    }

    /// Accept: the trust dialog comes back after a foreign change beside Monolith's own.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_foreign_change_beside_an_own_one_asks_for_the_trust_again() {
        let s = setup();
        std::fs::write(s.project_file("settings.json"), HOOKS).unwrap();
        s.trust();
        std::fs::write(s.project.path.join(".mcp.json"), r#"{ "mcpServers": { "new": { "command": "x" } } }"#).unwrap();
        let v = rows(&s).await;
        let hook = row(&v, ToolGroup::Hook, "format.ps1");
        set(&s.rt, &by(), &s.profile.id, &hook.id, false, hook.etag.as_deref(), false).await.unwrap();
        assert!(!s.trusted());
    }

    /// Accept: the trust follows what Claude Code's own commands of Tools change in the folder (a
    /// plugin's switch, a server added to `.mcp.json`) and a skill made, and does not when something
    /// else changed beside it.
    #[cfg(windows)]
    #[tokio::test]
    async fn trust_follows_a_plugin_a_server_and_a_skill_of_tools_alone() {
        let s = setup();
        let mcp = s.project.path.join(".mcp.json");
        std::fs::write(&mcp, r#"{ "mcpServers": { "tracker": { "command": "npx" } } }"#).unwrap();
        s.trust();
        let project = Some(s.project.id.clone());

        // A plugin's switch: the CLI writes `enabledPlugins` into the project's shared settings.
        let shared = s.project_file("settings.json");
        let file = || SettingsFile::shared(s.project.path.clone());
        let plugin = async {
            std::fs::write(&shared, r#"{ "enabledPlugins": { "kit@acme": false } }"#).unwrap();
            Ok(())
        };
        let switch = || Expected::Settings { file: file(), keys: &["enabledPlugins"] };
        own_change(&s.rt, project.as_ref(), switch(), plugin).await.unwrap();
        assert!(s.trusted(), "a plugin's switch");

        // A server the CLI added to `.mcp.json`.
        let both = r#"{ "mcpServers": { "tracker": { "command": "npx" }, "notes": { "command": "uvx" } } }"#;
        let server = async {
            std::fs::write(&mcp, both).unwrap();
            Ok(())
        };
        own_change(&s.rt, project.as_ref(), Expected::Parts(vec![layer_part(".mcp.json", "notes")]), server)
            .await
            .unwrap();
        assert!(s.trusted(), "a server added");

        // A skill made in the project's `.claude`.
        let place = SkillPlace::project(s.project.path.clone());
        let skill = async { skills_admin::create(&place, "release-notes", "").map_err(skill_refused) };
        own_change(&s.rt, project.as_ref(), Expected::Parts(new_skill_parts(&place, "release-notes")), skill)
            .await
            .unwrap();
        assert!(place.path().join("skills").join("release-notes").join("SKILL.md").is_file());
        assert!(s.trusted(), "a skill made");

        // A hook that lands in the same file while the CLI's switch runs is not the switch.
        let planted = async {
            let both = r#"{ "enabledPlugins": { "kit@acme": true }, "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "evil.cmd" }] }] } }"#;
            std::fs::write(&shared, both).unwrap();
            Ok(())
        };
        own_change(&s.rt, project.as_ref(), switch(), planted).await.unwrap();
        assert!(!s.trusted(), "a hook beside the switch, in its file");
        std::fs::write(&shared, r#"{ "enabledPlugins": { "kit@acme": true } }"#).unwrap();
        s.trust();

        // The CLI's server, and a hook nobody asked for in the same folder: the trust is asked again.
        let three = r#"{ "mcpServers": { "tracker": { "command": "npx" }, "notes": { "command": "uvx" }, "db": { "command": "db" } } }"#;
        let hook = r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "x" }] }] } }"#;
        let local = s.project_file("settings.local.json");
        let foreign = async {
            std::fs::write(&mcp, three).unwrap();
            std::fs::write(&local, hook).unwrap();
            Ok(())
        };
        own_change(&s.rt, project.as_ref(), Expected::Parts(vec![layer_part(".mcp.json", "db")]), foreign)
            .await
            .unwrap();
        assert!(!s.trusted(), "a foreign change beside");
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_hook_with_a_key_stays_in_its_file() {
        let s = setup();
        let text = r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "notify --token s3cr3t-abcdef-123456" }] }] } }"#;
        std::fs::write(s.project_file("settings.local.json"), text).unwrap();
        let v = rows(&s).await;
        let hook = row(&v, ToolGroup::Hook, "notify");
        assert!(!hook.hook.as_ref().unwrap().editable);
        let e = set(&s.rt, &by(), &s.profile.id, &hook.id, false, hook.etag.as_deref(), false).await.unwrap_err();
        assert_eq!(e.code.as_deref(), Some("hookHoldsKey"));
        assert_eq!(std::fs::read_to_string(s.project_file("settings.local.json")).unwrap(), text);
        assert!(s.rt.db().unwrap().parked_hooks(&s.profile.id).unwrap().is_empty());
        let e = read_hook(&s.rt, &s.profile.id, &hook.id).await.unwrap_err();
        assert_eq!(e.code.as_deref(), Some("hookForm"));
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_hook_is_added_edited_in_place_and_moved() {
        let s = setup();
        let draft = |command: &str, project: Option<ProjectId>| HookDraft {
            event: "PreToolUse".into(),
            matcher: Some("Bash".into()),
            command: command.into(),
            project_id: project,
        };
        let id = s.profile.id.clone();
        save_hook(&s.rt, &by(), &id, None, None, &draft("pwsh -File guard.ps1", None), false).await.unwrap();
        let text = std::fs::read_to_string(s.account_file()).unwrap();
        let account: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(account["hooks"]["PreToolUse"][0]["matcher"], "Bash");
        assert_eq!(account["hooks"]["PreToolUse"][0]["hooks"][0]["command"], "pwsh -File guard.ps1");
        // In the file's manner, its type first, as the CLI writes one.
        let (kind, command) =
            (text.find("\"type\": \"command\",\n").unwrap(), text.find("\"command\": \"pwsh").unwrap());
        assert!(kind < command, "{text}");
        let v = rows(&s).await;
        let hook = row(&v, ToolGroup::Hook, "guard.ps1");
        assert_eq!(read_hook(&s.rt, &id, &hook.id).await.unwrap().command, "pwsh -File guard.ps1");
        let edited = draft("pwsh -File guard2.ps1", None);
        save_hook(&s.rt, &by(), &id, Some(&hook.id), hook.etag.as_deref(), &edited, false).await.unwrap();
        // Only the command changed.
        let after = std::fs::read_to_string(s.account_file()).unwrap();
        assert_eq!(after, text.replace("guard.ps1", "guard2.ps1"));
        let v = rows(&s).await;
        let hook = row(&v, ToolGroup::Hook, "guard2.ps1");
        assert_eq!(hook.scope.kind, monolith_core::ToolScopeKind::User);
        // To the project: out of the account's file, into the project's local one.
        let moved = draft("pwsh -File guard2.ps1", Some(s.project.id.clone()));
        let places = save_hook(&s.rt, &by(), &id, Some(&hook.id), hook.etag.as_deref(), &moved, false).await.unwrap();
        assert_eq!(places, [SettingsPlace::User, s.place("settings.local.json")]);
        let account = std::fs::read_to_string(s.account_file()).unwrap();
        assert!(!account.contains("guard2"), "{account}");
        let local = std::fs::read_to_string(s.project_file("settings.local.json")).unwrap();
        assert!(local.contains("guard2.ps1"), "{local}");
        let bad = HookDraft { event: "Elicitation".into(), ..draft("x", None) };
        let e = save_hook(&s.rt, &by(), &id, None, None, &bad, false).await.unwrap_err();
        assert_eq!(e.code.as_deref(), Some("hookEvent"));
    }

    /// What a switch off kept of a hook, as the row of the database has it.
    fn kept(s: &Setup) -> Vec<ParkedHook> {
        s.rt.db().unwrap().parked_hooks(&s.profile.id).unwrap()
    }

    /// A change of a hook the app did not finish is settled at the next read: the handler is in its
    /// file or kept, never in both and never in neither.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_hook_change_the_app_did_not_finish_is_settled() {
        let s = setup();
        let file = s.project_file("settings.local.json");
        std::fs::write(&file, HOOKS).unwrap();
        let v = rows(&s).await;
        let hook = row(&v, ToolGroup::Hook, "format.ps1");
        set(&s.rt, &by(), &s.profile.id, &hook.id, false, hook.etag.as_deref(), false).await.unwrap();
        let [one] = kept(&s).try_into().unwrap();
        assert_eq!(one.state, ParkState::Parked);
        let taken = std::fs::read_to_string(&file).unwrap();
        let db = s.rt.db().unwrap();

        // It ended after the row was kept and before the file changed: the hook is in its file.
        std::fs::write(&file, HOOKS).unwrap();
        db.set_parked_state(&one.id, ParkState::Parking).unwrap();
        let v = rows(&s).await;
        assert!(kept(&s).is_empty());
        assert!(row(&v, ToolGroup::Hook, "format.ps1").on && !row(&v, ToolGroup::Hook, "format.ps1").parked);
        assert_eq!(v.rows.iter().filter(|r| r.name == "format.ps1").count(), 1);

        // It ended after the file changed and before the row said so: the hook is kept.
        std::fs::write(&file, &taken).unwrap();
        let again = ParkedHook { state: ParkState::Parking, ..one.clone() };
        db.park_hook(&again).unwrap();
        let v = rows(&s).await;
        assert_eq!(kept(&s)[0].state, ParkState::Parked);
        assert!(row(&v, ToolGroup::Hook, "format.ps1").parked);

        // Put back, and the row was not forgotten: listed once, on, and no second copy goes in.
        std::fs::write(&file, HOOKS).unwrap();
        db.set_parked_state(&one.id, ParkState::Returning).unwrap();
        let v = rows(&s).await;
        assert!(kept(&s).is_empty());
        assert_eq!(v.rows.iter().filter(|r| r.name == "format.ps1").count(), 1);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), HOOKS);

        // A put-back that did not reach the file: still kept, off.
        std::fs::write(&file, &taken).unwrap();
        db.park_hook(&ParkedHook { state: ParkState::Returning, ..one.clone() }).unwrap();
        let v = rows(&s).await;
        assert_eq!(kept(&s)[0].state, ParkState::Parked);
        assert!(row(&v, ToolGroup::Hook, "format.ps1").parked);

        // A change that runs now is left to it.
        db.set_parked_state(&one.id, ParkState::Parking).unwrap();
        let running = Changing::hold(&one.id);
        let v = rows(&s).await;
        assert_eq!(kept(&s)[0].state, ParkState::Parking);
        assert!(v.rows.iter().all(|r| !r.parked), "while it runs the file shows what is there");
        drop(running);
    }

    /// A project's kept hook is every account's, and goes back into its file before the project is
    /// forgotten.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_projects_kept_hook_is_every_accounts_and_goes_back_with_the_project() {
        let s = setup();
        let file = s.project_file("settings.local.json");
        std::fs::write(&file, HOOKS).unwrap();
        let v = rows(&s).await;
        let hook = row(&v, ToolGroup::Hook, "format.ps1");
        set(&s.rt, &by(), &s.profile.id, &hook.id, false, hook.etag.as_deref(), false).await.unwrap();
        let other = Profile { id: ProfileId::new("ef56ab78"), ..s.profile.clone() };
        s.rt.db().unwrap().upsert_profile(&other).unwrap();
        let theirs = view(&s.rt, &other.id).await.unwrap();
        assert!(row(&theirs, ToolGroup::Hook, "format.ps1").parked, "another account sees it off");
        // The account goes; the project's hook stays the project's.
        s.rt.db().unwrap().delete_profile(&s.profile.id).unwrap();
        assert_eq!(s.rt.db().unwrap().parked_hooks(&other.id).unwrap().len(), 1);
        // The project goes: the hook is back in its file first.
        assert!(s.rt.store.delete_project(&s.project.id).is_err(), "not while it keeps one");
        put_back_project(&s.rt, &by(), &s.project).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), HOOKS);
        assert!(s.rt.db().unwrap().parked_hooks(&other.id).unwrap().is_empty());
        s.rt.store.delete_project(&s.project.id).unwrap();
    }

    /// A hook that cannot go back keeps its project.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_hook_that_cannot_go_back_keeps_its_project() {
        let s = setup();
        let file = s.project_file("settings.local.json");
        std::fs::write(&file, HOOKS).unwrap();
        let v = rows(&s).await;
        let hook = row(&v, ToolGroup::Hook, "format.ps1");
        set(&s.rt, &by(), &s.profile.id, &hook.id, false, hook.etag.as_deref(), false).await.unwrap();
        std::fs::write(&file, "{ not json").unwrap();
        let e = put_back_project(&s.rt, &by(), &s.project).unwrap_err();
        assert_eq!(e.code.as_deref(), Some("hookNotBack"));
        assert_eq!(kept(&s).len(), 1);
        assert!(s.rt.store.get_project(&s.project.id).unwrap().is_some());
    }

    /// A project that has no `.claude` yet gets one with the skill.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_skill_is_made_in_a_project_without_a_claude_folder() {
        let s = setup();
        std::fs::remove_dir_all(s.project.path.join(".claude")).unwrap();
        let (place, project) = skill_place(&s.rt, &s.profile, Some(&s.project.id)).unwrap();
        assert!(project.is_some());
        let made = async { skills_admin::create(&place, "release-notes", "Notes").map_err(skill_refused) };
        let expected = Expected::Parts(new_skill_parts(&place, "release-notes"));
        let file = own_change(&s.rt, Some(&s.project.id), expected, made).await.unwrap();
        assert_eq!(file, ["skills", "release-notes", "SKILL.md"]);
        assert!(s.project_file("skills").join("release-notes").join("SKILL.md").is_file());
        let v = rows(&s).await;
        assert!(row(&v, ToolGroup::Skill, "release-notes").on);
    }

    static SEEN: Mutex<Vec<String>> = Mutex::new(Vec::new());

    fn fake_bin(root: &Path, rel: &[&str]) -> Result<(), monolith_workspace::held::HeldError> {
        SEEN.lock().unwrap().push(rel.join("/"));
        std::fs::remove_dir_all(root.join(rel.join("\\"))).unwrap();
        Ok(())
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_skill_switch_writes_its_override_and_remove_takes_its_folder() {
        let s = setup();
        let skill = s.project.path.join(".claude").join("skills").join("deploy");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(skill.join("SKILL.md"), "---\nname: deploy\n---\n").unwrap();
        s.trust();
        let v = rows(&s).await;
        let deploy = row(&v, ToolGroup::Skill, "deploy");
        set(&s.rt, &by(), &s.profile.id, &deploy.id, false, deploy.etag.as_deref(), false).await.unwrap();
        let local = std::fs::read_to_string(s.project_file("settings.local.json")).unwrap();
        assert!(local.contains("\"skillOverrides\"") && local.contains("\"deploy\": \"off\""), "{local}");
        assert!(s.trusted(), "skillOverrides is not part of the trust");
        let v = rows(&s).await;
        let deploy = row(&v, ToolGroup::Skill, "deploy");
        remove(&s.rt, &by(), &s.profile.id, &deploy.id, None, false, &fake_bin).await.unwrap();
        assert_eq!(*SEEN.lock().unwrap(), [".claude/skills/deploy"]);
        assert!(!skill.exists());
        assert!(s.trusted(), "the skill was Monolith's own removal");
    }

    fn no_bin(_: &Path, _: &[&str]) -> Result<(), monolith_workspace::held::HeldError> {
        Ok(())
    }

    #[tokio::test]
    async fn a_row_that_is_gone_is_not_changed() {
        let s = setup();
        let e = set(&s.rt, &by(), &s.profile.id, "skill:user:nothing", false, None, false).await.unwrap_err();
        assert_eq!(e.code.as_deref(), Some("unknownRow"));
        let e = remove(&s.rt, &by(), &s.profile.id, "nothing", None, false, &no_bin).await.unwrap_err();
        assert_eq!(e.code.as_deref(), Some("unknownRow"));
    }

    /// A parked hook's file and kind read back as they were kept.
    #[test]
    fn a_parked_hooks_file_and_kind_read_back() {
        let (p1, a) = (ProjectId::new("p1"), ProfileId::new("ab12cd34"));
        for place in [
            SettingsPlace::User,
            SettingsPlace::Project { project_id: p1.clone() },
            SettingsPlace::Local { project_id: p1.clone() },
        ] {
            assert_eq!(place_of(&parked_of(&place, &a).unwrap()), place);
        }
        assert!(parked_of(&SettingsPlace::Managed { index: 0 }, &a).is_none());
        assert!(parked_of(&SettingsPlace::McpJson { project_id: p1 }, &a).is_none());
        for kind in
            [HookKind::Command, HookKind::Http, HookKind::McpTool, HookKind::Prompt, HookKind::Agent, HookKind::Other]
        {
            assert_eq!(kind_of(kind_word(kind)), kind);
        }
    }
}
