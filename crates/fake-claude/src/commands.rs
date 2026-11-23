//! One-shot commands: `--version`, `--help`, `auth status`, `auth login`, `agents --json`,
//! `--bg`.

use std::io::Write;

use serde_json::{Value, json};

use crate::cli::Parsed;
use crate::log::log;
use crate::paths;
use crate::session::{self, Auth};

pub fn version() -> i32 {
    println!("{} (Claude Code)", session::version());
    0
}

pub fn help() -> i32 {
    println!(
        "Usage: fake-claude [options] [command] [prompt]

fake-claude {} - a dev-only test double of the Claude Code CLI (no model calls).

Simulated options: --plugin-dir, --settings, --session-id, -r/--resume, --fork-session,
  -n/--name, --permission-mode, --model, --effort, --mcp-config, --add-dir,
  --fallback-model, --setting-sources, --allowedTools, --disallowedTools,
  --dangerously-skip-permissions, --allow-dangerously-skip-permissions, -p/--print,
  --input-format, --output-format, --verbose, --include-partial-messages,
  --replay-user-messages, --forward-subagent-text, --include-hook-events,
  --permission-prompt-tool, --max-turns, --max-budget-usd, --bg, --ide, -v/--version
Fake-only: --flood <MB/s|max>, --fake-hook-sink <file> (must come first)
Commands: auth status [--json|--text], agents --json [--all] [--cwd <path>]
See crates/fake-claude/README.md for behaviours and FAKE_CLAUDE_* variables.",
        session::version()
    );
    // Appended after a blank line; the text above stays as it was.
    println!();
    print!("{}", crate::knobs::help());
    0
}

/// ISO time one year from now (`loginExpiresAt`).
fn a_year_ahead() -> String {
    crate::time::iso_from_unix_ms(crate::time::unix_ms() + 365 * 24 * 3600 * 1000)
}

/// `claude auth status`: JSON by default, `--text` for text; exit 0 when signed in, 1
/// when not (cli-help.md CLI-H5). Driven only by `FAKE_CLAUDE_AUTH`.
/// `auth login`: a simulated sign-in that never touches credentials. It waits
/// `FAKE_CLAUDE_LOGIN_MS` (default 200), says it opened the browser and exits with
/// `FAKE_CLAUDE_LOGIN_EXIT` (default 0). `FAKE_CLAUDE_LOGIN=tty` simulates a CLI that
/// needs an interactive console: it exits 1 at once when stdin is not a terminal.
pub fn auth_login(p: &Parsed) -> i32 {
    let method = ["claudeai", "console", "sso"].into_iter().find(|m| p.flag(m)).unwrap_or("default");
    let console = crate::console::stdin_is_console();
    log("auth_login", json!({ "method": method, "console": console }));
    if std::env::var("FAKE_CLAUDE_LOGIN").ok().as_deref() == Some("tty") && !console {
        eprintln!("Error: an interactive terminal is required to sign in.");
        return 1;
    }
    println!("Opening the browser to sign in...");
    let ms = std::env::var("FAKE_CLAUDE_LOGIN_MS").ok().and_then(|v| v.trim().parse::<u64>().ok()).unwrap_or(200);
    std::thread::sleep(std::time::Duration::from_millis(ms.min(120_000)));
    println!("Login successful.");
    std::env::var("FAKE_CLAUDE_LOGIN_EXIT").ok().and_then(|v| v.trim().parse().ok()).unwrap_or(0)
}

pub fn auth_status(text: bool) -> i32 {
    // FAKE_CLAUDE_AUTH_DELAY_MS: a slow `auth status` (token refresh), for the tests of
    // Dardanus's wait limit and CLI lock.
    if let Some(ms) = std::env::var("FAKE_CLAUDE_AUTH_DELAY_MS").ok().and_then(|v| v.trim().parse::<u64>().ok()) {
        std::thread::sleep(std::time::Duration::from_millis(ms.min(120_000)));
    }
    let auth = Auth::from_env();
    let (dir, _) = paths::config_dir();
    let dir = dir.to_string_lossy().into_owned();
    let expires = if auth.subscription() { Some(a_year_ahead()) } else { None };
    log("auth_status", json!({ "method": auth.method, "text": text }));
    if text {
        if auth.logged_in() {
            println!("Logged in using {}", auth.method);
            println!("Config directory: {dir}");
            if let Some(e) = &expires {
                println!("Login expires: {e}");
            }
        } else {
            println!("Not logged in. Run claude auth login to sign in.");
        }
    } else {
        // serde_json's map is sorted; build the object by hand to keep the CLI's order.
        let body = format!(
            "{{\n  \"loggedIn\": {},\n  \"authMethod\": {},\n  \"configDirectory\": {},\n  \"loginExpiresAt\": {}\n}}",
            auth.logged_in(),
            json!(auth.method),
            json!(dir),
            expires.map_or(Value::Null, Value::String)
        );
        println!("{body}");
    }
    if auth.logged_in() { 0 } else { 1 }
}

/// `claude agents --json [--all] [--cwd <p>]`: `[]`, or the file named by
/// `FAKE_CLAUDE_AGENTS` echoed verbatim (`--all` and `--cwd` are accepted, not applied).
pub fn agents(p: &Parsed) -> i32 {
    log("agents", json!({ "parsed": p.to_json() }));
    if !p.flag("json") {
        eprintln!("fake-claude: the agent view is not simulated; use `agents --json`");
        return 1;
    }
    match std::env::var_os("FAKE_CLAUDE_AGENTS").filter(|v| !v.is_empty()) {
        None => println!("[]"),
        Some(path) => match std::fs::read(&path) {
            Ok(bytes) => {
                let mut o = std::io::stdout().lock();
                let _ = o.write_all(&bytes);
                if !bytes.ends_with(b"\n") {
                    let _ = o.write_all(b"\n");
                }
            }
            Err(e) => {
                eprintln!(
                    "fake-claude: cannot read FAKE_CLAUDE_AGENTS ({}): {e}",
                    std::path::Path::new(&path).display()
                );
                return 1;
            }
        },
    }
    0
}

/// `--bg`: prints a short id and returns, like the real CLI; no supervisor is simulated,
/// so `agents --json` does not list it.
pub fn bg() -> i32 {
    let (mut rng, _) = crate::rng::Rng::from_env();
    let id = rng.hex(8);
    log("bg", json!({ "id": id }));
    println!("{id}");
    0
}
