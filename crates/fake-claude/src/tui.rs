//! Interactive mode on stdin/stdout (console, pseudo console or pipes): the banner, the
//! sign-in screen while signed out, or a prompt that takes lines and runs none of them.
//! Monolith's chats are `-p` stream-json; a terminal is where the CLI signs in and where the
//! user continues a conversation on their own, so no turn and no hook is simulated here.
//!
//! Keys: Ctrl+C clears the prompt line and leaves when pressed twice (exit 1 on the sign-in
//! screen, else 0); `/exit` and `/quit` leave the prompt; the end of the input leaves too.

use std::io::{Read, Write};
use std::time::{Duration, Instant};

use serde_json::json;

use crate::cli::Parsed;
use crate::console;
use crate::log::log;
use crate::session::Session;

const RESET: &str = "\x1b[0m";
const BOLD: &str = "\x1b[1m";
const DIM: &str = "\x1b[2m";
const RED: &str = "\x1b[31m";
const YELLOW: &str = "\x1b[33m";
const MAGENTA: &str = "\x1b[1;35m";

const CTRL_C_WINDOW: Duration = Duration::from_secs(2);

pub fn run(p: &Parsed) -> i32 {
    let session = match Session::new(p) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let guard = console::enter();
    let code = Tui { s: session, buffer: String::new(), ctrl_c_at: None }.main(guard.stdin_is_console());
    drop(guard);
    log("exit", json!({ "code": code }));
    code
}

struct Tui {
    s: Session,
    buffer: String,
    ctrl_c_at: Option<Instant>,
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

    fn main(&mut self, console: bool) -> i32 {
        let title = self.s.name.clone().unwrap_or_else(|| "fake-claude".into());
        self.out(&format!("\x1b]0;{title}\x07"));
        self.banner();
        if self.s.auth.logged_in() {
            self.draw_prompt();
        } else {
            self.line(&format!(
                "{YELLOW}Not signed in.{RESET} fake-claude does not simulate sign-in (FAKE_CLAUDE_AUTH=none)."
            ));
            self.line(&format!("{DIM}Select login method: 1. Claude account  2. Anthropic Console account{RESET}"));
            self.line(&format!("{DIM}Press Ctrl-C twice to exit.{RESET}"));
        }
        let mut stdin = std::io::stdin();
        let mut buf = [0u8; 4096];
        let mut zero_reads = 0u32;
        loop {
            match stdin.read(&mut buf) {
                // A console read of 0 is Ctrl+Z, not the end of input.
                Ok(0) if console && zero_reads < 1000 => zero_reads += 1,
                Ok(0) => return self.leave(),
                Ok(n) => {
                    zero_reads = 0;
                    for byte in &buf[..n] {
                        if let Some(code) = self.key(*byte) {
                            return code;
                        }
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => return self.leave(),
            }
        }
    }

    /// The exit code of an orderly end: 1 on the sign-in screen, else 0.
    fn leave(&self) -> i32 {
        i32::from(!self.s.auth.logged_in())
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
        self.out(&format!("\r\x1b[2K{BOLD}>{RESET} {}", self.buffer));
    }

    /// One input byte; the exit code when it ends the process.
    fn key(&mut self, byte: u8) -> Option<i32> {
        if byte == 0x03 {
            if self.ctrl_c_at.is_some_and(|at| at.elapsed() < CTRL_C_WINDOW) {
                self.line("");
                return Some(self.leave());
            }
            self.ctrl_c_at = Some(Instant::now());
            self.buffer.clear();
            self.line("");
            self.line(&format!("{DIM}  Press Ctrl-C again to exit{RESET}"));
        } else if self.s.auth.logged_in() {
            self.ctrl_c_at = None;
            match byte {
                b'\r' | b'\n' => {
                    let text = std::mem::take(&mut self.buffer);
                    self.line("");
                    match text.trim() {
                        "" => {}
                        "/exit" | "/quit" => return Some(0),
                        _ => {
                            log("not_simulated", json!({ "interactive": "a prompt" }));
                            self.line(&format!("{DIM}  fake-claude runs no turns here; its chats are -p{RESET}"));
                        }
                    }
                }
                0x08 | 0x7f => {
                    self.buffer.pop();
                }
                b if b.is_ascii_graphic() || b == b' ' => {
                    self.buffer.push(char::from(b));
                    self.out(&char::from(b).to_string());
                    return None;
                }
                _ => return None,
            }
        }
        if self.s.auth.logged_in() {
            self.draw_prompt();
        }
        None
    }
}
