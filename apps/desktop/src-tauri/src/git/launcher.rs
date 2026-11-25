//! How the app starts git: a child on pipes in a kill-on-close job, with a handle allowlist,
//! under the app's spawn lock and without a window (`monolith_pty::process`). Cancel and
//! quitting end the whole tree; after a normal end what a hook left running lives on
//! (docs/design/redesign/git.md 6.2).

use std::io::{self, Read, Write};
use std::time::Duration;

use monolith_git::launch::{Exit, Launcher, Proc, ProcSpec, StdLauncher};
use monolith_pty::process::{PipeChild, PipeConfig};

/// How long a killed tree may take to be gone.
const KILL_WAIT: Duration = Duration::from_secs(2);

/// The launcher of this system.
pub fn launcher() -> Box<dyn Launcher> {
    if cfg!(windows) { Box::new(JobLauncher) } else { Box::new(StdLauncher) }
}

/// Starts git in a job of its own.
#[derive(Clone, Copy, Debug, Default)]
pub struct JobLauncher;

struct JobProc(PipeChild);

impl Launcher for JobLauncher {
    fn spawn(&self, spec: &ProcSpec) -> io::Result<Box<dyn Proc>> {
        let args: Option<Vec<String>> = spec.args.iter().map(|a| a.to_str().map(str::to_string)).collect();
        let args = args.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "an argument is not Unicode"))?;
        // Names like `=C:` are the command prompt's own and mean nothing to git.
        let env = spec.env.iter().filter(|(k, _)| !k.is_empty() && !k.contains('=')).cloned().collect();
        let mut config = PipeConfig::new(spec.program.clone(), args, env, spec.cwd.clone());
        config.below_normal = spec.background;
        config.quiet = true;
        let child = PipeChild::spawn(&config).map_err(|e| io::Error::other(e.to_string()))?;
        Ok(Box::new(JobProc(child)))
    }
}

impl Proc for JobProc {
    fn stdin(&mut self) -> Option<Box<dyn Write + Send>> {
        self.0.take_stdin().map(|f| Box::new(f) as Box<dyn Write + Send>)
    }

    fn stdout(&mut self) -> Option<Box<dyn Read + Send>> {
        self.0.take_stdout().map(|f| Box::new(f) as Box<dyn Read + Send>)
    }

    fn stderr(&mut self) -> Option<Box<dyn Read + Send>> {
        self.0.take_stderr().map(|f| Box::new(f) as Box<dyn Read + Send>)
    }

    fn wait(&mut self, timeout: Duration) -> io::Result<Option<Exit>> {
        Ok(self.0.wait(Some(timeout)).map(|code| Exit { code: Some(i32::from_ne_bytes(code.to_ne_bytes())) }))
    }

    fn kill(&mut self) -> bool {
        self.0.end_tree(KILL_WAIT)
    }

    fn left_running(&self) -> Option<bool> {
        self.0.tree_runs()
    }

    fn finish(self: Box<Self>) {
        self.0.finish();
    }
}

#[cfg(all(test, windows))]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use std::path::{Path, PathBuf};
    use std::time::Instant;

    use monolith_git::{CancelToken, Git, HookConsent, ProcessIdentity, WriteRun};

    use crate::git::tests::{isolated_env, plain_repo};

    /// The machine's git through the job launcher, and a repository with one staged file.
    fn fixture() -> Option<(tempfile::TempDir, Git, PathBuf)> {
        let tmp = tempfile::tempdir().unwrap();
        let env = isolated_env(tmp.path());
        let git = Git::discover_with(env, Box::new(JobLauncher)).ok()?;
        let repo = tmp.path().join("repo");
        plain_repo(&git, tmp.path(), &repo);
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        let run = WriteRun { identity: &ProcessIdentity::none(), cancel: &CancelToken::new() };
        git.stage(&repo, &["x.txt".into()], &HookConsent::none_present(), &run).unwrap();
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

    #[test]
    fn what_a_hook_left_running_outlives_a_normal_end() {
        let Some((tmp, git, repo)) = fixture() else { return };
        let done = tmp.path().join("done.txt");
        hook(&repo, "pre-commit", &format!("(sleep 2; echo late > '{}') > /dev/null 2>&1 &\nexit 0", slashed(&done)));
        let started = Instant::now();
        let consent = HookConsent::after_trust_and_click();
        let run = WriteRun { identity: &ProcessIdentity::none(), cancel: &CancelToken::new() };
        git.commit(&repo, "with a background child", false, &consent, &run).unwrap();
        assert!(started.elapsed() < Duration::from_secs(2), "{:?}", started.elapsed());
        assert!(appears(&done, Duration::from_secs(10)), "the child was ended with the commit");
    }

    #[test]
    fn a_hooks_child_that_holds_the_pipes_does_not_hold_the_commit() {
        let Some((_tmp, git, repo)) = fixture() else { return };
        hook(&repo, "pre-commit", "(sleep 20) &\nexit 0");
        let started = Instant::now();
        let consent = HookConsent::after_trust_and_click();
        let run = WriteRun { identity: &ProcessIdentity::none(), cancel: &CancelToken::new() };
        git.commit(&repo, "with a child on the pipes", false, &consent, &run).unwrap();
        assert!(started.elapsed() < Duration::from_secs(10), "{:?}", started.elapsed());
    }

    #[test]
    fn cancel_ends_the_whole_tree() {
        let Some((tmp, git, repo)) = fixture() else { return };
        let (began, done) = (tmp.path().join("began.txt"), tmp.path().join("done.txt"));
        let (b, d) = (slashed(&began), slashed(&done));
        hook(&repo, "pre-commit", &format!("(sleep 3; echo late > '{d}') &\necho began > '{b}'\nsleep 30"));
        let token = CancelToken::new();
        let other = token.clone();
        let seen = began.clone();
        let stopper = std::thread::spawn(move || {
            assert!(appears(&seen, Duration::from_secs(20)));
            other.cancel();
        });
        let consent = HookConsent::after_trust_and_click();
        let run = WriteRun { identity: &ProcessIdentity::none(), cancel: &token };
        let err = git.commit(&repo, "never made", false, &consent, &run).unwrap_err();
        stopper.join().unwrap();
        assert_eq!(err.code(), "cancelled");
        assert!(!appears(&done, Duration::from_secs(5)), "a child of the hook went on after the cancel");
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
        };
        let err = JobLauncher.spawn(&spec).err().unwrap();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
    }
}
