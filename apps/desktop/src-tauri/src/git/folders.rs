//! A project's folder: making it a repository, and trusting one of another Windows user.
//! Each change is the user's click.
//!
//! Trust is Monolith's own: git's suggestion for `safe.directory` goes onto the command line of
//! Monolith's git for that folder. The user's global settings are never written, and the git of
//! an agent or a terminal still refuses.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use monolith_adapter_claude::adapter::normalize_cwd;
use monolith_adapter_claude::session::now;
use monolith_adapter_claude::structured::UserAction;
use monolith_core::{Project, ProjectId};
use monolith_git::{Git, Probe, ProcessIdentity, RepoRoots, path_within, same_path};
use monolith_store::{GitFolder, GitFolderOptions, path_key};
use tauri::State;

use super::registry::{self, Access, GitView, access};
use super::state::{Class, Op};
use super::views::{FirstBranch, RepoList, RepoProblem};
use super::{blocking, git_error, invalid, project_of};
use crate::runtime::{CommandError, Runtime};

pub(super) fn folder_of(view: &GitView, project: &Project) -> Result<PathBuf, CommandError> {
    let folder =
        normalize_cwd(&project.path).map_err(|_| CommandError::refused("gone", "the project folder does not exist"))?;
    if view.ws.folder_refusal(&folder).is_some() {
        return Err(CommandError::refused("repoRefused", "Monolith does not open this folder"));
    }
    Ok(folder)
}

/// The branch a new repository in the project's folder starts on, unless the user names another.
pub(super) fn first_branch(rt: &Arc<Runtime>, view: &GitView, id: &ProjectId) -> Result<FirstBranch, CommandError> {
    let project = project_of(rt, id)?;
    let folder = folder_of(view, &project)?;
    let git = rt.git.git(rt)?;
    Ok(match git.default_branch_setting(&folder).map_err(git_error)? {
        Some(name) => FirstBranch { name, configured: true },
        None => FirstBranch { name: git.first_branch(&folder).map_err(git_error)?, configured: false },
    })
}

/// `branch`: the first branch's name; without one the user's (`init.defaultBranch`), else `main`.
pub(super) fn init(
    rt: &Arc<Runtime>,
    view: &Arc<GitView>,
    id: &ProjectId,
    branch: Option<&str>,
) -> Result<RepoList, CommandError> {
    let project = project_of(rt, id)?;
    crate::workspace::refresh_rules(rt, &view.ws, &rt.adapter.config().paths)?;
    let folder = folder_of(view, &project)?;
    let git = rt.git.git(rt)?;
    match access(&git, &view.ws, &folder).map_err(git_error)? {
        Access::Not(Probe::None) => {}
        Access::Open(_) | Access::Not(Probe::Bare) => {
            return Err(invalid("this folder is in a repository already"));
        }
        // Whatever is there keeps its state: the list says what it is.
        _ => return Err(invalid("there is something git cannot read in this folder")),
    }
    if let Some(name) = branch
        && !git.valid_branch_name(&folder, name).map_err(git_error)?
    {
        return Err(invalid("not a valid branch name"));
    }
    // Nobody has an identity in a repository that is not there yet.
    let dot_git = folder.join(".git");
    let roots = RepoRoots { top_level: folder.clone(), git_dir: dot_git.clone(), common_dir: dot_git };
    let held = rt.git.begin(&roots, &[Class::Index, Class::Refs])?;
    let op = Op { name: "init", repo: "", roots: &roots, own_locks: false };
    rt.git.write_as(&git, &op, &ProcessIdentity::none(), |run| git.init(&folder, branch, run))?;
    drop(held);
    rt.git_identities.new_repo(&git, id, &folder);
    registry::scan_now(rt, view, id)
}

/// The folders git refused because of their owner: of a project as last listed, and those a
/// file was looked for in.
fn refused_folders(view: &GitView, project: &Project) -> Vec<PathBuf> {
    let mut out = vec![project.path.clone()];
    let listed = view.known(&project.id).map(|l| l.repos).unwrap_or_default();
    for r in listed {
        if matches!(r.problem, Some(RepoProblem::NotTrusted { .. })) {
            out.push(PathBuf::from(r.path));
        }
    }
    out.extend(view.foreign());
    out
}

/// What git says now of a folder it refused: the folder it names, and its suggestion.
fn refusal_of(git: &Git, dir: &Path) -> Result<Option<(PathBuf, String)>, CommandError> {
    Ok(match git.probe(dir).map_err(git_error)? {
        Probe::NotTrusted { path, value } => Some((path, value)),
        _ => None,
    })
}

pub(super) fn trust(
    rt: &Arc<Runtime>,
    view: &Arc<GitView>,
    id: &ProjectId,
    path: &str,
) -> Result<RepoList, CommandError> {
    let project = project_of(rt, id)?;
    crate::workspace::refresh_rules(rt, &view.ws, &rt.adapter.config().paths)?;
    let git = rt.git.git(rt)?;
    let asked = PathBuf::from(path);
    for dir in refused_folders(view, &project) {
        if view.ws.folder_refusal(&dir).is_some() {
            continue;
        }
        // Only what git itself refuses, and names, right now.
        let Some((named, value)) = refusal_of(&git, &dir)? else { continue };
        if !same_path(&named, &asked) && !same_path(&dir, &asked) {
            continue;
        }
        let key = path_key(&named);
        let mut row = rt.store.git_folder(&key)?.unwrap_or_else(|| GitFolder::new(key, named.clone(), now()));
        row.safe = Some(value);
        row.seen_at = now();
        rt.store.put_git_folder(&row)?;
        rt.git.reload_rules(rt);
        tracing::info!(op = "trustFolder", "git operation");
        return registry::scan_now(rt, view, id);
    }
    Err(CommandError::refused("gone", "git does not refuse this folder any more"))
}

/// The trusted folders around and in a project's folder, and those near no project (a chat's
/// added folder): they can be taken back from any.
pub(super) fn trusted(rt: &Runtime, project: &Project) -> Result<Vec<GitFolder>, CommandError> {
    let near = |p: &Path, of: &Project| path_within(p, &of.path) || path_within(&of.path, p);
    let projects = rt.store.list_projects()?;
    let own = |f: &GitFolder| near(&f.path, project) || !projects.iter().any(|p| near(&f.path, p));
    Ok(rt.store.git_folders()?.into_iter().filter(|f| f.safe.is_some() && own(f)).collect())
}

pub(super) fn untrust(
    rt: &Arc<Runtime>,
    view: &Arc<GitView>,
    id: &ProjectId,
    path: &str,
) -> Result<RepoList, CommandError> {
    let project = project_of(rt, id)?;
    let asked = PathBuf::from(path);
    let Some(mut row) = trusted(rt, &project)?.into_iter().find(|f| same_path(&f.path, &asked)) else {
        return Err(CommandError::refused("gone", "this folder is not trusted any more"));
    };
    row.safe = None;
    if row.programs.is_none() && row.options == GitFolderOptions::default() && row.fetched_at.is_none() {
        rt.store.delete_git_folder(&row.key)?;
    } else {
        rt.store.put_git_folder(&row)?;
    }
    rt.git.reload_rules(rt);
    tracing::info!(op = "untrustFolder", "git operation");
    registry::scan_now(rt, view, id)
}

/// The branch a new repository in the project's folder would start on.
#[tauri::command]
#[specta::specta]
pub async fn git_first_branch(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
) -> Result<FirstBranch, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || first_branch(&rt, &view, &project)).await
}

/// Makes the project's folder a repository, on the user's click; `branch`: its first branch, else
/// the user's.
#[tauri::command]
#[specta::specta]
pub async fn git_init(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
    branch: Option<String>,
) -> Result<RepoList, CommandError> {
    let by = UserAction::clicked("git_init");
    let (held, view) = (Arc::clone(&rt), Arc::clone(&view));
    let done = blocking(move || init(&held, &view, &project, branch.as_deref())).await;
    // A new repository has its Git profile at once.
    let chats = rt.sessions.all();
    // A chat that is starting lets this wait.
    tauri::async_runtime::spawn(async move {
        for live in chats {
            live.chat.follow_tool_env(&by).await;
        }
    });
    done
}

/// Lets Monolith's git work in a folder of another Windows user, on the user's click. Only a
/// folder git refuses for that reason right now.
#[tauri::command]
#[specta::specta]
pub async fn git_trust_folder(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
    path: String,
) -> Result<RepoList, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || trust(&rt, &view, &project, &path)).await
}

/// Takes that back, on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_untrust_folder(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
    path: String,
) -> Result<RepoList, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || untrust(&rt, &view, &project, &path)).await
}

/// The folders of other Windows users that are trusted in a project.
#[tauri::command]
#[specta::specta]
pub async fn git_trusted_folders(rt: State<'_, Arc<Runtime>>, project: ProjectId) -> Result<Vec<String>, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let row = project_of(&rt, &project)?;
        Ok(trusted(&rt, &row)?.into_iter().map(|f| f.path.display().to_string()).collect())
    })
    .await
}
