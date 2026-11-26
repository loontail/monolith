//! SSH as git runs it (docs/design/redesign/git-profiles.md 6.12): the keys in the user's
//! `.ssh` folder and agent, a new key, a host's key and whether it is known, and a test of a
//! sign-in. Programs are git's own (`ssh-keygen`, `ssh-keyscan` beside its `ssh`); the test runs
//! the SSH command line git would run, through git's own shell.
//!
//! A private key is never opened: only its public half is read, and the private half is looked
//! for by its name. A passphrase is asked by the SSH tools themselves, through `SSH_ASKPASS`.

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::credential::{failed, message};
use crate::invocation::Kind;
use crate::run::{CancelToken, Git, GitError, RunOut, RunSpec};
use crate::text;
use crate::tools::{Tools, quoted, slashed};

/// How long a look at a key or a host's key may take.
const LOOK_LIMIT: Duration = Duration::from_secs(15);
/// How long a host is waited for (`ssh-keyscan -T`, `ConnectTimeout`).
const CONNECT_SECONDS: u32 = 10;
/// How long making a key may take: its passphrase is asked meanwhile.
const MAKE_LIMIT: Duration = Duration::from_secs(5 * 60);
/// Public keys looked at in the `.ssh` folder.
const MAX_KEYS: usize = 64;
/// The largest public key read.
const MAX_PUBLIC: u64 = 16 << 10;

/// The host keys the hosts publish themselves, by their SHA-256 fingerprints (the hosts' own
/// documentation, read again on 2026-11-25): a scanned key with one of these is marked as theirs.
const PUBLISHED: &[(&str, &[&str])] = &[
    (
        "github.com",
        &[
            "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU",
            "SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM",
            "SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s",
        ],
    ),
    (
        "gitlab.com",
        &[
            "SHA256:eUXGGm1YGsMAS7vkcx6JOJdOGHPem5gQp4taiCfCLB8",
            "SHA256:HbW3g8zUjNSksFbqTiUWPWg2Bq1x8xdGUrliXFzSnUw",
            "SHA256:ROQFvPThGrW4RuWLoL9tq9I9zJ42fK4XywyRtbOz/EQ",
        ],
    ),
    (
        "bitbucket.org",
        &[
            "SHA256:ybgmFkzwOSotHTHLJgHO0QN8L0xErw6vd0VhFA9m3SM",
            "SHA256:FC73VB6C4OQLSCrjEayhMp9UMxS97caD/Yyi2bhW/J0",
            "SHA256:46OSHA1Rmj8E8ERTC6xkNcmGOw9oFxYr0WF6zWW8l1E",
        ],
    ),
    ("ssh.dev.azure.com", &["SHA256:ohD8VZEXGWo6Ez8GSEJQ9WpafgLFsOfLOtGGQCQo6Og"]),
    (
        "codeberg.org",
        &[
            "SHA256:mIlxA9k46MmM6qdJOdMnAQpzGxF4WIVVL+fj+wZbw0g",
            "SHA256:T9FYDEHELhVkulEKKwge5aVhVTbqCW0MIRwAfpARs/E",
            "SHA256:6QQmYi4ppFS4/+zSZ5S4IU+4sa6rwvQ4PbhCtPEBekQ",
        ],
    ),
];

/// The host whose own key an SSH address uses (`ssh.github.com` answers with github.com's).
fn publisher(host: &str) -> &str {
    match host {
        "ssh.github.com" => "github.com",
        "altssh.gitlab.com" => "gitlab.com",
        "altssh.bitbucket.org" | "ssh.bitbucket.org" => "bitbucket.org",
        "vs-ssh.visualstudio.com" => "ssh.dev.azure.com",
        other => other,
    }
}

/// The host publishes this key itself.
pub fn published(host: &str, fingerprint: &str) -> bool {
    let host = publisher(host);
    PUBLISHED.iter().any(|(h, keys)| *h == host && keys.contains(&fingerprint))
}

/// A key pair in the user's `.ssh` folder, or one the agent holds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SshKey {
    /// Its SHA-256 fingerprint: what names it everywhere.
    pub fingerprint: String,
    /// The file's name (`id_ed25519`), or the agent's comment for a key it alone holds.
    pub name: String,
    /// The private half, when it is a file (never opened).
    pub path: Option<PathBuf>,
    /// The public half.
    pub public: Option<PathBuf>,
    /// `ED25519`, `RSA`, `ECDSA`.
    pub kind: String,
    pub bits: Option<u32>,
    pub comment: String,
    /// The agent holds it.
    pub in_agent: bool,
}

/// A host's key, as it would be written to `known_hosts`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostKey {
    /// The line (`host ssh-ed25519 AAAA…`).
    pub line: String,
    /// `ssh-ed25519`, `ecdsa-sha2-nistp256`, `ssh-rsa`.
    pub algorithm: String,
    pub fingerprint: String,
    /// It is one the host publishes.
    pub published: bool,
}

/// What a test of a sign-in found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SshTest {
    /// The account the host greeted, where it names one.
    pub user: Option<String>,
    /// The host knows the key, which waits for its passphrase: a test that asks nobody went no
    /// further.
    pub locked: bool,
}

/// Why a key could not be made.
#[derive(Debug, thiserror::Error)]
pub enum KeyError {
    #[error("there is already a key with this name")]
    Exists,
    #[error("not a key's name")]
    Name,
    #[error(transparent)]
    Git(#[from] GitError),
}

impl KeyError {
    pub fn code(&self) -> &'static str {
        match self {
            KeyError::Exists => "keyExists",
            KeyError::Name => "keyNameInvalid",
            KeyError::Git(e) => e.code(),
        }
    }
}

/// Why a test failed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SshFailure {
    /// `sshDenied`, `hostKeyUnknown`, `hostKeyChanged`, `hostUnreachable`, `sshFailed`.
    pub code: &'static str,
    pub message: String,
}

/// `256 SHA256:abc comment words (ED25519)`: bits, fingerprint, comment, kind.
fn read_fingerprint(line: &str) -> Option<(Option<u32>, String, String, String)> {
    let line = line.trim();
    let (head, kind) = line.rsplit_once(" (")?;
    let kind = kind.strip_suffix(')')?.to_string();
    let mut words = head.splitn(3, ' ');
    let bits = words.next()?.parse::<u32>().ok();
    let fingerprint = words.next().filter(|f| f.starts_with("SHA256:"))?.to_string();
    let comment = words.next().unwrap_or_default().to_string();
    Some((bits, fingerprint, comment, kind))
}

/// Files of the `.ssh` folder that OpenSSH reads as something else than a key.
const SSH_FILES: &[&str] =
    &["config", "known_hosts", "known_hosts2", "authorized_keys", "authorized_keys2", "environment", "rc"];

/// A key file's name as Monolith makes one: `[A-Za-z0-9._-]{1,60}`, not starting with a dot or
/// a dash, not ending with a dot, no file OpenSSH reads as something else, no public half's name
/// and no name Windows keeps for a device.
pub fn plain_key_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let stem = lower.split('.').next().unwrap_or_default();
    let device = matches!(stem, "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.as_bytes()[3].is_ascii_digit());
    (1..=60).contains(&name.len())
        && !name.starts_with(['.', '-'])
        && !name.ends_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && !SSH_FILES.contains(&lower.as_str())
        && !lower.ends_with(".pub")
        && !device
}

/// A host or a user as an argument of the SSH tools: plain, and nothing an option starts with.
fn plain_target(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 253
        && !text.starts_with('-')
        && text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// How `known_hosts` and `ssh-keyscan` name a host with a port of its own.
fn host_name(host: &str, port: Option<u16>) -> String {
    match port.filter(|p| *p != 22) {
        Some(port) => format!("[{host}]:{port}"),
        None => host.to_string(),
    }
}

/// The account a host greets in what a test printed.
pub fn greeting_user(said: &str) -> Option<String> {
    let word = |rest: &str| {
        let w: String =
            rest.chars().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')).collect();
        Some(w.trim_end_matches('.').to_string()).filter(|w| !w.is_empty())
    };
    for (start, skip) in [("Hi there, ", 0), ("Welcome to GitLab, @", 0), ("logged in as ", 0), ("Hi ", 0)] {
        if let Some(at) = said.find(start) {
            let rest = &said[at + start.len() + skip..];
            if start == "Hi " && rest.starts_with("there") {
                continue;
            }
            if let Some(user) = word(rest) {
                return Some(user);
            }
        }
    }
    None
}

/// Why SSH did not get in, by what it printed.
fn failure(said: &str) -> SshFailure {
    let lower = said.to_ascii_lowercase();
    let code = if lower.contains("remote host identification has changed")
        || lower.contains("host key for") && lower.contains("has changed")
    {
        "hostKeyChanged"
    } else if lower.contains("host key verification failed")
        || lower.contains("no ") && lower.contains("host key is known")
    {
        "hostKeyUnknown"
    } else if lower.contains("permission denied") || lower.contains("no more authentication methods") {
        "sshDenied"
    } else if [
        "could not resolve hostname",
        "connection timed out",
        "connection refused",
        "network is unreachable",
        "no route to host",
        "operation timed out",
        "connection closed by remote host",
    ]
    .iter()
    .any(|n| lower.contains(n))
    {
        "hostUnreachable"
    } else {
        "sshFailed"
    };
    SshFailure { code, message: message(said) }
}

/// SSH of this computer, as git runs it.
pub struct Ssh<'a> {
    pub git: &'a Git,
    pub tools: &'a Tools,
    /// The folder `.ssh` is in (the home folder git sees).
    pub home: &'a Path,
    /// Where the tools run: a folder no repository's settings apply to.
    pub cwd: &'a Path,
}

impl Ssh<'_> {
    /// The user's `.ssh` folder.
    pub fn dir(&self) -> PathBuf {
        self.home.join(".ssh")
    }

    fn keygen(&self) -> Result<&Path, GitError> {
        self.tools.ssh_keygen.as_deref().ok_or_else(|| GitError::Spawn("ssh-keygen is not installed".into()))
    }

    fn tool(&self, program: &Path, args: &[&str], stdin: Option<Vec<u8>>, limit: Duration) -> Result<RunOut, GitError> {
        let invocation = self.git.tool_invocation(program, self.cwd, args, &[], &[]);
        let mut spec = RunSpec::new(invocation, Kind::Net).limit(limit);
        if let Some(bytes) = stdin {
            spec = spec.stdin(bytes);
        }
        self.git.execute(spec)
    }

    /// Bits, fingerprint, comment and kind of a public key (a file, or the key itself on stdin).
    fn fingerprint(
        &self,
        public: Option<&Path>,
        text: Option<&str>,
    ) -> Result<(Option<u32>, String, String, String), GitError> {
        let file = public.map(|p| p.to_string_lossy().into_owned());
        let args: Vec<&str> = match &file {
            Some(file) => vec!["-l", "-E", "sha256", "-f", file],
            None => vec!["-l", "-E", "sha256", "-f", "-"],
        };
        let out = self.tool(self.keygen()?, &args, text.map(|t| format!("{t}\n").into_bytes()), LOOK_LIMIT)?;
        if !out.success() {
            return Err(failed("ssh-keygen", &out));
        }
        read_fingerprint(text::clean(&out.text()).lines().next().unwrap_or_default()).ok_or_else(|| GitError::Failed {
            command: "ssh-keygen".into(),
            code: "0".into(),
            stderr: "no fingerprint".into(),
        })
    }

    /// The keys of the user's `.ssh` folder (by their public halves) and of the agent.
    pub fn keys(&self) -> Result<Vec<SshKey>, GitError> {
        let mut out: Vec<SshKey> = Vec::new();
        let dir = self.dir();
        let mut publics: Vec<PathBuf> = match std::fs::read_dir(&dir) {
            Ok(entries) => entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|x| x == "pub"))
                .filter(|p| std::fs::metadata(p).is_ok_and(|m| m.is_file() && m.len() <= MAX_PUBLIC))
                .collect(),
            Err(_) => Vec::new(),
        };
        publics.sort();
        publics.truncate(MAX_KEYS);
        for public in publics {
            let Ok((bits, fingerprint, comment, kind)) = self.fingerprint(Some(&public), None) else { continue };
            let private = public.with_extension("");
            let name = private.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if out.iter().any(|k| k.fingerprint == fingerprint) {
                continue;
            }
            out.push(SshKey {
                fingerprint,
                name,
                path: private.is_file().then_some(private),
                public: Some(public),
                kind,
                bits,
                comment,
                in_agent: false,
            });
        }
        for (bits, fingerprint, comment, kind) in self.agent_keys() {
            match out.iter_mut().find(|k| k.fingerprint == fingerprint) {
                Some(known) => known.in_agent = true,
                None => out.push(SshKey {
                    name: comment.clone(),
                    fingerprint,
                    path: None,
                    public: None,
                    kind,
                    bits,
                    comment,
                    in_agent: true,
                }),
            }
        }
        Ok(out)
    }

    /// What the agent holds; nothing when there is none.
    fn agent_keys(&self) -> Vec<(Option<u32>, String, String, String)> {
        let Some(add) = self.tools.ssh_add.as_deref() else { return Vec::new() };
        let Ok(out) = self.tool(add, &["-l", "-E", "sha256"], None, LOOK_LIMIT) else { return Vec::new() };
        if !out.success() {
            return Vec::new();
        }
        text::clean(&out.text()).lines().filter_map(read_fingerprint).collect()
    }

    /// The public half of a key file, as the host takes it: one line.
    pub fn public_key(&self, key: &SshKey) -> Result<String, GitError> {
        let Some(public) = &key.public else { return Err(GitError::Invalid("the agent alone holds this key".into())) };
        let text = std::fs::read_to_string(public).map_err(GitError::Io)?;
        let line = text.lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with('#')).unwrap_or_default();
        let parts: Vec<&str> = line.split_whitespace().collect();
        let plain = parts.len() >= 2
            && (parts[0].starts_with("ssh-") || parts[0].starts_with("ecdsa-") || parts[0].starts_with("sk-"));
        if plain && line.len() <= MAX_PUBLIC as usize {
            Ok(line.to_string())
        } else {
            Err(GitError::Invalid("not a public key".into()))
        }
    }

    /// Makes an Ed25519 key in the `.ssh` folder. Its passphrase is asked through `askpass`
    /// (which may be left empty); never over a file.
    pub fn create(
        &self,
        name: &str,
        comment: &str,
        askpass: Option<&Path>,
        cancel: Option<&CancelToken>,
    ) -> Result<SshKey, KeyError> {
        if !plain_key_name(name)
            || comment.chars().any(char::is_control)
            || comment.len() > 200
            || comment.starts_with('-')
        {
            return Err(KeyError::Name);
        }
        let dir = self.dir();
        let private = dir.join(name);
        let public = dir.join(format!("{name}.pub"));
        if private.exists() || public.exists() {
            return Err(KeyError::Exists);
        }
        std::fs::create_dir_all(&dir).map_err(GitError::Io)?;
        let file = private.to_string_lossy().into_owned();
        let askpass = askpass.map(|p| p.to_string_lossy().into_owned());
        let mut set: Vec<(&str, &str)> = vec![("SSH_ASKPASS_REQUIRE", "force"), ("DISPLAY", ":0")];
        if let Some(askpass) = askpass.as_deref() {
            set.push(("SSH_ASKPASS", askpass));
        }
        let args = ["-q", "-t", "ed25519", "-f", file.as_str(), "-C", comment];
        let invocation = self.git.tool_invocation(self.keygen()?, self.cwd, &args, &set, &["SSH_ASKPASS"]);
        let mut spec = RunSpec::new(invocation, Kind::Net).limit(MAKE_LIMIT);
        if let Some(cancel) = cancel {
            spec = spec.cancel(cancel);
        }
        let out = self.git.execute(spec)?;
        if !out.success() || !public.is_file() {
            // Nothing half made stays.
            for f in [&private, &public] {
                let _ = std::fs::remove_file(f);
            }
            return Err(failed("ssh-keygen", &out).into());
        }
        let (bits, fingerprint, comment, kind) = self.fingerprint(Some(&public), None)?;
        Ok(SshKey {
            fingerprint,
            name: name.to_string(),
            path: Some(private),
            public: Some(public),
            kind,
            bits,
            comment,
            in_agent: false,
        })
    }

    /// The user's `known_hosts`.
    fn known_hosts(&self) -> PathBuf {
        self.dir().join("known_hosts")
    }

    /// The fingerprints `known_hosts` has for a host.
    pub fn known(&self, host: &str, port: Option<u16>) -> Result<Vec<String>, GitError> {
        if !plain_target(host) {
            return Err(GitError::Invalid("not a host's name".into()));
        }
        let file = self.known_hosts();
        if !file.is_file() {
            return Ok(Vec::new());
        }
        let name = host_name(host, port);
        let file = file.to_string_lossy().into_owned();
        let out = self.tool(self.keygen()?, &["-F", &name, "-f", &file, "-l", "-E", "sha256"], None, LOOK_LIMIT)?;
        // Not found is exit 1 with nothing printed.
        let fingerprints = text::clean(&out.text())
            .lines()
            .filter(|l| !l.starts_with('#'))
            .filter_map(|l| l.split_whitespace().find(|w| w.starts_with("SHA256:")).map(str::to_string))
            .collect();
        Ok(fingerprints)
    }

    /// The host's keys, from the host (the network, no sign-in); the best first.
    pub fn scan(&self, host: &str, port: Option<u16>) -> Result<Vec<HostKey>, GitError> {
        if !plain_target(host) {
            return Err(GitError::Invalid("not a host's name".into()));
        }
        let scan =
            self.tools.ssh_keyscan.as_deref().ok_or_else(|| GitError::Spawn("ssh-keyscan is not installed".into()))?;
        let timeout = CONNECT_SECONDS.to_string();
        let port_text = port.map(|p| p.to_string());
        let mut args = vec!["-T", timeout.as_str()];
        if let Some(port) = port_text.as_deref() {
            args.extend(["-p", port]);
        }
        args.extend(["--", host]);
        let out = self.tool(scan, &args, None, LOOK_LIMIT + Duration::from_secs(u64::from(CONNECT_SECONDS)))?;
        let mut keys = Vec::new();
        for line in text::clean(&out.text()).lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() < 3 || parts[0] != host_name(host, port) {
                continue;
            }
            let Ok((_, fingerprint, _, _)) = self.fingerprint(None, Some(line)) else { continue };
            keys.push(HostKey {
                line: line.to_string(),
                algorithm: parts[1].to_string(),
                published: published(host, &fingerprint),
                fingerprint,
            });
        }
        if keys.is_empty() {
            return Err(GitError::Failed {
                command: "ssh-keyscan".into(),
                code: "unreachable".into(),
                stderr: message(&out.stderr),
            });
        }
        let rank = |a: &str| match a {
            "ssh-ed25519" => 0,
            a if a.starts_with("ecdsa-") => 1,
            _ => 2,
        };
        keys.sort_by_key(|k| rank(&k.algorithm));
        Ok(keys)
    }

    /// Adds exactly this line to `known_hosts`.
    pub fn trust(&self, key: &HostKey) -> Result<(), GitError> {
        if key.line.contains(['\n', '\r', '\0']) {
            return Err(GitError::Invalid("not a host key".into()));
        }
        std::fs::create_dir_all(self.dir()).map_err(GitError::Io)?;
        let file = self.known_hosts();
        let ends_open = std::fs::read(&file).ok().is_some_and(|b| !b.is_empty() && !b.ends_with(b"\n"));
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&file).map_err(GitError::Io)?;
        let text = format!("{}{}\n", if ends_open { "\n" } else { "" }, key.line);
        f.write_all(text.as_bytes()).map_err(GitError::Io)
    }

    /// Signs in to `user@host` with `base` (the user's SSH command, which speaks OpenSSH's
    /// options) and, when given, one key. No host key is accepted.
    ///
    /// `ask`: the window a key's passphrase is asked in, for a test the user started. Without
    /// one nothing is asked, and a key that waits for its passphrase is told by the host's
    /// answer to its public half ([`SshTest::locked`]).
    #[allow(clippy::too_many_arguments)]
    pub fn test(
        &self,
        base: &str,
        user: &str,
        host: &str,
        port: Option<u16>,
        key: Option<&Path>,
        ask: Option<&Path>,
        cancel: Option<&CancelToken>,
    ) -> Result<SshTest, SshFailure> {
        let refuse = |why: &str| SshFailure { code: "sshFailed", message: why.to_string() };
        if !plain_target(host) || !plain_target(user) {
            return Err(refuse("not an address"));
        }
        let sh = self.tools.sh.as_deref().ok_or_else(|| refuse("git's shell is not there"))?;
        let batch = if ask.is_some() { "no" } else { "yes" };
        let mut line =
            format!("{base} -T -o BatchMode={batch} -o StrictHostKeyChecking=yes -o ConnectTimeout={CONNECT_SECONDS}");
        if ask.is_none() {
            // Its debug lines say whether the host knows a key it could not use.
            line.push_str(" -v");
        }
        if let Some(port) = port {
            line.push_str(&format!(" -p {port}"));
        }
        if let Some(key) = key {
            let path = quoted(&slashed(key)).ok_or_else(|| refuse("the key's path cannot be named"))?;
            line.push_str(&format!(" -i {path} -o IdentitiesOnly=yes"));
        }
        line.push_str(&format!(" -- {user}@{host}"));
        let window = ask.map(|p| p.to_string_lossy().into_owned());
        let set: Vec<(&str, &str)> = match window.as_deref() {
            Some(window) => vec![("SSH_ASKPASS", window), ("SSH_ASKPASS_REQUIRE", "force"), ("DISPLAY", ":0")],
            None => vec![("SSH_ASKPASS_REQUIRE", "never")],
        };
        let invocation = self.git.tool_invocation(sh, self.cwd, &["-c", &line], &set, &["SSH_ASKPASS"]);
        let limit =
            if ask.is_some() { MAKE_LIMIT } else { LOOK_LIMIT + Duration::from_secs(u64::from(CONNECT_SECONDS)) };
        let mut spec = RunSpec::new(invocation, Kind::Net).limit(limit);
        if let Some(cancel) = cancel {
            spec = spec.cancel(cancel);
        }
        let out = self.git.execute(spec).map_err(|e| match e {
            GitError::Cancelled { .. } => SshFailure { code: "cancelled", message: String::new() },
            e => refuse(&e.line()),
        })?;
        let printed = format!("{}\n{}", out.text(), out.stderr);
        let is_debug = |l: &&str| l.starts_with("debug1:") || l.starts_with("debug2:") || l.starts_with("debug3:");
        let accepted = printed.lines().filter(is_debug).any(|l| l.contains("Server accepts key"));
        let said = printed.lines().filter(|l| !is_debug(l)).collect::<Vec<_>>().join("\n");
        match out.code {
            Some(255) if ask.is_none() && accepted => Ok(SshTest { user: None, locked: true }),
            Some(255) => Err(failure(&said)),
            // The shell found no such program, or could not run it.
            Some(126 | 127) | None => Err(SshFailure { code: "sshFailed", message: message(&said) }),
            Some(_) => Ok(SshTest { user: greeting_user(&said), locked: false }),
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn what_the_tools_print_is_read() {
        assert_eq!(
            read_fingerprint("256 SHA256:abcDEF+/x sam@example.com laptop (ED25519)"),
            Some((Some(256), "SHA256:abcDEF+/x".into(), "sam@example.com laptop".into(), "ED25519".into()))
        );
        assert_eq!(read_fingerprint("3072 SHA256:x no comment (RSA)").unwrap().2, "no comment");
        assert_eq!(read_fingerprint("The agent has no identities."), None);
        assert_eq!(KeyError::Exists.code(), "keyExists");
        for (said, user) in [
            ("Hi sam! You've successfully authenticated, but GitHub does not provide shell access.", Some("sam")),
            ("Welcome to GitLab, @sam-x!", Some("sam-x")),
            ("Hi there, sam! You've successfully authenticated with the key named k", Some("sam")),
            ("authenticated via ssh key.\n\nYou can use git to connect to Bitbucket. logged in as sam.", Some("sam")),
            ("remote: Shell access is not supported.", None),
        ] {
            assert_eq!(greeting_user(said).as_deref(), user, "{said}");
        }
        for (said, code) in [
            ("git@h: Permission denied (publickey).", "sshDenied"),
            ("Host key verification failed.", "hostKeyUnknown"),
            ("@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@", "hostKeyChanged"),
            ("ssh: Could not resolve hostname nowhere: Name or service not known", "hostUnreachable"),
            ("kex_exchange_identification: something else", "sshFailed"),
        ] {
            assert_eq!(failure(said).code, code, "{said}");
        }
    }

    #[test]
    fn names_and_published_keys() {
        for good in ["id_ed25519", "work.key", "a-b_c"] {
            assert!(plain_key_name(good), "{good}");
        }
        for bad in ["", ".ssh", "-x", "a/b", "a b", "..", &"x".repeat(61), "key."] {
            assert!(!plain_key_name(bad), "{bad}");
        }
        // Files OpenSSH reads as its own, a public half's name, Windows' devices.
        for taken in ["config", "Config", "known_hosts", "known_hosts2", "authorized_keys", "rc", "environment"] {
            assert!(!plain_key_name(taken), "{taken}");
        }
        for odd in ["work.pub", "NUL", "con.key", "com1", "LPT9"] {
            assert!(!plain_key_name(odd), "{odd}");
        }
        for fine in ["configs", "work_config", "com", "console", "lpt"] {
            assert!(plain_key_name(fine), "{fine}");
        }
        assert!(published("github.com", "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU"));
        assert!(published("ssh.github.com", "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU"));
        assert!(!published("github.example.com", "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU"));
        assert!(!published("gitlab.com", "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU"));
        assert_eq!(host_name("h", Some(2222)), "[h]:2222");
        assert_eq!(host_name("h", Some(22)), "h");
        assert!(!plain_target("-oProxyCommand=x") && !plain_target("a;b") && plain_target("git.example.com"));
    }
}
