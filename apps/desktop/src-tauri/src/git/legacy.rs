//! The W4-04 view's writes, on the engine of `git_op`, until the new Git view (gt-2) takes their
//! place: stage, unstage, commit (and amend), switch branch, create a branch. Each is the user's click (hard
//! constraint 4) and answers with the checkout's fresh state.
//!
//! - A write runs only the repository's programs that were accepted ([`super::programs`]): a
//!   trusted folder's hooks at first sight; a new or changed hook after the folder's trust and the
//!   user's confirm of exactly what it holds (`hooks`: the SHA-256 `git_hooks` showed); what the
//!   settings name is asked about in the new Git view.
//! - Files that hold an AI sign-in, and files in the places the guard denies, are never staged
//!   or committed (hard constraint 2).

use std::collections::{BTreeSet, HashSet};
use std::sync::Arc;

use monolith_adapter_claude::structured::UserAction;
use monolith_core::WorktreeId;
use monolith_git::checks::plain_path;
use monolith_git::commit::NewCommit;
use monolith_git::links::{EntryKind, kind_of};
use monolith_git::programs::{ALL_HOOKS, Act, Program, ProgramKind};
use monolith_git::{GitError, ProcessUse, WriteRun, discover, native_path};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::programs::{self, Scope};
use super::read::{detail, stageable};
use super::registry::{GitView, Opened};
use super::state::{Class, Op};
use super::views::{RepoDetail, RepoLevel};
use super::{blocking, git_error, invalid, protected};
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
    fn code(self) -> &'static str {
        match self {
            GitWrite::Stage => "stage",
            GitWrite::Unstage => "unstage",
            GitWrite::Commit => "commit",
            GitWrite::Amend => "amend",
            GitWrite::Switch => "switch",
            GitWrite::BranchCreate => "branchCreate",
        }
    }

    const ALL: [GitWrite; 6] = [
        GitWrite::Stage,
        GitWrite::Unstage,
        GitWrite::Commit,
        GitWrite::Amend,
        GitWrite::Switch,
        GitWrite::BranchCreate,
    ];
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHookView {
    pub name: String,
    /// The file git runs (`core.hooksPath` resolved).
    pub path: String,
    /// SHA-256 of what it holds: the write confirms exactly this.
    pub sha: String,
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

impl GitWrite {
    fn act(self) -> Act {
        match self {
            GitWrite::Stage | GitWrite::Unstage => Act::Index,
            GitWrite::Commit | GitWrite::Amend => Act::Commit,
            GitWrite::Switch | GitWrite::BranchCreate => Act::Move,
        }
    }
}

fn scope(scope: Scope) -> TrustScope {
    match scope {
        Scope::Project => TrustScope::Project,
        Scope::Worktree => TrustScope::Worktree,
        Scope::Outside => TrustScope::Outside,
    }
}

pub(super) fn plan(rt: &Runtime, view: &GitView, repo: &str) -> Result<HookPlan, CommandError> {
    let o = view.open(rt, repo)?;
    let (covers, _) = programs::covering(rt, &o.entry)?;
    let trusted = programs::require_trust(rt, &o.entry).is_ok();
    let known = programs::accepted(rt, &o.checkout);
    // A trusted project's hooks are accepted at first sight.
    let first_sight = trusted && known.is_empty();
    let folder = o.git.hooks(o.dir(), &[]).map_err(git_error)?.folder;
    let present = o.git.own_hooks(o.dir(), ALL_HOOKS).map_err(git_error)?;
    let unseen: Vec<&Program> = present.iter().filter(|p| !first_sight && !p.accepted(&known)).collect();
    let writes = GitWrite::ALL
        .into_iter()
        .map(|w| WriteHooks {
            write: w,
            hooks: w
                .act()
                .hooks()
                .iter()
                .filter_map(|name| unseen.iter().find(|p| p.name == *name))
                .map(|p| GitHookView { name: p.name.clone(), path: p.detail.clone(), sha: p.sha.clone() })
                .collect(),
        })
        .collect();
    Ok(HookPlan {
        hooks_dir: folder.display().to_string(),
        trust_scope: scope(covers),
        trusted,
        worktree_id: o.entry.worktree(),
        writes,
    })
}

/// A write runs only with the programs it would run accepted: hooks the user confirmed in a
/// trusted folder (by what they hold, as the dialog showed them) are accepted now; one that is
/// new or another one since is not. What the repository's settings name is asked about in the Git
/// view.
fn gate(rt: &Runtime, o: &Opened, act: Act, confirmed: &[String]) -> Result<(), CommandError> {
    let missing = programs::unaccepted(rt, o, act, false)?;
    if missing.is_empty() {
        return Ok(());
    }
    if let Some(config) = missing.iter().find(|p| p.kind == ProgramKind::Config) {
        return Err(CommandError::refused(
            "programsNeeded",
            format!("the repository's settings name {}; allow it in the Git view first", config.name),
        ));
    }
    programs::require_trust(rt, &o.entry)?;
    let got: BTreeSet<&str> = confirmed.iter().map(String::as_str).collect();
    let unseen: BTreeSet<&str> =
        missing.iter().filter(|h| !got.contains(h.sha.as_str())).map(|h| h.name.as_str()).collect();
    if !unseen.is_empty() {
        let names: Vec<&str> = unseen.into_iter().collect();
        return Err(CommandError::refused(
            "hooksNotConfirmed",
            format!("this runs the repository's hooks ({}); confirm them first", names.join(", ")),
        ));
    }
    programs::accept(rt, &o.checkout, &missing)
}

/// One write: opened, held, checked, its programs accepted, run as an operation with what the
/// check found; then the fresh state.
fn write<C, T>(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    w: GitWrite,
    hooks: &[String],
    check: impl FnOnce(&Opened) -> Result<C, CommandError>,
    run: impl FnOnce(&Opened, C, &WriteRun<'_>) -> Result<T, GitError>,
) -> Result<(T, RepoDetail), CommandError> {
    let o = view.open(rt, repo)?;
    let classes: &[Class] = match w {
        GitWrite::Stage | GitWrite::Unstage | GitWrite::Commit | GitWrite::Amend => &[Class::Index],
        GitWrite::Switch | GitWrite::BranchCreate => &[Class::Index, Class::Refs],
    };
    let busy = rt.git.begin(&o.checkout.roots, classes)?;
    let checked = check(&o)?;
    gate(rt, &o, w.act(), hooks)?;
    let use_ = match w {
        GitWrite::Commit | GitWrite::Amend => ProcessUse::Commit,
        GitWrite::Stage | GitWrite::Unstage | GitWrite::Switch | GitWrite::BranchCreate => ProcessUse::Write,
    };
    let own_locks = !matches!(w, GitWrite::Commit | GitWrite::Amend);
    let named = Op { name: w.code(), repo, roots: &o.checkout.roots, own_locks };
    let done = rt.git.write(&o.git, &named, use_, |r| run(&o, checked, r));
    drop(busy);
    let out = done?;
    rt.git.upkeep_later(&o.git, &o.checkout.roots);
    // A write may have changed what the checkout is.
    let o = view.open(rt, repo)?;
    Ok((out, detail(rt, view, &o, RepoLevel::Full)?))
}

/// The files to stage, and those that are gone because a folder took their name.
#[derive(Default)]
struct Staging {
    files: Vec<String>,
    gone: Vec<String>,
}

/// A folder would take everything in it along, also what is never staged: its name stands for a
/// file only where the status lists it (a tracked file that is gone, or a link git takes for
/// itself).
fn staging(o: &Opened, paths: &[String]) -> Result<Staging, CommandError> {
    let file = |p: &String| o.dir().join(native_path(p));
    let folders: HashSet<&String> = paths.iter().filter(|p| file(p).is_dir() && !discover::has_git(&file(p))).collect();
    if folders.is_empty() {
        return Ok(Staging { files: paths.to_vec(), gone: Vec::new() });
    }
    let status = o.git.status(o.dir()).map_err(git_error)?;
    let mut out = Staging::default();
    for p in paths {
        if !folders.contains(p) {
            out.files.push(p.clone());
            continue;
        }
        let change = status.changed.iter().find(|c| c.path == *p);
        let link = kind_of(&file(p)).is_ok_and(|kind| kind == EntryKind::DirLink);
        if link && (change.is_some() || status.untracked.contains(p)) {
            out.files.push(p.clone());
        } else if !link && change.is_some_and(|c| c.code.ends_with(['D', 'T'])) {
            out.gone.push(p.clone());
        } else {
            return Err(invalid("not a file of the repository"));
        }
    }
    Ok(out)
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
        staging(o, paths)
    };
    let run = |o: &Opened, staging: Staging, r: &WriteRun<'_>| {
        if !staging.gone.is_empty() {
            o.git.stage_removed(o.dir(), &staging.gone, r)?;
        }
        if staging.files.is_empty() { Ok(()) } else { o.git.stage(o.dir(), &staging.files, r) }
    };
    write(rt, view, repo, GitWrite::Stage, hooks, check, run).map(|(_, d)| d)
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
    let run = |o: &Opened, (), r: &WriteRun<'_>| o.git.unstage(o.dir(), paths, r);
    write(rt, view, repo, GitWrite::Unstage, hooks, |_| Ok(()), run).map(|(_, d)| d)
}

pub(super) fn commit(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    message: &str,
    amend: bool,
    hooks: &[String],
) -> Result<CommitDone, CommandError> {
    let w = if amend { GitWrite::Amend } else { GitWrite::Commit };
    if message.trim().is_empty() {
        return Err(invalid("a commit needs a message"));
    }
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
    let new = NewCommit { message, amend, skip_hooks: false };
    let run = |o: &Opened, (), r: &WriteRun<'_>| o.git.commit(o.dir(), &new, r);
    let (commit, detail) = write(rt, view, repo, w, hooks, check, run)?;
    Ok(CommitDone { commit, detail })
}

pub(super) fn switch(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    branch: &str,
    hooks: &[String],
) -> Result<RepoDetail, CommandError> {
    let run = |o: &Opened, (), r: &WriteRun<'_>| o.git.switch_branch(o.dir(), branch, r);
    write(rt, view, repo, GitWrite::Switch, hooks, |_| Ok(()), run).map(|(_, d)| d)
}

pub(super) fn branch_create(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    (name, start): (&str, &str),
    and_switch: bool,
    hooks: &[String],
) -> Result<RepoDetail, CommandError> {
    let run = |o: &Opened, (), r: &WriteRun<'_>| match and_switch {
        true => o.git.switch_new(o.dir(), name, start, r),
        false => o.git.branch_at(o.dir(), name, start, r),
    };
    write(rt, view, repo, GitWrite::BranchCreate, hooks, |_| Ok(()), run).map(|(_, d)| d)
}

/// The hooks each write may run here and the folder's trust (reads only). The write commands
/// take back the SHA-256 of each hook the user confirmed, as this showed it.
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
