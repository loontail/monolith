//! What the stand-ins keep, in one JSON file named by `FAKE_GIT_TOOLS_STORE`. Without it a run
//! keeps nothing and finds nothing. Writes go through a lock file, so that stand-ins started at
//! once do not lose each other's changes.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// A sign-in of the Git Credential Manager stand-in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub namespace: String,
    pub protocol: String,
    pub host: String,
    #[serde(default)]
    pub path: String,
    pub username: String,
    pub password: String,
}

/// A login one of the command lines keeps in the system's key store.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Keyring {
    pub host: String,
    /// gh: the login (its own slot per login); glab: empty (one per host).
    pub login: String,
    pub token: String,
}

/// What one config folder of a command line knows: the logins per host, the active one last.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Folder {
    pub hosts: BTreeMap<String, Vec<String>>,
}

/// The state of one command line.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CliState {
    pub keyring: Vec<Keyring>,
    /// The user's own folder (`default`); a folder a variable names keeps its own file.
    pub folders: BTreeMap<String, Folder>,
}

/// Everything the stand-ins keep.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Store {
    pub credentials: Vec<Entry>,
    pub gh: CliState,
    pub glab: CliState,
    /// What the user answers in a window or the browser: `<user>:<password>` (the
    /// `FAKE_GCM_ANSWER` of a run comes first).
    pub answer: Option<String>,
    /// Tokens handed out so far.
    pub minted: u64,
    /// The public keys of hosts, as `ssh-keyscan` prints them, by host.
    pub host_keys: BTreeMap<String, Vec<String>>,
    /// GPG keys with a secret half, in `--with-colons` form; a key whose fingerprint is in
    /// `locked` cannot sign.
    pub gpg: String,
    pub locked: Vec<String>,
}

fn file() -> Option<PathBuf> {
    std::env::var_os("FAKE_GIT_TOOLS_STORE").map(PathBuf::from).filter(|p| !p.as_os_str().is_empty())
}

/// Held while a change is made.
struct Lock(Option<PathBuf>);

impl Lock {
    fn take() -> Lock {
        let Some(file) = file() else { return Lock(None) };
        let lock = file.with_extension("lock");
        let until = Instant::now() + Duration::from_secs(10);
        while Instant::now() < until {
            if std::fs::OpenOptions::new().write(true).create_new(true).open(&lock).is_ok() {
                return Lock(Some(lock));
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        // A stand-in that died left it: it is taken over.
        Lock(Some(lock))
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        if let Some(lock) = &self.0 {
            let _ = std::fs::remove_file(lock);
        }
    }
}

/// What is kept now.
pub fn load() -> Store {
    let text = file().and_then(|f| std::fs::read_to_string(f).ok()).unwrap_or_default();
    serde_json::from_str(&text).unwrap_or_default()
}

/// Changes what is kept, under the lock.
pub fn change<T>(f: impl FnOnce(&mut Store) -> T) -> T {
    let _lock = Lock::take();
    let mut store = load();
    let out = f(&mut store);
    if let (Some(file), Ok(text)) = (file(), serde_json::to_string_pretty(&store)) {
        let _ = std::fs::write(file, text);
    }
    out
}

/// A token for `login`, as the hosts' stand-in reads it back: `fake-<login>-<n>`; with `oauth`
/// one a host lets read repositories only.
pub fn mint(store: &mut Store, login: &str, oauth: bool) -> String {
    store.minted += 1;
    let kind = if oauth { "fakeoauth" } else { "fake" };
    format!("{kind}-{login}-{}", store.minted)
}

/// The login a token of [`mint`] is of, and whether it is one of a browser sign-in. A token
/// `fakeapi-<login>-<n>` stands for an API token of Bitbucket Cloud ([`is_api_token`]).
pub fn login_of(token: &str) -> Option<(String, bool)> {
    let (oauth, rest) = match token.strip_prefix("fakeoauth-") {
        Some(rest) => (true, rest),
        None => (false, token.strip_prefix("fake-").or_else(|| token.strip_prefix("fakeapi-"))?),
    };
    let (login, n) = rest.rsplit_once('-')?;
    let plain = !login.is_empty() && login.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    (plain && n.parse::<u64>().is_ok()).then(|| (login.to_string(), oauth))
}

/// A Bitbucket Cloud API token: its interface takes it only with the account's e-mail.
pub fn is_api_token(token: &str) -> bool {
    token.starts_with("fakeapi-") && login_of(token).is_some()
}

/// The user's answer: `<user>:<password>` of `FAKE_GCM_ANSWER`, else of the store.
pub fn answer() -> Option<(String, String)> {
    let text = std::env::var("FAKE_GCM_ANSWER").ok().or_else(|| load().answer)?;
    let (user, password) = text.split_once(':')?;
    Some((user.to_string(), password.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_name_their_login() {
        let mut store = Store::default();
        let token = mint(&mut store, "sam-x", false);
        assert_eq!(login_of(&token), Some(("sam-x".into(), false)));
        assert_eq!(login_of(&mint(&mut store, "sam", true)), Some(("sam".into(), true)));
        assert_eq!(login_of("fakeapi-sam-3"), Some(("sam".into(), false)));
        assert!(is_api_token("fakeapi-sam-3") && !is_api_token("fake-sam-3") && !is_api_token("fakeapi-"));
        for bad in ["fake-", "fake-sam", "fake-sa m-1", "ghp_x", "fake--1"] {
            assert_eq!(login_of(bad), None, "{bad}");
        }
    }
}
