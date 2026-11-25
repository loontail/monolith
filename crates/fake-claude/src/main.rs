//! fake-claude: a dev-only test double of the Claude Code CLI at the process boundary
//! (docs/brief.md 12.2). It accepts the flags Monolith passes, answers `--version`,
//! `auth status`, `agents --json`, `mcp login`, `mcp list` and `plugin ...`, runs a tiny interactive
//! TUI or `-p` print mode that fire the documented hooks, writes a transcript, speaks the
//! OSC 7501 terminal status protocol, and floods output for performance tests. It never
//! calls a model, never reads credentials and never writes outside an explicit
//! `CLAUDE_CONFIG_DIR`.
//! See README.md for behaviours and environment variables.

mod chat;
mod cli;
mod commands;
mod console;
mod flood;
mod hooks;
mod http;
mod input;
mod knobs;
mod library;
mod log;
mod mcp_servers;
mod paths;
mod plugins;
mod print;
mod rng;
mod session;
mod settings;
mod sink;
mod time;
mod transcript;
mod tui;
mod turn;

use std::process::ExitCode;

use serde_json::json;

/// Environment variables whose values the debug log records (no secrets); for every
/// other variable only the name is logged.
const LOGGED_ENV_VALUES: &[&str] = &[
    "CLAUDE_CONFIG_DIR",
    "CLAUDE_CODE_TMPDIR",
    "TERM",
    "COLORTERM",
    "TERM_PROGRAM",
    "TERM_PROGRAM_VERSION",
    // A worktree chat's ports (W2-11).
    "PORT",
    "MONOLITH_PORT_RANGE",
    // Where the folder's Git profile has the tools of Git hosts keep what they know.
    "GH_CONFIG_DIR",
    "GLAB_CONFIG_DIR",
];

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
    log::init();
    let code = run(&argv);
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}

fn run(argv: &[String]) -> i32 {
    if argv.first().map(String::as_str) == Some("--fake-hook-sink") {
        return sink::run(&argv[1..]);
    }
    if argv.first().map(String::as_str) == Some("--fake-linger") {
        // Fake-only: a helper that holds the inherited pipes for a while (`vanish`).
        let ms = argv.get(1).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0).min(10_000);
        std::thread::sleep(std::time::Duration::from_millis(ms));
        return 0;
    }
    if log::enabled() {
        let names: Vec<String> = std::env::vars_os().map(|(k, _)| k.to_string_lossy().into_owned()).collect();
        let values: serde_json::Map<String, serde_json::Value> = LOGGED_ENV_VALUES
            .iter()
            .filter_map(|n| std::env::var(n).ok().map(|v| ((*n).to_string(), json!(v))))
            .collect();
        log::log(
            "start",
            json!({
                "argv": argv,
                "cwd": std::env::current_dir().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default(),
                "env_names": names,
                "env": values,
            }),
        );
    }
    let invocation = match cli::parse(argv) {
        Ok(i) => i,
        Err(e) => {
            eprintln!("{}", e.0);
            log::log("cli_error", json!({ "error": e.0 }));
            return 1;
        }
    };
    match invocation {
        cli::Invocation::Root(p) => {
            log::log("parsed", p.to_json());
            if p.flag("version") {
                return commands::version();
            }
            if p.flag("help") {
                return commands::help();
            }
            if let Some(rate) = p.value("flood") {
                return flood::run(rate);
            }
            if p.flag("print") {
                return print::run(&p);
            }
            if p.flag("bg") {
                return commands::bg();
            }
            tui::run(&p)
        }
        cli::Invocation::AuthStatus { text, parsed } => {
            if parsed.flag("help") {
                println!(
                    "Usage: claude auth status [options]\n\nShow authentication status\n\nOptions:\n  -h, --help  Display help for command\n  --json      Output as JSON (default)\n  --text      Output as plain text"
                );
                return 0;
            }
            commands::auth_status(text)
        }
        cli::Invocation::Agents { parsed } => commands::agents(&parsed),
        cli::Invocation::AuthLogin { parsed } => commands::auth_login(&parsed),
        cli::Invocation::McpLogin { name, parsed } => {
            if parsed.flag("help") {
                println!(
                    "Usage: claude mcp login [options] <name>\n\nAuthenticate with an MCP server that uses OAuth\n\nOptions:\n  --no-browser  Do not open a browser; show the authorization page to open\n  -h, --help    Display help for command"
                );
                return 0;
            }
            commands::mcp_login(&name, &parsed)
        }
        cli::Invocation::McpList { parsed } => {
            if parsed.flag("help") {
                println!("{}", library::MCP_LIST_USAGE);
                return 0;
            }
            library::mcp_list()
        }
        cli::Invocation::McpAddJson { parsed } => {
            if parsed.flag("help") {
                println!("{}", mcp_servers::ADD_USAGE);
                return 0;
            }
            mcp_servers::add_json(&parsed)
        }
        cli::Invocation::McpRemove { parsed } => {
            if parsed.flag("help") {
                println!("{}", mcp_servers::REMOVE_USAGE);
                return 0;
            }
            mcp_servers::remove(&parsed)
        }
        cli::Invocation::McpLogout { parsed } => {
            if parsed.flag("help") {
                println!("{}", mcp_servers::LOGOUT_USAGE);
                return 0;
            }
            mcp_servers::logout(&parsed)
        }
        cli::Invocation::Library { command, parsed } => {
            if parsed.flag("help") {
                println!("{}", command.usage());
                return 0;
            }
            library::run(command, &parsed)
        }
        cli::Invocation::PluginList { parsed } => {
            if parsed.flag("help") {
                println!(
                    "Usage: claude plugin list [options]\n\nList installed plugins\n\nOptions:\n  --available  Include available plugins from marketplaces (requires --json)\n  --json       Output as JSON\n  -h, --help   Display help for command"
                );
                return 0;
            }
            commands::plugin_list(&parsed)
        }
        cli::Invocation::NotSimulated(what) => {
            eprintln!("fake-claude: '{what}' is not simulated");
            log::log("not_simulated", json!({ "command": what }));
            1
        }
    }
}
