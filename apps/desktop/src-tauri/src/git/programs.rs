//! Which programs of a repository an operation may run (docs/design/redesign/git.md 6.10; plan R24):
//! accepted ones only. Hooks of a trusted project are accepted at first sight; anything new or
//! changed, and every program the repository's own settings name, is asked about once and
//! remembered (`git_folders.programs`) until it changes.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use monolith_adapter_claude::adapter::normalize_cwd;
use monolith_adapter_claude::session::now;
use monolith_core::{Project, Worktree};
use monolith_git::programs::{ALL_HOOKS, Act, Program, ProgramKind};
use monolith_git::submodule::Inner;
use monolith_git::{Checkout, Git, folder_within, same_folder};
use monolith_store::{GitFolder, path_key};

use super::registry::{Opened, RepoEntry};
use super::views::{self, GitOp, RepoProgram};
use super::{git_error, project_of};
use crate::runtime::{CommandError, Runtime};

/// A project (or its worktree) whose trust counts.
type Cover = (Project, Option<Worktree>);

/// Where the trust that covers a checkout comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    /// The project folder's trust covers the repository.
    Project,
    /// A Monolith worktree's own trust.
    Worktree,
    /// Outside the project: no Monolith trust covers it.
    Outside,
}

/// How far a project's folder is from a checkout: the same, the nearest one around it, then the
/// nearest one in it. `None` when neither holds the other.
fn distance(checkout: &Path, folder: &Path) -> Option<(u8, usize)> {
    let parts = |p: &Path| p.components().count();
    let apart = parts(checkout).abs_diff(parts(folder));
    if same_folder(checkout, folder) {
        Some((0, 0))
    } else if folder_within(checkout, folder) {
        Some((1, apart))
    } else {
        folder_within(folder, checkout).then_some((2, apart))
    }
}

/// Whose trust covers the repository: a Monolith worktree's own, else that of any project around
/// or in the checkout (several may share it), the closest first.
pub fn covering(rt: &Runtime, entry: &RepoEntry) -> Result<(Scope, Vec<Cover>), CommandError> {
    if let Some(id) = entry.worktree() {
        let row = rt.db()?.get_worktree(&id)?.ok_or_else(|| CommandError::not_found(format!("no worktree {id}")))?;
        return Ok((Scope::Worktree, vec![(project_of(rt, &row.project_id)?, Some(row))]));
    }
    let projects: Vec<Project> = entry.projects().iter().filter_map(|id| project_of(rt, id).ok()).collect();
    if projects.is_empty() {
        return Err(CommandError::not_found("no project lists this repository"));
    }
    let mut near: Vec<((u8, usize), Project)> = projects
        .into_iter()
        .filter_map(|p| {
            let folder = normalize_cwd(&p.path).unwrap_or_else(|_| p.path.clone());
            Some((distance(&entry.path, &folder)?, p))
        })
        .collect();
    near.sort_by_key(|(distance, _)| *distance);
    let scope = if near.is_empty() { Scope::Outside } else { Scope::Project };
    Ok((scope, near.into_iter().map(|(_, project)| (project, None)).collect()))
}

/// What covers the checkout is trusted for what it runs now; why not otherwise.
pub fn require_trust(rt: &Runtime, entry: &RepoEntry) -> Result<(), CommandError> {
    let (_, covering) = covering(rt, entry)?;
    let mut refused = None;
    for (project, worktree) in covering {
        match crate::trust::require_trusted_in(rt, &project, worktree.as_ref()) {
            Ok(_) => return Ok(()),
            Err(e) => refused = refused.or(Some(e)),
        }
    }
    Err(refused.unwrap_or_else(|| {
        CommandError::refused("hooksUntrusted", "this folder is outside the project, so no Monolith trust covers it")
    }))
}

/// What the user accepted in a repository.
pub fn accepted(rt: &Runtime, checkout: &Checkout) -> BTreeMap<String, String> {
    accepted_in(rt, &checkout.roots.common_dir)
}

/// The same of the repository whose common git folder is `common`.
fn accepted_in(rt: &Runtime, common: &Path) -> BTreeMap<String, String> {
    let key = path_key(common);
    match rt.store.git_folder(&key) {
        Ok(folder) => folder.and_then(|f| f.programs).unwrap_or_default(),
        Err(e) => {
            tracing::warn!(error = %e, "what was accepted in a repository cannot be read");
            BTreeMap::new()
        }
    }
}

/// Adds programs to what the user accepted in a repository; git sees them from now on.
pub fn accept(rt: &Runtime, checkout: &Checkout, programs: &[Program]) -> Result<(), CommandError> {
    accept_in(rt, &checkout.roots.common_dir, programs)
}

/// The same in the repository whose common git folder is `common`.
fn accept_in(rt: &Runtime, common: &Path, programs: &[Program]) -> Result<(), CommandError> {
    let key = path_key(common);
    let mut folder = rt.store.git_folder(&key)?.unwrap_or_else(|| GitFolder::new(key, common.to_path_buf(), now()));
    let mut known = folder.programs.take().unwrap_or_default();
    programs.iter().for_each(|p| p.accept(&mut known));
    folder.programs = Some(known);
    folder.seen_at = now();
    rt.store.put_git_folder(&folder)?;
    rt.git.reload_rules(rt);
    tracing::info!(op = "acceptPrograms", count = programs.len(), "git operation");
    Ok(())
}

/// The programs `act` would run that nobody accepted yet. Hooks of a trusted project are accepted
/// at first sight, while nothing was accepted in the repository: then all its hooks are.
pub fn unaccepted(rt: &Runtime, o: &Opened, act: Act, skip_hooks: bool) -> Result<Vec<Program>, CommandError> {
    let written = rt.git_identities.written(&o.checkout);
    let programs = o.git.programs(&o.checkout, act, skip_hooks, &written).map_err(git_error)?;
    let all = || o.git.own_hooks(o.dir(), ALL_HOOKS);
    left_over(rt, o, &o.checkout.roots.common_dir, programs, all)
}

/// Of `programs` of the repository whose common git folder is `common`, those nobody accepted
/// there; `all`: every hook it has.
fn left_over(
    rt: &Runtime,
    o: &Opened,
    common: &Path,
    programs: Vec<Program>,
    all: impl FnOnce() -> Result<Vec<Program>, monolith_git::GitError>,
) -> Result<Vec<Program>, CommandError> {
    if let Some(odd) = programs.iter().find(|p| !p.exact) {
        return Err(CommandError::refused(
            "programsUnreadable",
            format!("the repository's settings name {} in bytes that are no text", odd.name),
        ));
    }
    let mut known = accepted_in(rt, common);
    let hooks = || programs.iter().any(|p| p.kind == ProgramKind::Hook && !p.accepted(&known));
    // A submodule is in the project its superproject is in.
    if known.is_empty() && hooks() && require_trust(rt, &o.entry).is_ok() {
        let all = all().map_err(git_error)?;
        accept_in(rt, common, &all)?;
        known = accepted_in(rt, common);
    }
    Ok(programs.into_iter().filter(|p| !p.pinned && !p.accepted(&known)).collect())
}

/// What an operation would run that nobody accepted: in the repository, and in the submodules a
/// submodule update goes into, each accepted where it is.
pub struct Unaccepted {
    pub own: Vec<Program>,
    pub inner: Vec<(Inner, Vec<Program>)>,
}

impl Unaccepted {
    /// What `op` (as `act`) would run.
    pub fn of(rt: &Runtime, o: &Opened, op: &GitOp, act: Act, skip_hooks: bool) -> Result<Self, CommandError> {
        let own = unaccepted(rt, o, act, skip_hooks)?;
        let GitOp::SubmoduleUpdate { paths } = op else { return Ok(Unaccepted { own, inner: Vec::new() }) };
        let mut inner = Vec::new();
        for sub in o.git.update_reaches(&o.checkout, paths).map_err(git_error)? {
            let written = rt.git_identities.written_at(&sub.roots, &sub.config);
            let programs = o.git.inner_programs(&sub, &written).map_err(git_error)?;
            let missing = left_over(rt, o, &sub.roots.common_dir, programs, || o.git.inner_hooks(&sub, ALL_HOOKS))?;
            if !missing.is_empty() {
                inner.push((sub, missing));
            }
        }
        Ok(Unaccepted { own, inner })
    }

    pub fn is_empty(&self) -> bool {
        self.own.is_empty() && self.inner.is_empty()
    }

    /// As the dialog shows them: a submodule's with its path before the name.
    pub fn shown(&self, rt: &Runtime, checkout: &Checkout) -> Vec<RepoProgram> {
        let mut out = shown(&self.own, &accepted(rt, checkout));
        for (sub, programs) in &self.inner {
            let known = accepted_in(rt, &sub.roots.common_dir);
            let named = |p: RepoProgram| RepoProgram { name: format!("{}: {}", sub.path, p.name), ..p };
            out.extend(shown(programs, &known).into_iter().map(named));
        }
        out
    }

    /// The dialog showed every one of them (`seen`: the name and SHA-256 of each of its items).
    pub fn all_seen(&self, rt: &Runtime, checkout: &Checkout, seen: &BTreeSet<(&str, &str)>) -> bool {
        self.shown(rt, checkout).iter().all(|p| seen.contains(&(p.name.as_str(), p.sha.as_str())))
    }

    /// Accepts each where it is.
    pub fn accept(&self, rt: &Runtime, checkout: &Checkout) -> Result<(), CommandError> {
        if !self.own.is_empty() {
            accept(rt, checkout, &self.own)?;
        }
        for (sub, programs) in &self.inner {
            accept_in(rt, &sub.roots.common_dir, programs)?;
        }
        Ok(())
    }
}

/// A dialog of Monolith's own showed the hooks (`shown`: the SHA-256 of each) and the user's click
/// accepted them: they are remembered. A hook that is new or another one since the dialog is not
/// accepted that way (`hooksChanged`: the dialog shows them again); nor is what the repository's
/// settings would run.
pub fn accept_shown_hooks(
    rt: &Runtime,
    git: &Git,
    checkout: &Checkout,
    act: Act,
    shown: &[String],
) -> Result<(), CommandError> {
    let written = rt.git_identities.written(checkout);
    let programs = git.programs(checkout, act, false, &written).map_err(git_error)?;
    let known = accepted(rt, checkout);
    let missing: Vec<Program> = programs.into_iter().filter(|p| !p.pinned && !p.accepted(&known)).collect();
    if let Some(config) = missing.iter().find(|p| p.kind == ProgramKind::Config) {
        return Err(CommandError::refused(
            "programsNeeded",
            format!("the repository's settings name {}; allow it in the Git view first", config.name),
        ));
    }
    if let Some(unseen) = missing.iter().find(|p| !shown.contains(&p.sha)) {
        return Err(CommandError::refused(
            "hooksChanged",
            format!("the repository's {} hook changed since it was shown; look at it again", unseen.name),
        ));
    }
    if missing.is_empty() { Ok(()) } else { accept(rt, checkout, &missing) }
}

/// As the dialog shows it.
pub fn shown(programs: &[Program], known: &BTreeMap<String, String>) -> Vec<RepoProgram> {
    programs
        .iter()
        .map(|p| RepoProgram {
            kind: match p.kind {
                ProgramKind::Hook => views::ProgramKind::Hook,
                ProgramKind::Config => views::ProgramKind::Config,
            },
            name: p.name.clone(),
            detail: monolith_git::text::redact(&p.detail),
            sha: p.sha.clone(),
            changed: p.changed(known),
        })
        .collect()
}
