//! monolith-relay: the exec-form hook relay and the statusline command (brief 6.1, A.1,
//! A.5), ported from spikes/bridge-probe/src/bin/relay.rs. std only, so it starts fast.
//!
//! - `monolith-relay hook <Event> --port <port>` reads the hook's JSON input from stdin
//!   and POSTs it to `http://127.0.0.1:<port>/relay/<Event>` with
//!   `Authorization: Bearer $MONOLITH_BRIDGE_TOKEN`. It prints NOTHING to stdout or stderr
//!   and always exits 0: on exit 0, a command hook's plain-text stdout reaches the model
//!   (context on SessionStart, UserPromptSubmit, UserPromptExpansion, PostModelSwitch;
//!   compaction instructions on PreCompact; B2 HOOK-64), and exit 2 would block on events
//!   that can block. Whatever the bridge answers, only the status line is read; the
//!   response body is never read or printed.
//! - `monolith-relay statusline --port <port>` does the same with the statusline JSON
//!   (POST to `/relay/statusline`) and prints one short plain-text line, which the TUI
//!   shows; it also exits 0.
//! - `monolith-relay mcp` is the Phase 4 stdio MCP server; until then it exits 2 with a
//!   message on stderr. Any other usage does nothing and exits 0.
//!
//! The port comes from the command line Monolith generated (the hooks.json `args`, the
//! statusLine command), not from the environment: a repository's settings `env` can set
//! `MONOLITH_BRIDGE_PORT` for the CLI's children, which would send the token and the
//! payload to another local listener. Without `--port` the relay falls back to
//! `$MONOLITH_BRIDGE_PORT`. With `--port`, a `MONOLITH_BRIDGE_PORT` that is set to any
//! other value (empty or malformed included) is taken as tampering: nothing is sent, and
//! the run looks like any other failure (hook: no output, exit 0; statusline: the offline
//! line). The token stays in the environment, never on the command line, which every
//! process of the user can read.
//!
//! The whole run is bounded by `BUDGET` (under the 1 s that SessionStart and SessionEnd
//! can afford): stdin is read on a helper thread for at most `STDIN_WAIT`, the connect
//! waits at most `CONNECT_TIMEOUT`, and the request is written in chunks, each write
//! limited to what is left of the budget, so a server that reads slowly cannot hold the
//! relay. Larger inputs than `STDIN_CAP` (the bridge's hook body cap) are dropped, not
//! truncated.
//!
//! Hooks inherit the CLI's environment (hooks.md:775), which is how the token arrives,
//! together with secrets such as `CLAUDE_CODE_MESSAGING_TOKEN` (B2 BG-81, BG-82). Nothing
//! from the environment is ever printed, logged or forwarded: the only values read are
//! the port (digits) and the token (exactly 64 lowercase hex characters), and the token
//! goes only into the `Authorization` header of a loopback request. The body sent is
//! stdin, unchanged. The relay spawns nothing and opens no other socket or pipe.

#![forbid(unsafe_code)]

use std::ffi::OsStr;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const ENV_BRIDGE_PORT: &str = "MONOLITH_BRIDGE_PORT";
const ENV_BRIDGE_TOKEN: &str = "MONOLITH_BRIDGE_TOKEN";

/// What the statusline shows. Plain text, no escape sequences.
const STATUS_TEXT: &str = "monolith bridge";
const STATUS_OFFLINE: &str = "monolith bridge (offline)";

/// The whole run, from start to exit (process start-up adds about 15 ms).
const BUDGET: Duration = Duration::from_millis(800);
/// How long to wait for the CLI to finish writing stdin.
const STDIN_WAIT: Duration = Duration::from_millis(400);
const CONNECT_TIMEOUT: Duration = Duration::from_millis(200);
/// Largest stdin payload forwarded: the bridge's default hook body cap
/// (`BridgeConfig::max_hook_body`, which `/relay` shares).
const STDIN_CAP: usize = 32 << 20;
/// Bytes per `write` call, so that every call is bounded by what is left of the budget.
const WRITE_CHUNK: usize = 64 << 10;
/// Longest response head read back; only the status line matters.
const RESPONSE_HEAD_CAP: usize = 4096;

fn main() {
    // A panic message would go to stderr and a panic exit code is not 0; neither may
    // reach the CLI.
    std::panic::set_hook(Box::new(|_| {}));
    let code = std::panic::catch_unwind(run).unwrap_or(0);
    std::process::exit(code);
}

fn run() -> i32 {
    let deadline = Instant::now() + BUDGET;
    let args: Vec<Option<String>> = std::env::args_os().skip(1).map(|a| a.into_string().ok()).collect();
    let args: Vec<&str> = args.iter().map(|a| a.as_deref().unwrap_or("")).collect();
    match args.as_slice() {
        ["hook", event] if is_event_name(event) => {
            let _ = forward(&format!("/relay/{event}"), None, deadline);
            0
        }
        ["hook", event, "--port", port] if is_event_name(event) => {
            let _ = forward(&format!("/relay/{event}"), Some(port), deadline);
            0
        }
        ["statusline"] => statusline(None, deadline),
        ["statusline", "--port", port] => statusline(Some(port), deadline),
        ["mcp", ..] => {
            let _ = writeln!(std::io::stderr(), "monolith-relay: the mcp subcommand is not available in this version");
            2
        }
        // Unknown usage: do nothing. stdout stays empty and the exit code stays 0.
        _ => 0,
    }
}

fn statusline(port: Option<&str>, deadline: Instant) -> i32 {
    let ok = std::panic::catch_unwind(|| forward("/relay/statusline", port, deadline)).unwrap_or(false);
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{}", if ok { STATUS_TEXT } else { STATUS_OFFLINE });
    let _ = out.flush();
    0
}

/// ASCII letters only, 1 to 64 characters (hook event names); the bridge accepts the same.
fn is_event_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphabetic())
}

/// 64 lowercase hex characters: the shape of a bridge token. Anything else (empty, an
/// uninterpolated variable, a value with spaces or line breaks) is never sent.
fn is_token_shaped(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// 1 to 5 ASCII digits naming a port from 1 to 65535.
fn parse_port(raw: &str) -> Option<u16> {
    if raw.is_empty() || raw.len() > 5 || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    raw.parse::<u16>().ok().filter(|p| *p != 0)
}

/// The port to use: the command line's when given, but none when it is malformed or when
/// `env` (the value of `MONOLITH_BRIDGE_PORT`, when set) names another one; without a
/// command-line port, the environment's.
fn bridge_port(argv: Option<&str>, env: Option<&OsStr>) -> Option<u16> {
    let env = env.map(|v| v.to_str().and_then(parse_port));
    match argv {
        Some(raw) => {
            let port = parse_port(raw)?;
            match env {
                None => Some(port),
                Some(Some(p)) if p == port => Some(port),
                Some(_) => None,
            }
        }
        None => env.flatten(),
    }
}

fn bridge_token() -> Option<String> {
    let raw = std::env::var_os(ENV_BRIDGE_TOKEN)?.into_string().ok()?;
    is_token_shaped(&raw).then_some(raw)
}

fn remaining(deadline: Instant) -> Option<Duration> {
    deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())
}

/// Reads stdin (bounded in time and size) and POSTs it. True on a 2xx answer.
fn forward(path: &str, argv_port: Option<&str>, deadline: Instant) -> bool {
    // stdin first, so the CLI's write always completes, even when nothing is sent.
    let wait = remaining(deadline).map_or(Duration::ZERO, |r| r.min(STDIN_WAIT));
    let Some(body) = read_stdin(wait) else {
        return false;
    };
    let env_port = std::env::var_os(ENV_BRIDGE_PORT);
    let (Some(port), Some(token)) = (bridge_port(argv_port, env_port.as_deref()), bridge_token()) else {
        return false;
    };
    post(port, path, &token, &body, deadline).is_some_and(|status| (200..300).contains(&status))
}

/// stdin is read on a helper thread so that a CLI that keeps stdin open cannot hold this
/// process past `wait`.
fn read_stdin(wait: Duration) -> Option<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let read = std::io::stdin().lock().take(STDIN_CAP as u64 + 1).read_to_end(&mut buf);
        let _ = tx.send(read.ok().map(|_| buf));
    });
    let body = rx.recv_timeout(wait).ok().flatten()?;
    (body.len() <= STDIN_CAP).then_some(body)
}

/// One `Connection: close` POST to the loopback bridge. Returns the status code.
fn post(port: u16, path: &str, token: &str, body: &[u8], deadline: Instant) -> Option<u16> {
    let addr = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&addr, remaining(deadline)?.min(CONNECT_TIMEOUT)).ok()?;
    stream.set_nodelay(true).ok()?;
    let head = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    write_by(&mut stream, head.as_bytes(), deadline)?;
    write_by(&mut stream, body, deadline)?;
    read_status(&mut stream, deadline)
}

/// Writes `data` in chunks, each `write` limited to what is left of the budget. (One
/// `write_all` under one timeout could spend that timeout on every partial write.)
fn write_by(stream: &mut TcpStream, mut data: &[u8], deadline: Instant) -> Option<()> {
    while !data.is_empty() {
        stream.set_write_timeout(Some(remaining(deadline)?)).ok()?;
        let n = stream.write(&data[..data.len().min(WRITE_CHUNK)]).ok()?;
        if n == 0 {
            return None;
        }
        data = &data[n..];
    }
    Some(())
}

/// Reads until the end of the status line and parses `HTTP/1.x <code>`.
fn read_status(stream: &mut TcpStream, deadline: Instant) -> Option<u16> {
    let mut head = Vec::new();
    let mut buf = [0u8; 512];
    while !head.contains(&b'\n') {
        if head.len() >= RESPONSE_HEAD_CAP {
            return None;
        }
        stream.set_read_timeout(Some(remaining(deadline)?)).ok()?;
        let n = stream.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        head.extend_from_slice(&buf[..n]);
    }
    let line = head.split(|b| *b == b'\n').next()?;
    let line = std::str::from_utf8(line).ok()?;
    let mut parts = line.split_ascii_whitespace();
    if !parts.next()?.starts_with("HTTP/1.") {
        return None;
    }
    parts.next()?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_tokens() {
        assert!(is_event_name("SessionStart"));
        assert!(!is_event_name(""));
        assert!(!is_event_name("../x"));
        assert!(!is_event_name("Session Start"));
        assert!(!is_event_name(&"a".repeat(65)));
        assert!(is_token_shaped(&"0a".repeat(32)));
        assert!(!is_token_shaped(&"0A".repeat(32)));
        assert!(!is_token_shaped(&"0a".repeat(31)));
        assert!(!is_token_shaped(&format!("{}\r\n", "0a".repeat(31))));
        assert!(!is_token_shaped("$MONOLITH_BRIDGE_TOKEN"));
    }

    #[test]
    fn the_command_line_port_wins_and_must_agree_with_the_environment() {
        let env = |v: &str| Some(OsStr::new(v).to_os_string());
        assert_eq!(bridge_port(Some("4242"), None), Some(4242));
        assert_eq!(bridge_port(Some("4242"), env("4242").as_deref()), Some(4242));
        assert_eq!(bridge_port(Some("4242"), env("04242").as_deref()), Some(4242));
        assert_eq!(bridge_port(Some("4242"), env("4243").as_deref()), None);
        assert_eq!(bridge_port(Some("4242"), env("").as_deref()), None);
        assert_eq!(bridge_port(Some("4242"), env(" 4242").as_deref()), None);
        assert_eq!(bridge_port(None, env("4242").as_deref()), Some(4242));
        assert_eq!(bridge_port(None, env("x").as_deref()), None);
        assert_eq!(bridge_port(None, None), None);
        for bad in ["", "0", "70000", "+1", " 1", "1 ", "123456", "$MONOLITH_BRIDGE_PORT"] {
            assert_eq!(bridge_port(Some(bad), None), None, "{bad:?}");
        }
    }
}
