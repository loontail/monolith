//! Hosting a language server: a pipe child in a kill-on-close job, two threads that move
//! framed messages, and stderr kept in memory (ADR 0012; docs/design/lsp.md).
//!
//! - The child starts through `dardanus_pty::process::PipeConfig`: an absolute program, a
//!   complete explicit environment ([`crate::launch::server_env`]), its own job (the server and
//!   everything it starts end with Dardanus), no console window.
//! - The writer thread frames each outgoing message with `Content-Length` and writes it, in
//!   the order [`Host::send`] queued them. The queue is bounded; a full queue is refused, not
//!   grown.
//! - The reader thread parses frames from stdout and hands each body, in order, to the
//!   [`HostSink`] (the desktop's IPC channel). A frame over the cap or a malformed header ends
//!   the server: the stream cannot be resynchronized.
//! - stderr goes to a capped ring in memory (the Output panel). It is never logged or written
//!   to disk.
//!
//! Rust neither reads nor rewrites the messages.

pub mod frame;

use std::collections::{HashMap, VecDeque};
use std::io::{BufReader, Read};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use dardanus_pty::process::{PipeChild, PipeConfig};
use serde::Serialize;

use crate::launch::ServerLaunch;

/// A message's cap in either direction (16 MiB; to calibrate in W4-10).
pub const MAX_MESSAGE: usize = 16 << 20;
/// Messages waiting for the writer.
pub const QUEUE: usize = 256;
/// stderr kept per server.
pub const STDERR_CAP: usize = 256 << 10;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// How a hosted server ended or failed (the second channel next to the messages).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HostEvent {
    /// The process exited (`code` when Windows reported one).
    Exited { code: Option<u32> },
    /// Dardanus ended the server: `messageTooLarge`, `badHeader`, `truncated`, `io`.
    Failed { code: String, message: String },
}

/// Where a host delivers what the server sends.
pub trait HostSink: Send + Sync {
    /// One message body, in order.
    fn message(&self, body: Vec<u8>);
    fn event(&self, event: HostEvent);
}

/// Why a send or a start was refused.
#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum HostError {
    #[error("the message is larger than {MAX_MESSAGE} bytes")]
    TooLarge,
    #[error("the server is not reading; try again")]
    QueueFull,
    #[error("the server is not running")]
    NotRunning,
    #[error("the server could not start: {0}")]
    Spawn(String),
    #[error("no such server host")]
    Unknown,
}

impl HostError {
    pub fn code(&self) -> &'static str {
        match self {
            HostError::TooLarge => "messageTooLarge",
            HostError::QueueFull => "queueFull",
            HostError::NotRunning => "notRunning",
            HostError::Spawn(_) => "spawnFailed",
            HostError::Unknown => "unknownHost",
        }
    }
}

/// One server per (server, folder).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct HostKey {
    pub server: String,
    pub root: PathBuf,
}

/// The current sink, swapped when a view re-attaches.
type SharedSink = Arc<Mutex<Arc<dyn HostSink>>>;

/// A running (or ended) server.
pub struct Host {
    pub id: String,
    pub key: HostKey,
    pub launch: ServerLaunch,
    child: Arc<PipeChild>,
    tx: Mutex<Option<SyncSender<Vec<u8>>>>,
    sink: SharedSink,
    stderr: Arc<Mutex<VecDeque<u8>>>,
    ended: Arc<Mutex<Option<HostEvent>>>,
}

impl std::fmt::Debug for Host {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Host").field("id", &self.id).field("server", &self.key.server).finish()
    }
}

static NEXT: AtomicU64 = AtomicU64::new(1);

impl Host {
    /// Starts `launch` in `cwd` with the complete environment `env`.
    pub fn start(
        key: HostKey,
        launch: ServerLaunch,
        env: Vec<(String, String)>,
        cwd: PathBuf,
        sink: Arc<dyn HostSink>,
    ) -> Result<Arc<Host>, HostError> {
        let config = PipeConfig::new(launch.program.clone(), launch.args.clone(), env, cwd);
        let child = Arc::new(PipeChild::spawn(&config).map_err(|e| HostError::Spawn(e.to_string()))?);
        let (stdin, stdout, stderr) = match (child.take_stdin(), child.take_stdout(), child.take_stderr()) {
            (Some(i), Some(o), Some(e)) => (i, o, e),
            _ => return Err(HostError::Spawn("the pipes are missing".into())),
        };
        let id = format!("lsp-{}", NEXT.fetch_add(1, Ordering::Relaxed));
        let sink: SharedSink = Arc::new(Mutex::new(sink));
        let ended: Arc<Mutex<Option<HostEvent>>> = Arc::new(Mutex::new(None));
        let stderr_ring = Arc::new(Mutex::new(VecDeque::new()));
        let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(QUEUE);

        // Writer: frames and writes in queue order; ends when the queue closes or the pipe
        // breaks.
        std::thread::Builder::new()
            .name(format!("{id}-writer"))
            .spawn(move || {
                let mut stdin = std::io::BufWriter::new(stdin);
                while let Ok(body) = rx.recv() {
                    if frame::write_frame(&mut stdin, &body).is_err() {
                        break;
                    }
                }
            })
            .map_err(|e| HostError::Spawn(e.to_string()))?;

        // Reader: frames from stdout to the sink, in order.
        {
            let sink = Arc::clone(&sink);
            let ended = Arc::clone(&ended);
            let child = Arc::clone(&child);
            let server = key.server.clone();
            std::thread::Builder::new()
                .name(format!("{id}-reader"))
                .spawn(move || {
                    let mut reader = frame::FrameReader::new(BufReader::new(stdout), MAX_MESSAGE);
                    let failure = loop {
                        match reader.next_message() {
                            Ok(Some(body)) => {
                                let s = Arc::clone(&lock(&sink));
                                s.message(body);
                            }
                            Ok(None) => break None,
                            Err(e) => break Some(e),
                        }
                    };
                    let event = match failure {
                        Some(e) => {
                            tracing::warn!(server = %server, code = e.code(), "language server: ended for a protocol error");
                            child.terminate();
                            HostEvent::Failed { code: e.code().to_string(), message: e.to_string() }
                        }
                        None => HostEvent::Exited { code: child.wait(Some(Duration::from_secs(5))) },
                    };
                    tracing::info!(server = %server, "language server: ended");
                    *lock(&ended) = Some(event.clone());
                    let s = Arc::clone(&lock(&sink));
                    s.event(event);
                })
                .map_err(|e| HostError::Spawn(e.to_string()))?;
        }

        // stderr: a capped ring in memory, never logged.
        {
            let ring = Arc::clone(&stderr_ring);
            std::thread::Builder::new()
                .name(format!("{id}-stderr"))
                .spawn(move || {
                    let mut stderr = stderr;
                    let mut buf = [0u8; 8192];
                    while let Ok(n) = stderr.read(&mut buf) {
                        if n == 0 {
                            break;
                        }
                        let mut r = lock(&ring);
                        r.extend(&buf[..n]);
                        let over = r.len().saturating_sub(STDERR_CAP);
                        r.drain(..over);
                    }
                })
                .map_err(|e| HostError::Spawn(e.to_string()))?;
        }

        tracing::info!(server = %key.server, source = ?launch.source, "language server: started");
        Ok(Arc::new(Host { id, key, launch, child, tx: Mutex::new(Some(tx)), sink, stderr: stderr_ring, ended }))
    }

    /// Queues one message for the server.
    pub fn send(&self, body: Vec<u8>) -> Result<(), HostError> {
        if body.len() > MAX_MESSAGE {
            return Err(HostError::TooLarge);
        }
        if lock(&self.ended).is_some() {
            return Err(HostError::NotRunning);
        }
        let tx = lock(&self.tx);
        let tx = tx.as_ref().ok_or(HostError::NotRunning)?;
        tx.try_send(body).map_err(|e| match e {
            TrySendError::Full(_) => HostError::QueueFull,
            TrySendError::Disconnected(_) => HostError::NotRunning,
        })
    }

    /// Delivers to `sink` from now on (a view re-attached).
    pub fn attach(&self, sink: Arc<dyn HostSink>) {
        *lock(&self.sink) = sink;
    }

    /// How the server ended, once it has.
    pub fn ended(&self) -> Option<HostEvent> {
        lock(&self.ended).clone()
    }

    pub fn pid(&self) -> u32 {
        self.child.pid()
    }

    /// stderr so far (the last [`STDERR_CAP`] bytes), as text.
    pub fn stderr(&self) -> String {
        let r = lock(&self.stderr);
        let (a, b) = r.as_slices();
        let mut bytes = Vec::with_capacity(a.len() + b.len());
        bytes.extend_from_slice(a);
        bytes.extend_from_slice(b);
        String::from_utf8_lossy(&bytes).into_owned()
    }

    /// Ends the server: closes its input, then ends its job after `grace`.
    pub fn stop(&self, grace: Duration) {
        lock(&self.tx).take();
        if self.child.wait(Some(grace)).is_none() {
            self.child.terminate();
        }
    }
}

/// The running servers, one per (server, folder).
#[derive(Default)]
pub struct HostRegistry {
    hosts: Mutex<HashMap<String, Arc<Host>>>,
}

impl HostRegistry {
    /// The running host for `key`, if any (an ended one is dropped).
    pub fn running(&self, key: &HostKey) -> Option<Arc<Host>> {
        let mut map = lock(&self.hosts);
        map.retain(|_, h| h.ended().is_none());
        map.values().find(|h| &h.key == key).cloned()
    }

    pub fn insert(&self, host: Arc<Host>) {
        lock(&self.hosts).insert(host.id.clone(), host);
    }

    pub fn get(&self, id: &str) -> Result<Arc<Host>, HostError> {
        lock(&self.hosts).get(id).cloned().ok_or(HostError::Unknown)
    }

    pub fn remove(&self, id: &str) -> Option<Arc<Host>> {
        lock(&self.hosts).remove(id)
    }

    pub fn all(&self) -> Vec<Arc<Host>> {
        lock(&self.hosts).values().cloned().collect()
    }

    /// Ends every server (app exit; the jobs end them anyway if this is skipped).
    pub fn stop_all(&self, grace: Duration) {
        let hosts: Vec<Arc<Host>> = lock(&self.hosts).drain().map(|(_, h)| h).collect();
        for h in &hosts {
            lock(&h.tx).take();
        }
        for h in hosts {
            h.stop(grace);
        }
    }
}
