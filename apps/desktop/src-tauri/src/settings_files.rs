//! Monolith's own edits of Claude Code's settings files (ADR 0032), around the adapter's writer
//! ([`monolith_adapter_claude::settings_edit`]): which file a page means, the checks before one, and
//! what belongs to an edit besides the file.
//!
//! - A page names a file by [`SettingsPlace`], never by a path. The organization's are refused.
//! - A `settings.local.json` that Monolith makes is kept out of Git's lists, as Claude Code does for
//!   the one it makes.
//! - An edit of a project's file that changes what the folder runs would ask for its trust again.
//!   When the folder was trusted exactly as it was and nothing but this edit changed, the record
//!   follows it ([`crate::trust::rebase_after_own_edit`]); in every other case it asks, as always.
//! - [`ToolsChanged`] tells the window's other views; it carries no content.
//!
//! [`edit`] takes the proof of a click ([`UserAction`]), which only a command handler makes.

use std::path::PathBuf;
use std::sync::Arc;

use monolith_adapter_claude::adapter::normalize_cwd;
pub(crate) use monolith_adapter_claude::settings_edit::Known;
use monolith_adapter_claude::settings_edit::{Applied, NO_FILE, SettingsError, SettingsFile, SettingsOp};
use monolith_adapter_claude::structured::UserAction;
use monolith_core::workspace::{RootInfo, RootKind};
use monolith_core::{Profile, ProfileId, Project, ProjectId, SettingsPlace};
use monolith_workspace::Workspace;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_specta::Event as _;

use crate::external;
use crate::ipc::AppState;
use crate::library::account;
use crate::ops::ProfileOp;
use crate::platform;
use crate::runtime::{CommandError, CommandErrorKind, Runtime};
use crate::trust::{OwnEdit, inspect_project, rebase_after_own_edit};
use crate::workspace::{WsScope, build_roots};

/// Emitted (event name `tools-changed`) after Monolith changed a settings file: of an account, and
/// of one project when it was a project's.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct ToolsChanged {
    pub profile_id: ProfileId,
    pub project_id: Option<ProjectId>,
}

impl ToolsChanged {
    pub(crate) fn send(app: &AppHandle, profile_id: &ProfileId, place: &SettingsPlace) {
        let project_id = match place {
            SettingsPlace::Project { project_id }
            | SettingsPlace::Local { project_id }
            | SettingsPlace::McpJson { project_id } => Some(project_id.clone()),
            SettingsPlace::User | SettingsPlace::Managed { .. } => None,
        };
        if let Err(e) = (ToolsChanged { profile_id: profile_id.clone(), project_id }).emit(app) {
            tracing::warn!(error = %e, "cannot send the change of a settings file");
        }
    }
}

/// An error of the writer as a command's: its code, and words without a path.
pub(crate) fn refused(e: SettingsError) -> CommandError {
    let kind = match e {
        SettingsError::NotFound => CommandErrorKind::NotFound,
        _ => CommandErrorKind::Refused,
    };
    CommandError::new(kind, Some(e.code()), e.to_string())
}

/// The file a page means.
struct Target {
    file: SettingsFile,
    /// The project it is of, and its folder as launches use it.
    project: Option<(Project, PathBuf)>,
}

/// Finds it (blocking).
fn target(rt: &Runtime, profile: &Profile, place: &SettingsPlace) -> Result<Target, CommandError> {
    let project = |id: &ProjectId| -> Result<(Project, PathBuf), CommandError> {
        let project = rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))?;
        let folder = normalize_cwd(&project.path).map_err(|_| refused(SettingsError::NotFound))?;
        Ok((project, folder))
    };
    Ok(match place {
        SettingsPlace::User => Target {
            file: rt.adapter.account_settings(profile).ok_or_else(|| refused(SettingsError::NotFound))?,
            project: None,
        },
        SettingsPlace::Project { project_id } => {
            let (project, folder) = project(project_id)?;
            Target { file: SettingsFile::shared(folder.clone()), project: Some((project, folder)) }
        }
        SettingsPlace::Local { project_id } => {
            let (project, folder) = project(project_id)?;
            Target { file: SettingsFile::local(folder.clone()), project: Some((project, folder)) }
        }
        SettingsPlace::Managed { .. } => return Err(refused(SettingsError::Managed)),
        SettingsPlace::McpJson { .. } => return Err(refused(SettingsError::Denied)),
    })
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(CommandError::join)?
}

/// Whether the file is not there yet, as far as the edit knows (for [`Known::Now`] it is looked at;
/// the writer looks again under the file's lock).
async fn is_new(file: &SettingsFile, known: Known<'_>) -> Result<bool, CommandError> {
    match known {
        Known::Etag(etag) => Ok(etag == NO_FILE),
        Known::Now => {
            let file = file.clone();
            blocking(move || file.read().map(|t| t.etag == NO_FILE).map_err(refused)).await
        }
    }
}

/// One edit, the user's click: the account is there, its own setup was asked about, the file is the
/// one that was seen (or, for [`Known::Now`], whatever it is when the edit's turn comes); then the
/// file, Git's exclude line and the trust record.
pub(crate) async fn edit(
    rt: &Arc<Runtime>,
    by: &UserAction,
    profile_id: &ProfileId,
    place: &SettingsPlace,
    known: Known<'_>,
    op: SettingsOp,
    own_setup_confirmed: bool,
) -> Result<Applied, CommandError> {
    rt.check_cdp()?;
    let of_account = *place == SettingsPlace::User;
    let (profile, target) = {
        let (rt, id, place) = (Arc::clone(rt), profile_id.clone(), place.clone());
        blocking(move || {
            let profile = account(&rt, &id)?;
            let target = target(&rt, &profile, &place)?;
            Ok((profile, target))
        })
        .await?
    };
    // Its folder must not go meanwhile.
    let _op = if of_account { Some(rt.profile_ops.begin(profile_id, ProfileOp::Library)?) } else { None };
    // A file that comes or goes is part of what the folder is trusted for.
    let comes = match &target.project {
        Some(_) if !op.touches_trust() => is_new(&target.file, known).await?,
        _ => false,
    };
    let trusted = match &target.project {
        Some((project, _)) if op.touches_trust() || comes => {
            let project = project.clone();
            Some(blocking(move || Ok((inspect_project(&project)?, project))).await?)
        }
        _ => None,
    };
    let applied = rt
        .adapter
        .settings_apply(by, &profile, target.file.clone(), known, op, own_setup_confirmed)
        .await
        .map_err(refused)?;
    if applied.created
        && target.file.is_local()
        && let Some((_, folder)) = target.project.clone()
    {
        let rt = Arc::clone(rt);
        let _ = blocking(move || {
            keep_out_of_git(&rt, &folder);
            Ok(())
        })
        .await;
    }
    if let Some((before, project)) = trusted
        && let Some(source) = target.file.trust_source()
    {
        let (rt, was, now) = (Arc::clone(rt), applied.before.clone(), applied.after.clone());
        let created = applied.created;
        let rebased = blocking(move || {
            let own = OwnEdit::Settings { source, before: (!created).then_some(was.as_str()), after: &now };
            rebase_after_own_edit(&rt, &project, &before, &own)
        })
        .await;
        if let Err(e) = rebased {
            // The folder asks again: nothing is lost.
            tracing::info!(code = e.code.as_deref().unwrap_or(""), "the trust record did not follow an edit");
        }
    }
    Ok(applied)
}

/// What one of Monolith's own changes of a project's files may change of its trust report.
pub(crate) enum Expected {
    /// The top-level `keys` of one of its settings files (a plugin's switch, install, update or
    /// removal by the CLI): the file is read before and after, and anything else in it that is not
    /// as it was is not the change.
    Settings { file: SettingsFile, keys: &'static [&'static str] },
    /// The places of the report that the change is ([`OwnEdit::Parts`]).
    Parts(Vec<monolith_adapter_claude::trust::PartPath>),
}

/// The report's places of one of the project folder's own skills or commands, and of `.mcp.json`'s
/// server `name` (the folder's layer is the first).
pub(crate) fn layer_part(kind: &str, name: &str) -> Vec<String> {
    vec!["layers".into(), "0".into(), kind.into(), name.into()]
}

/// Runs one of Monolith's own changes of a project's files, on the user's click (a CLI command of
/// Tools, a skill made, copied or removed): when the folder was trusted exactly as it was and the
/// change is all that differs after it, the trust record follows ([`rebase_after_own_edit`]).
/// Without a project, or when the change failed, only `run` runs.
pub(crate) async fn own_change<T>(
    rt: &Arc<Runtime>,
    project: Option<&ProjectId>,
    expected: Expected,
    run: impl std::future::Future<Output = Result<T, CommandError>>,
) -> Result<T, CommandError> {
    let Some(id) = project else { return run.await };
    let text = |file: &SettingsFile| file.read().ok().filter(|t| t.etag != NO_FILE).map(|t| t.text);
    let before = {
        let (rt, id) = (Arc::clone(rt), id.clone());
        let file = match &expected {
            Expected::Settings { file, .. } => Some(file.clone()),
            Expected::Parts(_) => None,
        };
        blocking(move || {
            let project =
                rt.db()?.get_project(&id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))?;
            let report = inspect_project(&project)?;
            Ok((project, report, file.as_ref().and_then(text)))
        })
        .await
    };
    let done = run.await?;
    let Ok((project, report, was)) = before else { return Ok(done) };
    let rt = Arc::clone(rt);
    let rebased = blocking(move || match &expected {
        Expected::Settings { file, keys } => {
            let Some(source) = file.trust_source() else { return Ok(false) };
            let Some(now) = text(file) else { return Ok(false) };
            if !same_but(was.as_deref(), &now, keys) {
                return Ok(false);
            }
            let own = OwnEdit::Settings { source, before: was.as_deref(), after: &now };
            rebase_after_own_edit(&rt, &project, &report, &own)
        }
        Expected::Parts(paths) => rebase_after_own_edit(&rt, &project, &report, &OwnEdit::Parts(paths)),
    })
    .await;
    if let Err(e) = rebased {
        tracing::info!(code = e.code.as_deref().unwrap_or(""), "the trust record did not follow a change");
    }
    Ok(done)
}

/// Whether two texts of a settings file (`None`: there was none) are the same object but for `keys`.
fn same_but(was: Option<&str>, now: &str, keys: &[&str]) -> bool {
    let object = |text: &str| -> Option<serde_json::Map<String, serde_json::Value>> {
        let mut map = serde_json::from_str::<serde_json::Value>(text.trim_start_matches('\u{feff}')).ok()?;
        let map = map.as_object_mut()?;
        for key in keys {
            map.remove(*key);
        }
        Some(std::mem::take(map))
    };
    let was = match was {
        Some(text) => object(text),
        None => Some(serde_json::Map::new()),
    };
    was.is_some() && was == object(now)
}

/// The settings file of a project's own user is not one for the repository (blocking).
fn keep_out_of_git(rt: &Runtime, folder: &std::path::Path) {
    let done = rt.git.git(rt).and_then(|git| {
        git.exclude_new_file(folder, ".claude/settings.local.json")
            .map_err(|e| CommandError::refused(e.code(), "git did not answer"))
    });
    if let Err(e) = done {
        tracing::info!(code = e.code.as_deref().unwrap_or(""), "a new settings file was not excluded");
    }
}

/// Where a settings file is shown.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShownFile {
    pub root: RootInfo,
    /// The file in it.
    pub path: String,
}

/// A settings file, on the user's click: a project's is where the editor opens it, the account's is
/// shown in Explorer (nothing is returned). The organization's are refused (`managed`).
#[tauri::command]
#[specta::specta]
pub async fn tools_show_file(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    profile_id: ProfileId,
    file: SettingsPlace,
) -> Result<Option<ShownFile>, CommandError> {
    show(&rt, &ws, &state.paths, &profile_id, file).await
}

/// Where a settings file is shown (`tools_show_file`): a project's (its `.mcp.json` too) where the
/// editor opens it, the account's in Explorer.
pub(crate) async fn show(
    rt: &Arc<Runtime>,
    ws: &Arc<Workspace>,
    paths: &monolith_core::Paths,
    profile_id: &ProfileId,
    file: SettingsPlace,
) -> Result<Option<ShownFile>, CommandError> {
    let (rt, ws, paths, profile_id) = (Arc::clone(rt), Arc::clone(ws), paths.clone(), profile_id.clone());
    blocking(move || {
        let profile = account(&rt, &profile_id)?;
        let (project_id, rel) = match &file {
            SettingsPlace::McpJson { project_id } => (project_id.clone(), ".mcp.json".to_string()),
            _ => {
                let Target { file, project } = target(&rt, &profile, &file)?;
                let Some((project, _)) = project else {
                    reveal(&file)?;
                    return Ok(None);
                };
                (project.id, file.rel_path())
            }
        };
        let roots = build_roots(&rt, &ws, &paths, &WsScope::Project(project_id))?;
        let root =
            roots.into_iter().find(|r| r.kind == RootKind::Project).ok_or_else(|| refused(SettingsError::Denied))?;
        Ok(Some(ShownFile { root, path: rel }))
    })
    .await
}

/// Shows the file in its folder, or the folder when the file is gone.
fn reveal(file: &SettingsFile) -> Result<(), CommandError> {
    let path = file.path();
    let shown = if path.is_file() {
        external::platform::show_in_explorer(&path)
    } else {
        path.parent().map_or(Ok(()), platform::open_folder)
    };
    shown.map_err(|e| {
        tracing::warn!(error = %e, "cannot show a settings file");
        CommandError::new(CommandErrorKind::Platform, Some("notShown"), "the folder could not be opened")
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use monolith_core::{Paths, ProviderId, RuleBehavior, Timestamp};

    use super::*;
    use crate::store::StoreHandle;
    use crate::trust;

    pub(crate) const ACCOUNT: &str = "ab12cd34";

    pub(crate) struct Setup {
        pub _tmp: tempfile::TempDir,
        pub rt: Arc<Runtime>,
        pub profile: Profile,
        pub project: Project,
    }

    impl Setup {
        pub(crate) fn account_file(&self) -> PathBuf {
            self.profile.home_dir.clone().unwrap().join("settings.json")
        }

        pub(crate) fn project_file(&self, name: &str) -> PathBuf {
            self.project.path.join(".claude").join(name)
        }

        pub(crate) fn place(&self, name: &str) -> SettingsPlace {
            let project_id = self.project.id.clone();
            match name {
                "settings.json" => SettingsPlace::Project { project_id },
                "settings.local.json" => SettingsPlace::Local { project_id },
                _ => SettingsPlace::User,
            }
        }

        pub(crate) fn etag(&self, place: &SettingsPlace) -> String {
            target(&self.rt, &self.profile, place).unwrap().file.read().unwrap().etag
        }

        async fn edit(&self, name: &str, op: SettingsOp) -> Result<Applied, CommandError> {
            let place = self.place(name);
            let etag = self.etag(&place);
            let by = UserAction::clicked("test");
            edit(&self.rt, &by, &self.profile.id, &place, Known::Etag(&etag), op, false).await
        }

        pub(crate) fn trust(&self) {
            let status = trust::status_of(&self.rt, &self.project.id, None, None).unwrap();
            trust::accept(&self.rt, &self.project.id, &status.fingerprint, None, None).unwrap();
        }

        pub(crate) fn trusted(&self) -> bool {
            trust::require_trusted(&self.rt, &self.project).is_ok()
        }
    }

    pub(crate) fn setup() -> Setup {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(StoreHandle::sqlite_in_memory().unwrap()));
        let config = tmp.path().join("config");
        let folder = tmp.path().join("atlas");
        std::fs::create_dir_all(&config).unwrap();
        std::fs::create_dir_all(folder.join(".claude")).unwrap();
        std::fs::create_dir_all(folder.join(".git")).unwrap();
        let profile = Profile {
            id: ProfileId::new(ACCOUNT),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#abc".into(),
            home_dir: Some(config),
            env_allowlist: vec![],
            identity_pin: None,
            created_at: Timestamp(1),
        };
        let project = Project { id: ProjectId::new("p1"), name: "atlas".into(), path: folder, repo: None };
        {
            let db = rt.db().unwrap();
            db.upsert_profile(&profile).unwrap();
            db.upsert_project(&project).unwrap();
        }
        Setup { _tmp: tmp, rt, profile, project }
    }

    const HOOKS: &str = r#"{
  "permissions": { "allow": ["Bash(ls)"] },
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "node a.js" }] }]
  }
}"#;

    fn take() -> SettingsOp {
        let handler = serde_json::json!({ "type": "command", "command": "node a.js" });
        SettingsOp::TakeHook {
            hook: monolith_adapter_claude::settings_edit::HookRef {
                event: "Stop".into(),
                group: 0,
                handler: 0,
                digest: monolith_adapter_claude::settings_edit::hook_digest(&handler),
            },
        }
    }

    fn disable(name: &str) -> SettingsOp {
        SettingsOp::DisableProjectServer { name: name.into(), off: true }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_rule_removed_never_asks_for_trust_again() {
        let s = setup();
        std::fs::write(s.project_file("settings.json"), HOOKS).unwrap();
        s.trust();
        let op = SettingsOp::RemoveRule { list: RuleBehavior::Allow, index: 0, raw: "Bash(ls)".into() };
        let done = s.edit("settings.json", op).await.unwrap();
        assert!(s.trusted());
        s.edit("settings.json", done.undo.unwrap()).await.unwrap();
        assert!(s.trusted());
        assert_eq!(std::fs::read_to_string(s.project_file("settings.json")).unwrap(), HOOKS);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn trust_follows_an_edit_that_is_the_only_change() {
        let s = setup();
        std::fs::write(s.project_file("settings.json"), HOOKS).unwrap();
        s.trust();
        let at = trust::status_of(&s.rt, &s.project.id, None, None).unwrap().accepted_at;
        let done = s.edit("settings.json", take()).await.unwrap();
        assert!(s.trusted(), "its own hook");
        s.edit("settings.json", done.undo.unwrap()).await.unwrap();
        assert!(s.trusted());
        // A file it makes, and a key in it.
        s.edit("settings.local.json", disable("tracker")).await.unwrap();
        assert!(s.trusted());
        let after = trust::status_of(&s.rt, &s.project.id, None, None).unwrap().accepted_at;
        assert_eq!(after, at, "the user trusted it then, not now");
        // What comes from elsewhere asks.
        std::fs::write(s.project.path.join(".mcp.json"), r#"{ "mcpServers": { "x": { "command": "x" } } }"#).unwrap();
        assert!(!s.trusted());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn trust_does_not_follow_a_change_beside_it() {
        let s = setup();
        std::fs::write(s.project_file("settings.json"), HOOKS).unwrap();
        s.trust();
        // Not trusted as it is now: the edit does not make it so.
        std::fs::write(s.project.path.join(".mcp.json"), r#"{ "mcpServers": { "x": { "command": "x" } } }"#).unwrap();
        s.edit("settings.json", take()).await.unwrap();
        assert!(!s.trusted());

        // Trusted, and something else changes while the edit runs: another file, or the same one.
        let local = s.project_file("settings.local.json");
        let source = r".claude\settings.local.json";
        let (was, now) = (r#"{ "env": { "A": "1" } }"#, r#"{ "env": { "A": "1" }, "hooks": { "Stop": [] } }"#);
        let own = OwnEdit::Settings { source, before: Some(was), after: now };
        let run = |disk: &str, beside: Option<&str>| {
            std::fs::write(&local, was).unwrap();
            s.trust();
            let before = inspect_project(&s.project).unwrap();
            std::fs::write(&local, disk).unwrap();
            if let Some(text) = beside {
                std::fs::write(s.project.path.join("CLAUDE.md"), text).unwrap();
            }
            let followed = rebase_after_own_edit(&s.rt, &s.project, &before, &own).unwrap();
            assert_eq!(followed, s.trusted());
            followed
        };
        assert!(run(now, None));
        assert!(!run(now, Some("x")), "a file beside it");
        assert!(!run(&now.replace("\"1\"", "\"2\""), None), "a value in the same file");
        assert!(!run("{}", None), "the file was written again");
        // What the writer read was not what was looked at before.
        std::fs::write(&local, r#"{ "env": { "A": "0" } }"#).unwrap();
        s.trust();
        let before = inspect_project(&s.project).unwrap();
        std::fs::write(&local, now).unwrap();
        assert!(!rebase_after_own_edit(&s.rt, &s.project, &before, &own).unwrap());
        assert!(!s.trusted());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn without_a_record_no_edit_makes_one() {
        let s = setup();
        std::fs::write(s.project_file("settings.json"), HOOKS).unwrap();
        s.edit("settings.json", take()).await.unwrap();
        assert!(!s.trusted());
        assert_eq!(trust::status_of(&s.rt, &s.project.id, None, None).unwrap().accepted_at, None);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn the_file_a_page_means_is_found_or_refused() {
        let s = setup();
        std::fs::write(s.account_file(), r#"{ "permissions": { "deny": ["Read(./.env)"] } }"#).unwrap();
        let op = || SettingsOp::RemoveRule { list: RuleBehavior::Deny, index: 0, raw: "Read(./.env)".into() };
        let run = |place: SettingsPlace, profile: &'static str| {
            let rt = Arc::clone(&s.rt);
            async move {
                let by = UserAction::clicked("test");
                edit(&rt, &by, &ProfileId::new(profile), &place, Known::Now, op(), false).await.map_err(|e| e.code)
            }
        };
        let code = |c: &str| Some(Some(c.to_string()));
        assert_eq!(run(SettingsPlace::Managed { index: 0 }, ACCOUNT).await.err(), code("managed"));
        assert_eq!(run(SettingsPlace::Local { project_id: ProjectId::new("no") }, ACCOUNT).await.err(), Some(None));
        assert_eq!(run(SettingsPlace::User, "zz99zz99").await.err(), Some(None), "no such account");
        assert!(run(SettingsPlace::User, ACCOUNT).await.is_ok());
        assert_eq!(run(SettingsPlace::User, ACCOUNT).await.err(), code("notFound"), "it is gone by now");
        // The project's folder is gone.
        std::fs::remove_dir_all(&s.project.path).unwrap();
        assert_eq!(run(s.place("settings.json"), ACCOUNT).await.err(), code("notFound"));
        // While the account signs in, its file is left alone.
        let _sign_in = s.rt.profile_ops.begin(&s.profile.id, ProfileOp::SignIn).unwrap();
        assert_eq!(run(SettingsPlace::User, ACCOUNT).await.err(), code("signInRunning"));
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_local_file_it_makes_is_kept_out_of_git() {
        let s = setup();
        let mut env: Vec<(String, String)> =
            std::env::vars().filter(|(k, _)| !k.to_ascii_uppercase().starts_with("GIT_")).collect();
        env.push(("GIT_CONFIG_GLOBAL".into(), s.project.path.join("none").display().to_string()));
        env.push(("GIT_CONFIG_NOSYSTEM".into(), "1".into()));
        let Ok(git) = monolith_git::Git::discover(env) else { return };
        std::fs::remove_dir_all(s.project.path.join(".git")).unwrap();
        for args in [&["init", "-q"][..], &["config", "core.excludesFile", "no-such-file"]] {
            let done = std::process::Command::new(git.exe()).args(args).current_dir(&s.project.path).output().unwrap();
            assert!(done.status.success(), "{done:?}");
        }
        s.rt.git.set_git(git);
        s.edit("settings.local.json", disable("tracker")).await.unwrap();
        let exclude = s.project.path.join(".git").join("info").join("exclude");
        assert!(std::fs::read_to_string(exclude).unwrap().ends_with(
            "
/.claude/settings.local.json
"
        ));
    }
}
