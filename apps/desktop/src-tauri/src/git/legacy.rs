//! The W4-04 view's writes, until the write pipeline replaces them (gt-1b): stage, unstage,
//! commit (and amend), switch branch, create a branch. Each is the user's click (hard
//! constraint 4) and answers with the checkout's fresh state.
//!
//! - A write that may run the repository's hooks needs the folder's Monolith trust and the hooks
//!   the user confirmed by name (`hooks`, from `git_hooks`); with none of its hooks present it
//!   runs at once (hard constraint 10).
//! - Files that hold an AI sign-in, and files in the places the guard denies, are never staged
//!   or committed (hard constraint 2).

use std::collections::BTreeSet;
use std::sync::Arc;

use monolith_adapter_claude::adapter::normalize_cwd;
use monolith_adapter_claude::structured::UserAction;
use monolith_core::{Project, WorktreeId};
use monolith_git::checks::plain_path;
use monolith_git::{GitError, HookConsent, ProcessUse, WriteOp, WriteRun, discover, native_path, path_within};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::read::{detail, stageable};
use super::registry::{GitView, Opened, RepoEntry};
use super::state::Class;
use super::views::{RepoDetail, RepoLevel};
use super::{blocking, git_error, invalid, project_of, protected};
use crate::runtime::{CommandError, Runtime};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GitWrite {
    Stage,
    Unstage,
    Commit,
    Amend,
    Switch,
    BranchCreate,
}

impl GitWrite {
    const ALL: [GitWrite; 6] = [
        GitWrite::Stage,
        GitWrite::Unstage,
        GitWrite::Commit,
        GitWrite::Amend,
        GitWrite::Switch,
        GitWrite::BranchCreate,
    ];

    fn op(self) -> WriteOp {
        match self {
            GitWrite::Stage => WriteOp::Stage,
            GitWrite::Unstage => WriteOp::Unstage,
            GitWrite::Commit => WriteOp::Commit,
            GitWrite::Amend => WriteOp::Amend,
            GitWrite::Switch => WriteOp::Switch,
            GitWrite::BranchCreate => WriteOp::BranchCreate,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHookView {
    pub name: String,
    /// The file git runs (`core.hooksPath` resolved).
    pub path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WriteHooks {
    pub write: GitWrite,
    pub hooks: Vec<GitHookView>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TrustScope {
    /// The project folder's trust covers the repository.
    Project,
    /// A Monolith worktree's own trust.
    Worktree,
    /// Outside the project: no Monolith trust can cover its hooks.
    Outside,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HookPlan {
    pub hooks_dir: String,
    pub trust_scope: TrustScope,
    /// The folder's Monolith trust is recorded for what it runs now.
    pub trusted: bool,
    /// The worktree whose trust applies (`trustScope` worktree).
    pub worktree_id: Option<WorktreeId>,
    pub writes: Vec<WriteHooks>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitDone {
    /// The new HEAD.
    pub commit: String,
    pub detail: RepoDetail,
}

/// Whose trust covers the repository's hooks, and that project.
fn trust_scope(rt: &Runtime, entry: &RepoEntry) -> Result<(TrustScope, Project), CommandError> {
    let mut outside = None;
    for id in entry.projects() {
        let Ok(project) = project_of(rt, &id) else { continue };
        if entry.worktree().is_some() {
            return Ok((TrustScope::Worktree, project));
        }
        let folder = normalize_cwd(&project.path).unwrap_or_else(|_| project.path.clone());
        if path_within(&entry.path, &folder) || path_within(&folder, &entry.path) {
            return Ok((TrustScope::Project, project));
        }
        outside = Some(project);
    }
    outside
        .map(|project| (TrustScope::Outside, project))
        .ok_or_else(|| CommandError::not_found("no project lists this repository"))
}

fn require_trust(rt: &Runtime, entry: &RepoEntry) -> Result<(), CommandError> {
    let (scope, project) = trust_scope(rt, entry)?;
    match scope {
        TrustScope::Project => crate::trust::require_trusted(rt, &project).map(|_| ()),
        TrustScope::Worktree => {
            let id = entry.worktree().ok_or_else(|| CommandError::invalid("no worktree"))?;
            let w = rt.db()?.get_worktree(&id)?.ok_or_else(|| CommandError::not_found(format!("no worktree {id}")))?;
            crate::trust::require_trusted_in(rt, &project, Some(&w)).map(|_| ())
        }
        TrustScope::Outside => Err(CommandError::refused(
            "hooksUntrusted",
            "this folder is outside the project, so Monolith cannot run its git hooks; use your own terminal",
        )),
    }
}

pub(super) fn plan(rt: &Runtime, view: &GitView, repo: &str) -> Result<HookPlan, CommandError> {
    let o = view.open(rt, repo)?;
    let all: Vec<&str> = WriteOp::ALL.iter().flat_map(|op| op.hooks().iter().copied()).collect();
    let (dir, present) = o.git.hooks_present(o.dir(), &all).map_err(git_error)?;
    let writes = GitWrite::ALL
        .into_iter()
        .map(|w| WriteHooks {
            write: w,
            hooks: w
                .op()
                .hooks()
                .iter()
                .filter_map(|name| present.iter().find(|h| h.name == *name))
                .map(|h| GitHookView { name: h.name.clone(), path: h.path.display().to_string() })
                .collect(),
        })
        .collect();
    let (scope, _) = trust_scope(rt, &o.entry)?;
    Ok(HookPlan {
        hooks_dir: dir.display().to_string(),
        trust_scope: scope,
        trusted: scope != TrustScope::Outside && require_trust(rt, &o.entry).is_ok(),
        worktree_id: o.entry.worktree(),
        writes,
    })
}

/// The consent a write runs with: none of its hooks present, or the folder trusted and exactly
/// the present hooks confirmed by the user.
fn gate(rt: &Runtime, o: &Opened, op: WriteOp, confirmed: &[String]) -> Result<HookConsent, CommandError> {
    let (_, present) = o.git.hooks_present(o.dir(), op.hooks()).map_err(git_error)?;
    if present.is_empty() {
        return Ok(HookConsent::none_present());
    }
    require_trust(rt, &o.entry)?;
    let want: BTreeSet<&str> = present.iter().map(|h| h.name.as_str()).collect();
    let got: BTreeSet<&str> = confirmed.iter().map(String::as_str).collect();
    if want != got {
        let names: Vec<&str> = want.into_iter().collect();
        return Err(CommandError::refused(
            "hooksNotConfirmed",
            format!("this runs the repository's hooks ({}); confirm them first", names.join(", ")),
        ));
    }
    Ok(HookConsent::after_trust_and_click())
}

/// One write: opened, held, consented to, run as an operation; then the fresh state.
fn write<T>(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    op: WriteOp,
    hooks: &[String],
    check: impl FnOnce(&Opened) -> Result<(), CommandError>,
    run: impl FnOnce(&Opened, &HookConsent, &WriteRun<'_>) -> Result<T, GitError>,
) -> Result<(T, RepoDetail), CommandError> {
    let o = view.open(rt, repo)?;
    let classes: &[Class] = match op {
        WriteOp::Stage | WriteOp::Unstage | WriteOp::Commit | WriteOp::Amend => &[Class::Index],
        WriteOp::Switch | WriteOp::BranchCreate => &[Class::Index, Class::Refs],
    };
    let busy = rt.git.begin(&o.checkout.roots, classes)?;
    check(&o)?;
    let consent = gate(rt, &o, op, hooks)?;
    let use_ = match op {
        WriteOp::Commit | WriteOp::Amend => ProcessUse::Commit,
        WriteOp::Stage | WriteOp::Unstage | WriteOp::Switch | WriteOp::BranchCreate => ProcessUse::Write,
    };
    let done = rt.git.write(op.code(), repo, (&o.git, &o.checkout.roots), use_, |r| run(&o, &consent, r));
    drop(busy);
    let out = done?;
    rt.git.upkeep_later(&o.git, &o.checkout.roots);
    // A write may have changed what the checkout is.
    let o = view.open(rt, repo)?;
    Ok((out, detail(rt, view, &o, RepoLevel::Full)?))
}

pub(super) fn stage(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    paths: &[String],
    hooks: &[String],
) -> Result<RepoDetail, CommandError> {
    if paths.is_empty() || paths.len() > 10_000 {
        return Err(invalid("between 1 and 10000 files"));
    }
    if paths.iter().any(|p| !plain_path(p)) {
        return Err(invalid("not a file of the repository"));
    }
    if paths.iter().any(|p| protected(p)) {
        return Err(CommandError::refused("protected", "credential files are never staged from here"));
    }
    let check = |o: &Opened| {
        stageable(view, o.dir(), paths)?;
        // A folder would take everything in it along, also what is never staged.
        let folder = |p: &String| {
            let file = o.dir().join(native_path(p));
            file.is_dir() && !discover::has_git(&file)
        };
        if paths.iter().any(folder) { Err(invalid("not a file of the repository")) } else { Ok(()) }
    };
    write(rt, view, repo, WriteOp::Stage, hooks, check, |o, c, r| o.git.stage(o.dir(), paths, c, r)).map(|(_, d)| d)
}

pub(super) fn unstage(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    paths: &[String],
    hooks: &[String],
) -> Result<RepoDetail, CommandError> {
    if paths.is_empty() || paths.iter().any(|p| !plain_path(p)) {
        return Err(invalid("not a file of the repository"));
    }
    let run = |o: &Opened, c: &HookConsent, r: &WriteRun<'_>| o.git.unstage(o.dir(), paths, c, r);
    write(rt, view, repo, WriteOp::Unstage, hooks, |_| Ok(()), run).map(|(_, d)| d)
}

pub(super) fn commit(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    message: &str,
    amend: bool,
    hooks: &[String],
) -> Result<CommitDone, CommandError> {
    let op = if amend { WriteOp::Amend } else { WriteOp::Commit };
    let check = |o: &Opened| {
        // Never a credential file into the repository (hard constraint 2), even one staged
        // elsewhere.
        let status = o.git.status(o.dir()).map_err(git_error)?;
        let below = view.ws.below(o.dir());
        if status.changed.iter().any(|f| !f.code.starts_with('.') && (protected(&f.path) || below.denies(&f.path))) {
            return Err(CommandError::refused(
                "protectedStaged",
                "a credential or protected file is staged; unstage it before committing",
            ));
        }
        Ok(())
    };
    let run = |o: &Opened, c: &HookConsent, r: &WriteRun<'_>| o.git.commit(o.dir(), message, amend, c, r);
    let (commit, detail) = write(rt, view, repo, op, hooks, check, run)?;
    Ok(CommitDone { commit, detail })
}

pub(super) fn switch(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    branch: &str,
    hooks: &[String],
) -> Result<RepoDetail, CommandError> {
    let run = |o: &Opened, c: &HookConsent, r: &WriteRun<'_>| o.git.switch_branch(o.dir(), branch, c, r);
    write(rt, view, repo, WriteOp::Switch, hooks, |_| Ok(()), run).map(|(_, d)| d)
}

pub(super) fn branch_create(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    (name, start): (&str, &str),
    and_switch: bool,
    hooks: &[String],
) -> Result<RepoDetail, CommandError> {
    let run =
        |o: &Opened, c: &HookConsent, r: &WriteRun<'_>| o.git.create_branch(o.dir(), name, start, and_switch, c, r);
    write(rt, view, repo, WriteOp::BranchCreate, hooks, |_| Ok(()), run).map(|(_, d)| d)
}

/// The hooks each write may run here and the folder's trust (reads only). The write commands
/// take back the names the user confirmed.
#[tauri::command]
#[specta::specta]
pub async fn git_hooks(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
) -> Result<HookPlan, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || plan(&rt, &view, &repo)).await
}

/// Stages files (the user's click).
#[tauri::command]
#[specta::specta]
pub async fn git_stage(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    paths: Vec<String>,
    hooks: Vec<String>,
) -> Result<RepoDetail, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || stage(&rt, &view, &repo, &paths, &hooks)).await
}

/// Unstages files (the user's click); the work tree is never touched.
#[tauri::command]
#[specta::specta]
pub async fn git_unstage(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    paths: Vec<String>,
    hooks: Vec<String>,
) -> Result<RepoDetail, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || unstage(&rt, &view, &repo, &paths, &hooks)).await
}

/// Commits the staged changes with the user's message, or amends HEAD (the user's click). The
/// repository's commit hooks run only as `git_hooks` named them and after the folder's trust.
#[tauri::command]
#[specta::specta]
pub async fn git_commit(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    message: String,
    amend: bool,
    hooks: Vec<String>,
) -> Result<CommitDone, CommandError> {
    let by = UserAction::clicked("git_commit");
    let (held, view) = (Arc::clone(&rt), Arc::clone(&view));
    let done = blocking(move || commit(&held, &view, &repo, &message, amend, &hooks)).await;
    // The first commit of a repository may give it the profile its e-mail is of.
    let chats = rt.sessions.all();
    // A chat that is starting lets this wait.
    tauri::async_runtime::spawn(async move {
        for live in chats {
            live.chat.follow_tool_env(&by).await;
        }
    });
    done
}

/// Switches to a local branch (the user's click, after a confirm when the tree is dirty).
#[tauri::command]
#[specta::specta]
pub async fn git_switch(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    branch: String,
    hooks: Vec<String>,
) -> Result<RepoDetail, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || switch(&rt, &view, &repo, &branch, &hooks)).await
}

/// Creates a branch at a commit, and switches to it when asked (the user's click).
#[tauri::command]
#[specta::specta]
pub async fn git_branch_create(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    name: String,
    start: String,
    and_switch: bool,
    hooks: Vec<String>,
) -> Result<RepoDetail, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || branch_create(&rt, &view, &repo, (&name, &start), and_switch, &hooks)).await
}
