//! The GitHub and GitLab command lines as sign-ins (docs/design/redesign/git-profiles.md 6.9,
//! 6.10): each run names the folder whose sign-in it is (`GH_CONFIG_DIR`, `GLAB_CONFIG_DIR`; the
//! user's own one when none is given), never takes a token from the environment, and asks
//! nothing on a terminal: a sign-in prints its one-time code and its page, which come back as a
//! [`Code`].
//!
//! What their key stores keep, by their source: gh keeps a token per host and login, shared by
//! every folder that has signed in with that login; glab keeps one per host on a computer.

use std::path::Path;
use std::time::Duration;

use crate::credential::{SIGN_IN_LIMIT, failed};
use crate::invocation::Kind;
use crate::run::{CancelToken, Git, GitError, RunSpec};
use crate::text;

/// How long a look at a sign-in may take.
const LOOK_LIMIT: Duration = Duration::from_secs(30);
/// The largest answer of `api` kept.
const MAX_API: usize = 4 << 20;

/// Which of the two.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum CliKind {
    Github,
    Gitlab,
}

impl CliKind {
    /// The variable that names its folder.
    pub fn folder_variable(self) -> &'static str {
        match self {
            CliKind::Github => "GH_CONFIG_DIR",
            CliKind::Gitlab => "GLAB_CONFIG_DIR",
        }
    }

    /// Variables that would sign it in, or point it elsewhere, instead of its folder.
    fn overrides(self) -> &'static [&'static str] {
        match self {
            CliKind::Github => &[
                "GH_TOKEN",
                "GITHUB_TOKEN",
                "GH_ENTERPRISE_TOKEN",
                "GITHUB_ENTERPRISE_TOKEN",
                "GH_HOST",
                "GH_CONFIG_DIR",
                "GH_REPO",
            ],
            CliKind::Gitlab => &[
                "GITLAB_TOKEN",
                "GL_TOKEN",
                "GITLAB_ACCESS_TOKEN",
                "OAUTH_TOKEN",
                "GITLAB_HOST",
                "GL_HOST",
                "GLAB_CONFIG_DIR",
                "GITLAB_URI",
            ],
        }
    }
}

/// A one-time code and the page it is entered on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Code {
    pub code: String,
    pub url: String,
}

/// What a sign-in printed besides its code.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct LoginOut {
    /// It could not keep the token in the system's key store and wrote it into a file.
    pub plain_text: bool,
}

/// A host name or a login as an argument: plain, and nothing an option starts with.
fn plain_word(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 255
        && !text.starts_with('-')
        && text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':'))
}

/// One of the two command lines, as one folder's sign-in.
pub struct Cli<'a> {
    pub git: &'a Git,
    pub kind: CliKind,
    pub exe: &'a Path,
    /// Where it runs: a folder no repository's settings apply to.
    pub cwd: &'a Path,
    /// `None`: the user's own folder.
    pub folder: Option<&'a Path>,
    /// Ends a sign-in that waits for the user.
    pub cancel: Option<&'a CancelToken>,
}

impl Cli<'_> {
    fn spec<'s>(&self, args: &[&str]) -> RunSpec<'s> {
        let folder = self.folder.map(|f| f.to_string_lossy().into_owned());
        let mut set: Vec<(&str, &str)> = vec![("NO_COLOR", "1"), ("CLICOLOR", "0")];
        if let Some(folder) = folder.as_deref() {
            set.push((self.kind.folder_variable(), folder));
        }
        match self.kind {
            CliKind::Github => set.extend([("GH_PROMPT_DISABLED", "1"), ("GH_NO_UPDATE_NOTIFIER", "1")]),
            CliKind::Gitlab => set.extend([("NO_PROMPT", "1"), ("GLAB_CHECK_UPDATE", "false")]),
        }
        let invocation = self.git.tool_invocation(self.exe, self.cwd, args, &set, self.kind.overrides());
        RunSpec::new(invocation, Kind::Net).limit(LOOK_LIMIT)
    }

    fn checked(host: &str) -> Result<(), GitError> {
        if plain_word(host) { Ok(()) } else { Err(GitError::Invalid("not a host's name".into())) }
    }

    /// Signs in to `host` in the browser (with a code where it says one). `on_code` gets the
    /// one-time code and its page when the program prints them.
    pub fn login(&self, host: &str, device: bool, on_code: &mut dyn FnMut(Code)) -> Result<LoginOut, GitError> {
        Self::checked(host)?;
        let args: Vec<&str> = match self.kind {
            CliKind::Github => {
                vec!["auth", "login", "--hostname", host, "--git-protocol", "https", "--web", "--skip-ssh-key"]
            }
            CliKind::Gitlab => vec!["auth", "login", "--hostname", host, if device { "--device" } else { "--web" }],
        };
        let mut printed = Printed::default();
        let mut hear = |bytes: &[u8]| {
            if let Some(code) = printed.hear(bytes) {
                on_code(code);
            }
        };
        let mut spec = self.spec(&args).breakaway().limit(SIGN_IN_LIMIT).on_stderr(&mut hear);
        if let Some(cancel) = self.cancel {
            spec = spec.cancel(cancel);
        }
        let out = self.git.execute(spec)?;
        let all = format!("{}\n{}", out.text(), out.stderr).to_ascii_lowercase();
        if !printed.told
            && let Some(code) = read_code(&out.text())
        {
            on_code(code);
        }
        if !out.success() {
            return Err(failed(self.exe_name(), &out));
        }
        Ok(LoginOut { plain_text: all.contains("plain text") || all.contains("insecure storage") })
    }

    /// The login the folder is signed in to `host` with; `None` when it is not.
    pub fn status(&self, host: &str) -> Result<Option<String>, GitError> {
        Ok(self.logins(host)?.active)
    }

    /// Every login the folder has for `host`, and the one it uses.
    pub fn logins(&self, host: &str) -> Result<Logins, GitError> {
        Self::checked(host)?;
        let out = self.git.execute(self.spec(&["auth", "status", "--hostname", host]))?;
        let said = text::clean(&format!("{}\n{}", out.text(), out.stderr));
        Ok(read_logins(&said, host))
    }

    /// Signs the folder out of `host` (gh: the one login; it then uses another one it has).
    pub fn logout(&self, host: &str, user: Option<&str>) -> Result<(), GitError> {
        Self::checked(host)?;
        let mut args = vec!["auth", "logout", "--hostname", host];
        if let Some(user) = user.filter(|_| self.kind == CliKind::Github) {
            if !plain_word(user) {
                return Err(GitError::Invalid("not an account's name".into()));
            }
            args.extend(["--user", user]);
        }
        let out = self.git.execute(self.spec(&args))?;
        if out.success() { Ok(()) } else { Err(failed(self.exe_name(), &out)) }
    }

    /// gh: the folder uses another of its logins for `host`.
    pub fn switch(&self, host: &str, user: &str) -> Result<(), GitError> {
        Self::checked(host)?;
        if self.kind != CliKind::Github || !plain_word(user) {
            return Err(GitError::Invalid("not an account's name".into()));
        }
        let out = self.git.execute(self.spec(&["auth", "switch", "--hostname", host, "--user", user]))?;
        if out.success() { Ok(()) } else { Err(failed(self.exe_name(), &out)) }
    }

    /// `api` of the host as the folder's sign-in: the answer's body. `path` is relative
    /// (`user`, `projects/1/merge_requests`).
    pub fn api(&self, host: &str, path: &str) -> Result<Vec<u8>, GitError> {
        Self::checked(host)?;
        let plain =
            |c: char| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.' | '?' | '=' | '&' | '%' | ':');
        if path.is_empty() || path.starts_with(['-', '/']) || !path.chars().all(plain) {
            return Err(GitError::Invalid("not a path of the host's interface".into()));
        }
        let out = self.git.execute(self.spec(&["api", "--hostname", host, path]).max_stdout(MAX_API))?;
        if out.success() { Ok(out.stdout) } else { Err(failed(self.exe_name(), &out)) }
    }

    /// `api --method POST` with a JSON body on stdin (GitHub's `graphql`, a new repository):
    /// whether the host took it, and the answer's body, which says why when it did not.
    pub fn post(&self, host: &str, path: &str, body: &[u8]) -> Result<(bool, Vec<u8>), GitError> {
        Self::checked(host)?;
        let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.' | '%');
        if path.is_empty() || path.starts_with(['-', '/']) || !path.chars().all(plain) {
            return Err(GitError::Invalid("not a path of the host's interface".into()));
        }
        let args = ["api", "--hostname", host, "--method", "POST", path, "--input", "-"];
        let out = self.git.execute(self.spec(&args).stdin(body.to_vec()).max_stdout(MAX_API))?;
        Ok((out.success(), out.stdout))
    }

    fn exe_name(&self) -> &'static str {
        match self.kind {
            CliKind::Github => "gh",
            CliKind::Gitlab => "glab",
        }
    }
}

/// What a sign-in has printed so far, as it arrives in parts.
#[derive(Default)]
struct Printed {
    bytes: Vec<u8>,
    told: bool,
}

impl Printed {
    /// Takes the next part; the code and its page the first time both are whole. A part may end
    /// inside the code, its page's address or a character, so only what stands before the last
    /// space or line end is read.
    fn hear(&mut self, part: &[u8]) -> Option<Code> {
        if self.told {
            return None;
        }
        self.bytes.extend_from_slice(part);
        let text = String::from_utf8_lossy(&self.bytes);
        let code = read_code(&text[..text.rfind(char::is_whitespace)?])?;
        self.told = true;
        Some(code)
    }
}

/// A one-time code and its page in what a sign-in printed: `XXXX-XXXX` after the word "code",
/// and the first https address.
pub fn read_code(printed: &str) -> Option<Code> {
    let lower = printed.to_ascii_lowercase();
    let after = &printed[lower.find("code")? + 4..];
    let word = after
        .split(|c: char| c.is_whitespace() || matches!(c, ':' | '"' | '\''))
        .find(|w| w.len() >= 6 && w.contains('-') && w.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))?;
    let url = printed.split_whitespace().find(|w| w.starts_with("https://"))?;
    let url = url.trim_end_matches(['.', ',', ')', '"', '\'']);
    (url.len() <= 2048 && !url.contains(['<', '>'])).then(|| Code { code: word.to_string(), url: url.to_string() })
}

/// What a config folder has for a host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Logins {
    /// Every login, as the status lists them.
    pub all: Vec<String>,
    /// The one it signs in with.
    pub active: Option<String>,
}

impl Logins {
    /// The folder has this login, active or not.
    pub fn has(&self, login: &str) -> bool {
        self.all.iter().any(|l| l.eq_ignore_ascii_case(login))
    }
}

/// The login a status names for `host`: gh's active account ("Logged in to h account sam", or
/// "as sam" before 2.40), glab's "Logged in to h as sam".
pub fn read_login(said: &str, host: &str) -> Option<String> {
    read_logins(said, host).active
}

/// Every login a status names for `host`, and the active one.
pub fn read_logins(said: &str, host: &str) -> Logins {
    let mut found: Vec<(String, bool)> = Vec::new();
    let marker = format!("logged in to {}", host.to_ascii_lowercase());
    for line in said.lines() {
        let lower = line.to_ascii_lowercase();
        if let Some(at) = lower.find(&marker) {
            let rest = &line[at + marker.len()..];
            let mut words = rest.split_whitespace();
            let login = match words.next() {
                Some("account" | "as") => words.next(),
                _ => None,
            };
            if let Some(login) =
                login.map(|l| l.trim_matches(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))))
            {
                found.push((login.to_string(), false));
            }
        } else if lower.contains("active account: true")
            && let Some(last) = found.last_mut()
        {
            last.1 = true;
        }
    }
    found.retain(|(login, _)| plain_word(login));
    let active = found.iter().find(|(_, active)| *active).or(found.first()).map(|(login, _)| login.clone());
    Logins { all: found.into_iter().map(|(login, _)| login).collect(), active }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_code_and_its_page_are_read_from_what_is_printed() {
        let gh = "! First copy your one-time code: 1A2B-3C4D\nOpen this URL to continue in your web browser: https://github.com/login/device\n";
        assert_eq!(
            read_code(gh),
            Some(Code { code: "1A2B-3C4D".into(), url: "https://github.com/login/device".into() })
        );
        let lab = "Your device code: ABCD-EFGH\nVisit https://gitlab.example.com/oauth/device.\n";
        assert_eq!(read_code(lab).map(|c| c.url), Some("https://gitlab.example.com/oauth/device".into()));
        assert_eq!(read_code("! First copy your one-time code: 1A2B-3C4D\n"), None, "no page yet");
        assert_eq!(read_code("Opening https://x in your browser"), None);
    }

    #[test]
    fn a_code_is_told_once_when_its_words_have_arrived_whole() {
        let said = "! First copy your one\u{2011}time code: 1A2B-3C4D\nOpen this URL to continue in your web browser: https://github.com/login/device\n";
        let whole = Code { code: "1A2B-3C4D".into(), url: "https://github.com/login/device".into() };
        let said = said.as_bytes();
        // In two parts cut anywhere: inside the code, the address and a character too.
        for cut in 1..said.len() {
            let mut printed = Printed::default();
            let told: Vec<Code> = [&said[..cut], &said[cut..]].into_iter().filter_map(|p| printed.hear(p)).collect();
            assert_eq!(told, std::slice::from_ref(&whole), "cut at {cut}");
        }
        // A byte at a time.
        let mut printed = Printed::default();
        let told: Vec<Code> = said.chunks(1).filter_map(|p| printed.hear(p)).collect();
        assert_eq!(told, [whole]);
        // Nothing before the address ends.
        let mut printed = Printed::default();
        assert_eq!(printed.hear(b"Your device code: ABCD-EFGH\nVisit https://gitlab.example.com/oauth/dev"), None);
        assert_eq!(printed.hear(b"ice.\n").map(|c| c.url), Some("https://gitlab.example.com/oauth/device".into()));
    }

    #[test]
    fn the_login_is_the_active_accounts() {
        let gh = "github.com\n  ✓ Logged in to github.com account other (keyring)\n  - Active account: false\n  ✓ Logged in to github.com account sam (keyring)\n  - Active account: true\n  - Token: gho_************************************\n";
        assert_eq!(read_login(gh, "github.com").as_deref(), Some("sam"));
        let all = read_logins(gh, "github.com");
        assert_eq!(
            (all.all.as_slice(), all.active.as_deref()),
            (&["other".to_string(), "sam".to_string()][..], Some("sam"))
        );
        assert!(all.has("Other") && !all.has("alex"));
        assert_eq!(read_logins("You are not logged into any GitHub hosts.", "github.com"), Logins::default());
        assert_eq!(
            read_login("✓ Logged in to github.com as old-style (keyring)", "github.com").as_deref(),
            Some("old-style")
        );
        let lab = "gitlab.com\n  ✓ Logged in to gitlab.com as sam (C:\\Users\\x\\config.yml)\n";
        assert_eq!(read_login(lab, "gitlab.com").as_deref(), Some("sam"));
        assert_eq!(read_login("You are not logged into any GitHub hosts.", "github.com"), None);
        assert_eq!(read_login("✓ Logged in to other.example account sam", "github.com"), None);
        assert!(!plain_word("--user") && !plain_word("a b") && plain_word("git.example.com:8443"));
    }
}
