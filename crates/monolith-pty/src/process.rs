//! A child process on anonymous pipes (stdin, stdout, stderr), for hosts that speak a
//! line protocol instead of a terminal: the structured transport's `claude -p
//! --input-format stream-json --output-format stream-json` and the no-console sign-in.
//!
//! The same rules as the pseudo-console host (docs/constraints.md Appendix B):
//!
//! - the program is started by absolute path through `lpApplicationName` (no PATH or
//!   current-directory search, no `.cmd`/`.ps1` shim);
//! - the environment is the complete, explicit block of [`PipeConfig::env`]: nothing is
//!   inherited from this process;
//! - the child joins a kill-on-close Job Object atomically at creation
//!   (`PROC_THREAD_ATTRIBUTE_JOB_LIST`), so every CreateProcess descendant is in the job
//!   (unless [`PipeConfig::silent_breakaway`], the sign-in's browser);
//! - only the three pipe ends are inherited (`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`), and the
//!   spawn holds [`crate::spawn_lock`] like every other spawn of the app;
//! - `CREATE_NO_WINDOW`: no console window ever appears.
//!
//! On Unix (`unix.rs`): `posix_spawn` of the absolute path, the same explicit environment,
//! only the three pipe ends as descriptors 0..=2 (`POSIX_SPAWN_CLOEXEC_DEFAULT`), the child
//! leading a session of its own without a controlling terminal, which is its job; the
//! session's real boundary is described there. `below_normal` is nice value 10.
//!
//! The caller takes the pipe ends ([`PipeChild::take_stdin`] and friends) and reads or
//! writes them on its own threads. Dropping the child (or [`PipeChild::terminate`]) ends
//! the whole tree through the job.

use std::fs::File;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use crate::Result;

/// What to start.
#[derive(Clone, Debug)]
pub struct PipeConfig {
    /// Absolute path; started through lpApplicationName (no search), on Unix by `posix_spawn`.
    pub program: PathBuf,
    pub args: Vec<String>,
    /// The complete child environment (nothing is inherited).
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
    /// Kill-on-close Job Object (default true); on Unix the child's session.
    pub job: bool,
    /// Allow CREATE_BREAKAWAY_FROM_JOB children (off by default). On Unix a descendant that
    /// starts its own session (`setsid`) is then outside the job.
    pub breakaway_ok: bool,
    /// Children of the child are created outside the job (`SILENT_BREAKAWAY_OK`; off by
    /// default). Only for the no-console sign-in: the browser `claude auth login` starts
    /// must outlive it, also on Cancel. Ending the job then ends the child only (on Unix too:
    /// the job is the child alone).
    pub silent_breakaway: bool,
    /// Below-normal priority (off by default): work nobody waits for. On Unix nice value 10.
    pub below_normal: bool,
    /// Started many times a minute (git's reads): the spawn is logged at debug level only.
    pub quiet: bool,
}

impl PipeConfig {
    pub fn new(program: PathBuf, args: Vec<String>, env: Vec<(String, String)>, cwd: PathBuf) -> PipeConfig {
        PipeConfig {
            program,
            args,
            env,
            cwd,
            job: true,
            breakaway_ok: false,
            silent_breakaway: false,
            below_normal: false,
            quiet: false,
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// A running pipe child. `Send + Sync`; the pipe ends are taken once each.
pub struct PipeChild {
    pid: u32,
    inner: imp::Handles,
    stdin: Mutex<Option<File>>,
    stdout: Mutex<Option<File>>,
    stderr: Mutex<Option<File>>,
}

impl std::fmt::Debug for PipeChild {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PipeChild").field("pid", &self.pid).finish()
    }
}

impl PipeChild {
    /// Starts `config` (validated like a pseudo-console spawn; errors never echo
    /// environment values).
    pub fn spawn(config: &PipeConfig) -> Result<PipeChild> {
        crate::validate_process(&config.program, &config.args, &config.env, &config.cwd)?;
        let spawned = imp::spawn(config)?;
        if config.quiet {
            tracing::debug!(pid = spawned.pid, job = config.job, "process: spawned on pipes");
        } else {
            tracing::info!(pid = spawned.pid, job = config.job, "process: spawned on pipes");
        }
        Ok(PipeChild {
            pid: spawned.pid,
            inner: spawned.handles,
            stdin: Mutex::new(Some(spawned.stdin)),
            stdout: Mutex::new(Some(spawned.stdout)),
            stderr: Mutex::new(Some(spawned.stderr)),
        })
    }

    pub fn pid(&self) -> u32 {
        self.pid
    }

    /// The processes of the child's job now, the child included: what it started, and what those
    /// started. None without a job, and once it was terminated.
    pub fn process_ids(&self) -> Result<Vec<u32>> {
        self.inner.process_ids()
    }

    /// Our end of the child's stdin (dropping it closes the child's input).
    pub fn take_stdin(&self) -> Option<File> {
        lock(&self.stdin).take()
    }

    /// Our end of the child's stdout.
    pub fn take_stdout(&self) -> Option<File> {
        lock(&self.stdout).take()
    }

    /// Our end of the child's stderr.
    pub fn take_stderr(&self) -> Option<File> {
        lock(&self.stderr).take()
    }

    /// Waits up to `timeout` (`None`: forever); returns the exit code if the child exited.
    pub fn wait(&self, timeout: Option<Duration>) -> Option<u32> {
        self.inner.wait(timeout)
    }

    /// Ends the child and everything in its job now (the second, explicit stop).
    pub fn terminate(&self) {
        self.inner.terminate();
    }

    /// Ends the child and everything in its job, then waits up to `timeout` until none of it
    /// runs any more. True when the whole tree is gone.
    pub fn end_tree(&self, timeout: Duration) -> bool {
        self.inner.end_tree(timeout)
    }

    /// Whether anything of the child's job runs; `None` without a job.
    pub fn tree_runs(&self) -> Option<bool> {
        self.inner.tree_runs()
    }

    /// The child ended by itself: lets its job go without ending what the child left running
    /// (a build daemon a git hook started lives on, as after a terminal command).
    pub fn finish(self) {
        self.inner.release();
    }
}

/// A process of this computer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunningProcess {
    pub pid: u32,
    /// Who started it; that process may have ended, and its id be another one's by now.
    pub parent: u32,
    /// The file it was started from, without its folder.
    pub name: String,
}

/// The processes that run now.
pub fn running_processes() -> Result<Vec<RunningProcess>> {
    imp::running_processes()
}

impl Drop for PipeChild {
    /// Terminates and closes the job (the whole tree ends).
    fn drop(&mut self) {
        self.inner.terminate();
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::fs::File;
    use std::mem::size_of;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use windows::Win32::Foundation::{HANDLE, HANDLE_FLAG_INHERIT, HANDLE_FLAGS, SetHandleInformation};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Pipes::CreatePipe;
    use windows::Win32::System::Threading::{
        BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW, CREATE_UNICODE_ENVIRONMENT, CreateProcessW,
        EXTENDED_STARTUPINFO_PRESENT, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROC_THREAD_ATTRIBUTE_JOB_LIST,
        PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    };
    use windows::core::{PCWSTR, PWSTR};

    use super::{PipeConfig, RunningProcess};
    use crate::win::{
        AttrList, Job, Process, command_line, create_job, environment_block, handle, owned, wide, win_err,
    };
    use crate::{PtyError, Result};

    pub(super) struct Handles {
        process: Process,
        job: Mutex<Option<Job>>,
    }

    impl Handles {
        pub(super) fn wait(&self, timeout: Option<Duration>) -> Option<u32> {
            self.process.wait(timeout)
        }

        pub(super) fn process_ids(&self) -> Result<Vec<u32>> {
            super::lock(&self.job).as_ref().map_or_else(|| Ok(Vec::new()), Job::pids)
        }

        pub(super) fn terminate(&self) {
            let job = super::lock(&self.job).take();
            match job {
                // Dropping the job terminates and closes it.
                Some(j) => drop(j),
                None => {
                    if self.process.wait(Some(Duration::ZERO)).is_none() {
                        self.process.kill();
                    }
                }
            }
        }

        pub(super) fn end_tree(&self, timeout: Duration) -> bool {
            let deadline = Instant::now() + timeout;
            let job = super::lock(&self.job);
            let Some(job) = job.as_ref() else {
                self.process.kill();
                return self.process.wait(Some(timeout)).is_some();
            };
            job.terminate();
            loop {
                if job.active() == Some(0) {
                    return true;
                }
                if Instant::now() >= deadline {
                    return false;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
        }

        pub(super) fn tree_runs(&self) -> Option<bool> {
            super::lock(&self.job).as_ref()?.active().map(|n| n > 0)
        }

        pub(super) fn release(&self) {
            if let Some(job) = super::lock(&self.job).take()
                && let Err(e) = job.release()
            {
                tracing::warn!(error = %e, "process: the job could not be let go of and was ended");
            }
        }
    }

    pub(super) fn running_processes() -> Result<Vec<RunningProcess>> {
        // SAFETY: a fresh handle, owned by the guard.
        let snapshot = owned(
            unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }
                .map_err(|e| PtyError::Spawn(win_err("CreateToolhelp32Snapshot", &e)))?,
        );
        let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut out = Vec::new();
        // SAFETY: a live snapshot; `entry` has its size set.
        let mut more = unsafe { Process32FirstW(handle(&snapshot), &mut entry) }.is_ok();
        while more {
            let len = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
            out.push(RunningProcess {
                pid: entry.th32ProcessID,
                parent: entry.th32ParentProcessID,
                name: String::from_utf16_lossy(&entry.szExeFile[..len]),
            });
            // SAFETY: as above.
            more = unsafe { Process32NextW(handle(&snapshot), &mut entry) }.is_ok();
        }
        Ok(out)
    }

    pub(super) struct Spawned {
        pub pid: u32,
        pub handles: Handles,
        pub stdin: File,
        pub stdout: File,
        pub stderr: File,
    }

    /// A pipe whose `child` end is inheritable and whose `ours` end is not.
    fn pipe(child_reads: bool, what: &str) -> Result<(std::os::windows::io::OwnedHandle, File)> {
        let (mut r, mut w) = (HANDLE::default(), HANDLE::default());
        // SAFETY: plain out-parameters; neither end is inheritable yet.
        unsafe { CreatePipe(&mut r, &mut w, None, 0) }
            .map_err(|e| PtyError::Spawn(win_err(&format!("CreatePipe({what})"), &e)))?;
        let (r, w) = (owned(r), owned(w));
        let (child, ours) = if child_reads { (r, w) } else { (w, r) };
        // SAFETY: a live handle we own; only the inherit flag changes.
        unsafe { SetHandleInformation(handle(&child), HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(HANDLE_FLAG_INHERIT.0)) }
            .map_err(|e| PtyError::Spawn(win_err(&format!("SetHandleInformation({what})"), &e)))?;
        Ok((child, File::from(ours)))
    }

    pub(super) fn spawn(config: &PipeConfig) -> Result<Spawned> {
        let env_block = environment_block(&config.env);
        let mut cmdline = command_line(&config.program, &config.args, None)?;
        let program_w = wide(config.program.as_os_str());
        let cwd_w = wide(config.cwd.as_os_str());

        let _lock = crate::spawn_lock();
        let (child_in, our_in) = pipe(true, "stdin")?;
        let (child_out, our_out) = pipe(false, "stdout")?;
        let (child_err, our_err) = pipe(false, "stderr")?;

        let job = if config.job { Some(create_job(config.breakaway_ok, config.silent_breakaway)?) } else { None };
        let mut attrs = AttrList::new(if job.is_some() { 2 } else { 1 })?;
        // Only these three handles are inherited, whatever else is inheritable right now.
        let inherit: [HANDLE; 3] = [handle(&child_in), handle(&child_out), handle(&child_err)];
        // SAFETY: `inherit` outlives CreateProcessW.
        unsafe {
            attrs.set(
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                inherit.as_ptr().cast::<c_void>(),
                size_of::<[HANDLE; 3]>(),
                "HANDLE_LIST",
            )
        }?;
        let job_list: [HANDLE; 1] = [job.as_ref().map(|j| handle(&j.0)).unwrap_or_default()];
        if job.is_some() {
            // SAFETY: `job_list` outlives CreateProcessW.
            unsafe {
                attrs.set(
                    PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                    job_list.as_ptr().cast::<c_void>(),
                    size_of::<HANDLE>(),
                    "JOB_LIST",
                )
            }?;
        }

        let mut si = STARTUPINFOEXW::default();
        si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.StartupInfo.hStdInput = handle(&child_in);
        si.StartupInfo.hStdOutput = handle(&child_out);
        si.StartupInfo.hStdError = handle(&child_err);
        si.lpAttributeList = attrs.ptr();

        let mut flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW;
        if config.below_normal {
            flags |= BELOW_NORMAL_PRIORITY_CLASS;
        }
        let mut pi = PROCESS_INFORMATION::default();
        // SAFETY: every pointer is NUL-terminated or sized and outlives the call; only the
        // listed handles are inherited.
        unsafe {
            CreateProcessW(
                PCWSTR(program_w.as_ptr()),
                Some(PWSTR(cmdline.as_mut_ptr())),
                None,
                None,
                true,
                flags,
                Some(env_block.as_ptr().cast::<c_void>()),
                PCWSTR(cwd_w.as_ptr()),
                &si.StartupInfo,
                &mut pi,
            )
        }
        .map_err(|e| PtyError::Spawn(win_err(&format!("CreateProcessW({})", config.program.display()), &e)))?;
        let process = Process(owned(pi.hProcess));
        drop(owned(pi.hThread));
        drop(attrs);
        // The child holds its own copies; ours must close so the pipes end with the child.
        drop((child_in, child_out, child_err));
        Ok(Spawned {
            pid: pi.dwProcessId,
            handles: Handles { process, job: Mutex::new(job) },
            stdin: our_in,
            stdout: our_out,
            stderr: our_err,
        })
    }
}

#[cfg(unix)]
mod imp {
    use std::fs::File;
    use std::os::fd::{AsFd, OwnedFd};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use super::{PipeConfig, RunningProcess};
    use crate::Result;
    use crate::unix::{self, Job, Process, Reach, Stdio};

    pub(super) struct Handles {
        process: Process,
        job: Mutex<Option<Job>>,
    }

    impl Handles {
        pub(super) fn wait(&self, timeout: Option<Duration>) -> Option<u32> {
            self.process.wait(timeout)
        }

        pub(super) fn process_ids(&self) -> Result<Vec<u32>> {
            super::lock(&self.job).as_ref().map_or_else(|| Ok(Vec::new()), Job::pids)
        }

        pub(super) fn terminate(&self) {
            let job = super::lock(&self.job).take();
            match job {
                // Dropping the job ends it: SIGHUP now, SIGKILL after the grace period.
                Some(j) => drop(j),
                None => self.process.kill(),
            }
        }

        pub(super) fn end_tree(&self, timeout: Duration) -> bool {
            let job = super::lock(&self.job);
            let Some(job) = job.as_ref() else {
                self.process.kill();
                return self.process.wait(Some(timeout)).is_some();
            };
            job.kill(timeout)
        }

        pub(super) fn tree_runs(&self) -> Option<bool> {
            super::lock(&self.job).as_ref()?.active().map(|n| n > 0)
        }

        pub(super) fn release(&self) {
            if let Some(job) = super::lock(&self.job).take() {
                job.release();
            }
        }
    }

    pub(super) fn running_processes() -> Result<Vec<RunningProcess>> {
        unix::running_processes()
    }

    pub(super) struct Spawned {
        pub pid: u32,
        pub handles: Handles,
        pub stdin: File,
        pub stdout: File,
        pub stderr: File,
    }

    pub(super) fn spawn(config: &PipeConfig) -> Result<Spawned> {
        let _lock = crate::spawn_lock();
        // Close-on-exec pipes; the spawn hands the child's ends over as 0, 1 and 2 only.
        let (child_in, our_in) = std::io::pipe()?;
        let (our_out, child_out) = std::io::pipe()?;
        let (our_err, child_err) = std::io::pipe()?;
        let leader = unix::spawn(&unix::Spawn {
            program: &config.program,
            args: &config.args,
            env: &config.env,
            cwd: &config.cwd,
            stdio: Stdio::Fds([child_in.as_fd(), child_out.as_fd(), child_err.as_fd()]),
            below_normal: config.below_normal,
        })?;
        // The child holds its own copies; ours must close so the pipes end with the child.
        drop((child_in, child_out, child_err));
        let reach =
            if config.silent_breakaway { Reach::Child } else { Reach::Session { breakaway_ok: config.breakaway_ok } };
        let job = config.job.then(|| Job::new(Arc::clone(&leader), reach));
        Ok(Spawned {
            pid: leader.pid(),
            handles: Handles { process: Process(leader), job: Mutex::new(job) },
            stdin: File::from(OwnedFd::from(our_in)),
            stdout: File::from(OwnedFd::from(our_out)),
            stderr: File::from(OwnedFd::from(our_err)),
        })
    }
}

#[cfg(not(any(windows, unix)))]
mod imp {
    use std::fs::File;
    use std::time::Duration;

    use super::{PipeConfig, RunningProcess};
    use crate::{PtyError, Result};

    pub(super) fn running_processes() -> Result<Vec<RunningProcess>> {
        Err(PtyError::Spawn("monolith-pty has no process list for this platform yet".into()))
    }

    pub(super) struct Handles;

    impl Handles {
        pub(super) fn wait(&self, _timeout: Option<Duration>) -> Option<u32> {
            None
        }
        pub(super) fn process_ids(&self) -> Result<Vec<u32>> {
            Err(PtyError::Spawn("monolith-pty has no process host for this platform yet".into()))
        }
        pub(super) fn terminate(&self) {}
        pub(super) fn end_tree(&self, _timeout: Duration) -> bool {
            false
        }
        pub(super) fn tree_runs(&self) -> Option<bool> {
            None
        }
        pub(super) fn release(&self) {}
    }

    pub(super) struct Spawned {
        pub pid: u32,
        pub handles: Handles,
        pub stdin: File,
        pub stdout: File,
        pub stderr: File,
    }

    pub(super) fn spawn(_config: &PipeConfig) -> Result<Spawned> {
        Err(PtyError::Spawn("monolith-pty has no process host for this platform yet".into()))
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use crate::PtyError;

    #[test]
    fn pipe_children_are_send_and_sync() {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<PipeChild>();
    }

    #[cfg(windows)]
    #[test]
    fn this_process_is_among_those_that_run() {
        let all = running_processes().unwrap();
        let me = all.iter().find(|p| p.pid == std::process::id()).unwrap();
        assert!(me.name.to_ascii_lowercase().ends_with(".exe") && me.parent != 0, "{me:?}");
    }

    #[test]
    fn invalid_configurations_are_refused_before_spawning() {
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("prog.exe");
        std::fs::write(&program, b"").unwrap();
        let mut c = PipeConfig::new(PathBuf::from("prog.exe"), vec![], vec![], dir.path().to_path_buf());
        assert!(matches!(PipeChild::spawn(&c), Err(PtyError::Config(_))));
        c.program = program;
        c.env = vec![("SECRET=hunter2".into(), "x".into())];
        let err = PipeChild::spawn(&c).unwrap_err().to_string();
        assert!(!err.contains("hunter2"), "{err}");
        c.env = vec![];
        c.cwd = dir.path().join("missing");
        assert!(matches!(PipeChild::spawn(&c), Err(PtyError::Config(_))));
    }
}
