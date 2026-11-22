//! Helpers for the dardanus-pty integration tests: the test child, the event recorder and the
//! bundled ConPTY files.

#![allow(dead_code)]

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use dardanus_pty::{ConptySource, EventSink, PtyConfig, PtyEvent, PtySession, StatusReport};

/// Generous: CI machines can be slow, and ConPTY startup takes a while on the first run.
pub const TIMEOUT: Duration = Duration::from_secs(30);

/// The test child, built by cargo with the tests (a [[bin]] target of this crate).
pub fn child_exe() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_pty-test-child"))
}

pub fn system_root() -> PathBuf {
    std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
}

/// The explicit child environment the tests use; nothing else is inherited.
pub fn base_env() -> Vec<(String, String)> {
    vec![
        ("SystemRoot".to_string(), system_root().to_string_lossy().into_owned()),
        ("DARDANUS_PTY_TEST".to_string(), "visible".to_string()),
    ]
}

/// A config for the test child in `cwd` with the given arguments.
pub fn child_config(source: &ConptySource, cwd: &Path, args: &[&str]) -> PtyConfig {
    PtyConfig::new(
        child_exe(),
        args.iter().map(|a| a.to_string()).collect(),
        base_env(),
        cwd.to_path_buf(),
        source.clone(),
    )
}

/// Collects the events of one session (the sink sends them over a channel).
pub struct Recorder {
    rx: Receiver<PtyEvent>,
    pub output: Vec<u8>,
    /// Every event except `Output`, in order.
    pub events: Vec<PtyEvent>,
    pub output_events: usize,
    /// The sink was dropped (the frames thread ended).
    pub disconnected: bool,
    /// Events received after `Exited` (must stay 0).
    pub after_exit: usize,
    searched: usize,
}

impl Recorder {
    pub fn new() -> (EventSink, Recorder) {
        let (tx, rx) = mpsc::channel();
        let sink: EventSink = Box::new(move |e| {
            let _ = tx.send(e);
        });
        let r = Recorder {
            rx,
            output: Vec::new(),
            events: Vec::new(),
            output_events: 0,
            disconnected: false,
            after_exit: 0,
            searched: 0,
        };
        (sink, r)
    }

    /// Receives one event; false on timeout or when the sink is gone.
    fn pump(&mut self, timeout: Duration) -> bool {
        match self.rx.recv_timeout(timeout) {
            Ok(e) => {
                if self.exit_code().is_some() {
                    self.after_exit += 1;
                }
                match e {
                    PtyEvent::Output(bytes) => {
                        self.output_events += 1;
                        self.output.extend_from_slice(&bytes);
                    }
                    other => self.events.push(other),
                }
                true
            }
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => {
                self.disconnected = true;
                false
            }
        }
    }

    /// Waits until `done(self)` holds; false on timeout or disconnect.
    pub fn wait_until(&mut self, timeout: Duration, mut done: impl FnMut(&mut Recorder) -> bool) -> bool {
        let deadline = Instant::now() + timeout;
        loop {
            if done(self) {
                return true;
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() || self.disconnected {
                return false;
            }
            self.pump(left.min(Duration::from_millis(50)));
        }
    }

    /// Waits until the output (from where the last search ended) contains `needle`.
    pub fn wait_for_output(&mut self, needle: &str) -> bool {
        let needle = needle.as_bytes().to_vec();
        self.wait_until(TIMEOUT, |r| {
            let start = r.searched.saturating_sub(needle.len());
            match find(&r.output[start..], &needle) {
                Some(at) => {
                    r.searched = start + at + needle.len();
                    true
                }
                None => {
                    r.searched = r.output.len();
                    false
                }
            }
        })
    }

    /// Waits until the frames thread ended (the sink was dropped).
    pub fn wait_disconnected(&mut self, timeout: Duration) -> bool {
        self.wait_until(timeout, |r| r.disconnected)
    }

    pub fn exit_code(&self) -> Option<Option<u32>> {
        self.events.iter().find_map(|e| match e {
            PtyEvent::Exited(code) => Some(*code),
            _ => None,
        })
    }

    pub fn exits(&self) -> usize {
        self.events.iter().filter(|e| matches!(e, PtyEvent::Exited(_))).count()
    }

    pub fn statuses(&self) -> Vec<&StatusReport> {
        self.events
            .iter()
            .filter_map(|e| match e {
                PtyEvent::Status(r) => Some(r),
                _ => None,
            })
            .collect()
    }

    pub fn titles(&self) -> Vec<&str> {
        self.events
            .iter()
            .filter_map(|e| match e {
                PtyEvent::Title(t) => Some(t.as_str()),
                _ => None,
            })
            .collect()
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.output).into_owned()
    }
}

pub fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// Spawns the test child and returns the session with its recorder.
pub fn spawn_child(source: &ConptySource, cwd: &Path, args: &[&str]) -> (PtySession, Recorder) {
    spawn_with(child_config(source, cwd, args))
}

pub fn spawn_with(config: PtyConfig) -> (PtySession, Recorder) {
    let (sink, recorder) = Recorder::new();
    let session = PtySession::spawn(config, sink).unwrap_or_else(|e| panic!("spawn failed: {e}"));
    (session, recorder)
}

/// Removes escape sequences (CSI, OSC, two- and three-byte escapes) from terminal output.
pub fn strip_escapes(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != 0x1b {
            out.push(bytes[i]);
            i += 1;
            continue;
        }
        i += 1;
        match bytes.get(i) {
            Some(b'[') => {
                i += 1;
                while i < bytes.len() && !(0x40..=0x7e).contains(&bytes[i]) {
                    i += 1;
                }
                i += 1;
            }
            Some(b']') => {
                i += 1;
                while i < bytes.len() {
                    if bytes[i] == 0x07 {
                        i += 1;
                        break;
                    }
                    if bytes[i] == 0x1b && bytes.get(i + 1) == Some(&b'\\') {
                        i += 2;
                        break;
                    }
                    i += 1;
                }
            }
            Some(b'(' | b')' | b'*' | b'+' | b'#' | b'%') => i += 2,
            Some(_) => i += 1,
            None => {}
        }
    }
    out
}

/// Handle to another process for liveness checks.
pub struct ProcessProbe(windows::Win32::Foundation::HANDLE);

impl ProcessProbe {
    pub fn open(pid: u32) -> ProcessProbe {
        use windows::Win32::System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
        };
        // SAFETY: a plain OpenProcess; the handle is closed in Drop.
        let h = unsafe {
            OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, false, pid)
        }
        .unwrap_or_else(|e| panic!("OpenProcess({pid}): {e}"));
        ProcessProbe(h)
    }

    /// Terminates the process (cleanup for processes outside any session job).
    pub fn kill(&self) {
        // SAFETY: a live handle with PROCESS_TERMINATE.
        unsafe {
            let _ = windows::Win32::System::Threading::TerminateProcess(self.0, 1);
        }
    }

    /// True when the process ended within `timeout`.
    pub fn ended_within(&self, timeout: Duration) -> bool {
        use windows::Win32::Foundation::WAIT_OBJECT_0;
        use windows::Win32::System::Threading::WaitForSingleObject;
        let ms = u32::try_from(timeout.as_millis()).unwrap_or(u32::MAX - 1);
        // SAFETY: a live handle owned by `self`.
        unsafe { WaitForSingleObject(self.0, ms) == WAIT_OBJECT_0 }
    }
}

impl Drop for ProcessProbe {
    fn drop(&mut self) {
        // SAFETY: the handle came from OpenProcess and is closed once.
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

// --- bundled ConPTY -----------------------------------------------------------------------

static BUNDLED: OnceLock<Result<PathBuf, String>> = OnceLock::new();

/// `conpty.dll` of the pinned, verified package, or `None` (with a SKIP line on stderr) when
/// it cannot be downloaded. A failed verification fails the test. Set
/// `DARDANUS_REQUIRE_BUNDLED_CONPTY=1` to fail instead of skipping (CI).
pub fn bundled_conpty() -> Option<PathBuf> {
    match BUNDLED.get_or_init(fetch_bundled) {
        Ok(dll) => Some(dll.clone()),
        Err(reason) => {
            if std::env::var_os("DARDANUS_REQUIRE_BUNDLED_CONPTY").is_some() {
                panic!("the bundled ConPTY is required but unavailable: {reason}");
            }
            eprintln!("SKIP bundled ConPTY test: {reason}");
            None
        }
    }
}

fn cache_root() -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("DARDANUS_CONPTY_CACHE") {
        return Ok(PathBuf::from(dir));
    }
    let local: OsString = std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA is not set")?;
    Ok(PathBuf::from(local).join("Dardanus-dev").join("cache").join("conpty"))
}

fn fetch_bundled() -> Result<PathBuf, String> {
    let root = cache_root()?;
    // The shared build helper (scripts/prepare-native.ps1 uses it too).
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("scripts").join("fetch-conpty.ps1");
    let powershell = system_root().join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut cmd = Command::new(&powershell);
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script)
        .arg("-CacheRoot")
        .arg(&root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let child = {
        let _lock = dardanus_pty::spawn_lock();
        cmd.spawn().map_err(|e| format!("cannot start {}: {e}", powershell.display()))?
    };
    let out = child.wait_with_output().map_err(|e| format!("fetch-conpty.ps1: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    match out.status.code() {
        Some(0) => stdout
            .lines()
            .filter_map(|l| l.trim().strip_prefix("CONPTY="))
            .next_back()
            .map(PathBuf::from)
            .ok_or_else(|| format!("fetch-conpty.ps1 printed no CONPTY= line: {stdout}")),
        Some(2) => Err(format!("the ConPTY package could not be downloaded (offline?): {}", stderr.trim())),
        code => panic!("fetch-conpty.ps1 failed ({code:?}): {}{}", stdout.trim(), stderr.trim()),
    }
}
