//! Starting git. The app passes its own [`Launcher`] (a kill-on-close job, a handle allowlist,
//! the app's spawn lock and no window); [`StdLauncher`] is `std::process`, for tests and other
//! systems.

use std::ffi::OsString;
use std::io::{self, Read, Write};
use std::path::PathBuf;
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

/// `std::process`: no job, so [`Proc::kill`] ends the process itself only.
#[derive(Clone, Copy, Debug, Default)]
pub struct StdLauncher;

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
        Ok(Box::new(StdProc { child: cmd.spawn()?, done: false }))
    }

    fn others_run(&self) -> Option<bool> {
        None
    }
}

struct StdProc {
    child: Child,
    /// It ended, or was ended.
    done: bool,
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
