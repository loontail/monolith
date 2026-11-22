//! `bridge-probe`: Phase 0 spike S2 harness (docs/brief.md §10.2 "S2 Bridge").
//!
//! A generated `--plugin-dir` plugin (HTTP hooks, an exec-form `SessionStart` relay and
//! an observe-only mod) plus a generated `--settings` file deliver Claude Code's hook,
//! mod, statusline and OTLP traffic to a loopback server that enforces brief §9.3.
//! See README.md for how to run it and what it cannot settle from the docs.

mod generate;
mod launch;
mod otlp;
mod record;
mod secret;
mod selftest;
mod server;

use std::process::ExitCode;
use std::time::Duration;

use anyhow::{Result, bail};

use crate::launch::{Mode, RunOptions, Scenario};

const USAGE: &str = "\
usage:
  bridge-probe selftest [--verbose] [--keep]
      Starts the server and generates the plugin and settings in the temp folder,
      then checks them with in-process requests and the relay. Never starts claude.
      --verbose prints the recorder summary; --keep keeps the temp folder.
  bridge-probe run [--scenario write|subagent] [--hook-allowlist] [--timeout <secs>]
      One `claude -p` run (haiku, --max-turns 3, --max-budget-usd 0.25) in a new
      scratch canary folder. Needs scripts\\clean-env.ps1 -ProfileId <id> -Harness.
      --hook-allowlist also writes allowedHttpHookUrls/httpHookAllowedEnvVars into the
      settings (off by default: B2 HOOK-50, a list would restrict the user's own HTTP hooks).
  bridge-probe tui [--hold-permission <secs>] [--hook-allowlist]
      The interactive TUI on this console for the user (U2). The harness answers no
      dialog and decides no permission; --hold-permission keeps each PermissionRequest
      open that long before answering with an empty 2xx (\"answer in terminal\").";

/// A parsed command line.
struct Cli {
    cmd: String,
    run: RunOptions,
    verbose: bool,
    keep: bool,
}

fn parse(args: &[String]) -> Result<Option<Cli>> {
    let Some(cmd) = args.first() else {
        return Ok(None);
    };
    let mut o = RunOptions {
        mode: Mode::Print,
        scenario: Scenario::Write,
        hook_allowlist: false,
        timeout: Duration::from_secs(240),
        hold: Duration::ZERO,
    };
    let mut verbose = false;
    let mut keep = false;
    let mut i = 1;
    let value = |i: usize| {
        args.get(i + 1)
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("{} needs a value", args[i]))
    };
    while i < args.len() {
        match (cmd.as_str(), args[i].as_str()) {
            ("selftest", "--verbose") => verbose = true,
            ("selftest", "--keep") => keep = true,
            ("run" | "tui", "--hook-allowlist") => o.hook_allowlist = true,
            ("run" | "tui", "--no-hook-allowlist") => o.hook_allowlist = false,
            ("run", "--scenario") => {
                o.scenario = match value(i)?.as_str() {
                    "write" => Scenario::Write,
                    "subagent" => Scenario::Subagent,
                    other => bail!("unknown scenario {other}"),
                };
                i += 1;
            }
            ("run", "--timeout") => {
                let s: u64 = value(i)?.parse()?;
                if !(10..=1800).contains(&s) {
                    bail!("--timeout must be 10..1800 seconds");
                }
                o.timeout = Duration::from_secs(s);
                i += 1;
            }
            ("tui", "--hold-permission") => {
                let s: u64 = value(i)?.parse()?;
                if s > 300 {
                    bail!("--hold-permission must be at most 300 seconds");
                }
                o.hold = Duration::from_secs(s);
                i += 1;
            }
            (_, other) => bail!("unknown option {other}"),
        }
        i += 1;
    }
    if cmd == "tui" {
        o.mode = Mode::Tui;
    }
    Ok(Some(Cli {
        cmd: cmd.clone(),
        run: o,
        verbose,
        keep,
    }))
}

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match parse(&args) {
        Ok(Some(cli)) => match cli.cmd.as_str() {
            "selftest" => selftest::run(cli.verbose, cli.keep).await,
            "run" | "tui" => launch::run(cli.run).await,
            _ => {
                eprintln!("{USAGE}");
                return ExitCode::from(2);
            }
        },
        Ok(None) => {
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
        Err(e) => Err(e),
    };
    match result {
        Ok(code) => code,
        Err(e) => {
            // Errors never carry a token: tokens appear only in the child environment.
            eprintln!("bridge-probe: {e:#}");
            ExitCode::FAILURE
        }
    }
}
