//! Sign-in terminals (brief §5.2, §6.2; ADR 0008). Chats have no terminal: the only
//! consoles left are the CLI's own sign-ins, either as an embedded console (the fallback)
//! or as a no-console `claude auth login` (or `claude mcp login`, W3-02a) whose state the
//! dialog shows (docs/design/chat-structured.md §6, docs/design/extensions.md).
//!
//! Console output reaches the UI over one `tauri::ipc::Channel` per terminal as raw bytes
//! (`InvokeResponseBody::Raw`, an ArrayBuffer in JS; never JSON number arrays, never
//! `emit`). Nothing is kept for a replay and nothing is parsed or logged: the sign-in is
//! never recorded (brief §3.2). The no-console sign-in has no output at all.
//!
//! Every write here is the user's own typing in the sign-in console ([`terminal_write`]).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use dardanus_adapter_claude::signin::LoginProcess;
use dardanus_core::{ProfileId, SessionId};
use dardanus_pty::PtySession;
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::{Channel, InvokeResponseBody, IpcResponse};

use crate::profiles::ProfileView;
use crate::runtime::{CommandError, Runtime};

/// Largest `terminal_write` (the user's typing or a paste in the sign-in console).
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

/// Terminal sizes the UI may ask for (columns, rows), clamped for a start.
pub fn clamp_size(cols: u16, rows: u16) -> (u16, u16) {
    (cols.clamp(MIN_SIZE, MAX_COLS), rows.clamp(MIN_SIZE, MAX_ROWS))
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

/// How a sign-in runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LoginMode {
    /// `claude auth login` without a console: the CLI opens the browser; the dialog
    /// shows "Continue in your browser" until it exits.
    Browser,
    /// The CLI's own sign-in in an embedded console (the fallback).
    Console,
}

/// Things a terminal reports besides its bytes.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum TerminalEvent {
    /// The program set the terminal title. Not sent at present: the sign-in output is
    /// never parsed (brief §3.2).
    #[allow(dead_code)]
    #[serde(rename_all = "camelCase")]
    Title { title: String },
    /// Not sent at present (see `Title`).
    #[allow(dead_code)]
    Bell,
    /// The sign-in process runs (sent first, for both modes).
    #[serde(rename_all = "camelCase")]
    Started { mode: LoginMode },
    /// The process ended.
    #[serde(rename_all = "camelCase")]
    Exited { exit_code: Option<u32> },
    /// The sign-in check that runs after the process ended.
    #[serde(rename_all = "camelCase")]
    SignIn { profile: Box<ProfileView> },
    /// An MCP sign-in ended with 0 and the chat reconnected the server (W3-02a): its status
    /// after the reconnect (`None` when the reconnect failed or the chat stopped).
    #[serde(rename_all = "camelCase")]
    McpReconnected { status: Option<String> },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum TerminalKind {
    /// Not used any more: chats have no terminal (ADR 0008). Kept so the shape the old
    /// session UI knows stays valid until that UI is replaced.
    #[allow(dead_code)]
    #[serde(rename_all = "camelCase")]
    Session { session_id: SessionId },
    #[serde(rename_all = "camelCase")]
    Login { profile_id: ProfileId, mode: LoginMode },
    /// `claude mcp login <server>` for a chat's MCP server (W3-02a), in either mode.
    #[serde(rename_all = "camelCase")]
    McpSignIn { session_id: SessionId, profile_id: ProfileId, server: String, mode: LoginMode },
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    pub terminal_id: String,
    pub kind: TerminalKind,
    /// The process has ended.
    pub ended: bool,
}

enum Io {
    Console(OnceLock<Arc<PtySession>>),
    Browser(OnceLock<Arc<LoginProcess>>),
}

struct TermState {
    output: Option<Channel<TerminalBytes>>,
    events: Option<Channel<TerminalEvent>>,
    ended: Option<Option<u32>>,
    started: bool,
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
    fn new(id: String, kind: TerminalKind, io: Io) -> Terminal {
        Terminal {
            id,
            kind,
            io,
            state: Mutex::new(TermState { output: None, events: None, ended: None, started: false }),
        }
    }

    fn mode(&self) -> LoginMode {
        match self.io {
            Io::Console(_) => LoginMode::Console,
            Io::Browser(_) => LoginMode::Browser,
        }
    }

    /// New output: to the attached view only (nothing is kept).
    pub fn push_output(&self, data: &[u8]) {
        let mut st = lock(&self.state);
        if let Some(ch) = &st.output
            && ch.send(TerminalBytes(data.to_vec())).is_err()
        {
            st.output = None;
        }
    }

    pub fn send_event(&self, event: TerminalEvent) {
        let mut st = lock(&self.state);
        if matches!(event, TerminalEvent::Started { .. }) {
            st.started = true;
        }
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

    /// Attaches a view: live output and events from now on (a re-attached view gets
    /// `started` again, then `exited` if the process already ended).
    pub fn attach(&self, output: Channel<TerminalBytes>, events: Option<Channel<TerminalEvent>>) {
        let mut st = lock(&self.state);
        st.output = Some(output);
        if let Some(ev) = events {
            if st.started {
                let _ = ev.send(TerminalEvent::Started { mode: self.mode() });
            }
            if let Some(code) = st.ended {
                let _ = ev.send(TerminalEvent::Exited { exit_code: code });
            }
            st.events = Some(ev);
        }
    }

    /// The user's typing in the sign-in console (blocking; call off the async runtime).
    pub fn write(&self, data: &[u8]) -> Result<(), CommandError> {
        match &self.io {
            Io::Console(p) => match p.get() {
                Some(pty) => pty.write(data).map_err(|e| CommandError::refused("terminalClosed", e.to_string())),
                None => Err(CommandError::refused("terminalStarting", "the terminal is still starting")),
            },
            Io::Browser(_) => Err(CommandError::refused("noConsole", "this sign-in runs without a console")),
        }
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), CommandError> {
        match &self.io {
            Io::Console(p) => match p.get() {
                Some(pty) => pty.resize(cols, rows).map_err(|e| CommandError::invalid(e.to_string())),
                None => Ok(()),
            },
            Io::Browser(_) => Ok(()),
        }
    }

    /// Ends the sign-in (the user's cancel): the console closes, or the no-console
    /// process ends through its job.
    pub fn close(&self) {
        match &self.io {
            Io::Console(p) => {
                if let Some(pty) = p.get() {
                    pty.close();
                }
            }
            Io::Browser(p) => {
                if let Some(login) = p.get() {
                    login.terminate();
                }
            }
        }
    }

    pub fn info(&self) -> TerminalInfo {
        TerminalInfo { terminal_id: self.id.clone(), kind: self.kind.clone(), ended: self.ended() }
    }

    fn set_console(&self, pty: Arc<PtySession>) {
        if let Io::Console(cell) = &self.io {
            let _ = cell.set(pty);
        }
    }

    fn set_browser(&self, login: Arc<LoginProcess>) {
        if let Io::Browser(cell) = &self.io {
            let _ = cell.set(login);
        }
    }
}

/// Every sign-in terminal the UI may attach to.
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

    /// A sign-in of `profile` in `mode` (its process is set once it runs).
    pub fn add_login(&self, profile: &ProfileId, mode: LoginMode) -> Arc<Terminal> {
        self.add("lt", TerminalKind::Login { profile_id: profile.clone(), mode }, mode)
    }

    /// An MCP sign-in of a chat's server (W3-02a; its process is set once it runs).
    pub fn add_mcp_sign_in(
        &self,
        session: &SessionId,
        profile: &ProfileId,
        server: &str,
        mode: LoginMode,
    ) -> Arc<Terminal> {
        let kind = TerminalKind::McpSignIn {
            session_id: session.clone(),
            profile_id: profile.clone(),
            server: server.to_string(),
            mode,
        };
        self.add("mt", kind, mode)
    }

    fn add(&self, prefix: &str, kind: TerminalKind, mode: LoginMode) -> Arc<Terminal> {
        let id = self.next_id(prefix);
        let io = match mode {
            LoginMode::Console => Io::Console(OnceLock::new()),
            LoginMode::Browser => Io::Browser(OnceLock::new()),
        };
        let t = Arc::new(Terminal::new(id.clone(), kind, io));
        lock(&self.terminals).insert(id, Arc::clone(&t));
        t
    }

    /// The open MCP sign-in of a profile, if any (one at a time per profile).
    pub fn mcp_sign_in_of(&self, profile: &ProfileId) -> Option<Arc<Terminal>> {
        lock(&self.terminals)
            .values()
            .find(|t| {
                matches!(&t.kind, TerminalKind::McpSignIn { profile_id, .. } if profile_id == profile) && !t.ended()
            })
            .cloned()
    }

    pub fn set_login_pty(&self, terminal: &Terminal, pty: Arc<PtySession>) {
        terminal.set_console(pty);
    }

    pub fn set_login_process(&self, terminal: &Terminal, login: Arc<LoginProcess>) {
        terminal.set_browser(login);
    }

    pub fn get(&self, id: &str) -> Result<Arc<Terminal>, CommandError> {
        lock(&self.terminals).get(id).cloned().ok_or_else(|| CommandError::not_found(format!("no terminal {id}")))
    }

    pub fn remove(&self, id: &str) -> Option<Arc<Terminal>> {
        lock(&self.terminals).remove(id)
    }

    /// The open sign-in of a profile, if any.
    pub fn login_of(&self, profile: &ProfileId) -> Option<Arc<Terminal>> {
        lock(&self.terminals)
            .values()
            .find(|t| matches!(&t.kind, TerminalKind::Login { profile_id, .. } if profile_id == profile) && !t.ended())
            .cloned()
    }

    pub fn all(&self) -> Vec<Arc<Terminal>> {
        lock(&self.terminals).values().cloned().collect()
    }
}

/// Writes the user's typing (xterm.js `onData`, UTF-8 text) to the sign-in console.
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

/// Resizes the sign-in console (columns and rows of the view).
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

/// Ends a sign-in (the user's cancel): its process ends; the check still runs.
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

/// Re-attaches a view to a sign-in that is still running (after a UI reload): live
/// output and events from now on (nothing is replayed).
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

/// Every sign-in the core knows (to re-attach after a UI reload).
#[tauri::command]
#[specta::specta]
pub async fn terminals_list(rt: State<'_, Arc<Runtime>>) -> Result<Vec<TerminalInfo>, CommandError> {
    Ok(rt.terminals.all().iter().map(|t| t.info()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_checked_and_clamped() {
        assert!(check_size(2, 2).is_ok() && check_size(1000, 500).is_ok());
        for (c, r) in [(1, 30), (120, 1), (1001, 30), (120, 501), (0, 0)] {
            assert!(check_size(c, r).is_err(), "{c}x{r}");
        }
        assert_eq!(clamp_size(0, 0), (2, 2));
        assert_eq!(clamp_size(5000, 5000), (1000, 500));
        assert_eq!(clamp_size(120, 30), (120, 30));
    }

    #[test]
    fn sign_in_terminals_keep_nothing_and_report_their_mode() {
        let reg = TerminalRegistry::default();
        let l = reg.add_login(&ProfileId::new("ab12cd34"), LoginMode::Console);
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
        assert!(got.lock().unwrap().is_empty(), "no replay of the sign-in (brief §3.2)");
        l.push_output(b"live");
        assert_eq!(&*got.lock().unwrap(), b"live");
        assert!(reg.login_of(&ProfileId::new("ab12cd34")).is_some());
        assert!(reg.get(&l.id).is_ok() && reg.get("nope").is_err());
        l.mark_ended(Some(1));
        assert!(reg.login_of(&ProfileId::new("ab12cd34")).is_none());

        let b = reg.add_login(&ProfileId::new("zz99yy88"), LoginMode::Browser);
        assert_eq!(
            b.info().kind,
            TerminalKind::Login { profile_id: ProfileId::new("zz99yy88"), mode: LoginMode::Browser }
        );
        assert_eq!(b.write(b"x").unwrap_err().code.as_deref(), Some("noConsole"));
        assert!(b.resize(80, 24).is_ok());
        let v = serde_json::to_value(TerminalEvent::Started { mode: LoginMode::Browser }).unwrap();
        assert_eq!(v, serde_json::json!({ "type": "started", "mode": "browser" }));
    }
}
