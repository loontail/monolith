//! `relay`: exec-form hook relay and statusline command for the S2 bridge spike.
//!
//! - `relay hook <Event>` reads the hook's JSON input from stdin and POSTs it to
//!   `http://127.0.0.1:$DARDANUS_BRIDGE_PORT/relay/<Event>` with the bearer token from
//!   `DARDANUS_BRIDGE_TOKEN`. It prints NOTHING to stdout and always exits 0: on
//!   `SessionStart`, plain-text stdout of an exit-0 command hook becomes context Claude
//!   reads (hooks.md:837-840 "On these events, your plain-text stdout reaches Claude";
//!   B2 HOOK-64), and exit 2 would block on events that can block (hooks.md:846).
//! - `relay statusline` does the same with the statusline JSON (POST to
//!   `/relay/statusline`) and prints one short plain-text line, which the TUI shows
//!   (statusline.md:133 "displays whatever the script prints to stdout"; it must exit 0,
//!   statusline.md:1157).
//!
//! Hooks inherit Claude Code's environment (hooks.md:775), which is how the token and
//! port reach this process. Nothing from the environment is ever printed or logged:
//! not the token, not `CLAUDE_CODE_MESSAGING_TOKEN` or any other value (brief §9.5).
//! Timeouts are short so the CLI is never held up (brief A.1, B2 HOOK-07: the relay's
//! SessionStart hook must exit at once).

use std::io::{Read, Write};
use std::sync::mpsc;
use std::time::Duration;

use bridge_probe::http1::{self, Timeouts};
use bridge_probe::{ENV_BRIDGE_PORT, ENV_BRIDGE_TOKEN, is_event_name, is_token_shaped};

/// What the statusline shows. Plain text, no escape sequences (statusline.md:1147).
const STATUS_TEXT: &str = "dardanus bridge";
/// Largest stdin payload forwarded; bigger inputs are dropped, not truncated.
const STDIN_CAP: usize = 32 * 1024 * 1024;
/// How long to wait for the CLI to finish writing stdin.
const STDIN_WAIT: Duration = Duration::from_secs(2);

fn main() {
    // A panic message would go to stderr, and a panic exit code is not 0. Neither may
    // reach the CLI, so both are suppressed.
    std::panic::set_hook(Box::new(|_| {}));
    let _ = std::panic::catch_unwind(run);
    std::process::exit(0);
}

fn run() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [mode, event] if mode == "hook" && is_event_name(event) => {
            let _ = forward(&format!("/relay/{event}"));
        }
        [mode] if mode == "statusline" => {
            let ok = std::panic::catch_unwind(|| forward("/relay/statusline")).unwrap_or(false);
            let line = if ok {
                STATUS_TEXT.to_string()
            } else {
                format!("{STATUS_TEXT} (offline)")
            };
            let mut out = std::io::stdout().lock();
            let _ = writeln!(out, "{line}");
            let _ = out.flush();
        }
        // Unknown usage: do nothing. stdout stays empty and the exit code stays 0.
        _ => {}
    }
}

/// Reads stdin (bounded in time and size) and POSTs it. Returns true on a 2xx answer.
fn forward(path: &str) -> bool {
    let Some(body) = read_stdin() else {
        return false;
    };
    let Some(port) = std::env::var(ENV_BRIDGE_PORT)
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
        .filter(|p| *p != 0)
    else {
        return false;
    };
    let Ok(token) = std::env::var(ENV_BRIDGE_TOKEN) else {
        return false;
    };
    if !is_token_shaped(&token) {
        return false;
    }
    matches!(http1::post_json(port, path, &token, &body, Timeouts::RELAY), Ok(s) if (200..300).contains(&s))
}

/// stdin is read on a helper thread so that a CLI that keeps stdin open cannot hold
/// this process past `STDIN_WAIT`.
fn read_stdin() -> Option<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let limited = std::io::stdin()
            .lock()
            .take(STDIN_CAP as u64 + 1)
            .read_to_end(&mut buf);
        let _ = tx.send(limited.ok().map(|_| buf));
    });
    let body = rx.recv_timeout(STDIN_WAIT).ok().flatten()?;
    (body.len() <= STDIN_CAP).then_some(body)
}
