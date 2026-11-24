//! Tracing setup (brief 9.5, 12.7): stdout in debug builds and a daily file in
//! `<DARDANUS_HOME>\logs\`, both through `dardanus_core::redact`, filtered by RUST_LOG,
//! with retention and size caps.
//!
//! ANSI colours stay off everywhere: escape codes between a field name and its value
//! (`token` ESC `=` ESC value) would hide the pattern from the redactor.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use tracing_appender::non_blocking::{NonBlockingBuilder, WorkerGuard};
use tracing_appender::rolling::{Builder as RollingBuilder, Rotation};
use tracing_subscriber::EnvFilter;
use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

const FILE_PREFIX: &str = "dardanus";
const FILE_SUFFIX: &str = "log";
/// Log files older than this are deleted at startup.
pub const MAX_AGE: Duration = Duration::from_secs(14 * 24 * 60 * 60);
/// Total size of the log folder after the startup prune.
pub const MAX_TOTAL_BYTES: u64 = 50 * 1024 * 1024;
/// What one run may append to the log file before file logging stops.
pub const RUN_BUDGET_BYTES: u64 = 20 * 1024 * 1024;
/// Longer lines are cut (after redaction).
pub const MAX_LINE_BYTES: usize = 16 * 1024;

const BUDGET_NOTICE: &[u8] = b"dardanus: log size cap for this run reached; file logging stopped\n";
const TRUNCATED: &str = " [truncated]\n";

/// Keeps the file writer alive; dropping it flushes pending lines.
pub struct LogGuard {
    _file: Option<WorkerGuard>,
}

/// Starts tracing. Problems with the log folder are reported, not fatal: the app then
/// logs to stdout only (debug builds).
pub fn init(logs_dir: &Path) -> (LogGuard, Option<String>) {
    let mut problem = None;
    match prune(logs_dir, SystemTime::now(), MAX_AGE, MAX_TOTAL_BYTES) {
        Ok(_) => {}
        Err(e) => problem = Some(format!("log retention failed: {e}")),
    }

    let (file_layer, file_guard) = match RollingBuilder::new()
        .rotation(Rotation::DAILY)
        .filename_prefix(FILE_PREFIX)
        .filename_suffix(FILE_SUFFIX)
        .max_log_files(14)
        .build(logs_dir)
    {
        Ok(appender) => {
            let (writer, guard) = NonBlockingBuilder::default().lossy(true).finish(appender);
            let writer = Redacting::new(writer).with_budget(RUN_BUDGET_BYTES);
            let layer = tracing_subscriber::fmt::layer().with_ansi(false).with_writer(writer);
            (Some(layer), Some(guard))
        }
        Err(e) => {
            problem = Some(format!("cannot open the log file: {e}"));
            (None, None)
        }
    };

    let stdout_layer = cfg!(debug_assertions)
        .then(|| tracing_subscriber::fmt::layer().with_ansi(false).with_writer(Redacting::new(io::stdout)));

    let mut filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(default_filter()));
    // After RUST_LOG, so it cannot turn them back on: libraries under the workspace service
    // log file paths at debug and trace level (brief 9.5).
    for directive in dardanus_workspace::LOG_DIRECTIVES {
        if let Ok(d) = directive.parse() {
            filter = filter.add_directive(d);
        }
    }
    let installed = tracing_subscriber::registry().with(filter).with(file_layer).with(stdout_layer).try_init();
    if let Err(e) = installed {
        problem = Some(format!("tracing already initialized: {e}"));
    }

    // Panic messages go through the same redacting writers instead of raw stderr.
    std::panic::set_hook(Box::new(|info| {
        // A preview reader's panic message may quote the file (brief 9.5): its place only.
        if dardanus_workspace::reading_a_preview() {
            let at = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
            tracing::warn!(target: "panic", at, "a preview reader gave up on a file");
            return;
        }
        tracing::error!(target: "panic", "{info}");
    }));

    (LogGuard { _file: file_guard }, problem)
}

fn default_filter() -> &'static str {
    if cfg!(debug_assertions) { "info,dardanus_desktop_lib=debug" } else { "info" }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct PruneReport {
    pub deleted: usize,
    pub kept_bytes: u64,
}

/// Deletes Dardanus log files older than `max_age`, then the oldest ones until the rest
/// fit in `max_total` bytes. Other files in the folder are never touched.
pub fn prune(dir: &Path, now: SystemTime, max_age: Duration, max_total: u64) -> io::Result<PruneReport> {
    let mut files: Vec<(PathBuf, SystemTime, u64)> = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !(name.starts_with(&format!("{FILE_PREFIX}.")) && name.ends_with(&format!(".{FILE_SUFFIX}"))) {
            continue;
        }
        let meta = entry.metadata()?;
        if !meta.is_file() {
            continue;
        }
        files.push((entry.path(), meta.modified().unwrap_or(now), meta.len()));
    }
    files.sort_by_key(|(_, modified, _)| *modified);

    let mut report = PruneReport::default();
    let mut kept = Vec::new();
    for (path, modified, len) in files {
        let age = now.duration_since(modified).unwrap_or_default();
        if age > max_age {
            remove_log(&path, &mut report);
        } else {
            kept.push((path, len));
        }
    }
    let mut total: u64 = kept.iter().map(|(_, len)| len).sum();
    for (path, len) in kept {
        if total <= max_total {
            break;
        }
        if remove_log(&path, &mut report) {
            total -= len;
        }
    }
    report.kept_bytes = total;
    Ok(report)
}

fn remove_log(path: &Path, report: &mut PruneReport) -> bool {
    match std::fs::remove_file(path) {
        Ok(()) => {
            report.deleted += 1;
            true
        }
        Err(_) => false,
    }
}

/// Byte budget shared by all writers of one sink.
#[derive(Debug)]
struct Budget {
    remaining: AtomicU64,
    exhausted: AtomicBool,
}

enum Admit {
    Write,
    Notice,
    Drop,
}

impl Budget {
    fn admit(&self, len: u64) -> Admit {
        let mut current = self.remaining.load(Ordering::Relaxed);
        loop {
            if current < len {
                return if self.exhausted.swap(true, Ordering::Relaxed) { Admit::Drop } else { Admit::Notice };
            }
            match self.remaining.compare_exchange_weak(current, current - len, Ordering::Relaxed, Ordering::Relaxed) {
                Ok(_) => return Admit::Write,
                Err(actual) => current = actual,
            }
        }
    }
}

/// A `MakeWriter` that runs every formatted line through `dardanus_core::redact::redact`
/// before it reaches `inner`, cuts overlong lines and optionally enforces a byte budget.
#[derive(Clone, Debug)]
pub struct Redacting<M> {
    inner: M,
    budget: Option<Arc<Budget>>,
}

impl<M> Redacting<M> {
    pub fn new(inner: M) -> Self {
        Redacting { inner, budget: None }
    }

    pub fn with_budget(mut self, bytes: u64) -> Self {
        self.budget = Some(Arc::new(Budget { remaining: AtomicU64::new(bytes), exhausted: AtomicBool::new(false) }));
        self
    }
}

impl<'a, M: MakeWriter<'a>> MakeWriter<'a> for Redacting<M> {
    type Writer = RedactingWriter<M::Writer>;

    fn make_writer(&'a self) -> Self::Writer {
        RedactingWriter { inner: self.inner.make_writer(), buf: Vec::new(), budget: self.budget.clone() }
    }
}

/// Buffers one event's bytes and writes them redacted when a line is complete, on
/// flush, or on drop (the fmt layer writes one whole event per writer).
pub struct RedactingWriter<W: Write> {
    inner: W,
    buf: Vec<u8>,
    budget: Option<Arc<Budget>>,
}

impl<W: Write> RedactingWriter<W> {
    fn emit(&mut self) -> io::Result<()> {
        if self.buf.is_empty() {
            return Ok(());
        }
        let text = String::from_utf8_lossy(&self.buf);
        let redacted = dardanus_core::redact::redact(&text);
        let line = truncate_line(&redacted);
        let result = match self.budget.as_ref().map(|b| b.admit(line.len() as u64)) {
            None | Some(Admit::Write) => self.inner.write_all(line.as_bytes()),
            Some(Admit::Notice) => self.inner.write_all(BUDGET_NOTICE),
            Some(Admit::Drop) => Ok(()),
        };
        self.buf.clear();
        result
    }
}

fn truncate_line(line: &str) -> std::borrow::Cow<'_, str> {
    if line.len() <= MAX_LINE_BYTES {
        return std::borrow::Cow::Borrowed(line);
    }
    let mut end = MAX_LINE_BYTES;
    while !line.is_char_boundary(end) {
        end -= 1;
    }
    std::borrow::Cow::Owned(format!("{}{TRUNCATED}", &line[..end]))
}

impl<W: Write> Write for RedactingWriter<W> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        self.buf.extend_from_slice(data);
        if self.buf.ends_with(b"\n") {
            self.emit()?;
        }
        Ok(data.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        self.emit()?;
        self.inner.flush()
    }
}

impl<W: Write> Drop for RedactingWriter<W> {
    fn drop(&mut self) {
        let _ = self.emit();
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    #[derive(Clone, Default)]
    struct Shared(Arc<Mutex<Vec<u8>>>);

    impl Write for Shared {
        fn write(&mut self, data: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(data);
            Ok(data.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl<'a> MakeWriter<'a> for Shared {
        type Writer = Shared;
        fn make_writer(&'a self) -> Shared {
            self.clone()
        }
    }

    impl Shared {
        fn text(&self) -> String {
            String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
        }
    }

    #[test]
    fn events_are_redacted_through_the_subscriber() {
        let sink = Shared::default();
        let subscriber = tracing_subscriber::fmt()
            .with_ansi(false)
            .with_writer(Redacting::new(sink.clone()))
            .with_max_level(tracing::Level::INFO)
            .finish();
        tracing::subscriber::with_default(subscriber, || {
            tracing::info!(header = "Bearer abc.def", "calling https://h.example/p?code=42&state=x");
            tracing::info!("DARDANUS_BRIDGE_TOKEN=deadbeef sk-ant-api03-secret");
        });
        let text = sink.text();
        assert!(!text.contains("abc.def"), "{text}");
        assert!(!text.contains("code=42"), "{text}");
        assert!(!text.contains("deadbeef"), "{text}");
        assert!(!text.contains("api03-secret"), "{text}");
        assert!(text.contains("[redacted]"));
        assert_eq!(text.lines().count(), 2);
    }

    #[test]
    fn partial_writes_are_joined_before_redaction() {
        let mut out = Vec::new();
        {
            let mut writer = RedactingWriter { inner: &mut out, buf: Vec::new(), budget: None };
            writer.write_all(b"Authorization: Bea").unwrap();
            writer.write_all(b"rer secret-value\n").unwrap();
        }
        assert_eq!(String::from_utf8(out).unwrap(), "Authorization: Bearer [redacted]\n");
    }

    #[test]
    fn budget_stops_writing_after_one_notice() {
        let sink = Shared::default();
        let make = Redacting::new(sink.clone()).with_budget(10);
        for _ in 0..5 {
            let mut w = make.make_writer();
            w.write_all(b"12345678\n").unwrap();
        }
        assert_eq!(sink.text(), format!("12345678\n{}", String::from_utf8_lossy(BUDGET_NOTICE)));
    }

    #[test]
    fn long_lines_are_cut() {
        let long = "x".repeat(MAX_LINE_BYTES * 2);
        let cut = truncate_line(&long);
        assert!(cut.len() < MAX_LINE_BYTES + 32);
        assert!(cut.ends_with(TRUNCATED));
        let multibyte = "\u{044f}".repeat(MAX_LINE_BYTES);
        assert!(truncate_line(&multibyte).ends_with(TRUNCATED));
    }

    fn write_log(dir: &Path, name: &str, len: usize, age_days: u64, now: SystemTime) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, vec![b'a'; len]).unwrap();
        let file = std::fs::File::options().write(true).open(&path).unwrap();
        file.set_modified(now - Duration::from_secs(age_days * 86_400)).unwrap();
        path
    }

    #[test]
    fn prune_deletes_old_and_oversized_logs_only() {
        let tmp = tempfile::tempdir().unwrap();
        let now = SystemTime::now();
        let old = write_log(tmp.path(), "dardanus.2026-10-01.log", 10, 30, now);
        let a = write_log(tmp.path(), "dardanus.2026-11-19.log", 400, 3, now);
        let b = write_log(tmp.path(), "dardanus.2026-11-20.log", 400, 2, now);
        let c = write_log(tmp.path(), "dardanus.2026-11-21.log", 400, 1, now);
        let other = write_log(tmp.path(), "notes.txt", 5000, 60, now);

        let report = prune(tmp.path(), now, MAX_AGE, 1000).unwrap();
        assert_eq!(report.deleted, 2);
        assert_eq!(report.kept_bytes, 800);
        assert!(!old.exists());
        assert!(!a.exists(), "the oldest file goes first when over the cap");
        assert!(b.exists() && c.exists());
        assert!(other.exists(), "files that are not Dardanus logs stay");
    }
}
