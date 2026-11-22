//! dardanus-pty: the ConPTY host (ADR 0002, docs/research/s1-conpty-2026-11-22.md).
//!
//! CONTRACT (owned by the lead; bodies implemented in Phase 2):
//! - `PtySession::spawn` starts an absolute program with an explicit environment block
//!   in a pseudo console from the bundled conpty.dll (absolute path; OpenConsole.exe must
//!   exist) or the inbox one, inside a kill-on-close Job Object joined at creation.
//! - A reader thread parses the output in Rust before it reaches the UI: OSC 0/1/2
//!   titles, BEL, OSC 7501 reports (Program Status Protocol rev 0.4) and the OSC 7501
//!   capability probe. The probe is answered here with the fixed capability reply and is
//!   removed from the forwarded bytes (ADR 0003 T7: protocol replies only, never content).
//!   Other queries (DA1, DSR, OSC 10/11) are forwarded for the terminal emulator to answer.
//! - Output is coalesced into frames of at least `frame_interval` (default 16 ms) or
//!   `max_frame_bytes`, then delivered through the callback (brief 6.2).
//! - A watcher closes the pseudo console when the child exits (ConPTY keeps the output
//!   pipe open until then) and reports `PtyEvent::Exited`.
//! - Spawns are serialized with every other process spawn through `spawn_lock()`.
//!
//! Implementation notes:
//! - Threads, buffers and event order: see `session.rs`. In short, a reader thread filters
//!   and answers the probe, a writer thread performs every input write, a frames thread owns
//!   the sink, an exit thread closes the console; `Exited` is the last event, sent exactly
//!   once, after which the sink is dropped.
//! - The probe is always removed from the output; it is answered only when
//!   `answer_osc7501` is set (at most a burst of 8, then 8 per second). `StatusProbe` is
//!   reported either way.
//! - Within one frame, titles collapse to the latest and `Bell`/`StatusProbe` to one each.
//! - Win32 details and the Job Object's real boundary: see `conpty.rs`.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

mod frames;
#[cfg_attr(windows, path = "conpty.rs")]
#[cfg_attr(not(windows), path = "unsupported.rs")]
mod host;
mod osc7501;
pub mod process;
pub mod replay;
mod session;
mod vt;
#[cfg(windows)]
mod win;

/// The fixed reply written to the child when it sends the OSC 7501 capability probe.
pub use osc7501::PROBE_REPLY as OSC7501_PROBE_REPLY;

#[derive(Debug, thiserror::Error)]
pub enum PtyError {
    #[error("invalid configuration: {0}")]
    Config(String),
    #[error("ConPTY: {0}")]
    Conpty(String),
    #[error("spawn failed: {0}")]
    Spawn(String),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
    #[error("the pseudo console is closed")]
    Closed,
}

pub type Result<T> = std::result::Result<T, PtyError>;

/// Which ConPTY implementation hosts the session.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ConptySource {
    /// `conpty.dll` at this absolute path; `OpenConsole.exe` next to it or in `<arch>\`.
    Bundled(PathBuf),
    /// kernel32 + conhost.exe (fallback only: drops the OSC 7501 reply, S1).
    Inbox,
}

impl ConptySource {
    /// Additive: the shipped layout, `conpty.dll` next to the running executable with
    /// `x64\OpenConsole.exe` and `arm64\OpenConsole.exe` below it (README.md). Spawning
    /// still checks that both files exist.
    pub fn beside_current_exe() -> Result<ConptySource> {
        let exe = std::env::current_exe()?;
        let dir = exe.parent().ok_or_else(|| PtyError::Conpty(format!("{} has no folder", exe.display())))?;
        Ok(ConptySource::Bundled(dir.join("conpty.dll")))
    }
}

#[derive(Clone, Debug)]
pub struct PtyConfig {
    /// Absolute path; started through lpApplicationName (no search).
    pub program: PathBuf,
    pub args: Vec<String>,
    /// The complete child environment (nothing is inherited).
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
    pub cols: u16,
    pub rows: u16,
    pub conpty: ConptySource,
    /// Kill-on-close Job Object (default true).
    pub job: bool,
    /// Allow CREATE_BREAKAWAY_FROM_JOB children (the CLI supervisor, S9).
    pub breakaway_ok: bool,
    pub frame_interval: Duration,
    pub max_frame_bytes: usize,
    /// Answer the OSC 7501 capability probe (off when integrations are off).
    pub answer_osc7501: bool,
    /// Parse the output for titles, BEL and OSC 7501 (default). Off: the bytes pass
    /// through untouched and only `Output` and `Exited` are reported (the sign-in
    /// terminal, whose output is never parsed, brief §3.2).
    pub parse_output: bool,
}

impl PtyConfig {
    pub fn new(
        program: PathBuf,
        args: Vec<String>,
        env: Vec<(String, String)>,
        cwd: PathBuf,
        conpty: ConptySource,
    ) -> Self {
        PtyConfig {
            program,
            args,
            env,
            cwd,
            cols: 120,
            rows: 30,
            conpty,
            job: true,
            breakaway_ok: false,
            frame_interval: Duration::from_millis(16),
            max_frame_bytes: 1 << 20,
            answer_osc7501: true,
            parse_output: true,
        }
    }
}

/// A parsed OSC 7501 report: `key=value` pairs separated by `:` (spec rev 0.4).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StatusReport {
    pub pairs: Vec<(String, String)>,
}

impl StatusReport {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.pairs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PtyEvent {
    /// A coalesced chunk of terminal output for the emulator (raw bytes; never persisted).
    Output(Vec<u8>),
    Title(String),
    Bell,
    Status(StatusReport),
    /// The child asked for OSC 7501 support (and was answered when configured).
    StatusProbe,
    Exited(Option<u32>),
}

/// Receives events on the reader/coalescer thread; must not block for long.
pub type EventSink = Box<dyn FnMut(PtyEvent) + Send + 'static>;

/// A running pseudo-console session.
pub struct PtySession {
    pid: u32,
    host: String,
    shared: Arc<session::Shared>,
    /// Owned only here: dropping the session kills the tree even while threads still run.
    job: Mutex<Option<host::Job>>,
}

impl PtySession {
    pub fn spawn(config: PtyConfig, sink: EventSink) -> Result<PtySession> {
        validate(&config)?;
        let host::Spawned { console, input, output, process, pid, job, host } = host::spawn(&config)?;
        tracing::info!(pid, cols = config.cols, rows = config.rows, job = job.is_some(), %host, "pty: spawned");
        let (shared, input) = session::Shared::new(pid, console, input, process, &config);
        let shared = Arc::new(shared);
        let session = PtySession { pid, host, shared: Arc::clone(&shared), job: Mutex::new(job) };
        // On error `session` drops here: console closed, job killed.
        session::start(&shared, input, output, &config, sink)?;
        Ok(session)
    }

    pub fn pid(&self) -> u32 {
        self.pid
    }

    /// Bytes caused by a user action, or protocol replies from the terminal emulator.
    pub fn write(&self, bytes: &[u8]) -> Result<()> {
        self.shared.write(bytes)
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        check_size(cols, rows)?;
        self.shared.resize(cols, rows)
    }

    /// Closes the pseudo console; the console host then ends the session.
    pub fn close(&self) {
        self.shared.close();
    }

    /// Waits up to `timeout` for the child; returns its exit code if it exited.
    pub fn wait(&self, timeout: Duration) -> Option<u32> {
        self.shared.process.wait(Some(timeout))
    }

    /// Additive: which ConPTY and console host serve this session, e.g.
    /// `bundled <dir>\conpty.dll (host <dir>\x64\OpenConsole.exe)` (for logs and Settings).
    pub fn console_host(&self) -> &str {
        &self.host
    }

    /// Additive: whether the output pipe reached its end (the reader thread has finished).
    pub fn output_closed(&self) -> bool {
        self.shared.output_closed()
    }
}

impl Drop for PtySession {
    /// Closes the console, then the job (which kills the remaining tree). Does not wait for
    /// the threads, so it may run inside the sink; `Exited` still arrives afterwards.
    fn drop(&mut self) {
        self.shared.close();
        let job = session::lock(&self.job).take();
        drop(job);
    }
}

/// The process-wide lock every spawn in the app takes (conpty.dll creates the console host
/// with inheritable handle duplicates; ADR 0002 requirement 7).
///
/// `PtySession::spawn` takes it itself; do not hold it while calling `spawn` (the lock is not
/// re-entrant).
pub fn spawn_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn check_size(cols: u16, rows: u16) -> Result<()> {
    let max = i16::MAX.unsigned_abs();
    if cols == 0 || rows == 0 || cols > max || rows > max {
        return Err(PtyError::Config(format!("terminal size must be 1..={max} columns and rows, got {cols}x{rows}")));
    }
    Ok(())
}

fn validate(config: &PtyConfig) -> Result<()> {
    validate_process(&config.program, &config.args, &config.env, &config.cwd)?;
    check_size(config.cols, config.rows)?;
    if config.max_frame_bytes == 0 {
        return Err(PtyError::Config("max_frame_bytes must be at least 1".into()));
    }
    if let ConptySource::Bundled(dll) = &config.conpty
        && !dll.is_absolute()
    {
        return Err(PtyError::Config(format!("conpty.dll path must be absolute: {}", dll.display())));
    }
    Ok(())
}

/// The checks every spawn shares (pseudo console and pipes): an existing absolute
/// program and working folder, no NUL in arguments, environment names that are non-empty,
/// without `=` or NUL and unique (case-insensitively), values without NUL.
pub(crate) fn validate_process(
    program: &std::path::Path,
    args: &[String],
    env: &[(String, String)],
    cwd: &std::path::Path,
) -> Result<()> {
    if !program.is_absolute() {
        return Err(PtyError::Config(format!("program must be an absolute path: {}", program.display())));
    }
    if !program.is_file() {
        return Err(PtyError::Config(format!("program not found: {}", program.display())));
    }
    if !cwd.is_absolute() || !cwd.is_dir() {
        return Err(PtyError::Config(format!(
            "working directory must be an existing absolute folder: {}",
            cwd.display()
        )));
    }
    if args.iter().any(|a| a.contains(' ')) {
        return Err(PtyError::Config("an argument contains a NUL character".into()));
    }
    // Error messages name entries by position only: a malformed entry may hold a value.
    let mut names: Vec<String> = Vec::with_capacity(env.len());
    for (i, (name, value)) in env.iter().enumerate() {
        if name.is_empty() || name.contains(['=', ' ']) {
            return Err(PtyError::Config(format!("environment entry {i}: the name is empty or contains '=' or NUL")));
        }
        if value.contains(' ') {
            return Err(PtyError::Config(format!("environment entry {i} ({name}): the value contains NUL")));
        }
        let upper = name.to_ascii_uppercase();
        if names.contains(&upper) {
            return Err(PtyError::Config(format!("environment entry {i} ({name}): duplicate name")));
        }
        names.push(upper);
    }
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn config(dir: &std::path::Path) -> PtyConfig {
        let program = dir.join("prog.exe");
        std::fs::write(&program, b"").unwrap();
        PtyConfig::new(program, vec![], vec![("A".into(), "1".into())], dir.to_path_buf(), ConptySource::Inbox)
    }

    fn config_error(c: &PtyConfig) -> String {
        match validate(c) {
            Err(PtyError::Config(m)) => m,
            other => panic!("expected a config error, got {other:?}"),
        }
    }

    #[test]
    fn valid_config_passes() {
        let dir = tempfile::tempdir().unwrap();
        validate(&config(dir.path())).unwrap();
    }

    #[test]
    fn program_and_cwd_must_be_absolute_and_exist() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = config(dir.path());
        c.program = PathBuf::from("prog.exe");
        assert!(config_error(&c).contains("absolute"));
        c.program = dir.path().join("missing.exe");
        assert!(config_error(&c).contains("not found"));
        let mut c = config(dir.path());
        c.cwd = PathBuf::from("relative");
        assert!(config_error(&c).contains("working directory"));
        c.cwd = dir.path().join("missing");
        assert!(config_error(&c).contains("working directory"));
    }

    #[test]
    fn sizes_must_fit_a_coord() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = config(dir.path());
        for (cols, rows) in [(0, 30), (80, 0), (40_000, 30), (80, 40_000)] {
            c.cols = cols;
            c.rows = rows;
            assert!(config_error(&c).contains("terminal size"), "{cols}x{rows}");
        }
        c.cols = 32_767;
        c.rows = 1;
        validate(&c).unwrap();
    }

    #[test]
    fn environment_entries_are_checked_without_echoing_values() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = config(dir.path());
        c.env = vec![("SECRET=hunter2".into(), "x".into())];
        let m = config_error(&c);
        assert!(!m.contains("hunter2"), "{m}");
        c.env = vec![(String::new(), "x".into())];
        config_error(&c);
        c.env = vec![("=C:".into(), "C:\\".into())];
        config_error(&c);
        c.env = vec![("A".into(), "hunter2\0tail".into())];
        let m = config_error(&c);
        assert!(!m.contains("hunter2") && !m.contains("tail"), "{m}");
        c.env = vec![("Path".into(), "a".into()), ("PATH".into(), "b".into())];
        assert!(config_error(&c).contains("duplicate"));
        c.env = vec![];
        validate(&c).unwrap();
    }

    #[test]
    fn other_fields_are_checked() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = config(dir.path());
        c.args = vec!["a\0b".into()];
        config_error(&c);
        let mut c = config(dir.path());
        c.max_frame_bytes = 0;
        config_error(&c);
        let mut c = config(dir.path());
        c.conpty = ConptySource::Bundled(PathBuf::from("conpty.dll"));
        config_error(&c);
    }

    #[test]
    fn session_is_send_and_sync() {
        fn assert_send_sync<T: Send + Sync>() {}
        assert_send_sync::<PtySession>();
    }
}
