//! A profile in a repository's own settings (docs/design/redesign/git-profiles.md 6.4, 6.6):
//! written on the user's pick, on the user's change of the profile, on "Try again", or as the
//! first step of the user's commit, push, pull or fetch, and never else; taken out with "Git's own
//! settings" and with the profile.
//!
//! What is about to be written is kept before it is, so that the next click repairs what the end
//! of the app cut off. What cannot be written stays pending, with the reason.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use monolith_adapter_claude::session::now;
use monolith_core::{AssignmentSource, AssignmentState, GitAssignment, GitProfileId, ProjectId, Written};
use monolith_git::hosts::remote_hosts;
use monolith_git::identity::{branch_of, push_host};
use monolith_git::keys::{Where, keys_for};
use monolith_git::remote_url::RemoteUrl;
use monolith_git::{
    ActAs, Checkout, Git, RemoteHost, RepoRoots, SettingsError, folder_within, native_path, reach, same_folder,
};
use monolith_store::{GitRepoRow, path_key};
use monolith_workspace::Workspace;
use serde::Serialize;

use super::{GitIdentities, LAST, Touched, match_email, own_author, written_in};
use crate::git::in_threads;
use crate::git::registry::{Access, access};
use crate::git::state::{Busy, Class};
use crate::projects::folder_name;
use crate::runtime::CommandError;

/// How often a change is planned again when the settings change meanwhile.
const ATTEMPTS: usize = 3;
/// How often another operation on the settings is waited for, and how long.
const HELD_TRIES: usize = 3;
const HELD_PAUSE: Duration = Duration::from_millis(170);
/// Submodules inside submodules that follow.
const MAX_DEPTH: usize = 4;

/// A repository whose profile is not in its settings yet.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PendingRepo {
    pub name: String,
    pub path: String,
    /// Why (an error code).
    pub code: String,
}

/// A repository something stayed in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KeptRepo {
    pub name: String,
    pub path: String,
    /// The keys something else changed: they stay as they are.
    pub keys: Vec<String>,
    /// Why nothing could be taken out (an error code).
    pub code: Option<String>,
}

/// Why a repository of a profile cannot be opened.
pub(super) enum Closed {
    /// It is not there any more.
    Gone,
    /// Its drive or share is not there now.
    Away,
    /// Monolith does not open its folder, or git does not work in it.
    Refused,
}

impl Closed {
    fn code(&self) -> &'static str {
        match self {
            Closed::Gone | Closed::Away => "gone",
            Closed::Refused => "repoRefused",
        }
    }
}

/// A repository nothing was written into yet.
pub(super) fn new_row(roots: &RepoRoots, profile: GitProfileId, source: AssignmentSource) -> GitRepoRow {
    GitRepoRow { profile_id: Some(profile), ..row_of(roots, source) }
}

/// A repository the user gave git's own settings.
pub(super) fn own_row(roots: &RepoRoots) -> GitRepoRow {
    GitRepoRow { state: AssignmentState::Own, ..row_of(roots, AssignmentSource::User) }
}

fn row_of(roots: &RepoRoots, source: AssignmentSource) -> GitRepoRow {
    GitRepoRow {
        key: path_key(&roots.common_dir),
        profile_id: None,
        state: AssignmentState::Pending,
        updated_at: now(),
        data: GitAssignment {
            common_dir: roots.common_dir.clone(),
            top_level: roots.top_level.clone(),
            source,
            written: Written::default(),
            next: None,
            problem: None,
        },
    }
}

/// What a repository is called.
pub(super) fn name_of(row: &GitRepoRow) -> (String, String) {
    (folder_name(&row.data.top_level), row.data.top_level.display().to_string())
}

impl GitIdentities {
    /// Nobody else writes the repository's settings while it is held.
    fn hold(&self, roots: &RepoRoots) -> Option<Busy> {
        for _ in 0..HELD_TRIES {
            if let Some(busy) = self.held.take(roots, &[Class::Config]) {
                return Some(busy);
            }
            std::thread::sleep(HELD_PAUSE);
        }
        None
    }

    /// The keys a profile has in a repository as it is now.
    fn keys(&self, git: &Git, c: &Checkout, act: &ActAs, written: &Written) -> Vec<monolith_core::KeyValues> {
        let acts = [act.clone()];
        let resolve = self.resolve(git, &acts);
        let remotes: Vec<RemoteHost> = remote_hosts(&c.config, &resolve);
        let branch = branch_of(&c.roots);
        let push = push_host(&c.config, branch.as_deref(), &resolve);
        keys_for(
            act,
            &Where {
                roots: &c.roots,
                config: &c.config,
                written,
                remotes: &remotes,
                push: push.as_ref(),
                tools: &self.tools(git),
                home: git.home().as_deref(),
            },
        )
    }

    /// Gives a repository a profile: its row says so from now on, and its settings unless they
    /// cannot be written. Returns the row; its state says which.
    pub(super) fn assign(
        &self,
        git: &Git,
        c: &Checkout,
        act: &ActAs,
        source: AssignmentSource,
    ) -> Result<GitRepoRow, CommandError> {
        let db = self.store.database()?;
        let key = path_key(&c.roots.common_dir);
        let held = self.hold(&c.roots);
        // Read only now: what a write that held the settings before kept of them counts.
        let mut row = match db.git_repo(&key)? {
            Some(row) => row,
            None => new_row(&c.roots, act.profile.id.clone(), source.clone()),
        };
        row.profile_id = Some(act.profile.id.clone());
        row.data.source = source;
        row.data.common_dir.clone_from(&c.roots.common_dir);
        row.data.top_level.clone_from(&c.roots.top_level);
        row.state = AssignmentState::Pending;
        row.data.problem = match &held {
            Some(_) => {
                row.data.problem = None;
                let problem = self.write(git, &mut row, act)?;
                if problem.is_some() {
                    // Nothing of it was written.
                    row.state = AssignmentState::Pending;
                    row.data.next = None;
                }
                problem
            }
            // What is kept of the settings stays as it is: whoever holds them is writing them.
            None => Some(SettingsError::Locked.code().to_string()),
        };
        row.updated_at = now();
        db.upsert_git_repo(&row)?;
        drop(held);
        tracing::info!(
            profile = %act.profile.id,
            state = row.state.as_str(),
            problem = row.data.problem.as_deref().unwrap_or(""),
            "a repository's Git profile was set"
        );
        Ok(row)
    }

    /// Writes the profile's keys. Returns why they could not be written.
    fn write(&self, git: &Git, row: &mut GitRepoRow, act: &ActAs) -> Result<Option<String>, CommandError> {
        let db = self.store.database()?;
        let scratch = self.paths.git();
        if let Err(e) = std::fs::create_dir_all(&scratch) {
            tracing::warn!(error = %e, "there is no folder for drafts of settings");
            return Ok(Some("configReadOnly".to_string()));
        }
        for _ in 0..ATTEMPTS {
            let c = match git.checkout(&row.data.top_level) {
                Ok(c) => c,
                Err(e) => return Ok(Some(e.code().to_string())),
            };
            let written = written_in(Some(row), &c);
            let desired = self.keys(git, &c, act, &written);
            let next = row.data.next.clone();
            let planned = git.plan_settings(&c.roots.common_dir, &scratch, &desired, &row.data.written, next.as_ref());
            let edit = match planned {
                Ok(edit) => edit,
                Err(e) => return Ok(Some(e.code().to_string())),
            };
            if edit.changes() {
                // Kept before it is made: what the end of the app cuts off is found again.
                row.state = AssignmentState::Writing;
                row.data.written = written;
                row.data.next = Some(edit.written.clone());
                db.upsert_git_repo(row)?;
                match edit.commit() {
                    Ok(()) => {}
                    Err(SettingsError::Changed) => continue,
                    Err(e) => return Ok(Some(e.code().to_string())),
                }
            }
            row.state = AssignmentState::Applied;
            row.data.written = edit.written;
            row.data.next = None;
            return Ok(None);
        }
        Ok(Some(SettingsError::Changed.code().to_string()))
    }

    /// [`GitIdentities::assign`] as the first step of the user's own operation, which goes on
    /// whatever becomes of it.
    pub(super) fn adopt(&self, git: &Git, c: &Checkout, act: &ActAs, source: AssignmentSource) {
        match self.assign(git, c, act, source) {
            Ok(row) => self.changed(row.state == AssignmentState::Pending, Touched::Keys(vec![row.key])),
            Err(e) => tracing::warn!(error = %e, "a repository's Git profile could not be set"),
        }
    }

    /// The same for a repository that has the profile: what is not written yet, and what its
    /// remotes ask for by now. Settings something else changed are left alone.
    pub(super) fn follow(&self, git: &Git, c: &Checkout, act: &ActAs, row: Option<&GitRepoRow>) {
        let Some(row) = row else { return };
        let written = written_in(Some(row), c);
        if row.state == AssignmentState::Applied
            && (c.config.drift(&c.roots, &written).is_some() || self.keys(git, c, act, &written) == written.applied)
        {
            return;
        }
        self.adopt(git, c, act, row.data.source.clone());
    }

    /// Takes everything Monolith wrote out of a repository, as its row is while nobody else
    /// writes the settings; `row` is the repository as the caller saw it. `then`: what is kept of
    /// it afterwards, the user's choice of git's own settings, which takes out whatever profile
    /// it has. Without one only `row`'s profile goes, and the repository is forgotten; one that
    /// has another by now is left alone. Returns the keys something else changed, which stay.
    pub(super) fn release(
        &self,
        git: &Git,
        row: &GitRepoRow,
        then: Option<&GitRepoRow>,
    ) -> Result<Vec<String>, SettingsError> {
        let held = RepoRoots {
            top_level: row.data.top_level.clone(),
            git_dir: row.data.common_dir.clone(),
            common_dir: row.data.common_dir.clone(),
        };
        let Some(_held) = self.hold(&held) else { return Err(SettingsError::Locked) };
        let fresh = match self.store.database().and_then(|db| db.git_repo(&row.key)) {
            Ok(fresh) => fresh,
            Err(e) => {
                tracing::warn!(error = %e, "the profile of a repository cannot be read again");
                Some(row.clone())
            }
        };
        let same = |r: &GitRepoRow| r.profile_id == row.profile_id && r.data.source == row.data.source;
        let kept = match (&fresh, then) {
            (Some(fresh), Some(_)) if fresh.state.assigned() => self.undo(git, fresh)?,
            (Some(fresh), None) if fresh.state.assigned() && same(fresh) => self.undo(git, fresh)?,
            // Another profile's by now, or the user's choice of git's own settings.
            (Some(_), None) => return Ok(Vec::new()),
            // Nothing of Monolith's is in the settings.
            _ => Vec::new(),
        };
        match then {
            Some(then) => {
                if let Err(e) = self.store.database().and_then(|db| db.upsert_git_repo(then)) {
                    tracing::warn!(error = %e, "the choice of git's own settings cannot be kept");
                }
            }
            None => self.forget(&row.key),
        }
        Ok(kept)
    }

    /// Puts back what was there before Monolith wrote into the settings.
    fn undo(&self, git: &Git, row: &GitRepoRow) -> Result<Vec<String>, SettingsError> {
        let scratch = self.paths.git();
        std::fs::create_dir_all(&scratch).map_err(|_| SettingsError::ReadOnly)?;
        let mut last = SettingsError::Changed;
        for _ in 0..ATTEMPTS {
            let edit = git.plan_undo(&row.data.common_dir, &scratch, &row.data.written, row.data.next.as_ref())?;
            match edit.commit() {
                Ok(()) => return Ok(edit.kept),
                Err(SettingsError::Changed) => last = SettingsError::Changed,
                Err(e) => return Err(e),
            }
        }
        Err(last)
    }

    /// A repository of a profile waits for "Try again", with why. Only its state and the reason
    /// change, as its row is now.
    pub(super) fn wait(&self, row: &GitRepoRow, code: &str) {
        let kept = self.store.database().and_then(|db| {
            let Some(mut fresh) = db.git_repo(&row.key)? else { return Ok(()) };
            if !fresh.state.assigned() || fresh.profile_id != row.profile_id {
                return Ok(());
            }
            fresh.state = AssignmentState::Pending;
            fresh.data.problem = Some(code.to_string());
            fresh.updated_at = now();
            db.upsert_git_repo(&fresh)
        });
        if let Err(e) = kept {
            tracing::warn!(error = %e, "a pending repository cannot be kept");
        }
    }

    fn forget(&self, key: &str) {
        let gone = self.store.database().and_then(|db| db.delete_git_repo(key));
        if let Err(e) = gone {
            tracing::warn!(error = %e, "a repository's Git profile cannot be forgotten");
        }
    }

    /// The checkout a row is of, while the guard lets Monolith work in it.
    pub(super) fn open_row(&self, git: &Git, ws: &Workspace, row: &GitRepoRow) -> Result<Arc<Checkout>, Closed> {
        let common = &row.data.common_dir;
        if reach::follow(common, common).is_none() {
            return Err(Closed::Refused);
        }
        if !common.is_dir() {
            let there = common.ancestors().last().is_some_and(Path::exists);
            return Err(if there { Closed::Gone } else { Closed::Away });
        }
        let main = common.parent().filter(|_| common.file_name().is_some_and(|n| n == ".git"));
        for dir in std::iter::once(row.data.top_level.as_path()).chain(main) {
            if reach::follow(dir, common).is_some()
                && let Ok(Access::Open(c)) = access(git, ws, dir)
                && same_folder(&c.roots.common_dir, common)
            {
                return Ok(c);
            }
        }
        Err(Closed::Refused)
    }

    /// Writes a profile into its repositories again. Returns those it could not be written into.
    /// `before`: the profile as it was, which a repository only seen with it has to match still.
    /// Such a repository neither starts nor stops signing by an edit of the profile: one that
    /// signs otherwise is left as it is.
    pub(super) fn reapply(
        &self,
        git: &Git,
        ws: &Workspace,
        (before, act): (&ActAs, &ActAs),
        rows: &[GitRepoRow],
    ) -> Vec<PendingRepo> {
        let again = |row: &GitRepoRow| -> Option<PendingRepo> {
            let (name, path) = name_of(row);
            let pending = |code: &str| PendingRepo { name: name.clone(), path: path.clone(), code: code.to_string() };
            match self.open_row(git, ws, row) {
                Ok(c) if row.state == AssignmentState::Seen && !matches(git, &c, before) => {
                    self.forget(&row.key);
                    None
                }
                Ok(c) if row.state == AssignmentState::Seen && signs(&c) != act.profile.signing.on => None,
                Ok(c) => match self.assign(git, &c, act, source_again(row)) {
                    Ok(row) => row.data.problem.as_deref().map(pending),
                    Err(e) => Some(pending(e.code.as_deref().unwrap_or("failed"))),
                },
                // Nothing of it is there any more.
                Err(Closed::Gone) => {
                    self.forget(&row.key);
                    None
                }
                Err(_) if row.state == AssignmentState::Seen => None,
                Err(closed) => {
                    self.wait(row, closed.code());
                    Some(pending(closed.code()))
                }
            }
        };
        in_threads(rows, again).into_iter().flatten().flatten().collect()
    }

    /// Takes a profile out of its repositories. Returns those where something stayed.
    pub(super) fn release_all(&self, git: Option<&Git>, rows: &[GitRepoRow]) -> Vec<KeptRepo> {
        let out = |row: &GitRepoRow| -> Option<KeptRepo> {
            let (name, path) = name_of(row);
            let kept = |keys: Vec<String>, code: Option<&str>| KeptRepo {
                name: name.clone(),
                path: path.clone(),
                keys,
                code: code.map(str::to_string),
            };
            let Some(git) = git else { return Some(kept(Vec::new(), Some("gitMissing"))) };
            match self.release(git, row, None) {
                Ok(keys) if keys.is_empty() => None,
                Ok(keys) => Some(kept(keys, None)),
                // Nothing of it is there any more.
                Err(SettingsError::Gone) if row.data.common_dir.ancestors().last().is_some_and(Path::exists) => {
                    self.forget(&row.key);
                    None
                }
                Err(e) => Some(kept(Vec::new(), Some(e.code()))),
            }
        };
        in_threads(rows, out).into_iter().flatten().flatten().collect()
    }

    /// The initialised submodules of a checkout, and theirs, as far as the guard allows. A
    /// submodule's git folder is in its superproject's or in its own folder: a folder whose `.git`
    /// leads to another repository is that one, and no submodule of this.
    fn submodules(&self, git: &Git, ws: &Workspace, top: &RepoRoots) -> Vec<Arc<Checkout>> {
        let mut out = Vec::new();
        let mut look: Vec<(RepoRoots, usize)> = vec![(top.clone(), 0)];
        while let Some((top, depth)) = look.pop() {
            let modules = [top.git_dir.join("modules"), top.common_dir.join("modules")];
            for path in git.submodules(&top.top_level) {
                let dir = top.top_level.join(native_path(&path));
                if reach::follow(&dir, &top.top_level).is_none() {
                    continue;
                }
                let Ok(Access::Open(c)) = access(git, ws, &dir) else { continue };
                let common = &c.roots.common_dir;
                let own = folder_within(common, &dir) || modules.iter().any(|m| folder_within(common, m));
                if !same_folder(&c.roots.top_level, &dir) || !own {
                    continue;
                }
                if depth + 1 < MAX_DEPTH {
                    look.push((c.roots.clone(), depth + 1));
                }
                out.push(c);
            }
        }
        out
    }

    /// The user gave a repository a profile: its submodules that nobody gave one, and that have
    /// no address of their own, get the same. Returns their keys.
    pub(super) fn assign_below(&self, git: &Git, ws: &Workspace, c: &Checkout, act: &ActAs) -> Vec<String> {
        let top = path_key(&c.roots.common_dir);
        let give = |sub: &Arc<Checkout>| -> Option<String> {
            let key = path_key(&sub.roots.common_dir);
            // Git's own settings the user chose for it are a choice of its own too.
            let row = self.row(&key).filter(|r| r.state != AssignmentState::Seen);
            let inherited = row.as_ref().is_some_and(|r| r.data.source == AssignmentSource::Superproject(top.clone()));
            let base = sub.config.without(&sub.roots, &written_in(row.as_ref(), sub));
            let own = base.entries().iter().any(|e| e.scope.is_repository() && e.key == "user.email");
            if key == top || row.is_some() && !inherited || own {
                return None;
            }
            match self.assign(git, sub, act, AssignmentSource::Superproject(top.clone())) {
                Ok(row) => Some(row.key),
                Err(e) => {
                    tracing::warn!(error = %e, "a submodule's Git profile could not be set");
                    None
                }
            }
        };
        in_threads(&self.submodules(git, ws, &c.roots), give).into_iter().flatten().flatten().collect()
    }

    /// The same for "Git's own settings": what the submodules got from it goes too.
    pub(super) fn release_below(&self, git: &Git, key: &str) -> (Vec<String>, Vec<String>) {
        let (mut keys, mut kept) = (Vec::new(), Vec::new());
        let Ok(db) = self.store.database() else { return (keys, kept) };
        let of_it = AssignmentSource::Superproject(key.to_string());
        for row in db.git_repo_rows().unwrap_or_default().into_iter().filter(|r| r.data.source == of_it) {
            match self.release(git, &row, None) {
                Ok(stayed) => {
                    kept.extend(stayed);
                    keys.push(row.key);
                }
                Err(SettingsError::Gone) => self.forget(&row.key),
                Err(e) => tracing::warn!(error = %e, "a submodule's Git profile could not be taken out"),
            }
        }
        (keys, kept)
    }

    /// The profile a new repository of a project gets: the only one that signs in to `host`,
    /// else that of the project's other repositories, else the one chosen last, else the first.
    pub fn for_new_repo(&self, project: &ProjectId, host: Option<&RemoteHost>) -> Option<ActAs> {
        let acts = self.known();
        let only = |found: Vec<&ActAs>| match found.as_slice() {
            [one] => Some((*one).clone()),
            _ => None,
        };
        let of_host =
            || only(acts.iter().filter(|a| host.is_some_and(|h| a.hosts.iter().any(|x| h.is_on(x)))).collect());
        let of_project = || {
            let folder = self.store.get_project(project).ok().flatten()?.path;
            let mut ids: Vec<GitProfileId> = self
                .store
                .database()
                .and_then(|db| db.git_repo_rows())
                .unwrap_or_default()
                .into_iter()
                .filter(|r| monolith_git::path_within(&r.data.top_level, &folder))
                .filter_map(|r| r.profile_id)
                .collect();
            ids.sort();
            ids.dedup();
            only(acts.iter().filter(|a| ids.contains(&a.profile.id)).collect())
        };
        let last = || self.last().and_then(|id| acts.iter().find(|a| a.profile.id == id).cloned());
        of_host().or_else(of_project).or_else(last).or_else(|| acts.first().cloned())
    }

    /// The profile a clone of `url` into a project gets unless the user picks another: that of a
    /// new repository there, by the address's host (6.6). What Clone's profile button shows.
    pub fn for_clone_of(&self, project: &ProjectId, url: &str) -> Option<ActAs> {
        let host = RemoteHost::of(&RemoteUrl::parse(url.trim()), &|_| None);
        self.for_new_repo(project, host.as_ref())
    }

    /// A repository was made here: it gets its profile at once.
    pub fn new_repo(&self, git: &Git, project: &ProjectId, dir: &Path) {
        let Some(act) = self.for_new_repo(project, None) else { return };
        match git.checkout(dir) {
            Ok(c) => self.adopt(git, &c, &act, AssignmentSource::Clone),
            Err(e) => tracing::warn!(code = e.code(), "a new repository's Git profile could not be set"),
        }
    }

    /// A repository was cloned here as `act`: it keeps that profile from its first moment.
    pub fn cloned(&self, git: &Git, act: &ActAs, dir: &Path) {
        match git.checkout(dir) {
            Ok(c) => self.adopt(git, &c, act, AssignmentSource::Clone),
            Err(e) => tracing::warn!(code = e.code(), "a cloned repository's Git profile could not be set"),
        }
    }

    /// Remembers the profile the user chose last.
    pub(super) fn note_last(&self, id: &GitProfileId) {
        if let Err(e) = self.store.setting_set(LAST, &id.as_str().into()) {
            tracing::warn!(error = %e, "the last Git profile cannot be kept");
        }
    }
}

/// Git's own e-mail in a checkout is the profile's.
fn matches(git: &Git, c: &Checkout, act: &ActAs) -> bool {
    match_email(std::slice::from_ref(act), &own_author(git, &c.config).1).is_some()
}

/// Git signs commits in a checkout.
fn signs(c: &Checkout) -> bool {
    c.config.bool("commit.gpgsign").unwrap_or(false)
}

/// Who a repository has its profile from, when a change of the profile reaches it.
fn source_again(row: &GitRepoRow) -> AssignmentSource {
    if row.state == AssignmentState::Seen { AssignmentSource::User } else { row.data.source.clone() }
}
