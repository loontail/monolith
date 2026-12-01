//! The Git commands against temporary repositories, with an isolated configuration and the
//! app's own launcher.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod find;
mod guard;
mod hostile;
mod list;
mod net;
mod ops;
mod reads;
mod undo;
mod watching;
mod writes;

use std::io::{self, Write as _};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use monolith_core::{Paths, Project, ProjectId};
use monolith_git::Git;
use monolith_git::launch::{Exit, Launcher, Proc, ProcSpec};

use super::folders;
pub use super::launcher::launcher;
use super::registry::{self, GitView, Opened};
use super::views::{GitOp, OpAnswer, OpResult, RepoDetail, RepoKind, RepoLevel, RepoList, RepoView};
use super::{lock, read, state};
use crate::runtime::{CommandError, Runtime};
use crate::store::StoreHandle;

/// No global or system configuration: a user's `core.hooksPath` or signing never leaks in.
pub fn isolated_env(tmp: &Path) -> Vec<(String, String)> {
    let config = tmp.join("gitconfig");
    std::fs::write(&config, "[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n")
        .unwrap();
    let mut env: Vec<(String, String)> =
        std::env::vars().filter(|(k, _)| !k.to_ascii_uppercase().starts_with("GIT_")).collect();
    env.push(("GIT_CONFIG_GLOBAL".into(), config.display().to_string()));
    env.push(("GIT_CONFIG_NOSYSTEM".into(), "1".into()));
    env
}

/// Test setup only: what commits does so in a temporary repository.
pub fn run_git(exe: &Path, env: &[(String, String)], dir: &Path, args: &[&str]) -> (bool, String) {
    let out = Command::new(exe)
        .args(args)
        .current_dir(dir)
        .env_clear()
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(Stdio::null())
        .output()
        .unwrap();
    let mut text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !out.status.success() {
        text.push_str(&String::from_utf8_lossy(&out.stderr));
    }
    (out.status.success(), text)
}

/// A repository on `main` with one commit (`src/lib.rs`, `.gitignore`).
pub fn plain_repo(git: &Git, tmp: &Path, dir: &Path) {
    let env = isolated_env(tmp);
    std::fs::create_dir_all(dir.join("src")).unwrap();
    std::fs::write(dir.join("src").join("lib.rs"), "pub fn f() {}\n").unwrap();
    std::fs::write(dir.join(".gitignore"), "target/\n").unwrap();
    for args in [&["init", "-q", "-b", "main"][..], &["add", "-A"], &["commit", "-q", "-m", "init"]] {
        let (ok, text) = run_git(git.exe(), &env, dir, args);
        assert!(ok, "git {args:?}: {text}");
    }
}

/// Counts the processes git is started as, and can keep a command from ending.
#[derive(Clone, Default)]
pub struct Runs {
    count: Arc<AtomicUsize>,
    hold: Arc<Mutex<Option<&'static str>>>,
    held: Arc<AtomicUsize>,
    /// The arguments and the environment of every process started.
    started: Arc<Mutex<Vec<Started>>>,
}

/// A process's arguments and environment.
pub type Started = (Vec<String>, Vec<(String, String)>);

impl Runs {
    pub fn count(&self) -> usize {
        self.count.load(Ordering::SeqCst)
    }

    /// Until this is off again, a status that starts says nothing and ends only when it is stopped.
    pub fn hold(&self, on: bool) {
        self.hold_command(on.then_some("status"));
    }

    /// [`Runs::hold`] for another command.
    pub fn hold_command(&self, command: Option<&'static str>) {
        *lock(&self.hold) = command;
    }

    /// The commands that were kept from ending.
    pub fn held(&self) -> usize {
        self.held.load(Ordering::SeqCst)
    }

    /// How many `f` starts.
    pub fn of<T>(&self, f: impl FnOnce() -> T) -> usize {
        let before = self.count();
        let _ = f();
        self.count() - before
    }

    /// The arguments of the processes started while `f` ran (also by anything else then).
    pub fn args_of<T>(&self, f: impl FnOnce() -> T) -> Vec<Vec<String>> {
        self.started_of(f).into_iter().map(|(args, _)| args).collect()
    }

    /// The same with the environment of each.
    pub fn started_of<T>(&self, f: impl FnOnce() -> T) -> Vec<Started> {
        let before = lock(&self.started).len();
        let _ = f();
        lock(&self.started)[before..].to_vec()
    }
}

struct Counting(Runs, Box<dyn Launcher>);

impl Launcher for Counting {
    fn spawn(&self, spec: &ProcSpec) -> io::Result<Box<dyn Proc>> {
        self.0.count.fetch_add(1, Ordering::SeqCst);
        let args = spec.args.iter().map(|a| a.to_string_lossy().into_owned()).collect();
        lock(&self.0.started).push((args, spec.env.clone()));
        if lock(&self.0.hold).is_some_and(|command| spec.args.iter().any(|a| a == command)) {
            self.0.held.fetch_add(1, Ordering::SeqCst);
            return Ok(Box::new(Held(Arc::clone(&self.0.hold))));
        }
        self.1.spawn(spec)
    }

    fn others_run(&self) -> Option<bool> {
        Some(false)
    }
}

/// The app's launcher, told whether another git runs (the other tests' do).
#[cfg(windows)]
struct Others(Box<dyn Launcher>, Option<bool>);

#[cfg(windows)]
impl Launcher for Others {
    fn spawn(&self, spec: &ProcSpec) -> io::Result<Box<dyn Proc>> {
        self.0.spawn(spec)
    }

    fn others_run(&self) -> Option<bool> {
        self.1
    }
}

#[cfg(windows)]
pub fn with_others(others: Option<bool>) -> Box<dyn Launcher> {
    Box::new(Others(launcher(), others))
}

/// A process that says nothing and waits.
struct Held(Arc<Mutex<Option<&'static str>>>);

impl Proc for Held {
    fn stdin(&mut self) -> Option<Box<dyn io::Write + Send>> {
        None
    }

    fn stdout(&mut self) -> Option<Box<dyn io::Read + Send>> {
        Some(Box::new(io::empty()))
    }

    fn stderr(&mut self) -> Option<Box<dyn io::Read + Send>> {
        Some(Box::new(io::empty()))
    }

    fn wait(&mut self, timeout: Duration) -> io::Result<Option<Exit>> {
        std::thread::sleep(timeout);
        Ok(lock(&self.0).is_none().then_some(Exit { code: Some(0) }))
    }

    fn kill(&mut self) -> bool {
        true
    }

    fn left_running(&self) -> Option<bool> {
        Some(false)
    }

    fn finish(self: Box<Self>) {}
}

pub struct Fixture {
    pub tmp: tempfile::TempDir,
    pub rt: Arc<Runtime>,
    pub view: Arc<GitView>,
    pub project: Project,
    /// The project's folder, a repository.
    pub repo: PathBuf,
    pub runs: Runs,
    env: Vec<(String, String)>,
    exe: PathBuf,
}

impl Fixture {
    pub fn git(&self, dir: &Path, args: &[&str]) -> String {
        let (ok, text) = run_git(&self.exe, &self.env, dir, args);
        assert!(ok, "git {args:?}: {text}");
        text
    }

    /// A command whose commits enter the history at `date` (`GIT_COMMITTER_DATE`; `--date` sets
    /// when they were written).
    pub fn git_dated(&self, date: &str, dir: &Path, args: &[&str]) -> String {
        let mut env = self.env.clone();
        env.retain(|(k, _)| k != "GIT_COMMITTER_DATE");
        env.push(("GIT_COMMITTER_DATE".to_string(), date.to_string()));
        let (ok, text) = run_git(&self.exe, &env, dir, args);
        assert!(ok, "git {args:?}: {text}");
        text
    }

    /// A command that may fail (a merge that stops).
    pub fn git_try(&self, dir: &Path, args: &[&str]) -> bool {
        run_git(&self.exe, &self.env, dir, args).0
    }

    pub fn init(&self, dir: &Path) {
        let git = self.rt.git.git(&self.rt).unwrap();
        plain_repo(&git, self.tmp.path(), dir);
    }

    pub fn write(&self, rel: &str, text: &str) {
        let file = self.repo.join(rel);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    pub fn commit(&self, dir: &Path, message: &str) -> String {
        self.git(dir, &["add", "-A"]);
        self.git(dir, &["commit", "-q", "-m", message]);
        self.git(dir, &["rev-parse", "HEAD"])
    }

    pub fn head(&self) -> String {
        self.git(&self.repo, &["rev-parse", "HEAD"])
    }

    /// The user makes a project's folder a repository.
    pub fn make_repository(&self, project: &ProjectId) -> RepoList {
        folders::init(&self.rt, &self.view, project, None).unwrap()
    }

    /// Looks through the project's folder now.
    pub fn list(&self) -> RepoList {
        registry::scan_now(&self.rt, &self.view, &self.project.id).unwrap()
    }

    /// Stores a project at `path` and looks through it.
    pub fn list_at(&self, id: &str, path: &Path) -> RepoList {
        let project = self.store_project(id, path);
        registry::scan_now(&self.rt, &self.view, &project.id).unwrap()
    }

    pub fn store_project(&self, id: &str, path: &Path) -> Project {
        let project = Project { id: ProjectId::new(id), name: id.into(), path: path.into(), repo: None };
        self.rt.store.upsert_project(&project).unwrap();
        project
    }

    pub fn root_id(&self) -> String {
        row(&self.list(), RepoKind::Root).id
    }

    pub fn open(&self, id: &str) -> Result<Opened, CommandError> {
        self.view.open(&self.rt, id)
    }

    pub fn detail(&self, id: &str) -> RepoDetail {
        self.detail_at(id, RepoLevel::Full).unwrap()
    }

    pub fn detail_at(&self, id: &str, level: RepoLevel) -> Result<RepoDetail, CommandError> {
        read::detail(&self.rt, &self.view, &self.open(id)?, level)
    }

    /// An operation on the user's click.
    pub fn op(&self, id: &str, op: GitOp) -> Result<OpResult, CommandError> {
        super::ops::run_op(&self.rt, &self.view, id, &op, None, &quiet())
    }

    /// The same operation with the user's answer to its question.
    pub fn answer(&self, id: &str, op: GitOp, answer: OpAnswer) -> Result<OpResult, CommandError> {
        super::ops::run_op(&self.rt, &self.view, id, &op, Some(&answer), &quiet())
    }

    /// The version of a file of the project's repository, as a read gives it.
    pub fn version(&self, rel: &str) -> monolith_core::workspace::FileVersion {
        use sha2::Digest;
        let bytes = std::fs::read(self.repo.join(rel)).unwrap();
        let sha = sha2::Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
        monolith_core::workspace::FileVersion {
            size: bytes.len() as u64,
            mtime_ms: 0,
            tag: String::new(),
            sha256: Some(sha),
        }
    }

    /// What went to the Recycle Bin, as it was.
    pub fn binned(&self) -> Vec<(String, Vec<u8>)> {
        let bin = self.tmp.path().join("bin");
        let mut out: Vec<(String, Vec<u8>)> = std::fs::read_dir(bin)
            .map(|d| {
                d.flatten()
                    .map(|e| {
                        (e.file_name().to_string_lossy().into_owned(), std::fs::read(e.path()).unwrap_or_default())
                    })
                    .collect()
            })
            .unwrap_or_default();
        out.sort();
        out
    }

    /// The project's trust for what it runs now.
    pub fn trust(&self) {
        let s = crate::trust::status_of(&self.rt, &self.project.id, None, None).unwrap();
        crate::trust::accept(&self.rt, &self.project.id, &s.fingerprint, None, None).unwrap();
    }

    /// A folder in the data root the guard refuses (not under `worktrees\`).
    pub fn refused(&self, name: &str) -> PathBuf {
        self.tmp.path().join("dh").join("scratch").join(name)
    }

    /// Writes `count` commits on `main` (with a side branch merged every 50) through
    /// `git fast-import`, which takes a stream on stdin.
    pub fn fast_import(&self, dir: &Path, count: usize) {
        let mut stream = String::new();
        let mut mark = 0usize;
        let mut main_tip = 0usize;
        for i in 0..count {
            mark += 1;
            let time = 1_700_000_000 + i * 60;
            if i > 0 && i % 50 == 0 {
                // A side commit off main, then a merge of it.
                stream.push_str(&format!(
                    "commit refs/heads/side\nmark :{mark}\ncommitter T <t@example.invalid> {time} +0000\ndata 9\n\
                     side work\nfrom :{main_tip}\nM 644 inline side.txt\ndata 2\n{}\n\n",
                    i % 10
                ));
                let side = mark;
                mark += 1;
                stream.push_str(&format!(
                    "commit refs/heads/main\nmark :{mark}\ncommitter T <t@example.invalid> {} +0000\ndata 10\n\
                     merge side\nfrom :{main_tip}\nmerge :{side}\n\n",
                    time + 30
                ));
            } else {
                let msg = format!("commit {i}");
                let from = if main_tip > 0 { format!("from :{main_tip}\n") } else { String::new() };
                stream.push_str(&format!(
                    "commit refs/heads/main\nmark :{mark}\ncommitter T <t@example.invalid> {time} +0000\n\
                     data {}\n{msg}\n{from}M 644 inline f.txt\ndata {}\n{i}\n\n",
                    msg.len(),
                    i.to_string().len() + 1
                ));
            }
            main_tip = mark;
        }
        std::fs::create_dir_all(dir).unwrap();
        self.git(dir, &["init", "-q", "-b", "main"]);
        let mut child = Command::new(&self.exe)
            .args(["fast-import", "--quiet"])
            .current_dir(dir)
            .env_clear()
            .envs(self.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(stream.as_bytes()).unwrap();
        assert!(child.wait().unwrap().success());
        self.git(dir, &["reset", "-q", "--hard", "main"]);
    }
}

/// What hears no event of an operation.
pub fn quiet() -> super::ops::Sink {
    Arc::new(|_| {})
}

/// `None` when the machine has no usable git.
pub fn fixture() -> Option<Fixture> {
    fixture_with(&[], StoreHandle::sqlite_in_memory().unwrap())
}

/// [`fixture`] with more variables in git's environment block (the app's git only).
pub fn fixture_with(more: &[(&str, &str)], store: StoreHandle) -> Option<Fixture> {
    let tmp = tempdir();
    let env = isolated_env(tmp.path());
    let mut app = env.clone();
    app.extend(more.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())));
    let runs = Runs::default();
    let git = match Git::discover_with(app, Box::new(Counting(runs.clone(), launcher()))) {
        Ok(g) => g,
        Err(e) => {
            eprintln!("no usable git ({e}); skipped");
            return None;
        }
    };
    let exe = git.exe().to_path_buf();
    let repo = tmp.path().join("proj");
    let paths = Paths { root: tmp.path().join("dh") };
    let rt = Runtime::for_tests(&paths, Arc::new(store));
    rt.git.set_git(git);
    let view = Arc::new(GitView::new(crate::workspace::create(&paths, &[])));
    // What would go to the Recycle Bin or the Trash goes into a folder of the test.
    let bin = tmp.path().join("bin");
    view.ws.use_bin(move |paths| {
        std::fs::create_dir_all(&bin).map_err(|_| monolith_core::workspace::FsErrorCode::Unavailable)?;
        for path in paths {
            let path = PathBuf::from(path);
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            std::fs::rename(&path, bin.join(name)).map_err(|_| monolith_core::workspace::FsErrorCode::Unavailable)?;
        }
        Ok(())
    });
    let project = Project { id: ProjectId::new("p1"), name: "proj".into(), path: repo.clone(), repo: None };
    let f = Fixture { tmp, rt, view, project, repo, runs, env, exe };
    f.rt.store.upsert_project(&f.project).unwrap();
    f.init(&f.repo);
    Some(f)
}

pub fn row(list: &RepoList, kind: RepoKind) -> RepoView {
    list.repos.iter().find(|r| r.kind == kind).cloned().unwrap_or_else(|| panic!("no {kind:?}: {list:?}"))
}

pub fn named(list: &RepoList, name: &str) -> RepoView {
    list.repos.iter().find(|r| r.name == name).cloned().unwrap_or_else(|| panic!("no {name}: {list:?}"))
}

/// A temporary folder by its real path, the one git and the workspace guard report (macOS keeps
/// temporary files behind the `/var` link to `/private/var`).
pub fn tempdir() -> tempfile::TempDir {
    if cfg!(windows) {
        return tempfile::tempdir().unwrap();
    }
    tempfile::tempdir_in(std::fs::canonicalize(std::env::temp_dir()).unwrap()).unwrap()
}

/// A file git runs as a program (a hook): executable where that matters, as git runs no hook
/// without the bit.
pub fn write_program(file: &Path, text: &str) {
    write_program_bytes(file, text.as_bytes());
}

/// [`write_program`] of any bytes, such as a native image's start.
pub fn write_program_bytes(file: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, bytes).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

/// `link` to the folder `target` with no privilege needed: a junction on Windows, a symbolic link
/// elsewhere.
pub fn link(link: &Path, target: &Path) {
    #[cfg(windows)]
    {
        let done = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .stdout(Stdio::null())
            .status()
            .unwrap();
        assert!(done.success());
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
}

pub fn code<T>(result: Result<T, CommandError>) -> Option<String> {
    result.err().and_then(|e| e.code)
}

/// Every file of a folder with its content and write time.
pub fn snapshot(dir: &Path) -> Vec<(String, u64, Vec<u8>)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, u64, Vec<u8>)>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let path = e.path();
            if path.is_dir() {
                walk(&path, base, out);
                continue;
            }
            let time = e.metadata().unwrap().modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap();
            let rel = path.strip_prefix(base).unwrap().to_string_lossy().into_owned();
            out.push((rel, time.as_nanos() as u64, std::fs::read(&path).unwrap()));
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out.sort();
    out
}

/// What is kept for a repository.
pub fn options_of(f: &Fixture, id: &str) -> monolith_store::GitFolderOptions {
    state::options(&f.rt, &f.open(id).unwrap().checkout.roots)
}
