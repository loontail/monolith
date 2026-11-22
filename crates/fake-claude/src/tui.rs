//! Interactive mode: a tiny TUI on stdin/stdout (console, pseudo console or pipes).
//!
//! Startup: terminal title, bracketed paste on, the OSC 7501 capability probe followed by
//! DA1 (`CSI c`), a wait of up to `FAKE_CLAUDE_PROBE_MS` (300) for the reply, the banner,
//! optional trust or login screens, SessionStart, then the `> ` prompt.
//!
//! Keys: Enter (`\r`) submits, Ctrl+J (`\n`) inserts a newline, bracketed pastes insert
//! text, Esc or Ctrl+C interrupts a running turn, Ctrl+C clears a non-empty prompt and
//! twice on an empty prompt exits. Enter while a turn runs queues the message. In the
//! permission dialog `1` or Enter allows, `2` or Esc rejects (and interrupts the turn).

use std::collections::VecDeque;
use std::io::{Read, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::cli::Parsed;
use crate::console;
use crate::hooks::{self, Outcome, PermDecision, PreDecision};
use crate::input::{Token, Tokenizer};
use crate::log::log;
use crate::session::Session;
use crate::turn::{self, Plan, ToolPlan};

const RESET: &str = "\x1b[0m";
const BOLD: &str = "\x1b[1m";
const DIM: &str = "\x1b[2m";
const RED: &str = "\x1b[31m";
const GREEN: &str = "\x1b[32m";
const YELLOW: &str = "\x1b[33m";
const MAGENTA: &str = "\x1b[1;35m";
const CYAN: &str = "\x1b[36m";

const CTRL_C_WINDOW: Duration = Duration::from_secs(2);

enum Ev {
    Input(Vec<u8>),
    Eof,
    Perm(u64, Vec<Outcome>),
    Status(String),
}

#[derive(Debug, Default)]
struct Osc {
    supported: bool,
    states: Option<Vec<String>>,
    kinds: Option<Vec<String>>,
}

enum Mode {
    Prompt,
    Turn(Box<Turn>),
    Trust,
    Login,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum M {
    Prompt,
    Turn,
    Dialog,
    Trust,
    Login,
}

struct Turn {
    turn_id: String,
    plan: Plan,
    steps: VecDeque<Step>,
    next_at: Instant,
    dialog: Option<Dialog>,
    denied: Option<String>,
    last_text: String,
}

enum Step {
    /// One MessageDisplay batch (a line) of an assistant message per step.
    Message {
        id: String,
        lines: Vec<String>,
        next: usize,
        tool_use: bool,
    },
    ToolUse,
    ToolResult,
    /// Builds the closing message (normal or after a denial).
    Reply,
    Finish,
}

struct Dialog {
    generation: u64,
    cancel: Arc<AtomicBool>,
    notify_at: Instant,
    notified: bool,
    /// The PermissionRequest hooks have not answered yet.
    hook_pending: bool,
}

enum Flow {
    Keep,
    Done,
}

fn env_ms(name: &str, default: u64) -> Duration {
    Duration::from_millis(std::env::var(name).ok().and_then(|v| v.trim().parse().ok()).unwrap_or(default))
}

pub fn run(p: &Parsed) -> i32 {
    let session = match Session::new(p) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let guard = console::enter();
    let (tx, rx) = mpsc::channel();
    spawn_reader(tx.clone(), guard.stdin_is_console());
    let mut t = Tui {
        s: session,
        rx,
        tx,
        tok: Tokenizer::default(),
        osc: Osc::default(),
        mode: Mode::Prompt,
        buffer: String::new(),
        queue: VecDeque::new(),
        eof: false,
        ctrl_c_at: None,
        step: env_ms("FAKE_CLAUDE_STEP_MS", 30),
        notify_delay: env_ms("FAKE_CLAUDE_NOTIFY_DELAY_MS", 6000),
        exit: None,
        generation: 0,
        status_line: None,
        status_due: None,
        responded: false,
        initial_prompt: p.positionals.first().cloned(),
        pending: Vec::new(),
    };
    let code = t.main();
    drop(guard);
    log("exit", json!({ "code": code }));
    code
}

fn spawn_reader(tx: Sender<Ev>, console: bool) {
    std::thread::spawn(move || {
        let mut stdin = std::io::stdin();
        let mut buf = [0u8; 4096];
        let mut zero_reads = 0u32;
        loop {
            match stdin.read(&mut buf) {
                // A console read of 0 is Ctrl+Z, not the end of input.
                Ok(0) if console && zero_reads < 1000 => zero_reads += 1,
                Ok(0) => {
                    let _ = tx.send(Ev::Eof);
                    break;
                }
                Ok(n) => {
                    zero_reads = 0;
                    if tx.send(Ev::Input(buf[..n].to_vec())).is_err() {
                        break;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => {
                    let _ = tx.send(Ev::Eof);
                    break;
                }
            }
        }
    });
}

struct Tui {
    s: Session,
    rx: Receiver<Ev>,
    tx: Sender<Ev>,
    tok: Tokenizer,
    osc: Osc,
    mode: Mode,
    buffer: String,
    queue: VecDeque<String>,
    eof: bool,
    ctrl_c_at: Option<Instant>,
    step: Duration,
    notify_delay: Duration,
    exit: Option<i32>,
    generation: u64,
    status_line: Option<String>,
    status_due: Option<Instant>,
    responded: bool,
    initial_prompt: Option<String>,
    pending: Vec<Token>,
}

impl Tui {
    fn out(&self, s: &str) {
        let mut o = std::io::stdout().lock();
        let _ = o.write_all(s.as_bytes());
        let _ = o.flush();
    }

    fn line(&self, s: &str) {
        self.out(&format!("{s}\r\n"));
    }

    fn m(&self) -> M {
        match &self.mode {
            Mode::Prompt => M::Prompt,
            Mode::Turn(t) if t.dialog.is_some() => M::Dialog,
            Mode::Turn(_) => M::Turn,
            Mode::Trust => M::Trust,
            Mode::Login => M::Login,
        }
    }

    fn main(&mut self) -> i32 {
        let title = self.s.name.clone().unwrap_or_else(|| "fake-claude".into());
        self.out(&format!("\x1b]0;{title}\x07\x1b[?2004h"));
        self.probe();
        self.banner();
        if !self.s.auth.logged_in() {
            self.mode = Mode::Login;
            self.line(&format!(
                "{YELLOW}Not signed in.{RESET} fake-claude does not simulate sign-in (FAKE_CLAUDE_AUTH=none)."
            ));
            self.line(&format!("{DIM}Select login method: 1. Claude account  2. Anthropic Console account{RESET}"));
            self.line(&format!("{DIM}Press Ctrl-C twice to exit.{RESET}"));
            self.report("blocked", Some("auth"));
        } else if std::env::var("FAKE_CLAUDE_TRUST").is_ok_and(|v| v.trim() == "ask") {
            self.mode = Mode::Trust;
            self.line(&format!("{BOLD}Do you trust the files in this folder?{RESET}"));
            self.line(&format!("  {}", self.s.cwd.display()));
            self.line(&format!(" {CYAN}❯ 1. Yes, proceed{RESET}"));
            self.line("   2. No, exit");
            self.line(&format!("{DIM}Enter to confirm · Esc to exit{RESET}"));
            self.report("blocked", None);
        } else {
            self.start_session();
        }
        let pending = std::mem::take(&mut self.pending);
        for t in pending {
            if self.exit.is_some() {
                break;
            }
            self.on_token(t);
        }
        while self.exit.is_none() {
            let now = Instant::now();
            let wait = self.deadline(now).saturating_duration_since(now);
            match self.rx.recv_timeout(wait) {
                Ok(Ev::Input(b)) => {
                    for t in self.tok.feed(&b, Instant::now()) {
                        if self.exit.is_some() {
                            break;
                        }
                        self.on_token(t);
                    }
                }
                Ok(Ev::Eof) => self.eof = true,
                Ok(Ev::Perm(generation, outs)) => self.on_perm(generation, outs),
                Ok(Ev::Status(s)) => self.on_status(s),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => self.eof = true,
            }
            if self.exit.is_none() {
                self.tick();
            }
        }
        self.exit.unwrap_or(0)
    }

    /// Writes the OSC 7501 capability probe and DA1, then waits for the reply. A DA1 reply
    /// that arrives first means "unsupported" (rex spec rev 0.4). Other input that arrives
    /// meanwhile is kept for later.
    fn probe(&mut self) {
        let wait = env_ms("FAKE_CLAUDE_PROBE_MS", 300);
        self.out("\x1b]7501;?\x1b\\\x1b[c");
        let started = Instant::now();
        let deadline = started + wait;
        let mut reply: Option<String> = None;
        let mut da1_first = false;
        while reply.is_none() && !da1_first {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            match self.rx.recv_timeout(deadline - now) {
                Ok(Ev::Input(b)) => {
                    for t in self.tok.feed(&b, Instant::now()) {
                        match t {
                            Token::Osc(p) if reply.is_none() && !da1_first && p.starts_with("7501;?") => {
                                reply = Some(p)
                            }
                            Token::Da1Reply(_) if reply.is_none() => da1_first = true,
                            other => self.pending.push(other),
                        }
                    }
                }
                Ok(Ev::Eof) | Err(RecvTimeoutError::Disconnected) => {
                    self.eof = true;
                    break;
                }
                Ok(_) | Err(RecvTimeoutError::Timeout) => {}
            }
        }
        if let Some(r) = &reply {
            self.osc.supported = true;
            for part in r["7501;?".len()..].split(':') {
                if let Some((k, v)) = part.trim().split_once('=') {
                    let list = Some(v.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect());
                    match k.trim() {
                        "states" => self.osc.states = list,
                        "kinds" => self.osc.kinds = list,
                        _ => {}
                    }
                }
            }
        }
        log(
            "osc7501_probe",
            json!({
                "supported": self.osc.supported,
                "reply": reply,
                "da1_first": da1_first,
                "states": self.osc.states,
                "kinds": self.osc.kinds,
                "waited_ms": started.elapsed().as_millis() as u64,
            }),
        );
    }

    /// `ESC ] 7501 ; state=<s>[:kind=<k>] ESC \` when the terminal answered the probe.
    fn report(&self, state: &str, kind: Option<&str>) {
        if !self.osc.supported || self.osc.states.as_ref().is_some_and(|s| !s.iter().any(|x| x == state)) {
            return;
        }
        let kind = kind.filter(|k| self.osc.kinds.as_ref().is_none_or(|ks| ks.iter().any(|x| x == k)));
        let body = match kind {
            Some(k) => format!("state={state}:kind={k}"),
            None => format!("state={state}"),
        };
        self.out(&format!("\x1b]7501;{body}\x1b\\"));
        log("osc7501_report", json!({ "report": body }));
    }

    fn banner(&self) {
        self.line(&format!(
            "{MAGENTA}✻ fake-claude{RESET} {DIM}{} · test double of the Claude Code CLI{RESET}",
            self.s.version
        ));
        self.line(&format!("{DIM}  cwd: {}{RESET}", self.s.cwd.display()));
        self.line(&format!("{DIM}  session: {}{RESET}", self.s.session_id));
        if let Some(e) = &self.s.settings_error {
            self.line(&format!("{RED}  Settings error: {e}{RESET}"));
        }
        for w in &self.s.warnings {
            self.line(&format!("{YELLOW}  Warning: {w}{RESET}"));
        }
        self.line("");
    }

    fn draw_prompt(&self) {
        self.out(&format!("\r\x1b[2K{BOLD}>{RESET} {}", self.buffer.replace('\n', "↵")));
    }

    fn start_session(&mut self) {
        self.s.transcript.touch();
        let mut extra = json!({ "source": self.s.source, "model": self.s.model });
        if let Some(n) = &self.s.name {
            extra["session_title"] = json!(n);
        }
        self.s.fire("SessionStart", extra);
        self.report("idle", None);
        self.mode = Mode::Prompt;
        self.schedule_status(Duration::ZERO);
        self.draw_prompt();
        if let Some(p) = self.initial_prompt.take() {
            self.out(&p);
            self.line("");
            self.submit(p);
        }
    }

    fn deadline(&self, now: Instant) -> Instant {
        let mut d = now + Duration::from_secs(1);
        if let Some(t) = self.tok.deadline() {
            d = d.min(t);
        }
        if let Mode::Turn(t) = &self.mode {
            match &t.dialog {
                Some(dl) if !dl.notified => d = d.min(dl.notify_at),
                Some(_) => {}
                None => d = d.min(t.next_at),
            }
        }
        if let Some(c) = self.ctrl_c_at {
            d = d.min(c + CTRL_C_WINDOW);
        }
        if let Some(s) = self.status_due {
            d = d.min(s);
        }
        if (self.eof && matches!(self.mode, Mode::Prompt | Mode::Trust | Mode::Login)) || self.dialog_orphaned() {
            d = now;
        }
        d
    }

    fn tick(&mut self) {
        let now = Instant::now();
        for t in self.tok.expire(now, self.eof) {
            if self.exit.is_some() {
                return;
            }
            self.on_token(t);
        }
        if self.ctrl_c_at.is_some_and(|c| now >= c + CTRL_C_WINDOW) {
            self.ctrl_c_at = None;
        }
        if self.status_due.is_some_and(|d| now >= d) {
            self.status_due = None;
            self.run_statusline();
        }
        match self.m() {
            M::Dialog => {
                if self.dialog_orphaned() {
                    self.line(&format!("{RED}  ⎿  No decision and no terminal input; rejecting{RESET}"));
                    self.interrupt("Interrupted · input closed");
                    return;
                }
                let due = matches!(&self.mode, Mode::Turn(t) if t.dialog.as_ref().is_some_and(|d| !d.notified && now >= d.notify_at));
                if due {
                    if let Mode::Turn(t) = &mut self.mode
                        && let Some(d) = t.dialog.as_mut()
                    {
                        d.notified = true;
                    }
                    self.notify_permission();
                }
            }
            M::Turn => {
                if matches!(&self.mode, Mode::Turn(t) if now >= t.next_at) {
                    self.step_turn();
                }
            }
            M::Prompt => {
                if self.eof && self.queue.is_empty() {
                    self.exit_session("other", 0);
                }
            }
            M::Trust | M::Login => {
                if self.eof {
                    self.exit = Some(1);
                }
            }
        }
    }

    fn on_token(&mut self, t: Token) {
        match self.m() {
            M::Prompt => self.prompt_key(t),
            M::Turn => self.turn_key(t),
            M::Dialog => self.dialog_key(t),
            M::Trust => match t {
                Token::Char('1') | Token::Enter => {
                    self.line(&format!("{GREEN}Trusted.{RESET}"));
                    self.start_session();
                }
                Token::Char('2') | Token::Esc | Token::CtrlC => self.exit = Some(1),
                _ => {}
            },
            M::Login => {
                if matches!(t, Token::CtrlC | Token::CtrlD) {
                    if self.ctrl_c_at.is_some() {
                        self.exit = Some(1);
                    } else {
                        self.ctrl_c_at = Some(Instant::now());
                        self.line(&format!("{DIM}Press Ctrl-C again to exit{RESET}"));
                    }
                }
            }
        }
    }

    /// Edits the input buffer; returns whether the key was an edit.
    fn edit(&mut self, t: &Token) -> bool {
        match t {
            Token::Char(c) => self.buffer.push(*c),
            Token::Paste(s) => self.buffer.push_str(s),
            Token::CtrlJ => self.buffer.push('\n'),
            Token::Backspace => {
                self.buffer.pop();
            }
            _ => return false,
        }
        true
    }

    fn prompt_key(&mut self, t: Token) {
        if self.edit(&t) {
            self.ctrl_c_at = None;
            match t {
                // Plain typing is echoed; everything else redraws the line.
                Token::Char(c) => self.out(&c.to_string()),
                _ => self.draw_prompt(),
            }
            return;
        }
        match t {
            Token::Enter => {
                let text = std::mem::take(&mut self.buffer);
                self.line("");
                self.submit(text);
            }
            Token::CtrlC | Token::CtrlD => {
                if !self.buffer.is_empty() {
                    self.buffer.clear();
                    self.draw_prompt();
                } else if self.ctrl_c_at.is_some() {
                    self.line("");
                    self.exit_session("prompt_input_exit", 0);
                } else {
                    self.ctrl_c_at = Some(Instant::now());
                    self.line("");
                    self.line(&format!("{DIM}  Press Ctrl-C again to exit{RESET}"));
                    self.draw_prompt();
                }
            }
            _ => {}
        }
    }

    fn turn_key(&mut self, t: Token) {
        if self.edit(&t) {
            return;
        }
        match t {
            Token::Esc | Token::CtrlC => self.interrupt("Interrupted by user"),
            Token::Enter => {
                let text = std::mem::take(&mut self.buffer);
                if !text.trim().is_empty() {
                    self.line(&format!("{DIM}  ↳ queued: {}{RESET}", text.replace('\n', "↵")));
                    self.queue.push_back(text);
                }
            }
            _ => {}
        }
    }

    fn dialog_key(&mut self, t: Token) {
        let delay = self.notify_delay;
        if let Mode::Turn(turn) = &mut self.mode
            && let Some(d) = turn.dialog.as_mut()
            && !d.notified
        {
            // Each keystroke defers the permission_prompt notification.
            d.notify_at = Instant::now() + delay;
        }
        match t {
            Token::Char('1') | Token::Enter => self.with_turn(|tui, turn| {
                tui.allow(turn, "in the terminal");
                Flow::Keep
            }),
            Token::Char('2') | Token::Esc | Token::CtrlC => self.reject_in_terminal(),
            _ => {}
        }
    }

    /// Takes the running turn out of `self.mode`, runs `f`, and puts it back unless the
    /// turn ended.
    fn with_turn(&mut self, f: impl FnOnce(&mut Tui, &mut Turn) -> Flow) {
        let Mode::Turn(mut t) = std::mem::replace(&mut self.mode, Mode::Prompt) else { return };
        match f(self, &mut t) {
            Flow::Keep => {
                if matches!(self.mode, Mode::Prompt) {
                    self.mode = Mode::Turn(t);
                }
            }
            Flow::Done => self.after_turn(),
        }
    }

    fn submit(&mut self, text: String) {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            self.draw_prompt();
            return;
        }
        match trimmed {
            "/exit" | "/quit" => self.exit_session("prompt_input_exit", 0),
            "/clear" => self.clear(),
            _ => self.start_turn(text),
        }
    }

    fn clear(&mut self) {
        self.s.end("clear");
        self.s.reset();
        self.s.transcript.touch();
        self.s.fire("SessionStart", json!({ "source": "clear" }));
        self.line(&format!("{DIM}(conversation cleared · session {}){RESET}", self.s.session_id));
        self.responded = false;
        self.report("idle", None);
        self.draw_prompt();
    }

    fn start_turn(&mut self, prompt: String) {
        self.s.prompt_id = Some(self.s.uuid());
        self.s.record_user(&prompt);
        let mut extra = json!({ "prompt": prompt });
        if let Some(n) = &self.s.name {
            extra["session_title"] = json!(n);
        }
        let outs = self.s.fire("UserPromptSubmit", extra);
        if let Some(reason) = hooks::prompt_block(&outs) {
            self.line(&format!("{RED}  ⎿  Prompt blocked by a UserPromptSubmit hook: {reason}{RESET}"));
            self.draw_prompt();
            return;
        }
        self.report("working", None);
        let plan = turn::plan(&prompt, &mut self.s.rng);
        let mut steps = VecDeque::new();
        if plan.api_error {
            steps.push_back(Step::Finish);
        } else if let Some(intro) = &plan.intro {
            let id = self.s.uuid();
            steps.push_back(Step::Message { id, lines: vec![intro.clone()], next: 0, tool_use: true });
            steps.extend([Step::ToolUse, Step::Reply, Step::Finish]);
        } else {
            steps.extend([Step::Reply, Step::Finish]);
        }
        let turn_id = self.s.uuid();
        log("turn_start", json!({ "turn_id": turn_id, "tool": plan.tool.is_some(), "api_error": plan.api_error }));
        self.mode = Mode::Turn(Box::new(Turn {
            turn_id,
            plan,
            steps,
            next_at: Instant::now() + self.step,
            dialog: None,
            denied: None,
            last_text: String::new(),
        }));
    }

    fn step_turn(&mut self) {
        let step = self.step;
        self.with_turn(|tui, t| {
            let flow = match t.steps.pop_front() {
                Some(Step::Message { id, lines, next, tool_use }) => tui.message_batch(t, id, lines, next, tool_use),
                Some(Step::ToolUse) => tui.tool_use(t),
                Some(Step::ToolResult) => tui.tool_result(t),
                Some(Step::Reply) => {
                    let text = match (&t.denied, &t.plan.tool) {
                        (Some(m), Some(tool)) => tui.s.denied_reply(tool, m),
                        _ => t.plan.reply.clone(),
                    };
                    let id = tui.s.uuid();
                    t.steps.push_front(Step::Message {
                        id,
                        lines: text.lines().map(str::to_string).collect(),
                        next: 0,
                        tool_use: false,
                    });
                    Flow::Keep
                }
                Some(Step::Finish) | None => tui.finish(t),
            };
            t.next_at = Instant::now() + step;
            flow
        });
    }

    /// One MessageDisplay batch: the hook runs first and the CLI holds the batch until it
    /// returns; `displayContent` replaces the text on screen only.
    fn message_batch(&mut self, t: &mut Turn, id: String, lines: Vec<String>, next: usize, tool_use: bool) -> Flow {
        let Some(line) = lines.get(next) else { return Flow::Keep };
        let last = next + 1 == lines.len();
        let delta = if last { line.clone() } else { format!("{line}\n") };
        let outs = self.s.fire(
            "MessageDisplay",
            json!({ "turn_id": t.turn_id, "message_id": id, "index": next, "final": last, "delta": delta }),
        );
        let shown = hooks::display_content(&outs).unwrap_or(delta);
        let prefix = if next == 0 { format!("{CYAN}●{RESET} ") } else { "  ".to_string() };
        self.line(&format!("{prefix}{}", shown.trim_end_matches('\n').replace('\n', "\r\n  ")));
        if !last {
            t.steps.push_front(Step::Message { id, lines, next: next + 1, tool_use });
            return Flow::Keep;
        }
        let text = lines.join("\n");
        let mut content = vec![json!({ "type": "text", "text": text })];
        if tool_use && let Some(tool) = &t.plan.tool {
            content.push(json!({ "type": "tool_use", "id": tool.tool_use_id, "name": tool.name, "input": tool.input }));
        }
        let msg =
            self.s.assistant_message(Value::Array(content), if tool_use { "tool_use" } else { "end_turn" }, text.len());
        self.s.record_assistant(msg);
        t.last_text = text;
        self.responded = true;
        self.schedule_status(Duration::from_millis(300));
        Flow::Keep
    }

    fn tool_use(&mut self, t: &mut Turn) -> Flow {
        let Some(tool) = t.plan.tool.clone() else { return Flow::Keep };
        self.line(&format!("{CYAN}●{RESET} {BOLD}{}{RESET}", tool.label()));
        let outs = self.s.fire(
            "PreToolUse",
            json!({ "tool_name": tool.name, "tool_input": tool.input, "tool_use_id": tool.tool_use_id }),
        );
        let decision = hooks::pretool_decision(&outs);
        let ask = match decision {
            PreDecision::Deny(reason) => {
                self.line(&format!("{RED}  ⎿  Blocked by a PreToolUse hook: {reason}{RESET}"));
                t.denied = Some(reason);
                return Flow::Keep;
            }
            PreDecision::Allow => false,
            PreDecision::Ask => true,
            PreDecision::Defer | PreDecision::None => tool.needs_permission,
        };
        if !ask {
            t.steps.push_front(Step::ToolResult);
            return Flow::Keep;
        }
        match self.s.permission_mode.as_str() {
            "bypassPermissions" => t.steps.push_front(Step::ToolResult),
            "dontAsk" => {
                let m = format!("Permission to use {} was denied (dontAsk mode)", tool.name);
                self.line(&format!("{RED}  ⎿  {m}{RESET}"));
                t.denied = Some(m);
            }
            _ => self.open_dialog(t, &tool),
        }
        Flow::Keep
    }

    fn open_dialog(&mut self, t: &mut Turn, tool: &ToolPlan) {
        self.generation += 1;
        let generation = self.generation;
        let cancel = Arc::new(AtomicBool::new(false));
        self.line(&format!("{YELLOW}╭ Permission required{RESET}"));
        self.line(&format!("{YELLOW}│{RESET} {}", tool.label()));
        self.line(&format!("{YELLOW}│{RESET} Do you want to proceed?"));
        self.line(&format!("{YELLOW}│{RESET} {CYAN}❯ 1. Yes{RESET}"));
        self.line(&format!("{YELLOW}│{RESET}   2. No, and tell Claude what to do differently"));
        self.line(&format!("{YELLOW}╰{RESET} {DIM}Allow? 1 yes / 2 no / Esc{RESET}"));
        self.report("blocked", Some("permission"));
        let payload = self.s.payload(
            "PermissionRequest",
            json!({ "tool_name": tool.name, "tool_input": tool.input, "permission_suggestions": tool.suggestions() }),
        );
        let runner = Arc::clone(&self.s.runner);
        let call = self.s.call_env("PermissionRequest");
        let tx = self.tx.clone();
        let c2 = Arc::clone(&cancel);
        std::thread::spawn(move || {
            let outs = runner.run("PermissionRequest", &payload, &call, Some(&c2));
            let _ = tx.send(Ev::Perm(generation, outs));
        });
        t.dialog = Some(Dialog {
            generation,
            cancel,
            notify_at: Instant::now() + self.notify_delay,
            notified: false,
            hook_pending: true,
        });
    }

    fn close_dialog(t: &mut Turn) {
        if let Some(d) = t.dialog.take() {
            // Abandon a pending hook request (the real CLI's behaviour here is unverified,
            // HOOK-98).
            d.cancel.store(true, Ordering::SeqCst);
        }
    }

    fn allow(&mut self, t: &mut Turn, by: &str) {
        Self::close_dialog(t);
        self.line(&format!("{GREEN}  ⎿  Allowed {by}{RESET}"));
        self.report("working", None);
        t.steps.push_front(Step::ToolResult);
        t.next_at = Instant::now();
    }

    fn reject_in_terminal(&mut self) {
        let name = match &self.mode {
            Mode::Turn(t) => t.plan.tool.as_ref().map(|x| x.name.clone()).unwrap_or_default(),
            _ => String::new(),
        };
        self.line(&format!("{RED}  ⎿  User rejected {name}{RESET}"));
        self.interrupt("Interrupted · What should Claude do instead?");
    }

    fn on_perm(&mut self, generation: u64, outs: Vec<Outcome>) {
        let current =
            matches!(&self.mode, Mode::Turn(t) if t.dialog.as_ref().is_some_and(|d| d.generation == generation));
        if !current {
            log("permission_hook_late", json!({ "generation": generation }));
            return;
        }
        match hooks::permission_decision(&outs) {
            Some(PermDecision::Allow { .. }) => self.with_turn(|tui, t| {
                tui.allow(t, "by a PermissionRequest hook");
                Flow::Keep
            }),
            Some(PermDecision::Deny { message, interrupt }) => {
                if interrupt {
                    self.line(&format!("{RED}  ⎿  Denied by a PermissionRequest hook: {message}{RESET}"));
                    self.interrupt("Interrupted by a PermissionRequest hook");
                } else {
                    self.with_turn(|tui, t| {
                        Self::close_dialog(t);
                        tui.line(&format!("{RED}  ⎿  Denied by a PermissionRequest hook: {message}{RESET}"));
                        tui.report("working", None);
                        t.denied = Some(message);
                        t.next_at = Instant::now();
                        Flow::Keep
                    });
                }
            }
            None => {
                if let Mode::Turn(t) = &mut self.mode
                    && let Some(d) = t.dialog.as_mut()
                {
                    d.hook_pending = false;
                }
                if !self.eof {
                    self.line(&format!(
                        "{DIM}  (no decision from PermissionRequest hooks; answer in the terminal){RESET}"
                    ));
                }
            }
        }
    }

    /// Input closed while the dialog waits for a terminal answer: nobody can answer.
    fn dialog_orphaned(&self) -> bool {
        self.eof && matches!(&self.mode, Mode::Turn(t) if t.dialog.as_ref().is_some_and(|d| !d.hook_pending))
    }

    fn notify_permission(&mut self) {
        let tool = match &self.mode {
            Mode::Turn(t) => t.plan.tool.as_ref().map(|x| x.name.clone()).unwrap_or_default(),
            _ => return,
        };
        self.s.fire(
            "Notification",
            json!({ "message": format!("Claude needs your permission to use {tool}"), "notification_type": "permission_prompt" }),
        );
        if self.s.settings.get("preferredNotifChannel").and_then(Value::as_str) == Some("terminal_bell") {
            self.out("\x07");
        }
    }

    fn tool_result(&mut self, t: &mut Turn) -> Flow {
        let Some(tool) = t.plan.tool.clone() else { return Flow::Keep };
        self.line(&format!("  ⎿  {}", tool.output));
        self.s.record_tool_result(&tool, &format!("{}\n", tool.output), false);
        self.s.fire(
            "PostToolUse",
            json!({
                "tool_name": tool.name,
                "tool_input": tool.input,
                "tool_response": tool.response(),
                "tool_use_id": tool.tool_use_id,
                "duration_ms": 12
            }),
        );
        Flow::Keep
    }

    fn finish(&mut self, t: &mut Turn) -> Flow {
        if t.plan.api_error {
            self.line(&format!("{RED}● {}{RESET}", turn::API_ERROR_TEXT));
            self.s.fire(
                "StopFailure",
                json!({
                    "error": "server_error",
                    "error_details": "500 api_error (fake-claude simulated failure)",
                    "last_assistant_message": turn::API_ERROR_TEXT
                }),
            );
            self.report("error", None);
        } else {
            self.s.fire(
                "Stop",
                json!({
                    "stop_hook_active": false,
                    "last_assistant_message": t.last_text,
                    "background_tasks": [],
                    "session_crons": []
                }),
            );
            self.report("done", None);
        }
        log("turn_end", json!({ "turn_id": t.turn_id }));
        Flow::Done
    }

    /// Stops the running turn without Stop (no hook fires on an interrupt).
    fn interrupt(&mut self, text: &str) {
        let Mode::Turn(mut t) = std::mem::replace(&mut self.mode, Mode::Prompt) else { return };
        Self::close_dialog(&mut t);
        self.line(&format!("{RED}  ⎿  {text}{RESET}"));
        self.report("idle", None);
        log("turn_interrupted", json!({ "turn_id": t.turn_id }));
        self.after_turn();
    }

    fn after_turn(&mut self) {
        if let Some(s) = &self.status_line {
            self.line(&format!("{DIM}{s}{RESET}"));
        }
        self.draw_prompt();
        if let Some(next) = self.queue.pop_front() {
            self.line(&next.replace('\n', "↵"));
            self.submit(next);
        }
    }

    fn exit_session(&mut self, reason: &str, code: i32) {
        self.s.end(reason);
        self.out("\x1b[?2004l");
        self.exit = Some(code);
    }

    fn schedule_status(&mut self, delay: Duration) {
        if self.s.statusline_command().is_some() {
            self.status_due = Some(Instant::now() + delay);
        }
    }

    /// Runs the statusLine command (shell form only, like the real CLI) in the
    /// background with its JSON on stdin; the first stdout line becomes the status.
    fn run_statusline(&self) {
        let Some(cmd) = self.s.statusline_command() else { return };
        let input = self.s.statusline_input(0.0, self.responded).to_string();
        let env = self.s.runner.env.clone();
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let mut c = hooks::shell_command(&cmd, None, &env);
            c.env_clear().envs(env.vars.iter()).current_dir(&env.cwd);
            if let Ok(f) = hooks::spawn_and_wait(c, input.as_bytes(), Duration::from_secs(5), None) {
                let text = String::from_utf8_lossy(&f.stdout).lines().next().unwrap_or("").to_string();
                log("statusline", json!({ "exit_code": f.code, "status": f.status.as_str() }));
                let _ = tx.send(Ev::Status(text));
            }
        });
    }

    fn on_status(&mut self, s: String) {
        self.status_line = Some(s.clone());
        if matches!(self.mode, Mode::Prompt) {
            self.out(&format!("\r\x1b[2K{DIM}{s}{RESET}\r\n"));
            self.draw_prompt();
        }
    }
}
