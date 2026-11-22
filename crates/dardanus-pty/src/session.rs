//! The threads behind a [`crate::PtySession`] (brief 6.2, ADR 0002 requirement 6).
//!
//! - **reader** (`pty-reader-<pid>`): a blocking ReadFile loop on the output pipe. Each chunk
//!   goes through the [`Filter`] at once; a capability probe is answered right there: one
//!   [`PROBE_REPLY`] job is queued for the writer before any byte that followed the probe is
//!   forwarded (so the emulator's DA1 answer, which needs those bytes, is queued after it,
//!   TERM-34). The filtered chunk then goes to the frames thread over a channel, so the
//!   reader never waits for the sink or for the input pipe. Only when more than `high_water`
//!   bytes are queued (a stalled sink) does it pause, which applies backpressure to the child
//!   instead of growing memory without bound; it never pauses once the session is closing.
//! - **writer** (`pty-writer-<pid>`): owns our end of the input pipe and performs every
//!   write in order: `PtySession::write` queues a job and waits for its result, probe replies
//!   are queued without waiting. A write blocked on a full input pipe therefore never stalls
//!   the reader (which could otherwise deadlock with a console host blocked on output).
//! - **frames** (`pty-frames-<pid>`): owns the sink and the [`Frames`] coalescer and
//!   delivers every event. It ends after `Exited`, which it sends exactly once, after all
//!   output (when the reader reached EOF, or [`DRAIN_TIMEOUT`] after the exit if it did not),
//!   and then drops the sink.
//! - **exit** (`pty-exit-<pid>`): waits on the process handle, closes the pseudo console
//!   (ConPTY keeps the output pipe open until then, S1) and reports the exit code.

use std::fs::File;
use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use crate::frames::Frames;
use crate::host;
use crate::osc7501::PROBE_REPLY;
use crate::vt::{Filter, Found};
use crate::{EventSink, PtyConfig, PtyError, PtyEvent, Result};

/// The reader's buffer; ConPTY usually delivers far less per read.
const READ_BUFFER: usize = 64 * 1024;

/// How long the frames thread waits for the end of the output after the child exited.
pub(crate) const DRAIN_TIMEOUT: Duration = Duration::from_secs(5);

/// The least amount of queued output at which the reader pauses.
const MIN_HIGH_WATER: usize = 64 << 20;

/// Probe replies: a burst of this many, then one per `PROBE_REFILL` (a program probes once
/// at startup; a file full of probes must not flood the child's input).
const PROBE_BURST: u32 = 8;
const PROBE_REFILL: Duration = Duration::from_millis(125);

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// One write to the input pipe; `done` gets the result (none for protocol replies).
struct WriteJob {
    bytes: Vec<u8>,
    done: Option<mpsc::SyncSender<io::Result<()>>>,
}

/// Our end of the input pipe and the queue the writer thread serves.
pub(crate) struct InputPipe {
    pipe: File,
    jobs: Receiver<WriteJob>,
}

/// State shared by the session and its threads. The Job Object is not here: only the
/// session owns it, so dropping the session kills the tree even while threads still run.
pub(crate) struct Shared {
    pid: u32,
    console: Mutex<Option<host::Console>>,
    /// The writer thread's queue; `None` once closed.
    input: Mutex<Option<Sender<WriteJob>>>,
    pub(crate) process: host::Process,
    backlog: Backlog,
    output_closed: AtomicBool,
}

impl Shared {
    pub(crate) fn new(
        pid: u32,
        console: host::Console,
        input: File,
        process: host::Process,
        config: &PtyConfig,
    ) -> (Self, InputPipe) {
        let (tx, jobs) = mpsc::channel();
        let shared = Shared {
            pid,
            console: Mutex::new(Some(console)),
            input: Mutex::new(Some(tx)),
            process,
            backlog: Backlog::new(MIN_HIGH_WATER.max(config.max_frame_bytes.saturating_mul(4))),
            output_closed: AtomicBool::new(false),
        };
        (shared, InputPipe { pipe: input, jobs })
    }

    /// Queues `bytes` for the writer thread and waits until they are written. All writes go
    /// through that one thread, so a write is never interleaved with another or with a probe
    /// reply, and the reader never blocks on the input pipe.
    pub(crate) fn write(&self, bytes: &[u8]) -> Result<()> {
        let Some(tx) = lock(&self.input).clone() else { return Err(PtyError::Closed) };
        if bytes.is_empty() {
            return Ok(());
        }
        let (done, result) = mpsc::sync_channel(1);
        tx.send(WriteJob { bytes: bytes.to_vec(), done: Some(done) }).map_err(|_| PtyError::Closed)?;
        match result.recv() {
            Ok(Ok(())) => Ok(()),
            Ok(Err(e)) if e.kind() == io::ErrorKind::BrokenPipe => Err(PtyError::Closed),
            Ok(Err(e)) => Err(PtyError::Io(e)),
            Err(_) => Err(PtyError::Closed),
        }
    }

    pub(crate) fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        let console = lock(&self.console);
        match console.as_ref() {
            Some(c) => c.resize(cols, rows),
            None => Err(PtyError::Closed),
        }
    }

    /// Closes the pseudo console and the write queue. Idempotent.
    pub(crate) fn close(&self) {
        self.backlog.shut_down();
        // Take the console out under the lock but close it outside: ClosePseudoConsole can
        // wait for the console host, and a concurrent resize must not run on a closed HPCON.
        let console = lock(&self.console).take();
        drop(console);
        // The writer thread finishes its queue (a write blocked on a full pipe fails once the
        // console host is gone), then closes our pipe end.
        let input = lock(&self.input).take();
        drop(input);
    }

    pub(crate) fn output_closed(&self) -> bool {
        self.output_closed.load(Ordering::Acquire)
    }

    /// Queues a protocol reply without waiting (the reader must never block on input).
    fn reply(&self, bytes: &[u8]) {
        if let Some(tx) = lock(&self.input).as_ref() {
            let _ = tx.send(WriteJob { bytes: bytes.to_vec(), done: None });
        }
    }
}

/// The writer thread: performs every write in order; ends when the queue is closed.
fn write_input(input: InputPipe, pid: u32) {
    let InputPipe { pipe, jobs } = input;
    let mut pipe = Some(pipe);
    for job in jobs {
        // write_all loops over partial writes.
        let result = match pipe.as_mut() {
            Some(p) => p.write_all(&job.bytes),
            None => Err(io::ErrorKind::BrokenPipe.into()),
        };
        if let Err(e) = &result {
            if job.done.is_none() {
                tracing::debug!(pid, error = %e, "pty: protocol reply not written");
            }
            if e.kind() == io::ErrorKind::BrokenPipe {
                pipe = None;
            }
        }
        if let Some(done) = job.done {
            let _ = done.send(result);
        }
    }
}

/// Bytes queued between the reader and the frames thread.
struct Backlog {
    bytes: AtomicUsize,
    high_water: usize,
    closing: AtomicBool,
    wait: Mutex<()>,
    drained: Condvar,
}

impl Backlog {
    fn new(high_water: usize) -> Backlog {
        Backlog {
            bytes: AtomicUsize::new(0),
            high_water,
            closing: AtomicBool::new(false),
            wait: Mutex::new(()),
            drained: Condvar::new(),
        }
    }

    fn add(&self, n: usize) {
        self.bytes.fetch_add(n, Ordering::AcqRel);
    }

    fn release(&self, n: usize) {
        let before = self.bytes.fetch_sub(n, Ordering::AcqRel);
        if before > self.high_water && before - n <= self.high_water {
            self.drained.notify_all();
        }
    }

    fn shut_down(&self) {
        self.closing.store(true, Ordering::Release);
        self.drained.notify_all();
    }

    /// Pauses the reader while too much output is queued (a stalled sink).
    fn wait_below_high_water(&self) {
        if self.bytes.load(Ordering::Acquire) <= self.high_water {
            return;
        }
        let mut guard = lock(&self.wait);
        while self.bytes.load(Ordering::Acquire) > self.high_water && !self.closing.load(Ordering::Acquire) {
            // A timeout bounds a missed wake-up.
            guard = match self.drained.wait_timeout(guard, Duration::from_millis(20)) {
                Ok((g, _)) => g,
                Err(poisoned) => poisoned.into_inner().0,
            };
        }
    }
}

enum Msg {
    Chunk { output: Vec<u8>, found: Vec<Found> },
    ReaderDone,
    ProcessExited(Option<u32>),
}

impl From<Found> for PtyEvent {
    fn from(found: Found) -> PtyEvent {
        match found {
            Found::Title(t) => PtyEvent::Title(t),
            Found::Bell => PtyEvent::Bell,
            Found::Status(r) => PtyEvent::Status(r),
            Found::Probe => PtyEvent::StatusProbe,
        }
    }
}

/// Starts the writer, reader, exit and frames threads. On error the caller drops the session,
/// which closes the console and kills the job; threads already started then end on their own.
pub(crate) fn start(
    shared: &Arc<Shared>,
    input: InputPipe,
    output: File,
    config: &PtyConfig,
    sink: EventSink,
) -> Result<()> {
    let pid = shared.pid;
    thread::Builder::new().name(format!("pty-writer-{pid}")).spawn(move || write_input(input, pid))?;
    let (tx, rx) = mpsc::channel::<Msg>();
    {
        let (shared, tx, answer, parse) =
            (Arc::clone(shared), tx.clone(), config.answer_osc7501, config.parse_output);
        thread::Builder::new()
            .name(format!("pty-reader-{pid}"))
            .spawn(move || read_output(output, &tx, &shared, answer, parse))?;
    }
    {
        let shared = Arc::clone(shared);
        thread::Builder::new().name(format!("pty-exit-{pid}")).spawn(move || watch_exit(&shared, &tx))?;
    }
    {
        let shared = Arc::clone(shared);
        let frames = Frames::new(config.frame_interval, config.max_frame_bytes);
        thread::Builder::new()
            .name(format!("pty-frames-{pid}"))
            .spawn(move || deliver_frames(&rx, sink, frames, &shared))?;
    }
    Ok(())
}

struct ProbeBudget {
    tokens: u32,
    refilled: Instant,
    warned: bool,
}

impl ProbeBudget {
    fn new() -> ProbeBudget {
        ProbeBudget { tokens: PROBE_BURST, refilled: Instant::now(), warned: false }
    }

    fn allow(&mut self, now: Instant) -> bool {
        let steps = now.saturating_duration_since(self.refilled).as_millis() / PROBE_REFILL.as_millis();
        if steps > 0 {
            self.tokens = u32::try_from(steps).unwrap_or(u32::MAX).saturating_add(self.tokens).min(PROBE_BURST);
            self.refilled = now;
        }
        if self.tokens == 0 {
            return false;
        }
        self.tokens -= 1;
        true
    }
}

fn read_output(mut pipe: File, tx: &Sender<Msg>, shared: &Shared, answer: bool, parse: bool) {
    let pid = shared.pid;
    let mut filter = Filter::new();
    let mut budget = ProbeBudget::new();
    let mut buf = vec![0u8; READ_BUFFER];
    let mut connected = true;
    loop {
        let n = match pipe.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => {
                tracing::debug!(pid, error = %e, "pty: output read ended");
                break;
            }
        };
        let mut output = Vec::with_capacity(n);
        let mut found = Vec::new();
        if parse {
            filter.feed(&buf[..n], &mut output, &mut found);
        } else {
            output.extend_from_slice(&buf[..n]);
        }
        if answer {
            for _ in found.iter().filter(|f| **f == Found::Probe) {
                if budget.allow(Instant::now()) {
                    shared.reply(PROBE_REPLY);
                } else if !budget.warned {
                    budget.warned = true;
                    tracing::warn!(pid, "pty: OSC 7501 probe flood; extra probes are not answered");
                }
            }
        }
        // Without a receiver (the sink panicked) keep draining so ConPTY never blocks.
        connected = connected && send_chunk(tx, shared, output, found);
        if connected {
            shared.backlog.wait_below_high_water();
        }
    }
    let mut rest = Vec::new();
    filter.finish(&mut rest);
    if connected {
        send_chunk(tx, shared, rest, Vec::new());
    }
    shared.output_closed.store(true, Ordering::Release);
    let _ = tx.send(Msg::ReaderDone);
}

fn send_chunk(tx: &Sender<Msg>, shared: &Shared, output: Vec<u8>, found: Vec<Found>) -> bool {
    if output.is_empty() && found.is_empty() {
        return true;
    }
    let n = output.len();
    shared.backlog.add(n);
    if tx.send(Msg::Chunk { output, found }).is_err() {
        shared.backlog.release(n);
        return false;
    }
    true
}

fn watch_exit(shared: &Shared, tx: &Sender<Msg>) {
    let code = shared.process.wait(None);
    tracing::debug!(pid = shared.pid, ?code, "pty: child exited");
    // ConPTY keeps the output pipe open until the pseudo console is closed (S1 part 2).
    shared.close();
    let _ = tx.send(Msg::ProcessExited(code));
}

fn deliver_frames(rx: &Receiver<Msg>, mut sink: EventSink, mut frames: Frames, shared: &Shared) {
    let mut reader_done = false;
    let mut exited: Option<(Option<u32>, Instant)> = None;
    loop {
        let now = Instant::now();
        let mut wait = frames.wait_time(now);
        if let Some((_, deadline)) = exited {
            let left = deadline.saturating_duration_since(now);
            wait = Some(wait.map_or(left, |w| w.min(left)));
        }
        let msg = match wait {
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(w) => rx.recv_timeout(w),
        };
        match msg {
            Ok(Msg::Chunk { output, found }) => {
                shared.backlog.release(output.len());
                frames.push_output(output);
                for f in found {
                    frames.push_event(f.into());
                }
            }
            Ok(Msg::ReaderDone) => reader_done = true,
            Ok(Msg::ProcessExited(code)) => exited = Some((code, Instant::now() + DRAIN_TIMEOUT)),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                // Every sender is gone without an exit report (a thread failed to start).
                let code = exited.and_then(|(c, _)| c).or_else(|| shared.process.wait(Some(Duration::ZERO)));
                finish(&mut sink, &mut frames, code);
                return;
            }
        }
        let now = Instant::now();
        if let Some((code, deadline)) = exited
            && (reader_done || now >= deadline)
        {
            if !reader_done {
                tracing::warn!(pid = shared.pid, "pty: output still open {DRAIN_TIMEOUT:?} after the child exited");
            }
            finish(&mut sink, &mut frames, code);
            return;
        }
        if frames.due(now) {
            for event in frames.take(now) {
                sink(event);
            }
        }
    }
}

fn finish(sink: &mut EventSink, frames: &mut Frames, code: Option<u32>) {
    for event in frames.take(Instant::now()) {
        sink(event);
    }
    sink(PtyEvent::Exited(code));
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn probe_budget_allows_a_burst_then_refills() {
        let mut b = ProbeBudget::new();
        let t0 = b.refilled;
        for _ in 0..PROBE_BURST {
            assert!(b.allow(t0));
        }
        assert!(!b.allow(t0));
        assert!(!b.allow(t0 + PROBE_REFILL / 2));
        assert!(b.allow(t0 + PROBE_REFILL));
        assert!(!b.allow(t0 + PROBE_REFILL));
        let later = t0 + PROBE_REFILL * 100;
        for _ in 0..PROBE_BURST {
            assert!(b.allow(later));
        }
        assert!(!b.allow(later));
    }

    #[test]
    fn backlog_pauses_until_released_or_closing() {
        let b = Arc::new(Backlog::new(10));
        b.add(5);
        b.wait_below_high_water(); // below: returns at once
        b.add(10);
        let waiter = {
            let b = Arc::clone(&b);
            thread::spawn(move || b.wait_below_high_water())
        };
        thread::sleep(Duration::from_millis(50));
        assert!(!waiter.is_finished());
        b.release(10);
        waiter.join().unwrap();
        b.add(10);
        b.shut_down();
        b.wait_below_high_water(); // closing: never pauses
    }
}
