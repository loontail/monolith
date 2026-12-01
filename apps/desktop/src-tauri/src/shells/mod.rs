//! The user's own shell terminals in the bottom panel.
//!
//! A shell is PowerShell, Command Prompt, Git Bash or WSL on Windows, zsh, bash, fish or
//! PowerShell on macOS ([`detect`]), in a pseudo console from `monolith-pty`: an absolute
//! program, the complete environment block of [`shell_env`] (the user's default block plus
//! `TERM_PROGRAM=Monolith`, nothing from Monolith's own environment) and a kill-on-close job, so
//! closing the app ends every shell and everything it started. On Windows the bundled ConPTY is
//! used when it is there, with the inbox one as the fallback; the output is never parsed: a shell
//! is not a chat.
//!
//! - **Not a chat.** Nothing here knows about chats, profiles or sign-in, and no session
//!   module knows about shells (a source check in the tests). Chats keep no terminal;
//!   a `claude` the user types in a shell runs under their own default sign-in.
//! - **Input.** Only `shell_write`, `shell_resize` and `shell_close` reach a shell, each from
//!   a user event in the focused terminal: a key, a paste or a pointer event, or the
//!   emulator's fixed reply to a query the program printed ([`input`]). Monolith never
//!   writes into a shell on its own: no "run selection", no timers, no retries.
//! - **Output.** Bytes go to the attached view over a raw-byte channel ([`crate::termio`]).
//!   The last [`SCROLLBACK_BYTES`] stay in memory for a view that re-attaches after a UI
//!   reload (replayed without the terminal queries they hold); nothing is written to disk
//!   or logged. Logs name the shell kind and process id only, never a path or a byte.
//! - **Nothing is lost and nothing piles up.** The view says how much it has taken in
//!   (`shell_ack`, which never reaches the shell). With more than [`UNREAD_MAX`] on its way the
//!   program waits, as in any terminal that cannot keep up: a page in the tray takes output in
//!   once a second only (lib/terminal/batch.ts). A view that says nothing, such as a page that
//!   hangs, slows the program down and never stops it.
//! - **CDP.** While a debug build's webview accepts CDP without the fake CLI override, no
//!   shell starts (the same rule as for sessions and sign-in terminals).

mod detect;
mod env;
mod input;
mod setup;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use monolith_pty::replay::{QueryFilter, strip_queries};
use monolith_pty::{ConptySource, EventSink, PtyConfig, PtyError, PtyEvent, PtySession};
use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;

pub use detect::{ShellKind, ShellProgram, default_kind, detect};
pub use env::shell_env;
pub use input::{InputCause, InputCounts, is_protocol_reply};
pub use setup::{command_problem, setup_program};

use crate::runtime::CommandError;
use crate::termio::{TerminalBytes, check_size, check_write, clamp_size};

/// Output kept per shell for a re-attaching view (memory only).
pub const SCROLLBACK_BYTES: usize = 1 << 20;
/// Shells open at once (a guard against a runaway UI, not a product limit).
pub const MAX_SHELLS: usize = 32;
/// Output on its way to a view before the program waits: twice what a hidden page takes in at once.
pub const UNREAD_MAX: usize = 8 << 20;
/// The longest wait for one piece of output.
const UNREAD_WAIT: Duration = Duration::from_secs(1);

/// Where the user's default environment block comes from (lib.rs passes
/// `CreateEnvironmentBlock`; tests pass a fixed block).
pub type BaseEnv = Box<dyn Fn() -> Result<Vec<(String, String)>, String> + Send + Sync>;

/// What the folder a shell starts in adds to its block: where the command lines of Git hosts keep
/// what they know. Two names at most, no secret.
pub type FolderEnv = Box<dyn Fn(&Path) -> Vec<(String, String)> + Send + Sync>;

pub struct ShellHostConfig {
    /// The bundled `conpty.dll` (absolute) when its files are in place; `None` uses the
    /// inbox ConPTY.
    pub bundled_conpty: Option<PathBuf>,
    pub base_env: BaseEnv,
    pub tool_env: FolderEnv,
    /// A debug build's webview accepts CDP without the fake CLI override: no shell starts.
    pub cdp_blocked: bool,
}

/// What a shell reports besides its bytes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum ShellEvent {
    /// The shell ended (the user typed `exit`, or it was closed).
    #[serde(rename_all = "camelCase")]
    Exited { exit_code: Option<u32> },
}

/// A shell as the panel lists it.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    pub shell_id: String,
    pub kind: ShellKind,
    /// The folder it started in.
    pub cwd: String,
    /// The asked folder did not exist; it started in the user's home folder instead.
    pub cwd_fallback: bool,
    pub ended: bool,
    pub exit_code: Option<u32>,
    /// The write counter: writes per cause, refusals and resizes.
    pub input: InputCounts,
}

/// A detected shell for the panel's menu and the Terminal settings.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShellOption {
    pub kind: ShellKind,
    /// The absolute program (shown in Settings).
    pub program: String,
    /// The Linux distribution WSL starts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub distribution: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShellsView {
    pub shells: Vec<ShellOption>,
    /// The shell a terminal starts when the user picked none.
    pub default: Option<ShellKind>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

struct ShellState {
    output: Option<Channel<TerminalBytes>>,
    /// Sent to `output` and not taken in yet.
    unread: usize,
    /// The user ends the shell: its last output waits for nobody.
    closing: bool,
    events: Option<Channel<ShellEvent>>,
    ring: VecDeque<Vec<u8>>,
    ring_bytes: usize,
    /// A query cut by the end of the last replay, finished on the live output.
    replay_tail: Option<QueryFilter>,
    ended: Option<Option<u32>>,
    counts: InputCounts,
}

pub struct Shell {
    pub id: String,
    pub kind: ShellKind,
    pub cwd: PathBuf,
    pub cwd_fallback: bool,
    pty: Mutex<Option<Arc<PtySession>>>,
    state: Mutex<ShellState>,
    /// The view took output in, or is gone.
    taken: Condvar,
}

impl Shell {
    fn new(id: String, kind: ShellKind, cwd: PathBuf, cwd_fallback: bool) -> Shell {
        Shell {
            id,
            kind,
            cwd,
            cwd_fallback,
            pty: Mutex::new(None),
            state: Mutex::new(ShellState {
                output: None,
                unread: 0,
                closing: false,
                events: None,
                ring: VecDeque::new(),
                ring_bytes: 0,
                replay_tail: None,
                ended: None,
                counts: InputCounts::default(),
            }),
            taken: Condvar::new(),
        }
    }

    /// New output: kept in the in-memory ring and sent to the attached view. Waits while the view has
    /// too much to take in, which holds the program back (the reader pauses, monolith-pty).
    fn push_output(&self, data: &[u8]) {
        if data.is_empty() {
            return;
        }
        let mut st = lock(&self.state);
        st.ring.push_back(data.to_vec());
        st.ring_bytes += data.len();
        while st.ring_bytes > SCROLLBACK_BYTES && st.ring.len() > 1 {
            let dropped = st.ring.pop_front().map_or(0, |c| c.len());
            st.ring_bytes -= dropped;
        }
        let live = match st.replay_tail.as_mut() {
            Some(filter) => {
                let mut out = Vec::with_capacity(data.len());
                let used = filter.feed_until_ground(data, &mut out);
                if filter.is_ground() {
                    st.replay_tail = None;
                }
                out.extend_from_slice(&data[used..]);
                out
            }
            None => data.to_vec(),
        };
        let size = live.len();
        if let Some(ch) = &st.output
            && size > 0
        {
            if ch.send(TerminalBytes(live)).is_ok() {
                st.unread += size;
            } else {
                st.output = None;
            }
        }
        let too_much = |st: &mut ShellState| st.output.is_some() && !st.closing && st.unread > UNREAD_MAX;
        drop(self.taken.wait_timeout_while(st, UNREAD_WAIT, too_much).unwrap_or_else(PoisonError::into_inner));
    }

    /// The view has taken in `bytes` of what it was sent.
    pub fn ack(&self, bytes: usize) {
        let mut st = lock(&self.state);
        st.unread = st.unread.saturating_sub(bytes);
        drop(st);
        self.taken.notify_all();
    }

    /// The page with the view is gone: the shell goes on, and its output is kept for the next one.
    pub fn view_gone(&self) {
        let mut st = lock(&self.state);
        st.output = None;
        st.events = None;
        st.unread = 0;
        drop(st);
        self.taken.notify_all();
    }

    /// The shell ended: the view learns it and the session's job is released.
    fn exited(&self, exit_code: Option<u32>) {
        let pty = lock(&self.pty).take();
        let mut st = lock(&self.state);
        st.ended = Some(exit_code);
        if let Some(ev) = &st.events
            && ev.send(ShellEvent::Exited { exit_code }).is_err()
        {
            st.events = None;
        }
        drop(st);
        tracing::info!(shell = %self.id, kind = ?self.kind, exit_code = ?exit_code, "shell ended");
        drop(pty);
    }

    /// Attaches a view: the kept output first (without its terminal queries), then live
    /// output and events.
    pub fn attach(&self, output: Channel<TerminalBytes>, events: Channel<ShellEvent>) {
        let mut st = lock(&self.state);
        st.unread = 0;
        if st.ring_bytes > 0 {
            let kept: Vec<u8> = st.ring.iter().flatten().copied().collect();
            let (replay, tail) = strip_queries(&kept);
            st.replay_tail = tail;
            st.unread = replay.len();
            if !replay.is_empty() {
                let _ = output.send(TerminalBytes(replay));
            }
        }
        if let Some(code) = st.ended {
            let _ = events.send(ShellEvent::Exited { exit_code: code });
        }
        st.output = Some(output);
        st.events = Some(events);
        drop(st);
        self.taken.notify_all();
    }

    fn set_pty(&self, pty: Arc<PtySession>) {
        *lock(&self.pty) = Some(pty);
    }

    fn pty(&self) -> Result<Arc<PtySession>, CommandError> {
        lock(&self.pty).clone().ok_or_else(|| CommandError::refused("shellEnded", "the shell has ended"))
    }

    /// A write the user caused (blocking: call off the async runtime).
    pub fn write(&self, data: &[u8], cause: InputCause) -> Result<(), CommandError> {
        if cause == InputCause::Reply && !is_protocol_reply(data) {
            lock(&self.state).counts.refused += 1;
            return Err(CommandError::refused("notAReply", "only a terminal reply may be sent without a key or paste"));
        }
        let pty = self.pty()?;
        pty.write(data).map_err(|e| CommandError::refused("shellEnded", e.to_string()))?;
        lock(&self.state).counts.count(cause);
        Ok(())
    }

    /// The view's size (blocking).
    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), CommandError> {
        let pty = self.pty()?;
        pty.resize(cols, rows).map_err(|e| CommandError::invalid(e.to_string()))?;
        lock(&self.state).counts.resize += 1;
        Ok(())
    }

    /// Ends the shell and everything it started: the console closes and the job ends the
    /// process tree.
    pub fn kill(&self) {
        lock(&self.state).closing = true;
        self.taken.notify_all();
        let pty = lock(&self.pty).take();
        if let Some(pty) = pty {
            pty.close();
            // The last reference: dropping it terminates the kill-on-close job.
            drop(pty);
        }
    }

    #[cfg(test)]
    pub fn pid(&self) -> Option<u32> {
        lock(&self.pty).as_ref().map(|p| p.pid())
    }

    /// The shell and what was started in it, as far as it still runs.
    pub fn process_ids(&self) -> Vec<u32> {
        let Ok(pty) = self.pty() else { return Vec::new() };
        pty.process_ids().unwrap_or_else(|e| {
            tracing::debug!(shell = %self.id, error = %e, "the processes of a shell cannot be listed");
            Vec::new()
        })
    }

    pub fn ended(&self) -> bool {
        lock(&self.state).ended.is_some()
    }

    #[cfg(test)]
    pub fn counts(&self) -> InputCounts {
        lock(&self.state).counts
    }

    pub fn info(&self) -> ShellInfo {
        let st = lock(&self.state);
        ShellInfo {
            shell_id: self.id.clone(),
            kind: self.kind,
            cwd: self.cwd.display().to_string(),
            cwd_fallback: self.cwd_fallback,
            ended: st.ended.is_some(),
            exit_code: st.ended.flatten(),
            input: st.counts,
        }
    }
}

impl std::fmt::Debug for Shell {
    /// Ids only: never the folder or any output.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Shell").field("id", &self.id).field("kind", &self.kind).finish_non_exhaustive()
    }
}

fn sink(shell: Arc<Shell>) -> EventSink {
    Box::new(move |event| match event {
        PtyEvent::Output(bytes) => shell.push_output(&bytes),
        PtyEvent::Exited(code) => shell.exited(code),
    })
}

fn value<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

/// The user's home folder in their block: `USERPROFILE` on Windows, `HOME` elsewhere (absolute).
fn home_of(env: &[(String, String)]) -> Option<PathBuf> {
    #[cfg(windows)]
    let home = value(env, "USERPROFILE").and_then(detect::absolute_local);
    #[cfg(not(windows))]
    let home = value(env, "HOME").and_then(detect::absolute_unix);
    home
}

/// The folder a shell starts in: the asked one (absolute) when it exists, else the user's
/// home folder (`true`: it fell back).
pub fn resolve_cwd(requested: Option<&str>, env: &[(String, String)]) -> Result<(PathBuf, bool), CommandError> {
    let requested = requested.map(str::trim).filter(|s| !s.is_empty());
    if let Some(r) = requested {
        let p = PathBuf::from(r);
        if !p.is_absolute() {
            return Err(CommandError::invalid("the shell's folder must be an absolute path"));
        }
        if p.is_dir() {
            return Ok((p, false));
        }
    }
    let home = home_of(env).filter(|p| p.is_dir()).unwrap_or_else(std::env::temp_dir);
    Ok((home, requested.is_some()))
}

/// Every shell the UI may attach to.
pub struct ShellHost {
    shells: Mutex<HashMap<String, Arc<Shell>>>,
    counter: AtomicU64,
    config: ShellHostConfig,
}

impl ShellHost {
    pub fn new(config: ShellHostConfig) -> ShellHost {
        ShellHost { shells: Mutex::new(HashMap::new()), counter: AtomicU64::new(0), config }
    }

    fn base_env(&self) -> Result<Vec<(String, String)>, CommandError> {
        (self.config.base_env)().map_err(|e| {
            CommandError::new(
                crate::runtime::CommandErrorKind::Platform,
                Some("environment"),
                format!("the user's environment block is not available: {e}"),
            )
        })
    }

    /// The shells installed for the user, and the default pick (blocking).
    pub fn view(&self) -> Result<ShellsView, CommandError> {
        let found = detect(&self.base_env()?);
        Ok(ShellsView {
            default: default_kind(&found, None),
            shells: found
                .into_iter()
                .map(|s| ShellOption {
                    kind: s.kind,
                    program: s.program.display().to_string(),
                    distribution: match s.kind {
                        ShellKind::Wsl => crate::platform::wsl_distribution().ok().flatten(),
                        _ => None,
                    },
                })
                .collect(),
        })
    }

    /// Starts a shell of `kind` (the default when `None`) in `cwd` (blocking).
    pub fn open(
        &self,
        kind: Option<ShellKind>,
        cwd: Option<&str>,
        (cols, rows): (u16, u16),
        output: Channel<TerminalBytes>,
        events: Channel<ShellEvent>,
    ) -> Result<Arc<Shell>, CommandError> {
        if self.config.cdp_blocked {
            return Err(CommandError::refused(
                "devCdpActive",
                "the debug webview accepts CDP; shells start only with the fake-claude override",
            ));
        }
        let base = self.base_env()?;
        let found = detect(&base);
        let kind = kind.or_else(|| default_kind(&found, None));
        let program = found
            .into_iter()
            .find(|s| Some(s.kind) == kind)
            .ok_or_else(|| CommandError::refused("shellMissing", "that shell is not installed"))?;
        let (cwd, fallback) = resolve_cwd(cwd, &base)?;
        let env = shell_env(&base, &(self.config.tool_env)(&cwd));
        self.open_program(program, env, cwd, fallback, (cols, rows), output, events)
    }

    /// Starts the shell the user prefers (`preferred`, else the default; on Windows one that runs
    /// the line as written, on macOS after a POSIX shell ran it, [`setup_program`]) in `cwd`,
    /// running `command` first and then staying open (a new worktree's setup, [`setup`]). `extra`
    /// goes on top of the
    /// shell's own environment. The folder must be there: a setup never runs in the home folder
    /// (blocking).
    #[allow(clippy::too_many_arguments)]
    pub fn open_setup(
        &self,
        preferred: Option<ShellKind>,
        cwd: &Path,
        command: &str,
        extra: &[(String, String)],
        (cols, rows): (u16, u16),
        output: Channel<TerminalBytes>,
        events: Channel<ShellEvent>,
    ) -> Result<Arc<Shell>, CommandError> {
        if self.config.cdp_blocked {
            return Err(CommandError::refused(
                "devCdpActive",
                "the debug webview accepts CDP; shells start only with the fake-claude override",
            ));
        }
        if let Some(problem) = command_problem(command) {
            return Err(CommandError::invalid(problem));
        }
        if !cwd.is_absolute() || !cwd.is_dir() {
            return Err(CommandError::refused("folderGone", "the folder of the setup is gone"));
        }
        let base = self.base_env()?;
        let program = setup_program(&detect(&base), preferred, command)
            .ok_or_else(|| CommandError::refused("shellMissing", "no shell that runs a setup is installed"))?;
        let mut tools = (self.config.tool_env)(cwd);
        tools.extend(extra.iter().cloned());
        if program.kind == ShellKind::Wsl && !extra.is_empty() {
            tools.push(setup::wslenv_with(&base, extra.iter().map(|(name, _)| name.as_str())));
        }
        let env = shell_env(&base, &tools);
        self.open_program(program, env, cwd.to_path_buf(), false, (cols, rows), output, events)
    }

    /// Starts `program` with exactly `env` in `cwd` (blocking; [`ShellHost::open`] and tests).
    #[allow(clippy::too_many_arguments)]
    pub fn open_program(
        &self,
        program: ShellProgram,
        env: Vec<(String, String)>,
        cwd: PathBuf,
        cwd_fallback: bool,
        (cols, rows): (u16, u16),
        output: Channel<TerminalBytes>,
        events: Channel<ShellEvent>,
    ) -> Result<Arc<Shell>, CommandError> {
        if lock(&self.shells).values().filter(|s| !s.ended()).count() >= MAX_SHELLS {
            return Err(CommandError::refused("tooManyShells", format!("at most {MAX_SHELLS} shells run at once")));
        }
        let n = self.counter.fetch_add(1, Ordering::Relaxed) + 1;
        let shell = Arc::new(Shell::new(format!("sh-{n}"), program.kind, cwd.clone(), cwd_fallback));
        shell.attach(output, events);
        let (cols, rows) = clamp_size(cols, rows);
        let pty = self.spawn(&program, env, &cwd, cols, rows, &shell).map_err(|e| {
            tracing::warn!(kind = ?program.kind, error = %e, "shell did not start");
            CommandError::refused("spawnFailed", e.to_string())
        })?;
        tracing::info!(shell = %shell.id, kind = ?program.kind, pid = pty.pid(), "shell started");
        shell.set_pty(Arc::new(pty));
        lock(&self.shells).insert(shell.id.clone(), Arc::clone(&shell));
        Ok(shell)
    }

    fn spawn(
        &self,
        program: &ShellProgram,
        env: Vec<(String, String)>,
        cwd: &Path,
        cols: u16,
        rows: u16,
        shell: &Arc<Shell>,
    ) -> Result<PtySession, PtyError> {
        let mut config =
            PtyConfig::new(program.program.clone(), program.args.clone(), env, cwd.to_path_buf(), ConptySource::Inbox);
        config.raw_tail.clone_from(&program.raw_tail);
        config.cols = cols;
        config.rows = rows;
        config.job = true;
        config.breakaway_ok = false;
        if let Some(dll) = &self.config.bundled_conpty {
            config.conpty = ConptySource::Bundled(dll.clone());
            match PtySession::spawn(config.clone(), sink(Arc::clone(shell))) {
                Ok(s) => return Ok(s),
                Err(e @ (PtyError::Config(_) | PtyError::Spawn(_))) => return Err(e),
                Err(e) => tracing::warn!(error = %e, "bundled ConPTY failed for a shell; using the inbox ConPTY"),
            }
        }
        config.conpty = ConptySource::Inbox;
        PtySession::spawn(config, sink(Arc::clone(shell)))
    }

    pub fn get(&self, id: &str) -> Result<Arc<Shell>, CommandError> {
        lock(&self.shells).get(id).cloned().ok_or_else(|| CommandError::not_found(format!("no shell {id}")))
    }

    pub fn remove(&self, id: &str) -> Option<Arc<Shell>> {
        lock(&self.shells).remove(id)
    }

    pub fn all(&self) -> Vec<Arc<Shell>> {
        let mut all: Vec<Arc<Shell>> = lock(&self.shells).values().cloned().collect();
        all.sort_by_key(|s| s.id.trim_start_matches("sh-").parse::<u64>().unwrap_or(u64::MAX));
        all
    }

    /// The page is gone (it is loaded again): its views with it.
    pub fn views_gone(&self) {
        for shell in self.all() {
            shell.view_gone();
        }
    }

    /// On app exit: every shell and its process tree ends.
    pub fn close_all(&self) {
        let shells: Vec<Arc<Shell>> = lock(&self.shells).drain().map(|(_, s)| s).collect();
        if !shells.is_empty() {
            tracing::info!(shells = shells.len(), "ending the shells on exit");
        }
        for s in shells {
            s.kill();
        }
    }
}

// ---------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------

/// The shells installed for the user, and the default one (reads only).
#[tauri::command]
#[specta::specta]
pub async fn shells_detect(host: State<'_, Arc<ShellHost>>) -> Result<ShellsView, CommandError> {
    let host = Arc::clone(&host);
    tauri::async_runtime::spawn_blocking(move || host.view()).await.map_err(CommandError::join)?
}

/// Starts one of the user's shells (the user opened the panel or clicked New terminal):
/// `kind` (the default when null) in `cwd` (the chat's, worktree's or project's folder;
/// the home folder when null or gone).
#[tauri::command]
#[specta::specta]
pub async fn shell_open(
    host: State<'_, Arc<ShellHost>>,
    kind: Option<ShellKind>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<ShellEvent>,
) -> Result<ShellInfo, CommandError> {
    let host = Arc::clone(&host);
    tauri::async_runtime::spawn_blocking(move || {
        host.open(kind, cwd.as_deref(), (cols, rows), on_output, on_events).map(|s| s.info())
    })
    .await
    .map_err(CommandError::join)?
}

/// Writes what the user caused in the focused shell terminal: typing, a paste, a pointer
/// report, or the emulator's reply to a query the program printed (`cause`).
#[tauri::command]
#[specta::specta]
pub async fn shell_write(
    host: State<'_, Arc<ShellHost>>,
    shell_id: String,
    data: String,
    cause: InputCause,
) -> Result<(), CommandError> {
    check_write(&data)?;
    let shell = host.get(&shell_id)?;
    if data.is_empty() {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || shell.write(data.as_bytes(), cause))
        .await
        .map_err(CommandError::join)?
}

/// The view of a shell has taken in `bytes` of its output: more may come (flow control). Nothing
/// reaches the shell.
#[tauri::command]
#[specta::specta]
pub async fn shell_ack(host: State<'_, Arc<ShellHost>>, shell_id: String, bytes: u32) -> Result<(), CommandError> {
    host.get(&shell_id)?.ack(usize::try_from(bytes).unwrap_or(usize::MAX));
    Ok(())
}

/// Resizes a shell to its view (columns and rows).
#[tauri::command]
#[specta::specta]
pub async fn shell_resize(
    host: State<'_, Arc<ShellHost>>,
    shell_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), CommandError> {
    check_size(cols, rows)?;
    let shell = host.get(&shell_id)?;
    tauri::async_runtime::spawn_blocking(move || shell.resize(cols, rows)).await.map_err(CommandError::join)?
}

/// Ends a shell and its process tree (the user's Kill or the tab's close button).
#[tauri::command]
#[specta::specta]
pub async fn shell_close(host: State<'_, Arc<ShellHost>>, shell_id: String) -> Result<(), CommandError> {
    let shell = host.remove(&shell_id).ok_or_else(|| CommandError::not_found(format!("no shell {shell_id}")))?;
    tauri::async_runtime::spawn_blocking(move || shell.kill()).await.map_err(CommandError::join)?;
    Ok(())
}

/// Re-attaches a view to a shell after a UI reload: its kept output (without the terminal
/// queries in it), then live output and events.
#[tauri::command]
#[specta::specta]
pub async fn shell_attach(
    host: State<'_, Arc<ShellHost>>,
    shell_id: String,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<ShellEvent>,
) -> Result<ShellInfo, CommandError> {
    let shell = host.get(&shell_id)?;
    shell.attach(on_output, on_events);
    Ok(shell.info())
}

/// Every shell the core runs (to re-attach after a UI reload).
#[tauri::command]
#[specta::specta]
pub async fn shells_list(host: State<'_, Arc<ShellHost>>) -> Result<Vec<ShellInfo>, CommandError> {
    Ok(host.all().iter().map(|s| s.info()).collect())
}

#[cfg(test)]
mod tests;
