//! The Git view's commands (W4-04; docs/design/ide-layout.md §6; ide-program.md W4-04): the
//! project's repositories in the context panel and each repository's full view as a tab.
//!
//! - **Repositories come from the store, never from a path the webview names.**
//!   `git_repos` finds a project's repositories (the one its folder is in, nested ones and
//!   submodules up to four levels down, and every repository's worktrees, the Dardanus ones
//!   with their chats) and registers each under an id for this run. Every other command
//!   takes that id.
//! - **Reads** (`git_status`, `git_log`, `git_commit_details`, `git_diff`, `git_hooks`) run
//!   the user's `git.exe` without refreshing the index, without external diff or textconv
//!   programs, and never over the network. Ahead and behind come from local tracking refs.
//! - **Writes** run only on the user's click (hard constraint 4): stage, unstage, commit
//!   (and amend), switch branch, create a branch. Never fetch, pull or push (hard
//!   constraint 12). A write that may run the repository's hooks needs the folder's
//!   Dardanus trust and the hooks the user confirmed by name (`hooks`, from `git_hooks`);
//!   with none of its hooks present it runs at once (hard constraint 10).
//! - **The workspace guard decides** (SEC-01, ADR 0012): a repository is listed, and answers
//!   by its id, only while the guard would let Dardanus show its folder, the work tree git
//!   uses for it and the git folders its state comes from (a worktree's main repository, a
//!   `.git` file's target). A project folder the guard refuses lists nothing, and the list
//!   says why. Every command asks again.
//! - **Credential files** (`.credentials.json`, `.claude.json`, …) and files in the places
//!   the guard denies are never diffed, staged or committed from here (hard constraint 2);
//!   their names may show in a list.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use dardanus_adapter_claude::adapter::normalize_cwd;
use dardanus_core::workspace::RootRefusal;
use dardanus_core::{Project, ProjectId, SessionId, WorktreeId};
use dardanus_git::discover::{self, FoundKind};
use dardanus_git::history::{is_commit_id, plain_path};
use dardanus_git::{BranchHeader, Git, GitError, HookConsent, LogScope, RefKind, RepoRoots, Status, WriteOp};
use dardanus_workspace::Workspace;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::runtime::{CommandError, Runtime};

/// Repositories one list shows (ide-layout.md §6.1); the rest are counted.
pub const MAX_REPOS: usize = 32;
/// Files of one repository's status handed to the UI.
pub const MAX_STATUS_FILES: usize = 5000;
/// Commits one log read may ask for.
pub const MAX_LOG: u32 = 200_000;
/// Untracked text shown as a diff.
const MAX_UNTRACKED: u64 = 1 << 20;
/// Status reads running at once while a list is built.
const STATUS_THREADS: usize = 4;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// A registered repository.
#[derive(Clone, Debug)]
struct RepoEntry {
    path: PathBuf,
    project: ProjectId,
    /// A Dardanus worktree's own row (its trust is its own).
    worktree: Option<WorktreeId>,
    /// Listed repositories inside this one (relative, `/`): git shows each as an untracked
    /// folder, which the list leaves out (they have their own rows).
    inner: Vec<String>,
}

/// The repositories registered this run and the writes in flight.
pub struct GitView {
    ws: Arc<Workspace>,
    repos: Mutex<HashMap<String, RepoEntry>>,
    busy: Mutex<HashSet<String>>,
}

struct Busy<'a> {
    view: &'a GitView,
    key: String,
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        lock(&self.view.busy).remove(&self.key);
    }
}

/// What the workspace guard says of a repository.
enum Access {
    Open(RepoRoots),
    /// Refused; with the work tree's folder when git named it.
    Refused(RootRefusal, Option<PathBuf>),
    /// Git finds no repository with a work tree there.
    NoRepository,
}

/// Whether Dardanus may work in the repository at `dir`: the guard allows the folder, and
/// the work tree and git folders git resolves for it. They differ for a worktree, a
/// submodule, a `.git` file and `core.worktree`, so the folder alone proves nothing.
fn access(git: &Git, ws: &Workspace, dir: &Path) -> Result<Access, GitError> {
    if let Some(reason) = ws.folder_refusal(dir) {
        return Ok(Access::Refused(reason, None));
    }
    let Some(roots) = git.repo_roots(dir)? else { return Ok(Access::NoRepository) };
    let refused = [&roots.top_level, &roots.git_dir, &roots.common_dir].into_iter().find_map(|p| ws.folder_refusal(p));
    Ok(match refused {
        Some(reason) => Access::Refused(reason, Some(roots.top_level)),
        None => Access::Open(roots),
    })
}

impl GitView {
    pub fn new(ws: Arc<Workspace>) -> GitView {
        GitView { ws, repos: Mutex::default(), busy: Mutex::default() }
    }

    /// The listed repository, while the guard lets Dardanus work in it.
    fn open(&self, rt: &Runtime, id: &str) -> Result<(RepoEntry, Arc<Git>), CommandError> {
        let entry = self.entry(id)?;
        let git = rt.worktrees.git(rt)?;
        match access(&git, &self.ws, &entry.path).map_err(git_error)? {
            Access::Open(_) => Ok((entry, git)),
            Access::Refused(..) => {
                lock(&self.repos).remove(id);
                Err(CommandError::refused("repoRefused", "Dardanus does not open this repository's folder"))
            }
            Access::NoRepository => Err(CommandError::refused(
                "repoUnknown",
                "there is no repository in this folder any more; refresh the Git view",
            )),
        }
    }

    fn entry(&self, id: &str) -> Result<RepoEntry, CommandError> {
        lock(&self.repos).get(id).cloned().ok_or_else(|| {
            CommandError::refused("repoUnknown", "this repository is not listed any more; refresh the Git view")
        })
    }

    fn begin(&self, id: &str) -> Result<Busy<'_>, CommandError> {
        if !lock(&self.busy).insert(id.to_string()) {
            return Err(CommandError::refused("gitBusy", "another git action is still running in this repository"));
        }
        Ok(Busy { view: self, key: id.to_string() })
    }
}

/// A repository's id for this run: from its folder (case-insensitive on Windows).
pub fn repo_id(path: &Path) -> String {
    let s = path.to_string_lossy().replace('/', "\\");
    let s = s.trim_end_matches('\\');
    let s = if cfg!(windows) { s.to_lowercase() } else { s.to_string() };
    let digest = Sha256::digest(s.as_bytes());
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

fn git_error(e: GitError) -> CommandError {
    if dardanus_git::write::is_busy(&e) {
        return CommandError::refused(
            "gitBusy",
            "another git process holds this repository's index (index.lock); try again when it is done",
        );
    }
    CommandError::refused(e.code(), e.to_string())
}

/// A path with a credential file's name in it (hard constraint 2).
fn protected(path: &str) -> bool {
    path.split(['/', '\\'])
        .any(|part| dardanus_adapter_claude::profiles::CREDENTIAL_NAMES.iter().any(|n| part.eq_ignore_ascii_case(n)))
}

/// Refuses files the guard denies in the work tree `top`: in a denied place, through a link
/// to one, or a folder that holds one.
fn refuse_denied<'a>(ws: &Workspace, top: &Path, files: impl IntoIterator<Item = &'a str>) -> Result<(), CommandError> {
    let below = ws.below(top);
    if files.into_iter().any(|f| below.touches_denied(f)) {
        return Err(CommandError::refused("denied", "this file is in a place Dardanus does not open"));
    }
    Ok(())
}

fn project_of(rt: &Runtime, id: &ProjectId) -> Result<Project, CommandError> {
    rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(CommandError::join)?
}

// ---- Views ----

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RepoKind {
    /// The repository the project folder is in.
    Root,
    Nested,
    Submodule,
    /// A worktree of another listed repository (`parent`).
    Worktree,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WorktreeOrigin {
    /// Made by Dardanus for chats (W2-11).
    Dardanus,
    /// Made by the CLI (`.claude\worktrees\*`).
    Cli,
    /// Made by someone else.
    External,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoChat {
    pub id: SessionId,
    pub title: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeFacts {
    pub origin: WorktreeOrigin,
    /// The Dardanus worktree's row.
    pub worktree_id: Option<WorktreeId>,
    /// Its chats (Dardanus worktrees).
    pub chats: Vec<RepoChat>,
    pub locked: bool,
}

/// One changed file: git's two-letter `XY` code (index, work tree), `??` when untracked.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StatusFile {
    pub path: String,
    pub from: Option<String>,
    pub code: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoStatus {
    /// The branch checked out; null when HEAD is detached.
    pub branch: Option<String>,
    /// HEAD's commit; null before the first commit.
    pub head: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<StatusFile>,
    /// All changed files (`files` stops at 5000).
    pub total: u32,
    pub staged: u32,
    pub unstaged: u32,
    pub untracked: u32,
    pub conflicted: u32,
}

const CONFLICTS: &[&str] = &["DD", "AU", "UD", "UA", "DU", "AA", "UU"];

fn status_view(header: BranchHeader, mut status: Status, inner: &[String]) -> RepoStatus {
    status.untracked.retain(|p| {
        let p = p.trim_end_matches('/');
        !inner.iter().any(|i| i.eq_ignore_ascii_case(p))
    });
    let mut view = RepoStatus {
        branch: header.head,
        head: header.oid,
        upstream: header.upstream,
        ahead: header.ahead,
        behind: header.behind,
        ..RepoStatus::default()
    };
    let mut files: Vec<StatusFile> = Vec::new();
    for c in status.changed {
        if CONFLICTS.contains(&c.code.as_str()) {
            view.conflicted += 1;
        } else {
            let mut chars = c.code.chars();
            if chars.next().is_some_and(|x| x != '.') {
                view.staged += 1;
            }
            if chars.next().is_some_and(|y| y != '.') {
                view.unstaged += 1;
            }
        }
        files.push(StatusFile { path: c.path, from: c.from, code: c.code });
    }
    for path in status.untracked {
        view.untracked += 1;
        files.push(StatusFile { path, from: None, code: "??".into() });
    }
    view.total = u32::try_from(files.len()).unwrap_or(u32::MAX);
    files.truncate(MAX_STATUS_FILES);
    view.files = files;
    view
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoView {
    pub id: String,
    /// The repository's folder (its work tree).
    pub path: String,
    /// The folder's name.
    pub name: String,
    /// Relative to the project folder ("" for the root); the full path when outside it.
    pub rel: String,
    pub kind: RepoKind,
    /// The repository a worktree belongs to.
    pub parent: Option<String>,
    pub worktree: Option<WorktreeFacts>,
    pub status: Option<RepoStatus>,
    /// Why the status could not be read (a code; the detail is in `error_detail`).
    pub error: Option<String>,
    pub error_detail: Option<String>,
}

/// A repository that is not listed because the guard refuses it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RefusedRepo {
    pub path: String,
    /// As [`RepoView::rel`].
    pub rel: String,
    pub reason: RootRefusal,
}

#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoList {
    /// The project folder.
    pub folder: String,
    /// Why nothing of the project folder is listed: the guard refuses it.
    pub refused: Option<RootRefusal>,
    /// The repositories the guard refuses in a folder it allows.
    pub refused_repos: Vec<RefusedRepo>,
    pub repos: Vec<RepoView>,
    /// Repositories found past the first 32.
    pub more: u32,
    /// The folder walk stopped early (a huge tree).
    pub partial: bool,
    /// Why nothing could be listed: `projectMissing`, `gitMissing`, `gitTooOld`, …
    pub problem: Option<String>,
    pub problem_detail: Option<String>,
}

struct Candidate {
    path: PathBuf,
    kind: RepoKind,
    parent: Option<String>,
    worktree: Option<WorktreeFacts>,
    /// Git cannot work in it: shown with this, not registered.
    broken: Option<GitError>,
}

/// `f` of each item, a few at a time; `None` where its thread panicked.
fn in_threads<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<Option<R>> {
    let per = items.len().div_ceil(STATUS_THREADS).max(1);
    let f = &f;
    std::thread::scope(|s| {
        let handles: Vec<_> = items
            .chunks(per)
            .map(|chunk| (chunk.len(), s.spawn(move || chunk.iter().map(f).collect::<Vec<R>>())))
            .collect();
        handles
            .into_iter()
            .flat_map(|(n, h)| match h.join() {
                Ok(done) => done.into_iter().map(Some).collect::<Vec<_>>(),
                Err(_) => (0..n).map(|_| None).collect(),
            })
            .collect()
    })
}

/// What a list found: the repositories to show, the refused ones, and every one seen.
#[derive(Default)]
struct Finds {
    found: Vec<Candidate>,
    refused: Vec<(PathBuf, RootRefusal)>,
    seen: HashSet<String>,
}

impl Finds {
    /// Takes `c` by what the guard says of it.
    fn take(&mut self, mut c: Candidate, access: Option<Result<Access, GitError>>) {
        match access {
            Some(Ok(Access::Open(_))) => {}
            Some(Ok(Access::Refused(reason, top))) => {
                let path = top.unwrap_or(c.path);
                if self.seen.insert(repo_id(&path)) {
                    self.refused.push((path, reason));
                }
                return;
            }
            Some(Ok(Access::NoRepository)) => {
                c.broken = Some(GitError::Invalid("git finds no repository with a work tree here".into()));
            }
            Some(Err(e)) => c.broken = Some(e),
            None => c.broken = Some(GitError::Invalid("the repository check failed".into())),
        }
        if self.seen.insert(repo_id(&c.path)) {
            self.found.push(c);
        }
    }
}

fn rel_of(path: &Path, folder: &Path) -> String {
    if dardanus_git::same_path(path, folder) {
        return String::new();
    }
    let p = path.to_string_lossy().replace('/', "\\");
    let f = folder.to_string_lossy().replace('/', "\\");
    let f = f.trim_end_matches('\\');
    match p.get(..f.len()) {
        Some(head) if head.eq_ignore_ascii_case(f) && p[f.len()..].starts_with('\\') => {
            p[f.len() + 1..].replace('\\', "/")
        }
        _ => p,
    }
}

fn list_blocking(rt: &Runtime, view: &GitView, project_id: &ProjectId) -> Result<RepoList, CommandError> {
    let project = project_of(rt, project_id)?;
    let ws = &view.ws;
    crate::workspace::refresh_rules(rt, ws, &rt.adapter.config().paths)?;
    let mut list = RepoList { folder: project.path.display().to_string(), ..RepoList::default() };
    if let Some(reason) = ws.folder_refusal(&project.path) {
        lock(&view.repos).retain(|_, e| e.project != project.id);
        list.refused = Some(reason);
        return Ok(list);
    }
    let problem = |mut list: RepoList, code: &str, detail: String| {
        list.problem = Some(code.to_string());
        list.problem_detail = Some(detail);
        Ok(list)
    };
    let Ok(folder) = normalize_cwd(&project.path) else {
        return problem(list, "projectMissing", "the project folder does not exist".into());
    };
    let git = match rt.worktrees.git(rt) {
        Ok(g) => g,
        Err(e) => return problem(list, e.code.as_deref().unwrap_or("gitUnusable"), e.message),
    };
    let mut finds = Finds::default();
    match access(&git, ws, &folder).map_err(git_error)? {
        Access::NoRepository => {}
        Access::Open(roots) => {
            let top = normalize_cwd(&roots.top_level).unwrap_or_else(|_| roots.top_level.clone());
            let root = Candidate { path: top, kind: RepoKind::Root, parent: None, worktree: None, broken: None };
            finds.take(root, Some(Ok(Access::Open(roots))));
        }
        refused @ Access::Refused(..) => {
            let root =
                Candidate { path: folder.clone(), kind: RepoKind::Root, parent: None, worktree: None, broken: None };
            finds.take(root, Some(Ok(refused)));
        }
    }
    // The walk does not enter what the guard denies.
    let (below, base) = (ws.below(&folder), folder.clone());
    let walk = discover::find_repos_except(&folder, move |dir| {
        dir.strip_prefix(&base).is_ok_and(|rel| below.denies(&rel.to_string_lossy()))
    });
    list.partial = walk.partial;
    let checks = in_threads(&walk.repos, |r| access(&git, ws, &r.path));
    for (r, check) in walk.repos.into_iter().zip(checks) {
        let kind = if r.kind == FoundKind::Submodule { RepoKind::Submodule } else { RepoKind::Nested };
        finds.take(Candidate { path: r.path, kind, parent: None, worktree: None, broken: None }, check);
    }
    // Each repository's worktrees, listed under it even when their folders are elsewhere.
    let rows = rt.db()?.list_worktrees(Some(&project.id), false)?;
    let bases: Vec<(PathBuf, String)> =
        finds.found.iter().filter(|c| c.broken.is_none()).map(|c| (c.path.clone(), repo_id(&c.path))).collect();
    let mut worktrees: Vec<Candidate> = Vec::new();
    for (base, base_id) in bases {
        let Ok(entries) = git.worktrees(&base) else { continue };
        let cli_root = base.join(".claude").join("worktrees");
        for w in entries {
            if w.bare || w.prunable.is_some() || dardanus_git::same_path(&w.path, &base) || !w.path.is_dir() {
                continue;
            }
            let row = rows.iter().find(|r| dardanus_git::same_path(&r.path, &w.path));
            let origin = if row.is_some() {
                WorktreeOrigin::Dardanus
            } else if dardanus_git::path_within(&w.path, &cli_root) {
                WorktreeOrigin::Cli
            } else {
                WorktreeOrigin::External
            };
            let chats = match row {
                Some(r) => rt
                    .db()?
                    .sessions_in_worktree(&r.id)?
                    .into_iter()
                    .map(|s| RepoChat { title: s.title.clone(), id: s.id })
                    .collect(),
                None => Vec::new(),
            };
            let facts =
                WorktreeFacts { origin, worktree_id: row.map(|r| r.id.clone()), chats, locked: w.locked.is_some() };
            let path = normalize_cwd(&w.path).unwrap_or(w.path);
            worktrees.push(Candidate {
                path,
                kind: RepoKind::Worktree,
                parent: Some(base_id.clone()),
                worktree: Some(facts),
                broken: None,
            });
        }
    }
    let checks = in_threads(&worktrees, |w| access(&git, ws, &w.path));
    for (w, check) in worktrees.into_iter().zip(checks) {
        finds.take(w, check);
    }
    let Finds { mut found, refused, .. } = finds;
    list.refused_repos = refused
        .into_iter()
        .map(|(path, reason)| RefusedRepo { rel: rel_of(&path, &folder), path: path.display().to_string(), reason })
        .collect();
    list.more = u32::try_from(found.len().saturating_sub(MAX_REPOS)).unwrap_or(u32::MAX);
    found.truncate(MAX_REPOS);

    // The listed repositories inside each (git shows them as untracked folders).
    let inners: Vec<Vec<String>> = found
        .iter()
        .map(|c| {
            found
                .iter()
                .filter(|o| !dardanus_git::same_path(&o.path, &c.path) && dardanus_git::path_within(&o.path, &c.path))
                .map(|o| rel_of(&o.path, &c.path))
                .collect()
        })
        .collect();
    let jobs: Vec<(&Candidate, &Vec<String>)> = found.iter().zip(inners.iter()).collect();
    // The status of each, a few at a time.
    let statuses = in_threads(&jobs, |(c, inner)| match c.broken {
        Some(_) => None,
        None => Some(git.status_with_branch(&c.path).map(|(h, st)| status_view(h, st, inner))),
    });

    let mut repos = lock(&view.repos);
    repos.retain(|_, e| e.project != project.id);
    for ((mut c, status), inner) in found.into_iter().zip(statuses).zip(inners) {
        let id = repo_id(&c.path);
        let status = match (c.broken.take(), status) {
            (Some(e), _) => Err(e),
            (None, status) => {
                repos.insert(
                    id.clone(),
                    RepoEntry {
                        path: c.path.clone(),
                        project: project.id.clone(),
                        worktree: c.worktree.as_ref().and_then(|w| w.worktree_id.clone()),
                        inner,
                    },
                );
                status.flatten().unwrap_or_else(|| Err(GitError::Invalid("status read failed".into())))
            }
        };
        let (status, error, error_detail) = match status {
            Ok(s) => (Some(s), None, None),
            Err(e) => (None, Some(e.code().to_string()), Some(e.to_string())),
        };
        list.repos.push(RepoView {
            id,
            name: c.path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            rel: rel_of(&c.path, &folder),
            path: c.path.display().to_string(),
            kind: c.kind,
            parent: c.parent,
            worktree: c.worktree,
            status,
            error,
            error_detail,
        });
    }
    Ok(list)
}

fn status_blocking(rt: &Runtime, view: &GitView, repo: &str) -> Result<RepoStatus, CommandError> {
    let (entry, git) = view.open(rt, repo)?;
    let (h, s) = git.status_with_branch(&entry.path).map_err(git_error)?;
    Ok(status_view(h, s, &entry.inner))
}

/// The repositories of a project's folder with their status (reads only; no network).
#[tauri::command]
#[specta::specta]
pub async fn git_repos(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
) -> Result<RepoList, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || list_blocking(&rt, &view, &project)).await
}

/// One listed repository's status (branch, ahead/behind from local refs, changed files).
#[tauri::command]
#[specta::specta]
pub async fn git_status(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
) -> Result<RepoStatus, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || status_blocking(&rt, &view, &repo)).await
}

// ---- The log ----

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GitLogScope {
    All,
    Local,
    Head,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitRow {
    pub id: String,
    pub parents: Vec<String>,
    pub author: String,
    /// Author time, seconds since 1970.
    pub time: i64,
    pub subject: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GitRefKind {
    Branch,
    Remote,
    Tag,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RefView {
    /// `refs/heads/main`.
    pub name: String,
    /// `main`, `origin/main`, `v1.0`.
    pub short: String,
    pub kind: GitRefKind,
    pub commit: String,
    /// The branch checked out in this repository's folder.
    pub head: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub gone: bool,
    /// The worktree folder this branch is checked out in.
    pub worktree: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitLog {
    /// Newest first in date order; a parent always after its children.
    pub commits: Vec<CommitRow>,
    pub refs: Vec<RefView>,
    /// HEAD's commit and branch.
    pub head: Option<String>,
    pub branch: Option<String>,
    /// More commits than asked for.
    pub more: bool,
}

fn log_blocking(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    scope: GitLogScope,
    max: u32,
) -> Result<GitLog, CommandError> {
    let (entry, git) = view.open(rt, repo)?;
    let scope = match scope {
        GitLogScope::All => LogScope::All,
        GitLogScope::Local => LogScope::Local,
        GitLogScope::Head => LogScope::Head,
    };
    let (commits, more) = git.log(&entry.path, scope, max.clamp(1, MAX_LOG)).map_err(git_error)?;
    let refs = git.refs(&entry.path).map_err(git_error)?;
    let head = git.commit_of(&entry.path, "HEAD").map_err(git_error)?;
    let branch = git.current_branch(&entry.path).map_err(git_error)?;
    Ok(GitLog {
        commits: commits
            .into_iter()
            .map(|c| CommitRow { id: c.id, parents: c.parents, author: c.author, time: c.time, subject: c.subject })
            .collect(),
        refs: refs
            .into_iter()
            .map(|r| RefView {
                name: r.name,
                short: r.short,
                kind: match r.kind {
                    RefKind::Branch => GitRefKind::Branch,
                    RefKind::Remote => GitRefKind::Remote,
                    RefKind::Tag => GitRefKind::Tag,
                },
                commit: r.commit,
                head: r.head,
                upstream: r.upstream,
                ahead: r.ahead,
                behind: r.behind,
                gone: r.gone,
                worktree: r.worktree.map(|w| w.display().to_string()),
            })
            .collect(),
        head,
        branch,
        more,
    })
}

/// The repository's history for the graph: up to `max` commits from the scope's refs, and
/// every branch, remote-tracking branch and tag.
#[tauri::command]
#[specta::specta]
pub async fn git_log(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    scope: GitLogScope,
    max: u32,
) -> Result<GitLog, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || log_blocking(&rt, &view, &repo, scope, max)).await
}

// ---- One commit and diffs ----

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitFileView {
    pub path: String,
    pub from: Option<String>,
    /// `A`, `M`, `D`, `R`, `C`, `T` or `U`.
    pub status: String,
    /// Null for a binary file.
    pub added: Option<u32>,
    pub removed: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetailsView {
    pub id: String,
    pub parents: Vec<String>,
    pub author: String,
    pub author_email: String,
    pub author_time: i64,
    pub committer: String,
    pub committer_email: String,
    pub committer_time: i64,
    pub message: String,
    pub files: Vec<CommitFileView>,
    pub files_truncated: bool,
}

/// A commit's message, people, dates and changed files (against its first parent).
#[tauri::command]
#[specta::specta]
pub async fn git_commit_details(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    commit: String,
) -> Result<CommitDetailsView, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || details_blocking(&rt, &view, &repo, &commit)).await
}

fn details_blocking(rt: &Runtime, view: &GitView, repo: &str, commit: &str) -> Result<CommitDetailsView, CommandError> {
    let (entry, git) = view.open(rt, repo)?;
    let d = git.commit_details(&entry.path, commit).map_err(git_error)?;
    Ok(CommitDetailsView {
        id: d.id,
        parents: d.parents,
        author: d.author,
        author_email: d.author_email,
        author_time: d.author_time,
        committer: d.committer,
        committer_email: d.committer_email,
        committer_time: d.committer_time,
        message: d.message,
        files: d
            .files
            .into_iter()
            .map(|f| CommitFileView {
                path: f.path,
                from: f.from,
                status: f.status.to_string(),
                added: f.added,
                removed: f.removed,
            })
            .collect(),
        files_truncated: d.files_truncated,
    })
}

/// Which diff of a file.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum DiffSource {
    /// A commit's change to the file, against its first parent.
    Commit { commit: String, path: String, from: Option<String> },
    /// The index against HEAD.
    Staged { path: String, from: Option<String> },
    /// The work tree against the index.
    Unstaged { path: String, from: Option<String> },
    /// A file git does not track yet: its text as added lines.
    Untracked { path: String },
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    /// A unified diff (`diff --git` headers and hunks).
    pub text: String,
    /// The text stops early (4 MiB of diff, 1 MiB of an untracked file).
    pub truncated: bool,
    /// Not text: no lines to show.
    pub binary: bool,
}

/// An untracked file of `top` as an all-added diff (never through a link out of it).
fn untracked_diff(top: &Path, path: &str) -> Result<FileDiff, CommandError> {
    let full = top.join(path.replace('/', std::path::MAIN_SEPARATOR_STR));
    let meta = std::fs::symlink_metadata(&full).map_err(|_| CommandError::not_found("the file is gone"))?;
    if !meta.is_file() {
        return Ok(FileDiff { binary: true, ..FileDiff::default() });
    }
    let canonical = dunce_canonical(&full)?;
    let top_canonical = dunce_canonical(top)?;
    if !dardanus_git::path_within(&canonical, &top_canonical) {
        return Err(CommandError::refused("denied", "the file is outside the repository"));
    }
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(&full)
        .and_then(|f| f.take(MAX_UNTRACKED).read_to_end(&mut bytes))
        .map_err(|e| CommandError::refused("io", e.to_string()))?;
    if bytes.contains(&0) {
        return Ok(FileDiff { binary: true, ..FileDiff::default() });
    }
    let truncated = meta.len() > MAX_UNTRACKED;
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    let mut out = format!("diff --git a/{path} b/{path}\nnew file\n--- /dev/null\n+++ b/{path}\n");
    if !lines.is_empty() {
        out.push_str(&format!("@@ -0,0 +1,{} @@\n", lines.len()));
        for line in lines {
            out.push('+');
            out.push_str(line);
            out.push('\n');
        }
    }
    Ok(FileDiff { text: out, truncated, binary: false })
}

fn dunce_canonical(path: &Path) -> Result<PathBuf, CommandError> {
    let p = std::fs::canonicalize(path).map_err(|e| CommandError::refused("io", e.to_string()))?;
    let s = p.to_string_lossy();
    Ok(s.strip_prefix(r"\\?\").map(PathBuf::from).unwrap_or(p))
}

fn diff_blocking(rt: &Runtime, view: &GitView, repo: &str, source: DiffSource) -> Result<FileDiff, CommandError> {
    let (path, from) = match &source {
        DiffSource::Commit { path, from, .. }
        | DiffSource::Staged { path, from }
        | DiffSource::Unstaged { path, from } => (path.as_str(), from.as_deref()),
        DiffSource::Untracked { path } => (path.as_str(), None),
    };
    if !plain_path(path) || from.is_some_and(|f| !plain_path(f)) {
        return Err(CommandError::invalid("not a file of the repository"));
    }
    if protected(path) || from.is_some_and(protected) {
        return Err(CommandError::refused("denied", "this file is never shown here"));
    }
    let (entry, git) = view.open(rt, repo)?;
    refuse_denied(&view.ws, &entry.path, std::iter::once(path).chain(from))?;
    let text = match source {
        DiffSource::Untracked { path } => return untracked_diff(&entry.path, &path),
        DiffSource::Commit { commit, path, from } => {
            if !is_commit_id(&commit) {
                return Err(CommandError::invalid("not a commit id"));
            }
            git.commit_file_diff(&entry.path, &commit, &path, from.as_deref())
        }
        DiffSource::Staged { path, from } => git.worktree_file_diff(&entry.path, &path, from.as_deref(), true),
        DiffSource::Unstaged { path, from } => git.worktree_file_diff(&entry.path, &path, from.as_deref(), false),
    }
    .map_err(git_error)?;
    let binary = text.text.lines().any(|l| l.starts_with("Binary files ") || l == "GIT binary patch");
    Ok(FileDiff { text: text.text, truncated: text.truncated, binary })
}

/// One file's diff: of a commit, the index, the work tree, or an untracked file.
#[tauri::command]
#[specta::specta]
pub async fn git_diff(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    source: DiffSource,
) -> Result<FileDiff, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || diff_blocking(&rt, &view, &repo, source)).await
}

// ---- Hooks and trust ----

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
    /// A Dardanus worktree's own trust.
    Worktree,
    /// Outside the project: no Dardanus trust can cover its hooks.
    Outside,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HookPlan {
    pub hooks_dir: String,
    pub trust_scope: TrustScope,
    /// The folder's Dardanus trust is recorded for what it runs now.
    pub trusted: bool,
    /// The worktree whose trust applies (`trustScope` worktree).
    pub worktree_id: Option<WorktreeId>,
    pub writes: Vec<WriteHooks>,
}

fn trust_scope(rt: &Runtime, entry: &RepoEntry) -> Result<(TrustScope, Project), CommandError> {
    let project = project_of(rt, &entry.project)?;
    if entry.worktree.is_some() {
        return Ok((TrustScope::Worktree, project));
    }
    let folder = normalize_cwd(&project.path).unwrap_or_else(|_| project.path.clone());
    let inside = dardanus_git::path_within(&entry.path, &folder) || dardanus_git::path_within(&folder, &entry.path);
    Ok((if inside { TrustScope::Project } else { TrustScope::Outside }, project))
}

fn require_trust(rt: &Runtime, entry: &RepoEntry) -> Result<(), CommandError> {
    let (scope, project) = trust_scope(rt, entry)?;
    match scope {
        TrustScope::Project => crate::trust::require_trusted(rt, &project).map(|_| ()),
        TrustScope::Worktree => {
            let id = entry.worktree.as_ref().ok_or_else(|| CommandError::invalid("no worktree"))?;
            let w = rt.db()?.get_worktree(id)?.ok_or_else(|| CommandError::not_found(format!("no worktree {id}")))?;
            crate::trust::require_trusted_in(rt, &project, Some(&w)).map(|_| ())
        }
        TrustScope::Outside => Err(CommandError::refused(
            "hooksUntrusted",
            "this folder is outside the project, so Dardanus cannot run its git hooks; use your own terminal",
        )),
    }
}

fn plan_blocking(rt: &Runtime, view: &GitView, repo: &str) -> Result<HookPlan, CommandError> {
    let (entry, git) = view.open(rt, repo)?;
    let all: Vec<&str> = WriteOp::ALL.iter().flat_map(|op| op.hooks().iter().copied()).collect();
    let (dir, present) = git.hooks_present(&entry.path, &all).map_err(git_error)?;
    let writes = [
        GitWrite::Stage,
        GitWrite::Unstage,
        GitWrite::Commit,
        GitWrite::Amend,
        GitWrite::Switch,
        GitWrite::BranchCreate,
    ]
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
    let (scope, _) = trust_scope(rt, &entry)?;
    Ok(HookPlan {
        hooks_dir: dir.display().to_string(),
        trust_scope: scope,
        trusted: scope != TrustScope::Outside && require_trust(rt, &entry).is_ok(),
        worktree_id: entry.worktree.clone(),
        writes,
    })
}

/// The hooks each write may run here and the folder's trust (reads only). The write
/// commands take back the names the user confirmed.
#[tauri::command]
#[specta::specta]
pub async fn git_hooks(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
) -> Result<HookPlan, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || plan_blocking(&rt, &view, &repo)).await
}

/// The consent a write runs with: none of its hooks present, or the folder trusted and
/// exactly the present hooks confirmed by the user.
fn gate(
    rt: &Runtime,
    git: &Git,
    entry: &RepoEntry,
    op: WriteOp,
    confirmed: &[String],
) -> Result<HookConsent, CommandError> {
    let (_, present) = git.hooks_present(&entry.path, op.hooks()).map_err(git_error)?;
    if present.is_empty() {
        return Ok(HookConsent::none_present());
    }
    require_trust(rt, entry)?;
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

fn write_blocking<T>(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    op: WriteOp,
    hooks: &[String],
    run: impl FnOnce(&Git, &Path, &HookConsent) -> Result<T, CommandError>,
) -> Result<(T, RepoStatus), CommandError> {
    let (entry, git) = view.open(rt, repo)?;
    let _busy = view.begin(repo)?;
    let consent = gate(rt, &git, &entry, op, hooks)?;
    let out = run(&git, &entry.path, &consent)?;
    tracing::info!(repo = %repo, write = op.code(), "git write done");
    let (h, s) = git.status_with_branch(&entry.path).map_err(git_error)?;
    Ok((out, status_view(h, s, &entry.inner)))
}

fn check_files(paths: &[String]) -> Result<(), CommandError> {
    if paths.is_empty() || paths.len() > 10_000 {
        return Err(CommandError::invalid("between 1 and 10000 files"));
    }
    if paths.iter().any(|p| !plain_path(p)) {
        return Err(CommandError::invalid("not a file of the repository"));
    }
    if paths.iter().any(|p| protected(p)) {
        return Err(CommandError::refused("denied", "credential files are never staged from here"));
    }
    Ok(())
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
) -> Result<RepoStatus, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || stage_blocking(&rt, &view, &repo, &paths, &hooks)).await
}

fn stage_blocking(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    paths: &[String],
    hooks: &[String],
) -> Result<RepoStatus, CommandError> {
    check_files(paths)?;
    write_blocking(rt, view, repo, WriteOp::Stage, hooks, |git, dir, c| {
        refuse_denied(&view.ws, dir, paths.iter().map(String::as_str))?;
        git.stage(dir, paths, c).map_err(git_error)
    })
    .map(|(_, s)| s)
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
) -> Result<RepoStatus, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        if paths.is_empty() || paths.iter().any(|p| !plain_path(p)) {
            return Err(CommandError::invalid("not a file of the repository"));
        }
        write_blocking(&rt, &view, &repo, WriteOp::Unstage, &hooks, |git, dir, c| {
            git.unstage(dir, &paths, c).map_err(git_error)
        })
        .map(|(_, s)| s)
    })
    .await
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitDone {
    /// The new HEAD.
    pub commit: String,
    pub status: RepoStatus,
}

fn commit_blocking(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    message: &str,
    amend: bool,
    hooks: &[String],
) -> Result<CommitDone, CommandError> {
    let op = if amend { WriteOp::Amend } else { WriteOp::Commit };
    let (commit, status) = write_blocking(rt, view, repo, op, hooks, |git, dir, c| {
        // Never a credential file into the repository (hard constraint 2), even one staged
        // elsewhere.
        let (_, st) = git.status_with_branch(dir).map_err(git_error)?;
        let below = view.ws.below(dir);
        if st.changed.iter().any(|f| !f.code.starts_with('.') && (protected(&f.path) || below.denies(&f.path))) {
            return Err(CommandError::refused(
                "protectedStaged",
                "a credential or protected file is staged; unstage it before committing",
            ));
        }
        git.commit(dir, message, amend, c).map_err(git_error)
    })?;
    Ok(CommitDone { commit, status })
}

/// Commits the staged changes with the user's message, or amends HEAD (the user's click).
/// The repository's commit hooks run only as `git_hooks` named them and after the
/// folder's trust.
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
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || commit_blocking(&rt, &view, &repo, &message, amend, &hooks)).await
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
) -> Result<RepoStatus, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        write_blocking(&rt, &view, &repo, WriteOp::Switch, &hooks, |git, dir, c| {
            git.switch_branch(dir, &branch, c).map_err(git_error)
        })
        .map(|(_, s)| s)
    })
    .await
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
) -> Result<RepoStatus, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        write_blocking(&rt, &view, &repo, WriteOp::BranchCreate, &hooks, |git, dir, c| {
            git.create_branch(dir, &name, &start, and_switch, c).map_err(git_error)
        })
        .map(|(_, s)| s)
    })
    .await
}

#[cfg(test)]
mod tests;
