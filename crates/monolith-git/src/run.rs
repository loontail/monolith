//! Finding `git.exe` and running it.
//!
//! Both pipes are drained by their own threads for as long as anything holds them, so a child
//! never blocks on a full pipe. A read whose output passes its cap is stopped and answers
//! [`GitError::TooMuchOutput`]; a write keeps the end of what it printed and runs on (a hook may
//! print a lot). After the process ended the pipes get [`PIPE_GRACE`] to reach their end: a
//! background child a hook left behind must not hold the operation. What the process itself
//! printed is handed on, however long its consumer takes and however busy the machine is: with
//! nothing left running the end of the pipes is waited for, and otherwise their time runs from
//! when both are read.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, RwLock};
use std::time::{Duration, Instant};

use crate::checkout::Checkout;
use crate::discover;
pub use crate::errors::GitError;
use crate::identity::ProcessIdentity;
use crate::invocation::{Invocation, Kind};
use crate::launch::{Exit, Launcher, Proc, ProcSpec, StdLauncher};
use crate::lfs::Hashed;
use crate::locks;
use crate::progress::{Progress, ProgressReader};
use crate::text;

/// The oldest git Monolith runs: from 2.38 `safe.directory` counts on the command line.
pub const MIN_VERSION: GitVersion = GitVersion { major: 2, minor: 38, patch: 0 };

/// How long a read may run before it is stopped.
pub const READ_TIMEOUT: Duration = Duration::from_secs(60);
/// The same for reads that look at every file or every commit of one (status, blame, history).
pub const LONG_READ_TIMEOUT: Duration = Duration::from_secs(120);
/// What the pipes get to reach their end after the process ended while something it started runs
/// on and may hold them, counted in waits for what comes while both are read (a wait counts
/// [`TICK`] at most).
pub const PIPE_GRACE: Duration = Duration::from_millis(300);
/// The same where nothing runs on, and for a read, which leaves nothing running.
const READ_GRACE: Duration = Duration::from_secs(5);
/// Pieces of output that wait for their consumer at most.
const QUEUE: usize = 32;
/// Taken after the process ended at most. The pipes and the queue hold less, so whatever comes
/// past it is printed by something the process left behind.
const AFTER_EXIT: usize = 4 << 20;

/// Largest stdout kept (a read past it is stopped).
pub const MAX_STDOUT: usize = 64 << 20;
/// Largest stderr kept (a read past it is stopped, a write keeps the end).
pub const MAX_STDERR: usize = 1 << 20;
/// The buffer a run whose answer is a secret keeps it in; more fails the run.
const SECRET_STDOUT: usize = 64 << 10;
/// Kept of stderr in an error.
const MAX_ERROR_TEXT: usize = 16 << 10;
/// How long it is remembered what a checkout's changes leave out.
const FAR_AGAIN: Duration = Duration::from_secs(30);
/// How often a waiting run looks at its cancel token and limits.
const TICK: Duration = Duration::from_millis(20);
/// Reads running at once in one folder; the next one waits. One place is never taken by a read
/// that may go through a whole history ([`RunSpec::long`]).
pub const READS_AT_ONCE: usize = 3;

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

fn value<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty())
}

/// An absolute local path (`X:\...`), not a UNC or device path.
pub(crate) fn absolute_local(dir: &str) -> Option<PathBuf> {
    let d = dir.trim().trim_matches('"');
    let b = d.as_bytes();
    let ok = if cfg!(windows) {
        b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')
    } else {
        d.starts_with('/')
    };
    ok.then(|| PathBuf::from(d))
}

/// Where installers put git on macOS, after `PATH`: Homebrew (Apple silicon, then Intel, where the
/// git-scm installer puts it too), MacPorts, and the Command Line Tools' stand-in.
const MACOS_INSTALLS: [&str; 4] = ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/opt/local/bin/git", XCODE_STAND_IN];
/// macOS's `/usr/bin/git` runs the git of the active developer folder; where there is none it asks
/// the user to install the Command Line Tools instead. It counts only when that folder has a git,
/// which is told from files, without starting it.
const XCODE_STAND_IN: &str = "/usr/bin/git";
/// Where `xcode-select --switch` keeps the active developer folder.
const XCODE_SELECT_LINK: &str = "/var/db/xcode_select_link";
/// The developer folders used when none is chosen, in the order they are looked for.
const DEVELOPER_FOLDERS: [&str; 2] =
    ["/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"];

/// Where `git.exe` is, from an environment block (module docs of `lib.rs`): the absolute
/// `PATH` entries in order, then `%ProgramFiles%`, `%ProgramW6432%` and
/// `%LOCALAPPDATA%\Programs` `\Git\cmd\git.exe`; on macOS the folders of [`MACOS_INSTALLS`]. A
/// stand-in without its Command Line Tools is passed over. `is_file` is the file check (tests).
pub fn locate_in(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let selected = if cfg!(target_os = "macos") { std::fs::read_link(XCODE_SELECT_LINK).ok() } else { None };
    locate_with(env, is_file, selected.as_deref())
}

/// [`locate_in`] with the developer folder `xcode-select` chose, if any (macOS).
fn locate_with(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool, selected: Option<&Path>) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "git.exe" } else { "git" };
    let sep = if cfg!(windows) { ';' } else { ':' };
    let from_path =
        value(env, "PATH").into_iter().flat_map(|p| p.split(sep)).filter_map(absolute_local).map(|dir| dir.join(exe));
    let windows = [("ProgramFiles", ""), ("ProgramW6432", ""), ("LOCALAPPDATA", "Programs")]
        .into_iter()
        .filter(|_| cfg!(windows))
        .filter_map(|(var, sub)| value(env, var).and_then(absolute_local).map(|d| (d, sub)))
        .map(|(d, sub)| {
            let base = if sub.is_empty() { d } else { d.join(sub) };
            base.join("Git").join("cmd").join(exe)
        });
    let macos = MACOS_INSTALLS.into_iter().filter(|_| cfg!(target_os = "macos")).map(PathBuf::from);
    let usable = |p: &PathBuf| is_file(p) && (!is_stand_in(p) || developer_git(env, is_file, selected));
    from_path.chain(windows).chain(macos).find(usable)
}

/// The Command Line Tools' stand-in (macOS).
fn is_stand_in(path: &Path) -> bool {
    cfg!(target_os = "macos") && path == Path::new(XCODE_STAND_IN)
}

/// The active developer folder has a git: `DEVELOPER_DIR`, else the one `xcode-select` chose, else
/// Xcode's or the Command Line Tools' (macOS).
fn developer_git(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool, selected: Option<&Path>) -> bool {
    let has_git = |dir: &Path| {
        // `DEVELOPER_DIR` may name Xcode itself rather than its developer folder.
        is_file(&dir.join("usr/bin/git")) || is_file(&dir.join("Contents/Developer/usr/bin/git"))
    };
    match value(env, "DEVELOPER_DIR").and_then(absolute_local) {
        Some(dir) => has_git(&dir),
        None => match selected {
            Some(dir) => has_git(dir),
            None => DEVELOPER_FOLDERS.iter().any(|d| has_git(Path::new(d))),
        },
    }
}

/// [`locate_in`] with the file system. On macOS a stand-in whose Command Line Tools are not there
/// is [`GitError::NoDeveloperTools`], so the user is told what to install.
pub fn locate(env: &[(String, String)]) -> Result<PathBuf, GitError> {
    if let Some(found) = locate_in(env, &|p| p.is_file()) {
        return Ok(found);
    }
    if is_stand_in(Path::new(XCODE_STAND_IN)) && Path::new(XCODE_STAND_IN).is_file() {
        return Err(GitError::NoDeveloperTools);
    }
    Err(GitError::Missing)
}

/// Stops a run from another thread.
#[derive(Clone, Debug, Default)]
pub struct CancelToken(Arc<Flag>);

#[derive(Debug, Default)]
struct Flag {
    set: AtomicBool,
    parent: Option<CancelToken>,
}

impl CancelToken {
    pub fn new() -> CancelToken {
        CancelToken::default()
    }

    /// A token that is cancelled with this one, or alone.
    pub fn child(&self) -> CancelToken {
        CancelToken(Arc::new(Flag { set: AtomicBool::new(false), parent: Some(self.clone()) }))
    }

    pub fn cancel(&self) {
        self.0.set.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.set.load(Ordering::SeqCst) || self.0.parent.as_ref().is_some_and(CancelToken::is_cancelled)
    }
}

/// Who listens to the runs of an operation.
pub trait Listener: Sync {
    /// What a run says about its progress, at most ten times a second.
    fn progress(&self, progress: Progress);
    /// A run ended by itself.
    fn ran(&self, out: &RunOut);
}

/// How the runs of one write go: as whom, how they are stopped, and who listens.
#[derive(Clone, Copy)]
pub struct WriteRun<'a> {
    pub identity: &'a ProcessIdentity,
    pub cancel: &'a CancelToken,
    pub listener: Option<&'a dyn Listener>,
}

impl<'a> WriteRun<'a> {
    pub fn new(identity: &'a ProcessIdentity, cancel: &'a CancelToken) -> WriteRun<'a> {
        WriteRun { identity, cancel, listener: None }
    }
}

/// What hears a program's stderr as it prints it.
pub type StderrSink<'a> = &'a mut dyn FnMut(&[u8]);

/// One run: what to start and how to wait for it.
pub struct RunSpec<'a> {
    invocation: Invocation,
    kind: Kind,
    stdin: Option<Vec<u8>>,
    limit: Option<Duration>,
    first_output: Option<Duration>,
    max_stdout: usize,
    cancel: Option<CancelToken>,
    long: bool,
    progress: Option<&'a mut dyn FnMut(Progress)>,
    stderr: Option<StderrSink<'a>>,
    breakaway: bool,
    secret: bool,
}

impl<'a> RunSpec<'a> {
    /// A read has [`READ_TIMEOUT`], anything else no limit.
    pub fn new(invocation: Invocation, kind: Kind) -> RunSpec<'a> {
        RunSpec {
            invocation,
            kind,
            stdin: None,
            limit: (kind == Kind::Read).then_some(READ_TIMEOUT),
            first_output: None,
            max_stdout: MAX_STDOUT,
            cancel: None,
            long: false,
            progress: None,
            stderr: None,
            breakaway: false,
            secret: false,
        }
    }

    /// Bytes written to stdin, then end of file. Without them stdin ends at once.
    pub fn stdin(mut self, bytes: Vec<u8>) -> Self {
        self.stdin = Some(bytes);
        self
    }

    pub fn limit(mut self, limit: Duration) -> Self {
        self.limit = Some(limit);
        self
    }

    /// Stopped ([`GitError::Timeout`]) when nothing was printed by then.
    pub fn first_output(mut self, limit: Duration) -> Self {
        self.first_output = Some(limit);
        self
    }

    /// The cap on stdout ([`MAX_STDOUT`] otherwise).
    pub fn max_stdout(mut self, bytes: usize) -> Self {
        self.max_stdout = bytes;
        self
    }

    pub fn cancel(mut self, token: &CancelToken) -> Self {
        self.cancel = Some(token.clone());
        self
    }

    /// A read that may go through a whole history: it has [`LONG_READ_TIMEOUT`], and leaves a
    /// place for the others.
    pub fn long(mut self) -> Self {
        self.long = true;
        self.limit(LONG_READ_TIMEOUT)
    }

    /// Called with what stderr says about the progress, at most ten times a second.
    pub fn progress(mut self, sink: &'a mut dyn FnMut(Progress)) -> Self {
        self.progress = Some(sink);
        self
    }

    /// Called with what the program prints on stderr, as it prints it (a sign-in's one-time
    /// code).
    pub fn on_stderr(mut self, sink: StderrSink<'a>) -> Self {
        self.stderr = Some(sink);
        self
    }

    /// What the program starts may leave its job: a sign-in's browser.
    pub fn breakaway(mut self) -> Self {
        self.breakaway = true;
        self
    }

    /// Its stdin or stdout holds a secret: the buffers of the run are zeroed when they go.
    pub fn secret(mut self) -> Self {
        self.secret = true;
        self
    }
}

/// Overwrites bytes that held a secret, in a way the compiler keeps.
pub fn zero(bytes: &mut [u8]) {
    for b in bytes.iter_mut() {
        // SAFETY: `b` is a valid, aligned, exclusive reference to one byte.
        unsafe { std::ptr::write_volatile(b, 0) };
    }
    std::sync::atomic::compiler_fence(Ordering::SeqCst);
}

/// What a run that ended by itself left.
#[derive(Clone, Debug)]
pub struct RunOut {
    /// The subcommand.
    pub command: String,
    /// `None` when a signal ended it.
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    /// As printed (its last megabyte).
    pub stderr: String,
    pub elapsed: Duration,
    /// The consumer of a stream had enough; the process was stopped.
    pub stopped: bool,
}

impl RunOut {
    pub fn success(&self) -> bool {
        self.code == Some(0)
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).trim_end_matches(['\r', '\n']).to_string()
    }

    /// A non-zero exit as [`GitError::Failed`].
    pub fn ok(self) -> Result<RunOut, GitError> {
        if self.success() { Ok(self) } else { Err(self.failure()) }
    }

    pub fn failure(&self) -> GitError {
        self.failed(&self.stderr)
    }

    /// The same for a write: some of them say on stdout why they did nothing.
    pub fn refusal(&self) -> GitError {
        self.failed(&self.said())
    }

    /// Everything it printed, the end of it.
    pub fn said(&self) -> String {
        let out = &self.stdout[self.stdout.len().saturating_sub(MAX_ERROR_TEXT)..];
        format!(
            "{}
{}",
            self.stderr.trim_end(),
            String::from_utf8_lossy(out)
        )
        .trim()
        .to_string()
    }

    fn failed(&self, said: &str) -> GitError {
        GitError::Failed {
            command: self.command.clone(),
            code: self.code.map_or_else(|| "signal".to_string(), |c| c.to_string()),
            stderr: text::kept(said, MAX_ERROR_TEXT),
        }
    }
}

/// What the app adds to git's command line per folder (the user's choices, kept in the store).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FolderRules {
    /// Folders of other Windows users that the user trusted: the folder, and the value git
    /// itself suggested for `safe.directory`.
    pub safe: Vec<(PathBuf, String)>,
    /// Common git folders whose checkouts may use long paths.
    pub long_paths: Vec<PathBuf>,
    /// The programs of repositories the user accepted, by common git folder: name -> SHA-256.
    pub programs: Vec<(PathBuf, BTreeMap<String, String>)>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// The reads running per folder: all of them, and the long ones.
#[derive(Default)]
struct Slots {
    taken: Mutex<HashMap<PathBuf, (usize, usize)>>,
    freed: Condvar,
}

struct Slot<'a> {
    slots: &'a Slots,
    dir: PathBuf,
    long: bool,
}

impl Slots {
    /// Waits for a place in `dir`; `None` when cancelled meanwhile.
    fn take(&self, dir: &Path, long: bool, cancel: Option<&CancelToken>) -> Option<Slot<'_>> {
        let mut taken = lock(&self.taken);
        loop {
            if cancel.is_some_and(CancelToken::is_cancelled) {
                return None;
            }
            let (all, longs) = taken.entry(dir.to_path_buf()).or_default();
            if *all < READS_AT_ONCE && (!long || *longs < READS_AT_ONCE - 1) {
                *all += 1;
                *longs += usize::from(long);
                return Some(Slot { slots: self, dir: dir.to_path_buf(), long });
            }
            let waited = self.freed.wait_timeout(taken, TICK);
            taken = waited.unwrap_or_else(std::sync::PoisonError::into_inner).0;
        }
    }
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        let mut taken = lock(&self.slots.taken);
        match taken.get_mut(&self.dir) {
            Some((all, longs)) if *all > 1 => {
                *all -= 1;
                *longs -= usize::from(self.long);
            }
            _ => {
                taken.remove(&self.dir);
            }
        }
        drop(taken);
        self.slots.freed.notify_all();
    }
}

/// What every clone of one [`Git`] shares.
struct Shared {
    env: Vec<(String, String)>,
    launcher: Box<dyn Launcher>,
    slots: Slots,
    rules: RwLock<FolderRules>,
    /// The checkouts looked at, by the folder asked for (`checkout.rs`).
    checkouts: Mutex<HashMap<PathBuf, Arc<Checkout>>>,
    /// Files compared with what Git LFS keeps of them (`lfs.rs`).
    hashed: Mutex<HashMap<PathBuf, Hashed>>,
    /// What is left out of a checkout's changes ([`Git::far_inside`]), and when it was looked for.
    far: Mutex<HashMap<PathBuf, (Instant, Vec<String>)>>,
}

/// The user's git, ready to run. Clones share its folder rules and what it knows of checkouts.
#[derive(Clone)]
pub struct Git {
    exe: PathBuf,
    version: GitVersion,
    shared: Arc<Shared>,
    /// Ends its reads ([`Git::until`]).
    cancel: Option<CancelToken>,
}

impl std::fmt::Debug for Git {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Git").field("exe", &self.exe).field("version", &self.version).finish_non_exhaustive()
    }
}

impl Git {
    /// `exe` (absolute) with `env` (the user's default environment block): runs
    /// `git --version` and refuses one older than [`MIN_VERSION`].
    pub fn new(exe: PathBuf, env: Vec<(String, String)>) -> Result<Git, GitError> {
        Git::with_launcher(exe, env, Box::new(StdLauncher))
    }

    /// [`Git::new`] with the app's own way to start processes.
    pub fn with_launcher(
        exe: PathBuf,
        env: Vec<(String, String)>,
        launcher: Box<dyn Launcher>,
    ) -> Result<Git, GitError> {
        if !exe.is_absolute() {
            return Err(GitError::Invalid(format!("git must be an absolute path: {}", exe.display())));
        }
        let shared = Arc::new(Shared {
            env,
            launcher,
            slots: Slots::default(),
            rules: RwLock::default(),
            checkouts: Mutex::default(),
            hashed: Mutex::default(),
            far: Mutex::default(),
        });
        let mut git = Git { exe, version: GitVersion { major: 0, minor: 0, patch: 0 }, shared, cancel: None };
        let out = git.run(&std::env::temp_dir(), &["--version"], Kind::Read)?;
        if !out.success() {
            return Err(GitError::Version(text::first_line(&out.stderr)));
        }
        let printed = out.text();
        let version = GitVersion::parse(&printed).ok_or(GitError::Version(printed))?;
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

    /// [`locate`] then [`Git::with_launcher`].
    pub fn discover_with(env: Vec<(String, String)>, launcher: Box<dyn Launcher>) -> Result<Git, GitError> {
        let exe = locate(&env)?;
        Git::with_launcher(exe, env, launcher)
    }

    /// The same git, whose reads end when `token` is cancelled.
    pub fn until(&self, token: &CancelToken) -> Git {
        Git { cancel: Some(token.clone()), ..self.clone() }
    }

    /// Its reads were ended.
    pub(crate) fn is_cancelled(&self) -> bool {
        self.cancel.as_ref().is_some_and(CancelToken::is_cancelled)
    }

    /// Whether a git runs that this app did not start. `None` where that cannot be told.
    pub fn others_run(&self) -> Option<bool> {
        self.shared.launcher.others_run()
    }

    pub fn exe(&self) -> &Path {
        &self.exe
    }

    pub fn version(&self) -> GitVersion {
        self.version
    }

    pub(crate) fn base_env(&self) -> &[(String, String)] {
        &self.shared.env
    }

    /// A variable of the user's environment block, when it has a value.
    pub fn variable(&self, name: &str) -> Option<&str> {
        value(&self.shared.env, name)
    }

    pub(crate) fn checkouts(&self) -> MutexGuard<'_, HashMap<PathBuf, Arc<Checkout>>> {
        lock(&self.shared.checkouts)
    }

    /// What a status of the checkout at `dir` leaves out, so that git does not look for it on
    /// another computer: pathspecs behind `--`, when there are any.
    pub(crate) fn far_inside(&self, dir: &Path) -> Result<Vec<String>, GitError> {
        let top = &self.checkout(dir)?.roots.top_level;
        let known = lock(&self.shared.far).get(top).filter(|(at, _)| at.elapsed() < FAR_AGAIN).cloned();
        let far = match known {
            Some((_, far)) => far,
            None => {
                let far = discover::far_repos(top);
                lock(&self.shared.far).insert(top.clone(), (Instant::now(), far.clone()));
                far
            }
        };
        let specs = far.iter().map(|path| format!(":(top,exclude,literal){path}"));
        Ok(if far.is_empty() { Vec::new() } else { std::iter::once("--".to_string()).chain(specs).collect() })
    }

    pub(crate) fn hashed(&self) -> MutexGuard<'_, HashMap<PathBuf, Hashed>> {
        lock(&self.shared.hashed)
    }

    /// The home folder git sees (Git for Windows: `HOME`, else the home drive's folder, else the
    /// profile).
    pub fn home(&self) -> Option<PathBuf> {
        let of_drive = || {
            let path = PathBuf::from(format!("{}{}", self.variable("HOMEDRIVE")?, self.variable("HOMEPATH")?));
            path.is_dir().then_some(path)
        };
        self.variable("HOME")
            .map(PathBuf::from)
            .or_else(of_drive)
            .or_else(|| self.variable("USERPROFILE").map(PathBuf::from))
    }

    /// Where the user's own settings are, or would be.
    pub(crate) fn own_settings(&self) -> Vec<PathBuf> {
        if let Some(file) = self.variable("GIT_CONFIG_GLOBAL") {
            return vec![PathBuf::from(file)];
        }
        let home = self.home();
        let xdg = self.variable("XDG_CONFIG_HOME").map(PathBuf::from);
        let xdg = xdg.or_else(|| home.as_ref().map(|h| h.join(".config")));
        let xdg = xdg.map(|x| x.join("git").join("config"));
        xdg.into_iter().chain(home.map(|h| h.join(".gitconfig"))).collect()
    }

    /// Replaces what the app adds to git's command line per folder. What git said of checkouts
    /// under the old rules is asked again.
    pub fn set_folder_rules(&self, rules: FolderRules) {
        let mut now = self.shared.rules.write().unwrap_or_else(std::sync::PoisonError::into_inner);
        if *now != rules {
            *now = rules;
            drop(now);
            self.checkouts().clear();
        }
    }

    pub fn folder_rules(&self) -> FolderRules {
        self.rules().clone()
    }

    fn rules(&self) -> std::sync::RwLockReadGuard<'_, FolderRules> {
        self.shared.rules.read().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The programs the user accepted in a repository.
    pub(crate) fn accepted_programs(&self, common_dir: &Path) -> BTreeMap<String, String> {
        let rules = self.rules();
        let of = rules.programs.iter().find(|(folder, _)| crate::same_path(folder, common_dir));
        of.map(|(_, programs)| programs.clone()).unwrap_or_default()
    }

    /// The `safe.directory` values for a run in `dir`: the trusted folders around and in it
    /// (a superproject's status asks git in its submodules too).
    pub(crate) fn safe_values(&self, dir: &Path) -> Vec<String> {
        let near = |p: &Path| crate::path_within(dir, p) || crate::path_within(p, dir);
        self.rules().safe.iter().filter(|(p, _)| near(p)).map(|(_, v)| v.clone()).collect()
    }

    pub(crate) fn long_paths(&self, dir: &Path) -> bool {
        let rules = self.rules();
        if rules.long_paths.is_empty() {
            return false;
        }
        let common = self.checkouts().get(dir).map(|c| c.roots.common_dir.clone());
        common.is_some_and(|c| rules.long_paths.iter().any(|p| crate::same_path(p, &c)))
    }

    /// Runs `spec` to its end and keeps its output. A non-zero exit is not an error here.
    pub fn execute(&self, spec: RunSpec<'_>) -> Result<RunOut, GitError> {
        let (kind, max, command, secret) = (spec.kind, spec.max_stdout, spec.invocation.command.clone(), spec.secret);
        // A secret's answer is small: kept in one buffer, which is never moved and left behind.
        let mut stdout: Vec<u8> = if secret { Vec::with_capacity(max.min(SECRET_STDOUT)) } else { Vec::new() };
        let mut over = false;
        let mut out = self.stream(spec, &mut |chunk| {
            if stdout.len() + chunk.len() <= max && !(secret && stdout.len() + chunk.len() > stdout.capacity()) {
                stdout.extend_from_slice(chunk);
                return ControlFlow::Continue(());
            }
            over = true;
            if kind == Kind::Read || secret {
                return ControlFlow::Break(());
            }
            let room = max - stdout.len();
            stdout.extend_from_slice(&chunk[..room]);
            ControlFlow::Continue(())
        })?;
        if over && (kind == Kind::Read || secret) {
            zero(&mut stdout);
            return Err(GitError::TooMuchOutput(command));
        }
        out.stdout = stdout;
        Ok(out)
    }

    /// Runs `spec`, handing its stdout to `sink` while git prints. When the sink breaks, the
    /// process is stopped and the answer is `stopped`.
    pub fn stream(
        &self,
        spec: RunSpec<'_>,
        sink: &mut dyn FnMut(&[u8]) -> ControlFlow<()>,
    ) -> Result<RunOut, GitError> {
        let RunSpec {
            invocation,
            kind,
            stdin,
            limit,
            first_output,
            cancel,
            long,
            progress,
            stderr,
            breakaway,
            secret,
            ..
        } = spec;
        let Invocation { exe, args, env, cwd, command, refused } = invocation;
        let cancel = cancel.or_else(|| self.cancel.clone().filter(|_| kind == Kind::Read));
        if cancel.as_ref().is_some_and(CancelToken::is_cancelled) && kind == Kind::Read {
            return Err(GitError::Cancelled { command, gone: true });
        }
        if let Some(detail) = refused {
            return Err(GitError::Failed { command, code: "refused".into(), stderr: detail });
        }
        // Waiting for a place does not count towards the limits.
        let _slot = match kind {
            Kind::Read => match self.shared.slots.take(&cwd, long, cancel.as_ref()) {
                Some(slot) => Some(slot),
                None => return Err(GitError::Cancelled { command, gone: true }),
            },
            _ => None,
        };
        let proc_spec = ProcSpec { program: exe, args, env, cwd, background: kind == Kind::Upkeep, breakaway };
        let started = Instant::now();
        let mut proc = self.shared.launcher.spawn(&proc_spec).map_err(|e| GitError::Spawn(e.to_string()))?;
        drop(proc_spec);
        let pipes = Pipes::open(proc.as_mut(), stdin, secret)?;
        let mut run = Running {
            proc,
            pipes,
            out_open: true,
            err_open: true,
            stderr: Vec::new(),
            kind,
            progress: progress.map(|sink| (ProgressReader::default(), sink)),
            on_stderr: stderr,
            printed: false,
            secret,
        };
        let end = run.drive(started, limit, first_output, cancel.as_ref(), sink);
        let elapsed = started.elapsed();
        let Running { mut proc, stderr, pipes, .. } = run;
        if secret {
            // What still waits in the queue held what the program printed.
            for msg in pipes.rx.try_iter() {
                if let Msg::Out(mut bytes) | Msg::Err(mut bytes) = msg {
                    zero(&mut bytes);
                }
            }
        }
        drop(pipes);
        let name = || command.clone();
        let exit = match end {
            End::Exited(exit) => {
                // A read leaves nothing behind; after a write, what a hook started lives on.
                if kind != Kind::Read {
                    proc.finish();
                }
                Some(exit)
            }
            End::Stopped => {
                proc.kill();
                None
            }
            End::Failed(e) => {
                proc.kill();
                return Err(GitError::Io(e));
            }
            End::TimedOut => {
                proc.kill();
                tracing::info!(command = %command, ms = elapsed.as_millis() as u64, "git was stopped: too slow");
                return Err(GitError::Timeout(name()));
            }
            End::TooMuch => {
                proc.kill();
                return Err(GitError::TooMuchOutput(name()));
            }
            End::Cancelled => {
                let gone = proc.kill();
                tracing::info!(command = %command, gone, "git was cancelled");
                return Err(GitError::Cancelled { command, gone });
            }
        };
        let code = exit.and_then(|e| e.code);
        tracing::debug!(command = %command, code, ms = elapsed.as_millis() as u64, "git ran");
        Ok(RunOut {
            command,
            code,
            stdout: Vec::new(),
            stderr: String::from_utf8_lossy(&stderr).into_owned(),
            elapsed,
            stopped: exit.is_none(),
        })
    }

    /// Runs `git <args>` in `dir` as git's own identity.
    pub(crate) fn run(&self, dir: &Path, args: &[&str], kind: Kind) -> Result<RunOut, GitError> {
        self.execute(RunSpec::new(self.invocation(dir, args, kind, &ProcessIdentity::none()), kind))
    }

    /// A read's specification, to add a limit or a token to.
    pub(crate) fn read_spec<'a>(&self, dir: &Path, args: &[&str]) -> RunSpec<'a> {
        RunSpec::new(self.invocation(dir, args, Kind::Read, &ProcessIdentity::none()), Kind::Read)
    }

    /// Runs a read and returns its stdout; a non-zero exit is [`GitError::Failed`].
    pub(crate) fn read(&self, dir: &Path, args: &[&str]) -> Result<Vec<u8>, GitError> {
        Ok(self.run(dir, args, Kind::Read)?.ok()?.stdout)
    }

    /// Runs a write on the user's click, as somebody, with bytes on stdin when there are any; it
    /// can be cancelled. A non-zero exit is not an error here.
    pub(crate) fn act<S: AsRef<std::ffi::OsStr>>(
        &self,
        dir: &Path,
        args: &[S],
        stdin: Option<&[u8]>,
        run: &WriteRun<'_>,
    ) -> Result<RunOut, GitError> {
        let invocation = self.invocation(dir, args, Kind::Write, run.identity);
        let mut spec = RunSpec::new(invocation, Kind::Write).cancel(run.cancel);
        if let Some(bytes) = stdin {
            spec = spec.stdin(bytes.to_vec());
        }
        let Some(listener) = run.listener else { return self.execute(spec) };
        let mut heard = |p: Progress| listener.progress(p);
        let out = self.execute(spec.progress(&mut heard))?;
        listener.ran(&out);
        Ok(out)
    }

    /// [`Git::act`] with a non-zero exit as [`GitError::Failed`]. What a run with exit 0 printed is
    /// never a failure here: stderr holds what its hooks said too (a path that `add` left out is
    /// [`Git::stage`]'s own question).
    pub(crate) fn write<S: AsRef<std::ffi::OsStr>>(
        &self,
        dir: &Path,
        args: &[S],
        stdin: Option<&[u8]>,
        run: &WriteRun<'_>,
    ) -> Result<RunOut, GitError> {
        let out = self.act(dir, args, stdin, run)?;
        if out.success() { Ok(out) } else { Err(out.refusal()) }
    }

    /// [`Git::write`] that waits a short while for another process's lock.
    pub(crate) fn write_locked<S: AsRef<std::ffi::OsStr>>(
        &self,
        dir: &Path,
        args: &[S],
        stdin: Option<&[u8]>,
        run: &WriteRun<'_>,
    ) -> Result<RunOut, GitError> {
        locks::retry(run.cancel, || self.write(dir, args, stdin, run))
    }
}

enum Msg {
    Out(Vec<u8>),
    Err(Vec<u8>),
    OutEnd,
    ErrEnd,
}

struct Pipes {
    rx: Receiver<Msg>,
    /// How many of the two threads that read got to it: a busy machine starts one late, and what
    /// the process printed waits in its pipe meanwhile.
    reading: Arc<AtomicUsize>,
}

impl Pipes {
    /// Starts the threads that read both pipes (and write stdin). `secret`: the bytes of stdin
    /// and the threads' buffers are zeroed when they are done.
    fn open(proc: &mut dyn Proc, stdin: Option<Vec<u8>>, secret: bool) -> Result<Pipes, GitError> {
        let missing = |what: &str| GitError::Spawn(format!("no {what} pipe"));
        let stdout = proc.stdout().ok_or_else(|| missing("stdout"))?;
        let stderr = proc.stderr().ok_or_else(|| missing("stderr"))?;
        let input = proc.stdin();
        match (stdin, input) {
            (Some(mut bytes), Some(mut pipe)) => thread("git-in", move || {
                // A child that does not read it all ends the write.
                let _ = pipe.write_all(&bytes);
                if secret {
                    zero(&mut bytes);
                }
            })?,
            (Some(mut bytes), None) if secret => zero(&mut bytes),
            _ => {}
        }
        let (tx, rx) = sync_channel(QUEUE);
        let reading = Arc::new(AtomicUsize::new(0));
        let (err_tx, out_reads, err_reads) = (tx.clone(), Arc::clone(&reading), Arc::clone(&reading));
        thread("git-out", move || drain(stdout, &out_reads, &tx, Msg::Out, Msg::OutEnd, secret))?;
        thread("git-err", move || drain(stderr, &err_reads, &err_tx, Msg::Err, Msg::ErrEnd, secret))?;
        Ok(Pipes { rx, reading })
    }

    /// Both are read.
    fn are_read(&self) -> bool {
        self.reading.load(Ordering::SeqCst) == 2
    }
}

fn thread(name: &str, f: impl FnOnce() + Send + 'static) -> Result<(), GitError> {
    std::thread::Builder::new().name(name.into()).spawn(f).map(drop).map_err(GitError::Io)
}

/// Reads `pipe` to its end. When nobody listens any more the bytes are dropped: whoever still
/// holds the other end must not block, and must not see a broken pipe.
fn drain(
    mut pipe: Box<dyn Read + Send>,
    reading: &AtomicUsize,
    tx: &SyncSender<Msg>,
    msg: fn(Vec<u8>) -> Msg,
    end: Msg,
    secret: bool,
) {
    let mut chunk = vec![0u8; 64 << 10];
    let mut heard = true;
    reading.fetch_add(1, Ordering::SeqCst);
    loop {
        match pipe.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if heard {
                    heard = tx.send(msg(chunk[..n].to_vec())).is_ok();
                }
            }
        }
    }
    if secret {
        zero(&mut chunk);
    }
    let _ = tx.send(end);
}

enum End {
    Exited(Exit),
    Stopped,
    TimedOut,
    TooMuch,
    Cancelled,
    Failed(std::io::Error),
}

struct Running<'a> {
    proc: Box<dyn Proc>,
    pipes: Pipes,
    out_open: bool,
    err_open: bool,
    stderr: Vec<u8>,
    kind: Kind,
    progress: Option<(ProgressReader, &'a mut dyn FnMut(Progress))>,
    on_stderr: Option<StderrSink<'a>>,
    printed: bool,
    secret: bool,
}

impl Running<'_> {
    fn drive(
        &mut self,
        started: Instant,
        limit: Option<Duration>,
        first_output: Option<Duration>,
        cancel: Option<&CancelToken>,
        sink: &mut dyn FnMut(&[u8]) -> ControlFlow<()>,
    ) -> End {
        let mut exited: Option<Exit> = None;
        // After the end: how long was waited for output, in all and while both pipes were read,
        // and how much came.
        let (mut waited, mut listened, mut came) = (Duration::ZERO, Duration::ZERO, 0usize);
        // A child the process left behind may print without a pause: the exit is looked for
        // by the clock, not only when the pipes are quiet.
        let mut looked = Instant::now();
        loop {
            if let Some(exit) = exited
                && (!self.out_open && !self.err_open || self.had_its_time(waited, listened) || came > AFTER_EXIT)
            {
                // What already waits here came in time.
                for _ in 0..QUEUE {
                    let Ok(msg) = self.pipes.rx.try_recv() else { break };
                    if let Some(end) = self.take(msg, sink) {
                        return end;
                    }
                }
                return End::Exited(exit);
            }
            let quiet = if self.out_open || self.err_open {
                let (asked, listening) = (Instant::now(), self.pipes.are_read());
                let msg = self.pipes.rx.recv_timeout(TICK);
                if exited.is_some() {
                    // Not the time this thread or the reading ones got no processor.
                    let wait = asked.elapsed().min(TICK);
                    waited += wait;
                    if listening {
                        listened += wait;
                    }
                    if let Ok(Msg::Out(bytes) | Msg::Err(bytes)) = &msg {
                        came += bytes.len();
                    }
                }
                match msg {
                    Ok(msg) => {
                        if let Some(end) = self.take(msg, sink) {
                            return end;
                        }
                        false
                    }
                    Err(RecvTimeoutError::Timeout) => true,
                    Err(RecvTimeoutError::Disconnected) => {
                        (self.out_open, self.err_open) = (false, false);
                        true
                    }
                }
            } else {
                true
            };
            if exited.is_none() && (quiet || looked.elapsed() >= TICK) {
                let wait = if self.out_open || self.err_open { Duration::ZERO } else { TICK };
                looked = Instant::now();
                match self.proc.wait(wait) {
                    Ok(Some(exit)) => exited = Some(exit),
                    Ok(None) => {}
                    Err(e) => return End::Failed(e),
                }
            }
            if let Some((reader, sink)) = &mut self.progress
                && let Some(p) = reader.due()
            {
                sink(p);
            }
            let cancelled = cancel.is_some_and(CancelToken::is_cancelled);
            if exited.is_some() {
                // A write that ended by itself is done, however late somebody changed their mind.
                if cancelled && self.kind == Kind::Read {
                    return End::Cancelled;
                }
                continue;
            }
            if cancelled {
                return End::Cancelled;
            }
            let slow = limit.is_some_and(|l| started.elapsed() > l)
                || !self.printed && first_output.is_some_and(|l| started.elapsed() > l);
            if slow {
                return End::TimedOut;
            }
        }
    }

    /// After its end: the pipes had the time they get.
    fn had_its_time(&self, waited: Duration, listened: Duration) -> bool {
        waited >= READ_GRACE
            || listened >= PIPE_GRACE && self.kind != Kind::Read && self.proc.left_running() != Some(false)
    }

    /// Takes what a pipe brought; how the run ends when it ends with that.
    fn take(&mut self, msg: Msg, sink: &mut dyn FnMut(&[u8]) -> ControlFlow<()>) -> Option<End> {
        match msg {
            Msg::Out(mut bytes) => {
                self.printed = true;
                let flow = sink(&bytes);
                if self.secret {
                    zero(&mut bytes);
                }
                return flow.is_break().then_some(End::Stopped);
            }
            Msg::Err(bytes) => return self.take_stderr(&bytes).then_some(End::TooMuch),
            Msg::OutEnd => self.out_open = false,
            Msg::ErrEnd => self.err_open = false,
        }
        None
    }

    /// Keeps stderr; true when a read printed more than it may.
    fn take_stderr(&mut self, bytes: &[u8]) -> bool {
        if let Some(sink) = &mut self.on_stderr {
            sink(bytes);
        }
        if let Some((reader, sink)) = &mut self.progress
            && let Some(p) = reader.feed(bytes)
        {
            sink(p);
        }
        self.stderr.extend_from_slice(bytes);
        if self.stderr.len() <= MAX_STDERR {
            return false;
        }
        if self.kind == Kind::Read {
            return true;
        }
        // The end of it says what went wrong.
        if self.stderr.len() > 2 * MAX_STDERR {
            self.stderr.drain(..self.stderr.len() - MAX_STDERR);
        }
        false
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::testing::{git, git_ok, git_that_leaves, init_repo};

    #[cfg(any(windows, target_os = "macos"))]
    fn env(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    #[test]
    fn stderr_is_heard_as_it_comes_and_a_secret_answer_stays_small() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, tmp.path());
        let mut heard = Vec::new();
        let mut sink = |bytes: &[u8]| heard.extend_from_slice(bytes);
        let none = ProcessIdentity::none();
        let inv = git.invocation(&repo, &["cat-file", "-t", "0123456789abcdef"], Kind::Read, &none);
        let out = git.execute(RunSpec::new(inv, Kind::Read).on_stderr(&mut sink)).unwrap();
        assert!(!out.success() && !heard.is_empty());
        assert_eq!(String::from_utf8_lossy(&heard), out.stderr);
        // What comes on stdin and goes out on stdout of a secret run is what it was.
        let inv = git.invocation(&repo, &["hash-object", "-w", "--stdin"], Kind::Write, &none);
        let big = "x".repeat(SECRET_STDOUT + 1);
        let out = git.execute(RunSpec::new(inv, Kind::Write).stdin(big.clone().into_bytes()).secret()).unwrap();
        let object = out.text();
        assert_eq!(object.len(), 40, "{}", out.stderr);
        let inv = git.invocation(&repo, &["cat-file", "-p", &object], Kind::Write, &none);
        let refused = git.execute(RunSpec::new(inv.clone(), Kind::Write).secret()).unwrap_err();
        assert_eq!(refused.code(), GitError::TooMuchOutput(String::new()).code(), "a write keeps the end of it");
        let kept = git.execute(RunSpec::new(inv, Kind::Write)).unwrap();
        assert_eq!(kept.text(), big);
        let mut bytes = b"abc".to_vec();
        zero(&mut bytes);
        assert_eq!(bytes, [0, 0, 0]);
    }

    #[test]
    fn versions_parse_with_vendor_suffixes() {
        let v = GitVersion::parse("git version 2.51.0.windows.1\n").unwrap();
        assert_eq!(v, GitVersion { major: 2, minor: 51, patch: 0 });
        assert!(v >= MIN_VERSION);
        assert_eq!(GitVersion::parse("git version 2.37").unwrap().to_string(), "2.37.0");
        assert!(GitVersion::parse("git version 2.37.9").unwrap() < MIN_VERSION);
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

    #[cfg(target_os = "macos")]
    #[test]
    fn git_is_found_in_path_then_install_folders_and_a_stand_in_needs_its_tools() {
        let found = |e: &[(String, String)], files: &[&str], selected: Option<&str>| {
            locate_with(e, &|p: &Path| files.iter().any(|x| p == Path::new(x)), selected.map(Path::new))
        };
        let clt = "/Library/Developer/CommandLineTools/usr/bin/git";
        // A relative entry never counts; PATH order wins over the install folders.
        let e = env(&[("PATH", ".:repo/bin:/usr/bin:/opt/homebrew/bin")]);
        let got = found(&e, &["./git", "repo/bin/git", "/usr/bin/git", clt, "/opt/homebrew/bin/git"], None);
        assert_eq!(got, Some(PathBuf::from("/usr/bin/git")));
        // The stand-in without the Command Line Tools would ask to install them: passed over.
        assert_eq!(found(&e, &["/usr/bin/git", "/opt/homebrew/bin/git"], None), Some("/opt/homebrew/bin/git".into()));
        assert_eq!(found(&e, &["/usr/bin/git"], None), None);
        // Not on PATH (an app started from the Dock): the install folders.
        let e = env(&[("PATH", "/usr/bin:/bin")]);
        assert_eq!(found(&e, &["/usr/local/bin/git"], None), Some("/usr/local/bin/git".into()));
        assert_eq!(found(&env(&[]), &["/usr/bin/git", clt], None), Some("/usr/bin/git".into()));
        // The developer folder that counts: DEVELOPER_DIR, else xcode-select's choice.
        let xcode = "/Applications/Xcode.app/Contents/Developer/usr/bin/git";
        assert_eq!(found(&e, &["/usr/bin/git", clt], Some("/Applications/Xcode.app/Contents/Developer")), None);
        assert!(found(&e, &["/usr/bin/git", xcode], Some("/Applications/Xcode.app/Contents/Developer")).is_some());
        let beta = env(&[("PATH", "/usr/bin"), ("DEVELOPER_DIR", "/Applications/Xcode-beta.app")]);
        let beta_git = "/Applications/Xcode-beta.app/Contents/Developer/usr/bin/git";
        assert!(found(&beta, &["/usr/bin/git", beta_git], None).is_some());
        assert_eq!(found(&beta, &["/usr/bin/git", clt], None), None);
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

    /// A shell alias is how the tests make git itself slow or loud; it runs in Git's own `sh`.
    fn alias(git: &Git, repo: &Path, name: &str, script: &str) {
        git_ok(git, repo, &["config", &format!("alias.{name}"), &format!("!{script}")]);
    }

    #[test]
    fn output_over_the_cap_stops_a_read_and_the_child() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("big.txt"), "0123456789abcde\n".repeat(64 << 10)).unwrap();
        git_ok(&git, &repo, &["add", "-A"]);
        let started = Instant::now();
        let spec = git.read_spec(&repo, &["cat-file", "blob", ":big.txt"]).max_stdout(100 << 10);
        let err = git.execute(spec).unwrap_err();
        assert!(matches!(err, GitError::TooMuchOutput(ref c) if c == "cat-file"), "{err}");
        assert!(started.elapsed() < Duration::from_secs(20), "it did not wait for the limit");
        // Under the cap everything arrives.
        let out = git.execute(git.read_spec(&repo, &["cat-file", "blob", ":big.txt"])).unwrap();
        assert_eq!(out.stdout.len(), 16 * (64 << 10));
    }

    #[test]
    fn a_stream_is_read_while_git_prints_and_can_be_left() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("big.txt"), "x\n".repeat(1 << 20)).unwrap();
        git_ok(&git, &repo, &["add", "-A"]);
        let mut seen = 0usize;
        let out = git
            .stream(git.read_spec(&repo, &["cat-file", "blob", ":big.txt"]), &mut |chunk| {
                seen += chunk.len();
                if seen > 1 << 16 { ControlFlow::Break(()) } else { ControlFlow::Continue(()) }
            })
            .unwrap();
        assert!(out.stopped && !out.success());
        assert!(seen < 2 << 20);
    }

    #[test]
    fn a_write_waits_until_it_is_cancelled_and_a_read_until_its_limit() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        alias(&git, &repo, "wait", "sleep 30");
        let slow = |kind: Kind| RunSpec::new(git.invocation(&repo, &["wait"], kind, &ProcessIdentity::none()), kind);
        let started = Instant::now();
        let err = git.execute(slow(Kind::Read).limit(Duration::from_millis(300))).unwrap_err();
        assert!(matches!(err, GitError::Timeout(_)), "{err}");
        let err = git.execute(slow(Kind::Read).first_output(Duration::from_millis(300))).unwrap_err();
        assert!(matches!(err, GitError::Timeout(_)), "{err}");
        let token = CancelToken::new();
        let other = token.clone();
        let canceller = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(400));
            other.cancel();
        });
        let err = git.execute(slow(Kind::Write).cancel(&token)).unwrap_err();
        canceller.join().unwrap();
        assert!(matches!(err, GitError::Cancelled { gone: true, .. }), "{err}");
        assert!(started.elapsed() < Duration::from_secs(20), "{:?}", started.elapsed());
    }

    #[test]
    fn a_background_child_that_keeps_the_pipes_does_not_hold_the_run() {
        let Some(git) = git_that_leaves() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        // The child inherits both pipes and lives on for a while.
        alias(&git, &repo, "leave", "echo started; (cd /; sleep 20; echo late) & exit 0");
        let started = Instant::now();
        let invocation = git.invocation(&repo, &["leave"], Kind::Write, &ProcessIdentity::none());
        let out = git.execute(RunSpec::new(invocation, Kind::Write)).unwrap();
        assert!(out.success(), "{out:?}");
        assert_eq!(out.text(), "started");
        assert!(started.elapsed() < Duration::from_secs(15), "{:?}", started.elapsed());
    }

    #[test]
    fn a_background_child_that_goes_on_printing_does_not_hold_the_run_either() {
        let Some(git) = git_that_leaves() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        for (name, noise) in
            [("slow", "for i in $(seq 1 1200); do echo more; sleep 0.01; done"), ("fast", "timeout 12 yes more")]
        {
            alias(&git, &repo, name, &format!("echo started; (cd /; {noise}) & exit 0"));
            let started = Instant::now();
            let invocation = git.invocation(&repo, &[name], Kind::Write, &ProcessIdentity::none());
            let out = git.execute(RunSpec::new(invocation, Kind::Write)).unwrap();
            assert!(out.success() && out.stdout.starts_with(b"started"), "{name}");
            assert!(started.elapsed() < Duration::from_secs(10), "{name}: {:?}", started.elapsed());
        }
    }

    #[test]
    fn what_the_process_printed_is_handed_on_however_slow_the_consumer_is() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("big.txt"), "0123456789abcde\n".repeat(64 << 10)).unwrap();
        git_ok(&git, &repo, &["add", "-A"]);
        for kind in [Kind::Read, Kind::Write] {
            let invocation = git.invocation(&repo, &["cat-file", "blob", ":big.txt"], kind, &ProcessIdentity::none());
            let (mut seen, mut slow) = (0usize, 0);
            let out = git
                .stream(RunSpec::new(invocation, kind), &mut |chunk| {
                    seen += chunk.len();
                    if slow < 12 {
                        slow += 1;
                        std::thread::sleep(PIPE_GRACE / 4);
                    }
                    ControlFlow::Continue(())
                })
                .unwrap();
            assert!(out.success());
            assert_eq!(seen, 16 * (64 << 10), "{kind:?}");
        }
    }

    #[test]
    fn a_loud_write_runs_to_its_end_and_keeps_the_end_of_what_it_said() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let line = "0123456789".repeat(10);
        alias(&git, &repo, "loud", &format!("for i in $(seq 1 30000); do echo {line} >&2; done; echo the end >&2"));
        let invocation = git.invocation(&repo, &["loud"], Kind::Write, &ProcessIdentity::none());
        let out = git.execute(RunSpec::new(invocation, Kind::Write)).unwrap();
        assert!(out.success());
        assert!(out.stderr.trim_end().ends_with("the end"));
        assert!(out.stderr.len() <= 2 * MAX_STDERR + (64 << 10));
        // The same as a read is stopped.
        let err = git.run(&repo, &["loud"], Kind::Read).unwrap_err();
        assert!(matches!(err, GitError::TooMuchOutput(_)), "{err}");
    }

    /// A process that prints nothing and ends after a while; counts how many run at once.
    struct Waiting {
        now: Arc<std::sync::atomic::AtomicUsize>,
        most: Arc<std::sync::atomic::AtomicUsize>,
    }

    struct WaitingProc {
        now: Arc<std::sync::atomic::AtomicUsize>,
        until: Instant,
    }

    impl Launcher for Waiting {
        fn spawn(&self, spec: &ProcSpec) -> std::io::Result<Box<dyn Proc>> {
            if spec.args.iter().any(|a| a == "--version") {
                return StdLauncher.spawn(spec);
            }
            let n = self.now.fetch_add(1, Ordering::SeqCst) + 1;
            self.most.fetch_max(n, Ordering::SeqCst);
            Ok(Box::new(WaitingProc { now: Arc::clone(&self.now), until: Instant::now() + Duration::from_millis(150) }))
        }

        fn others_run(&self) -> Option<bool> {
            None
        }
    }

    impl Drop for WaitingProc {
        fn drop(&mut self) {
            self.now.fetch_sub(1, Ordering::SeqCst);
        }
    }

    impl Proc for WaitingProc {
        fn stdin(&mut self) -> Option<Box<dyn Write + Send>> {
            None
        }
        fn stdout(&mut self) -> Option<Box<dyn Read + Send>> {
            Some(Box::new(std::io::empty()))
        }
        fn stderr(&mut self) -> Option<Box<dyn Read + Send>> {
            Some(Box::new(std::io::empty()))
        }
        fn wait(&mut self, timeout: Duration) -> std::io::Result<Option<Exit>> {
            std::thread::sleep(timeout.min(self.until.saturating_duration_since(Instant::now())));
            Ok((Instant::now() >= self.until).then_some(Exit { code: Some(0) }))
        }
        fn kill(&mut self) -> bool {
            true
        }
        fn left_running(&self) -> Option<bool> {
            None
        }
        fn finish(self: Box<Self>) {}
    }

    /// A process that ended at once and whose output arrives late: the thread that reads it got
    /// no processor. Something it left behind may hold the pipe.
    #[derive(Clone)]
    struct Late {
        after: Duration,
        left: Option<bool>,
    }

    impl Launcher for Late {
        fn spawn(&self, spec: &ProcSpec) -> std::io::Result<Box<dyn Proc>> {
            if spec.args.iter().any(|a| a == "--version") {
                return StdLauncher.spawn(spec);
            }
            Ok(Box::new(self.clone()))
        }

        fn others_run(&self) -> Option<bool> {
            None
        }
    }

    struct Sleeping(Duration, std::io::Cursor<&'static [u8]>);

    impl Read for Sleeping {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            std::thread::sleep(std::mem::take(&mut self.0));
            self.1.read(buf)
        }
    }

    impl Proc for Late {
        fn stdin(&mut self) -> Option<Box<dyn Write + Send>> {
            None
        }
        fn stdout(&mut self) -> Option<Box<dyn Read + Send>> {
            Some(Box::new(Sleeping(self.after, std::io::Cursor::new(b"late\n"))))
        }
        fn stderr(&mut self) -> Option<Box<dyn Read + Send>> {
            Some(Box::new(std::io::empty()))
        }
        fn wait(&mut self, _timeout: Duration) -> std::io::Result<Option<Exit>> {
            Ok(Some(Exit { code: Some(0) }))
        }
        fn kill(&mut self) -> bool {
            true
        }
        fn left_running(&self) -> Option<bool> {
            self.left
        }
        fn finish(self: Box<Self>) {}
    }

    #[test]
    fn output_that_is_late_is_waited_for_unless_something_may_hold_the_pipes() {
        let Some(real) = git() else { return };
        let tmp = crate::testing::tempdir();
        let run = |after: Duration, left: Option<bool>, kind: Kind| {
            let launcher = Box::new(Late { after, left });
            let git = Git::with_launcher(real.exe().to_path_buf(), Vec::new(), launcher).unwrap();
            let started = Instant::now();
            (git.run(tmp.path(), &["rev-parse", "HEAD"], kind).unwrap().text(), started.elapsed())
        };
        let late = PIPE_GRACE * 4;
        assert_eq!(run(late, Some(false), Kind::Write).0, "late");
        assert_eq!(run(late, Some(true), Kind::Read).0, "late");
        for left in [Some(true), None] {
            let (text, took) = run(Duration::from_secs(60), left, Kind::Write);
            assert_eq!(text, "");
            assert!(took < Duration::from_secs(20), "{took:?}");
        }
    }

    #[test]
    fn the_time_of_the_pipes_runs_from_when_both_are_read() {
        for reading in [0, 1] {
            let (tx, rx) = sync_channel(QUEUE);
            let threads = Arc::new(AtomicUsize::new(reading));
            let mut run = Running {
                proc: Box::new(Late { after: Duration::ZERO, left: Some(true) }),
                pipes: Pipes { rx, reading: Arc::clone(&threads) },
                out_open: true,
                err_open: true,
                stderr: Vec::new(),
                kind: Kind::Write,
                progress: None,
                on_stderr: None,
                printed: false,
                secret: false,
            };
            let reader = std::thread::spawn(move || {
                std::thread::sleep(PIPE_GRACE * 6);
                threads.store(2, Ordering::SeqCst);
                for msg in [Msg::Out(b"late".to_vec()), Msg::OutEnd, Msg::ErrEnd] {
                    let _ = tx.send(msg);
                }
            });
            let mut seen = Vec::new();
            let end = run.drive(Instant::now(), None, None, None, &mut |chunk| {
                seen.extend_from_slice(chunk);
                ControlFlow::Continue(())
            });
            assert!(matches!(end, End::Exited(_)));
            assert_eq!(String::from_utf8_lossy(&seen), "late", "{reading} of the threads read");
            drop(run);
            reader.join().unwrap();
        }
    }

    #[test]
    fn three_reads_of_a_folder_run_at_once_and_the_next_waits_until_it_is_cancelled() {
        let Some(real) = git() else { return };
        let (now, most) = (Arc::default(), Arc::default());
        let launcher = Waiting { now: Arc::clone(&now), most: Arc::clone(&most) };
        let git = Git::with_launcher(real.exe().to_path_buf(), Vec::new(), Box::new(launcher)).unwrap();
        let tmp = crate::testing::tempdir();
        let one = |git: &Git| git.run(tmp.path(), &["rev-parse", "HEAD"], Kind::Read);
        std::thread::scope(|s| {
            let all: Vec<_> = (0..8).map(|_| s.spawn(|| one(&git))).collect();
            assert!(all.into_iter().all(|h| h.join().is_ok_and(|r| r.is_ok())));
        });
        assert_eq!(most.load(Ordering::SeqCst), READS_AT_ONCE);
        assert_eq!(now.load(Ordering::SeqCst), 0);
        // Writes do not wait for reads, and another folder has its own places.
        most.store(0, Ordering::SeqCst);
        let other = crate::testing::tempdir();
        std::thread::scope(|s| {
            for _ in 0..READS_AT_ONCE {
                s.spawn(|| one(&git));
                s.spawn(|| git.run(other.path(), &["rev-parse", "HEAD"], Kind::Read));
            }
            s.spawn(|| git.run(tmp.path(), &["add"], Kind::Write));
        });
        assert_eq!(most.load(Ordering::SeqCst), 2 * READS_AT_ONCE + 1);
        // Those that may go through a whole history leave a place, whatever waits before.
        let long = || git.execute(git.read_spec(tmp.path(), &["rev-parse", "HEAD"]).long());
        for others in [0, 1] {
            most.store(0, Ordering::SeqCst);
            std::thread::scope(|s| {
                (0..6).for_each(|_| drop(s.spawn(long)));
                while now.load(Ordering::SeqCst) < READS_AT_ONCE - 1 {
                    std::thread::sleep(Duration::from_millis(1));
                }
                (0..others).for_each(|_| drop(one(&git).unwrap()));
            });
            assert_eq!(most.load(Ordering::SeqCst), READS_AT_ONCE - 1 + others);
        }
        // A waiting read can be left.
        let token = CancelToken::new();
        std::thread::scope(|s| {
            for _ in 0..READS_AT_ONCE {
                s.spawn(|| one(&git));
            }
            while now.load(Ordering::SeqCst) < READS_AT_ONCE {
                std::thread::sleep(Duration::from_millis(1));
            }
            token.cancel();
            let started = Instant::now();
            let err = git.execute(git.read_spec(tmp.path(), &["rev-parse", "HEAD"]).cancel(&token)).unwrap_err();
            assert!(matches!(err, GitError::Cancelled { gone: true, .. }), "{err}");
            assert!(started.elapsed() < Duration::from_millis(100));
        });
        assert!(lock(&git.shared.slots.taken).is_empty(), "nothing is kept for a folder that is not read");
        // What ends a handle's reads ends no write, and no read of another handle.
        let parent = CancelToken::new();
        let ended = git.until(&parent.child());
        one(&ended).unwrap();
        parent.cancel();
        assert!(matches!(one(&ended), Err(GitError::Cancelled { gone: true, .. })));
        assert!(ended.run(tmp.path(), &["add"], Kind::Write).is_ok() && one(&git).is_ok());
        // A child ends alone, its parent does not.
        let parent = CancelToken::new();
        let child = parent.child();
        child.cancel();
        assert!(child.is_cancelled() && !parent.is_cancelled());
    }

    #[test]
    fn stdin_reaches_git_and_a_failure_keeps_its_text() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let spec = git.read_spec(&repo, &["hash-object", "--stdin"]).stdin(b"hello\n".to_vec());
        assert_eq!(git.execute(spec).unwrap().text(), "ce013625030ba8dba906f756967f9e9ca394464a");
        let err = git.read(&repo, &["cat-file", "blob", "HEAD:nope"]).unwrap_err();
        assert!(matches!(err, GitError::Failed { ref command, .. } if command == "cat-file"), "{err}");
        assert!(err.line().contains("nope"), "{}", err.line());
    }
}
