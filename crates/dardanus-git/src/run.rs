//! Finding `git.exe` and running it (module docs in `lib.rs`).

use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The oldest git Dardanus runs: `worktree list --porcelain -z` arrived in 2.36.
pub const MIN_VERSION: GitVersion = GitVersion { major: 2, minor: 36, patch: 0 };

/// How long a read-only command may run before it is stopped (reads only: a stopped
/// read leaves nothing half-written).
pub const READ_TIMEOUT: Duration = Duration::from_secs(60);

/// Largest stdout a command may produce (porcelain of a huge repository stays far below).
const MAX_STDOUT: usize = 64 << 20;
/// Kept of stderr for an error message.
const MAX_STDERR: usize = 4 << 10;

/// Variables that would point git at another repository, index or object store; never
/// passed on from the environment block.
pub const REPOSITORY_VARIABLES: &[&str] = &[
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_NAMESPACE",
    "GIT_CEILING_DIRECTORIES",
    "GIT_DISCOVERY_ACROSS_FILESYSTEM",
    "GIT_OPTIONAL_LOCKS",
    "GIT_TERMINAL_PROMPT",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct GitVersion {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
}

impl GitVersion {
    /// From `git version 2.51.0.windows.1`.
    pub fn parse(text: &str) -> Option<GitVersion> {
        let rest = text.trim().strip_prefix("git version ")?;
        let mut parts = rest.split(['.', ' ', '-']).map(|p| p.parse::<u32>());
        let major = parts.next()?.ok()?;
        let minor = parts.next()?.ok()?;
        let patch = parts.next().and_then(Result::ok).unwrap_or(0);
        Some(GitVersion { major, minor, patch })
    }
}

impl std::fmt::Display for GitVersion {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)
    }
}

#[derive(Debug, thiserror::Error)]
pub enum GitError {
    #[error("git.exe was not found in PATH or the usual Git for Windows folders")]
    Missing,
    #[error("git {found} is older than {MIN_VERSION}, which Dardanus worktrees need")]
    TooOld { found: GitVersion },
    #[error("git --version printed something unexpected: {0}")]
    Version(String),
    #[error("git could not start: {0}")]
    Spawn(String),
    #[error("git {command} failed ({code}): {stderr}")]
    Failed { command: String, code: String, stderr: String },
    #[error("git {0} did not finish in time and was stopped")]
    Timeout(String),
    #[error("git {command} printed output Dardanus cannot read: {detail}")]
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
            GitError::TooOld { .. } => "gitTooOld",
            GitError::Version(_) | GitError::Spawn(_) => "gitUnusable",
            GitError::Failed { .. } => "gitFailed",
            GitError::Timeout(_) => "gitTimeout",
            GitError::Parse { .. } => "gitOutput",
            GitError::Invalid(_) => "invalid",
            GitError::Io(_) => "io",
        }
    }
}

fn value<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty())
}

/// An absolute local path (`X:\...`), not a UNC or device path.
fn absolute_local(dir: &str) -> Option<PathBuf> {
    let d = dir.trim().trim_matches('"');
    let b = d.as_bytes();
    let ok = if cfg!(windows) {
        b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')
    } else {
        d.starts_with('/')
    };
    ok.then(|| PathBuf::from(d))
}

/// Where `git.exe` is, from an environment block (module docs): the absolute `PATH`
/// entries in order, then `%ProgramFiles%`, `%ProgramW6432%` and
/// `%LOCALAPPDATA%\Programs` `\Git\cmd\git.exe`. `is_file` is the file check (tests).
pub fn locate_in(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "git.exe" } else { "git" };
    let sep = if cfg!(windows) { ';' } else { ':' };
    let from_path =
        value(env, "PATH").into_iter().flat_map(|p| p.split(sep)).filter_map(absolute_local).map(|dir| dir.join(exe));
    let installs = [("ProgramFiles", ""), ("ProgramW6432", ""), ("LOCALAPPDATA", "Programs")]
        .into_iter()
        .filter_map(|(var, sub)| value(env, var).and_then(absolute_local).map(|d| (d, sub)))
        .map(|(d, sub)| {
            let base = if sub.is_empty() { d } else { d.join(sub) };
            base.join("Git").join("cmd").join(exe)
        });
    from_path.chain(installs).find(|p| is_file(p))
}

/// [`locate_in`] with the file system.
pub fn locate(env: &[(String, String)]) -> Result<PathBuf, GitError> {
    locate_in(env, &|p| p.is_file()).ok_or(GitError::Missing)
}

/// Permission to run a git command that runs the repository's hooks (module docs). Made
/// only by the caller, after the project's Dardanus trust and the user's click.
#[derive(Debug)]
pub struct HookConsent(());

impl HookConsent {
    /// The project folder is trusted for exactly what it runs now, and the user clicked
    /// Create in the dialog that named the hooks.
    pub fn after_trust_and_click() -> HookConsent {
        HookConsent(())
    }

    /// The caller looked for every hook the command may run and found none: nothing from
    /// the repository runs (W4-04's writes; the command itself is still the user's click).
    pub fn none_present() -> HookConsent {
        HookConsent(())
    }
}

/// What a command may do.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    /// Reads: no index refresh, stopped after [`READ_TIMEOUT`].
    Read,
    /// A write on the user's click (may run hooks): waited for without a deadline.
    Write,
}

pub(crate) struct Output {
    pub stdout: Vec<u8>,
    pub stderr: String,
    pub success: bool,
    pub code: String,
}

/// The user's git, ready to run.
#[derive(Clone)]
pub struct Git {
    exe: PathBuf,
    env: Vec<(String, String)>,
    version: GitVersion,
}

impl std::fmt::Debug for Git {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Git").field("exe", &self.exe).field("version", &self.version).finish()
    }
}

impl Git {
    /// `exe` (absolute) with `env` (the user's default environment block): runs
    /// `git --version` and refuses one older than [`MIN_VERSION`].
    pub fn new(exe: PathBuf, env: Vec<(String, String)>) -> Result<Git, GitError> {
        if !exe.is_absolute() {
            return Err(GitError::Invalid(format!("git must be an absolute path: {}", exe.display())));
        }
        let mut git = Git { exe, env, version: GitVersion { major: 0, minor: 0, patch: 0 } };
        let cwd = std::env::temp_dir();
        let out = git.run(&cwd, &["--version"], Kind::Read)?;
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        if !out.success {
            return Err(GitError::Version(out.stderr));
        }
        let version = GitVersion::parse(&text).ok_or_else(|| GitError::Version(text.trim().to_string()))?;
        if version < MIN_VERSION {
            return Err(GitError::TooOld { found: version });
        }
        git.version = version;
        Ok(git)
    }

    /// [`locate`] then [`Git::new`].
    pub fn discover(env: Vec<(String, String)>) -> Result<Git, GitError> {
        let exe = locate(&env)?;
        Git::new(exe, env)
    }

    pub fn exe(&self) -> &Path {
        &self.exe
    }

    pub fn version(&self) -> GitVersion {
        self.version
    }

    fn command(&self, dir: &Path, args: &[&str], kind: Kind) -> Command {
        let mut cmd = Command::new(&self.exe);
        cmd.env_clear();
        for (k, v) in &self.env {
            if !REPOSITORY_VARIABLES.iter().any(|r| r.eq_ignore_ascii_case(k)) {
                cmd.env(k, v);
            }
        }
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        if kind == Kind::Read {
            cmd.env("GIT_OPTIONAL_LOCKS", "0");
        }
        cmd.arg("-c").arg("core.fsmonitor=false");
        cmd.args(args);
        cmd.current_dir(dir);
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd
    }

    /// Runs `git <args>` in `dir`. Never through a shell; every argument is one argv entry.
    pub(crate) fn run(&self, dir: &Path, args: &[&str], kind: Kind) -> Result<Output, GitError> {
        let summary = args.iter().take(3).copied().collect::<Vec<_>>().join(" ");
        let mut child = self.command(dir, args, kind).spawn().map_err(|e| GitError::Spawn(e.to_string()))?;
        let mut stdout = child.stdout.take().ok_or_else(|| GitError::Spawn("no stdout pipe".into()))?;
        let mut stderr = child.stderr.take().ok_or_else(|| GitError::Spawn("no stderr pipe".into()))?;
        let out_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let mut chunk = [0u8; 64 << 10];
            loop {
                match stdout.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if buf.len() + n > MAX_STDOUT {
                            return Err(());
                        }
                        buf.extend_from_slice(&chunk[..n]);
                    }
                }
            }
            Ok(buf)
        });
        let err_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = stderr.read_to_end(&mut buf);
            buf
        });
        let started = Instant::now();
        let status = loop {
            if let Some(status) = child.try_wait()? {
                break status;
            }
            if kind == Kind::Read && started.elapsed() > READ_TIMEOUT {
                let _ = child.kill();
                let _ = child.wait();
                return Err(GitError::Timeout(summary));
            }
            std::thread::sleep(Duration::from_millis(5));
        };
        let stdout = out_reader.join().map_err(|_| GitError::Spawn("stdout reader failed".into()))?.map_err(|()| {
            GitError::Parse { command: summary.clone(), detail: format!("more than {MAX_STDOUT} bytes of output") }
        })?;
        let raw_err = err_reader.join().unwrap_or_default();
        let mut stderr = String::from_utf8_lossy(&raw_err).trim().to_string();
        if stderr.len() > MAX_STDERR {
            let mut cut = MAX_STDERR;
            while !stderr.is_char_boundary(cut) {
                cut -= 1;
            }
            stderr.truncate(cut);
            stderr.push('…');
        }
        let code = status.code().map_or_else(|| "signal".to_string(), |c| c.to_string());
        tracing::debug!(command = %summary, code = %code, "git ran");
        Ok(Output { stdout, stderr, success: status.success(), code })
    }

    /// Runs a read and returns its stdout; a non-zero exit is [`GitError::Failed`].
    pub(crate) fn read(&self, dir: &Path, args: &[&str]) -> Result<Vec<u8>, GitError> {
        let out = self.run(dir, args, Kind::Read)?;
        if !out.success {
            return Err(failed(args, out));
        }
        Ok(out.stdout)
    }

    /// Runs a write on the user's click; a non-zero exit is [`GitError::Failed`].
    pub(crate) fn write(&self, dir: &Path, args: &[OsString]) -> Result<(), GitError> {
        let strings: Vec<String> = args.iter().map(|a| a.to_string_lossy().into_owned()).collect();
        let refs: Vec<&str> = strings.iter().map(String::as_str).collect();
        let out = self.run(dir, &refs, Kind::Write)?;
        if !out.success {
            return Err(failed(&refs, out));
        }
        Ok(())
    }
}

pub(crate) fn failed(args: &[&str], out: Output) -> GitError {
    GitError::Failed {
        command: args.iter().take(2).copied().collect::<Vec<_>>().join(" "),
        code: out.code,
        stderr: out.stderr,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn env(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    #[test]
    fn versions_parse_with_vendor_suffixes() {
        let v = GitVersion::parse("git version 2.51.0.windows.1\n").unwrap();
        assert_eq!(v, GitVersion { major: 2, minor: 51, patch: 0 });
        assert!(v >= MIN_VERSION);
        assert_eq!(GitVersion::parse("git version 2.35").unwrap().to_string(), "2.35.0");
        assert!(GitVersion::parse("git version 2.35.1").unwrap() < MIN_VERSION);
        assert_eq!(GitVersion::parse("hello"), None);
    }

    #[cfg(windows)]
    #[test]
    fn git_is_found_in_absolute_path_entries_then_install_folders() {
        let have = |list: &'static [&'static str]| {
            move |p: &Path| list.iter().any(|x| p.to_string_lossy().eq_ignore_ascii_case(x))
        };
        // A relative entry (the current folder) never counts, even when listed first.
        let e =
            env(&[("Path", r".;repo\bin;C:\Tools;C:\Program Files\Git\cmd"), ("ProgramFiles", r"C:\Program Files")]);
        let found = locate_in(&e, &have(&[r".\git.exe", r"repo\bin\git.exe", r"C:\Program Files\Git\cmd\git.exe"]));
        assert_eq!(found, Some(PathBuf::from(r"C:\Program Files\Git\cmd\git.exe")));
        // PATH order wins over the install folders.
        let found = locate_in(&e, &have(&[r"C:\Tools\git.exe", r"C:\Program Files\Git\cmd\git.exe"]));
        assert_eq!(found, Some(PathBuf::from(r"C:\Tools\git.exe")));
        // Not on PATH: the per-user install.
        let e = env(&[("PATH", r"C:\Windows"), ("LOCALAPPDATA", r"C:\Users\u\AppData\Local")]);
        let found = locate_in(&e, &have(&[r"C:\Users\u\AppData\Local\Programs\Git\cmd\git.exe"]));
        assert_eq!(found, Some(PathBuf::from(r"C:\Users\u\AppData\Local\Programs\Git\cmd\git.exe")));
        // UNC entries are skipped.
        let e = env(&[("PATH", r"\\server\share\bin")]);
        assert_eq!(locate_in(&e, &|_| true), None);
    }

    #[test]
    fn the_machines_git_runs_with_the_given_environment() {
        let env: Vec<(String, String)> = std::env::vars().collect();
        let Ok(git) = Git::discover(env) else {
            eprintln!("no git on this machine; skipped");
            return;
        };
        assert!(git.exe().is_absolute());
        assert!(git.version() >= MIN_VERSION);
    }
}
