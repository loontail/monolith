//! Terminals the UI shows: session terminals and login terminals (brief §4.2, §5.2, §6.2).
//!
//! Output reaches the UI over one `tauri::ipc::Channel` per terminal as raw bytes
//! (`InvokeResponseBody::Raw`, an ArrayBuffer in JS; never JSON number arrays, never
//! `emit`). Session terminals keep a bounded in-memory scrollback ring so a reloaded UI
//! can re-attach ([`terminal_attach`]); the ring is never persisted or logged. Login
//! terminals keep no ring at all: the sign-in terminal is never recorded (brief §3.2).
//! A replay leaves out the terminal queries the program sent back then (device
//! attributes, cursor and status reports, colour and mode queries, ...): the emulator
//! would answer them again into the running program (`dardanus_pty::replay`). The UI also
//! ignores its emulator's `onData` while it writes a replay (second layer).
//!
//! Every write here is the user's own typing in the terminal pane ([`terminal_write`]).

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use dardanus_core::{ProfileId, PtyHandle, SessionId};
use dardanus_pty::PtySession;
use dardanus_pty::replay::{QueryFilter, strip_queries};
use serde::Serialize;
use tauri::State;
use tauri::ipc::{Channel, InvokeResponseBody, IpcResponse};

use crate::profiles::ProfileView;
use crate::runtime::{CommandError, Runtime};

/// Scrollback kept for re-attaching a session terminal (brief §6.2: bounded).
pub const RING_BYTES: usize = 2 << 20;
/// Largest chunk sent in one channel message when replaying the ring.
const REPLAY_CHUNK: usize = 256 << 10;
/// Largest `terminal_write` (the user's typing or a paste from the terminal pane).
pub const MAX_WRITE_BYTES: usize = 64 << 10;
/// Terminal size limits for `terminal_resize` (and clamps for starts).
pub const MIN_SIZE: u16 = 2;
pub const MAX_COLS: u16 = 1000;
pub const MAX_ROWS: u16 = 500;

/// Checks a size the UI asks for.
pub fn check_size(cols: u16, rows: u16) -> Result<(), CommandError> {
    if (MIN_SIZE..=MAX_COLS).contains(&cols) && (MIN_SIZE..=MAX_ROWS).contains(&rows) {
        Ok(())
    } else {
        Err(CommandError::invalid(format!(
            "the terminal size must be {MIN_SIZE}-{MAX_COLS} columns and {MIN_SIZE}-{MAX_ROWS} rows"
        )))
    }
}

/// Raw terminal output: an `ArrayBuffer` in TypeScript.
pub struct TerminalBytes(pub Vec<u8>);

impl specta::Type for TerminalBytes {
    fn definition(_: &mut specta::Types) -> specta::datatype::DataType {
        specta_typescript::define("ArrayBuffer").into()
    }
}

impl IpcResponse for TerminalBytes {
    fn body(self) -> tauri::Result<InvokeResponseBody> {
        Ok(InvokeResponseBody::Raw(self.0))
    }
}

/// Things a terminal reports besides its bytes.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum TerminalEvent {
    /// The program set the terminal title (OSC 0/2, parsed in Rust). Not sent at
    /// present: the sign-in terminal's output is never parsed (brief §3.2) and session
    /// terminals report titles and bells on their timeline.
    #[allow(dead_code)]
    #[serde(rename_all = "camelCase")]
    Title { title: String },
    /// Not sent at present (see `Title`).
    #[allow(dead_code)]
    Bell,
    /// The process ended (login terminals; sessions report through their timeline).
    #[serde(rename_all = "camelCase")]
    Exited { exit_code: Option<u32> },
    /// The sign-in check that runs after a login terminal ends.
    #[serde(rename_all = "camelCase")]
    SignIn { profile: Box<ProfileView> },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum TerminalKind {
    #[serde(rename_all = "camelCase")]
    Session { session_id: SessionId },
    #[serde(rename_all = "camelCase")]
    Login { profile_id: ProfileId },
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    pub terminal_id: String,
    pub kind: TerminalKind,
    /// The process has ended; the terminal shows what it printed (sessions only).
    pub ended: bool,
}

/// A bounded byte ring. After it dropped bytes, a replay starts at the first line break
/// so the emulator does not start in the middle of an escape sequence.
#[derive(Default)]
struct Ring {
    bytes: VecDeque<u8>,
    cap: usize,
    truncated: bool,
}

impl Ring {
    fn new(cap: usize) -> Ring {
        Ring { bytes: VecDeque::new(), cap, truncated: false }
    }

    fn push(&mut self, data: &[u8]) {
        if data.len() >= self.cap {
            self.bytes.clear();
            self.bytes.extend(&data[data.len() - self.cap..]);
            self.truncated = true;
            return;
        }
        let over = (self.bytes.len() + data.len()).saturating_sub(self.cap);
        if over > 0 {
            self.bytes.drain(..over);
            self.truncated = true;
        }
        self.bytes.extend(data);
    }

    fn snapshot(&self) -> Vec<u8> {
        let all: Vec<u8> = self.bytes.iter().copied().collect();
        if self.truncated
            && let Some(i) = all.iter().position(|b| *b == b'\n')
        {
            return all[i + 1..].to_vec();
        }
        all
    }
}

enum Io {
    Session(PtyHandle),
    Login(OnceLock<Arc<PtySession>>),
}

struct TermState {
    ring: Option<Ring>,
    output: Option<Channel<TerminalBytes>>,
    events: Option<Channel<TerminalEvent>>,
    ended: Option<Option<u32>>,
    /// A sequence the replay ended inside; live output finishes it through the same filter.
    replay_tail: Option<QueryFilter>,
}

pub struct Terminal {
    pub id: String,
    pub kind: TerminalKind,
    io: Io,
    state: Mutex<TermState>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl Terminal {
    fn new(id: String, kind: TerminalKind, io: Io, ring: bool) -> Terminal {
        Terminal {
            id,
            kind,
            io,
            state: Mutex::new(TermState {
                ring: ring.then(|| Ring::new(RING_BYTES)),
                output: None,
                events: None,
                ended: None,
                replay_tail: None,
            }),
        }
    }

    /// New output: into the ring (if any) and to the attached view.
    pub fn push_output(&self, data: &[u8]) {
        let mut st = lock(&self.state);
        if let Some(r) = st.ring.as_mut() {
            r.push(data);
        }
        let bytes = match st.replay_tail.as_mut() {
            Some(filter) => {
                let mut out = Vec::with_capacity(data.len());
                let used = filter.feed_until_ground(data, &mut out);
                out.extend_from_slice(&data[used..]);
                if filter.is_ground() {
                    st.replay_tail = None;
                }
                out
            }
            None => data.to_vec(),
        };
        if bytes.is_empty() {
            return;
        }
        if let Some(ch) = &st.output
            && ch.send(TerminalBytes(bytes)).is_err()
        {
            st.output = None;
        }
    }

    pub fn send_event(&self, event: TerminalEvent) {
        let mut st = lock(&self.state);
        if let Some(ch) = &st.events
            && ch.send(event).is_err()
        {
            st.events = None;
        }
    }

    pub fn mark_ended(&self, exit_code: Option<u32>) {
        lock(&self.state).ended = Some(exit_code);
    }

    pub fn ended(&self) -> bool {
        lock(&self.state).ended.is_some()
    }

    /// Attaches a view: the ring first (in chunks, terminal queries removed), then live
    /// output.
    pub fn attach(&self, output: Channel<TerminalBytes>, events: Option<Channel<TerminalEvent>>) {
        let mut st = lock(&self.state);
        st.replay_tail = None;
        if let Some(r) = &st.ring {
            let (replay, tail) = strip_queries(&r.snapshot());
            for chunk in replay.chunks(REPLAY_CHUNK) {
                if output.send(TerminalBytes(chunk.to_vec())).is_err() {
                    break;
                }
            }
            st.replay_tail = tail;
        }
        st.output = Some(output);
        if let Some(ev) = events {
            if let Some(code) = st.ended {
                let _ = ev.send(TerminalEvent::Exited { exit_code: code });
            }
            st.events = Some(ev);
        }
    }

    pub fn detach(&self) {
        let mut st = lock(&self.state);
        st.output = None;
        st.events = None;
    }

    /// The user's typing in the terminal pane (blocking; call off the async runtime).
    pub fn write(&self, data: &[u8]) -> Result<(), CommandError> {
        match &self.io {
            Io::Session(h) => h.0.write_user_bytes(data).map_err(CommandError::from_core),
            Io::Login(p) => match p.get() {
                Some(pty) => pty.write(data).map_err(|e| CommandError::refused("terminalClosed", e.to_string())),
                None => Err(CommandError::refused("terminalStarting", "the terminal is still starting")),
            },
        }
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), CommandError> {
        match &self.io {
            Io::Session(h) => h.0.resize(cols, rows).map_err(CommandError::from_core),
            Io::Login(p) => match p.get() {
                Some(pty) => pty.resize(cols, rows).map_err(|e| CommandError::invalid(e.to_string())),
                None => Ok(()),
            },
        }
    }

    /// Login terminals: closes the pseudo console (the CLI then exits). Session
    /// terminals: detaches the view (the session keeps running; Stop ends it).
    pub fn close(&self) {
        match &self.io {
            Io::Login(p) => {
                if let Some(pty) = p.get() {
                    pty.close();
                }
            }
            Io::Session(_) => self.detach(),
        }
    }

    pub fn info(&self) -> TerminalInfo {
        TerminalInfo { terminal_id: self.id.clone(), kind: self.kind.clone(), ended: self.ended() }
    }

    fn set_login_pty(&self, pty: Arc<PtySession>) {
        if let Io::Login(cell) = &self.io {
            let _ = cell.set(pty);
        }
    }
}

/// Every terminal the UI may attach to.
#[derive(Default)]
pub struct TerminalRegistry {
    terminals: Mutex<HashMap<String, Arc<Terminal>>>,
    counter: AtomicU64,
}

impl TerminalRegistry {
    fn next_id(&self, prefix: &str) -> String {
        let n = self.counter.fetch_add(1, Ordering::Relaxed) + 1;
        format!("{prefix}-{n}")
    }

    pub fn add_session(&self, session: &SessionId, pty: PtyHandle) -> Arc<Terminal> {
        let id = self.next_id("st");
        let t = Arc::new(Terminal::new(
            id.clone(),
            TerminalKind::Session { session_id: session.clone() },
            Io::Session(pty),
            true,
        ));
        lock(&self.terminals).insert(id, Arc::clone(&t));
        t
    }

    pub fn add_login(&self, profile: &ProfileId) -> Arc<Terminal> {
        let id = self.next_id("lt");
        let t = Arc::new(Terminal::new(
            id.clone(),
            TerminalKind::Login { profile_id: profile.clone() },
            Io::Login(OnceLock::new()),
            false,
        ));
        lock(&self.terminals).insert(id, Arc::clone(&t));
        t
    }

    pub fn set_login_pty(&self, terminal: &Terminal, pty: Arc<PtySession>) {
        terminal.set_login_pty(pty);
    }

    pub fn get(&self, id: &str) -> Result<Arc<Terminal>, CommandError> {
        lock(&self.terminals).get(id).cloned().ok_or_else(|| CommandError::not_found(format!("no terminal {id}")))
    }

    pub fn remove(&self, id: &str) -> Option<Arc<Terminal>> {
        lock(&self.terminals).remove(id)
    }

    /// The open login terminal of a profile, if any.
    pub fn login_of(&self, profile: &ProfileId) -> Option<Arc<Terminal>> {
        lock(&self.terminals)
            .values()
            .find(|t| matches!(&t.kind, TerminalKind::Login { profile_id } if profile_id == profile) && !t.ended())
            .cloned()
    }

    pub fn session_terminal(&self, session: &SessionId) -> Option<Arc<Terminal>> {
        lock(&self.terminals)
            .values()
            .find(|t| matches!(&t.kind, TerminalKind::Session { session_id } if session_id == session))
            .cloned()
    }

    pub fn all(&self) -> Vec<Arc<Terminal>> {
        lock(&self.terminals).values().cloned().collect()
    }
}

/// Writes the user's typing (xterm.js `onData`, UTF-8 text) to a terminal.
#[tauri::command]
#[specta::specta]
pub async fn terminal_write(
    rt: State<'_, Arc<Runtime>>,
    terminal_id: String,
    data: String,
) -> Result<(), CommandError> {
    if data.len() > MAX_WRITE_BYTES {
        return Err(CommandError::invalid(format!("at most {} KiB per write", MAX_WRITE_BYTES >> 10)));
    }
    let t = rt.terminals.get(&terminal_id)?;
    if data.is_empty() {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || t.write(data.as_bytes())).await.map_err(CommandError::join)?
}

/// Resizes a terminal (columns and rows of the view).
#[tauri::command]
#[specta::specta]
pub async fn terminal_resize(
    rt: State<'_, Arc<Runtime>>,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), CommandError> {
    check_size(cols, rows)?;
    let t = rt.terminals.get(&terminal_id)?;
    tauri::async_runtime::spawn_blocking(move || t.resize(cols, rows)).await.map_err(CommandError::join)?
}

/// Closes a terminal: a login terminal's process ends; a session terminal only detaches
/// (use `session_stop` to end a session).
#[tauri::command]
#[specta::specta]
pub async fn terminal_close(rt: State<'_, Arc<Runtime>>, terminal_id: String) -> Result<(), CommandError> {
    let t = rt.terminals.get(&terminal_id)?;
    t.close();
    if t.ended() {
        rt.terminals.remove(&terminal_id);
    }
    Ok(())
}

/// Re-attaches a view after a UI reload: session terminals replay their scrollback ring
/// (at most 2 MiB), then stream live output.
#[tauri::command]
#[specta::specta]
pub async fn terminal_attach(
    rt: State<'_, Arc<Runtime>>,
    terminal_id: String,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<TerminalInfo, CommandError> {
    let t = rt.terminals.get(&terminal_id)?;
    t.attach(on_output, Some(on_events));
    Ok(t.info())
}

/// Every terminal the core knows (to re-attach after a UI reload).
#[tauri::command]
#[specta::specta]
pub async fn terminals_list(rt: State<'_, Arc<Runtime>>) -> Result<Vec<TerminalInfo>, CommandError> {
    Ok(rt.terminals.all().iter().map(|t| t.info()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_checked() {
        assert!(check_size(2, 2).is_ok() && check_size(1000, 500).is_ok());
        for (c, r) in [(1, 30), (120, 1), (1001, 30), (120, 501), (0, 0)] {
            assert!(check_size(c, r).is_err(), "{c}x{r}");
        }
    }

    #[test]
    fn the_ring_is_bounded_and_replays_from_a_line_start() {
        let mut r = Ring::new(10);
        r.push(b"abc");
        assert_eq!(r.snapshot(), b"abc");
        r.push(b"defgh\nijk");
        assert_eq!(r.bytes.len(), 10);
        assert_eq!(r.snapshot(), b"ijk");
        r.push(&[b'x'; 25]);
        assert_eq!(r.bytes.len(), 10);
        assert_eq!(r.snapshot(), vec![b'x'; 10], "no line break: everything");
    }

    #[test]
    fn output_reaches_the_attached_channel_and_replays_on_reattach() {
        let reg = TerminalRegistry::default();
        struct NoPty;
        impl dardanus_core::PtyIo for NoPty {
            fn write_user_bytes(&self, _: &[u8]) -> dardanus_core::Result<()> {
                Ok(())
            }
            fn resize(&self, _: u16, _: u16) -> dardanus_core::Result<()> {
                Ok(())
            }
        }
        let t = reg.add_session(&SessionId::new("s1"), PtyHandle(Arc::new(NoPty)));
        // Queries in the scrollback (DA1, DSR, an OSC 11 query, kitty flags, XTVERSION,
        // DECRQM) are not replayed; rendering is.
        t.push_output(b"\x1b[c\x1b[6n\x1b]11;?\x07\x1b[?u\x1b[>0q\x1b[?2026$p");
        t.push_output(b"before\n");
        let got = Arc::new(Mutex::new(Vec::<u8>::new()));
        let sink = Arc::clone(&got);
        let ch: Channel<TerminalBytes> = Channel::new(move |body| {
            if let InvokeResponseBody::Raw(b) = body {
                sink.lock().unwrap().extend_from_slice(&b);
            }
            Ok(())
        });
        t.attach(ch, None);
        t.push_output(b"after");
        assert_eq!(&*got.lock().unwrap(), b"before\nafter");
        // Live queries reach the view (the emulator answers them).
        t.push_output(b"\x1b[6n");
        assert_eq!(&*got.lock().unwrap(), b"before\nafter\x1b[6n");
        // A query cut by the replay's end is dropped when its end arrives live.
        let t2 = reg.add_session(&SessionId::new("s2"), PtyHandle(Arc::new(NoPty)));
        t2.push_output(b"x\x1b[6");
        let got2 = Arc::new(Mutex::new(Vec::<u8>::new()));
        let sink2 = Arc::clone(&got2);
        t2.attach(
            Channel::new(move |body| {
                if let InvokeResponseBody::Raw(b) = body {
                    sink2.lock().unwrap().extend_from_slice(&b);
                }
                Ok(())
            }),
            None,
        );
        t2.push_output(b"ny\x1b[6n");
        assert_eq!(&*got2.lock().unwrap(), b"xy\x1b[6n");
        assert!(reg.session_terminal(&SessionId::new("s1")).is_some());
        assert!(reg.get(&t.id).is_ok());
        assert!(reg.get("nope").is_err());

        // Login terminals keep nothing for a replay (brief §3.2).
        let l = reg.add_login(&ProfileId::new("ab12cd34"));
        l.push_output(b"secret sign-in url");
        let got = Arc::new(Mutex::new(Vec::<u8>::new()));
        let sink = Arc::clone(&got);
        l.attach(
            Channel::new(move |body| {
                if let InvokeResponseBody::Raw(b) = body {
                    sink.lock().unwrap().extend_from_slice(&b);
                }
                Ok(())
            }),
            None,
        );
        assert!(got.lock().unwrap().is_empty());
        assert!(reg.login_of(&ProfileId::new("ab12cd34")).is_some());
        l.mark_ended(Some(1));
        assert!(reg.login_of(&ProfileId::new("ab12cd34")).is_none());
    }
}
