//! Test helpers: the machine's git with an isolated configuration, and temporary
//! repositories. Tests commit only inside these temporary repositories.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::identity::ProcessIdentity;
use crate::invocation::Kind;
use crate::launch::{Exit, Launcher, Proc, ProcSpec, StdLauncher};
use crate::run::{CancelToken, Git, WriteRun};

/// The environment of the tests' git: no global or system configuration (so a user's
/// `core.hooksPath` or signing setup never leaks in).
fn isolated() -> Vec<(String, String)> {
    static CONFIG: OnceLock<PathBuf> = OnceLock::new();
    let config = CONFIG.get_or_init(|| {
        let dir = std::env::temp_dir().join(format!("monolith-git-tests-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("gitconfig");
        std::fs::write(&file, "[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n")
            .unwrap();
        file
    });
    let mut env: Vec<(String, String)> =
        std::env::vars().filter(|(k, _)| !k.to_ascii_uppercase().starts_with("GIT_")).collect();
    env.push(("GIT_CONFIG_GLOBAL".into(), config.display().to_string()));
    env.push(("GIT_CONFIG_NOSYSTEM".into(), "1".into()));
    env
}

fn found(git: Result<Git, crate::GitError>) -> Option<Git> {
    match git {
        Ok(g) => Some(g),
        Err(e) => {
            eprintln!("no usable git ({e}); skipped");
            None
        }
    }
}

/// `std::process`, for git that leaves nothing running: as with the app's own launcher the end of
/// the pipes is waited for, however busy the machine is. `std::process` alone cannot tell.
struct Alone;

struct AloneProc(Box<dyn Proc>);

impl Launcher for Alone {
    fn spawn(&self, spec: &ProcSpec) -> io::Result<Box<dyn Proc>> {
        Ok(Box::new(AloneProc(StdLauncher.spawn(spec)?)))
    }

    fn others_run(&self) -> Option<bool> {
        None
    }
}

impl Proc for AloneProc {
    fn stdin(&mut self) -> Option<Box<dyn Write + Send>> {
        self.0.stdin()
    }

    fn stdout(&mut self) -> Option<Box<dyn Read + Send>> {
        self.0.stdout()
    }

    fn stderr(&mut self) -> Option<Box<dyn Read + Send>> {
        self.0.stderr()
    }

    fn wait(&mut self, timeout: Duration) -> io::Result<Option<Exit>> {
        self.0.wait(timeout)
    }

    fn kill(&mut self) -> bool {
        self.0.kill()
    }

    fn left_running(&self) -> Option<bool> {
        Some(false)
    }

    fn finish(self: Box<Self>) {
        self.0.finish();
    }
}

/// The machine's git, isolated, or `None` when there is no git.
pub fn git() -> Option<Git> {
    with_env(&[])
}

/// [`git`] that may leave something running.
pub fn git_that_leaves() -> Option<Git> {
    found(Git::discover(isolated()))
}

/// [`git`] with more variables in its environment block; an empty value takes one away.
pub fn with_env(more: &[(&str, &str)]) -> Option<Git> {
    let mut env = isolated();
    env.retain(|(k, _)| !more.iter().any(|(m, _)| m.eq_ignore_ascii_case(k)));
    env.extend(more.iter().filter(|(_, v)| !v.is_empty()).map(|(k, v)| ((*k).to_string(), (*v).to_string())));
    found(Git::discover_with(env, Box::new(Alone)))
}

/// [`git`] with Git LFS set up as its installer does; `None` without Git LFS.
pub fn lfs() -> Option<Git> {
    let set = |key: usize, name: &str, value: &str| {
        [(format!("GIT_CONFIG_KEY_{key}"), name.to_string()), (format!("GIT_CONFIG_VALUE_{key}"), value.to_string())]
    };
    let env: Vec<(String, String)> = [
        set(0, "filter.lfs.clean", "git-lfs clean -- %f"),
        set(1, "filter.lfs.smudge", "git-lfs smudge -- %f"),
        set(2, "filter.lfs.process", "git-lfs filter-process"),
        set(3, "filter.lfs.required", "true"),
    ]
    .into_iter()
    .flatten()
    .chain([("GIT_CONFIG_COUNT".to_string(), "4".to_string())])
    .collect();
    let env: Vec<(&str, &str)> = env.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let git = with_env(&env)?;
    if git.run(&std::env::temp_dir(), &["lfs", "version"], Kind::Write).is_ok_and(|out| out.success()) {
        return Some(git);
    }
    eprintln!("no Git LFS on this machine; skipped");
    None
}

/// What a counting git started.
#[derive(Clone, Default)]
pub struct Runs {
    count: Arc<AtomicUsize>,
    commands: Arc<Mutex<Vec<String>>>,
}

impl Runs {
    pub fn count(&self) -> usize {
        self.count.load(Ordering::SeqCst)
    }

    /// The arguments of every run since the last call, without the fixed prefix.
    pub fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.commands.lock().unwrap())
    }
}

struct Counting(Runs);

impl Launcher for Counting {
    fn spawn(&self, spec: &ProcSpec) -> io::Result<Box<dyn Proc>> {
        self.0.count.fetch_add(1, Ordering::SeqCst);
        let mut args: Vec<String> = spec.args.iter().map(|a| a.to_string_lossy().into_owned()).collect();
        while args.first().is_some_and(|a| a == "-c") {
            args.drain(..2);
        }
        self.0.commands.lock().unwrap().push(args.join(" "));
        Alone.spawn(spec)
    }

    fn others_run(&self) -> Option<bool> {
        None
    }
}

/// [`git`] that counts the processes it starts.
pub fn counting() -> Option<(Git, Runs)> {
    let runs = Runs::default();
    let git = found(Git::discover_with(isolated(), Box::new(Counting(runs.clone()))))?;
    Some((git, runs))
}

/// A write as git's own identity that nobody cancels.
#[derive(Default)]
pub struct Go {
    identity: ProcessIdentity,
    cancel: CancelToken,
}

impl Go {
    pub fn run(&self) -> WriteRun<'_> {
        WriteRun::new(&self.identity, &self.cancel)
    }
}

pub fn go() -> Go {
    Go::default()
}

/// The same git with more pairs in its environment's own, as an identity brings them.
pub fn pinned(git: &Git, pairs: Vec<(String, String)>) -> Git {
    let mut env: Vec<(String, String)> = git.base_env().to_vec();
    let known = env.iter().find(|(k, _)| k == "GIT_CONFIG_COUNT").map_or(0, |(_, v)| v.parse::<usize>().unwrap());
    env.retain(|(k, _)| k != "GIT_CONFIG_COUNT");
    env.push(("GIT_CONFIG_COUNT".into(), (known + pairs.len()).to_string()));
    for (n, (key, value)) in pairs.into_iter().enumerate() {
        env.push((format!("GIT_CONFIG_KEY_{}", known + n), key));
        env.push((format!("GIT_CONFIG_VALUE_{}", known + n), value));
    }
    Git::new(git.exe().to_path_buf(), env).unwrap()
}

/// Runs a git command that must succeed (test setup only).
pub fn git_ok(git: &Git, dir: &Path, args: &[&str]) -> String {
    let out = git.run(dir, args, Kind::Write).unwrap();
    assert!(out.success(), "git {args:?} failed: {}", out.stderr);
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// Runs a git command that may fail (a merge that stops on conflicts).
pub fn git_try(git: &Git, dir: &Path, args: &[&str]) -> bool {
    git.run(dir, args, Kind::Write).unwrap().success()
}

/// A repository on `main` with one commit (`src/lib.rs`, `README.md`, `.gitignore`).
pub fn init_repo(git: &Git, dir: &Path) -> PathBuf {
    std::fs::create_dir_all(dir.join("src")).unwrap();
    git_ok(git, dir, &["init", "-q", "-b", "main"]);
    std::fs::write(dir.join("src").join("lib.rs"), "pub fn f() {}\n").unwrap();
    std::fs::write(dir.join("README.md"), "# test\n").unwrap();
    std::fs::write(dir.join(".gitignore"), ".env\ntarget/\n*.local\n").unwrap();
    commit_all(git, dir, "init");
    dir.to_path_buf()
}

pub fn commit_all(git: &Git, dir: &Path, message: &str) {
    git_ok(git, dir, &["add", "-A"]);
    git_ok(git, dir, &["commit", "-q", "-m", message]);
}

pub fn head(git: &Git, dir: &Path) -> String {
    git_ok(git, dir, &["rev-parse", "HEAD"])
}

/// A repository stopped in a merge: `f.txt` conflicts between `main` and `side`.
pub fn conflict(git: &Git, dir: &Path) -> PathBuf {
    let repo = init_repo(git, dir);
    std::fs::write(repo.join("f.txt"), "a\nb\nc\n").unwrap();
    commit_all(git, &repo, "base");
    git_ok(git, &repo, &["switch", "-q", "-c", "side"]);
    std::fs::write(repo.join("f.txt"), "a\nSIDE\nc\n").unwrap();
    commit_all(git, &repo, "side change");
    git_ok(git, &repo, &["switch", "-q", "main"]);
    std::fs::write(repo.join("f.txt"), "a\nMAIN\nc\n").unwrap();
    commit_all(git, &repo, "main change");
    repo
}

/// Every file below `dir` with its size, time and content hash: two equal answers mean nothing
/// in it was touched in between.
pub fn snapshot(dir: &Path) -> BTreeMap<String, (u64, std::time::SystemTime, String)> {
    let mut out = BTreeMap::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for entry in std::fs::read_dir(&d).unwrap() {
            let entry = entry.unwrap();
            let meta = entry.metadata().unwrap();
            if meta.is_dir() {
                stack.push(entry.path());
                continue;
            }
            let hash = Sha256::digest(std::fs::read(entry.path()).unwrap());
            let hash: String = hash.iter().map(|b| format!("{b:02x}")).collect();
            let name = entry.path().strip_prefix(dir).unwrap().to_string_lossy().replace('\\', "/");
            out.insert(name, (meta.len(), meta.modified().unwrap(), hash));
        }
    }
    out
}

/// A temporary folder by its real path, the one git prints (macOS keeps temporary files behind
/// the `/var` link to `/private/var`).
pub fn tempdir() -> tempfile::TempDir {
    if cfg!(windows) {
        return tempfile::tempdir().unwrap();
    }
    tempfile::tempdir_in(std::fs::canonicalize(std::env::temp_dir()).unwrap()).unwrap()
}

/// A path on another computer that nothing answers at (the documentation address 192.0.2.`n`),
/// as this system's paths name one: a share on Windows, the automounter's `/net` on macOS.
#[cfg(any(windows, target_os = "macos"))]
pub fn far(n: u8, rest: &str) -> String {
    if cfg!(windows) { format!("//192.0.2.{n}/{rest}") } else { format!("/net/192.0.2.{n}/{rest}") }
}

/// A file git runs as a program (a hook, a signing program): executable where that matters.
pub fn write_program(dir: &Path, name: &str, text: &str) {
    std::fs::create_dir_all(dir).unwrap();
    let file = dir.join(name);
    std::fs::write(&file, text).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

/// A link to a folder that needs no privilege: a junction on Windows, a symbolic link elsewhere.
pub fn link(link: &Path, target: &Path) {
    #[cfg(windows)]
    junction(link, target);
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
}

/// A directory junction (`mklink /J`), which needs no privilege.
#[cfg(windows)]
pub fn junction(link: &Path, target: &Path) {
    let status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .stdout(std::process::Stdio::null())
        .status()
        .unwrap();
    assert!(status.success(), "mklink /J failed");
}
