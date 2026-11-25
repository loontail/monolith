//! A profile's signing and the SSH keys of this computer (docs/design/redesign/git-profiles.md
//! 2.1, 6.12, 6.13, 6.17): the keys to sign with, the switch and the key (proved once before it
//! is kept), the SSH keys with a new one, and a key's public half to copy. A private key is never
//! opened; a passphrase is asked by the SSH and GPG agents themselves.

use std::path::PathBuf;
use std::sync::Arc;

use monolith_adapter_claude::structured::UserAction;
use monolith_core::{GitProfileId, SigningFormat};
use monolith_git::signing::{self, Candidate};
use monolith_git::ssh::{Ssh, SshKey};
use monolith_git::{ActAs, Git};
use serde::Serialize;
use tauri::State;

use super::GitIdentities;
use super::profiles::ProfileSaved;
use crate::git::{GitView, blocking, git_error};
use crate::runtime::{CommandError, Runtime};

/// An SSH key of this computer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SshKeyView {
    /// Its fingerprint.
    pub id: String,
    pub name: String,
    /// `Ed25519`, `RSA`, `ECDSA`.
    pub kind: String,
    pub fingerprint: String,
    pub comment: String,
    /// The private half's file, when it is one (never opened).
    pub path: Option<String>,
    pub in_agent: bool,
}

impl SshKeyView {
    fn of(key: &SshKey) -> SshKeyView {
        SshKeyView {
            id: key.fingerprint.clone(),
            name: key.name.clone(),
            kind: match key.kind.as_str() {
                "ED25519" => "Ed25519".to_string(),
                other => other.to_string(),
            },
            fingerprint: key.fingerprint.clone(),
            comment: key.comment.clone(),
            path: key.path.as_ref().map(|p| p.display().to_string()),
            in_agent: key.in_agent,
        }
    }
}

/// A key a profile can sign with.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SigningKeyView {
    pub id: String,
    pub format: SigningFormat,
    pub label: String,
    /// "Ed25519, SHA256:abc…" or "name, expires 2027-03-01".
    pub detail: String,
    /// It is the key the user's own settings name.
    pub settings: bool,
    /// The profile signs with it now.
    pub current: bool,
    /// It would be picked without a question.
    pub obvious: bool,
}

fn refused(code: &str, words: impl Into<String>) -> CommandError {
    CommandError::refused(code, words)
}

impl GitIdentities {
    fn ssh<'a>(
        &self,
        git: &'a Git,
        tools: &'a monolith_git::Tools,
        home: &'a std::path::Path,
        cwd: &'a std::path::Path,
    ) -> Ssh<'a> {
        Ssh { git, tools, home, cwd }
    }

    /// The SSH keys of this computer.
    pub(super) fn ssh_keys(&self, git: &Git) -> Result<Vec<SshKey>, CommandError> {
        let Some(home) = self.ssh_home(git) else { return Ok(Vec::new()) };
        let tools = self.tools(git);
        if tools.ssh_keygen.is_none() {
            return Ok(Vec::new());
        }
        let cwd = self.paths.git();
        std::fs::create_dir_all(&cwd).map_err(|e| refused("configReadOnly", e.to_string()))?;
        self.ssh(git, &tools, &home, &cwd).keys().map_err(git_error)
    }

    fn candidates(&self, git: &Git) -> Result<Vec<Candidate>, CommandError> {
        let keys = self.ssh_keys(git)?;
        let tools = self.tools(git);
        let user = self.user_config(git)?;
        Ok(signing::candidates(git, &tools, &self.paths.git(), &user, &keys))
    }

    fn profile(&self, id: &GitProfileId) -> Result<ActAs, CommandError> {
        self.acts()?
            .into_iter()
            .find(|a| a.profile.id == *id)
            .ok_or_else(|| CommandError::not_found(format!("no Git profile {id}")))
    }

    pub(super) fn signing_keys(&self, git: &Git, id: &GitProfileId) -> Result<Vec<SigningKeyView>, CommandError> {
        let act = self.profile(id)?;
        let found = self.candidates(git)?;
        let obvious = signing::obvious(&found, &act.profile.author_email, act.profile.machine).map(|c| c.id.clone());
        let current = act.profile.signing.key.as_ref();
        Ok(found
            .iter()
            .map(|c| SigningKeyView {
                id: c.id.clone(),
                format: c.key.format,
                label: c.key.label.clone(),
                detail: c.detail.clone(),
                settings: c.settings,
                current: current.is_some_and(|k| k.format == c.key.format && k.value == c.key.value),
                obvious: obvious.as_deref() == Some(c.id.as_str()),
            })
            .collect())
    }

    /// Turns signing on (with a key, proved once) or off, and writes it into the profile's
    /// repositories.
    pub(super) fn set_signing(
        &self,
        git: &Git,
        view: &GitView,
        id: &GitProfileId,
        on: bool,
        key_id: Option<&str>,
    ) -> Result<ProfileSaved, CommandError> {
        let before = self.profile(id)?;
        let mut profile = before.profile.clone();
        profile.signing.on = on;
        if on {
            let found = self.candidates(git)?;
            let chosen = match key_id {
                Some(key) => found.iter().find(|c| c.id == key),
                None => match &profile.signing.key {
                    Some(kept) => found.iter().find(|c| c.key.format == kept.format && c.key.value == kept.value),
                    None => signing::obvious(&found, &profile.author_email, profile.machine),
                },
            };
            let chosen = chosen.ok_or_else(|| refused("keyNeeded", "choose a key to sign with"))?;
            let tools = self.tools(git);
            let user = self.user_config(git)?;
            let askpass = self.askpass(git);
            if let Err(failed) = signing::probe(git, &tools, &self.paths.git(), &user, &chosen.key, askpass.as_deref())
            {
                return Err(refused("signProbeFailed", failed.message));
            }
            profile.signing.key = Some(chosen.key.clone());
        }
        if profile == before.profile {
            return self.saved(id, Vec::new(), Some((git, &*view.ws)));
        }
        self.store.database()?.upsert_git_profile(&profile)?;
        let after = ActAs { profile, ..before.clone() };
        let rows = self.store.database()?.git_repos_of(id)?;
        let pending = self.reapply(git, &view.ws, (&before, &after), &rows);
        tracing::info!(profile = %id, on, "a Git profile's signing was changed");
        self.changed(true, super::Touched::All);
        self.saved(id, pending, Some((git, &*view.ws)))
    }

    /// Makes an Ed25519 key in the `.ssh` folder; its comment is the profile's e-mail.
    pub(super) fn create_ssh_key(
        &self,
        git: &Git,
        name: &str,
        profile: Option<&GitProfileId>,
    ) -> Result<SshKey, CommandError> {
        let home = self.ssh_home(git).ok_or_else(|| refused("sshFailed", "no home folder"))?;
        let comment = match profile {
            Some(id) => self.profile(id)?.profile.author_email,
            None => name.to_string(),
        };
        let tools = self.tools(git);
        let cwd = self.paths.git();
        std::fs::create_dir_all(&cwd).map_err(|e| refused("configReadOnly", e.to_string()))?;
        let askpass: Option<PathBuf> = self.askpass(git);
        let made = self.ssh(git, &tools, &home, &cwd).create(name, &comment, askpass.as_deref(), None);
        made.map_err(|e| match e.code() {
            "keyExists" => refused("keyExists", "there is already a key with this name"),
            "keyNameInvalid" => CommandError::new(
                crate::runtime::CommandErrorKind::InvalidValue,
                Some("keyNameInvalid"),
                "not a key's name",
            ),
            code => refused(code, e.to_string()),
        })
    }

    /// A key's public half, as a host takes it.
    pub(super) fn public_key(&self, git: &Git, id: &str) -> Result<String, CommandError> {
        let key = self
            .ssh_keys(git)?
            .into_iter()
            .find(|k| k.fingerprint == id)
            .ok_or_else(|| CommandError::not_found("no such SSH key"))?;
        let home = self.ssh_home(git).ok_or_else(|| refused("sshFailed", "no home folder"))?;
        let tools = self.tools(git);
        self.ssh(git, &tools, &home, &self.paths.git()).public_key(&key).map_err(git_error)
    }
}

/// The keys a profile can sign with.
#[tauri::command]
#[specta::specta]
pub async fn git_signing_keys(
    rt: State<'_, Arc<Runtime>>,
    id: GitProfileId,
) -> Result<Vec<SigningKeyView>, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let git = rt.git.find(&rt).map_err(git_error)?;
        rt.git_identities.signing_keys(&git, &id)
    })
    .await
}

/// "Sign commits" and "Signing key", on the user's click: a key is proved before it is kept.
#[tauri::command]
#[specta::specta]
pub async fn git_signing_set(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    id: GitProfileId,
    on: bool,
    key_id: Option<String>,
) -> Result<ProfileSaved, CommandError> {
    let by = UserAction::clicked("git_signing_set");
    let (held, view) = (Arc::clone(&rt), Arc::clone(&view));
    let done = blocking(move || {
        crate::workspace::refresh_rules(&held, &view.ws, &held.adapter.config().paths)?;
        let git = held.git.find(&held).map_err(git_error)?;
        held.git_identities.set_signing(&git, &view, &id, on, key_id.as_deref())
    })
    .await;
    super::follow_chats(&rt, by);
    done
}

/// The SSH keys of this computer.
#[tauri::command]
#[specta::specta]
pub async fn git_ssh_keys(rt: State<'_, Arc<Runtime>>) -> Result<Vec<SshKeyView>, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let git = rt.git.find(&rt).map_err(git_error)?;
        Ok(rt.git_identities.ssh_keys(&git)?.iter().map(SshKeyView::of).collect())
    })
    .await
}

/// "New SSH key", on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_ssh_key_create(
    rt: State<'_, Arc<Runtime>>,
    name: String,
    profile_id: Option<GitProfileId>,
) -> Result<SshKeyView, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let git = rt.git.find(&rt).map_err(git_error)?;
        let key = rt.git_identities.create_ssh_key(&git, &name, profile_id.as_ref())?;
        tracing::info!("an SSH key was made");
        Ok(SshKeyView::of(&key))
    })
    .await
}

/// "Copy public key": the key's public half.
#[tauri::command]
#[specta::specta]
pub async fn git_ssh_public_key(rt: State<'_, Arc<Runtime>>, key_id: String) -> Result<String, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let git = rt.git.find(&rt).map_err(git_error)?;
        rt.git_identities.public_key(&git, &key_id)
    })
    .await
}
