//! The repositories of projects.
//!
//! - **They come from the store, never from a path the webview names.** A project's repositories
//!   are the one its folder is in, those found below it (four levels) and every worktree of
//!   these; each is registered under an id for this run, and every other command takes that id.
//!   `git_locate` adds the repository of a file in a registered root the same way.
//! - **The list is there at once**: what this run knows, else what the last walk of the folder
//!   found, else the folder's own repository. The walk goes on behind it and its result goes to
//!   the project's watches.
//! - **The workspace guard decides**: a repository is listed, and answers by
//!   its id, only while the guard would let Monolith show its folder, the work tree git uses for
//!   it and the git folders its state comes from. Every command asks again; a refused id is
//!   forgotten.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use monolith_adapter_claude::adapter::normalize_cwd;
use monolith_core::workspace::{RootKind, RootRefusal};
use monolith_core::{Project, ProjectId, RootId, Worktree, WorktreeId};
use monolith_git::discover::{self, FoundKind};
use monolith_git::identity::branch_of;
use monolith_git::status::LineCache;
use monolith_git::{
    CancelToken, Checkout, Git, GitError, Probe, WorktreeEntry, path_within, reach, same_folder, same_path,
};
use monolith_store::{ProjectRepo, path_key};
use monolith_workspace::{RootSpec, Workspace};
use sha2::{Digest, Sha256};
use tauri::State;

use super::views::{
    FolderState, GitEvent, Oid, RepoBrief, RepoChat, RepoId, RepoKind, RepoList, RepoProblem, RepoView, WorktreeFacts,
    WorktreeOrigin,
};
use super::watch::Watches;
use super::{blocking, git_error, in_threads, lock, project_of};
use crate::git_profiles::Touched;
use crate::projects::folder_name;
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// Repositories one list shows.
pub const MAX_REPOS: usize = 100;

/// A registered checkout.
pub struct RepoEntry {
    pub id: RepoId,
    /// Its top level.
    pub path: PathBuf,
    /// The path key of its git folder: the same in every run.
    pub key: String,
    facts: Mutex<Facts>,
    pub(super) kept: Mutex<Kept>,
    /// Counted untracked files.
    pub(super) lines: LineCache,
    /// The last graph read that started at the top (its later pages end with it).
    pub(super) graph: Mutex<Option<CancelToken>>,
    /// The last filter of the graph: a newer one ends it.
    pub(super) find: Mutex<Option<CancelToken>>,
    /// Ends the reads that are for views.
    pub(super) looks: Mutex<CancelToken>,
}

#[derive(Clone, Default)]
struct Facts {
    /// What each project that lists it knows of it: a checkout may be in several, and each sees
    /// what is in its own folder.
    projects: BTreeMap<ProjectId, Known>,
    /// A file of it was located: it stays for the run.
    located: bool,
}

#[derive(Clone, Default)]
struct Known {
    /// A Monolith worktree's own row (its trust is its own).
    worktree: Option<WorktreeId>,
    /// Other listed checkouts inside this one (relative, `/`): git shows each as an untracked
    /// folder, which the change lists leave out.
    inner: Vec<String>,
}

/// How long something is left out after it took too long: at first, and at most.
const SLOW_FIRST: Duration = Duration::from_secs(60);
const SLOW_LONGEST: Duration = Duration::from_secs(30 * 60);

/// Something takes too long here and is left out. It is tried again, ever later: a first look at a
/// cold disk, or one on a busy machine, is no measure.
#[derive(Clone, Default)]
pub struct Slow {
    until: Option<Instant>,
    wait: Duration,
}

impl Slow {
    pub fn holds(&self, now: Instant) -> bool {
        self.until.is_some_and(|until| now < until)
    }

    /// It was tried. True when it took too long and the try before did too.
    pub fn tried(&mut self, now: Instant, too_long: bool) -> bool {
        if !too_long {
            *self = Slow::default();
            return false;
        }
        let again = self.until.is_some();
        self.wait = (self.wait * 2).clamp(SLOW_FIRST, SLOW_LONGEST);
        self.until = Some(now + self.wait);
        again
    }
}

/// What reads of this run found out and may use again.
#[derive(Clone, Default)]
pub struct Kept {
    /// Listing every untracked file.
    pub coarse: Slow,
    /// HEAD's message, by its commit (none when it is too long).
    pub head_message: Option<(Oid, Option<String>)>,
    /// What a detached HEAD is called, by its commit.
    pub label: Option<(Oid, String)>,
    /// Ordering the graph.
    pub plain: Slow,
    /// The graph's first page came as git finds the commits: so do the others.
    pub unordered: bool,
    pub brief: Option<RepoBrief>,
}

impl RepoEntry {
    pub fn projects(&self) -> Vec<ProjectId> {
        lock(&self.facts).projects.keys().cloned().collect()
    }

    pub fn worktree(&self) -> Option<WorktreeId> {
        lock(&self.facts).projects.values().find_map(|known| known.worktree.clone())
    }

    pub fn inner(&self) -> Vec<String> {
        let all: BTreeSet<String> =
            lock(&self.facts).projects.values().flat_map(|known| known.inner.iter().cloned()).collect();
        all.into_iter().collect()
    }

    /// Nobody looks: what is read for a view ends.
    pub(super) fn end_reads(&self) {
        let running = [lock(&self.graph).take(), lock(&self.find).take()];
        for token in running.into_iter().flatten() {
            token.cancel();
        }
        std::mem::take(&mut *lock(&self.looks)).cancel();
    }
}

/// A registered checkout, open for one command.
pub struct Opened {
    pub entry: Arc<RepoEntry>,
    /// Its reads end with `looks`.
    pub git: Arc<Git>,
    pub checkout: Arc<Checkout>,
    pub looks: CancelToken,
}

impl Opened {
    pub fn dir(&self) -> &Path {
        &self.entry.path
    }

    /// The same for a read that ends with the last view, when there is one.
    pub fn for_views(&self, view: &GitView) -> Opened {
        let looks = if view.looked_at(&self.entry) { lock(&self.entry.looks).clone() } else { CancelToken::new() };
        Opened {
            entry: Arc::clone(&self.entry),
            git: Arc::new(self.git.until(&looks)),
            checkout: Arc::clone(&self.checkout),
            looks,
        }
    }
}

/// Runs a read for views: it ends when nobody looks any more, and starts over when somebody looks
/// again by then.
pub fn read_for_views<T>(
    view: &GitView,
    o: &Opened,
    read: impl Fn(&Opened) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    loop {
        let o = o.for_views(view);
        let done = read(&o);
        if done.is_ok() || !o.looks.is_cancelled() || !view.looked_at(&o.entry) {
            return done;
        }
    }
}

#[derive(Default)]
struct ProjectState {
    /// What the last look found (no briefs: they are added when the list is handed out).
    list: Option<RepoList>,
    scanning: bool,
    /// Asked for while one was running.
    again: bool,
    /// The list was made while it was watched, and still is: nothing can have changed unseen.
    current: bool,
}

/// The repositories registered this run, and who watches them.
pub struct GitView {
    pub(crate) ws: Arc<Workspace>,
    repos: Mutex<HashMap<RepoId, Arc<RepoEntry>>>,
    projects: Mutex<HashMap<ProjectId, ProjectState>>,
    /// Folders of other Windows users a file was looked for in, outside every list.
    foreign: Mutex<Vec<PathBuf>>,
    pub(super) watches: Watches,
}

/// What the workspace guard and git say of a folder.
pub enum Access {
    Open(Arc<Checkout>),
    /// The guard refuses; with the work tree's folder when git named it.
    Refused(RootRefusal, Option<PathBuf>),
    /// The folder is gone.
    Missing,
    /// Git finds nothing to work in there.
    Not(Probe),
}

/// Whether Monolith may work in the repository at `dir`: the guard allows the folder, and the
/// work tree and git folders git resolves for it. They differ for a worktree, a submodule, a
/// `.git` file and `core.worktree`, so the folder alone proves nothing.
pub fn access(git: &Git, ws: &Workspace, dir: &Path) -> Result<Access, GitError> {
    if let Some(reason) = ws.folder_refusal(dir) {
        return Ok(if dir.is_dir() { Access::Refused(reason, None) } else { Access::Missing });
    }
    let checkout = match git.probe(dir)? {
        Probe::Checkout(c) => c,
        other => return Ok(Access::Not(other)),
    };
    let roots = &checkout.roots;
    let refused = [&roots.top_level, &roots.git_dir, &roots.common_dir].into_iter().find_map(|p| ws.folder_refusal(p));
    Ok(match refused {
        Some(reason) => Access::Refused(reason, Some(roots.top_level.clone())),
        None => Access::Open(checkout),
    })
}

/// A repository's id for this run: from its folder.
pub fn repo_id(path: &Path) -> RepoId {
    let digest = Sha256::digest(path_key(path).as_bytes());
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// `path` below `folder` with `/`: empty for the folder itself, the whole path outside it.
pub fn rel_of(path: &Path, folder: &Path) -> String {
    if same_path(path, folder) {
        return String::new();
    }
    if !path_within(path, folder) {
        return path.display().to_string();
    }
    let parts: Vec<String> = path
        .components()
        .skip(folder.components().count())
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    parts.join("/")
}

/// A folder as it is shown and kept.
fn tidy(path: &Path) -> PathBuf {
    normalize_cwd(path).unwrap_or_else(|_| path.to_path_buf())
}

/// The workspace scope of a checkout's own root.
fn file_scope(id: &str) -> String {
    format!("git:{id}")
}

/// The same for the root its operations write through.
fn write_scope(id: &str) -> String {
    format!("git:{id}:write")
}

impl GitView {
    pub fn new(ws: Arc<Workspace>) -> GitView {
        GitView {
            ws,
            repos: Mutex::default(),
            projects: Mutex::default(),
            foreign: Mutex::default(),
            watches: Watches::default(),
        }
    }

    /// A file was looked for in a folder of another Windows user: the user may trust it.
    pub fn note_foreign(&self, folder: &Path) {
        let mut foreign = lock(&self.foreign);
        if !foreign.iter().any(|f| same_path(f, folder)) {
            foreign.push(folder.to_path_buf());
        }
        let over = foreign.len().saturating_sub(MAX_REPOS);
        foreign.drain(..over);
    }

    /// The folders of [`GitView::note_foreign`].
    pub fn foreign(&self) -> Vec<PathBuf> {
        lock(&self.foreign).clone()
    }

    /// [`access`], by this view's guard.
    pub fn access(&self, git: &Git, dir: &Path) -> Result<Access, GitError> {
        access(git, &self.ws, dir)
    }

    /// The guard does not let Monolith open this folder.
    pub fn refuses(&self, folder: &Path) -> bool {
        self.ws.folder_refusal(folder).is_some()
    }

    pub fn entry(&self, id: &str) -> Result<Arc<RepoEntry>, CommandError> {
        lock(&self.repos).get(id).cloned().ok_or_else(|| {
            CommandError::refused("repoUnknown", "this repository is not listed any more; refresh the Git view")
        })
    }

    /// The registered checkout, while the guard lets Monolith work in it.
    pub fn open(&self, rt: &Runtime, id: &str) -> Result<Opened, CommandError> {
        let entry = self.entry(id)?;
        let git = rt.git.git(rt)?;
        let gone = || {
            CommandError::refused("repoUnknown", "there is no repository in this folder any more; refresh the Git view")
        };
        match access(&git, &self.ws, &entry.path).map_err(git_error)? {
            // Where a nested repository went, git answers with the one around it.
            Access::Open(checkout) if same_folder(&checkout.roots.top_level, &entry.path) => {
                Ok(Opened { entry, git, checkout, looks: CancelToken::new() })
            }
            Access::Open(_) | Access::Missing | Access::Not(Probe::None | Probe::Checkout(_)) => Err(gone()),
            Access::Refused(..) => {
                self.forget(id);
                Err(CommandError::refused("repoRefused", "Monolith does not open this repository's folder"))
            }
            Access::Not(Probe::NotTrusted { .. }) => {
                Err(CommandError::refused("notTrusted", "the folder belongs to another Windows user"))
            }
            Access::Not(Probe::Bare) => {
                Err(CommandError::refused("gitFailed", "it is a bare repository without files"))
            }
            Access::Not(Probe::Damaged { detail } | Probe::Failed { detail }) => {
                Err(CommandError::refused("gitFailed", detail))
            }
        }
    }

    fn forget(&self, id: &str) {
        if let Some(entry) = lock(&self.repos).remove(id) {
            self.ended(&entry);
        }
    }

    /// Nothing of a checkout that is not registered any more goes on.
    fn ended(&self, entry: &RepoEntry) {
        entry.end_reads();
        self.ws.forget_scope(&file_scope(&entry.id));
        self.ws.forget_scope(&write_scope(&entry.id));
    }

    /// The checkout as a root of the workspace service, for reads of its files.
    pub fn file_root(&self, entry: &RepoEntry) -> Result<RootId, CommandError> {
        let spec = RootSpec {
            kind: RootKind::Project,
            path: entry.path.clone(),
            scope: file_scope(&entry.id),
            read_only: true,
        };
        self.ws.add_root(spec).map(|info| info.id).map_err(crate::workspace::fs_error)
    }

    /// The checkout as a root of the workspace service that its operations write files through.
    pub fn write_root(&self, entry: &RepoEntry) -> Result<RootId, CommandError> {
        let spec = RootSpec {
            kind: RootKind::Project,
            path: entry.path.clone(),
            scope: write_scope(&entry.id),
            read_only: false,
        };
        self.ws.add_root(spec).map(|info| info.id).map_err(crate::workspace::fs_error)
    }

    /// Registers the checkout at `path` (its top level), or returns the one that is there.
    fn register(&self, path: &Path, key: String, change: impl FnOnce(&mut Facts)) -> Arc<RepoEntry> {
        let id = repo_id(path);
        let mut repos = lock(&self.repos);
        let entry = match repos.get(&id) {
            // Another repository in the same folder (made anew) starts over.
            Some(known) if known.key == key => Arc::clone(known),
            known => {
                if let Some(old) = known {
                    self.ended(old);
                }
                let facts = known.map(|old| lock(&old.facts).clone()).unwrap_or_default();
                let entry = Arc::new(RepoEntry {
                    id: id.clone(),
                    path: path.to_path_buf(),
                    key,
                    facts: Mutex::new(facts),
                    kept: Mutex::default(),
                    lines: LineCache::default(),
                    graph: Mutex::default(),
                    find: Mutex::default(),
                    looks: Mutex::default(),
                });
                repos.insert(id, Arc::clone(&entry));
                entry
            }
        };
        change(&mut lock(&entry.facts));
        entry
    }

    /// Registers the repository a file was located in.
    pub fn register_located(&self, checkout: &Checkout) -> Arc<RepoEntry> {
        let path = tidy(&checkout.roots.top_level);
        self.register(&path, path_key(&checkout.roots.git_dir), |f| f.located = true)
    }

    /// The id of a worktree of an open repository, when its folder is there and the guard lets
    /// Monolith open it.
    pub fn register_worktree(&self, of: &RepoEntry, path: &Path, row: Option<&Worktree>) -> Option<RepoId> {
        if self.ws.folder_refusal(path).is_some() {
            return None;
        }
        let path = tidy(path);
        let git_dir = discover::git_dir(&path)?;
        let projects = of.projects();
        let entry = self.register(&path, path_key(&git_dir), |f| {
            for project in projects {
                f.projects.entry(project).or_default();
            }
            if let Some(row) = row {
                f.projects.entry(row.project_id.clone()).or_default().worktree = Some(row.id.clone());
            }
        });
        Some(entry.id.clone())
    }

    /// The registered checkouts of a project.
    pub fn entries(&self, project: &ProjectId) -> Vec<Arc<RepoEntry>> {
        let mut found: Vec<Arc<RepoEntry>> =
            lock(&self.repos).values().filter(|e| lock(&e.facts).projects.contains_key(project)).cloned().collect();
        found.sort_by(|a, b| a.path.cmp(&b.path));
        found
    }

    /// The last list of a project, as this run knows it.
    pub fn known(&self, project: &ProjectId) -> Option<RepoList> {
        lock(&self.projects).get(project).and_then(|p| p.list.clone())
    }

    /// From now on the list of a project may miss something.
    pub fn unheard(&self, project: &ProjectId) {
        if let Some(p) = lock(&self.projects).get_mut(project) {
            p.current = false;
        }
    }

    /// Nobody watches a project any more.
    pub fn unwatched(&self, project: &ProjectId) {
        self.unheard(project);
        for entry in self.entries(project) {
            if !self.looked_at(&entry) {
                entry.end_reads();
            }
        }
    }

    /// A project that lists the checkout is watched.
    pub fn looked_at(&self, entry: &RepoEntry) -> bool {
        entry.projects().iter().any(|project| self.watches.has(project))
    }

    /// Hands an event to the views of a project.
    pub fn tell(&self, project: &ProjectId, event: &GitEvent) {
        if self.watches.send(project, event) {
            self.unwatched(project);
        }
    }

    /// A project was removed: nothing of it is listed or watched any more, and what only it
    /// listed is forgotten.
    pub fn forget_project(&self, project: &ProjectId) {
        lock(&self.projects).remove(project);
        self.watches.forget(project);
        self.drop_others(project, &HashSet::new());
    }

    /// The registered checkouts of repositories, by the keys of their common git folders.
    pub fn checkouts_of(&self, touched: &Touched) -> Vec<Arc<RepoEntry>> {
        let of = |entry: &RepoEntry, key: &str| {
            let rest = entry.key.strip_prefix(key);
            rest.is_some_and(|r| r.is_empty() || r.replace('\\', "/").starts_with("/worktrees/"))
        };
        let mut found: Vec<Arc<RepoEntry>> = lock(&self.repos)
            .values()
            .filter(|e| match touched {
                Touched::All => true,
                Touched::Keys(keys) => keys.iter().any(|k| of(e, k)),
            })
            .cloned()
            .collect();
        found.sort_by(|a, b| a.id.cmp(&b.id));
        found
    }

    /// Repositories commit as somebody else now: the lists of this run say so. Returns which.
    pub fn identity_changed(&self, rt: &Runtime, touched: &Touched) -> Vec<RepoId> {
        let entries = self.checkouts_of(touched);
        let Ok(git) = rt.git.find(rt) else { return Vec::new() };
        let fresh = in_threads(&entries, |e| match git.probe(&e.path) {
            Ok(Probe::Checkout(c)) => {
                let who = rt.git_identities.identity(&git, &c, branch_of(&c.roots).as_deref());
                rt.git_identities.note_seen(&c, &who);
                Some(who)
            }
            _ => None,
        });
        let mut projects = lock(&self.projects);
        let mut ids = Vec::new();
        for (entry, identity) in entries.iter().zip(fresh) {
            let Some(identity) = identity.flatten() else { continue };
            let lists = projects.values_mut().filter_map(|p| p.list.as_mut());
            for r in lists.flat_map(|l| &mut l.repos).filter(|r| r.id == entry.id) {
                r.identity = Some(identity.clone());
            }
            ids.push(entry.id.clone());
        }
        ids
    }

    /// A list as it is handed out: with what this run last read of each repository, and what the
    /// HEAD of each that opens names now (its file only: a picker of many repositories runs no git).
    fn with_briefs(&self, mut list: RepoList, scanning: bool) -> RepoList {
        let entries: Vec<Option<Arc<RepoEntry>>> = {
            let repos = lock(&self.repos);
            list.repos.iter().map(|r| repos.get(&r.id).cloned()).collect()
        };
        for (r, entry) in list.repos.iter_mut().zip(entries) {
            r.brief = entry.as_ref().and_then(|e| lock(&e.kept).brief.clone());
            r.head = entry.as_ref().and_then(|e| discover::head_name(&e.path));
        }
        list.scanning = scanning;
        list
    }
}

/// No look through the project's folder is under way.
#[cfg(test)]
pub fn idle(view: &GitView, project: &ProjectId) -> bool {
    lock(&view.projects).get(project).is_none_or(|p| !p.scanning)
}

#[cfg(test)]
impl GitView {
    /// Registers an entry again, as if it had never been forgotten.
    pub fn put_back(&self, entry: &Arc<RepoEntry>) {
        lock(&self.repos).insert(entry.id.clone(), Arc::clone(entry));
    }

    /// Registers a folder for a project without asking anybody.
    pub fn put_at(&self, path: &Path, project: &ProjectId) -> Arc<RepoEntry> {
        let git_dir = discover::git_dir(path).unwrap_or_else(|| path.to_path_buf());
        self.register(path, path_key(&git_dir), |f| {
            f.projects.entry(project.clone()).or_default();
        })
    }
}

/// The state of a project's folder by what git and the guard say of it.
pub fn folder_state(access: &Access, dir: &Path) -> FolderState {
    match access {
        Access::Open(_) => FolderState::Ok,
        Access::Refused(reason, _) => FolderState::Refused { reason: *reason },
        Access::Missing => FolderState::Missing,
        Access::Not(Probe::None | Probe::Checkout(_)) => FolderState::None,
        Access::Not(Probe::Bare) => FolderState::Bare,
        Access::Not(Probe::NotTrusted { path, .. }) => {
            FolderState::NotTrusted { path: if path.as_os_str().is_empty() { dir } else { path }.display().to_string() }
        }
        Access::Not(Probe::Damaged { detail }) => {
            FolderState::Broken { code: "damaged".into(), detail: detail.clone() }
        }
        Access::Not(Probe::Failed { detail }) => FolderState::Broken { code: "failed".into(), detail: detail.clone() },
    }
}

/// The folder's state when git itself cannot run.
pub fn without_git(e: &GitError) -> FolderState {
    match e {
        // macOS: only the stand-in of the Command Line Tools is there, which would ask to install them.
        GitError::Missing | GitError::NoDeveloperTools => FolderState::GitMissing,
        GitError::TooOld { found } => FolderState::GitTooOld { found: found.to_string() },
        e => FolderState::Broken { code: e.code().to_string(), detail: e.line() },
    }
}

/// One repository a look found.
struct Candidate {
    path: PathBuf,
    kind: RepoKind,
    parent: Option<RepoId>,
    worktree: Option<WorktreeFacts>,
    outcome: Outcome,
}

enum Outcome {
    Open(Arc<Checkout>),
    Problem(RepoProblem),
}

/// What a folder's check means for the list; `None` when there is nothing to list.
fn outcome(dir: &Path, access: Option<Result<Access, GitError>>) -> Option<(PathBuf, Outcome)> {
    let broken = |code: &str, detail: String| Outcome::Problem(RepoProblem::Broken { code: code.into(), detail });
    let here = dir.to_path_buf();
    Some(match access {
        Some(Ok(Access::Open(c))) => {
            if same_folder(&c.roots.top_level, dir) {
                (tidy(dir), Outcome::Open(c))
            } else {
                (here, broken("failed", "its files are in another folder".into()))
            }
        }
        Some(Ok(Access::Refused(reason, top))) => {
            (top.unwrap_or(here), Outcome::Problem(RepoProblem::Refused { reason }))
        }
        Some(Ok(Access::Missing)) => (here, Outcome::Problem(RepoProblem::Missing)),
        Some(Ok(Access::Not(Probe::NotTrusted { path, .. }))) => {
            (here, Outcome::Problem(RepoProblem::NotTrusted { path: path.display().to_string() }))
        }
        Some(Ok(Access::Not(Probe::Bare))) => (here, Outcome::Problem(RepoProblem::Bare)),
        Some(Ok(Access::Not(Probe::Damaged { detail }))) => (here, broken("damaged", detail)),
        Some(Ok(Access::Not(Probe::Failed { detail }))) => (here, broken("failed", detail)),
        Some(Ok(Access::Not(Probe::None | Probe::Checkout(_)))) => return None,
        Some(Err(e)) => (here, broken(e.code(), e.line())),
        None => (here, broken("failed", "the repository check failed".into())),
    })
}

/// Candidates, each checkout once, whatever its folder is called.
#[derive(Default)]
struct Finds {
    found: Vec<Candidate>,
    seen: HashSet<String>,
}

impl Candidate {
    fn key(&self) -> String {
        match &self.outcome {
            Outcome::Open(checkout) => path_key(&checkout.roots.git_dir),
            Outcome::Problem(_) => path_key(&self.path),
        }
    }
}

impl Finds {
    fn take(&mut self, c: Candidate) {
        let key = c.key();
        if self.seen.insert(key.clone()) {
            self.found.push(c);
        } else if c.kind == RepoKind::Worktree
            && let Some(known) = self.found.iter_mut().find(|k| k.kind == RepoKind::Nested && k.key() == key)
        {
            // The walk met a worktree that lies inside the folder.
            (known.kind, known.parent, known.worktree) = (c.kind, c.parent, c.worktree);
        }
    }

    /// One open checkout of each repository, the main one when it is there: its worktrees are
    /// listed from it.
    fn bases(&self) -> Vec<(PathBuf, Arc<Checkout>)> {
        let main = |c: &Checkout| same_path(&c.roots.git_dir, &c.roots.common_dir);
        let mut out: Vec<(PathBuf, Arc<Checkout>)> = Vec::new();
        for c in &self.found {
            let Outcome::Open(checkout) = &c.outcome else { continue };
            let known = out.iter_mut().find(|(_, k)| same_path(&k.roots.common_dir, &checkout.roots.common_dir));
            match known {
                Some(base) if main(checkout) && !main(&base.1) => *base = (c.path.clone(), Arc::clone(checkout)),
                Some(_) => {}
                None => out.push((c.path.clone(), Arc::clone(checkout))),
            }
        }
        out
    }
}

/// The worktree rows of a project; none without a database.
pub fn worktree_rows(rt: &Runtime, project: &ProjectId) -> Vec<Worktree> {
    rt.db().ok().and_then(|db| db.list_worktrees(Some(project), false).ok()).unwrap_or_default()
}

/// Whose worktree it is.
pub fn worktree_origin(row: Option<&Worktree>, path: &Path, base: &Path) -> WorktreeOrigin {
    if row.is_some() {
        WorktreeOrigin::Monolith
    } else if path_within(path, &base.join(".claude").join("worktrees")) {
        WorktreeOrigin::Cli
    } else {
        WorktreeOrigin::External
    }
}

/// The chats of a Monolith worktree.
pub fn worktree_chats(rt: &Runtime, row: Option<&Worktree>) -> Vec<RepoChat> {
    let Some(row) = row else { return Vec::new() };
    let sessions = rt.db().ok().and_then(|db| db.sessions_in_worktree(&row.id).ok()).unwrap_or_default();
    sessions.into_iter().map(|s| RepoChat { title: s.title.clone(), id: s.id }).collect()
}

fn worktree_facts(rt: &Runtime, rows: &[Worktree], w: &WorktreeEntry, base: &Path) -> WorktreeFacts {
    let row = rows.iter().find(|r| same_path(&r.path, &w.path));
    WorktreeFacts {
        origin: worktree_origin(row, &w.path, base),
        worktree_id: row.map(|r| r.id.clone()),
        chats: worktree_chats(rt, row),
        locked: w.locked.is_some(),
    }
}

/// The folder's own repository: its state and, when there is one, its row.
fn root_of(git: &Git, ws: &Workspace, folder: &Path) -> (FolderState, Option<Candidate>) {
    let row = |found: Option<(PathBuf, Outcome)>| {
        found.map(|(path, outcome)| Candidate { path, kind: RepoKind::Root, parent: None, worktree: None, outcome })
    };
    match access(git, ws, folder) {
        Ok(Access::Open(c)) => {
            // The project may be a folder inside the repository. Its own folder keeps the name
            // the project has for it (a junction on the way).
            let top = c.roots.top_level.clone();
            let (top, check) = match same_folder(&top, folder) {
                true => (folder.to_path_buf(), Ok(Access::Open(c))),
                false => (top.clone(), access(git, ws, &top)),
            };
            let found = outcome(&top, Some(check));
            let state = match &found {
                Some((_, Outcome::Open(_))) => FolderState::Ok,
                Some((_, Outcome::Problem(RepoProblem::Refused { reason }))) => {
                    FolderState::Refused { reason: *reason }
                }
                Some((_, Outcome::Problem(RepoProblem::Broken { code, detail }))) => {
                    FolderState::Broken { code: code.clone(), detail: detail.clone() }
                }
                _ => FolderState::Broken { code: "failed".into(), detail: "its files are in another folder".into() },
            };
            (state, row(found))
        }
        Ok(a) => {
            let state = folder_state(&a, folder);
            let found = match &a {
                // The folder itself is what cannot be opened: the state says so.
                Access::Not(Probe::None) | Access::Missing | Access::Not(Probe::Bare) | Access::Refused(_, None) => {
                    None
                }
                _ => outcome(folder, Some(Ok(a))),
            };
            (state, row(found))
        }
        Err(e) => (without_git(&e), None),
    }
}

/// Looks through a project's folder and registers what it finds.
pub fn scan(rt: &Runtime, view: &GitView, id: &ProjectId) -> Result<RepoList, CommandError> {
    let project = project_of(rt, id)?;
    let ws = &view.ws;
    crate::workspace::refresh_rules(rt, ws, &rt.adapter.config().paths)?;
    let nothing = |folder: FolderState| RepoList { folder, repos: Vec::new(), scanning: false, partial: false };
    if !project.path.is_dir() {
        return Ok(view.settle(rt, &project, nothing(FolderState::Missing), Vec::new()));
    }
    if let Some(reason) = ws.folder_refusal(&project.path) {
        return Ok(view.settle(rt, &project, nothing(FolderState::Refused { reason }), Vec::new()));
    }
    let folder = tidy(&project.path);
    let git = match rt.git.find(rt) {
        Ok(git) => git,
        Err(e) => return Ok(view.settle(rt, &project, nothing(without_git(&e)), Vec::new())),
    };
    let mut finds = Finds::default();
    let (state, root) = root_of(&git, ws, &folder);
    if let Some(root) = root {
        finds.take(root);
    }
    // The walk does not enter what the guard denies.
    let (below, base) = (ws.below(&folder), folder.clone());
    let walk = discover::find_repos_except(&folder, move |dir| {
        dir.strip_prefix(&base).is_ok_and(|rel| below.denies(&rel.to_string_lossy()))
    });
    let mut found = walk.repos;
    let mut partial = walk.partial || found.len() > MAX_REPOS;
    found.truncate(MAX_REPOS);
    let checks = in_threads(&found, |r| access(&git, ws, &r.path));
    let mut nested: Vec<Candidate> = found
        .into_iter()
        .zip(checks)
        .filter_map(|(r, check)| {
            let kind = if r.kind == FoundKind::Submodule { RepoKind::Submodule } else { RepoKind::Nested };
            let (path, outcome) = outcome(&r.path, check)?;
            Some(Candidate { path, kind, parent: None, worktree: None, outcome })
        })
        .collect();
    nested.sort_by_key(|c| rel_of(&c.path, &folder).to_lowercase());
    nested.into_iter().for_each(|c| finds.take(c));

    // Each repository's worktrees, listed under it even when their folders are elsewhere.
    let rows = worktree_rows(rt, &project.id);
    let bases = finds.bases();
    let lists = in_threads(&bases, |(_, checkout)| git.worktree_list(checkout));
    let mut worktrees: Vec<(PathBuf, RepoId, WorktreeFacts)> = Vec::new();
    for ((base, checkout), entries) in bases.iter().zip(lists) {
        let Some(Ok(entries)) = entries else { continue };
        let top = &checkout.roots.top_level;
        for w in entries {
            if w.bare || w.prunable.is_some() || same_path(&w.path, top) || !w.path.is_dir() {
                continue;
            }
            worktrees.push((w.path.clone(), repo_id(base), worktree_facts(rt, &rows, &w, top)));
        }
    }
    let checks = in_threads(&worktrees, |(path, _, _)| access(&git, ws, path));
    for ((path, parent, facts), check) in worktrees.into_iter().zip(checks) {
        let Some((path, outcome)) = outcome(&path, check) else { continue };
        finds.take(Candidate { path, kind: RepoKind::Worktree, parent: Some(parent), worktree: Some(facts), outcome });
    }
    partial |= finds.found.len() > MAX_REPOS;
    finds.found.truncate(MAX_REPOS);
    let list = RepoList { folder: state, repos: Vec::new(), scanning: false, partial };
    Ok(view.settle(rt, &project, list, finds.found))
}

impl GitView {
    /// Registers what a look found, forgets what is not there any more, and keeps the list for
    /// the next start.
    fn settle(&self, rt: &Runtime, project: &Project, mut list: RepoList, found: Vec<Candidate>) -> RepoList {
        let folder = tidy(&project.path);
        let paths: Vec<PathBuf> = found.iter().map(|c| c.path.clone()).collect();
        let mut kept: HashSet<RepoId> = HashSet::new();
        let mut rows: Vec<ProjectRepo> = Vec::new();
        for c in found {
            let id = repo_id(&c.path);
            let (key, problem, who) = match c.outcome {
                Outcome::Open(checkout) => {
                    let key = path_key(&checkout.roots.git_dir);
                    let inner: Vec<String> = paths
                        .iter()
                        .filter(|p| !same_path(p, &c.path) && path_within(p, &c.path))
                        .map(|p| rel_of(p, &c.path))
                        .collect();
                    let worktree = c.worktree.as_ref().and_then(|w| w.worktree_id.clone());
                    self.register(&c.path, key.clone(), |f| {
                        f.projects.insert(project.id.clone(), Known { worktree, inner });
                    });
                    kept.insert(id.clone());
                    rows.push(ProjectRepo { path: c.path.clone(), kind: c.kind.as_str().to_string() });
                    let who = rt.git.git(rt).ok().map(|git| {
                        let who = rt.git_identities.identity(&git, &checkout, branch_of(&checkout.roots).as_deref());
                        rt.git_identities.note_seen(&checkout, &who);
                        who
                    });
                    (key, None, who)
                }
                Outcome::Problem(problem) => {
                    let git_dir = discover::git_dir(&c.path).unwrap_or_else(|| c.path.clone());
                    (path_key(&git_dir), Some(problem), None)
                }
            };
            list.repos.push(RepoView {
                id,
                key,
                name: folder_name(&c.path),
                rel: rel_of(&c.path, &folder),
                path: c.path.display().to_string(),
                kind: c.kind,
                parent: c.parent,
                worktree: c.worktree,
                identity: who,
                brief: None,
                head: None,
                problem,
            });
        }
        self.drop_others(&project.id, &kept);
        if let Err(e) = rt.store.set_project_repos(&project.id, &rows) {
            tracing::warn!(error = %e, "a project's repositories cannot be kept");
        }
        list
    }

    /// Takes the project from every checkout it does not list any more.
    fn drop_others(&self, project: &ProjectId, kept: &HashSet<RepoId>) {
        let mut repos = lock(&self.repos);
        repos.retain(|id, entry| {
            if kept.contains(id) {
                return true;
            }
            let mut facts = lock(&entry.facts);
            let was = facts.projects.remove(project).is_some();
            let stays = !was || facts.located || !facts.projects.is_empty();
            drop(facts);
            if !stays {
                self.ended(entry);
            }
            stays
        });
    }

    /// The list before the first look of this run: what the last one kept, else the folder's
    /// own repository. The walk that follows checks all of it.
    fn first(&self, rt: &Runtime, project: &Project) -> Result<RepoList, CommandError> {
        crate::workspace::refresh_rules(rt, &self.ws, &rt.adapter.config().paths)?;
        let nothing = |folder: FolderState| RepoList { folder, repos: Vec::new(), scanning: false, partial: false };
        if !project.path.is_dir() {
            return Ok(nothing(FolderState::Missing));
        }
        if let Some(reason) = self.ws.folder_refusal(&project.path) {
            return Ok(nothing(FolderState::Refused { reason }));
        }
        let folder = tidy(&project.path);
        let rows = worktree_rows(rt, &project.id);
        let kept = rt.store.project_repos(&project.id).unwrap_or_default();
        let mut list = nothing(FolderState::None);
        for row in kept {
            let (Some(kind), Some(git_dir)) = (RepoKind::parse(&row.kind), discover::git_dir(&row.path)) else {
                continue;
            };
            if self.ws.folder_refusal(&row.path).is_some() || reach::follow(&git_dir, &row.path).is_none() {
                continue;
            }
            let own = rows.iter().find(|w| same_path(&w.path, &row.path));
            let worktree = (kind == RepoKind::Worktree).then(|| WorktreeFacts {
                origin: worktree_origin(own, &row.path, &folder),
                worktree_id: own.map(|w| w.id.clone()),
                chats: worktree_chats(rt, own),
                locked: git_dir.join("locked").is_file(),
            });
            let entry = self.register(&row.path, path_key(&git_dir), |f| {
                f.projects.entry(project.id.clone()).or_default().worktree = own.map(|w| w.id.clone());
            });
            if kind == RepoKind::Root {
                list.folder = FolderState::Ok;
            }
            list.repos.push(RepoView {
                id: entry.id.clone(),
                key: entry.key.clone(),
                name: folder_name(&row.path),
                rel: rel_of(&row.path, &folder),
                path: row.path.display().to_string(),
                kind,
                parent: None,
                worktree,
                identity: None,
                brief: None,
                head: None,
                problem: None,
            });
        }
        if !list.repos.is_empty() {
            return Ok(list);
        }
        match rt.git.find(rt) {
            Ok(git) => {
                let (state, root) = root_of(&git, &self.ws, &folder);
                let found = root.into_iter().collect();
                Ok(self.settle(rt, project, nothing(state), found))
            }
            Err(e) => Ok(nothing(without_git(&e))),
        }
    }
}

/// A project's repositories as far as they are known, and a look through its folder behind them
/// when it is due.
pub fn list(rt: &Arc<Runtime>, view: &Arc<GitView>, id: &ProjectId, rescan: bool) -> Result<RepoList, CommandError> {
    let project = project_of(rt, id)?;
    let known = match view.known(id) {
        Some(list) => list,
        None => {
            let first = view.first(rt, &project)?;
            lock(&view.projects).entry(id.clone()).or_default().list.get_or_insert(first).clone()
        }
    };
    let (start, scanning) = {
        let mut projects = lock(&view.projects);
        let p = projects.entry(id.clone()).or_default();
        let due = rescan || !p.current || !view.watches.has(id);
        let start = due && !p.scanning;
        if start {
            p.scanning = true;
        } else if rescan {
            p.again = true;
        }
        (start, p.scanning)
    };
    if start {
        scan_behind(rt, view, id);
    }
    Ok(view.with_briefs(known, scanning))
}

/// Starts the look through a project's folder, unless one runs (then it runs again).
pub fn rescan(rt: &Arc<Runtime>, view: &Arc<GitView>, id: &ProjectId) {
    {
        let mut projects = lock(&view.projects);
        let p = projects.entry(id.clone()).or_default();
        if p.scanning {
            p.again = true;
            return;
        }
        p.scanning = true;
    }
    scan_behind(rt, view, id);
}

/// Looks through the folder until nobody asked for it again meanwhile.
fn scan_loop(rt: &Arc<Runtime>, view: &Arc<GitView>, project: &ProjectId) {
    loop {
        let watched = view.watches.has(project);
        let found = scan(rt, view, project);
        if found.as_ref().is_err_and(|e| e.kind == CommandErrorKind::NotFound) {
            // Removed meanwhile.
            return view.forget_project(project);
        }
        let list = found.unwrap_or_else(|e| RepoList {
            folder: FolderState::Broken { code: e.code.unwrap_or_else(|| "failed".into()), detail: e.message },
            repos: Vec::new(),
            scanning: false,
            partial: false,
        });
        let again = {
            let mut projects = lock(&view.projects);
            let p = projects.entry(project.clone()).or_default();
            p.scanning = std::mem::take(&mut p.again);
            p.scanning
        };
        take_scan(rt, view, project, list, Look { watched, again });
        if !again {
            return;
        }
    }
}

fn scan_behind(rt: &Arc<Runtime>, view: &Arc<GitView>, id: &ProjectId) {
    let (rt, held, project) = (Arc::clone(rt), Arc::clone(view), id.clone());
    let thread = std::thread::Builder::new().name("git-scan".into());
    if let Err(e) = thread.spawn(move || scan_loop(&rt, &held, &project)) {
        tracing::warn!(error = %e, "the look for repositories could not start");
        if let Some(p) = lock(&view.projects).get_mut(id) {
            p.scanning = false;
        }
    }
}

struct Look {
    /// The project was watched when the look began.
    watched: bool,
    /// Another look goes on.
    again: bool,
}

/// Keeps the result of a look, watches what it found and tells the project's watches.
fn take_scan(rt: &Arc<Runtime>, view: &Arc<GitView>, project: &ProjectId, list: RepoList, look: Look) {
    lock(&view.projects).entry(project.clone()).or_default().list = Some(list.clone());
    // The watch follows the new list before anybody hears of it.
    let watched = view.watches.retarget(rt, view, project) && look.watched;
    lock(&view.projects).entry(project.clone()).or_default().current = watched && !look.again;
    view.tell(project, &GitEvent::Repos { list: view.with_briefs(list, look.again) });
    // It was removed while its folder was looked through.
    if project_of(rt, project).is_err_and(|e| e.kind == CommandErrorKind::NotFound) {
        view.forget_project(project);
    }
}

/// Looks through a project's folder now and returns what it found. A look that is running
/// meanwhile may have missed what this one is for: it runs again.
pub fn scan_now(rt: &Arc<Runtime>, view: &Arc<GitView>, id: &ProjectId) -> Result<RepoList, CommandError> {
    let scanning = {
        let mut projects = lock(&view.projects);
        let p = projects.entry(id.clone()).or_default();
        p.again |= p.scanning;
        p.scanning
    };
    let watched = view.watches.has(id);
    let list = scan(rt, view, id)?;
    take_scan(rt, view, id, list.clone(), Look { watched, again: scanning });
    Ok(view.with_briefs(list, scanning))
}

/// The repositories of a project's folder: what is known at once, and `GitEvent::repos` when
/// the look through the folder is done. `rescan` looks again in any case.
#[tauri::command]
#[specta::specta]
pub async fn git_repos(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
    rescan: bool,
) -> Result<RepoList, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || list(&rt, &view, &project, rescan)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::tests::fixture;

    #[test]
    fn a_look_that_ends_after_its_project_was_removed_leaves_nothing() {
        let Some(f) = fixture() else { return };
        let id = &f.project.id;
        f.rt.store.delete_project(id).unwrap();
        f.view.forget_project(id);
        // The look was under way: it registers what it found, and ends.
        let entry = f.view.put_at(&f.repo, id);
        let list = RepoList { folder: FolderState::Ok, repos: Vec::new(), scanning: false, partial: false };
        take_scan(&f.rt, &f.view, id, list, Look { watched: false, again: false });
        assert!(f.view.known(id).is_none() && f.view.entries(id).is_empty());
        assert_eq!(f.view.entry(&entry.id).err().and_then(|e| e.code).as_deref(), Some("repoUnknown"));
    }

    #[test]
    fn what_took_too_long_is_left_out_for_a_while_only() {
        let (start, mut slow) = (Instant::now(), Slow::default());
        assert!(!slow.holds(start));
        assert!(!slow.tried(start, true), "once is no measure");
        assert!(slow.holds(start) && !slow.holds(start + SLOW_FIRST));
        // Ever later, up to the longest.
        assert!(slow.tried(start, true));
        assert!(slow.holds(start + SLOW_FIRST) && !slow.holds(start + SLOW_FIRST * 2));
        for _ in 0..40 {
            slow.tried(start, true);
        }
        assert!(!slow.holds(start + SLOW_LONGEST));
        slow.tried(start, false);
        assert!(!slow.holds(start));
        assert!(!slow.tried(start, true));
        assert!(!slow.holds(start + SLOW_FIRST));
    }
}
