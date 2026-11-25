//! Isolated worktree chats (brief §6.7; roadmap W2-11; docs/design/worktrees.md): the
//! worktree registry's IPC.
//!
//! - `worktree_plan` shows what "New chat in a worktree" would do: the branch, the folder
//!   (one location function, `monolith_git::location`), the hooks `git worktree add` will
//!   run with their resolved paths, the `.worktreeinclude` files it copies, the project's
//!   Monolith trust, and the worktrees the CLI made itself (listed read-only). Reads only.
//! - `worktree_create` makes the worktree on the user's click, on a new branch or on one that is
//!   there. It is refused with `trustRequired` until the project folder is trusted for exactly
//!   what it runs, because `git worktree add` runs the repository's hooks (hard constraint 10).
//!   The new worktree then asks for its own trust when its first chat starts (trust.rs).
//! - Both take a repository of the project, for a project with several; without one it is the
//!   repository the project folder is in.
//! - `worktree_removal_check` runs the BG-56 checks; `worktree_remove` runs them again and
//!   removes the worktree only when nothing blocks and the user confirmed every check that
//!   could not run. Links inside are removed as links first (`monolith_git::links`): git
//!   2.51 for Windows follows a junction under `worktree remove --force`. `git_worktree_check`
//!   runs the same checks, those about chats aside, for a worktree Monolith did not make.
//! - `worktree_open_folder` opens Explorer on it.
//!
//! git is the user's own `git.exe` (`git/state.rs`). Nothing here reaches a remote or commits;
//! the branch stays when the worktree goes.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use monolith_adapter_claude::adapter::normalize_cwd;
use monolith_adapter_claude::session::now;
use monolith_core::{PortRange, Project, ProjectId, Worktree, WorktreeId};
use monolith_git::location::{self, LOCATION};
use monolith_git::{Git, HookConsent, includes, links, path_within, ports, same_path};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::git::{GitView, git_error, lock};
use crate::runtime::{CommandError, Runtime};

/// Files of `.worktreeinclude` the plan lists by name (the total is given too).
const LISTED_INCLUDES: usize = 20;
/// Changed or untracked files a check lists by name.
const LISTED_FILES: usize = 50;

/// The worktree operations in flight.
#[derive(Default)]
pub struct WorktreeState {
    busy: Mutex<HashSet<String>>,
}

/// Releases a busy key when dropped.
pub(crate) struct Busy<'a> {
    state: &'a WorktreeState,
    key: String,
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        lock(&self.state.busy).remove(&self.key);
    }
}

impl WorktreeState {
    fn begin(&self, key: &str) -> Result<Busy<'_>, CommandError> {
        if !lock(&self.busy).insert(key.to_string()) {
            return Err(CommandError::refused("worktreeBusy", "a worktree operation is already running here"));
        }
        Ok(Busy { state: self, key: key.to_string() })
    }

    pub(crate) fn is_busy(&self, key: &str) -> bool {
        lock(&self.busy).contains(key)
    }
}

fn project_of(rt: &Runtime, id: &ProjectId) -> Result<Project, CommandError> {
    rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))
}

fn worktree_row(rt: &Runtime, id: &WorktreeId) -> Result<Worktree, CommandError> {
    rt.db()?.get_worktree(id)?.ok_or_else(|| CommandError::not_found(format!("no worktree {id}")))
}

/// A worktree a new chat of `project` may start in (session_start): the project's own,
/// not removed, not being removed, its folder there.
pub(crate) fn usable(rt: &Runtime, project: &Project, id: &WorktreeId) -> Result<Worktree, CommandError> {
    let w = worktree_row(rt, id)?;
    if w.project_id != project.id {
        return Err(CommandError::invalid(format!("worktree {id} is not a worktree of project {}", project.id)));
    }
    if w.is_removed() {
        return Err(CommandError::refused("worktreeRemoved", "this worktree was removed; its chats can only be read"));
    }
    if rt.worktrees.is_busy(id.as_str()) {
        return Err(CommandError::refused("worktreeBusy", "this worktree is being removed"));
    }
    if !w.chat_dir().is_dir() {
        return Err(CommandError::refused(
            "worktreeMissing",
            format!("the worktree folder is gone: {}", w.path.display()),
        ));
    }
    Ok(w)
}

/// True for a `.worktreeinclude` path with a brief §3.2 name in it (never copied).
fn protected_include(rel: &str) -> bool {
    rel.split(['/', '\\']).any(|part| {
        let n = part.to_ascii_lowercase();
        monolith_adapter_claude::profiles::SKIP_PREFIXES.iter().any(|p| {
            let stem = p.trim_end_matches('/');
            n == stem || (!p.ends_with('/') && n.starts_with(stem))
        })
    })
}

/// `folder` relative to `top` (backslashes; empty at the top), when inside it.
fn relative(folder: &Path, top: &Path) -> String {
    let f = folder.to_string_lossy().replace('/', "\\");
    let t = top.to_string_lossy().replace('/', "\\");
    let t = t.trim_end_matches('\\');
    match f.get(..t.len()) {
        Some(head) if head.eq_ignore_ascii_case(t) => f[t.len()..].trim_matches('\\').to_string(),
        _ => String::new(),
    }
}

/// The checkout a worktree is made from.
struct Checkout {
    folder: PathBuf,
    top: PathBuf,
    /// Where chats run below the worktree's top.
    subdir: String,
}

/// The checkout the project folder is in, or the main checkout of a repository it lists.
fn checkout_of(
    rt: &Runtime,
    view: &GitView,
    git: &Git,
    project: &Project,
    repo: Option<&str>,
) -> Result<Checkout, CommandError> {
    let folder = normalize_cwd(&project.path)
        .map_err(|_| CommandError::refused("projectMissing", "the project folder does not exist"))?;
    if let Some(id) = repo {
        let o = view.open(rt, id)?;
        if !o.entry.projects().contains(&project.id) {
            return Err(CommandError::refused("repoUnknown", "this repository is not one of the project"));
        }
        let main = git.worktrees(o.dir()).map_err(git_error)?.into_iter().next();
        let top = main.filter(|w| !w.bare).map_or_else(|| o.dir().to_path_buf(), |w| w.path);
        let top = normalize_cwd(&top).unwrap_or(top);
        if view.refuses(&top) {
            return Err(CommandError::refused("repoRefused", "Monolith does not open this repository's folder"));
        }
        // The project's trust covers hooks in its own folder (and of the repository around it).
        if !path_within(&top, &folder) && !path_within(&folder, &top) {
            return Err(CommandError::refused(
                "hooksUntrusted",
                "this repository is outside the project, so Monolith cannot run its git hooks; use your own terminal",
            ));
        }
        let subdir = relative(&folder, &top);
        return Ok(Checkout { folder: top.clone(), top, subdir });
    }
    let roots = git
        .repo_roots(&folder)
        .map_err(git_error)?
        .ok_or_else(|| CommandError::refused("notARepository", "the project folder is not inside a git repository"))?;
    if [&roots.top_level, &roots.git_dir, &roots.common_dir].into_iter().any(|folder| view.refuses(folder)) {
        return Err(CommandError::refused("repoRefused", "Monolith does not open this repository's folder"));
    }
    let top = normalize_cwd(&roots.top_level).unwrap_or(roots.top_level);
    let subdir = relative(&folder, &top);
    Ok(Checkout { folder, top, subdir })
}

/// The branch a worktree gets.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum WorktreeBranch {
    New {
        name: String,
    },
    /// A local branch no checkout has checked out.
    Existing {
        name: String,
    },
}

/// One base the user can start from.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BaseOption {
    pub name: String,
    /// The branch checked out in the project folder.
    pub current: bool,
    pub upstream: Option<String>,
}

/// A hook `git worktree add` will run.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HookView {
    /// `reference-transaction` or `post-checkout`.
    pub name: String,
    /// The file git runs (resolved through `core.hooksPath`).
    pub path: String,
}

/// A worktree the CLI made itself (`.claude\worktrees\*`): listed, never touched.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ForeignWorktree {
    pub path: String,
    pub branch: Option<String>,
    pub locked: bool,
}

/// What "New chat in a worktree" would do in a project (reads only).
#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorktreePlan {
    /// Why no worktree can be made: `projectMissing`, `notARepository`, `noCommits`,
    /// `repoUnknown`, `repoRefused`, `hooksUntrusted`, `gitMissing`, `gitTooOld`,
    /// `gitUnusable`, `gitFailed`; `None` when one can.
    pub problem: Option<String>,
    pub problem_detail: Option<String>,
    /// The `git.exe` that runs (absolute) and its version.
    pub git: Option<String>,
    pub git_version: Option<String>,
    /// The checkout the project lives in.
    pub checkout: Option<String>,
    pub bases: Vec<BaseOption>,
    /// The project folder's branch, else the first one.
    pub default_base: Option<String>,
    /// A fresh name per plan.
    pub name: String,
    /// `monolith/<name>`, for `worktree_create` unless the user calls it otherwise.
    pub branch: String,
    /// Where a worktree on that branch goes.
    pub path: String,
    /// `monolithHome` or `inRepo`.
    pub location: String,
    /// The hooks folder git uses here (`core.hooksPath` resolved).
    pub hooks_dir: Option<String>,
    /// The raw `core.hooksPath` setting, when set.
    pub hooks_path_setting: Option<String>,
    /// The hooks `git worktree add` will run, in order.
    pub hooks: Vec<HookView>,
    /// The project folder is trusted for chats (creation needs it first).
    pub trusted: bool,
    /// Ignored files `.worktreeinclude` copies (the first ones), and how many in all.
    pub includes: Vec<String>,
    pub includes_total: u32,
    /// The worktree gets its own ports.
    pub ports: Option<PortRange>,
    /// Worktrees the CLI created in this repository.
    pub cli_worktrees: Vec<ForeignWorktree>,
}

/// What `worktree_create` made.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeCreated {
    pub worktree: Worktree,
    /// `.worktreeinclude` files copied, and skipped (protected names, links, caps).
    pub copied: u32,
    pub skipped: u32,
    /// git reported a failure after making the worktree (a hook that failed); the worktree
    /// is registered so it can be removed.
    pub warning: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CheckState {
    /// Nothing found.
    Ok,
    /// Removal would lose work or disturb a session: refused.
    Blocks,
    /// Worth knowing; does not stop the removal.
    Warns,
    /// The check could not run: the user confirms it before removal.
    Unknown,
}

/// One BG-56 check.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemovalItem {
    /// `changes`, `untracked`, `submodules`, `commitsPastBase`, `unnamedCommits`, `unpushed`,
    /// `liveChats`, `cliWorktrees`, `outsideSessions`, `locked`, `savedApprovals`, `chats`.
    pub id: String,
    pub state: CheckState,
    pub count: u32,
    /// Files (relative, the first ones) or chat titles.
    pub items: Vec<String>,
    /// The lock reason, the upstream, or why the check could not run.
    pub detail: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemovalCheck {
    /// The worktree's folder.
    pub path: String,
    pub branch: Option<String>,
    /// Its row, when Monolith made it.
    pub worktree: Option<Worktree>,
    pub checks: Vec<RemovalItem>,
    /// Nothing blocks (checks that could not run still need the user's confirmation).
    pub can_remove: bool,
    /// The ids of the checks the user must confirm.
    pub needs_confirm: Vec<String>,
    /// The CLI's own worktrees of this repository (EnterWorktree leaves them locked), named
    /// in the dialog. Monolith never unlocks or removes one.
    pub cli_worktrees: Vec<ForeignWorktree>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemovalDone {
    /// Junctions and symbolic links removed as links before git removed the folder.
    pub links_removed: u32,
}

pub(crate) fn plan_blocking(
    rt: &Runtime,
    view: &GitView,
    project_id: &ProjectId,
    repo: Option<&str>,
) -> Result<WorktreePlan, CommandError> {
    let project = project_of(rt, project_id)?;
    let mut plan = WorktreePlan { location: LOCATION.code().to_string(), ..WorktreePlan::default() };
    let problem = |mut plan: WorktreePlan, e: CommandError| {
        plan.problem = e.code.clone().or(Some("gitFailed".into()));
        plan.problem_detail = Some(e.message);
        Ok(plan)
    };
    let git = match rt.git.git(rt) {
        Ok(g) => g,
        Err(e) => return problem(plan, e),
    };
    plan.git = Some(git.exe().display().to_string());
    plan.git_version = Some(git.version().to_string());
    let co = match checkout_of(rt, view, &git, &project, repo) {
        Ok(c) => c,
        Err(e) => return problem(plan, e),
    };
    plan.checkout = Some(co.top.display().to_string());
    let branches = git.branches(&co.top).map_err(git_error)?;
    if branches.is_empty() {
        plan.problem = Some("noCommits".into());
        plan.problem_detail = Some("the repository has no branch with a commit yet".into());
        return Ok(plan);
    }
    let current = git.current_branch(&co.folder).map_err(git_error)?;
    plan.bases = branches
        .iter()
        .map(|b| BaseOption {
            name: b.name.clone(),
            current: current.as_deref() == Some(b.name.as_str()),
            upstream: b.upstream.clone(),
        })
        .collect();
    plan.default_base = current.filter(|c| branches.iter().any(|b| &b.name == c)).or(Some(branches[0].name.clone()));
    let (name, path) = fresh_name(rt, &git, &co.top)?;
    plan.branch = location::branch_for(&name);
    plan.path = path.display().to_string();
    plan.name = name;
    let (hooks_dir, hooks) = git.hooks_for_add(&co.top).map_err(git_error)?;
    plan.hooks_dir = Some(hooks_dir.display().to_string());
    plan.hooks_path_setting = git.hooks_path_setting(&co.top).map_err(git_error)?;
    plan.hooks = hooks.into_iter().map(|h| HookView { name: h.name, path: h.path.display().to_string() }).collect();
    plan.trusted = crate::trust::require_trusted(rt, &project).is_ok();
    let files: Vec<String> =
        includes::candidates(&git, &co.top).map_err(git_error)?.into_iter().filter(|f| !protected_include(f)).collect();
    plan.includes_total = u32::try_from(files.len()).unwrap_or(u32::MAX);
    plan.includes = files.into_iter().take(LISTED_INCLUDES).collect();
    plan.ports = ports::pick(&taken_ports(rt)?, &|_| true);
    plan.cli_worktrees = cli_worktrees(&git, &co.top);
    Ok(plan)
}

/// The CLI's own worktrees of a checkout (`<checkout>\.claude\worktrees\*`, BG-52, BG-62).
fn cli_worktrees(git: &Git, top: &Path) -> Vec<ForeignWorktree> {
    cli_worktrees_under(git, top, &[top])
}

/// The CLI's own worktrees inside `roots`, as the repository at `top` lists them.
fn cli_worktrees_under(git: &Git, top: &Path, roots: &[&Path]) -> Vec<ForeignWorktree> {
    let homes: Vec<PathBuf> = roots.iter().map(|r| r.join(".claude").join("worktrees")).collect();
    let cli = |p: &Path| homes.iter().any(|h| path_within(p, h) && !same_path(p, h));
    git.worktrees(top)
        .unwrap_or_default()
        .into_iter()
        .filter(|w| cli(&w.path))
        .map(|w| ForeignWorktree { path: w.path.display().to_string(), branch: w.branch, locked: w.locked.is_some() })
        .collect()
}

/// The CLI's worktrees of the repository `w` belongs to: in its main checkout, and in `w`
/// itself (a chat there used EnterWorktree).
fn cli_worktrees_near(git: &Git, w: &Worktree) -> Vec<ForeignWorktree> {
    let top = if w.main_checkout.is_dir() { &w.main_checkout } else { &w.path };
    cli_worktrees_under(git, top, &[&w.main_checkout, &w.path])
}

fn taken_ports(rt: &Runtime) -> Result<Vec<PortRange>, CommandError> {
    Ok(rt.db()?.list_worktrees(None, false)?.into_iter().filter_map(|w| w.ports).collect())
}

/// A name whose branch and folder are both free.
fn fresh_name(rt: &Runtime, git: &Git, top: &Path) -> Result<(String, PathBuf), CommandError> {
    let root = rt.adapter.config().paths.worktrees();
    for _ in 0..8 {
        let name = location::new_name().map_err(git_error)?;
        let path = location::worktree_dir(LOCATION, &root, top, &name);
        if !path.exists() && !git.branch_exists(top, &location::branch_for(&name)).map_err(git_error)? {
            return Ok((name, path));
        }
    }
    Err(CommandError::refused("worktreeExists", "no free worktree name was found; try again"))
}

/// The folder of a worktree on `branch`: called after it, with a number when that is taken.
fn folder_for(rt: &Runtime, top: &Path, branch: &str) -> Result<PathBuf, CommandError> {
    let slug = location::slug(branch);
    let root = rt.adapter.config().paths.worktrees();
    let names = std::iter::once(slug.clone()).chain((2..100).map(|n| location::numbered(&slug, n)));
    names
        .map(|name| location::worktree_dir(LOCATION, &root, top, &name))
        .find(|path| !path.exists())
        .ok_or_else(|| CommandError::refused("worktreeExists", format!("the folder for {branch} exists already")))
}

fn create_blocking(
    rt: &Runtime,
    view: &GitView,
    project_id: &ProjectId,
    repo: Option<&str>,
    branch: &WorktreeBranch,
    base: &str,
) -> Result<WorktreeCreated, CommandError> {
    let _busy = rt.worktrees.begin(project_id.as_str())?;
    let project = project_of(rt, project_id)?;
    let git = rt.git.git(rt)?;
    let co = checkout_of(rt, view, &git, &project, repo)?;
    // `git worktree add` runs the repository's hooks: only after the project's own trust
    // (hard constraint 10). Nothing below runs before this.
    crate::trust::require_trusted(rt, &project)?;
    let (name, base) = match branch {
        WorktreeBranch::New { name } => {
            if !git.valid_branch_name(&co.top, name).map_err(git_error)? {
                return Err(CommandError::invalid(format!("not a branch name: {name:?}")));
            }
            if git.branch_exists(&co.top, name).map_err(git_error)? {
                return Err(CommandError::refused("worktreeExists", format!("a branch {name} exists already")));
            }
            (name, base)
        }
        WorktreeBranch::Existing { name } => {
            if !git.branch_exists(&co.top, name).map_err(git_error)? {
                return Err(CommandError::invalid(format!("no branch {name:?} in this repository")));
            }
            let taken = git.worktrees(&co.top).map_err(git_error)?;
            if let Some(w) = taken.iter().find(|w| w.branch.as_deref() == Some(name.as_str())) {
                return Err(CommandError::refused(
                    "branchInUse",
                    format!("{name} is checked out in {}", w.path.display()),
                ));
            }
            (name, name.as_str())
        }
    };
    let commit = git
        .commit_of(&co.top, base)
        .map_err(git_error)?
        .ok_or_else(|| CommandError::invalid(format!("no branch or commit {base:?} in this repository")))?;
    let path = folder_for(rt, &co.top, name)?;
    if LOCATION.needs_exclude() {
        location::ensure_excluded(&git, &co.top).map_err(git_error)?;
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| CommandError::refused("io", e.to_string()))?;
    }
    let range = ports::pick(&taken_ports(rt)?, &ports::bindable);
    let consent = HookConsent::after_trust_and_click();
    let mut warning = None;
    let added = match branch {
        WorktreeBranch::New { name } => git.worktree_add(&co.top, &path, name, &commit, &consent),
        WorktreeBranch::Existing { name } => git.worktree_add_branch(&co.top, &path, name, &consent),
    };
    if let Err(e) = added {
        // A failing post-checkout hook leaves the worktree made: keep it so it can be removed.
        let made = git.worktrees(&co.top).unwrap_or_default().iter().any(|w| same_path(&w.path, &path));
        if !made {
            return Err(git_error(e));
        }
        tracing::warn!(error = %e, "git worktree add reported a failure after making the worktree");
        warning = Some(e.to_string());
    }
    let report = match includes::candidates(&git, &co.top) {
        Ok(files) => includes::copy(&co.top, &path, &files, &protected_include),
        Err(e) => {
            tracing::warn!(error = %e, ".worktreeinclude files were not copied");
            includes::CopyReport::default()
        }
    };
    let worktree = Worktree {
        id: WorktreeId::new(format!("wt-{}", &uuid::Uuid::new_v4().simple().to_string()[..12])),
        project_id: project.id.clone(),
        path: normalize_cwd(&path).unwrap_or(path),
        branch: name.clone(),
        base: base.to_string(),
        base_commit: Some(commit),
        main_checkout: co.top.clone(),
        subdir: co.subdir.clone(),
        ports: range,
        created_at: now(),
        removed_at: None,
    };
    rt.db()?.upsert_worktree(&worktree)?;
    tracing::info!(
        worktree = %worktree.id,
        branch = %worktree.branch,
        copied = report.copied.len(),
        skipped = report.skipped.len(),
        "worktree created"
    );
    Ok(WorktreeCreated {
        worktree,
        copied: u32::try_from(report.copied.len()).unwrap_or(u32::MAX),
        skipped: u32::try_from(report.skipped.len()).unwrap_or(u32::MAX),
        warning,
    })
}

fn item(id: &str, state: CheckState) -> RemovalItem {
    RemovalItem { id: id.to_string(), state, count: 0, items: Vec::new(), detail: None }
}

fn listed(id: &str, files: Vec<String>) -> RemovalItem {
    let count = u32::try_from(files.len()).unwrap_or(u32::MAX);
    RemovalItem {
        id: id.to_string(),
        state: if files.is_empty() { CheckState::Ok } else { CheckState::Blocks },
        count,
        items: files.into_iter().take(LISTED_FILES).collect(),
        detail: None,
    }
}

fn unknown(id: &str, why: &str) -> RemovalItem {
    RemovalItem { detail: Some(why.to_string()), ..item(id, CheckState::Unknown) }
}

/// What would be lost of the files in the worktree at `path`.
fn file_checks(git: &Git, path: &Path) -> Vec<RemovalItem> {
    let mut out = Vec::new();
    match git.status(path) {
        Ok(s) => {
            out.push(listed("changes", s.changed.iter().map(|c| c.path.clone()).collect()));
            out.push(listed("untracked", s.untracked.clone()));
        }
        Err(e) => {
            let why = e.to_string();
            for id in ["changes", "untracked"] {
                out.push(unknown(id, &why));
            }
        }
    }
    out.push(match git.submodules_with_work(path) {
        Ok(list) => listed("submodules", list),
        Err(e) => unknown("submodules", &e.to_string()),
    });
    out
}

fn unpushed_check(git: &Git, path: &Path, base: Option<&str>) -> RemovalItem {
    match git.unpushed(path, base) {
        Ok(u) => RemovalItem {
            count: u.count,
            detail: u.upstream.clone(),
            ..item("unpushed", if u.count > 0 { CheckState::Warns } else { CheckState::Ok })
        },
        Err(e) => unknown("unpushed", &e.to_string()),
    }
}

/// The lock of the worktree at `path`, as the repository at `main` lists it.
fn lock_check(git: &Git, main: &Path, path: &Path) -> RemovalItem {
    let reason = git
        .worktrees(main)
        .or_else(|_| git.worktrees(path))
        .map(|list| list.into_iter().find(|e| same_path(&e.path, path)).and_then(|e| e.locked));
    match reason {
        Ok(Some(reason)) => RemovalItem {
            count: 1,
            detail: (!reason.is_empty()).then_some(reason),
            ..item("locked", CheckState::Blocks)
        },
        Ok(None) => item("locked", CheckState::Ok),
        Err(e) => unknown("locked", &e.to_string()),
    }
}

/// Approvals saved in the worktree go with it (BG-53).
fn approvals_check(folder: &Path) -> Option<RemovalItem> {
    let local = folder.join(".claude").join("settings.local.json");
    local.is_file().then(|| RemovalItem { count: 1, ..item("savedApprovals", CheckState::Warns) })
}

/// The BG-56 checks of a worktree (reads only).
fn checks(rt: &Runtime, git: &Git, w: &Worktree) -> Result<Vec<RemovalItem>, CommandError> {
    let mut out = file_checks(git, &w.path);
    match w.base_commit.as_deref().map(|b| git.count_commits(&w.path, b, "HEAD")) {
        Some(Ok(n)) => out.push(RemovalItem {
            count: n,
            detail: Some(w.base.clone()),
            ..item("commitsPastBase", if n > 0 { CheckState::Warns } else { CheckState::Ok })
        }),
        Some(Err(e)) => out.push(unknown("commitsPastBase", &e.to_string())),
        None => out.push(unknown("commitsPastBase", "the base commit was not recorded")),
    }
    out.push(unpushed_check(git, &w.path, w.base_commit.as_deref()));
    let chats = rt.db()?.sessions_in_worktree(&w.id)?;
    let live: Vec<String> = chats
        .iter()
        .filter(|s| rt.sessions.find(&s.id).is_some_and(|l| l.chat.is_running()))
        .map(|s| if s.title.is_empty() { s.id.to_string() } else { s.title.clone() })
        .collect();
    out.push(listed("liveChats", live));
    // A CLI worktree inside this one would go with the folder, its uncommitted work too.
    let inside = cli_worktrees_near(git, w).into_iter().filter(|c| path_within(Path::new(&c.path), &w.path));
    out.push(listed("cliWorktrees", inside.map(|c| relative(Path::new(&c.path), &w.path)).collect()));
    // Terminals and the CLI's agent view are not visible from here (BG-56: say so).
    out.push(unknown("outsideSessions", "sessions started outside Monolith cannot be seen"));
    out.push(lock_check(git, &w.main_checkout, &w.path));
    out.extend(approvals_check(&w.chat_dir()));
    if !chats.is_empty() {
        out.push(RemovalItem {
            count: u32::try_from(chats.len()).unwrap_or(u32::MAX),
            ..item("chats", CheckState::Warns)
        });
    }
    Ok(out)
}

fn removable(rt: &Runtime, id: &WorktreeId) -> Result<(Worktree, Arc<Git>), CommandError> {
    let w = worktree_row(rt, id)?;
    if w.is_removed() {
        return Err(CommandError::refused("worktreeRemoved", "this worktree was removed already"));
    }
    Ok((w, rt.git.git(rt)?))
}

fn check_blocking(rt: &Runtime, id: &WorktreeId) -> Result<RemovalCheck, CommandError> {
    let (w, git) = removable(rt, id)?;
    let checks = if w.path.is_dir() { checks(rt, &git, &w)? } else { Vec::new() };
    let cli = cli_worktrees_near(&git, &w);
    Ok(summary(&w.path.clone(), Some(w.branch.clone()), Some(w), checks, cli))
}

fn summary(
    path: &Path,
    branch: Option<String>,
    worktree: Option<Worktree>,
    checks: Vec<RemovalItem>,
    cli_worktrees: Vec<ForeignWorktree>,
) -> RemovalCheck {
    let can_remove = !checks.iter().any(|c| c.state == CheckState::Blocks);
    let needs_confirm = checks.iter().filter(|c| c.state == CheckState::Unknown).map(|c| c.id.clone()).collect();
    let path = path.display().to_string();
    RemovalCheck { path, branch, worktree, checks, can_remove, needs_confirm, cli_worktrees }
}

/// The checks of a worktree Monolith did not make, by its folder as the repository lists it.
pub(crate) fn check_listed(rt: &Runtime, view: &GitView, repo: &str, path: &str) -> Result<RemovalCheck, CommandError> {
    let o = view.open(rt, repo)?;
    let list = o.git.worktrees(o.dir()).map_err(git_error)?;
    let main = list.first().map_or_else(|| o.dir().to_path_buf(), |w| w.path.clone());
    let asked = Path::new(path);
    let w = list
        .iter()
        .skip(1)
        .find(|w| same_path(&w.path, asked))
        .ok_or_else(|| CommandError::refused("gone", "the repository does not list this worktree any more"))?;
    if w.path.is_dir() && view.refuses(&w.path) {
        return Err(CommandError::refused("repoRefused", "Monolith does not open this folder"));
    }
    let top = if main.is_dir() { main } else { o.dir().to_path_buf() };
    let cli = cli_worktrees_under(&o.git, &top, &[&top, &w.path]);
    if !w.path.is_dir() {
        return Ok(summary(&w.path, w.branch.clone(), None, vec![lock_check(&o.git, &top, &w.path)], cli));
    }
    let mut checks = file_checks(&o.git, &w.path);
    if w.branch.is_none() {
        // Nothing but this worktree's HEAD holds them.
        checks.push(match o.git.unnamed_commits(&w.path) {
            Ok(n) => RemovalItem {
                count: n,
                ..item("unnamedCommits", if n > 0 { CheckState::Blocks } else { CheckState::Ok })
            },
            Err(e) => unknown("unnamedCommits", &e.to_string()),
        });
    }
    checks.push(unpushed_check(&o.git, &w.path, None));
    let inside = cli.iter().filter(|c| {
        let c = Path::new(&c.path);
        path_within(c, &w.path) && !same_path(c, &w.path)
    });
    checks.push(listed("cliWorktrees", inside.map(|c| relative(Path::new(&c.path), &w.path)).collect()));
    checks.push(unknown("outsideSessions", "sessions started outside Monolith cannot be seen"));
    checks.push(lock_check(&o.git, &top, &w.path));
    checks.extend(approvals_check(&w.path));
    Ok(summary(&w.path, w.branch.clone(), None, checks, cli))
}

fn remove_blocking(rt: &Runtime, id: &WorktreeId, confirmed: &[String]) -> Result<RemovalDone, CommandError> {
    let _busy = rt.worktrees.begin(id.as_str())?;
    let (w, git) = removable(rt, id)?;
    let repo = if w.main_checkout.is_dir() { w.main_checkout.clone() } else { w.path.clone() };
    if !w.path.is_dir() {
        // The folder is gone already: forget it in git and here.
        git.worktree_prune(&repo).map_err(git_error)?;
        rt.db()?.set_worktree_removed(&w.id, now())?;
        return Ok(RemovalDone { links_removed: 0 });
    }
    // The checks run again at the click: what the dialog showed may be stale.
    let check = summary(&w.path, Some(w.branch.clone()), Some(w.clone()), checks(rt, &git, &w)?, Vec::new());
    if !check.can_remove {
        let blocking: Vec<&str> =
            check.checks.iter().filter(|c| c.state == CheckState::Blocks).map(|c| c.id.as_str()).collect();
        return Err(CommandError::refused(
            "worktreeNotClean",
            format!("the worktree cannot be removed yet: {}", blocking.join(", ")),
        ));
    }
    if let Some(missing) = check.needs_confirm.iter().find(|c| !confirmed.contains(c)) {
        return Err(CommandError::refused(
            "confirmationNeeded",
            format!("confirm the check that could not run: {missing}"),
        ));
    }
    let removed = links::remove_links(&w.path).map_err(|e| CommandError::refused("linksUnremovable", e.to_string()))?;
    if let Err(e) = git.worktree_remove(&repo, &w.path, !removed.is_empty()) {
        if w.path.exists() {
            return Err(git_error(e));
        }
        git.worktree_prune(&repo).map_err(git_error)?;
    }
    if let Some(parent) = w.path.parent()
        && path_within(parent, &rt.adapter.config().paths.worktrees())
    {
        // `<repo-hash>\` goes once it is empty; never anything with content.
        let _ = std::fs::remove_dir(parent);
    }
    rt.db()?.set_worktree_removed(&w.id, now())?;
    tracing::info!(worktree = %w.id, links = removed.len(), "worktree removed");
    Ok(RemovalDone { links_removed: u32::try_from(removed.len()).unwrap_or(u32::MAX) })
}

async fn blocking<T: Send + 'static>(
    rt: &State<'_, Arc<Runtime>>,
    f: impl FnOnce(&Runtime) -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    let rt = Arc::clone(rt);
    tauri::async_runtime::spawn_blocking(move || f(&rt)).await.map_err(CommandError::join)?
}

/// What "New chat in a worktree" would do in `project_id`, in one of its repositories or in the
/// one its folder is in (reads only; runs no hook).
#[tauri::command]
#[specta::specta]
pub async fn worktree_plan(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project_id: ProjectId,
    repo: Option<String>,
) -> Result<WorktreePlan, CommandError> {
    let view = Arc::clone(&view);
    blocking(&rt, move |rt| plan_blocking(rt, &view, &project_id, repo.as_deref())).await
}

/// Makes the worktree (the user's click in the create dialog): on a new branch from `base`, or
/// on a branch that is there (`base` is not used then). Refused with `trustRequired` until the
/// project folder is trusted, with `worktreeExists` when the branch is there already, with
/// `branchInUse` when another checkout has it, and with git's codes.
#[tauri::command]
#[specta::specta]
pub async fn worktree_create(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project_id: ProjectId,
    repo: Option<String>,
    branch: WorktreeBranch,
    base: String,
) -> Result<WorktreeCreated, CommandError> {
    let view = Arc::clone(&view);
    blocking(&rt, move |rt| create_blocking(rt, &view, &project_id, repo.as_deref(), &branch, &base)).await
}

/// The checks before a worktree Monolith did not make is removed (reads only). `path` is one
/// the repository lists.
#[tauri::command]
#[specta::specta]
pub async fn git_worktree_check(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    path: String,
) -> Result<RemovalCheck, CommandError> {
    let view = Arc::clone(&view);
    blocking(&rt, move |rt| check_listed(rt, &view, &repo, &path)).await
}

/// Monolith worktrees (of one project, or all), removed ones included (their chats still
/// show the branch).
#[tauri::command]
#[specta::specta]
pub async fn worktree_list(
    rt: State<'_, Arc<Runtime>>,
    project_id: Option<ProjectId>,
) -> Result<Vec<Worktree>, CommandError> {
    blocking(&rt, move |rt| Ok(rt.db()?.list_worktrees(project_id.as_ref(), true)?)).await
}

/// The BG-56 checks before "Remove worktree…" (reads only).
#[tauri::command]
#[specta::specta]
pub async fn worktree_removal_check(
    rt: State<'_, Arc<Runtime>>,
    worktree_id: WorktreeId,
) -> Result<RemovalCheck, CommandError> {
    blocking(&rt, move |rt| check_blocking(rt, &worktree_id)).await
}

/// Removes the worktree on the user's click: the checks run again; refused with
/// `worktreeNotClean` while one blocks and `confirmationNeeded` while a check that could
/// not run is not in `confirmed`. The branch stays.
#[tauri::command]
#[specta::specta]
pub async fn worktree_remove(
    rt: State<'_, Arc<Runtime>>,
    worktree_id: WorktreeId,
    confirmed: Vec<String>,
) -> Result<RemovalDone, CommandError> {
    blocking(&rt, move |rt| remove_blocking(rt, &worktree_id, &confirmed)).await
}

/// Opens Explorer on the worktree's folder.
#[tauri::command]
#[specta::specta]
pub async fn worktree_open_folder(rt: State<'_, Arc<Runtime>>, worktree_id: WorktreeId) -> Result<(), CommandError> {
    blocking(&rt, move |rt| {
        let w = worktree_row(rt, &worktree_id)?;
        crate::platform::open_folder(&w.chat_dir()).map_err(|e| CommandError::refused("worktreeMissing", e.to_string()))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::tests::{isolated_env, plain_repo};
    use monolith_core::Paths;

    /// Test setup only (commits happen in temporary repositories).
    fn run_git(env: &[(String, String)], exe: &Path, dir: &Path, args: &[&str]) {
        let (ok, text) = crate::git::tests::run_git(exe, env, dir, args);
        assert!(ok, "git {args:?}: {text}");
    }

    struct Fixture {
        tmp: tempfile::TempDir,
        rt: Arc<Runtime>,
        view: Arc<GitView>,
        project: Project,
        repo: PathBuf,
        hook_log: PathBuf,
        env: Vec<(String, String)>,
        exe: PathBuf,
    }

    impl Fixture {
        fn git(&self, dir: &Path, args: &[&str]) {
            run_git(&self.env, &self.exe, dir, args);
        }
    }

    /// A repository like this one: `core.hooksPath = .githooks` with a post-checkout hook
    /// that logs each run, a `.worktreeinclude` and ignored files, registered as a project.
    /// `None` when the machine has no usable git.
    fn fixture() -> Option<Fixture> {
        let tmp = tempfile::tempdir().unwrap();
        let env = isolated_env(tmp.path());
        let git = match Git::discover(env.clone()) {
            Ok(g) => g,
            Err(e) => {
                eprintln!("no usable git ({e}); skipped");
                return None;
            }
        };
        let exe = git.exe().to_path_buf();
        let repo = tmp.path().join("repo");
        std::fs::create_dir_all(repo.join("src")).unwrap();
        std::fs::create_dir_all(repo.join(".githooks")).unwrap();
        std::fs::write(repo.join("src").join("lib.rs"), "pub fn f() {}\n").unwrap();
        std::fs::write(repo.join(".gitignore"), ".env\ntarget/\n.credentials.json\n").unwrap();
        std::fs::write(repo.join(".worktreeinclude"), ".env\n.credentials.json\n").unwrap();
        let hook_log = tmp.path().join("hook.log");
        let log = hook_log.display().to_string().replace('\\', "/");
        let hook = format!("#!/bin/sh\necho ran >> '{log}'\n");
        std::fs::write(repo.join(".githooks").join("post-checkout"), hook).unwrap();
        run_git(&env, &exe, &repo, &["init", "-q", "-b", "main"]);
        run_git(&env, &exe, &repo, &["config", "core.hooksPath", ".githooks"]);
        run_git(&env, &exe, &repo, &["add", "-A"]);
        run_git(&env, &exe, &repo, &["commit", "-q", "-m", "init"]);
        std::fs::write(repo.join(".env"), "DEV=1\n").unwrap();
        std::fs::write(repo.join(".credentials.json"), "{}").unwrap();
        let paths = Paths { root: tmp.path().join("dh") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        rt.git.set_git(git);
        let view = Arc::new(GitView::new(crate::workspace::create(&paths, &[])));
        let project = Project { id: ProjectId::new("p1"), name: "repo".into(), path: repo.clone(), repo: None };
        rt.db().unwrap().upsert_project(&project).unwrap();
        Some(Fixture { tmp, rt, view, project, repo, hook_log, env, exe })
    }

    fn trust_project(f: &Fixture) {
        let s = crate::trust::status_of(&f.rt, &f.project.id, None, None).unwrap();
        crate::trust::accept(&f.rt, &f.project.id, &s.fingerprint, None, None).unwrap();
    }

    fn plan(f: &Fixture) -> WorktreePlan {
        plan_blocking(&f.rt, &f.view, &f.project.id, None).unwrap()
    }

    fn create_on(f: &Fixture, repo: Option<&str>, branch: WorktreeBranch) -> Result<WorktreeCreated, CommandError> {
        create_blocking(&f.rt, &f.view, &f.project.id, repo, &branch, "main")
    }

    fn new_branch(name: &str) -> WorktreeBranch {
        WorktreeBranch::New { name: name.into() }
    }

    fn create(f: &Fixture) -> WorktreeCreated {
        create_on(f, None, new_branch(&plan(f).branch)).unwrap()
    }

    fn check_of(check: &RemovalCheck, id: &str) -> RemovalItem {
        check.checks.iter().find(|c| c.id == id).cloned().unwrap_or_else(|| panic!("no check {id}"))
    }

    #[test]
    fn creation_waits_for_the_projects_trust_and_names_the_hook() {
        let Some(f) = fixture() else { return };
        let plan = self::plan(&f);
        assert_eq!(plan.problem, None, "{:?}", plan.problem_detail);
        assert!(!plan.trusted);
        assert_eq!(plan.default_base.as_deref(), Some("main"));
        assert!(plan.branch.starts_with("monolith/") && plan.path.ends_with(&plan.name));
        assert!(path_within(Path::new(&plan.path), &f.rt.adapter.config().paths.worktrees()));
        assert_eq!(plan.location, "monolithHome");
        // Before the project's trust: refused, and nothing ran or was made.
        let err = create_on(&f, None, new_branch(&plan.branch)).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("trustRequired"));
        assert!(!f.hook_log.exists(), "the hook must not run before the trust");
        assert!(!Path::new(&plan.path).exists());
        // After it, the dialog names the hook and its resolved path.
        trust_project(&f);
        let plan = self::plan(&f);
        assert!(plan.trusted);
        assert_eq!(plan.hooks_path_setting.as_deref(), Some(".githooks"));
        assert_eq!(plan.hooks.len(), 1);
        assert_eq!(plan.hooks[0].name, "post-checkout");
        let fixture_hook = f.repo.join(".githooks").join("post-checkout");
        assert!(same_path(Path::new(&plan.hooks[0].path), &fixture_hook), "{:?}", plan.hooks);
        assert_eq!(plan.includes, [".env"], "protected names are never offered");
        assert_eq!(plan.includes_total, 1);

        let made = create_on(&f, None, new_branch(&plan.branch)).unwrap();
        let w = &made.worktree;
        assert_eq!(w.branch, plan.branch);
        assert_eq!(made.warning, None);
        assert!(w.path.join("src").join("lib.rs").is_file());
        assert_eq!(std::fs::read_to_string(&f.hook_log).unwrap().trim(), "ran", "the hook ran once");
        assert_eq!(std::fs::read_to_string(w.path.join(".env")).unwrap(), "DEV=1\n");
        assert!(!w.path.join(".credentials.json").exists(), "never a brief 3.2 name");
        assert_eq!((made.copied, made.skipped), (1, 1));
        assert!(w.ports.is_some());
        assert!(same_path(&w.main_checkout, &f.repo));
        let git = f.rt.git.git(&f.rt).unwrap();
        assert!(git.branch_exists(&f.repo, &w.branch).unwrap());
        // The out-of-repo location needs no exclude line (the in-repo one is tested in
        // monolith_git::location).
        let exclude = f.repo.join(".git").join("info").join("exclude");
        assert!(!std::fs::read_to_string(exclude).unwrap_or_default().contains(location::EXCLUDE_LINE));
        assert_eq!(f.rt.db().unwrap().list_worktrees(Some(&f.project.id), false).unwrap(), vec![w.clone()]);
        // The same name again: refused.
        let again = create_on(&f, None, new_branch(&plan.branch)).unwrap_err();
        assert_eq!(again.code.as_deref(), Some("worktreeExists"));
    }

    #[test]
    fn the_worktree_folder_asks_for_its_own_trust() {
        let Some(f) = fixture() else { return };
        trust_project(&f);
        let w = create(&f).worktree;
        let err = crate::trust::require_trusted_in(&f.rt, &f.project, Some(&w)).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("trustRequired"));
        let s = crate::trust::status_of(&f.rt, &f.project.id, None, Some(&w.id)).unwrap();
        assert!(!s.trusted);
        assert!(same_path(Path::new(&s.folder), &w.chat_dir()));
        crate::trust::accept(&f.rt, &f.project.id, &s.fingerprint, None, Some(&w.id)).unwrap();
        assert!(crate::trust::require_trusted_in(&f.rt, &f.project, Some(&w)).is_ok());
        assert!(crate::trust::require_trusted(&f.rt, &f.project).is_ok(), "the project's own trust stays");
        assert!(usable(&f.rt, &f.project, &w.id).is_ok());
    }

    #[test]
    fn removal_is_refused_with_the_changed_files_listed() {
        let Some(f) = fixture() else { return };
        trust_project(&f);
        let w = create(&f).worktree;
        std::fs::write(w.path.join("src").join("lib.rs"), "changed\n").unwrap();
        std::fs::write(w.path.join("notes.md"), "new\n").unwrap();
        let check = check_blocking(&f.rt, &w.id).unwrap();
        assert!(!check.can_remove);
        assert_eq!(check_of(&check, "changes").state, CheckState::Blocks);
        assert_eq!(check_of(&check, "changes").items, ["src/lib.rs"]);
        assert_eq!(check_of(&check, "untracked").items, ["notes.md"]);
        assert_eq!(check_of(&check, "outsideSessions").state, CheckState::Unknown);
        assert_eq!(check_of(&check, "locked").state, CheckState::Ok);
        assert_eq!(check_of(&check, "liveChats").state, CheckState::Ok);
        assert_eq!(check.needs_confirm, ["outsideSessions"]);
        let err = remove_blocking(&f.rt, &w.id, &["outsideSessions".into()]).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("worktreeNotClean"));
        assert!(err.message.contains("changes") && err.message.contains("untracked"), "{}", err.message);
        assert!(w.path.join("notes.md").is_file(), "nothing was removed");
        // A commit past the base only warns: the branch keeps it.
        std::fs::remove_file(w.path.join("notes.md")).unwrap();
        f.git(&w.path, &["commit", "-q", "-am", "work"]);
        let check = check_blocking(&f.rt, &w.id).unwrap();
        assert!(check.can_remove, "{:?}", check.checks);
        let past = check_of(&check, "commitsPastBase");
        assert_eq!((past.state, past.count), (CheckState::Warns, 1));
        // A lock blocks.
        f.git(&f.repo, &["worktree", "lock", "--reason", "on a USB disk", &w.path.display().to_string()]);
        let locked = check_of(&check_blocking(&f.rt, &w.id).unwrap(), "locked");
        assert_eq!((locked.state, locked.detail.as_deref()), (CheckState::Blocks, Some("on a USB disk")));
        f.git(&f.repo, &["worktree", "unlock", &w.path.display().to_string()]);
        // The check that could not run must be confirmed.
        let err = remove_blocking(&f.rt, &w.id, &[]).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("confirmationNeeded"));
        remove_blocking(&f.rt, &w.id, &["outsideSessions".into()]).unwrap();
        assert!(!w.path.exists());
        let git = f.rt.git.git(&f.rt).unwrap();
        assert!(git.branch_exists(&f.repo, &w.branch).unwrap(), "the branch stays");
        assert!(f.rt.db().unwrap().get_worktree(&w.id).unwrap().unwrap().is_removed());
        assert_eq!(usable(&f.rt, &f.project, &w.id).unwrap_err().code.as_deref(), Some("worktreeRemoved"));
        assert_eq!(check_blocking(&f.rt, &w.id).unwrap_err().code.as_deref(), Some("worktreeRemoved"));
    }

    /// A repository inside that `.gitmodules` does not list: git says nothing of the work in it,
    /// and the folder would take it along.
    #[test]
    fn work_in_a_repository_inside_blocks_the_removal_whatever_lists_it() {
        let Some(f) = fixture() else { return };
        let git = f.rt.git.git(&f.rt).unwrap();
        plain_repo(&git, f.tmp.path(), &f.repo.join("linked"));
        f.git(&f.repo, &["add", "linked"]);
        f.git(&f.repo, &["commit", "-q", "-m", "linked"]);
        trust_project(&f);
        let w = create(&f).worktree;
        let inside = w.path.join("linked");
        f.git(&w.path, &["clone", "-q", &f.repo.join("linked").display().to_string(), "linked"]);
        let check = check_blocking(&f.rt, &w.id).unwrap();
        assert!(check.can_remove, "nothing is lost yet: {:?}", check.checks);
        std::fs::write(inside.join("notes.md"), "new\n").unwrap();
        let check = check_blocking(&f.rt, &w.id).unwrap();
        assert_eq!(check_of(&check, "submodules").items, ["linked"]);
        assert!(!check.can_remove);
        let err = remove_blocking(&f.rt, &w.id, &["outsideSessions".into()]).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("worktreeNotClean"));
        assert!(inside.join("notes.md").is_file());
    }

    /// F18 (V1, c4-enterworktree:41): EnterWorktree leaves `.claude\worktrees\<name>` on the
    /// branch `worktree-<name>`, locked. The dialog names it; one inside the worktree blocks.
    #[test]
    fn removal_names_the_clis_worktrees_as_locked_and_keeps_one_inside() {
        let Some(f) = fixture() else { return };
        trust_project(&f);
        let w = create(&f).worktree;
        let enter = |top: &Path, name: &str| {
            let path = top.join(".claude").join("worktrees").join(name);
            f.git(top, &["worktree", "add", "-q", "-b", &format!("worktree-{name}"), &path.display().to_string()]);
            f.git(top, &["worktree", "lock", "--reason", "claude", &path.display().to_string()]);
            path
        };
        let beside = enter(&f.repo, "v1wt");
        let check = check_blocking(&f.rt, &w.id).unwrap();
        assert!(check.can_remove, "one in the main checkout is only named: {:?}", check.checks);
        assert_eq!(check_of(&check, "locked").state, CheckState::Ok, "this worktree itself is not locked");
        assert_eq!(check_of(&check, "cliWorktrees").state, CheckState::Ok);
        let [named] = &check.cli_worktrees[..] else { panic!("{:?}", check.cli_worktrees) };
        assert!(same_path(Path::new(&named.path), &beside));
        assert_eq!((named.branch.as_deref(), named.locked), (Some("worktree-v1wt"), true));
        // Inside this worktree, in an ignored folder: git itself would not see it.
        std::fs::write(f.repo.join(".git").join("info").join("exclude"), ".claude/\n").unwrap();
        let inside = enter(&w.path, "nested");
        std::fs::write(inside.join("notes.md"), "new\n").unwrap();
        let check = check_blocking(&f.rt, &w.id).unwrap();
        assert_eq!(check_of(&check, "untracked").state, CheckState::Ok);
        let nested = check_of(&check, "cliWorktrees");
        assert_eq!(nested.state, CheckState::Blocks);
        assert_eq!(nested.items, [Path::new(".claude").join("worktrees").join("nested").display().to_string()]);
        assert_eq!(check.cli_worktrees.len(), 2);
        assert!(!check.can_remove);
        let err = remove_blocking(&f.rt, &w.id, &["outsideSessions".into()]).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("worktreeNotClean"));
        assert!(inside.join("notes.md").is_file() && beside.is_dir());
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_inside_the_worktree_leaves_its_target_untouched() {
        let Some(f) = fixture() else { return };
        trust_project(&f);
        let w = create(&f).worktree;
        let precious = f.repo.parent().unwrap().join("precious");
        std::fs::create_dir_all(&precious).unwrap();
        std::fs::write(precious.join("keep.txt"), "keep").unwrap();
        // In an ignored folder, where package managers put theirs (node_modules).
        std::fs::create_dir_all(w.path.join("target")).unwrap();
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(w.path.join("target").join("link"))
            .arg(&precious)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        let check = check_blocking(&f.rt, &w.id).unwrap();
        assert!(check.can_remove, "{:?}", check.checks);
        let done = remove_blocking(&f.rt, &w.id, &["outsideSessions".into()]).unwrap();
        assert_eq!(done.links_removed, 1);
        assert!(!w.path.exists());
        assert_eq!(std::fs::read_to_string(precious.join("keep.txt")).unwrap(), "keep", "the target is untouched");
    }

    #[test]
    fn a_worktree_takes_a_branch_that_is_there_or_one_of_another_name() {
        let Some(f) = fixture() else { return };
        trust_project(&f);
        f.git(&f.repo, &["branch", "feature/Resize"]);
        let made = create_on(&f, None, WorktreeBranch::Existing { name: "feature/Resize".into() }).unwrap();
        let w = made.worktree;
        assert_eq!((w.branch.as_str(), w.base.as_str()), ("feature/Resize", "feature/Resize"));
        assert!(w.path.ends_with("feature-resize") && w.path.join("src").join("lib.rs").is_file());
        assert_eq!(std::fs::read_to_string(&f.hook_log).unwrap().lines().count(), 1, "the hook ran for it too");
        // It is checked out now; so is main.
        for name in ["feature/Resize", "main"] {
            let again = create_on(&f, None, WorktreeBranch::Existing { name: name.into() });
            assert_eq!(again.unwrap_err().code.as_deref(), Some("branchInUse"), "{name}");
        }
        let missing = create_on(&f, None, WorktreeBranch::Existing { name: "nope".into() });
        assert!(missing.is_err());
        // Another name with the same folder name gets a number.
        let made = create_on(&f, None, new_branch("feature-resize")).unwrap();
        assert!(made.worktree.path.ends_with("feature-resize-2"), "{:?}", made.worktree.path);
        assert_eq!(made.worktree.branch, "feature-resize");
        for bad in ["", "-x", "a..b", "a b", "HEAD"] {
            assert!(create_on(&f, None, new_branch(bad)).is_err(), "{bad:?}");
        }
        let exists = create_on(&f, None, new_branch("feature-resize"));
        assert_eq!(exists.unwrap_err().code.as_deref(), Some("worktreeExists"));
    }

    #[test]
    fn a_worktree_of_another_repository_of_the_project() {
        let Some(f) = fixture() else { return };
        trust_project(&f);
        let git = f.rt.git.git(&f.rt).unwrap();
        let nested = f.repo.join("libs").join("a");
        plain_repo(&git, f.tmp.path(), &nested);
        let outside = f.tmp.path().join("outside");
        plain_repo(&git, f.tmp.path(), &outside);
        let list = crate::git::registry::scan_now(&f.rt, &f.view, &f.project.id).unwrap();
        let id = crate::git::tests::named(&list, "a").id;
        let plan = plan_blocking(&f.rt, &f.view, &f.project.id, Some(&id)).unwrap();
        assert_eq!(plan.problem, None, "{:?}", plan.problem_detail);
        assert!(plan.checkout.is_some_and(|c| same_path(Path::new(&c), &nested)));
        assert!(plan.hooks.is_empty(), "the hooks of that repository");
        let w = create_on(&f, Some(&id), new_branch("monolith/cedar-1")).unwrap().worktree;
        assert!(same_path(&w.main_checkout, &nested) && w.subdir.is_empty());
        assert!(git.branch_exists(&nested, "monolith/cedar-1").unwrap());
        assert!(!git.branch_exists(&f.repo, "monolith/cedar-1").unwrap());
        // From the new worktree itself it is the main checkout again.
        let list = crate::git::registry::scan_now(&f.rt, &f.view, &f.project.id).unwrap();
        let linked = crate::git::tests::named(&list, "cedar-1").id;
        let plan = plan_blocking(&f.rt, &f.view, &f.project.id, Some(&linked)).unwrap();
        assert!(plan.checkout.is_some_and(|c| same_path(Path::new(&c), &nested)));
        // One of another project, one outside the folder, one that is not listed.
        let other = Project { id: ProjectId::new("p2"), name: "o".into(), path: outside.clone(), repo: None };
        f.rt.db().unwrap().upsert_project(&other).unwrap();
        let theirs = crate::git::registry::scan_now(&f.rt, &f.view, &other.id).unwrap().repos[0].id.clone();
        for (repo, code) in [(theirs.as_str(), "repoUnknown"), ("0123456789abcdef", "repoUnknown")] {
            let plan = plan_blocking(&f.rt, &f.view, &f.project.id, Some(repo)).unwrap();
            assert_eq!(plan.problem.as_deref(), Some(code));
            let err = create_on(&f, Some(repo), new_branch("x")).unwrap_err();
            assert_eq!(err.code.as_deref(), Some(code));
        }
        let far = f.view.put_at(&outside, &f.project.id).id.clone();
        let err = create_on(&f, Some(&far), new_branch("x")).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("hooksUntrusted"));
        assert!(!git.branch_exists(&outside, "x").unwrap());
    }

    #[test]
    fn a_worktree_somebody_else_made_is_checked_without_chats() {
        let Some(f) = fixture() else { return };
        let list = crate::git::registry::scan_now(&f.rt, &f.view, &f.project.id).unwrap();
        let root = list.repos[0].id.clone();
        let ext = f.tmp.path().join("ext");
        f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", &ext.display().to_string()]);
        let check = |path: &Path| check_listed(&f.rt, &f.view, &root, &path.display().to_string());
        let c = check(&ext).unwrap();
        assert!(c.can_remove && c.worktree.is_none(), "{:?}", c.checks);
        assert_eq!((c.branch.as_deref(), same_path(Path::new(&c.path), &ext)), (Some("side"), true));
        assert_eq!(c.needs_confirm, ["outsideSessions"]);
        assert!(c.checks.iter().all(|i| !["chats", "liveChats", "commitsPastBase"].contains(&i.id.as_str())));
        std::fs::write(ext.join("notes.md"), "new\n").unwrap();
        assert_eq!(check_of(&check(&ext).unwrap(), "untracked").items, ["notes.md"]);
        // Commits only a detached HEAD holds would be lost.
        let loose = f.tmp.path().join("loose");
        f.git(&f.repo, &["worktree", "add", "-q", "--detach", &loose.display().to_string()]);
        assert_eq!(check_of(&check(&loose).unwrap(), "unnamedCommits").state, CheckState::Ok);
        std::fs::write(loose.join("x.txt"), "x\n").unwrap();
        f.git(&loose, &["add", "-A"]);
        f.git(&loose, &["commit", "-q", "-m", "only here"]);
        let c = check(&loose).unwrap();
        let unnamed = check_of(&c, "unnamedCommits");
        assert_eq!((unnamed.state, unnamed.count, c.can_remove), (CheckState::Blocks, 1, false));
        f.git(&loose, &["branch", "kept"]);
        assert!(check(&loose).unwrap().can_remove);
        f.git(&f.repo, &["worktree", "lock", &loose.display().to_string()]);
        assert_eq!(check_of(&check(&loose).unwrap(), "locked").state, CheckState::Blocks);
        // The main checkout and folders the repository does not list are no worktrees of it.
        for other in [f.repo.as_path(), f.tmp.path(), Path::new("")] {
            assert_eq!(check(other).unwrap_err().code.as_deref(), Some("gone"), "{other:?}");
        }
    }

    #[test]
    fn plans_say_why_no_worktree_can_be_made() {
        let Some(f) = fixture() else { return };
        // A folder whose repository the workspace guard refuses.
        let secret = f.tmp.path().join("dh").join("scratch").join("secret");
        plain_repo(&f.rt.git.git(&f.rt).unwrap(), f.tmp.path(), &secret);
        let pointed = f.tmp.path().join("pointed");
        std::fs::create_dir_all(&pointed).unwrap();
        std::fs::write(pointed.join(".git"), format!("gitdir: {}\n", secret.join(".git").display())).unwrap();
        let refused = Project { id: ProjectId::new("p3"), name: "pointed".into(), path: pointed, repo: None };
        f.rt.db().unwrap().upsert_project(&refused).unwrap();
        let plan = plan_blocking(&f.rt, &f.view, &refused.id, None).unwrap();
        assert_eq!(plan.problem.as_deref(), Some("repoRefused"));
        assert!(plan.checkout.is_none() && plan.bases.is_empty(), "nothing of it is named");
        let plain = f.repo.parent().unwrap().join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        let other = Project { id: ProjectId::new("p2"), name: "plain".into(), path: plain, repo: None };
        f.rt.db().unwrap().upsert_project(&other).unwrap();
        let plan = plan_blocking(&f.rt, &f.view, &other.id, None).unwrap();
        assert_eq!(plan.problem.as_deref(), Some("notARepository"));
        assert!(plan.git.is_some());
        assert_eq!(relative(Path::new(r"C:\Src\Repo\packages\app"), Path::new(r"c:\src\repo")), r"packages\app");
        assert_eq!(relative(Path::new(r"C:\src\repo"), Path::new(r"C:\src\repo\")), "");
        assert_eq!(relative(Path::new(r"D:\elsewhere"), Path::new(r"C:\src\repo")), "");
        assert!(protected_include("config/.credentials.json"));
        assert!(protected_include("backups/x"));
        assert!(protected_include(".claude.json"));
        assert!(!protected_include(".env"));
    }
}
