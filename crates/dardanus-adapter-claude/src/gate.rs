//! The input gate (brief §4.2, corrected by B2 HOOK-02, HOOK-03, HOOK-07, HOOK-10,
//! TERM-57, TERM-59, TERM-69, TERM-76, TERM-78, TERM-85, CLM-28..32, CLO-42, POL-27) and
//! the rules for the bytes Dardanus writes from the input box (ADR 0003 T5, T6).
//!
//! [`InputGate`] is a pure state machine: the runtime feeds it observations (hooks, OSC
//! 7501, statusline, process lifecycle, user actions) and asks [`InputGate::decide`]
//! before writing the text and again before writing Enter. Primary signals are an open
//! decision request and OSC 7501 `blocked`; dialog notifications are a lagging backstop
//! (they fire ~6 s after a dialog appears). When the state is unknown the gate holds and
//! the UI shows the terminal. The gate never writes anything itself (hard constraint 4).
//!
//! Anything that holds the box (a hand-back, a dialog notification, typing in the
//! terminal, a usage limit, vim NORMAL mode) is released only by evidence that the main
//! session is at its prompt or past the dialog: a main-agent `UserPromptSubmit`, `Stop`
//! or `StopFailure` ([`hook_observation`]), or OSC 7501 from the pseudo console leaving
//! `blocked` (or reporting idle/done at the end of a running turn). Tool events never
//! release a hold: subagents and parallel tool calls keep running while a dialog is open
//! in the TUI. Subagent events (`agent_id` set), the statusline and the mod never release
//! anything; they may only add a hold. Whatever holds the session's bridge token can forge
//! bridge traffic (ADR 0003 T1), so bridge data can close the gate but never reopen it
//! past a dialog.

use std::collections::BTreeSet;

use dardanus_core::{RequestId, Timestamp};
use dardanus_pty::StatusReport;
use serde_json::Value;

/// Without a main-session `SessionStart` this long after spawn while OSC 7501 does not
/// report waiting, the bridge is considered silent (brief A.10; ADR 0003 T4).
pub const SILENT_BRIDGE_MS: i64 = 10_000;

/// OSC 7501 root-record state (Program Status Protocol rev 0.4).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OscState {
    Idle,
    Working,
    Done,
    /// `kind` is permission, question, auth or another value (unknown kinds count as absent).
    Blocked(Option<String>),
    Error,
}

impl OscState {
    /// The root record (no `id`) of a report; `None` for task records, `clear` and
    /// unknown states (discarded per the spec).
    pub fn from_report(report: &StatusReport) -> Option<Option<OscState>> {
        if report.get("id").is_some_and(|id| !id.is_empty()) {
            return None;
        }
        let kind = report.get("kind").filter(|k| matches!(*k, "permission" | "question" | "auth")).map(str::to_string);
        match report.get("state")? {
            "idle" => Some(Some(OscState::Idle)),
            "working" => Some(Some(OscState::Working)),
            "done" => Some(Some(OscState::Done)),
            "blocked" => Some(Some(OscState::Blocked(kind))),
            "error" => Some(Some(OscState::Error)),
            "clear" => Some(None),
            _ => None,
        }
    }
}

/// Something the runtime saw.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Observation {
    ProcessStarted,
    ProcessExited,
    /// `SessionStart` arrived; `agent_id` set means a subagent's, which does not count.
    SessionStart {
        agent_id: Option<String>,
    },
    DecisionOpened(RequestId),
    /// `decided = false`: answered in the terminal or timed out; the TUI dialog is
    /// presumably still open, so the gate stays closed until fresh evidence (B2 HOOK-02).
    DecisionClosed {
        request: RequestId,
        decided: bool,
    },
    /// A Notification hook with its `notification_type` (any agent). Dialog types hold the
    /// box; no notification releases a hold.
    Notification(String),
    /// An OSC 7501 root-record state from the pseudo console; `None` = cleared.
    Osc(Option<OscState>),
    /// Statusline `vim.mode` (`None` when vim mode is off). A mode other than INSERT holds
    /// the box; INSERT or off releases that hold only at the next main-session turn event.
    VimMode(Option<String>),
    /// The main agent's `UserPromptSubmit` (a turn starts or a queued message was delivered).
    TurnStarted,
    /// The main agent's `Stop`.
    TurnCompleted,
    /// `StopFailure` with its `error` value; `main` = no `agent_id`.
    TurnFailed {
        error: String,
        main: bool,
    },
    /// The mod's `turn.complete` / `session.stop`: the turn is over for Interrupt and the
    /// working state, but no hold is released (the mod is bridge data).
    TurnEnded,
    /// A heuristic says the TUI shows a screen Dardanus cannot represent (agent view,
    /// a `/bg` send, a usage-limit menu, a survey).
    DialogShown(String),
    DialogHidden,
    /// The user typed in the terminal pane since the last turn event (B2 CLO-42).
    UserTypedInTerminal,
    /// A key or action Dardanus relies on is rebound in the profile's keybindings (TERM-69).
    CustomKeybindings(bool),
}

/// The gate observation of one hook, if any. Only main-agent events (no `agent_id`) count
/// as turn evidence; tool events are not observed at all (see the module docs).
pub fn hook_observation(event: &str, body: &Value) -> Option<Observation> {
    let main = body.get("agent_id").is_none_or(Value::is_null);
    match event {
        "UserPromptSubmit" if main => Some(Observation::TurnStarted),
        "Stop" if main => Some(Observation::TurnCompleted),
        "StopFailure" => {
            let error = body.get("error").and_then(Value::as_str).unwrap_or("unknown").to_string();
            Some(Observation::TurnFailed { error, main })
        }
        "Notification" => {
            body.get("notification_type").and_then(Value::as_str).map(|k| Observation::Notification(k.to_string()))
        }
        _ => None,
    }
}

/// Why nothing is written.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HoldReason {
    NotRunning,
    /// Before this launch's `SessionStart` (trust, login or onboarding screens).
    NotStarted,
    /// No `SessionStart` within [`SILENT_BRIDGE_MS`]: show the terminal, degrade.
    BridgeSilent,
    CustomKeybindings,
    DecisionOpen,
    /// A request closed without a decision; answer the prompt in the terminal first.
    AnsweredInTerminal,
    Dialog(String),
    /// A dialog notification since the last turn event.
    Notification(String),
    /// OSC 7501 reports blocked (with its kind).
    TerminalBlocked(Option<String>),
    /// A usage-limit or billing stop, or `quota_auto_resume_stale`, since the last prompt.
    UsageLimit,
    /// Vim editor mode is on and not in INSERT.
    VimMode(String),
    /// The user typed in the terminal; the TUI may show a dialog.
    TerminalInput,
    /// Interrupt only: no turn is in progress.
    NoTurnRunning,
}

impl HoldReason {
    /// A stable code for the UI, which words the message itself.
    pub fn code(&self) -> &'static str {
        match self {
            HoldReason::NotRunning => "notRunning",
            HoldReason::NotStarted => "notStarted",
            HoldReason::BridgeSilent => "bridgeSilent",
            HoldReason::CustomKeybindings => "customKeybindings",
            HoldReason::DecisionOpen => "decisionOpen",
            HoldReason::AnsweredInTerminal => "answeredInTerminal",
            HoldReason::Dialog(_) => "dialog",
            HoldReason::Notification(_) => "notification",
            HoldReason::TerminalBlocked(_) => "terminalBlocked",
            HoldReason::UsageLimit => "usageLimit",
            HoldReason::VimMode(_) => "vimMode",
            HoldReason::TerminalInput => "terminalInput",
            HoldReason::NoTurnRunning => "noTurnRunning",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GateDecision {
    /// At the prompt: write now.
    Send,
    /// Working: the CLI queues the message.
    Queue,
    Hold(HoldReason),
}

#[derive(Clone, Debug, Default)]
pub struct InputGate {
    running: bool,
    started_at: Option<Timestamp>,
    session_started: bool,
    open: BTreeSet<RequestId>,
    closed_undecided: bool,
    dialog_notification: Option<String>,
    osc: Option<OscState>,
    /// OSC 7501 reported blocked while (or since) a hand-back or dialog hold was set: its
    /// leaving `blocked` then releases those holds.
    osc_blocked_since_hold: bool,
    /// The latest statusline `vim.mode`.
    vim_mode: Option<String>,
    /// A non-INSERT vim mode was reported; released at a main-session turn event.
    vim_hold: Option<String>,
    turn_running: bool,
    usage_limit: bool,
    dialog: Option<String>,
    typed_in_terminal: bool,
    custom_keybindings: bool,
}

impl InputGate {
    pub fn new() -> InputGate {
        InputGate::default()
    }

    /// Feeds one observation made at `now`.
    pub fn observe(&mut self, observation: Observation, now: Timestamp) {
        match observation {
            Observation::ProcessStarted => {
                *self = InputGate { custom_keybindings: self.custom_keybindings, ..InputGate::default() };
                self.running = true;
                self.started_at = Some(now);
            }
            Observation::ProcessExited => {
                self.running = false;
                self.open.clear();
                self.turn_running = false;
            }
            Observation::SessionStart { agent_id } => {
                if agent_id.is_none() {
                    self.session_started = true;
                }
            }
            Observation::DecisionOpened(id) => {
                self.open.insert(id);
            }
            Observation::DecisionClosed { request, decided } => {
                self.open.remove(&request);
                if !decided {
                    // The TUI dialog that takes over may already be reported as blocked.
                    self.osc_blocked_since_hold =
                        (self.osc_blocked_since_hold && self.has_dialog_hold()) || self.osc_blocked();
                    self.closed_undecided = true;
                }
            }
            Observation::Notification(kind) => match kind.as_str() {
                "permission_prompt" | "elicitation_dialog" | "elicitation_url_dialog" | "agent_needs_input" => {
                    self.osc_blocked_since_hold =
                        (self.osc_blocked_since_hold && self.has_dialog_hold()) || self.osc_blocked();
                    self.dialog_notification = Some(kind);
                }
                // `elicitation_complete` / `elicitation_response` may be another agent's
                // while the main TUI still shows a dialog: they release nothing.
                "quota_auto_resume_stale" => self.usage_limit = true,
                // The CLI continued on its own; the usage-limit hold stays until the main
                // turn ends or the next prompt.
                "quota_auto_resume_fired" => self.turn_running = true,
                _ => {}
            },
            Observation::Osc(state) => {
                let was_blocked = self.osc_blocked();
                if matches!(state, Some(OscState::Blocked(_))) {
                    self.osc_blocked_since_hold = true;
                } else if was_blocked && self.osc_blocked_since_hold {
                    // OSC 7501 left Blocked after a hand-back or a dialog notification:
                    // the TUI dialog is gone (evidence from the pseudo console).
                    self.release_dialog_holds();
                }
                if matches!(state, Some(OscState::Idle | OscState::Done)) && self.turn_running {
                    // No hook fires on Esc: OSC 7501 idle/done ends a running turn (brief
                    // A.2; B2 CLN-80) and the TUI is at its prompt. A dialog the user
                    // opened by typing has no OSC signal, so `typed_in_terminal` stays.
                    self.turn_running = false;
                    self.release_dialog_holds();
                }
                self.osc = state;
            }
            Observation::VimMode(mode) => {
                if let Some(m) = &mode
                    && m != "INSERT"
                {
                    self.vim_hold = Some(m.clone());
                }
                self.vim_mode = mode;
            }
            Observation::TurnStarted => {
                self.turn_running = true;
                self.main_turn_event();
            }
            Observation::TurnCompleted => {
                self.turn_running = false;
                self.main_turn_event();
            }
            Observation::TurnFailed { error, main } => {
                if main {
                    self.turn_running = false;
                    self.main_turn_event();
                }
                if matches!(error.as_str(), "rate_limit" | "billing_error") {
                    self.usage_limit = true;
                }
            }
            Observation::TurnEnded => self.turn_running = false,
            Observation::DialogShown(what) => self.dialog = Some(what),
            Observation::DialogHidden => self.dialog = None,
            Observation::UserTypedInTerminal => self.typed_in_terminal = true,
            Observation::CustomKeybindings(on) => self.custom_keybindings = on,
        }
    }

    fn osc_blocked(&self) -> bool {
        matches!(self.osc, Some(OscState::Blocked(_)))
    }

    fn has_dialog_hold(&self) -> bool {
        self.closed_undecided || self.dialog_notification.is_some()
    }

    fn release_dialog_holds(&mut self) {
        self.dialog_notification = None;
        self.closed_undecided = false;
        self.osc_blocked_since_hold = false;
    }

    /// A main-session turn event: the TUI is at its prompt or runs a turn, so dialog
    /// notifications, hand-backs, terminal typing, a usage limit and a vim mode that is
    /// back to INSERT are stale now.
    fn main_turn_event(&mut self) {
        self.release_dialog_holds();
        self.typed_in_terminal = false;
        self.usage_limit = false;
        if self.vim_mode.as_deref().is_none_or(|m| m == "INSERT") {
            self.vim_hold = None;
        }
    }

    /// May input-box text be written now? Call before the text and again before Enter.
    pub fn decide(&self, now: Timestamp) -> GateDecision {
        if let Some(reason) = self.hold_reason(now) {
            return GateDecision::Hold(reason);
        }
        if self.turn_running || matches!(self.osc, Some(OscState::Working)) {
            GateDecision::Queue
        } else {
            GateDecision::Send
        }
    }

    fn hold_reason(&self, now: Timestamp) -> Option<HoldReason> {
        if !self.running {
            return Some(HoldReason::NotRunning);
        }
        if !self.session_started {
            let silent = self.started_at.is_some_and(|t| now.0 - t.0 >= SILENT_BRIDGE_MS)
                && !matches!(self.osc, Some(OscState::Blocked(_)));
            return Some(if silent { HoldReason::BridgeSilent } else { HoldReason::NotStarted });
        }
        if self.custom_keybindings {
            return Some(HoldReason::CustomKeybindings);
        }
        if !self.open.is_empty() {
            return Some(HoldReason::DecisionOpen);
        }
        if self.closed_undecided {
            return Some(HoldReason::AnsweredInTerminal);
        }
        if let Some(d) = &self.dialog {
            return Some(HoldReason::Dialog(d.clone()));
        }
        if let Some(n) = &self.dialog_notification {
            return Some(HoldReason::Notification(n.clone()));
        }
        if let Some(OscState::Blocked(kind)) = &self.osc {
            return Some(HoldReason::TerminalBlocked(kind.clone()));
        }
        if self.usage_limit {
            return Some(HoldReason::UsageLimit);
        }
        if let Some(mode) = &self.vim_hold {
            return Some(HoldReason::VimMode(mode.clone()));
        }
        if self.typed_in_terminal {
            return Some(HoldReason::TerminalInput);
        }
        None
    }

    /// May Interrupt (one lone Esc after a click) be sent now? Only while a turn is in
    /// progress, nothing is open, no usage-limit wait, and not in vim INSERT (where the
    /// first Esc only switches mode) (B2 TERM-59).
    pub fn can_interrupt(&self, now: Timestamp) -> Result<(), HoldReason> {
        if !self.running {
            return Err(HoldReason::NotRunning);
        }
        if !self.turn_running {
            return Err(HoldReason::NoTurnRunning);
        }
        match self.hold_reason(now) {
            None | Some(HoldReason::TerminalInput) => {}
            Some(reason) => return Err(reason),
        }
        if self.vim_mode.as_deref() == Some("INSERT") {
            return Err(HoldReason::VimMode("INSERT".into()));
        }
        Ok(())
    }

    /// True when no `SessionStart` arrived in time (degrade to terminal-only, show it).
    pub fn bridge_silent(&self, now: Timestamp) -> bool {
        matches!(self.hold_reason(now), Some(HoldReason::BridgeSilent))
    }

    pub fn is_turn_running(&self) -> bool {
        self.turn_running
    }
}

// ---------------------------------------------------------------------------------------
// The text writer
// ---------------------------------------------------------------------------------------

pub const PASTE_START: &[u8] = b"\x1b[200~";
pub const PASTE_END: &[u8] = b"\x1b[201~";
/// Enter (`chat:submit`); written separately after the gate re-check.
pub const ENTER: &[u8] = b"\r";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum InputWarning {
    /// The user's own text starts with `!`: a shell command, run without Claude's approval.
    ShellMode,
    /// The text starts with `/`: a slash command.
    SlashCommand,
    /// A trailing backslash: Enter adds a newline instead of submitting (TERM-57).
    TrailingBackslash,
    /// Invisible format characters were removed (the CLI strips them on Enter, CLM-29).
    InvisibleRemoved,
    /// Control characters were removed (CLM-32).
    ControlsRemoved,
    /// Tabs in typed text became spaces (a typed Tab is a TUI key: autocomplete).
    TabsExpanded,
}

impl InputWarning {
    /// A stable code for the UI.
    pub fn code(&self) -> &'static str {
        match self {
            InputWarning::ShellMode => "shellMode",
            InputWarning::SlashCommand => "slashCommand",
            InputWarning::TrailingBackslash => "trailingBackslash",
            InputWarning::InvisibleRemoved => "invisibleRemoved",
            InputWarning::ControlsRemoved => "controlsRemoved",
            InputWarning::TabsExpanded => "tabsExpanded",
        }
    }
}

/// The bytes for one input-box send.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PreparedInput {
    /// One PTY write: typed text (newlines as Ctrl+J), or a bracketed paste.
    pub body: Vec<u8>,
    /// Written only after [`InputGate::decide`] allows it again.
    pub enter: Vec<u8>,
    pub bracketed: bool,
    /// A leading space was added to text the user did not type (ADR 0003 T6).
    pub neutralized: bool,
    pub warnings: Vec<InputWarning>,
    /// The text as sent, for the `UserPromptSubmit` delivery check.
    pub expected_prompt: String,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum PrepareError {
    #[error("nothing to send")]
    Empty,
    #[error("text the user did not type may not start with '!' (it would run a shell command)")]
    WouldEnterShellMode,
}

fn is_invisible(c: char) -> bool {
    matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}' | '\u{00AD}')
}

/// Normalizes newlines (CRLF and lone CR to LF), drops ESC and other C0/C1 controls
/// except tab and newline, and removes invisible format characters. `expand_tabs`
/// replaces tabs with four spaces (for typed text).
fn sanitize(text: &str, expand_tabs: bool, warnings: &mut Vec<InputWarning>) -> String {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::with_capacity(text.len());
    let (mut controls, mut invisible, mut tabs) = (false, false, false);
    for c in text.chars() {
        if c == '\t' && expand_tabs {
            tabs = true;
            out.push_str("    ");
        } else if c == '\n' || c == '\t' {
            out.push(c);
        } else if c.is_control() {
            controls = true;
        } else if is_invisible(c) {
            invisible = true;
        } else {
            out.push(c);
        }
    }
    if controls {
        warnings.push(InputWarning::ControlsRemoved);
    }
    if invisible {
        warnings.push(InputWarning::InvisibleRemoved);
    }
    if tabs {
        warnings.push(InputWarning::TabsExpanded);
    }
    out
}

/// Prepares input-box text for the PTY. Text the user typed goes as typed input (newlines
/// as Ctrl+J). Text the user did not type (file excerpts, diagnostics, tool output) goes
/// as one bracketed paste and may not start a command at the (empty) prompt: a leading
/// `/` is neutralized with a space, a leading `!` (after trimming whitespace, TERM-78) is
/// refused. Enter is always a separate write.
pub fn prepare_text(text: &str, typed_by_user: bool) -> Result<PreparedInput, PrepareError> {
    let mut warnings = Vec::new();
    let clean = sanitize(text, typed_by_user, &mut warnings);
    if clean.trim().is_empty() {
        return Err(PrepareError::Empty);
    }
    let first = clean.trim_start().chars().next();
    let mut neutralized = false;
    let (body, expected, bracketed) = if typed_by_user {
        match first {
            Some('!') => warnings.push(InputWarning::ShellMode),
            Some('/') => warnings.push(InputWarning::SlashCommand),
            _ => {}
        }
        if clean.trim_end_matches(['\n', ' ', '\t']).ends_with('\\') {
            warnings.push(InputWarning::TrailingBackslash);
        }
        (clean.as_bytes().to_vec(), clean.clone(), false)
    } else {
        if first == Some('!') {
            return Err(PrepareError::WouldEnterShellMode);
        }
        let text = if first == Some('/') {
            neutralized = true;
            format!(" {clean}")
        } else {
            clean.clone()
        };
        let mut body = Vec::with_capacity(text.len() + PASTE_START.len() + PASTE_END.len());
        body.extend_from_slice(PASTE_START);
        body.extend_from_slice(text.as_bytes());
        body.extend_from_slice(PASTE_END);
        (body, text, true)
    };
    Ok(PreparedInput { body, enter: ENTER.to_vec(), bracketed, neutralized, warnings, expected_prompt: expected })
}

/// True when `bytes` hold only replies a terminal emulator sends on its own to the
/// child's queries (ADR 0003 T7), so a write of them is not "the user typed in the
/// terminal": primary and secondary device attributes (`CSI ? ... c`, `CSI > ... c`,
/// `CSI = ... c`), cursor position and status reports (`CSI <n>;<m> R`, `CSI 0 n`),
/// mode reports (`CSI ? ... $ y`), keyboard-protocol flags (`CSI ? <n> u`), focus
/// reports (`CSI I`, `CSI O`), colour replies (`OSC 4/10/11/12 ; ... BEL|ST`) and DCS
/// replies (`DCS ... ST`, e.g. XTVERSION). Anything else, mouse reports and pastes
/// included, counts as typing.
///
/// A cursor position report has the same bytes as a modified F1-F4 key (`CSI 1;5R` is
/// both "row 1, column 5" and Ctrl+F3), so it counts as a reply only while the child has
/// that many cursor position queries outstanding (`cpr_pending`, see [`cpr_queries`]).
pub fn is_terminal_reply(bytes: &[u8], cpr_pending: u32) -> bool {
    reply_scan(bytes).is_some_and(|cprs| cprs <= cpr_pending)
}

/// `Some(n)` when `bytes` hold only terminal replies, `n` of them cursor position
/// reports; `None` when anything in them is not a reply.
pub fn reply_scan(bytes: &[u8]) -> Option<u32> {
    if bytes.is_empty() {
        return None;
    }
    let (mut i, mut cprs) = (0, 0u32);
    while i < bytes.len() {
        let (n, cpr) = reply_len(&bytes[i..])?;
        i += n;
        cprs += u32::from(cpr);
    }
    Some(cprs)
}

/// The cursor position queries in a chunk of the child's output (`CSI 6 n`, `CSI ? 6 n`,
/// and the C1 form), for [`is_terminal_reply`].
pub fn cpr_queries(output: &[u8]) -> u32 {
    let count = |needle: &[u8]| output.windows(needle.len()).filter(|w| *w == needle).count();
    let n = count(b"\x1b[6n") + count(b"\x1b[?6n") + count("\u{9b}6n".as_bytes()) + count("\u{9b}?6n".as_bytes());
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// The length of one reply sequence at the start of `b`, if it is one, and whether it is
/// a cursor position report.
fn reply_len(b: &[u8]) -> Option<(usize, bool)> {
    if b.len() < 3 || b[0] != 0x1b {
        return None;
    }
    match b[1] {
        b'[' => {
            let rest = &b[2..];
            let prefix = rest.first().copied().filter(|c| matches!(c, b'?' | b'>' | b'='));
            let start = usize::from(prefix.is_some());
            let mut j = start;
            while j < rest.len() && (rest[j].is_ascii_digit() || rest[j] == b';' || rest[j] == b':') {
                j += 1;
            }
            let params = &rest[start..j];
            let intermediate = rest.get(j).copied().filter(|c| *c == b'$');
            let final_at = j + usize::from(intermediate.is_some());
            let fin = *rest.get(final_at)?;
            let cpr = (prefix, intermediate, fin) == (None, None, b'R');
            let ok = match (prefix, intermediate, fin) {
                (Some(_), None, b'c') => true,
                (None, None, b'R') => params.contains(&b';'),
                (None, None, b'n') => params == b"0",
                (Some(b'?'), None, b'n') => !params.is_empty(),
                (Some(b'?'), Some(_), b'y') => !params.is_empty(),
                (None, Some(_), b'y') => !params.is_empty(),
                (Some(b'?'), None, b'u') => true,
                (None, None, b'I' | b'O') => params.is_empty(),
                _ => false,
            };
            ok.then_some((2 + final_at + 1, cpr))
        }
        b']' => {
            let rest = &b[2..];
            let mut j = 0;
            while j < rest.len() && rest[j].is_ascii_digit() {
                j += 1;
            }
            let num = std::str::from_utf8(&rest[..j]).ok()?;
            if !matches!(num, "4" | "10" | "11" | "12") || rest.get(j) != Some(&b';') {
                return None;
            }
            string_end(&rest[j..]).map(|n| (2 + j + n, false))
        }
        b'P' => string_end(&b[2..]).map(|n| (2 + n, false)),
        _ => None,
    }
}

/// The length up to and including the string terminator (BEL or ESC \), without other
/// controls inside.
fn string_end(b: &[u8]) -> Option<usize> {
    let mut j = 0;
    while j < b.len() {
        match b[j] {
            0x07 => return Some(j + 1),
            0x1b => return (b.get(j + 1) == Some(&b'\\')).then_some(j + 2),
            c if c < 0x20 => return None,
            _ => j += 1,
        }
    }
    None
}

/// Normalizes a prompt for the delivery check: `<pasted_content id="...">` wrapper lines
/// removed, invisible characters removed, newlines unified, outer whitespace trimmed
/// (B2 HOOK-10, HOOK-12, TERM-79, TERM-80).
pub fn normalize_prompt(prompt: &str) -> String {
    let unified = prompt.replace("\r\n", "\n").replace('\r', "\n");
    let kept: Vec<&str> = unified
        .split('\n')
        .filter(|line| {
            let t = line.trim();
            !((t.starts_with("<pasted_content") || t.starts_with("</pasted_content")) && t.ends_with('>'))
        })
        .collect();
    kept.join("\n").chars().filter(|c| !is_invisible(*c)).collect::<String>().trim().to_string()
}

/// True when a `UserPromptSubmit.prompt` confirms a send.
pub fn prompt_matches(expected: &str, received: &str) -> bool {
    normalize_prompt(expected) == normalize_prompt(received)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use serde_json::json;

    fn t(ms: i64) -> Timestamp {
        Timestamp(ms)
    }

    #[test]
    fn terminal_replies_are_told_apart_from_typing() {
        for reply in [
            &b"\x1b[?1;2c"[..],
            b"\x1b[>0;276;0c",
            b"\x1b[12;40R",
            b"\x1b[0n",
            b"\x1b[?2004;1$y",
            b"\x1b[?0u",
            b"\x1b[I",
            b"\x1b[O",
            b"\x1b]11;rgb:0000/0000/0000\x1b\\",
            b"\x1b]10;rgb:ffff/ffff/ffff\x07",
            b"\x1bP>|xterm.js(6.0.0)\x1b\\",
            b"\x1b[?1;2c\x1b[12;40R",
        ] {
            assert!(is_terminal_reply(reply, 1), "{reply:?} is a reply");
        }
        // Review finding 4: `CSI 1;5R` is also Ctrl+F3. Without an outstanding cursor
        // position query it is typing.
        assert!(!is_terminal_reply(b"\x1b[1;5R", 0), "a modified F3 key");
        assert!(is_terminal_reply(b"\x1b[1;5R", 1), "the answer to a CSI 6 n");
        assert!(!is_terminal_reply(b"\x1b[1;5R\x1b[1;5R", 1), "two reports, one query");
        assert_eq!(reply_scan(b"\x1b[?1;2c\x1b[3;7R\x1b[I"), Some(1));
        assert!(is_terminal_reply(b"\x1b[?1;2c", 0), "DA1 needs no CPR budget");
        assert_eq!(cpr_queries(b"a\x1b[6nb\x1b[?6n\x1b[5n"), 2);
        assert_eq!(cpr_queries("\u{9b}6n".as_bytes()), 1);
        assert_eq!(cpr_queries(b"\x1b[16n"), 0);
        for typing in [
            &b"a"[..],
            b"\r",
            b"\x1b",
            b"\x1b[A",
            b"\x1b[200~text\x1b[201~",
            b"\x1b[<0;10;5M",
            b"\x1b[?1;2cx",
            b"\x1b]52;c;?\x07",
            b"\x03",
            b"",
        ] {
            assert!(!is_terminal_reply(typing, 8), "{typing:?} is typing");
        }
        assert_eq!(HoldReason::DecisionOpen.code(), "decisionOpen");
    }

    fn started() -> InputGate {
        let mut g = InputGate::new();
        g.observe(Observation::ProcessStarted, t(0));
        g.observe(Observation::SessionStart { agent_id: None }, t(100));
        g
    }

    #[test]
    fn holds_until_the_main_session_start() {
        let mut g = InputGate::new();
        assert_eq!(g.decide(t(0)), GateDecision::Hold(HoldReason::NotRunning));
        g.observe(Observation::ProcessStarted, t(0));
        assert_eq!(g.decide(t(5)), GateDecision::Hold(HoldReason::NotStarted));
        g.observe(Observation::SessionStart { agent_id: Some("a1".into()) }, t(10));
        assert_eq!(g.decide(t(20)), GateDecision::Hold(HoldReason::NotStarted));
        assert_eq!(g.decide(t(10_000)), GateDecision::Hold(HoldReason::BridgeSilent));
        assert!(g.bridge_silent(t(10_000)));
        // A trust or login screen reported as blocked is not a silent bridge.
        g.observe(Observation::Osc(Some(OscState::Blocked(None))), t(10_001));
        assert_eq!(g.decide(t(20_000)), GateDecision::Hold(HoldReason::NotStarted));
        g.observe(Observation::SessionStart { agent_id: None }, t(20_001));
        g.observe(Observation::Osc(Some(OscState::Idle)), t(20_002));
        assert_eq!(g.decide(t(20_003)), GateDecision::Send);
    }

    #[test]
    fn decisions_and_undecided_closes_hold_until_fresh_evidence() {
        let mut g = started();
        g.observe(Observation::DecisionOpened(RequestId::new("r1")), t(200));
        assert_eq!(g.decide(t(201)), GateDecision::Hold(HoldReason::DecisionOpen));
        g.observe(Observation::DecisionClosed { request: RequestId::new("r1"), decided: true }, t(202));
        assert_eq!(g.decide(t(203)), GateDecision::Send);

        g.observe(Observation::DecisionOpened(RequestId::new("r2")), t(300));
        g.observe(Observation::DecisionClosed { request: RequestId::new("r2"), decided: false }, t(301));
        assert_eq!(g.decide(t(302)), GateDecision::Hold(HoldReason::AnsweredInTerminal));
        g.observe(Observation::TurnCompleted, t(303));
        assert_eq!(g.decide(t(304)), GateDecision::Send, "a main-session Stop releases the hand-back");

        g.observe(Observation::TurnStarted, t(399));
        g.observe(Observation::DecisionClosed { request: RequestId::new("r3"), decided: false }, t(400));
        g.observe(Observation::Osc(Some(OscState::Working)), t(401));
        assert_eq!(
            g.decide(t(402)),
            GateDecision::Hold(HoldReason::AnsweredInTerminal),
            "not blocked before: no evidence"
        );
        g.observe(Observation::Osc(Some(OscState::Blocked(Some("permission".into())))), t(403));
        assert_eq!(g.decide(t(404)), GateDecision::Hold(HoldReason::AnsweredInTerminal));
        g.observe(Observation::Osc(Some(OscState::Working)), t(405));
        assert_eq!(g.decide(t(406)), GateDecision::Queue, "OSC 7501 left Blocked");

        // Already blocked when the request was handed back: leaving Blocked releases it.
        g.observe(Observation::Osc(Some(OscState::Blocked(Some("permission".into())))), t(500));
        g.observe(Observation::DecisionClosed { request: RequestId::new("r4"), decided: false }, t(501));
        assert_eq!(g.decide(t(502)), GateDecision::Hold(HoldReason::AnsweredInTerminal));
        g.observe(Observation::Osc(Some(OscState::Working)), t(503));
        assert_eq!(g.decide(t(504)), GateDecision::Queue);
    }

    /// Review finding: subagent tool events (and anything else the bridge carries) after a
    /// hand-back must not reopen the gate while the TUI dialog is open.
    #[test]
    fn subagent_and_bridge_data_never_reopen_the_gate() {
        let mut g = started();
        g.observe(Observation::TurnStarted, t(200));
        g.observe(Observation::DecisionOpened(RequestId::new("r")), t(201));
        g.observe(Observation::DecisionClosed { request: RequestId::new("r"), decided: false }, t(202));
        let held = GateDecision::Hold(HoldReason::AnsweredInTerminal);
        assert_eq!(g.decide(t(203)), held);

        // Tool events of any agent are not gate observations at all.
        for (event, body) in [
            ("PreToolUse", json!({ "tool_name": "Bash" })),
            ("PostToolUse", json!({ "tool_name": "Read", "agent_id": "a1" })),
            ("PostToolUseFailure", json!({ "agent_id": "a1" })),
            ("PostToolBatch", json!({})),
            ("PermissionDenied", json!({})),
            ("SubagentStop", json!({ "agent_id": "a1" })),
            ("MessageDisplay", json!({ "final": true })),
        ] {
            assert_eq!(hook_observation(event, &body), None, "{event}");
        }
        // A subagent's prompt, Stop and StopFailure are not main-session evidence.
        assert_eq!(hook_observation("UserPromptSubmit", &json!({ "agent_id": "a1", "prompt": "x" })), None);
        assert_eq!(hook_observation("Stop", &json!({ "agent_id": "a1" })), None);
        let sub_failure = hook_observation("StopFailure", &json!({ "agent_id": "a1", "error": "server_error" }));
        assert_eq!(sub_failure, Some(Observation::TurnFailed { error: "server_error".into(), main: false }));
        g.observe(sub_failure.unwrap(), t(204));
        assert_eq!(g.decide(t(205)), held);
        assert!(g.is_turn_running(), "a subagent's failure does not end the main turn");

        // Notifications, the statusline and the mod release nothing.
        for kind in ["elicitation_complete", "elicitation_response", "quota_auto_resume_fired", "idle_prompt"] {
            g.observe(Observation::Notification(kind.into()), t(206));
            assert_eq!(g.decide(t(207)), held, "{kind}");
        }
        g.observe(Observation::VimMode(Some("INSERT".into())), t(208));
        g.observe(Observation::VimMode(None), t(209));
        assert_eq!(g.decide(t(210)), held);
        g.observe(Observation::TurnEnded, t(211));
        assert_eq!(g.decide(t(212)), held, "the mod's turn.complete is no evidence");
        assert!(!g.is_turn_running(), "but the turn is over for Interrupt");
        // A forged SessionStart neither.
        g.observe(Observation::SessionStart { agent_id: None }, t(213));
        assert_eq!(g.decide(t(214)), held);

        // The main session's Stop does.
        g.observe(hook_observation("Stop", &json!({ "session_id": "x" })).unwrap(), t(215));
        assert_eq!(g.decide(t(216)), GateDecision::Send);
        assert_eq!(hook_observation("Stop", &json!({ "agent_id": null })), Some(Observation::TurnCompleted));

        // The same for a dialog notification and for typing in the terminal.
        g.observe(Observation::TurnStarted, t(300));
        g.observe(Observation::Notification("agent_needs_input".into()), t(301));
        g.observe(Observation::UserTypedInTerminal, t(302));
        g.observe(Observation::Notification("elicitation_complete".into()), t(303));
        assert_eq!(g.decide(t(304)), GateDecision::Hold(HoldReason::Notification("agent_needs_input".into())));
        g.observe(hook_observation("UserPromptSubmit", &json!({ "prompt": "y" })).unwrap(), t(305));
        assert_eq!(g.decide(t(306)), GateDecision::Queue);
    }

    #[test]
    fn notifications_are_a_lagging_backstop() {
        let mut g = started();
        g.observe(Observation::TurnStarted, t(200));
        assert_eq!(g.decide(t(201)), GateDecision::Queue);
        g.observe(Observation::Notification("permission_prompt".into()), t(6200));
        assert_eq!(g.decide(t(6201)), GateDecision::Hold(HoldReason::Notification("permission_prompt".into())));
        g.observe(Observation::Notification("idle_prompt".into()), t(8000));
        assert_eq!(g.decide(t(8001)), GateDecision::Hold(HoldReason::Notification("permission_prompt".into())));
        g.observe(Observation::TurnCompleted, t(9200));
        assert_eq!(g.decide(t(9201)), GateDecision::Send);
        // With OSC 7501: blocked when the notification arrives, then working.
        g.observe(Observation::TurnStarted, t(9300));
        g.observe(Observation::Osc(Some(OscState::Blocked(Some("permission".into())))), t(9301));
        g.observe(Observation::Notification("permission_prompt".into()), t(9302));
        g.observe(Observation::Osc(Some(OscState::Working)), t(9303));
        assert_eq!(g.decide(t(9304)), GateDecision::Queue, "OSC 7501 left Blocked");
        // OSC idle at the end of a running turn (Esc): the TUI is at its prompt.
        g.observe(Observation::Notification("elicitation_dialog".into()), t(9400));
        g.observe(Observation::Osc(Some(OscState::Idle)), t(9401));
        assert_eq!(g.decide(t(9402)), GateDecision::Send);
    }

    #[test]
    fn osc_vim_usage_limits_and_dialog_hints() {
        let mut g = started();
        g.observe(Observation::Osc(Some(OscState::Blocked(Some("question".into())))), t(200));
        assert_eq!(g.decide(t(201)), GateDecision::Hold(HoldReason::TerminalBlocked(Some("question".into()))));
        g.observe(Observation::Osc(None), t(202));
        assert_eq!(g.decide(t(203)), GateDecision::Send);
        g.observe(Observation::VimMode(Some("NORMAL".into())), t(204));
        assert_eq!(g.decide(t(205)), GateDecision::Hold(HoldReason::VimMode("NORMAL".into())));
        g.observe(Observation::VimMode(Some("INSERT".into())), t(206));
        assert_eq!(
            g.decide(t(207)),
            GateDecision::Hold(HoldReason::VimMode("NORMAL".into())),
            "the statusline never releases a hold"
        );
        g.observe(Observation::TurnStarted, t(208));
        assert_eq!(g.decide(t(208)), GateDecision::Queue, "released at the next main turn event");
        g.observe(Observation::TurnFailed { error: "rate_limit".into(), main: true }, t(209));
        assert_eq!(g.decide(t(210)), GateDecision::Hold(HoldReason::UsageLimit));
        g.observe(Observation::Notification("quota_auto_resume_fired".into()), t(211));
        assert_eq!(g.decide(t(212)), GateDecision::Hold(HoldReason::UsageLimit), "a notification releases nothing");
        assert!(g.is_turn_running(), "the CLI continued on its own");
        g.observe(Observation::TurnCompleted, t(213));
        assert_eq!(g.decide(t(213)), GateDecision::Send, "the main turn ended normally");
        g.observe(Observation::Notification("quota_auto_resume_stale".into()), t(214));
        assert_eq!(g.decide(t(215)), GateDecision::Hold(HoldReason::UsageLimit));
        g.observe(Observation::TurnStarted, t(216));
        g.observe(Observation::TurnCompleted, t(217));
        g.observe(Observation::DialogShown("agent view".into()), t(218));
        assert_eq!(g.decide(t(219)), GateDecision::Hold(HoldReason::Dialog("agent view".into())));
        g.observe(Observation::DialogHidden, t(220));
        g.observe(Observation::UserTypedInTerminal, t(221));
        assert_eq!(g.decide(t(222)), GateDecision::Hold(HoldReason::TerminalInput));
        g.observe(Observation::Osc(Some(OscState::Idle)), t(223));
        assert_eq!(g.decide(t(224)), GateDecision::Hold(HoldReason::TerminalInput), "only a turn event clears it");
        g.observe(Observation::TurnStarted, t(224));
        g.observe(Observation::TurnCompleted, t(224));
        assert_eq!(g.decide(t(224)), GateDecision::Send);
        g.observe(Observation::CustomKeybindings(true), t(225));
        assert_eq!(g.decide(t(226)), GateDecision::Hold(HoldReason::CustomKeybindings));
        g.observe(Observation::ProcessExited, t(227));
        assert_eq!(g.decide(t(228)), GateDecision::Hold(HoldReason::NotRunning));
    }

    #[test]
    fn interrupt_rules() {
        let mut g = started();
        assert_eq!(g.can_interrupt(t(200)), Err(HoldReason::NoTurnRunning));
        g.observe(Observation::TurnStarted, t(201));
        assert_eq!(g.can_interrupt(t(202)), Ok(()));
        g.observe(Observation::DecisionOpened(RequestId::new("r")), t(203));
        assert_eq!(g.can_interrupt(t(204)), Err(HoldReason::DecisionOpen));
        g.observe(Observation::DecisionClosed { request: RequestId::new("r"), decided: true }, t(205));
        g.observe(Observation::VimMode(Some("INSERT".into())), t(206));
        assert_eq!(g.can_interrupt(t(207)), Err(HoldReason::VimMode("INSERT".into())));
        g.observe(Observation::VimMode(None), t(208));
        g.observe(Observation::TurnEnded, t(209));
        assert!(g.can_interrupt(t(210)).is_err());
    }

    #[test]
    fn osc_reports_map_to_root_states() {
        let r = |pairs: &[(&str, &str)]| StatusReport {
            pairs: pairs.iter().map(|(k, v)| ((*k).into(), (*v).into())).collect(),
        };
        assert_eq!(OscState::from_report(&r(&[("state", "working")])), Some(Some(OscState::Working)));
        assert_eq!(
            OscState::from_report(&r(&[("state", "blocked"), ("kind", "permission")])),
            Some(Some(OscState::Blocked(Some("permission".into()))))
        );
        assert_eq!(
            OscState::from_report(&r(&[("state", "blocked"), ("kind", "weird")])),
            Some(Some(OscState::Blocked(None)))
        );
        assert_eq!(OscState::from_report(&r(&[("state", "clear")])), Some(None));
        assert_eq!(OscState::from_report(&r(&[("state", "working"), ("id", "task1")])), None);
        assert_eq!(OscState::from_report(&r(&[("state", "bogus")])), None);
        assert_eq!(OscState::from_report(&r(&[])), None);
    }

    #[test]
    fn typed_text_goes_as_typed_input_and_enter_is_separate() {
        let p = prepare_text("line one\r\nline two\x1b[31m\u{200B}", true).unwrap();
        assert_eq!(p.body, b"line one\nline two[31m".to_vec());
        assert_eq!(p.enter, b"\r".to_vec());
        assert!(!p.bracketed && !p.neutralized);
        assert!(p.warnings.contains(&InputWarning::ControlsRemoved));
        assert!(p.warnings.contains(&InputWarning::InvisibleRemoved));
        assert!(!p.body.contains(&b'\r'), "a lone CR would submit early");
        let shell = prepare_text("!git status", true).unwrap();
        assert_eq!(shell.warnings, vec![InputWarning::ShellMode]);
        assert_eq!(prepare_text("/compact", true).unwrap().warnings, vec![InputWarning::SlashCommand]);
        assert!(prepare_text("ends with \\", true).unwrap().warnings.contains(&InputWarning::TrailingBackslash));
        assert_eq!(prepare_text(" \r\n\t", true), Err(PrepareError::Empty));
        let tabs = prepare_text("a\tb", true).unwrap();
        assert_eq!(tabs.body, b"a    b".to_vec());
        assert_eq!(tabs.warnings, vec![InputWarning::TabsExpanded]);
        assert_eq!(
            prepare_text("a\tb", false).unwrap().body,
            b"\x1b[200~a\tb\x1b[201~".to_vec(),
            "tabs stay inside a paste"
        );
    }

    #[test]
    fn text_the_user_did_not_type_cannot_start_a_command() {
        let p = prepare_text("fn main() {}\r\n", false).unwrap();
        assert!(p.bracketed);
        assert_eq!(p.body, b"\x1b[200~fn main() {}\n\x1b[201~".to_vec());
        let slash = prepare_text("/logout", false).unwrap();
        assert!(slash.neutralized);
        assert_eq!(slash.body, b"\x1b[200~ /logout\x1b[201~".to_vec());
        assert_eq!(prepare_text("!rm -rf x", false), Err(PrepareError::WouldEnterShellMode));
        assert_eq!(prepare_text("  \n !rm -rf x", false), Err(PrepareError::WouldEnterShellMode));
        // An embedded paste terminator cannot end the paste early.
        let p = prepare_text("a\x1b[201~b", false).unwrap();
        assert_eq!(p.body, b"\x1b[200~a[201~b\x1b[201~".to_vec());
        assert_eq!(p.body.windows(PASTE_END.len()).filter(|w| *w == PASTE_END).count(), 1);
    }

    #[test]
    fn delivery_check_tolerates_wrappers_and_invisible_characters() {
        let received = "Look at this:\n<pasted_content id=\"1\">\nfn main() {}\n</pasted_content id=\"1\">\n";
        assert!(prompt_matches("Look at this:\nfn main() {}", received));
        assert!(prompt_matches("hello\u{200B} world", "hello world"));
        assert!(!prompt_matches("hello", "goodbye"));
    }
}
