//! The commands of the Git profiles page. Each change
//! is the user's click.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::SystemTime;

use monolith_adapter_claude::session::now;
use monolith_adapter_claude::structured::UserAction;
use monolith_core::git_profile::{
    MAX_GIT_PROFILES, RING_COLORS, check_author_email, check_author_name, check_label, keys_page, ring_letters,
};
use monolith_core::{AssignmentState, GitAssignment, GitHost, GitProfile, GitProfileId, ProfilePicture, Signing};
use monolith_git::{ActAs, Git, tools};
use monolith_store::{GitRepoRow, StoreError};
use monolith_workspace::Workspace;
use serde::{Deserialize, Serialize};
use tauri::State;

use super::assign::{KeptRepo, PendingRepo, name_of};
use super::import::random;
use super::{GitIdentities, Touched, drifted, lock};
use crate::git::{GitView, blocking, git_error};
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// A host as the page lists it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHostView {
    #[serde(flatten)]
    pub host: GitHost,
    /// What it is called.
    pub name: String,
    /// The addresses commits to it may carry besides the profile's: the host's own
    /// for the account, its no-reply ones.
    pub commit_emails: Vec<String>,
    /// The account's picture as this computer keeps it (a `data:` address); none: its letter.
    pub picture: Option<String>,
    /// Where the host takes a public key of the account (the Signing card's "Verified on hosts").
    pub keys_url: String,
}

impl GitHostView {
    pub fn of(host: &GitHost, picture: Option<String>) -> GitHostView {
        let mut emails: Vec<String> = Vec::new();
        for email in host.account_email.iter().cloned().chain(host.no_reply()) {
            if !emails.iter().any(|e| e.eq_ignore_ascii_case(&email)) {
                emails.push(email);
            }
        }
        GitHostView {
            name: host.name(),
            commit_emails: emails,
            picture,
            keys_url: keys_page(host.kind, &host.address),
            host: host.clone(),
        }
    }
}

/// A profile as the page shows it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitProfileView {
    #[serde(flatten)]
    pub profile: GitProfile,
    /// The letters in its ring.
    pub initials: String,
    pub hosts: Vec<GitHostView>,
    /// The repositories it is not written into yet.
    pub pending: Vec<PendingRepo>,
    /// The repositories that have it.
    pub used_by: u32,
    /// The picture that stands for it, a host's account's as `picture` chooses it (a `data:`
    /// address); none: the one its e-mail makes.
    pub photo: Option<String>,
}

/// A program beside git.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitToolView {
    pub path: String,
    pub version: Option<String>,
    /// New enough for Monolith.
    pub usable: bool,
}

/// The programs on this computer that sign in, connect and sign.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitToolsView {
    pub git: Option<GitToolView>,
    pub credential_manager: Option<GitToolView>,
    pub github_cli: Option<GitToolView>,
    pub gitlab_cli: Option<GitToolView>,
    pub ssh: Option<GitToolView>,
    pub gpg: Option<GitToolView>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitProfilesView {
    pub profiles: Vec<GitProfileView>,
    pub tools: GitToolsView,
    /// The user's own git identity is being read.
    pub importing: bool,
    /// Why the profiles cannot be read: `databaseUnavailable` or `storage`.
    pub problem: Option<String>,
}

/// What a change of a profile did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSaved {
    pub profile: GitProfileView,
    pub pending: Vec<PendingRepo>,
}

/// What the user changes of a profile.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitProfilePatch {
    pub label: Option<String>,
    pub author_name: Option<String>,
    pub author_email: Option<String>,
    /// One of the rings' colours.
    #[serde(default)]
    pub color: Option<String>,
    /// A host of the profile's, for its account's picture.
    #[serde(default)]
    pub picture: Option<ProfilePicture>,
}

/// A repository, by what it is called.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoName {
    pub name: String,
    pub path: String,
}

/// What removing a profile changes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemovePlan {
    /// The repositories that go back to their own settings.
    pub repos: Vec<RepoName>,
    /// The addresses of the sign-ins the profile keeps on its own, which "Sign out of" ends
    /// (never the user's own ones).
    pub sign_out: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoveDone {
    /// The repositories where something stayed.
    pub kept: Vec<KeptRepo>,
}

fn invalid(code: &str, words: &str) -> CommandError {
    CommandError::new(CommandErrorKind::InvalidValue, Some(code), words)
}

fn label(text: &str) -> Result<String, CommandError> {
    check_label(text).ok_or_else(|| invalid("labelInvalid", "a profile's name has 1 to 40 characters"))
}

fn author_name(text: &str) -> Result<String, CommandError> {
    check_author_name(text).ok_or_else(|| invalid("nameInvalid", "enter a name"))
}

fn author_email(text: &str) -> Result<String, CommandError> {
    check_author_email(text).ok_or_else(|| invalid("emailInvalid", "enter an email"))
}

fn gone(id: &GitProfileId) -> CommandError {
    CommandError::not_found(format!("no Git profile {id}"))
}

/// The versions of the programs, by where they are and when they were put there.
type Versions = HashMap<(PathBuf, Option<SystemTime>), Option<String>>;

impl GitIdentities {
    /// The programs beside git with their versions.
    pub(super) fn tools_view(&self, git: &Git) -> GitToolsView {
        static VERSIONS: std::sync::OnceLock<std::sync::Mutex<Versions>> = std::sync::OnceLock::new();
        let known = VERSIONS.get_or_init(Default::default);
        let dir = self.paths.git();
        let view = |path: Option<&PathBuf>, enough: &dyn Fn(Option<&str>) -> bool| {
            let path = path?;
            let changed = std::fs::metadata(path).and_then(|m| m.modified()).ok();
            let key = (path.clone(), changed);
            let kept = lock(known).get(&key).cloned();
            let version = kept.unwrap_or_else(|| {
                let version = git.tool_version(path, &dir);
                lock(known).insert(key, version.clone());
                version
            });
            let usable = enough(version.as_deref());
            Some(GitToolView { path: path.display().to_string(), version, usable })
        };
        let any = |_: Option<&str>| true;
        let found = self.tools(git);
        GitToolsView {
            git: Some(GitToolView {
                path: git.exe().display().to_string(),
                version: Some(git.version().to_string()),
                usable: true,
            }),
            credential_manager: match &found.credential_manager {
                manager if self.may_ask_manager() => view(manager.as_ref(), &|v| v.is_some()),
                // A debug build starts the real one for nothing at all.
                manager => manager.as_ref().map(|p| GitToolView {
                    path: p.display().to_string(),
                    version: None,
                    usable: false,
                }),
            },
            github_cli: view(found.gh.as_ref(), &|v| v.is_some_and(tools::gh_is_new_enough)),
            gitlab_cli: view(found.glab.as_ref(), &|v| v.is_some()),
            // They have no word for their version that both know.
            ssh: found.ssh.as_ref().map(|p| GitToolView { path: p.display().to_string(), version: None, usable: true }),
            gpg: view(found.gpg.as_ref(), &any),
        }
    }

    /// A host account's picture: kept, else (with a `client`) read from the host, without a
    /// sign-in.
    pub(super) fn account_picture(&self, client: Option<&monolith_hosts::Client>, host: &GitHost) -> Option<String> {
        crate::git::avatars::account_in(&crate::paths::avatars_dir(&self.paths), client, host, None)
    }

    /// A host as the page lists it, with the picture this computer keeps; nothing is asked.
    pub(super) fn host_view(&self, host: &GitHost) -> GitHostView {
        GitHostView::of(host, self.account_picture(None, host))
    }

    fn view(&self, act: &ActAs, rows: &[GitRepoRow]) -> GitProfileView {
        let own = || rows.iter().filter(|r| r.profile_id.as_ref() == Some(&act.profile.id) && r.state.assigned());
        let pending = own().filter(|r| r.state != AssignmentState::Applied).map(|r| {
            let (name, path) = name_of(r);
            // The end of the app cut it off, and the settings do not hold all of it.
            let problem = r.data.problem.clone().filter(|_| r.state != AssignmentState::Writing);
            PendingRepo { name, path, code: problem.unwrap_or_else(|| "notWritten".into()) }
        });
        let hosts: Vec<GitHostView> = act.hosts.iter().map(|h| self.host_view(h)).collect();
        let picture_of = |h: &GitHost| hosts.iter().find(|v| v.host.id == h.id).and_then(|v| v.picture.clone());
        let photo = act.profile.picture.host(&act.hosts, |h| picture_of(h).is_some()).and_then(picture_of);
        GitProfileView {
            initials: ring_letters(&act.profile.label),
            hosts,
            pending: pending.collect(),
            used_by: u32::try_from(own().count()).unwrap_or(u32::MAX),
            photo,
            profile: act.profile.clone(),
        }
    }

    /// The rows of the repositories. One the end of the app cut off while its settings were
    /// written counts as applied where they hold what was being written, as the chip says.
    fn rows(&self, look: Option<(&Git, &Workspace)>) -> Result<Vec<GitRepoRow>, StoreError> {
        let rows = self.store.database()?.git_repo_rows()?;
        let Some((git, ws)) = look else { return Ok(rows) };
        let settled = |row: GitRepoRow| -> GitRepoRow {
            if row.state != AssignmentState::Writing {
                return row;
            }
            match self.open_row(git, ws, &row) {
                Ok(c) if drifted(Some(&row), &c).0.is_none() => {
                    let written = row.data.next.clone().unwrap_or_else(|| row.data.written.clone());
                    let data = GitAssignment { written, next: None, ..row.data };
                    GitRepoRow { state: AssignmentState::Applied, data, ..row }
                }
                _ => row,
            }
        };
        Ok(rows.into_iter().map(settled).collect())
    }

    pub(super) fn list(&self, git: Option<&Git>, ws: &Workspace) -> GitProfilesView {
        let read = || {
            let rows = self.rows(git.map(|g| (g, ws)))?;
            Ok::<_, StoreError>(self.acts()?.iter().map(|a| self.view(a, &rows)).collect())
        };
        let (profiles, problem) = match read() {
            Ok(profiles) => (profiles, None),
            Err(_) if self.store.database().is_err() => (Vec::new(), Some("databaseUnavailable".to_string())),
            Err(e) => {
                tracing::warn!(error = %e, "the Git profiles cannot be read");
                (Vec::new(), Some("storage".to_string()))
            }
        };
        GitProfilesView {
            profiles,
            tools: git.map(|g| self.tools_view(g)).unwrap_or_default(),
            importing: self.importing(),
            problem,
        }
    }

    fn act(&self, id: &GitProfileId) -> Result<ActAs, CommandError> {
        self.acts()?.into_iter().find(|a| a.profile.id == *id).ok_or_else(|| gone(id))
    }

    pub(super) fn saved(
        &self,
        id: &GitProfileId,
        pending: Vec<PendingRepo>,
        look: Option<(&Git, &Workspace)>,
    ) -> Result<ProfileSaved, CommandError> {
        let rows = self.rows(look)?;
        Ok(ProfileSaved { profile: self.view(&self.act(id)?, &rows), pending })
    }

    /// No other profile has this label.
    fn free_label(&self, text: &str, but: Option<&GitProfileId>) -> Result<String, CommandError> {
        let label = label(text)?;
        let same = |p: &GitProfile| Some(&p.id) != but && p.label.to_lowercase() == label.to_lowercase();
        if self.store.database()?.git_profiles()?.iter().any(same) {
            return Err(CommandError::refused("labelTaken", "there is already a profile with this name"));
        }
        Ok(label)
    }

    pub(super) fn create(&self, label: &str, name: &str, email: &str) -> Result<GitProfileView, CommandError> {
        let db = self.store.database()?;
        let known = db.git_profiles()?;
        if known.len() >= MAX_GIT_PROFILES {
            return Err(CommandError::refused("tooManyProfiles", "no more profiles fit"));
        }
        let (author_name, author_email) = (author_name(name)?, author_email(email)?);
        let label = self.free_label(label, None)?;
        let unused = RING_COLORS.iter().find(|c| !known.iter().any(|p| p.color == **c));
        let profile = GitProfile {
            id: GitProfileId::from_random(random()),
            label,
            color: unused.copied().unwrap_or(RING_COLORS[known.len() % RING_COLORS.len()]).to_string(),
            author_name,
            author_email,
            signing: Signing::default(),
            machine: false,
            position: known.iter().map(|p| p.position.saturating_add(1)).max().unwrap_or(0),
            created_at: now(),
            picture: monolith_core::ProfilePicture::Auto,
        };
        db.upsert_git_profile(&profile)?;
        self.make_folders(&profile.id);
        tracing::info!(profile = %profile.id, "a Git profile was made");
        self.changed(true, Touched::All);
        Ok(self.saved(&profile.id, Vec::new(), None)?.profile)
    }

    pub(super) fn update(
        &self,
        git: Option<&Git>,
        view: &GitView,
        id: &GitProfileId,
        patch: &GitProfilePatch,
    ) -> Result<ProfileSaved, CommandError> {
        let before = self.act(id)?;
        let mut profile = before.profile.clone();
        if let Some(text) = &patch.label {
            profile.label = self.free_label(text, Some(id))?;
        }
        if let Some(text) = &patch.author_name {
            profile.author_name = author_name(text)?;
        }
        if let Some(text) = &patch.author_email {
            profile.author_email = author_email(text)?;
        }
        if let Some(color) = &patch.color {
            if !RING_COLORS.contains(&color.as_str()) {
                return Err(invalid("colorInvalid", "not a colour of the profiles"));
            }
            color.clone_into(&mut profile.color);
        }
        if let Some(picture) = &patch.picture {
            if let ProfilePicture::Host(host) = picture
                && !before.hosts.iter().any(|h| h.id == *host)
            {
                return Err(CommandError::not_found(format!("no Git host {host}")));
            }
            profile.picture = picture.clone();
        }
        let look = git.map(|g| (g, &*view.ws));
        if profile == before.profile {
            return self.saved(id, Vec::new(), look);
        }
        self.store.database()?.upsert_git_profile(&profile)?;
        let author = (&profile.author_name, &profile.author_email);
        if author == (&before.profile.author_name, &before.profile.author_email) {
            self.changed(true, Touched::none());
            return self.saved(id, Vec::new(), look);
        }
        let rows = self.store.database()?.git_repos_of(id)?;
        let act = ActAs { profile, ..before.clone() };
        let pending = match git {
            Some(git) => self.reapply(git, &view.ws, (&before, &act), &rows),
            None => self.all_pending(&rows),
        };
        tracing::info!(profile = %id, repos = rows.len(), pending = pending.len(), "a Git profile was changed");
        self.changed(true, Touched::All);
        self.saved(id, pending, look)
    }

    /// Without git nothing is written: it waits for "Try again".
    fn all_pending(&self, rows: &[GitRepoRow]) -> Vec<PendingRepo> {
        let mut out = Vec::new();
        for row in rows.iter().filter(|r| r.state.assigned()) {
            self.wait(row, "gitMissing");
            let (name, path) = name_of(row);
            out.push(PendingRepo { name, path, code: "gitMissing".to_string() });
        }
        out
    }

    pub(super) fn retry(&self, git: &Git, view: &GitView, id: &GitProfileId) -> Result<ProfileSaved, CommandError> {
        let act = self.act(id)?;
        let rows = self.store.database()?.git_repos_of(id)?;
        let waiting: Vec<GitRepoRow> =
            rows.into_iter().filter(|r| r.state.assigned() && r.state != AssignmentState::Applied).collect();
        let pending = self.reapply(git, &view.ws, (&act, &act), &waiting);
        self.changed(true, Touched::Keys(waiting.into_iter().map(|r| r.key).collect()));
        self.saved(id, pending, Some((git, &*view.ws)))
    }

    /// The pictures of the hosts' accounts that are not kept yet, read from the hosts (those a
    /// host keeps none of are not asked again for a day).
    pub(super) fn read_pictures(&self, git: &Git) -> Result<(), CommandError> {
        let client = self.client(git)?;
        let mut came = false;
        for act in self.acts()? {
            for host in act.hosts.iter().filter(|h| h.avatar.is_some()) {
                if self.account_picture(None, host).is_none() {
                    came |= self.account_picture(Some(&client), host).is_some();
                }
            }
        }
        if came {
            self.changed(true, Touched::none());
        }
        Ok(())
    }

    pub(super) fn remove_plan(&self, id: &GitProfileId) -> Result<RemovePlan, CommandError> {
        let act = self.act(id)?;
        let rows = self.store.database()?.git_repos_of(id)?;
        let repos = rows.iter().filter(|r| r.state.assigned()).map(|r| {
            let (name, path) = name_of(r);
            RepoName { name, path }
        });
        let own = act.hosts.iter().filter(|h| !act.profile.machine && h.own_sign_in());
        let mut sign_out: Vec<String> = Vec::new();
        for host in own {
            let address = host.address.split('/').next().unwrap_or(&host.address).to_string();
            if !sign_out.contains(&address) {
                sign_out.push(address);
            }
        }
        Ok(RemovePlan { repos: repos.collect(), sign_out })
    }

    pub(super) fn remove(
        &self,
        git: Option<&Git>,
        id: &GitProfileId,
        sign_out: bool,
    ) -> Result<RemoveDone, CommandError> {
        let act = self.act(id)?;
        let db = self.store.database()?;
        let rows: Vec<GitRepoRow> = db.git_repos_of(id)?.into_iter().filter(|r| r.state.assigned()).collect();
        let kept = self.release_all(git, &rows);
        if sign_out && !act.profile.machine {
            self.sign_out_all(git, &act);
        }
        // Monolith's own keychain entries go with the profile: nothing else uses them.
        for host in &act.hosts {
            self.forget_browser(host);
        }
        db.delete_git_profile(id)?;
        let dir = self.paths.git_profile_dir(id);
        if id.is_valid()
            && let Err(e) = std::fs::remove_dir_all(&dir)
            && dir.exists()
        {
            tracing::warn!(error = %e, "the folder of a removed Git profile could not be deleted");
        }
        tracing::info!(profile = %id, repos = rows.len(), kept = kept.len(), "a Git profile was removed");
        self.changed(true, Touched::All);
        Ok(RemoveDone { kept })
    }
}

/// The Git profiles, with what the page needs beside them.
#[tauri::command]
#[specta::specta]
pub async fn git_profiles_list(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
) -> Result<GitProfilesView, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let git = rt.git.find(&rt).ok();
        Ok(rt.git_identities.list(git.as_deref(), &view.ws))
    })
    .await
}

/// Reads the pictures of the hosts' accounts this computer does not keep yet, one request each
/// without a sign-in; the profiles are said to have changed when one came. Asked when Settings ›
/// Git profiles opens and when a profile's picture choice opens.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_pictures(rt: State<'_, Arc<Runtime>>) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let git = rt.git.find(&rt).map_err(git_error)?;
        rt.git_identities.read_pictures(&git)
    })
    .await
}

/// Makes a profile, on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_create(
    rt: State<'_, Arc<Runtime>>,
    label: String,
    author_name: String,
    author_email: String,
) -> Result<GitProfileView, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || rt.git_identities.create(&label, &author_name, &author_email)).await
}

/// Changes a profile, and what is written of it into its repositories, on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_update(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    id: GitProfileId,
    patch: GitProfilePatch,
) -> Result<ProfileSaved, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        crate::workspace::refresh_rules(&rt, &view.ws, &rt.adapter.config().paths)?;
        let git = rt.git.find(&rt).ok();
        rt.git_identities.update(git.as_deref(), &view, &id, &patch)
    })
    .await
}

/// Writes a profile where it could not be written, on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_retry(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    id: GitProfileId,
) -> Result<ProfileSaved, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        crate::workspace::refresh_rules(&rt, &view.ws, &rt.adapter.config().paths)?;
        let git = rt.git.find(&rt).map_err(git_error)?;
        rt.git_identities.retry(&git, &view, &id)
    })
    .await
}

/// What removing a profile would change.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_remove_plan(
    rt: State<'_, Arc<Runtime>>,
    id: GitProfileId,
) -> Result<RemovePlan, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || rt.git_identities.remove_plan(&id)).await
}

/// Removes a profile and takes it out of its repositories, on the user's click; `sign_out`
/// ends the sign-ins it keeps on its own.
#[tauri::command]
#[specta::specta]
pub async fn git_profile_remove(
    rt: State<'_, Arc<Runtime>>,
    id: GitProfileId,
    sign_out: bool,
) -> Result<RemoveDone, CommandError> {
    let by = UserAction::clicked("git_profile_remove");
    let held = Arc::clone(&rt);
    let done = blocking(move || {
        let git = held.git.find(&held).ok();
        held.git_identities.remove(git.as_deref(), &id, sign_out)
    })
    .await?;
    super::follow_chats(&rt, by);
    Ok(done)
}
