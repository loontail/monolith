//! How the app starts git: a child on pipes in a kill-on-close job, with a handle allowlist,
//! under the app's spawn lock and without a window (`monolith_pty::process`). Cancel and
//! quitting end the whole tree; after a normal end what a hook left running lives on. Git's
//! housekeeping is in no job: it goes on when the app ends.

use std::collections::{BTreeSet, HashMap};
use std::io::{self, Read, Write};
use std::sync::Mutex;
use std::time::Duration;

use monolith_git::launch::{Exit, Launcher, Proc, ProcSpec, StdLauncher};
use monolith_pty::process::{PipeChild, PipeConfig, RunningProcess, running_processes};

use super::lock;

/// How long a killed tree may take to be gone.
const KILL_WAIT: Duration = Duration::from_secs(2);

/// The launcher of this system.
pub fn launcher() -> Box<dyn Launcher> {
    // The job: a Job Object on Windows, the child's session on macOS (monolith-pty).
    if cfg!(any(windows, target_os = "macos")) { Box::new(JobLauncher) } else { Box::new(StdLauncher) }
}

/// Starts git in a job of its own.
#[derive(Clone, Copy, Debug, Default)]
pub struct JobLauncher;

/// The first process of every git that was started here and runs.
static OWN: Mutex<BTreeSet<u32>> = Mutex::new(BTreeSet::new());

/// Ancestors looked at.
const MAX_ANCESTORS: usize = 64;

struct Own(u32);

impl Own {
    fn new(pid: u32) -> Own {
        lock(&OWN).insert(pid);
        Own(pid)
    }
}

impl Drop for Own {
    fn drop(&mut self) {
        lock(&OWN).remove(&self.0);
    }
}

struct JobProc {
    child: PipeChild,
    _own: Own,
}

/// A git among `all` that none of `own` started.
/// What the system calls a running git.
const GIT_PROCESS: &str = if cfg!(windows) { "git.exe" } else { "git" };

fn others(all: &[RunningProcess], own: &BTreeSet<u32>) -> bool {
    let parents: HashMap<u32, u32> = all.iter().map(|p| (p.pid, p.parent)).collect();
    let is_own = |pid: u32| {
        let ancestors = std::iter::successors(Some(pid), |at| parents.get(at).copied().filter(|p| *p != 0));
        ancestors.take(MAX_ANCESTORS).any(|p| own.contains(&p))
    };
    all.iter().any(|p| p.name.eq_ignore_ascii_case(GIT_PROCESS) && !is_own(p.pid))
}

impl Launcher for JobLauncher {
    fn spawn(&self, spec: &ProcSpec) -> io::Result<Box<dyn Proc>> {
        let args: Option<Vec<String>> = spec.args.iter().map(|a| a.to_str().map(str::to_string)).collect();
        let args = args.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "an argument is not Unicode"))?;
        // Names like `=C:` are the command prompt's own and mean nothing to git.
        let env = spec.env.iter().filter(|(k, _)| !k.is_empty() && !k.contains('=')).cloned().collect();
        let mut config = PipeConfig::new(spec.program.clone(), args, env, spec.cwd.clone());
        config.below_normal = spec.background;
        config.job = !spec.background;
        config.silent_breakaway = spec.breakaway;
        config.quiet = true;
        let child = PipeChild::spawn(&config).map_err(|e| io::Error::other(e.to_string()))?;
        let _own = Own::new(child.pid());
        Ok(Box::new(JobProc { child, _own }))
    }

    fn others_run(&self) -> Option<bool> {
        let all = running_processes().ok()?;
        Some(others(&all, &lock(&OWN)))
    }
}

impl Proc for JobProc {
    fn stdin(&mut self) -> Option<Box<dyn Write + Send>> {
        self.child.take_stdin().map(|f| Box::new(f) as Box<dyn Write + Send>)
    }

    fn stdout(&mut self) -> Option<Box<dyn Read + Send>> {
        self.child.take_stdout().map(|f| Box::new(f) as Box<dyn Read + Send>)
    }

    fn stderr(&mut self) -> Option<Box<dyn Read + Send>> {
        self.child.take_stderr().map(|f| Box::new(f) as Box<dyn Read + Send>)
    }

    fn wait(&mut self, timeout: Duration) -> io::Result<Option<Exit>> {
        Ok(self.child.wait(Some(timeout)).map(|code| Exit { code: Some(i32::from_ne_bytes(code.to_ne_bytes())) }))
    }

    fn kill(&mut self) -> bool {
        self.child.end_tree(KILL_WAIT)
    }

    fn left_running(&self) -> Option<bool> {
        self.child.tree_runs()
    }

    fn finish(self: Box<Self>) {
        self.child.finish();
    }
}

#[cfg(all(test, windows))]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use std::path::{Path, PathBuf};
    use std::time::Instant;

    use monolith_git::commit::NewCommit;
    use monolith_git::{CancelToken, Git, ProcessIdentity, WriteRun};

    use crate::git::tests::{isolated_env, plain_repo};

    /// The machine's git through the job launcher, and a repository with one staged file.
    fn fixture() -> Option<(tempfile::TempDir, Git, PathBuf)> {
        let tmp = tempfile::tempdir().unwrap();
        let env = isolated_env(tmp.path());
        let git = Git::discover_with(env, Box::new(JobLauncher)).ok()?;
        let repo = tmp.path().join("repo");
        plain_repo(&git, tmp.path(), &repo);
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        let (who, cancel) = (ProcessIdentity::none(), CancelToken::new());
        git.stage(&repo, &["x.txt".into()], &WriteRun::new(&who, &cancel)).unwrap();
        Some((tmp, git, repo))
    }

    fn hook(repo: &Path, name: &str, script: &str) {
        let hooks = repo.join(".git").join("hooks");
        std::fs::create_dir_all(&hooks).unwrap();
        std::fs::write(hooks.join(name), format!("#!/bin/sh\n{script}\n")).unwrap();
    }

    fn slashed(path: &Path) -> String {
        path.display().to_string().replace('\\', "/")
    }

    /// How long what must not wait may take on a busy machine; what waits for the test's word
    /// (`go_after`) gets it twice as late at the latest.
    const PATIENCE: Duration = Duration::from_secs(60);

    /// Writes `file` once the test did not within twice [`PATIENCE`]: a hook's child that waits
    /// for it ends then, also where the test failed before it said the word.
    fn go_after(file: &Path) {
        let file = file.to_path_buf();
        std::thread::spawn(move || {
            let until = Instant::now() + 2 * PATIENCE;
            while Instant::now() < until && !file.exists() {
                std::thread::sleep(Duration::from_millis(100));
            }
            let _ = std::fs::write(&file, "go\n");
        });
    }

    /// A shell loop that waits until `file` exists (`sleep` as `sleep_cmd` names it).
    fn wait_for(file: &Path, sleep_cmd: &str) -> String {
        format!("while [ ! -e '{}' ]; do {sleep_cmd} 0.1; done", slashed(file))
    }

    /// Waits until `file` holds something.
    fn appears(file: &Path, limit: Duration) -> bool {
        let until = Instant::now() + limit;
        while Instant::now() < until {
            if std::fs::metadata(file).is_ok_and(|m| m.len() > 0) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        false
    }

    // The hooks' children wait for the test's word, not for a time a busy machine could pass
    // before the commit or the cancel came back.

    #[test]
    fn what_a_hook_left_running_outlives_a_normal_end() {
        let Some((tmp, git, repo)) = fixture() else { return };
        let (go, done) = (tmp.path().join("go.txt"), tmp.path().join("done.txt"));
        let child = format!("({}; echo late > '{}')", wait_for(&go, "sleep"), slashed(&done));
        hook(&repo, "pre-commit", &format!("{child} > /dev/null 2>&1 &\nexit 0"));
        go_after(&go);
        let started = Instant::now();
        let (who, cancel) = (ProcessIdentity::none(), CancelToken::new());
        let new = NewCommit { message: "with a background child", amend: false, skip_hooks: false };
        git.commit(&repo, &new, &WriteRun::new(&who, &cancel)).unwrap();
        // The commit did not wait for the child, which still waits.
        assert!(!done.exists() && started.elapsed() < PATIENCE, "{:?}", started.elapsed());
        std::fs::write(&go, "go\n").unwrap();
        assert!(appears(&done, PATIENCE), "the child was ended with the commit");
    }

    #[test]
    fn a_hooks_child_that_holds_the_pipes_does_not_hold_the_commit() {
        let Some((tmp, git, repo)) = fixture() else { return };
        let go = tmp.path().join("go.txt");
        hook(&repo, "pre-commit", &format!("({}) &\nexit 0", wait_for(&go, "sleep")));
        go_after(&go);
        let started = Instant::now();
        let (who, cancel) = (ProcessIdentity::none(), CancelToken::new());
        let new = NewCommit { message: "with a child on the pipes", amend: false, skip_hooks: false };
        git.commit(&repo, &new, &WriteRun::new(&who, &cancel)).unwrap();
        assert!(started.elapsed() < PATIENCE, "{:?}", started.elapsed());
        std::fs::write(&go, "go\n").unwrap();
    }

    #[test]
    fn cancel_ends_the_whole_tree() {
        let Some((tmp, git, repo)) = fixture() else { return };
        let (began, go, done) = (tmp.path().join("began.txt"), tmp.path().join("go.txt"), tmp.path().join("done.txt"));
        let (b, d) = (slashed(&began), slashed(&done));
        let child = format!("({}; echo late > '{d}')", wait_for(&go, "sleep"));
        hook(&repo, "pre-commit", &format!("{child} &\necho began > '{b}'\nsleep 30"));
        go_after(&go);
        let token = CancelToken::new();
        let other = token.clone();
        let seen = began.clone();
        let stopper = std::thread::spawn(move || {
            assert!(appears(&seen, Duration::from_secs(20)));
            other.cancel();
        });
        let who = ProcessIdentity::none();
        let new = NewCommit { message: "never made", amend: false, skip_hooks: false };
        let err = git.commit(&repo, &new, &WriteRun::new(&who, &token)).unwrap_err();
        stopper.join().unwrap();
        assert_eq!(err.code(), "cancelled");
        // A child that outlived the cancel would go on now.
        std::fs::write(&go, "go\n").unwrap();
        assert!(!appears(&done, Duration::from_secs(5)), "a child of the hook went on after the cancel");
    }

    /// A sign-in's run lets what it starts leave its job: the browser outlives a Cancel, which
    /// ends the run's own process and nothing is left in the job. Without that the job ends the
    /// browser with it.
    #[test]
    fn a_cancelled_sign_in_leaves_only_its_browser_running() {
        use monolith_git::{GitError, Kind, RunSpec, Tools};
        let Some((tmp, git, _repo)) = fixture() else { return };
        let Some(sh) = Tools::find(&git, None).sh else { return };
        for breakaway in [true, false] {
            let opened = tmp.path().join(format!("opened-{breakaway}.txt"));
            let go = tmp.path().join(format!("go-{breakaway}.txt"));
            let ran = tmp.path().join(format!("ran-{breakaway}.txt"));
            // Git's shell finds its own programs by their place; its PATH is the user's.
            let waits = wait_for(&go, "/usr/bin/sleep");
            let browser = format!("(echo there > '{}'; {waits}; echo on > '{}')", slashed(&opened), slashed(&ran));
            go_after(&go);
            let script = format!("{browser} > /dev/null 2>&1 &\n/usr/bin/sleep 60");
            let invocation = git.tool_invocation(&sh, tmp.path(), &["-c", &script], &[], &[]);
            let token = CancelToken::new();
            let mut spec = RunSpec::new(invocation, Kind::Net).cancel(&token).limit(Duration::from_secs(90));
            if breakaway {
                spec = spec.breakaway();
            }
            let (other, seen) = (token.clone(), opened.clone());
            let stopper = std::thread::spawn(move || {
                assert!(appears(&seen, Duration::from_secs(20)), "the browser did not start");
                other.cancel();
            });
            let err = git.execute(spec).unwrap_err();
            stopper.join().unwrap();
            assert!(matches!(err, GitError::Cancelled { gone: true, .. }), "{err:?}");
            // A browser that outlived the cancel goes on now.
            std::fs::write(&go, "go\n").unwrap();
            assert_eq!(appears(&ran, Duration::from_secs(10)), breakaway, "breakaway: {breakaway}");
        }
    }

    #[test]
    fn a_git_somebody_else_started_is_told_from_our_own() {
        let p = |pid: u32, parent: u32, name: &str| RunningProcess { pid, parent, name: name.into() };
        let (git, upper) = (GIT_PROCESS, GIT_PROCESS.to_uppercase());
        let capital = format!("G{}", &git[1..]);
        let all = [
            p(1, 0, "app.exe"),
            p(2, 1, git),
            p(3, 2, git),
            p(4, 3, "sh.exe"),
            p(5, 4, &capital),
            p(6, 1, "claude.exe"),
            p(7, 6, "gitk.exe"),
            // Two that name each other.
            p(8, 9, "x.exe"),
            p(9, 8, "x.exe"),
        ];
        let own = BTreeSet::from([2]);
        assert!(!others(&all, &own));
        assert!(others(&all, &BTreeSet::from([3])), "the one above it is not ours");
        for foreign in [p(10, 6, git), p(10, 99, &upper), p(10, 8, git)] {
            assert!(others(&[&all[..], &[foreign]].concat(), &own));
        }
    }

    /// `git commit -a` in a terminal, its editor open: git has closed `index.lock` and needs it.
    #[test]
    fn the_lock_of_another_live_git_is_not_taken_for_our_own() {
        let Some((tmp, git, repo)) = fixture() else { return };
        let (env, open, done) = (isolated_env(tmp.path()), tmp.path().join("open.txt"), tmp.path().join("done.txt"));
        std::fs::write(repo.join("x.txt"), "changed\n").unwrap();
        let editor = format!(
            "sh -c 'echo open > \"{}\"; while [ ! -e \"{}\" ]; do sleep 0.1; done; echo message > \"$1\"' -",
            slashed(&open),
            slashed(&done)
        );
        let mut other = std::process::Command::new(git.exe())
            .args(["commit", "-q", "-a"])
            .current_dir(&repo)
            .env_clear()
            .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .env("GIT_EDITOR", editor)
            .spawn()
            .unwrap();
        assert!(appears(&open, Duration::from_secs(30)));
        let lock = repo.join(".git").join("index.lock");
        assert!(lock.exists());
        assert_eq!(git.others_run(), Some(true));
        // A write of ours is stopped meanwhile.
        let state = crate::git::GitState::default();
        let roots = git.checkout(&repo).unwrap().roots.clone();
        let op = crate::git::state::Op { name: "stage", repo: "r", roots: &roots, own_locks: true };
        let err = state
            .write(&git, &op, monolith_git::ProcessUse::Write, |run| {
                run.cancel.cancel();
                Err::<(), _>(monolith_git::GitError::Cancelled { command: "add".into(), gone: true })
            })
            .unwrap_err();
        assert_eq!(err.code.as_deref(), Some("cancelled"));
        assert!(lock.exists(), "the other git's lock was removed");
        std::fs::write(&done, "now\n").unwrap();
        assert!(other.wait().unwrap().success(), "the other commit failed");
        assert!(git.status(&repo).unwrap().is_clean());
    }

    /// Windows ends what is in a kill-on-close job with the app, and nothing else.
    #[test]
    fn housekeeping_is_in_no_job() {
        let Some((tmp, _git, _repo)) = fixture() else { return };
        for background in [false, true] {
            let spec = ProcSpec {
                program: Path::new(&std::env::var("SystemRoot").unwrap()).join("System32").join("ping.exe"),
                args: ["-n", "30", "127.0.0.1"].map(Into::into).to_vec(),
                env: std::env::vars().collect(),
                cwd: tmp.path().to_path_buf(),
                background,
                breakaway: false,
            };
            let proc = JobLauncher.spawn(&spec).unwrap();
            assert_eq!(proc.left_running(), if background { None } else { Some(true) });
        }
    }

    #[test]
    fn an_argument_that_is_not_unicode_is_refused() {
        use std::os::windows::ffi::OsStringExt;
        let spec = ProcSpec {
            program: PathBuf::from(r"C:\Windows\System32\where.exe"),
            args: vec![std::ffi::OsString::from_wide(&[0xD800])],
            env: Vec::new(),
            cwd: PathBuf::from(r"C:\Windows"),
            background: false,
            breakaway: false,
        };
        let err = JobLauncher.spawn(&spec).err().unwrap();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
    }
}
