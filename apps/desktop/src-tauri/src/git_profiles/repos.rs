//! The profile of a repository: the commands of the commit button and of a project's settings
//! (docs/design/redesign/git-profiles.md 6.17). Every command opens the repository through the
//! guard, by the id it was registered with; a change is the user's pick.

use std::sync::Arc;

use monolith_adapter_claude::structured::UserAction;
use monolith_core::{AssignmentSource, GitProfileId, IdentityChoice, ProjectId, RepoIdentity};
use monolith_git::identity::branch_of;
use monolith_store::path_key;
use serde::Serialize;
use tauri::State;

use super::assign::own_row;
use super::{GitIdentities, Touched};
use crate::git::registry::{self, GitView, Opened};
use crate::git::views::{RepoId, RepoKind, RepoProblem};
use crate::git::{blocking, in_threads};
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// What a pick did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IdentityChanged {
    pub identity: RepoIdentity,
    /// The listed repositories that changed with it: its worktrees and submodules.
    pub also: Vec<RepoId>,
    /// The keys something else changed: they stay as they are.
    pub kept: Vec<String>,
}

/// A repository of a project with who commits in it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRepo {
    pub id: RepoId,
    pub name: String,
    /// Below the project's folder.
    pub rel: String,
    pub kind: RepoKind,
    pub identity: Option<RepoIdentity>,
    /// Why it cannot be read.
    pub error: Option<CommandError>,
}

/// What a settings problem is for the user.
fn refused(code: &str) -> CommandError {
    let words = match code {
        "configLocked" => "another program is changing the repository's settings",
        "configReadOnly" => "the repository's settings cannot be written",
        "gone" => "the repository is gone",
        _ => "the repository's settings could not be written",
    };
    CommandError::refused(code, words)
}

impl GitIdentities {
    /// Who commits and pushes in an open repository.
    pub fn of(&self, o: &Opened) -> RepoIdentity {
        self.identity(&o.git, &o.checkout, branch_of(&o.checkout.roots).as_deref())
    }

    /// Gives a repository a profile, or takes it out, as the user picked.
    pub(super) fn set(
        &self,
        rt: &Runtime,
        view: &GitView,
        repo: &str,
        choice: &IdentityChoice,
    ) -> Result<IdentityChanged, CommandError> {
        let o = view.open(rt, repo)?;
        let key = path_key(&o.checkout.roots.common_dir);
        let (mut keys, mut kept) = (vec![key.clone()], Vec::new());
        let mut problem = None;
        match choice {
            IdentityChoice::Profile(id) => {
                let act = self.acts()?.into_iter().find(|a| a.profile.id == *id);
                let act = act.ok_or_else(|| CommandError::not_found(format!("no Git profile {id}")))?;
                let row = self.assign(&o.git, &o.checkout, &act, AssignmentSource::User)?;
                problem = row.data.problem;
                keys.extend(self.assign_below(&o.git, &view.ws, &o.checkout, &act));
                self.note_last(id);
            }
            IdentityChoice::Own => {
                // Kept as the user's choice: no commit gives the repository a profile by its e-mail.
                let own = own_row(&o.checkout.roots);
                kept = self.release(&o.git, &own, Some(&own)).map_err(|e| refused(e.code()))?;
                tracing::info!(repo, "a repository has git's own settings");
                let (below, stayed) = self.release_below(&o.git, &key);
                keys.extend(below);
                kept.extend(stayed);
            }
        }
        let touched = Touched::Keys(keys);
        let also = view.checkouts_of(&touched).into_iter().map(|e| e.id.clone()).filter(|id| id != repo).collect();
        self.changed(true, touched);
        if let Some(code) = problem {
            return Err(refused(&code));
        }
        let o = view.open(rt, repo)?;
        Ok(IdentityChanged { identity: self.of(&o), also, kept })
    }

    /// The repositories of a project (its worktrees share theirs) with who commits in them.
    pub(super) fn of_project(
        &self,
        rt: &Arc<Runtime>,
        view: &Arc<GitView>,
        project: &ProjectId,
    ) -> Result<Vec<ProjectRepo>, CommandError> {
        let list = registry::list(rt, view, project, false)?;
        let repos: Vec<_> = list.repos.into_iter().filter(|r| r.kind != RepoKind::Worktree).collect();
        let look = |r: &crate::git::views::RepoView| match &r.problem {
            None => view.open(rt, &r.id).map(|o| self.of(&o)),
            Some(problem) => Err(unreadable(problem)),
        };
        let found = in_threads(&repos, look);
        Ok(repos
            .into_iter()
            .zip(found)
            .map(|(r, found)| {
                let found =
                    found.unwrap_or_else(|| Err(CommandError::refused("failed", "the repository check failed")));
                let (identity, error) = match found {
                    Ok(identity) => (Some(identity), None),
                    Err(e) => (None, Some(e)),
                };
                ProjectRepo { id: r.id, name: r.name, rel: r.rel, kind: r.kind, identity, error }
            })
            .collect())
    }
}

/// Why a listed repository cannot be read.
fn unreadable(problem: &RepoProblem) -> CommandError {
    let (code, words) = match problem {
        RepoProblem::NotTrusted { .. } => ("notTrusted", "the folder belongs to another Windows user".to_string()),
        RepoProblem::Refused { .. } => ("repoRefused", "Monolith does not open this folder".to_string()),
        RepoProblem::Missing => ("gone", "the folder is gone".to_string()),
        RepoProblem::Bare => ("gitFailed", "it is a bare repository without files".to_string()),
        RepoProblem::Broken { code, detail } => (code.as_str(), detail.clone()),
    };
    CommandError::new(CommandErrorKind::Refused, Some(code), words)
}

/// Who commits and pushes in a repository.
#[tauri::command]
#[specta::specta]
pub async fn git_identity(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: RepoId,
) -> Result<RepoIdentity, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || view.open(&rt, &repo).map(|o| rt.git_identities.of(&o))).await
}

/// Gives a repository a profile, or git's own settings back, on the user's pick.
#[tauri::command]
#[specta::specta]
pub async fn git_identity_set(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: RepoId,
    choice: IdentityChoice,
) -> Result<IdentityChanged, CommandError> {
    let by = UserAction::clicked("git_identity_set");
    let (held, view) = (Arc::clone(&rt), Arc::clone(&view));
    let done = blocking(move || held.git_identities.set(&held, &view, &repo, &choice)).await;
    let chats = rt.sessions.all();
    // A chat that is starting lets this wait.
    tauri::async_runtime::spawn(async move {
        for live in chats {
            live.chat.follow_tool_env(&by).await;
        }
    });
    done
}

/// The profile a clone of `url` into the project gets unless the user picks another (git-profiles.md
/// 6.6): Clone's profile button shows it while the address is typed. None without a profile.
#[tauri::command]
#[specta::specta]
pub async fn git_clone_profile(
    rt: State<'_, Arc<Runtime>>,
    project: ProjectId,
    url: String,
) -> Result<Option<GitProfileId>, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || Ok(rt.git_identities.for_clone_of(&project, url.trim()).map(|a| a.profile.id))).await
}

/// Who commits in each repository of a project.
#[tauri::command]
#[specta::specta]
pub async fn git_project_identities(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
) -> Result<Vec<ProjectRepo>, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || rt.git_identities.of_project(&rt, &view, &project)).await
}
