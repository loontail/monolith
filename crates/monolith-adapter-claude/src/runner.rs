//! Runs short CLI subcommands (`--version`, `auth status`, the library's `plugin …`) with an
//! explicit environment.
//!
//! The trait lets tests stub the CLI; [`SystemRunner`] is the real implementation:
//! `std::process::Command` with `env_clear` plus the given pairs, stdin from the null
//! device (or, for a request that carries [`Stdin`], those bytes and then end of file),
//! captured stdout and stderr, no console window, and a deadline. The spawn
//! itself is serialized with every other spawn in the app through
//! [`monolith_pty::spawn_lock`].

use std::fmt;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::locks::{CliGuard, HeldLock};

/// Captured output is cut at this many bytes per stream (the rest is drained and dropped).
pub const MAX_CAPTURE: usize = 1 << 20;

/// Bytes a command reads on stdin (plugin option values, which may be secrets, go
/// to the CLI this way and never on its command line). Never shown by `Debug` or logged;
/// the buffer is overwritten when the last clone is dropped.
#[derive(Clone)]
pub struct Stdin(std::sync::Arc<StdinBytes>);

struct StdinBytes(Vec<u8>);

impl Drop for StdinBytes {
    fn drop(&mut self) {
        self.0.fill(0);
        // Keeps the wipe from being optimized away (best effort).
        std::hint::black_box(&self.0);
    }
}

impl Stdin {
    pub fn new(bytes: Vec<u8>) -> Stdin {
        Stdin(std::sync::Arc::new(StdinBytes(bytes)))
    }

    pub fn bytes(&self) -> &[u8] {
        &self.0.0
    }
}

impl fmt::Debug for Stdin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "<{} bytes>", self.0.0.len())
    }
}

/// One CLI invocation. `env` is the complete child environment (nothing is inherited).
#[derive(Clone)]
pub struct RunRequest {
    /// Absolute path of the executable.
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
    pub timeout: Duration,
    /// Kill the process when the deadline passes. `false` lets it finish on its own
    /// (`claude auth status` takes part in token refresh and is never killed early).
    pub kill_on_timeout: bool,
    /// The profile's CLI lock: when the deadline passes and the process is not killed,
    /// the runner keeps the lock until the process exits ([`HeldLock::detach`]).
    pub hold: Option<HeldLock>,
    /// What the command reads on stdin, then end of file; `None`: the null device.
    pub stdin: Option<Stdin>,
}

impl fmt::Debug for RunRequest {
    /// Variable names only, never values.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let names: Vec<&str> = self.env.iter().map(|(k, _)| k.as_str()).collect();
        f.debug_struct("RunRequest")
            .field("program", &self.program)
            .field("args", &self.args)
            .field("env_names", &names)
            .field("cwd", &self.cwd)
            .field("timeout", &self.timeout)
            .field("kill_on_timeout", &self.kill_on_timeout)
            .field("hold", &self.hold.is_some())
            .field("stdin", &self.stdin)
            .finish()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunOutput {
    /// `None` when the process was ended by a signal or the code is unknown.
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum RunError {
    #[error("could not start {program}: {message}")]
    Spawn { program: String, message: String },
    #[error("no exit within {0:?}")]
    Timeout(Duration),
    #[error("io: {0}")]
    Io(String),
}

/// Runs a CLI command to completion. Implementations never use a shell.
pub trait CommandRunner: Send + Sync {
    fn run(&self, request: &RunRequest) -> Result<RunOutput, RunError>;
}

impl<T: CommandRunner + ?Sized> CommandRunner for &T {
    fn run(&self, request: &RunRequest) -> Result<RunOutput, RunError> {
        (**self).run(request)
    }
}

impl<T: CommandRunner + ?Sized> CommandRunner for std::sync::Arc<T> {
    fn run(&self, request: &RunRequest) -> Result<RunOutput, RunError> {
        (**self).run(request)
    }
}

/// The real runner (std::process).
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemRunner;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

impl CommandRunner for SystemRunner {
    fn run(&self, request: &RunRequest) -> Result<RunOutput, RunError> {
        let program = request.program.display().to_string();
        if !request.program.is_absolute() {
            return Err(RunError::Spawn { program, message: "the program path is not absolute".into() });
        }
        let mut cmd = Command::new(&request.program);
        cmd.args(&request.args)
            .env_clear()
            .envs(request.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .current_dir(&request.cwd)
            .stdin(if request.stdin.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = {
            let _guard = monolith_pty::spawn_lock();
            cmd.spawn().map_err(|e| RunError::Spawn { program: program.clone(), message: e.to_string() })?
        };
        if let (Some(input), Some(mut pipe)) = (request.stdin.clone(), child.stdin.take()) {
            // Written from its own thread (a large input must not block the deadline), then
            // closed: the command reads to the end of file.
            let _ = std::thread::Builder::new().name("cli-stdin".into()).spawn(move || {
                use std::io::Write;
                let _ = pipe.write_all(input.bytes());
                drop(pipe);
            });
        }
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let out_reader = std::thread::spawn(move || read_capped(stdout));
        let err_reader = std::thread::spawn(move || read_capped(stderr));

        let deadline = Instant::now() + request.timeout;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) if Instant::now() >= deadline => break None,
                Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                Err(e) => return Err(RunError::Io(e.to_string())),
            }
        };
        match status {
            Some(status) => {
                let stdout = out_reader.join().unwrap_or_default();
                let stderr = err_reader.join().unwrap_or_default();
                Ok(RunOutput { exit_code: status.code(), stdout, stderr })
            }
            None => {
                if request.kill_on_timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out_reader.join();
                    let _ = err_reader.join();
                } else if let Some(guard) = request.hold.as_ref().and_then(HeldLock::detach) {
                    // The child keeps running; the profile's CLI lock stays held until it
                    // exits (review finding 8), so nothing else of the profile overlaps it.
                    let spawned = std::thread::Builder::new().name("cli-waiter".into()).spawn(move || {
                        let _ = child.wait();
                        let _ = out_reader.join();
                        let _ = err_reader.join();
                        drop(guard);
                    });
                    if let Err(e) = spawned {
                        tracing::warn!(error = %e, "cannot start the CLI waiter; the lock stays held");
                    }
                }
                // Otherwise the child keeps running and exits on its own; dropping the
                // handle does not kill it, and the reader threads end with its pipes.
                Err(RunError::Timeout(request.timeout))
            }
        }
    }
}

fn read_capped<R: Read>(stream: Option<R>) -> String {
    let Some(mut stream) = stream else {
        return String::new();
    };
    let mut kept = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = MAX_CAPTURE.saturating_sub(kept.len());
                kept.extend_from_slice(&buf[..n.min(room)]);
            }
        }
    }
    String::from_utf8_lossy(&kept).into_owned()
}

/// A scripted runner for tests: answers requests in order from a list of results and
/// records every request it saw.
#[derive(Default)]
pub struct ScriptedRunner {
    responses: std::sync::Mutex<std::collections::VecDeque<Result<RunOutput, RunError>>>,
    seen: std::sync::Mutex<Vec<RunRequest>>,
    /// Locks of scripted timeouts: the "process" still runs until [`Self::finish_held`].
    held: std::sync::Mutex<Vec<CliGuard>>,
}

impl ScriptedRunner {
    pub fn new(responses: Vec<Result<RunOutput, RunError>>) -> ScriptedRunner {
        ScriptedRunner {
            responses: std::sync::Mutex::new(responses.into()),
            seen: std::sync::Mutex::new(Vec::new()),
            held: std::sync::Mutex::new(Vec::new()),
        }
    }

    /// A successful run with this stdout and exit code.
    pub fn ok(stdout: &str, exit_code: i32) -> Result<RunOutput, RunError> {
        Ok(RunOutput { exit_code: Some(exit_code), stdout: stdout.to_string(), stderr: String::new() })
    }

    pub fn requests(&self) -> Vec<RunRequest> {
        self.seen.lock().map(|s| s.clone()).unwrap_or_default()
    }

    /// The scripted timed-out commands "exit": their CLI locks are released.
    pub fn finish_held(&self) {
        if let Ok(mut held) = self.held.lock() {
            held.clear();
        }
    }
}

impl CommandRunner for ScriptedRunner {
    fn run(&self, request: &RunRequest) -> Result<RunOutput, RunError> {
        if let Ok(mut seen) = self.seen.lock() {
            seen.push(request.clone());
        }
        let result = self.responses.lock().ok().and_then(|mut r| r.pop_front()).unwrap_or_else(|| {
            Err(RunError::Spawn {
                program: request.program.display().to_string(),
                message: "no scripted response".into(),
            })
        });
        if matches!(result, Err(RunError::Timeout(_)))
            && !request.kill_on_timeout
            && let Some(guard) = request.hold.as_ref().and_then(HeldLock::detach)
            && let Ok(mut held) = self.held.lock()
        {
            held.push(guard);
        }
        result
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn debug_shows_names_not_values() {
        let r = RunRequest {
            program: PathBuf::from(r"C:\x\claude.exe"),
            args: vec!["--version".into()],
            env: vec![("MONOLITH_BRIDGE_TOKEN".into(), "s3cr3t-value".into())],
            cwd: PathBuf::from(r"C:\x"),
            timeout: Duration::from_secs(1),
            kill_on_timeout: true,
            hold: None,
            stdin: None,
        };
        let text = format!("{r:?}");
        assert!(text.contains("MONOLITH_BRIDGE_TOKEN"));
        assert!(!text.contains("s3cr3t-value"));
    }

    #[test]
    fn relative_programs_are_refused() {
        let r = RunRequest {
            program: PathBuf::from("claude.exe"),
            args: vec![],
            env: vec![],
            cwd: std::env::temp_dir(),
            timeout: Duration::from_secs(1),
            kill_on_timeout: true,
            hold: None,
            stdin: None,
        };
        assert!(matches!(SystemRunner.run(&r), Err(RunError::Spawn { .. })));
    }

    #[cfg(windows)]
    #[test]
    fn system_runner_captures_output_with_an_explicit_environment() {
        // cmd.exe is a stand-in for any console program; it is never claude.
        let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let cmd = PathBuf::from(&system_root).join("System32").join("cmd.exe");
        let r = RunRequest {
            program: cmd,
            args: vec!["/d".into(), "/c".into(), "echo %ONLY_VAR%".into()],
            env: vec![("ONLY_VAR".into(), "visible".into()), ("SystemRoot".into(), system_root)],
            cwd: std::env::temp_dir(),
            timeout: Duration::from_secs(20),
            kill_on_timeout: true,
            hold: None,
            stdin: None,
        };
        let out = SystemRunner.run(&r).unwrap();
        assert_eq!(out.exit_code, Some(0));
        assert_eq!(out.stdout.trim(), "visible");
    }

    /// Stdin bytes reach the command and its end of file; `Debug` shows a count only.
    #[cfg(windows)]
    #[test]
    fn system_runner_writes_stdin_then_closes_it() {
        let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        // findstr.exe is a stand-in for a command that reads stdin to its end; never claude.
        let r = RunRequest {
            program: PathBuf::from(&system_root).join("System32").join("findstr.exe"),
            args: vec!["keep".into()],
            env: vec![("SystemRoot".into(), system_root)],
            cwd: std::env::temp_dir(),
            timeout: Duration::from_secs(20),
            kill_on_timeout: true,
            hold: None,
            stdin: Some(Stdin::new(b"keep this line\r\ndrop s3cr3t-stdin\r\n".to_vec())),
        };
        assert!(!format!("{r:?}").contains("s3cr3t-stdin"), "{r:?}");
        assert!(format!("{r:?}").contains("bytes>"));
        let out = SystemRunner.run(&r).unwrap();
        assert_eq!(out.exit_code, Some(0));
        assert_eq!(out.stdout.trim(), "keep this line");
    }

    /// `/bin/sh -c <script>` with exactly `env`: a stand-in for any program; never claude.
    #[cfg(unix)]
    fn sh(script: &str, env: &[(&str, &str)]) -> RunRequest {
        RunRequest {
            program: PathBuf::from("/bin/sh"),
            args: vec!["-c".into(), script.into()],
            env: env.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect(),
            cwd: std::env::temp_dir(),
            timeout: Duration::from_secs(20),
            kill_on_timeout: true,
            hold: None,
            stdin: None,
        }
    }

    /// Only the given variables reach the program: nothing of this process's environment.
    #[cfg(unix)]
    #[test]
    fn system_runner_captures_output_with_an_explicit_environment_on_unix() {
        // Cargo sets CARGO_PKG_NAME for this test process; the shell sets neither name itself.
        assert!(std::env::var_os("CARGO_PKG_NAME").is_some());
        let script = r#"printf '%s|%s|%s' "$ONLY_VAR" "${HOME-unset}" "${CARGO_PKG_NAME-unset}""#;
        let out = SystemRunner.run(&sh(script, &[("ONLY_VAR", "visible")])).unwrap();
        assert_eq!(out.exit_code, Some(0));
        assert_eq!(out.stdout, "visible|unset|unset");
        let failed = SystemRunner.run(&sh("echo oops >&2; exit 3", &[])).unwrap();
        assert_eq!((failed.exit_code, failed.stderr.trim()), (Some(3), "oops"));
    }

    /// Stdin bytes reach the command and its end of file; `Debug` shows a count only.
    #[cfg(unix)]
    #[test]
    fn system_runner_writes_stdin_then_closes_it_on_unix() {
        let mut r =
            sh(r#"while IFS= read -r line; do case "$line" in *keep*) printf '%s\n' "$line";; esac; done"#, &[]);
        r.stdin = Some(Stdin::new(b"keep this line\ndrop s3cr3t-stdin\n".to_vec()));
        assert!(!format!("{r:?}").contains("s3cr3t-stdin"), "{r:?}");
        let out = SystemRunner.run(&r).unwrap();
        assert_eq!(out.exit_code, Some(0));
        assert_eq!(out.stdout, "keep this line\n");
    }

    /// A deadline that passes kills the command when asked to.
    #[cfg(unix)]
    #[test]
    fn a_command_past_its_deadline_is_killed_on_unix() {
        let mut r = sh("sleep 30", &[("PATH", "/usr/bin:/bin")]);
        r.timeout = Duration::from_millis(200);
        let started = Instant::now();
        assert!(matches!(SystemRunner.run(&r), Err(RunError::Timeout(_))));
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    /// Review finding 8: a command that outlives its wait (not killed) keeps the profile's
    /// CLI lock until the process exits.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_timed_out_command_keeps_the_cli_lock_until_it_exits() {
        use crate::locks::{CliHold, CliLocks};
        use monolith_core::ProfileId;
        let locks = std::sync::Arc::new(CliLocks::default());
        let p = ProfileId::new("ab12cd34");
        let hold = CliHold::new(locks.lock(&p, Duration::from_secs(5)).await.unwrap());
        // A command taking about 2 s is a stand-in for a slow `auth status`; never claude.
        #[cfg(windows)]
        let (program, args, env) = {
            let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
            let program = PathBuf::from(&system_root).join("System32").join("PING.EXE");
            (program, vec!["-n".into(), "3".into(), "127.0.0.1".into()], vec![("SystemRoot".into(), system_root)])
        };
        #[cfg(unix)]
        let (program, args, env) = (
            PathBuf::from("/bin/sh"),
            vec!["-c".into(), "sleep 2".into()],
            vec![("PATH".into(), "/usr/bin:/bin".into())],
        );
        let r = RunRequest {
            program,
            args,
            env,
            cwd: std::env::temp_dir(),
            timeout: Duration::from_millis(200),
            kill_on_timeout: false,
            hold: Some(hold.handle()),
            stdin: None,
        };
        let result = tokio::task::spawn_blocking(move || SystemRunner.run(&r)).await.unwrap();
        assert!(matches!(result, Err(RunError::Timeout(_))), "{result:?}");
        drop(hold);
        assert!(locks.still_running(&p), "the lock stays with the running command");
        assert!(locks.lock(&p, Duration::from_secs(5)).await.is_err());
        let deadline = Instant::now() + Duration::from_secs(20);
        while locks.still_running(&p) {
            assert!(Instant::now() < deadline, "the waiter never released the lock");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(locks.lock(&p, Duration::from_secs(1)).await.is_ok());
    }

    #[test]
    fn scripted_runner_replays_in_order() {
        let runner = ScriptedRunner::new(vec![ScriptedRunner::ok("a", 0), ScriptedRunner::ok("b", 1)]);
        let r = RunRequest {
            program: PathBuf::from(r"C:\x\claude.exe"),
            args: vec![],
            env: vec![],
            cwd: PathBuf::from(r"C:\x"),
            timeout: Duration::from_secs(1),
            kill_on_timeout: true,
            hold: None,
            stdin: None,
        };
        assert_eq!(runner.run(&r).unwrap().stdout, "a");
        assert_eq!(runner.run(&r).unwrap().exit_code, Some(1));
        assert!(runner.run(&r).is_err());
        assert_eq!(runner.requests().len(), 3);
    }
}
