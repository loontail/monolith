//! Why a git run did not do what was asked: [`GitError`] for what Monolith's own side says, and
//! [`classify`] for what git printed.
//!
//! Every run has `LC_ALL=C.UTF-8`, so the texts are English whatever the machine speaks. Text no
//! pattern knows stays [`FailureCode::Failed`] with its first line.

use std::time::Duration;

use crate::run::{GitVersion, MIN_VERSION};
use crate::text;

/// Where git was looked for, as the error says it.
const MISSING: &str = if cfg!(windows) {
    "git.exe was not found in PATH or the usual Git for Windows folders"
} else if cfg!(target_os = "macos") {
    "git was not found in PATH, Homebrew's or MacPorts' folders, or the Command Line Tools"
} else {
    "git was not found in PATH"
};

#[derive(Debug, thiserror::Error)]
pub enum GitError {
    #[error("{MISSING}")]
    Missing,
    /// macOS: only the Command Line Tools' stand-in is there, and they are not installed (it would
    /// ask the user to install them rather than run).
    #[error(
        "git is the Command Line Tools' /usr/bin/git, which are not installed: `xcode-select --install` installs them"
    )]
    NoDeveloperTools,
    #[error("git {found} is older than {MIN_VERSION}, which Monolith needs")]
    TooOld { found: GitVersion },
    #[error("git --version printed something unexpected: {0}")]
    Version(String),
    #[error("git could not start: {0}")]
    Spawn(String),
    /// `stderr` is cleaned and redacted.
    #[error("git {command} failed ({code}): {stderr}")]
    Failed { command: String, code: String, stderr: String },
    #[error("git {0} did not finish in time and was stopped")]
    Timeout(String),
    #[error("git {0} printed more than Monolith reads and was stopped")]
    TooMuchOutput(String),
    /// `gone`: nothing the run started runs any more.
    #[error("git {command} was cancelled")]
    Cancelled { command: String, gone: bool },
    #[error("git {command} printed output Monolith cannot read: {detail}")]
    Parse { command: String, detail: String },
    #[error("{0}")]
    Invalid(String),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
}

impl GitError {
    /// A stable code for the UI.
    pub fn code(&self) -> &'static str {
        match self {
            GitError::Missing => "gitMissing",
            GitError::NoDeveloperTools => "gitNoDeveloperTools",
            GitError::TooOld { .. } => "gitTooOld",
            GitError::Version(_) | GitError::Spawn(_) => "gitUnusable",
            GitError::Timeout(_) => "gitTimeout",
            GitError::TooMuchOutput(_) => "tooMuchOutput",
            GitError::Cancelled { .. } => "cancelled",
            GitError::Invalid(_) => "invalid",
            GitError::Failed { .. } => match self.cause() {
                Some(FailureCode::NotTrusted) => "notTrusted",
                Some(FailureCode::NotDownloaded) => "notDownloaded",
                Some(FailureCode::Gone) => "gone",
                _ => "gitFailed",
            },
            GitError::Parse { .. } | GitError::Io(_) => "gitFailed",
        }
    }

    /// What a failed run's text says, when a pattern knows it.
    pub fn cause(&self) -> Option<FailureCode> {
        let GitError::Failed { stderr, .. } = self else { return None };
        match classify(&Ran { stderr, ..Ran::default() }) {
            Verdict::Failed(f) if f.code != FailureCode::Failed => Some(f.code),
            _ => None,
        }
    }

    /// One sentence for a detail line: the first line git printed, or this error's text.
    pub fn line(&self) -> String {
        match self {
            GitError::Failed { stderr, .. } if !stderr.trim().is_empty() => text::first_line(stderr),
            e => e.to_string(),
        }
    }
}

/// Why an operation failed, as the UI words it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum FailureCode {
    AuthNeeded,
    AuthDenied,
    HostNotConnected,
    SshDenied,
    HostKeyUnknown,
    HostKeyChanged,
    RepoNotFound,
    HostUnreachable,
    TlsFailed,
    Behind,
    /// A branch that is not checked out has commits of its own its upstream has not: it cannot go
    /// forward to it.
    Diverged,
    RefusedByRemote,
    StaleLease,
    IndexLocked,
    LockLeft,
    ConfigLocked,
    NoIdentity,
    SignFailed,
    HookFailed,
    CheckedOutElsewhere,
    EmptyPick,
    Unrelated,
    ConflictsLeft,
    LongPath,
    BadPath,
    LfsMissing,
    NotDownloaded,
    DiskFull,
    ReadOnly,
    Damaged,
    NotTrusted,
    Timeout,
    TooMuchOutput,
    Gone,
    Protected,
    Failed,
}

impl FailureCode {
    pub const ALL: [FailureCode; 36] = [
        FailureCode::AuthNeeded,
        FailureCode::AuthDenied,
        FailureCode::HostNotConnected,
        FailureCode::SshDenied,
        FailureCode::HostKeyUnknown,
        FailureCode::HostKeyChanged,
        FailureCode::RepoNotFound,
        FailureCode::HostUnreachable,
        FailureCode::TlsFailed,
        FailureCode::Behind,
        FailureCode::Diverged,
        FailureCode::RefusedByRemote,
        FailureCode::StaleLease,
        FailureCode::IndexLocked,
        FailureCode::LockLeft,
        FailureCode::ConfigLocked,
        FailureCode::NoIdentity,
        FailureCode::SignFailed,
        FailureCode::HookFailed,
        FailureCode::CheckedOutElsewhere,
        FailureCode::EmptyPick,
        FailureCode::Unrelated,
        FailureCode::ConflictsLeft,
        FailureCode::LongPath,
        FailureCode::BadPath,
        FailureCode::LfsMissing,
        FailureCode::NotDownloaded,
        FailureCode::DiskFull,
        FailureCode::ReadOnly,
        FailureCode::Damaged,
        FailureCode::NotTrusted,
        FailureCode::Timeout,
        FailureCode::TooMuchOutput,
        FailureCode::Gone,
        FailureCode::Protected,
        FailureCode::Failed,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            FailureCode::AuthNeeded => "authNeeded",
            FailureCode::AuthDenied => "authDenied",
            FailureCode::HostNotConnected => "hostNotConnected",
            FailureCode::SshDenied => "sshDenied",
            FailureCode::HostKeyUnknown => "hostKeyUnknown",
            FailureCode::HostKeyChanged => "hostKeyChanged",
            FailureCode::RepoNotFound => "repoNotFound",
            FailureCode::HostUnreachable => "hostUnreachable",
            FailureCode::TlsFailed => "tlsFailed",
            FailureCode::Behind => "behind",
            FailureCode::Diverged => "diverged",
            FailureCode::RefusedByRemote => "refusedByRemote",
            FailureCode::StaleLease => "staleLease",
            FailureCode::IndexLocked => "indexLocked",
            FailureCode::LockLeft => "lockLeft",
            FailureCode::ConfigLocked => "configLocked",
            FailureCode::NoIdentity => "noIdentity",
            FailureCode::SignFailed => "signFailed",
            FailureCode::HookFailed => "hookFailed",
            FailureCode::CheckedOutElsewhere => "checkedOutElsewhere",
            FailureCode::EmptyPick => "emptyPick",
            FailureCode::Unrelated => "unrelated",
            FailureCode::ConflictsLeft => "conflictsLeft",
            FailureCode::LongPath => "longPath",
            FailureCode::BadPath => "badPath",
            FailureCode::LfsMissing => "lfsMissing",
            FailureCode::NotDownloaded => "notDownloaded",
            FailureCode::DiskFull => "diskFull",
            FailureCode::ReadOnly => "readOnly",
            FailureCode::Damaged => "damaged",
            FailureCode::NotTrusted => "notTrusted",
            FailureCode::Timeout => "timeout",
            FailureCode::TooMuchOutput => "tooMuchOutput",
            FailureCode::Gone => "gone",
            FailureCode::Protected => "protected",
            FailureCode::Failed => "failed",
        }
    }

    /// What a failed run that reached a remote says of its sign-in: `Some(false)` it was missing
    /// or refused, `Some(true)` the remote answered after it signed in (it refused a ref, or a
    /// hook failed after the transfer), `None` nothing: it never got that far, or cannot tell. A
    /// host answers "not found" also to a sign-in that may not see the repository.
    pub fn signed_in(self) -> Option<bool> {
        match self {
            FailureCode::AuthNeeded | FailureCode::AuthDenied | FailureCode::SshDenied => Some(false),
            FailureCode::Behind
            | FailureCode::Diverged
            | FailureCode::StaleLease
            | FailureCode::RefusedByRemote
            | FailureCode::HookFailed => Some(true),
            _ => None,
        }
    }
}

/// What a run printed, and what its operation knows.
#[derive(Clone, Copy, Debug, Default)]
pub struct Ran<'a> {
    pub stdout: &'a str,
    pub stderr: &'a str,
    /// The hooks of the operation that are present, in the order git runs them.
    pub hooks: &'a [String],
    /// How old `index.lock` is, when there is one and no git of ours runs here.
    pub lock_age: Option<Duration>,
}

/// A lock nobody has touched for this long was left behind.
pub const LOCK_LEFT_AFTER: Duration = Duration::from_secs(60);

/// A failed operation, as the strip shows it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Failure {
    pub code: FailureCode,
    /// The host, branch, hook, file or reason the sentence names.
    pub subject: Option<String>,
    pub files: Vec<String>,
    /// The first line that says something.
    pub line: String,
}

/// What a failed run means.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Verdict {
    Failed(Failure),
    /// Not a failure but a question: files in the way.
    Overwritten {
        files: Vec<String>,
        untracked: Vec<String>,
    },
}

/// The part of `text` after the first `start` and before the next `end`.
fn between<'a>(text: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let rest = &text[text.find(start)? + start.len()..];
    Some(&rest[..rest.find(end)?])
}

fn has(text: &str, any: &[&str]) -> bool {
    any.iter().any(|p| text.contains(p))
}

/// The paths git lists below a header, one per tab-indented line.
fn listed(text: &str, header: &[&str]) -> Vec<String> {
    let mut out = Vec::new();
    let mut inside = false;
    for line in text.lines() {
        if inside && let Some(path) = line.strip_prefix('\t') {
            out.push(path.trim_end().to_string());
            continue;
        }
        inside = header.iter().all(|h| line.contains(h));
    }
    out
}

/// The host a transport error names.
fn host_of(text: &str) -> Option<String> {
    let plain = |h: &str| {
        let h = h.trim().trim_matches(|c| matches!(c, '\'' | '"' | '.' | ','));
        (!h.is_empty() && !h.contains(char::is_whitespace)).then(|| h.to_string())
    };
    if let Some(rest) = text.split("://").nth(1) {
        let end = rest.find(|c: char| c.is_whitespace() || matches!(c, '/' | '\'' | '"' | '?')).unwrap_or(rest.len());
        let authority = &rest[..end];
        return plain(authority.rsplit('@').next().unwrap_or(authority));
    }
    for (start, end) in [
        ("Could not resolve host: ", "\n"),
        ("Could not resolve hostname ", ":"),
        ("host key is known for ", " "),
        ("connect to host ", " "),
        ("Failed to connect to ", " "),
    ] {
        let text = format!("{text}\n");
        if let Some(h) = between(&text, start, end) {
            return plain(h);
        }
    }
    // `git@host: Permission denied (publickey).`
    text.lines().find_map(|l| {
        let (user, _) = l.split_once(": Permission denied")?;
        plain(user.rsplit('@').next()?)
    })
}

/// What a transport (HTTPS, SSH) or the credentials said. Asked before what git says itself.
fn transport(text: &str) -> Option<FailureCode> {
    let known: &[(FailureCode, &[&str])] = &[
        (FailureCode::NotTrusted, &["detected dubious ownership in repository"]),
        (FailureCode::ConfigLocked, &["could not lock config file"]),
        (FailureCode::HostKeyChanged, &["REMOTE HOST IDENTIFICATION HAS CHANGED"]),
        (FailureCode::HostKeyUnknown, &["Host key verification failed", "host key is known for "]),
        (FailureCode::SshDenied, &["Permission denied (publickey", "Too many authentication failures"]),
        (
            FailureCode::AuthNeeded,
            &[
                "could not read Username for",
                "could not read Password for",
                "terminal prompts disabled",
                "unable to get password from user",
                "user interactivity has been disabled",
                "Authentication failed for",
                "The requested URL returned error: 401",
            ],
        ),
        (
            FailureCode::AuthDenied,
            &["The requested URL returned error: 403", "not allowed to push", "not allowed to upload code"],
        ),
        (
            FailureCode::RepoNotFound,
            &[
                "Repository not found",
                "does not appear to be a git repository",
                "The project you were looking for could not be found",
                "TF401019",
                "The requested URL returned error: 404",
            ],
        ),
        (
            FailureCode::TlsFailed,
            &[
                "SSL certificate problem",
                "server certificate verification failed",
                "SEC_E_UNTRUSTED_ROOT",
                "SEC_E_CERT_EXPIRED",
                "SEC_E_WRONG_PRINCIPAL",
                "CERT_TRUST_IS_UNTRUSTED_ROOT",
                "CRYPT_E_NO_REVOCATION_CHECK",
                "CRYPT_E_REVOCATION_OFFLINE",
                "SNI or certificate check failed",
            ],
        ),
        (
            FailureCode::HostUnreachable,
            &[
                "Could not resolve host",
                "Failed to connect to",
                "Couldn't connect to server",
                "Could not connect to server",
                "Connection timed out",
                "Connection refused",
                "Connection reset",
                "Connection closed by",
                "Network is unreachable",
                "No route to host",
                "Operation timed out",
                "he remote end hung up unexpectedly",
            ],
        ),
        (
            FailureCode::SignFailed,
            &[
                "failed to sign the data",
                "signing failed",
                "Couldn't load public key",
                "Couldn't find key in agent",
                "No private key found",
                "agent refused operation",
                "Load key \"",
            ],
        ),
        (
            FailureCode::NoIdentity,
            &[
                "Please tell me who you are",
                "unable to auto-detect email address",
                "empty ident name",
                "user.useConfigOnly set but no",
            ],
        ),
    ];
    // `remote: Permission to o/r.git denied to somebody.` and `fatal: repository '…' not found`.
    if text.lines().any(|l| l.contains("Permission to ") && l.contains(" denied")) {
        return Some(FailureCode::AuthDenied);
    }
    if text.lines().any(|l| l.contains("repository '") && l.contains("' not found")) {
        return Some(FailureCode::RepoNotFound);
    }
    known.iter().find(|(_, patterns)| has(text, patterns)).map(|(code, _)| *code)
}

/// The reason in the parentheses at the end of a push's ref line.
fn push_reason(line: &str) -> Option<String> {
    let open = line.rfind('(')?;
    let reason = line[open + 1..].trim_end().strip_suffix(')')?;
    Some(reason.trim().to_string())
}

/// What the per-ref lines of `push --porcelain` (or its usual output) say.
fn push(text: &str) -> Option<(FailureCode, Option<String>)> {
    let refused = text.lines().find(|l| l.trim_start().starts_with('!') && l.contains('['))?;
    let reason = push_reason(refused);
    let says = |what: &str| reason.as_deref().is_some_and(|r| r.contains(what));
    if says("stale info") {
        Some((FailureCode::StaleLease, None))
    } else if says("fetch first") || says("non-fast-forward") || says("needs force") {
        Some((FailureCode::Behind, None))
    } else {
        Some((FailureCode::RefusedByRemote, reason))
    }
}

/// The hook named in the output, else the first present one.
fn hook_of(text: &str, hooks: &[String]) -> Option<String> {
    let named = text.lines().find_map(|l| {
        let at = l.find(" hook")?;
        let word = l[..at].rsplit(|c: char| c.is_whitespace() || matches!(c, '\'' | '"' | '/' | '\\')).next()?;
        let word = word.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '-');
        hooks.iter().find(|h| h.as_str() == word).cloned()
    });
    named.or_else(|| hooks.first().cloned())
}

/// Says what a failed run means. First match wins.
pub fn classify(ran: &Ran<'_>) -> Verdict {
    let text = text::clean(&format!("{}\n{}", ran.stderr, ran.stdout));
    let line = {
        let first = text::first_line(ran.stderr);
        if first.is_empty() { text::first_line(ran.stdout) } else { first }
    };
    let fail = |code: FailureCode, subject: Option<String>| {
        Verdict::Failed(Failure { code, subject, files: Vec::new(), line: line.clone() })
    };
    let with_files = |code: FailureCode, files: Vec<String>| {
        Verdict::Failed(Failure { code, subject: files.first().cloned(), files, line: line.clone() })
    };
    // Git LFS that is not there also makes the remote end hang up: asked first.
    if text.contains("git-lfs") && has(&text, &["not found", "is not a git command"])
        || text.contains("smudge filter lfs failed")
    {
        return fail(FailureCode::LfsMissing, None);
    }
    // A remote that answers per ref took the sign-in; what its hooks say is the reason.
    if let Some((code, subject)) = push(&text) {
        return fail(code, subject);
    }
    if let Some(code) = transport(&text) {
        let subject = match code {
            FailureCode::NotTrusted => between(&text, "repository at '", "'").map(str::to_string),
            FailureCode::ConfigLocked | FailureCode::SignFailed | FailureCode::NoIdentity => None,
            _ => host_of(&text),
        };
        return fail(code, subject);
    }
    if text.contains("index.lock") && text.contains("File exists") || text.contains("Another git process") {
        let left = ran.lock_age.is_some_and(|age| age >= LOCK_LEFT_AFTER);
        return fail(if left { FailureCode::LockLeft } else { FailureCode::IndexLocked }, None);
    }
    if has(&text, &["would be overwritten by", "not uptodate. Cannot", " already exists, no checkout"]) {
        let mut files = listed(&text, &["local changes to the following files", "would be overwritten by"]);
        let mut untracked = listed(&text, &["untracked working tree files", "would be overwritten by"]);
        for l in text.lines() {
            // A stash that holds a file nobody tracks.
            if let Some(p) = l.strip_suffix(" already exists, no checkout") {
                untracked.push(p.to_string());
            }
            if let Some(p) = between(l, "Entry '", "' not uptodate") {
                files.push(p.to_string());
            } else if let Some(p) = between(l, "Untracked working tree file '", "' would be overwritten") {
                untracked.push(p.to_string());
            }
        }
        return Verdict::Overwritten { files, untracked };
    }
    // The last is a fetch's into a branch that is checked out.
    for mark in ["is already checked out at '", "is already used by worktree at '", "' checked out at '"] {
        if let Some(at) = between(&text, mark, "'") {
            return fail(FailureCode::CheckedOutElsewhere, Some(at.to_string()));
        }
    }
    if has(&text, &["previous cherry-pick is now empty", "nothing to commit"]) {
        return fail(FailureCode::EmptyPick, None);
    }
    if text.contains("unrelated histories") {
        return fail(FailureCode::Unrelated, None);
    }
    if has(&text, &["needs merge", "unmerged files", "unresolved conflict", "conflicts in the index"]) {
        let files = text.lines().filter_map(|l| l.strip_suffix(": needs merge")).map(str::to_string).collect();
        return with_files(FailureCode::ConflictsLeft, files);
    }
    if text.contains("Filename too long") {
        return fail(FailureCode::LongPath, None);
    }
    if let Some(path) = between(&text, "invalid path '", "'") {
        return with_files(FailureCode::BadPath, vec![path.to_string()]);
    }
    if has(&text, &["missing blob", "promisor", "lazy fetching disabled"]) {
        return fail(FailureCode::NotDownloaded, None);
    }
    if has(&text, &["No space left", "not enough space"]) {
        return fail(FailureCode::DiskFull, None);
    }
    if has(&text, &["Permission denied", "unable to create", "unable to unlink"]) {
        let file = ["unable to create file ", "unable to create '", "unable to unlink old '", "unable to unlink '"]
            .iter()
            .find_map(|start| {
                let rest = &text[text.find(start)? + start.len()..];
                let end = rest.find(['\'', ':', '\n']).unwrap_or(rest.len());
                Some(rest[..end].to_string())
            });
        return with_files(FailureCode::ReadOnly, file.into_iter().collect());
    }
    if has(
        &text,
        &[
            "is corrupt",
            "unable to read tree",
            "unable to read sha1",
            "loose object",
            "index file smaller than expected",
            "bad signature 0x",
            "index file corrupt",
            "bad config line",
            "invalid gitfile format",
        ],
    ) {
        return fail(FailureCode::Damaged, None);
    }
    // An object somebody named that is not there, as opposed to a repository that lost it.
    if text.contains("bad object HEAD") {
        return fail(FailureCode::Damaged, None);
    }
    if has(
        &text,
        &[
            "bad object",
            "unknown revision",
            "bad revision",
            "Not a valid object name",
            "Not a valid commit name",
            "not something we can merge",
            "did not match any file",
        ],
    ) {
        return fail(FailureCode::Gone, None);
    }
    if !ran.hooks.is_empty() {
        return fail(FailureCode::HookFailed, hook_of(&text, ran.hooks));
    }
    fail(FailureCode::Failed, None)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;

    fn err(stderr: &str) -> Failure {
        match classify(&Ran { stderr, ..Ran::default() }) {
            Verdict::Failed(f) => f,
            v => panic!("{v:?}"),
        }
    }

    #[test]
    fn a_refusal_of_the_remote_after_the_sign_in_counts_as_signed_in() {
        use FailureCode as C;
        let of = |codes: &[C]| codes.iter().map(|c| c.signed_in()).collect::<Vec<_>>();
        assert_eq!(of(&[C::AuthNeeded, C::AuthDenied, C::SshDenied]), [Some(false); 3]);
        assert_eq!(of(&[C::Behind, C::Diverged, C::StaleLease, C::RefusedByRemote, C::HookFailed]), [Some(true); 5]);
        let unknown = [C::RepoNotFound, C::HostUnreachable, C::TlsFailed, C::Timeout, C::HostKeyUnknown, C::Failed];
        assert_eq!(of(&unknown), [None; 6], "never got that far, or cannot tell");
    }

    #[test]
    fn codes_are_unique_and_lower_camel_case() {
        let mut names: Vec<&str> = FailureCode::ALL.iter().map(|c| c.as_str()).collect();
        assert!(
            names
                .iter()
                .all(|n| n.chars().all(|c| c.is_ascii_alphabetic()) && n.starts_with(|c: char| c.is_ascii_lowercase()))
        );
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), FailureCode::ALL.len());
    }

    #[test]
    fn transport_texts_of_git_ssh_and_the_hosts() {
        for (text, code, subject) in [
            (
                "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
                FailureCode::AuthNeeded,
                Some("github.com"),
            ),
            (
                "fatal: Cannot prompt because user interactivity has been disabled.\nfatal: could not read Password for 'https://u@gitlab.com'",
                FailureCode::AuthNeeded,
                Some("gitlab.com"),
            ),
            (
                "remote: Invalid username or token. Password authentication is not supported for Git operations.\nfatal: Authentication failed for 'https://github.com/o/r.git/'",
                FailureCode::AuthNeeded,
                Some("github.com"),
            ),
            (
                "remote: HTTP Basic: Access denied. If a password was provided for Git authentication, the password was incorrect.\nfatal: Authentication failed for 'https://gitlab.com/g/r.git/'",
                FailureCode::AuthNeeded,
                Some("gitlab.com"),
            ),
            (
                "remote: You are not allowed to push code to this project.\nfatal: unable to access 'https://gitlab.com/g/r.git/': The requested URL returned error: 403",
                FailureCode::AuthDenied,
                Some("gitlab.com"),
            ),
            (
                "remote: Permission to o/r.git denied to sam.\nfatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 403",
                FailureCode::AuthDenied,
                Some("github.com"),
            ),
            (
                "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
                FailureCode::SshDenied,
                Some("github.com"),
            ),
            (
                "No ED25519 host key is known for git.example.com and you have requested strict checking.\nHost key verification failed.",
                FailureCode::HostKeyUnknown,
                Some("git.example.com"),
            ),
            (
                "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.",
                FailureCode::HostKeyChanged,
                None,
            ),
            (
                "remote: Repository not found.\nfatal: repository 'https://github.com/o/none.git/' not found",
                FailureCode::RepoNotFound,
                Some("github.com"),
            ),
            ("fatal: 'C:/nowhere' does not appear to be a git repository", FailureCode::RepoNotFound, None),
            (
                "fatal: unable to access 'https://nohost.invalid/x/': Could not resolve host: nohost.invalid",
                FailureCode::HostUnreachable,
                Some("nohost.invalid"),
            ),
            (
                "ssh: Could not resolve hostname git.nohost: No such host is known.",
                FailureCode::HostUnreachable,
                Some("git.nohost"),
            ),
            (
                "fatal: unable to access 'https://self.example/x/': SSL certificate problem: self-signed certificate",
                FailureCode::TlsFailed,
                Some("self.example"),
            ),
            (
                "error: gpg failed to sign the data:\nfatal: failed to write commit object",
                FailureCode::SignFailed,
                None,
            ),
            (
                "error: Load key \"C:/k\": incorrect passphrase supplied to decrypt private key\n\nfatal: failed to write commit object",
                FailureCode::SignFailed,
                None,
            ),
            (
                "error: No private key found for public key \"/c/keys/id.pub\"?\n\nfatal: failed to write commit object",
                FailureCode::SignFailed,
                None,
            ),
            // The same words on the way to a host are the host's refusal.
            (
                "Load key \"C:/k\": invalid format\ngit@git.example.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
                FailureCode::SshDenied,
                Some("git.example.com"),
            ),
            (
                "sign_and_send_pubkey: signing failed for ED25519 \"k\" from agent: agent refused operation\ngit@h.example: Permission denied (publickey).",
                FailureCode::SshDenied,
                Some("h.example"),
            ),
            (
                "fatal: Cannot prompt because user interactivity has been disabled.\nfatal: could not read Username for 'https://github.com': terminal prompts disabled",
                FailureCode::AuthNeeded,
                Some("github.com"),
            ),
            (
                "remote: Write access to repository not granted.\nfatal: unable to access 'https://github.com/o/r/': The requested URL returned error: 403",
                FailureCode::AuthDenied,
                Some("github.com"),
            ),
            ("Author identity unknown\n\n*** Please tell me who you are.", FailureCode::NoIdentity, None),
            ("error: could not lock config file .git/config: File exists", FailureCode::ConfigLocked, None),
            (
                "fatal: detected dubious ownership in repository at 'C:/src/atlas'\nTo add an exception",
                FailureCode::NotTrusted,
                Some("C:/src/atlas"),
            ),
        ] {
            let f = err(text);
            assert_eq!((f.code, f.subject.as_deref()), (code, subject), "{text}");
        }
    }

    #[test]
    fn pushes_tell_behind_refused_and_stale_apart() {
        for (text, code, subject) in [
            ("!\trefs/heads/main:refs/heads/main\t[rejected] (fetch first)\nDone", FailureCode::Behind, None),
            (" ! [rejected]        main -> main (non-fast-forward)", FailureCode::Behind, None),
            ("!\trefs/heads/main:refs/heads/main\t[rejected] (stale info)", FailureCode::StaleLease, None),
            (
                "!\trefs/heads/main:refs/heads/main\t[remote rejected] (protected branch hook declined)",
                FailureCode::RefusedByRemote,
                Some("protected branch hook declined"),
            ),
        ] {
            let Verdict::Failed(f) = classify(&Ran { stdout: text, ..Ran::default() }) else { panic!("{text}") };
            assert_eq!((f.code, f.subject.as_deref()), (code, subject), "{text}");
        }
        // The remote's words about a protected branch are no refused sign-in.
        let protected = classify(&Ran {
            stdout: "!\trefs/heads/main:refs/heads/main\t[remote rejected] (pre-receive hook declined)\nDone",
            stderr: "remote: GitLab: You are not allowed to push code to protected branches on this project.\nerror: failed to push some refs to 'https://gitlab.com/g/r.git'",
            ..Ran::default()
        });
        let Verdict::Failed(f) = protected else { panic!("{protected:?}") };
        assert_eq!((f.code, f.subject.as_deref()), (FailureCode::RefusedByRemote, Some("pre-receive hook declined")));
    }

    #[test]
    fn files_in_the_way_are_a_question() {
        let text = "error: Your local changes to the following files would be overwritten by checkout:\n\tf.txt\n\tdir/a b.txt\nPlease commit your changes or stash them before you switch branches.\nerror: The following untracked working tree files would be overwritten by checkout:\n\tu.txt\nPlease move or remove them before you switch branches.\nAborting\n";
        let Verdict::Overwritten { files, untracked } = classify(&Ran { stderr: text, ..Ran::default() }) else {
            panic!()
        };
        assert_eq!(files, ["f.txt", "dir/a b.txt"]);
        assert_eq!(untracked, ["u.txt"]);
        let Verdict::Overwritten { files, untracked } = classify(&Ran {
            stderr: "error: Entry 'x.rs' not uptodate. Cannot merge.\nfatal: Could not reset index file",
            ..Ran::default()
        }) else {
            panic!()
        };
        assert_eq!((files.as_slice(), untracked.len()), (&["x.rs".to_string()][..], 0));
    }

    #[test]
    fn what_git_says_about_the_repository() {
        let locked =
            "fatal: Unable to create 'C:/r/.git/index.lock': File exists.\n\nAnother git process seems to be running";
        assert_eq!(err(locked).code, FailureCode::IndexLocked);
        let old = classify(&Ran { stderr: locked, lock_age: Some(Duration::from_secs(90)), ..Ran::default() });
        assert!(matches!(old, Verdict::Failed(Failure { code: FailureCode::LockLeft, .. })));
        for (text, code, subject) in [
            (
                "fatal: 'side' is already used by worktree at 'C:/wt/side'",
                FailureCode::CheckedOutElsewhere,
                Some("C:/wt/side"),
            ),
            (
                "fatal: refusing to fetch into branch 'refs/heads/side' checked out at 'C:/wt/side'",
                FailureCode::CheckedOutElsewhere,
                Some("C:/wt/side"),
            ),
            (
                "The previous cherry-pick is now empty, possibly due to conflict resolution.",
                FailureCode::EmptyPick,
                None,
            ),
            ("fatal: refusing to merge unrelated histories", FailureCode::Unrelated, None),
            ("f.txt: needs merge\nerror: you need to resolve", FailureCode::ConflictsLeft, Some("f.txt")),
            ("error: Committing is not possible because you have unmerged files.", FailureCode::ConflictsLeft, None),
            ("error: unable to create file a/b: Filename too long", FailureCode::LongPath, None),
            ("error: invalid path 'aux.txt'", FailureCode::BadPath, Some("aux.txt")),
            (
                "git-lfs filter-process: line 1: git-lfs: command not found\nfatal: the remote end hung up",
                FailureCode::LfsMissing,
                None,
            ),
            (
                "warning: lazy fetching disabled; some objects may not be available\nfatal: could not fetch 78981922613b2afb6025042ff6bd878ac1994e85 from promisor remote",
                FailureCode::NotDownloaded,
                None,
            ),
            ("error: file write error: No space left on device", FailureCode::DiskFull, None),
            ("error: unable to unlink old 'lib.rs': Invalid argument", FailureCode::ReadOnly, Some("lib.rs")),
            ("fatal: loose object 3dbd (stored in .git/objects/3d/bd) is corrupt", FailureCode::Damaged, None),
            ("fatal: .git/index: index file smaller than expected", FailureCode::Damaged, None),
            ("fatal: bad object HEAD", FailureCode::Damaged, None),
            ("fatal: bad object 0123456789012345678901234567890123456789", FailureCode::Gone, None),
            ("fatal: something new", FailureCode::Failed, None),
        ] {
            let f = err(text);
            assert_eq!((f.code, f.subject.as_deref()), (code, subject), "{text}");
        }
        assert_eq!(err("hint: no\nfatal: something new").line, "something new");
    }

    #[test]
    fn an_unknown_failure_with_hooks_present_is_the_hooks() {
        let hooks = ["pre-commit".to_string(), "commit-msg".to_string()];
        let verdict = |stderr: &str| match classify(&Ran { stderr, hooks: &hooks, ..Ran::default() }) {
            Verdict::Failed(f) => (f.code, f.subject),
            v => panic!("{v:?}"),
        };
        assert_eq!(verdict("lint failed"), (FailureCode::HookFailed, Some("pre-commit".into())));
        assert_eq!(
            verdict("husky - commit-msg hook exited with code 1"),
            (FailureCode::HookFailed, Some("commit-msg".into()))
        );
        // What git itself says wins.
        assert_eq!(verdict("error: gpg failed to sign the data").0, FailureCode::SignFailed);
    }

    #[test]
    fn read_errors_have_the_codes_of_the_contract() {
        let failed =
            |stderr: &str| GitError::Failed { command: "diff".into(), code: "128".into(), stderr: stderr.into() };
        assert_eq!(failed("fatal: detected dubious ownership in repository at 'C:/x'").code(), "notTrusted");
        assert_eq!(failed("fatal: could not fetch abc from promisor remote").code(), "notDownloaded");
        assert_eq!(failed("fatal: bad object 0123456789012345678901234567890123456789").code(), "gone");
        assert_eq!(failed("fatal: whatever").code(), "gitFailed");
        assert_eq!(failed("fatal: whatever").line(), "whatever");
        assert_eq!(GitError::Timeout("log".into()).code(), "gitTimeout");
        assert_eq!(GitError::TooMuchOutput("log".into()).code(), "tooMuchOutput");
    }
}
