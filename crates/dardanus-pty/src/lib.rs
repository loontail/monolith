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

use std::path::PathBuf;
use std::time::Duration;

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
    _private: (),
}

impl PtySession {
    pub fn spawn(config: PtyConfig, sink: EventSink) -> Result<PtySession> {
        let _ = (config, sink);
        Err(PtyError::Spawn("dardanus-pty: implemented in Phase 2".into()))
    }

    pub fn pid(&self) -> u32 {
        0
    }

    /// Bytes caused by a user action, or protocol replies from the terminal emulator.
    pub fn write(&self, bytes: &[u8]) -> Result<()> {
        let _ = bytes;
        Err(PtyError::Closed)
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        let _ = (cols, rows);
        Err(PtyError::Closed)
    }

    /// Closes the pseudo console; the console host then ends the session.
    pub fn close(&self) {}

    /// Waits up to `timeout` for the child; returns its exit code if it exited.
    pub fn wait(&self, timeout: Duration) -> Option<u32> {
        let _ = timeout;
        None
    }
}

/// The process-wide lock every spawn in the app takes (conpty.dll creates the console host
/// with inheritable handle duplicates; ADR 0002 requirement 7).
pub fn spawn_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}
