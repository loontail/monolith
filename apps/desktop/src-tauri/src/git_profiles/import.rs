//! The user's own git identity as the first profile:
//! once, from the user's own setup only. Nothing is written but rows, and no sign-in is read:
//! of Git Credential Manager the names of its GitHub accounts, which it lists without asking.

use std::path::{Path, PathBuf};

use monolith_adapter_claude::session::now;
use monolith_core::git_profile::{RING_COLORS, check_author_email, check_author_name, check_label};
use monolith_core::{
    ApiAccess, GitHost, GitHostId, GitProfile, GitProfileId, HostKind, HostState, SignInMethod, Signing, SigningFormat,
    SigningKey,
};
use monolith_git::{Config, Git, native_path};
use monolith_store::StoreError;

use super::{GitIdentities, IMPORTED};
use crate::runtime::CommandError;

/// Profiles that come from files the user's settings include.
const MAX_INCLUDED: usize = 5;
/// Providers everybody may have an address at: such an address is nobody's work.
const PUBLIC_MAIL: &[&str] = &[
    "gmail.com",
    "googlemail.com",
    "outlook.com",
    "hotmail.com",
    "live.com",
    "msn.com",
    "icloud.com",
    "me.com",
    "mac.com",
    "yahoo.com",
    "ymail.com",
    "proton.me",
    "protonmail.com",
    "pm.me",
    "gmx.com",
    "gmx.net",
    "gmx.de",
    "web.de",
    "mail.com",
    "mail.ru",
    "yandex.ru",
    "yandex.com",
    "fastmail.com",
    "zoho.com",
    "tutanota.com",
    "tuta.com",
    "hey.com",
    "aol.com",
    "qq.com",
    "163.com",
    "126.com",
    "naver.com",
    "users.noreply.github.com",
];

/// Five random bytes.
pub(super) fn random() -> [u8; 5] {
    let mut out = [0u8; 5];
    out.copy_from_slice(&uuid::Uuid::new_v4().as_bytes()[..5]);
    out
}

/// What a settings file says of an author.
struct Author {
    name: String,
    email: String,
    signing: Signing,
}

/// Name, address and signing as git reads them; `None` when one of the first two is missing.
fn author(config: &Config) -> Option<Author> {
    let name = check_author_name(config.get("user.name")?)?;
    let email = check_author_email(config.get("user.email")?)?;
    Some(Author { name, email, signing: signing(config) })
}

fn signing(config: &Config) -> Signing {
    let format = config.get("gpg.format").map_or(Some(SigningFormat::Openpgp), SigningFormat::parse);
    let key = config.get("user.signingkey").filter(|v| !v.is_empty() && !v.contains(['\n', '\0']));
    let key = format.zip(key).map(|(format, value)| SigningKey {
        format,
        value: value.to_string(),
        label: match (format, Path::new(value).file_name()) {
            (SigningFormat::Ssh, Some(file)) if !value.contains(' ') => file.to_string_lossy().into_owned(),
            _ => value.chars().take(40).collect(),
        },
    });
    Signing { on: config.bool("commit.gpgsign").unwrap_or(false), key }
}

/// "Personal" for an address of a public provider, else "Work".
fn label_of(email: &str) -> &'static str {
    let host = email.rsplit('@').next().unwrap_or_default().to_ascii_lowercase();
    if PUBLIC_MAIL.contains(&host.as_str()) { "Personal" } else { "Work" }
}

/// `.gitconfig-work`, `work.inc`: "Work".
fn label_of_file(file: &Path) -> Option<String> {
    let name = file.file_name()?.to_string_lossy().to_lowercase();
    let stem = [".inc", ".gitconfig", ".config", ".conf", ".cfg", ".ini", ".txt"]
        .iter()
        .find_map(|end| name.strip_suffix(end))
        .unwrap_or(&name);
    let word = stem.trim_start_matches('.');
    let word = ["gitconfig", "config", "git"].iter().find_map(|start| word.strip_prefix(start)).unwrap_or(word);
    let word = word.trim_matches(|c: char| !c.is_alphanumeric());
    let word = if word.is_empty() { file.parent()?.file_name()?.to_string_lossy().to_lowercase() } else { word.into() };
    let mut chars = word.chars();
    let first: String = chars.next()?.to_uppercase().collect();
    check_label(&(first + &chars.as_str().chars().take(39).collect::<String>()))
}

/// The files the user's own settings include under a condition, each with the place of the
/// entry that includes it.
fn included(config: &Config, home: Option<&Path>) -> Vec<(usize, PathBuf)> {
    let mut out: Vec<(usize, PathBuf)> = Vec::new();
    for (at, e) in config.entries().iter().enumerate() {
        let key = e.key.to_ascii_lowercase();
        let (true, true, Some(value)) = (key.starts_with("includeif."), key.ends_with(".path"), &e.value) else {
            continue;
        };
        let path = match (value.strip_prefix("~/"), home) {
            (Some(rest), Some(home)) => home.join(native_path(rest)),
            _ => {
                let base = e.origin.as_deref().and_then(Path::parent);
                base.unwrap_or_else(|| Path::new("")).join(native_path(value))
            }
        };
        // Nothing on another computer is looked at.
        let local = path.is_absolute() && !path.to_string_lossy().starts_with(r"\\");
        if local && path.is_file() && !out.iter().any(|(_, known)| *known == path) {
            out.push((at, path));
        }
    }
    out
}

impl GitIdentities {
    /// The user's own identity was never taken, and there is no profile.
    pub(super) fn import_due(&self) -> bool {
        let Ok(db) = self.store.database() else { return false };
        let taken = self.store.setting_get(IMPORTED).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(false);
        !taken && db.git_profiles().is_ok_and(|p| p.is_empty())
    }

    /// Takes the user's own identity. Nothing is there: nothing is taken, and the next start looks
    /// again.
    pub(super) fn import(&self, git: &Git) -> Result<(), CommandError> {
        let dir = self.paths.git();
        std::fs::create_dir_all(&dir)
            .map_err(|e| CommandError::refused("configReadOnly", format!("no folder for Git profiles: {e}")))?;
        let own = git.user_config(&dir).map_err(crate::git::git_error)?;
        let Some(first) = author(&own) else { return Ok(()) };
        let mut labels: Vec<String> = Vec::new();
        let machine = self.add_imported(&first, label_of(&first.email).to_string(), true, &mut labels)?;
        self.import_github(git, &own, &machine);
        let mut emails = vec![first.email.to_lowercase()];
        for (at, file) in included(&own, git.home().as_deref()) {
            if emails.len() > MAX_INCLUDED {
                break;
            }
            let Ok(config) = git.file_config(&dir, &file) else { continue };
            // A file of another address; the rest is what git reads where the file applies: the
            // user's own settings with the file's in its place.
            if config.get("user.email").is_none() {
                continue;
            }
            let Some(more) = author(&own.with_included(at, &config)) else { continue };
            if emails.contains(&more.email.to_lowercase()) {
                continue;
            }
            let label = label_of_file(&file).unwrap_or_else(|| label_of(&more.email).to_string());
            self.add_imported(&more, label, false, &mut labels)?;
            emails.push(more.email.to_lowercase());
        }
        self.store.setting_set(IMPORTED, &true.into())?;
        tracing::info!(profiles = labels.len(), "the user's git identity became Git profiles");
        Ok(())
    }

    /// Adds an imported profile under a label no other one has.
    fn add_imported(
        &self,
        author: &Author,
        label: String,
        machine: bool,
        labels: &mut Vec<String>,
    ) -> Result<GitProfileId, StoreError> {
        let taken = |l: &str| labels.iter().any(|known| known.eq_ignore_ascii_case(l));
        let label = (1..)
            .map(|n| if n == 1 { label.clone() } else { format!("{label} {n}") })
            .find(|l| !taken(l))
            .unwrap_or_default();
        let at = labels.len();
        let profile = GitProfile {
            id: GitProfileId::from_random(random()),
            label: label.clone(),
            color: RING_COLORS[at % RING_COLORS.len()].to_string(),
            author_name: author.name.clone(),
            author_email: author.email.clone(),
            signing: author.signing.clone(),
            machine,
            position: u32::try_from(at).unwrap_or(u32::MAX),
            created_at: now(),
            picture: monolith_core::ProfilePicture::Auto,
        };
        self.store.database()?.upsert_git_profile(&profile)?;
        self.make_folders(&profile.id);
        labels.push(label);
        Ok(profile.id)
    }

    /// The GitHub account the user's other tools use becomes the profile's host.
    fn import_github(&self, git: &Git, own: &Config, profile: &GitProfileId) {
        let tools = self.tools(git);
        let Some(manager) = tools.credential_manager.as_deref().filter(|_| self.may_ask_manager()) else { return };
        let accounts = match git.github_accounts(manager, &self.paths.git(), "git", None) {
            Ok(accounts) => accounts,
            Err(e) => {
                tracing::info!(code = e.code(), "the GitHub accounts of this computer could not be listed");
                return;
            }
        };
        if accounts.is_empty() {
            return;
        }
        let named = own.get("credential.https://github.com.username");
        let account = match accounts.as_slice() {
            [one] => Some(one.clone()),
            // Of several the one the user's settings name; else the user picks one.
            many => many.iter().find(|a| named.is_some_and(|n| a.eq_ignore_ascii_case(n))).cloned(),
        };
        let host = GitHost {
            id: GitHostId::from_random(random()),
            profile_id: profile.clone(),
            kind: HostKind::Github,
            address: "github.com".to_string(),
            method: SignInMethod::CredentialManager,
            machine_sign_in: true,
            username: account.clone(),
            user_id: None,
            credential_user: account,
            commit_email: None,
            account_email: None,
            avatar: None,
            ssh: None,
            api: ApiAccess::Unknown,
            state: HostState::Connected,
            checked_at: None,
            position: 0,
        };
        if let Err(e) = self.store.database().and_then(|db| db.upsert_git_host(&host)) {
            tracing::warn!(error = %e, "the GitHub account of this computer cannot be kept");
        }
    }

    /// Where the profile's `gh` and `glab` keep what they know.
    pub(super) fn make_folders(&self, id: &GitProfileId) {
        let dir = self.paths.git_profile_dir(id);
        for name in ["gh", "glab"] {
            if let Err(e) = std::fs::create_dir_all(dir.join(name)) {
                tracing::warn!(error = %e, "a folder of a Git profile cannot be made");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_come_from_the_address_and_from_the_file() {
        assert_eq!(label_of("sam@gmail.com"), "Personal");
        assert_eq!(label_of("Sam@GMX.de"), "Personal");
        assert_eq!(label_of("sam@example.com"), "Work");
        for (file, label) in [
            (".gitconfig-work", "Work"),
            ("work.gitconfig", "Work"),
            (".gitconfig-Open-Source", "Open-source"),
            ("acme.inc", "Acme"),
            ("gitconfig_client2", "Client2"),
        ] {
            assert_eq!(label_of_file(&Path::new("C:/users/sam").join(file)).as_deref(), Some(label), "{file}");
        }
        assert_eq!(label_of_file(Path::new("C:/clients/acme/.gitconfig")).as_deref(), Some("Acme"));
    }
}
