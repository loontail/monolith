//! Starting git. The app passes its own [`Launcher`] (a kill-on-close job, a handle allowlist,
//! the app's spawn lock and no window); [`StdLauncher`] is `std::process`, for tests and other
//! systems.
//!
//! What a child gets from the system, whichever launcher starts it: on Windows no console window;
//! on Unix a session of its own, so it has no terminal to ask on (SSH, a credential helper) and
//! its process group can be ended with it, at a lower priority for work nobody waits for. Whether
//! git would run a file of the repository (a hook) is [`is_runnable`]'s to say.

use std::ffi::OsString;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// A complete description of one process. Nothing is inherited.
#[derive(Clone)]
pub struct ProcSpec {
    /// Absolute.
    pub program: PathBuf,
    pub args: Vec<OsString>,
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
    /// Work nobody waits for: at below-normal priority, and it goes on when the app ends.
    pub background: bool,
    /// What the process starts leaves its job unasked: a sign-in's browser outlives the
    /// sign-in, and its Cancel.
    pub breakaway: bool,
}

impl std::fmt::Debug for ProcSpec {
    /// Variable names only, never values; no arguments (they may hold addresses).
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let names: Vec<&str> = self.env.iter().map(|(k, _)| k.as_str()).collect();
        f.debug_struct("ProcSpec")
            .field("program", &self.program)
            .field("args", &self.args.len())
            .field("env_names", &names)
            .field("background", &self.background)
            .field("breakaway", &self.breakaway)
            .finish_non_exhaustive()
    }
}

/// How a process ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Exit {
    /// `None` when a signal ended it.
    pub code: Option<i32>,
}

/// Starts processes. Never through a shell, never with a search for the program.
pub trait Launcher: Send + Sync {
    fn spawn(&self, spec: &ProcSpec) -> io::Result<Box<dyn Proc>>;
    /// Whether a git runs that was not started here. `None` where that cannot be told.
    fn others_run(&self) -> Option<bool>;
}

/// A running process. The pipe ends are taken once each. Dropping it ends the process.
pub trait Proc: Send {
    fn stdin(&mut self) -> Option<Box<dyn Write + Send>>;
    fn stdout(&mut self) -> Option<Box<dyn Read + Send>>;
    fn stderr(&mut self) -> Option<Box<dyn Read + Send>>;
    /// Waits up to `timeout`; `None` while the process still runs.
    fn wait(&mut self, timeout: Duration) -> io::Result<Option<Exit>>;
    /// Ends the process and everything it started. True when nothing of it runs any more.
    fn kill(&mut self) -> bool;
    /// After its end: whether something it started runs on. `None` where that cannot be told.
    fn left_running(&self) -> Option<bool>;
    /// After a normal end: what the process left running lives on.
    fn finish(self: Box<Self>);
}

/// `std::process`: no job. On Windows [`Proc::kill`] ends the process itself only; on Unix it ends
/// the child's process group (its own session) too, unless the spec breaks away.
#[derive(Clone, Copy, Debug, Default)]
pub struct StdLauncher;

/// The nice value of work nobody waits for (Unix).
#[cfg(unix)]
const BACKGROUND_NICE: libc::c_int = 10;

/// How long a killed process may take to be gone.
const KILL_WAIT: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(5);

impl Launcher for StdLauncher {
    fn spawn(&self, spec: &ProcSpec) -> io::Result<Box<dyn Proc>> {
        let mut cmd = Command::new(&spec.program);
        cmd.args(&spec.args)
            .env_clear()
            .envs(spec.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .current_dir(&spec.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            let background = spec.background;
            // SAFETY: only async-signal-safe calls run between fork and exec, in the child's own
            // copy of the process; nothing is allocated or locked.
            unsafe {
                cmd.pre_exec(move || {
                    // A session of its own: no controlling terminal, and a process group that
                    // can be ended with it.
                    if libc::setsid() == -1 {
                        return Err(io::Error::last_os_error());
                    }
                    if background {
                        // A priority it cannot get is no reason not to run.
                        libc::setpriority(libc::PRIO_PROCESS, 0, BACKGROUND_NICE);
                    }
                    Ok(())
                });
            }
        }
        Ok(Box::new(StdProc { child: cmd.spawn()?, done: false, group: !spec.breakaway }))
    }

    fn others_run(&self) -> Option<bool> {
        None
    }
}

struct StdProc {
    child: Child,
    /// It ended, or was ended.
    done: bool,
    /// Cancel ends what it started too (Unix: its process group).
    #[cfg_attr(not(unix), allow(dead_code))]
    group: bool,
}

impl StdProc {
    /// Ends the child's process group while the child is not reaped, so that its id is still its
    /// group's (Unix; elsewhere nothing).
    fn kill_group(&self) {
        #[cfg(unix)]
        if self.group
            && !self.done
            && let Ok(pid) = libc::pid_t::try_from(self.child.id())
        {
            // SAFETY: a plain system call on the group this child leads; an error means the group
            // is gone already.
            unsafe {
                libc::killpg(pid, libc::SIGKILL);
            }
        }
    }
}

impl Proc for StdProc {
    fn stdin(&mut self) -> Option<Box<dyn Write + Send>> {
        self.child.stdin.take().map(|p| Box::new(p) as Box<dyn Write + Send>)
    }

    fn stdout(&mut self) -> Option<Box<dyn Read + Send>> {
        self.child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>)
    }

    fn stderr(&mut self) -> Option<Box<dyn Read + Send>> {
        self.child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>)
    }

    fn wait(&mut self, timeout: Duration) -> io::Result<Option<Exit>> {
        let deadline = Instant::now() + timeout;
        loop {
            if let Some(status) = self.child.try_wait()? {
                self.done = true;
                return Ok(Some(Exit { code: status.code() }));
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Ok(None);
            }
            std::thread::sleep(POLL.min(left));
        }
    }

    fn kill(&mut self) -> bool {
        self.kill_group();
        // An error means it ended already.
        let _ = self.child.kill();
        matches!(self.wait(KILL_WAIT), Ok(Some(_)))
    }

    fn left_running(&self) -> Option<bool> {
        None
    }

    fn finish(self: Box<Self>) {}
}

impl Drop for StdProc {
    fn drop(&mut self) {
        if !self.done {
            self.kill();
        }
    }
}

/// Whether git would run `file` as a program (a hook): on Unix only a file the user may execute,
/// which is what git itself asks; elsewhere any file.
pub fn is_runnable(file: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let Ok(path) = std::ffi::CString::new(file.as_os_str().as_bytes()) else { return false };
        // SAFETY: a NUL-terminated path that lives through the call.
        file.is_file() && unsafe { libc::access(path.as_ptr(), libc::X_OK) } == 0
    }
    #[cfg(not(unix))]
    {
        file.is_file()
    }
}

#[cfg(all(test, unix))]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn sh(line: &str) -> ProcSpec {
        ProcSpec {
            program: PathBuf::from("/bin/sh"),
            args: vec!["-c".into(), line.into()],
            env: vec![("PATH".into(), "/usr/bin:/bin".into())],
            cwd: std::env::temp_dir(),
            background: false,
            breakaway: false,
        }
    }

    #[test]
    fn a_child_has_no_terminal_and_what_it_started_ends_with_it() {
        // Its own session: no terminal to ask on, whatever the tests run in.
        let mut p =
            StdLauncher.spawn(&sh("if (exec 3</dev/tty) 2>/dev/null; then echo tty; else echo none; fi")).unwrap();
        let mut out = String::new();
        p.stdout().unwrap().read_to_string(&mut out).unwrap();
        assert_eq!(p.wait(Duration::from_secs(10)).unwrap(), Some(Exit { code: Some(0) }));
        assert_eq!(out.trim(), "none");
        // Cancel ends what it started.
        let tmp = crate::testing::tempdir();
        let mark = tmp.path().join("pid");
        let mut p = StdLauncher.spawn(&sh(&format!("sleep 30 & echo $! > '{}'; wait", mark.display()))).unwrap();
        let until = Instant::now() + Duration::from_secs(10);
        while std::fs::read_to_string(&mark).map_or(true, |t| !t.ends_with('\n')) {
            assert!(Instant::now() < until, "the child never started");
            std::thread::sleep(POLL);
        }
        let started: libc::pid_t = std::fs::read_to_string(&mark).unwrap().trim().parse().unwrap();
        assert!(p.kill());
        let until = Instant::now() + KILL_WAIT;
        // SAFETY: signal 0 only asks whether the process is there.
        while unsafe { libc::kill(started, 0) } == 0 {
            assert!(Instant::now() < until, "what it started runs on");
            std::thread::sleep(POLL);
        }
    }

    #[test]
    fn only_an_executable_file_is_runnable() {
        let tmp = crate::testing::tempdir();
        let file = tmp.path().join("pre-commit");
        std::fs::write(&file, "#!/bin/sh\n").unwrap();
        assert!(!is_runnable(&file));
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(is_runnable(&file));
        assert!(!is_runnable(tmp.path()), "a folder is no program");
        assert!(!is_runnable(&tmp.path().join("missing")));
    }
}
