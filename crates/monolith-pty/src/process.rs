//! A child process on anonymous pipes (stdin, stdout, stderr), for hosts that speak a
//! line protocol instead of a terminal: the structured transport's `claude -p
//! --input-format stream-json --output-format stream-json` (ADR 0008,
//! docs/design/chat-structured.md §1) and the no-console sign-in.
//!
//! The same rules as the pseudo-console host (brief §6.5, Appendix B; ADR 0002):
//!
//! - the program is started by absolute path through `lpApplicationName` (no PATH or
//!   current-directory search, no `.cmd`/`.ps1` shim, B2 SDK-83);
//! - the environment is the complete, explicit block of [`PipeConfig::env`]: nothing is
//!   inherited from this process;
//! - the child joins a kill-on-close Job Object atomically at creation
//!   (`PROC_THREAD_ATTRIBUTE_JOB_LIST`), so every CreateProcess descendant is in the job
//!   (unless [`PipeConfig::silent_breakaway`], the sign-in's browser, BT-11);
//! - only the three pipe ends are inherited (`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`), and the
//!   spawn holds [`crate::spawn_lock`] like every other spawn of the app;
//! - `CREATE_NO_WINDOW`: no console window ever appears.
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
    /// Absolute path; started through lpApplicationName (no search).
    pub program: PathBuf,
    pub args: Vec<String>,
    /// The complete child environment (nothing is inherited).
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
    /// Kill-on-close Job Object (default true).
    pub job: bool,
    /// Allow CREATE_BREAKAWAY_FROM_JOB children (off by default).
    pub breakaway_ok: bool,
    /// Children of the child are created outside the job (`SILENT_BREAKAWAY_OK`; off by
    /// default). Only for the no-console sign-in: the browser `claude auth login` starts
    /// must outlive it, also on Cancel (BT-11). Ending the job then ends the child only.
    pub silent_breakaway: bool,
}

impl PipeConfig {
    pub fn new(program: PathBuf, args: Vec<String>, env: Vec<(String, String)>, cwd: PathBuf) -> PipeConfig {
        PipeConfig { program, args, env, cwd, job: true, breakaway_ok: false, silent_breakaway: false }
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
        tracing::info!(pid = spawned.pid, job = config.job, "process: spawned on pipes");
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
    use std::time::Duration;

    use windows::Win32::Foundation::{HANDLE, HANDLE_FLAG_INHERIT, HANDLE_FLAGS, SetHandleInformation};
    use windows::Win32::System::Pipes::CreatePipe;
    use windows::Win32::System::Threading::{
        CREATE_NO_WINDOW, CREATE_UNICODE_ENVIRONMENT, CreateProcessW, EXTENDED_STARTUPINFO_PRESENT,
        PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROC_THREAD_ATTRIBUTE_JOB_LIST, PROCESS_INFORMATION, STARTF_USESTDHANDLES,
        STARTUPINFOEXW,
    };
    use windows::core::{PCWSTR, PWSTR};

    use super::PipeConfig;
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
        let mut cmdline = command_line(&config.program, &config.args)?;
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
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW,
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

#[cfg(not(windows))]
mod imp {
    use std::fs::File;
    use std::time::Duration;

    use super::PipeConfig;
    use crate::{PtyError, Result};

    pub(super) struct Handles;

    impl Handles {
        pub(super) fn wait(&self, _timeout: Option<Duration>) -> Option<u32> {
            None
        }
        pub(super) fn process_ids(&self) -> Result<Vec<u32>> {
            Err(PtyError::Spawn("monolith-pty has no process host for this platform yet".into()))
        }
        pub(super) fn terminate(&self) {}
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
