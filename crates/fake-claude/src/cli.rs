//! Command-line parsing that mimics the real CLI's commander.js behaviour closely enough
//! for Monolith's tests: the same option names, value arities and choice lists, the
//! same error texts for unknown options, and exit code 1 on any parse error.

use std::collections::BTreeMap;

use serde_json::{Value, json};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// No value.
    Flag,
    /// Exactly one value (`--x v` or `--x=v`).
    Value,
    /// An optional value: the next argument unless it starts with `-`.
    Optional,
    /// One or more values: every following argument up to the next option.
    Variadic,
}

pub struct Spec {
    pub names: &'static [&'static str],
    pub key: &'static str,
    pub kind: Kind,
    /// Commander's argument label, used in error messages (`<model>`).
    pub meta: &'static str,
    pub choices: &'static [&'static str],
}

const fn flag(names: &'static [&'static str], key: &'static str) -> Spec {
    Spec { names, key, kind: Kind::Flag, meta: "", choices: &[] }
}
const fn val(names: &'static [&'static str], key: &'static str, meta: &'static str) -> Spec {
    Spec { names, key, kind: Kind::Value, meta, choices: &[] }
}
const fn choice(
    names: &'static [&'static str],
    key: &'static str,
    meta: &'static str,
    choices: &'static [&'static str],
) -> Spec {
    Spec { names, key, kind: Kind::Value, meta, choices }
}
const fn var(names: &'static [&'static str], key: &'static str, meta: &'static str) -> Spec {
    Spec { names, key, kind: Kind::Variadic, meta, choices: &[] }
}

/// `--permission-mode` choices (help of 2.1.330), plus `default`, the documented alias of
/// `manual` (cli-help.md).
pub const PERMISSION_MODES: &[&str] =
    &["acceptEdits", "auto", "bypassPermissions", "manual", "dontAsk", "plan", "default"];

/// Root options fake-claude simulates: the flags Monolith passes (brief 12.2 and
/// verification-2026-11-22/cli-help.md CLI-H14).
const ROOT: &[Spec] = &[
    val(&["--plugin-dir"], "plugin-dir", "<path>"),
    val(&["--settings"], "settings", "<file-or-json>"),
    val(&["--session-id"], "session-id", "<uuid>"),
    Spec { names: &["-r", "--resume"], key: "resume", kind: Kind::Optional, meta: "[value]", choices: &[] },
    flag(&["--fork-session"], "fork-session"),
    val(&["-n", "--name"], "name", "<name>"),
    choice(&["--permission-mode"], "permission-mode", "<mode>", PERMISSION_MODES),
    val(&["--model"], "model", "<model>"),
    val(&["--effort"], "effort", "<level>"),
    var(&["--mcp-config"], "mcp-config", "<configs...>"),
    var(&["--add-dir"], "add-dir", "<directories...>"),
    val(&["--fallback-model"], "fallback-model", "<model>"),
    val(&["--setting-sources"], "setting-sources", "<sources>"),
    var(&["--allowedTools", "--allowed-tools"], "allowedTools", "<tools...>"),
    var(&["--disallowedTools", "--disallowed-tools"], "disallowedTools", "<tools...>"),
    flag(&["--dangerously-skip-permissions"], "dangerously-skip-permissions"),
    flag(&["--allow-dangerously-skip-permissions"], "allow-dangerously-skip-permissions"),
    flag(&["-p", "--print"], "print"),
    choice(&["--input-format"], "input-format", "<format>", &["text", "stream-json"]),
    choice(&["--output-format"], "output-format", "<format>", &["text", "json", "stream-json"]),
    flag(&["--verbose"], "verbose"),
    flag(&["--include-partial-messages"], "include-partial-messages"),
    flag(&["--replay-user-messages"], "replay-user-messages"),
    flag(&["--forward-subagent-text"], "forward-subagent-text"),
    flag(&["--include-hook-events"], "include-hook-events"),
    val(&["--permission-prompt-tool"], "permission-prompt-tool", "<tool>"),
    // Hidden in 2.1.330's help; the SDKs pass it (protocol.md §1.1).
    choice(&["--thinking-display"], "thinking-display", "<display>", &["summarized", "omitted"]),
    val(&["--max-turns"], "max-turns", "<turns>"),
    val(&["--max-budget-usd"], "max-budget-usd", "<amount>"),
    flag(&["--bg", "--background"], "bg"),
    flag(&["--ide"], "ide"),
    flag(&["-v", "--version"], "version"),
    flag(&["-h", "--help"], "help"),
];

/// Options of `claude agents` (help of 2.1.330).
const AGENTS: &[Spec] = &[
    flag(&["--json"], "json"),
    flag(&["--all"], "all"),
    val(&["--cwd"], "cwd", "<path>"),
    val(&["--add-dir"], "add-dir", "<directory>"),
    val(&["--agent"], "agent", "<agent>"),
    flag(&["--allow-dangerously-skip-permissions"], "allow-dangerously-skip-permissions"),
    flag(&["--dangerously-skip-permissions"], "dangerously-skip-permissions"),
    val(&["--effort"], "effort", "<level>"),
    val(&["--mcp-config"], "mcp-config", "<config>"),
    val(&["--model"], "model", "<model>"),
    val(&["--permission-mode"], "permission-mode", "<mode>"),
    val(&["--plugin-dir"], "plugin-dir", "<path>"),
    flag(&["--restricted"], "restricted"),
    val(&["--setting-sources"], "setting-sources", "<sources>"),
    val(&["--settings"], "settings", "<file-or-json>"),
    flag(&["--strict-mcp-config"], "strict-mcp-config"),
    flag(&["-h", "--help"], "help"),
];

/// Options of `claude auth login` (help of 2.1.330, cli-help.md).
const AUTH_LOGIN: &[Spec] = &[
    flag(&["--claudeai"], "claudeai"),
    flag(&["--console"], "console"),
    flag(&["--sso"], "sso"),
    val(&["--email"], "email", "<email>"),
    flag(&["-h", "--help"], "help"),
];

/// Options of `claude mcp login`.
// shape: `--no-browser` as the task names it; 2.1.330's `mcp login --help` is not recorded
// (extensions.md §8 item 8, V2).
const MCP_LOGIN: &[Spec] = &[flag(&["--no-browser"], "no-browser"), flag(&["-h", "--help"], "help")];

/// Options of `claude plugin list` (help of 2.1.330, extensions-cli-help.md; `--data-size`
/// is not simulated).
const PLUGIN_LIST: &[Spec] =
    &[flag(&["--json"], "json"), flag(&["--available"], "available"), flag(&["-h", "--help"], "help")];

// Options of the library subcommands (help of 2.1.330, extensions-cli-help.md; W4-06).
const PLUGIN_INSTALL: &[Spec] = &[
    val(&["--accept-command"], "accept-command", "<sha256>"),
    val(&["--config"], "config", "<key=value>"),
    flag(&["--json"], "json"),
    val(&["--marketplace"], "marketplace", "<source>"),
    choice(&["-s", "--scope"], "scope", "<scope>", crate::library::SCOPES),
    flag(&["-y", "--yes"], "yes"),
    flag(&["-h", "--help"], "help"),
];
const PLUGIN_UPDATE: &[Spec] = &[
    val(&["--accept-command"], "accept-command", "<sha256>"),
    flag(&["--json"], "json"),
    choice(&["-s", "--scope"], "scope", "<scope>", crate::library::SCOPES),
    flag(&["-y", "--yes"], "yes"),
    flag(&["-h", "--help"], "help"),
];
const PLUGIN_UNINSTALL: &[Spec] = &[
    flag(&["--json"], "json"),
    flag(&["--keep-data"], "keep-data"),
    flag(&["--prune"], "prune"),
    choice(&["-s", "--scope"], "scope", "<scope>", crate::library::SCOPES),
    flag(&["-y", "--yes"], "yes"),
    flag(&["-h", "--help"], "help"),
];
const PLUGIN_ENABLE: &[Spec] = &[
    flag(&["--json"], "json"),
    choice(&["-s", "--scope"], "scope", "<scope>", crate::library::SCOPES),
    flag(&["-h", "--help"], "help"),
];
const PLUGIN_DISABLE: &[Spec] = &[
    flag(&["-a", "--all"], "all"),
    flag(&["--json"], "json"),
    choice(&["-s", "--scope"], "scope", "<scope>", crate::library::SCOPES),
    flag(&["-h", "--help"], "help"),
];
const PLUGIN_CONFIGURE: &[Spec] =
    &[flag(&["--json"], "json"), flag(&["--values-stdin"], "values-stdin"), flag(&["-h", "--help"], "help")];
const MARKETPLACE_ADD: &[Spec] = &[
    flag(&["--claudeai"], "claudeai"),
    flag(&["--json"], "json"),
    choice(&["--scope"], "scope", "<scope>", crate::library::SCOPES),
    var(&["--sparse"], "sparse", "<paths...>"),
    flag(&["-h", "--help"], "help"),
];
const MARKETPLACE_LIST: &[Spec] = &[flag(&["--json"], "json"), flag(&["-h", "--help"], "help")];
const MARKETPLACE_REMOVE: &[Spec] = &[
    flag(&["--json"], "json"),
    choice(&["--scope"], "scope", "<scope>", crate::library::SCOPES),
    flag(&["-h", "--help"], "help"),
];
const MARKETPLACE_UPDATE: &[Spec] = &[flag(&["--json"], "json"), flag(&["-h", "--help"], "help")];
/// Options of `claude mcp list`.
const MCP_LIST: &[Spec] = &[flag(&["-h", "--help"], "help")];

// Options of `claude mcp add-json`, `mcp remove` and `mcp logout` (help of 2.1.330,
// extensions-cli-help.md; W4-07).
const MCP_ADD_JSON: &[Spec] = &[
    flag(&["--client-secret"], "client-secret"),
    flag(&["-h", "--help"], "help"),
    choice(&["-s", "--scope"], "scope", "<scope>", crate::library::SCOPES),
];
const MCP_REMOVE: &[Spec] =
    &[flag(&["-h", "--help"], "help"), choice(&["-s", "--scope"], "scope", "<scope>", crate::library::SCOPES)];
const MCP_LOGOUT: &[Spec] = &[flag(&["-h", "--help"], "help")];

/// Options of `claude auth status`.
const AUTH_STATUS: &[Spec] = &[flag(&["--json"], "json"), flag(&["--text"], "text"), flag(&["-h", "--help"], "help")];

/// Real 2.1.330 root options that fake-claude deliberately does not simulate. Passing one
/// is an error, so a Monolith test notices when the app passes something it should not
/// (for example `--bare`, brief §3.7).
const REAL_UNSIMULATED: &[&str] = &[
    "--agent",
    "--agents",
    "--append-system-prompt",
    "--append-system-prompt-file",
    "--autocompact",
    "--ax-screen-reader",
    "--bare",
    "--betas",
    "--brief",
    "--chrome",
    "--cloud",
    "-c",
    "--continue",
    "-d",
    "--debug",
    "--debug-file",
    "--desktop",
    "--disable-slash-commands",
    "--environment",
    "--exclude-dynamic-system-prompt-sections",
    "--file",
    "--from-pr",
    "--json-schema",
    "--no-chrome",
    "--no-session-persistence",
    "--permission-prompts",
    "--plugin-url",
    "--prompt-suggestions",
    "--remote-control",
    "--remote-control-session-name-prefix",
    "--restricted",
    "--safe-mode",
    "--strict-mcp-config",
    "--system-prompt",
    "--system-prompt-file",
    "--system-prompt-snapshot",
    "--teleport",
    "--tmux",
    "--tools",
    "-w",
    "--worktree",
];

/// Real subcommands. `auth`, `agents`, `mcp login`, `mcp list`, `mcp add-json`, `mcp remove`,
/// `mcp logout`, `plugin list` and the library subcommands (`crate::library::Command`) are simulated; the rest exit 1 with a notice.
const SUBCOMMANDS: &[&str] = &[
    "agents",
    "attach",
    "auth",
    "auto-mode",
    "doctor",
    "gateway",
    "import",
    "install",
    "logs",
    "mcp",
    "plugin",
    "plugins",
    "purge",
    "respawn",
    "rm",
    "setup-token",
    "stop",
    "kill",
    "ultrareview",
    "update",
    "upgrade",
];

#[derive(Debug, Default, Clone)]
pub struct Parsed {
    /// Canonical key to values, in the order given (flags store `"true"`).
    pub opts: BTreeMap<&'static str, Vec<String>>,
    /// Options as typed, in order.
    pub typed: Vec<String>,
    pub positionals: Vec<String>,
}

impl Parsed {
    pub fn flag(&self, key: &str) -> bool {
        self.opts.contains_key(key)
    }
    pub fn value(&self, key: &str) -> Option<&str> {
        self.opts.get(key).and_then(|v| v.last()).map(String::as_str)
    }
    pub fn values(&self, key: &str) -> &[String] {
        self.opts.get(key).map(Vec::as_slice).unwrap_or(&[])
    }
    pub fn to_json(&self) -> Value {
        json!({ "opts": self.opts, "positionals": self.positionals })
    }
}

#[derive(Debug)]
pub enum Invocation {
    Root(Parsed),
    AuthStatus {
        text: bool,
        parsed: Parsed,
    },
    Agents {
        parsed: Parsed,
    },
    /// `auth login [--claudeai|--console|--sso] [--email <e>]`.
    AuthLogin {
        parsed: Parsed,
    },
    /// `auth logout`.
    AuthLogout,
    /// `mcp login [--no-browser] <name>` (`name` is empty with `--help`).
    McpLogin {
        name: String,
        parsed: Parsed,
    },
    /// `mcp list`.
    McpList {
        parsed: Parsed,
    },
    /// `mcp add-json [-s <scope>] [--client-secret] <name> <json|->` (W4-07).
    McpAddJson {
        parsed: Parsed,
    },
    /// `mcp remove [-s <scope>] <name>` (W4-07).
    McpRemove {
        parsed: Parsed,
    },
    /// `mcp logout <name>` (W4-07).
    McpLogout {
        parsed: Parsed,
    },
    /// `plugin list [--json] [--available]` (also `plugins list`).
    PluginList {
        parsed: Parsed,
    },
    /// A library subcommand: `plugin install`, `plugin marketplace add`, ... (W4-06).
    Library {
        command: crate::library::Command,
        parsed: Parsed,
    },
    /// A real subcommand (or `auth` action) that fake-claude does not simulate.
    NotSimulated(String),
}

#[derive(Debug)]
pub struct CliError(pub String);

/// Parses the arguments after the program name.
pub fn parse(argv: &[String]) -> Result<Invocation, CliError> {
    let (root, sub) = parse_opts(argv, ROOT, true)?;
    let Some(at) = sub else {
        if root.positionals.len() > 1 {
            return Err(CliError(format!(
                "error: too many arguments. Expected 1 argument but got {}.",
                root.positionals.len()
            )));
        }
        validate_root(&root)?;
        return Ok(Invocation::Root(root));
    };
    let name = argv[at].as_str();
    let rest = &argv[at + 1..];
    match name {
        "agents" => {
            // cli-help.md CLI-H6: options placed before `agents` fail with "unknown option".
            if let Some(first) = root.typed.first() {
                return Err(unknown(first));
            }
            let (parsed, _) = parse_opts(rest, AGENTS, false)?;
            if !parsed.positionals.is_empty() {
                return Err(CliError(format!(
                    "error: too many arguments for 'agents'. Expected 0 arguments but got {}.",
                    parsed.positionals.len()
                )));
            }
            Ok(Invocation::Agents { parsed })
        }
        "auth" => match rest.first().map(String::as_str) {
            Some("status") => {
                let (parsed, _) = parse_opts(&rest[1..], AUTH_STATUS, false)?;
                if !parsed.positionals.is_empty() {
                    return Err(CliError(
                        "error: too many arguments for 'status'. Expected 0 arguments but got 1.".into(),
                    ));
                }
                Ok(Invocation::AuthStatus { text: parsed.flag("text"), parsed })
            }
            Some("login") => {
                let (parsed, _) = parse_opts(&rest[1..], AUTH_LOGIN, false)?;
                Ok(Invocation::AuthLogin { parsed })
            }
            Some("logout") => Ok(Invocation::AuthLogout),
            Some(other) if !other.starts_with('-') => Err(CliError(format!("error: unknown command '{other}'"))),
            _ => Ok(Invocation::NotSimulated("auth".into())),
        },
        "mcp" => match rest.first().map(String::as_str) {
            Some("login") => {
                // shape: like `agents` (CLI-H6), an option placed before `mcp` is refused.
                if let Some(first) = root.typed.first() {
                    return Err(unknown(first));
                }
                let (parsed, _) = parse_opts(&rest[1..], MCP_LOGIN, false)?;
                if parsed.flag("help") {
                    return Ok(Invocation::McpLogin { name: String::new(), parsed });
                }
                match parsed.positionals.len() {
                    0 => Err(CliError("error: missing required argument 'name'".into())),
                    1 => Ok(Invocation::McpLogin { name: parsed.positionals[0].clone(), parsed }),
                    n => Err(CliError(format!(
                        "error: too many arguments for 'login'. Expected 1 argument but got {n}."
                    ))),
                }
            }
            Some("list") => {
                if let Some(first) = root.typed.first() {
                    return Err(unknown(first));
                }
                let (parsed, _) = parse_opts(&rest[1..], MCP_LIST, false)?;
                if !parsed.flag("help") {
                    arity(&parsed, "list", 0, 0, "")?;
                }
                Ok(Invocation::McpList { parsed })
            }
            Some(action @ ("add-json" | "remove" | "logout")) => {
                if let Some(first) = root.typed.first() {
                    return Err(unknown(first));
                }
                let (specs, min, arg) = match action {
                    "add-json" => (MCP_ADD_JSON, 2, "json"),
                    "remove" => (MCP_REMOVE, 1, "name"),
                    _ => (MCP_LOGOUT, 1, "name"),
                };
                let (parsed, _) = parse_opts(&rest[1..], specs, false)?;
                if !parsed.flag("help") {
                    arity(&parsed, action, min, min, if parsed.positionals.is_empty() { "name" } else { arg })?;
                }
                Ok(match action {
                    "add-json" => Invocation::McpAddJson { parsed },
                    "remove" => Invocation::McpRemove { parsed },
                    _ => Invocation::McpLogout { parsed },
                })
            }
            Some(action) if !action.starts_with('-') => Ok(Invocation::NotSimulated(format!("mcp {action}"))),
            _ => Ok(Invocation::NotSimulated("mcp".into())),
        },
        "plugin" | "plugins" => match rest.first().map(String::as_str) {
            Some("list") => {
                // shape: like `agents` (CLI-H6), an option placed before `plugin` is refused.
                if let Some(first) = root.typed.first() {
                    return Err(unknown(first));
                }
                let (parsed, _) = parse_opts(&rest[1..], PLUGIN_LIST, false)?;
                if !parsed.positionals.is_empty() {
                    return Err(CliError(format!(
                        "error: too many arguments for 'list'. Expected 0 arguments but got {}.",
                        parsed.positionals.len()
                    )));
                }
                Ok(Invocation::PluginList { parsed })
            }
            Some("marketplace") => match rest.get(1).map(String::as_str) {
                Some(action) if !action.starts_with('-') => match marketplace_spec(action) {
                    Some(g) => library(g, &root, &rest[2..], action),
                    None => Ok(Invocation::NotSimulated(format!("{name} marketplace {action}"))),
                },
                _ => Ok(Invocation::NotSimulated(format!("{name} marketplace"))),
            },
            Some(action) if !action.starts_with('-') => match plugin_spec(action) {
                Some(g) => library(g, &root, &rest[1..], action),
                None => Ok(Invocation::NotSimulated(format!("{name} {action}"))),
            },
            _ => Ok(Invocation::NotSimulated(name.to_string())),
        },
        other => Ok(Invocation::NotSimulated(other.to_string())),
    }
}

/// One library subcommand's grammar.
struct Grammar {
    command: crate::library::Command,
    specs: &'static [Spec],
    /// Positional bounds and the positional's name (commander's "missing required argument").
    min: usize,
    max: usize,
    arg: &'static str,
}

const fn grammar(
    command: crate::library::Command,
    specs: &'static [Spec],
    min: usize,
    max: usize,
    arg: &'static str,
) -> Grammar {
    Grammar { command, specs, min, max, arg }
}

fn plugin_spec(action: &str) -> Option<Grammar> {
    use crate::library::Command;
    Some(match action {
        "install" | "i" => grammar(Command::Install, PLUGIN_INSTALL, 1, 1, "plugin"),
        "update" => grammar(Command::Update, PLUGIN_UPDATE, 1, 1, "plugin"),
        "uninstall" | "remove" | "rm" => grammar(Command::Uninstall, PLUGIN_UNINSTALL, 1, 1, "plugin"),
        "enable" => grammar(Command::Enable, PLUGIN_ENABLE, 1, 1, "plugin"),
        "disable" => grammar(Command::Disable, PLUGIN_DISABLE, 0, 1, "plugin"),
        "configure" => grammar(Command::Configure, PLUGIN_CONFIGURE, 1, 1, "plugin"),
        _ => return None,
    })
}

fn marketplace_spec(action: &str) -> Option<Grammar> {
    use crate::library::Command;
    Some(match action {
        "add" => grammar(Command::MarketAdd, MARKETPLACE_ADD, 1, 1, "source"),
        "list" => grammar(Command::MarketList, MARKETPLACE_LIST, 0, 0, ""),
        "remove" | "rm" => grammar(Command::MarketRemove, MARKETPLACE_REMOVE, 1, 1, "name"),
        "update" => grammar(Command::MarketUpdate, MARKETPLACE_UPDATE, 0, 1, "name"),
        _ => return None,
    })
}

/// Parses a library subcommand's own options and positionals (`--help` needs none).
fn library(g: Grammar, root: &Parsed, rest: &[String], action: &str) -> Result<Invocation, CliError> {
    // shape: like `agents` (CLI-H6), an option placed before `plugin` is refused.
    if let Some(first) = root.typed.first() {
        return Err(unknown(first));
    }
    let (parsed, _) = parse_opts(rest, g.specs, false)?;
    if !parsed.flag("help") {
        arity(&parsed, action, g.min, g.max, g.arg)?;
    }
    Ok(Invocation::Library { command: g.command, parsed })
}

/// Commander's positional checks: a missing argument, or too many.
fn arity(parsed: &Parsed, action: &str, min: usize, max: usize, arg: &str) -> Result<(), CliError> {
    let n = parsed.positionals.len();
    if n < min {
        return Err(CliError(format!("error: missing required argument '{arg}'")));
    }
    if n > max {
        return Err(CliError(format!(
            "error: too many arguments for '{action}'. Expected {max} argument{} but got {n}.",
            if max == 1 { "" } else { "s" }
        )));
    }
    Ok(())
}

fn unknown(opt: &str) -> CliError {
    CliError(format!("error: unknown option '{opt}'"))
}

fn find<'a>(specs: &'a [Spec], name: &str) -> Option<&'a Spec> {
    specs.iter().find(|s| s.names.contains(&name))
}

/// Parses options and positionals. With `subcommands`, the first positional that names a
/// subcommand stops parsing and its index is returned.
fn parse_opts(argv: &[String], specs: &[Spec], subcommands: bool) -> Result<(Parsed, Option<usize>), CliError> {
    let mut p = Parsed::default();
    let mut i = 0;
    let mut only_positional = false;
    while i < argv.len() {
        let a = &argv[i];
        i += 1;
        if only_positional {
            p.positionals.push(a.clone());
            continue;
        }
        if a == "--" {
            only_positional = true;
            continue;
        }
        if a.len() > 1 && a.starts_with('-') {
            let (name, inline) = match a.split_once('=') {
                Some((n, v)) if a.starts_with("--") => (n, Some(v.to_string())),
                _ => (a.as_str(), None),
            };
            let Some(spec) = find(specs, name) else {
                if subcommands && REAL_UNSIMULATED.contains(&name) {
                    return Err(CliError(format!(
                        "fake-claude: option '{name}' is a real Claude Code option that fake-claude does not simulate"
                    )));
                }
                return Err(unknown(name));
            };
            p.typed.push(name.to_string());
            let label = || format!("{} {}", spec.names.last().copied().unwrap_or(name), spec.meta);
            let entry_values: Vec<String> = match spec.kind {
                Kind::Flag => vec!["true".into()],
                Kind::Value => match inline {
                    Some(v) => vec![v],
                    None => {
                        let Some(v) = argv.get(i) else {
                            return Err(CliError(format!("error: option '{}' argument missing", label())));
                        };
                        i += 1;
                        vec![v.clone()]
                    }
                },
                Kind::Optional => match inline {
                    Some(v) => vec![v],
                    None => match argv.get(i) {
                        Some(v) if !v.starts_with('-') => {
                            i += 1;
                            vec![v.clone()]
                        }
                        _ => vec![String::new()],
                    },
                },
                Kind::Variadic => {
                    let mut vs = Vec::new();
                    if let Some(v) = inline {
                        vs.push(v);
                    }
                    while let Some(v) = argv.get(i) {
                        if v.starts_with('-') && v.len() > 1 {
                            break;
                        }
                        vs.push(v.clone());
                        i += 1;
                    }
                    if vs.is_empty() {
                        return Err(CliError(format!("error: option '{}' argument missing", label())));
                    }
                    vs
                }
            };
            if !spec.choices.is_empty() {
                for v in &entry_values {
                    if !spec.choices.contains(&v.as_str()) {
                        let listed: Vec<&str> = spec.choices.iter().copied().filter(|c| *c != "default").collect();
                        return Err(CliError(format!(
                            "error: option '{}' argument '{v}' is invalid. Allowed choices are {}.",
                            label(),
                            listed.join(", ")
                        )));
                    }
                }
            }
            p.opts.entry(spec.key).or_default().extend(entry_values);
            continue;
        }
        if subcommands && p.positionals.is_empty() && SUBCOMMANDS.contains(&a.as_str()) {
            return Ok((p, Some(i - 1)));
        }
        p.positionals.push(a.clone());
    }
    Ok((p, None))
}

fn invalid(key: &str, meta: &str, v: &str) -> CliError {
    CliError(format!("error: option '--{key} {meta}' argument '{v}' is invalid."))
}

fn validate_root(p: &Parsed) -> Result<(), CliError> {
    if let Some(v) = p.value("max-turns")
        && !v.parse::<u32>().is_ok_and(|n| n > 0)
    {
        return Err(invalid("max-turns", "<turns>", v));
    }
    if let Some(v) = p.value("max-budget-usd")
        && !v.parse::<f64>().is_ok_and(|n| n.is_finite() && n > 0.0)
    {
        return Err(invalid("max-budget-usd", "<amount>", v));
    }
    if let Some(v) = p.value("setting-sources") {
        for s in v.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            if !["user", "project", "local"].contains(&s) {
                return Err(CliError(format!(
                    "Error: Invalid setting source: {s}. Valid options are: user, project, local"
                )));
            }
        }
    }
    if let Some(v) = p.value("session-id")
        && uuid::Uuid::parse_str(v).is_err()
    {
        return Err(CliError("Error: Invalid session ID. Must be a valid UUID.".into()));
    }
    Ok(())
}

/// Splits `--allowedTools` / `--disallowedTools` values on commas and spaces outside
/// parentheses (`"Bash(git *) Edit"` is two rules).
pub fn tool_rules(values: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for v in values {
        let mut depth = 0i32;
        let mut cur = String::new();
        for c in v.chars() {
            match c {
                '(' => {
                    depth += 1;
                    cur.push(c);
                }
                ')' => {
                    depth -= 1;
                    cur.push(c);
                }
                ',' | ' ' if depth <= 0 => {
                    if !cur.trim().is_empty() {
                        out.push(cur.trim().to_string());
                    }
                    cur.clear();
                }
                _ => cur.push(c),
            }
        }
        if !cur.trim().is_empty() {
            out.push(cur.trim().to_string());
        }
    }
    out
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn args(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn parses_the_flags_monolith_passes() {
        let Invocation::Root(p) = parse(&args(&[
            "--plugin-dir",
            "a",
            "--plugin-dir=b",
            "--settings",
            "{}",
            "--add-dir",
            "x",
            "y",
            "--model",
            "haiku",
            "-n",
            "chat",
            "--resume",
            "--fork-session",
        ]))
        .unwrap() else {
            panic!("not root")
        };
        assert_eq!(p.values("plugin-dir"), ["a", "b"]);
        assert_eq!(p.values("add-dir"), ["x", "y"]);
        assert_eq!(p.value("resume"), Some(""));
        assert!(p.flag("fork-session"));
        assert!(p.positionals.is_empty());
    }

    #[test]
    fn errors_like_commander() {
        assert_eq!(parse(&args(&["--nope"])).unwrap_err().0, "error: unknown option '--nope'");
        assert!(parse(&args(&["--bare"])).unwrap_err().0.contains("does not simulate"));
        assert!(parse(&args(&["--output-format", "xml"])).unwrap_err().0.contains("Allowed choices are text"));
        assert!(parse(&args(&["--model"])).unwrap_err().0.contains("argument missing"));
        assert_eq!(
            parse(&args(&["--settings", "{}", "agents", "--json"])).unwrap_err().0,
            "error: unknown option '--settings'"
        );
        assert!(matches!(parse(&args(&["agents", "--json", "--all"])).unwrap(), Invocation::Agents { .. }));
        assert!(matches!(
            parse(&args(&["auth", "status", "--text"])).unwrap(),
            Invocation::AuthStatus { text: true, .. }
        ));
        assert!(matches!(parse(&args(&["install"])).unwrap(), Invocation::NotSimulated(_)));
    }

    #[test]
    fn mcp_login_list_and_the_changes_are_simulated() {
        let Invocation::McpLogin { name, parsed } = parse(&args(&["mcp", "login", "docs"])).unwrap() else {
            panic!("not mcp login")
        };
        assert_eq!(name, "docs");
        assert!(!parsed.flag("no-browser"));
        let Invocation::McpLogin { name, parsed } =
            parse(&args(&["mcp", "login", "--no-browser", "claude.ai Calendar"])).unwrap()
        else {
            panic!("not mcp login")
        };
        assert_eq!(name, "claude.ai Calendar");
        assert!(parsed.flag("no-browser"));
        assert!(matches!(
            parse(&args(&["mcp", "login", "--help"])).unwrap(),
            Invocation::McpLogin { name, .. } if name.is_empty()
        ));
        assert_eq!(parse(&args(&["mcp", "login"])).unwrap_err().0, "error: missing required argument 'name'");
        assert!(parse(&args(&["mcp", "login", "a", "b"])).unwrap_err().0.contains("too many arguments"));
        assert_eq!(parse(&args(&["mcp", "login", "--x", "a"])).unwrap_err().0, "error: unknown option '--x'");
        assert_eq!(
            parse(&args(&["--settings", "{}", "mcp", "login", "docs"])).unwrap_err().0,
            "error: unknown option '--settings'"
        );
        for other in [&["mcp", "get", "docs"][..], &["mcp", "add", "x", "y"], &["mcp"], &["mcp", "--help"]] {
            assert!(matches!(parse(&args(other)).unwrap(), Invocation::NotSimulated(_)), "{other:?}");
        }
        assert!(matches!(parse(&args(&["mcp", "list"])).unwrap(), Invocation::McpList { .. }));
        assert!(matches!(parse(&args(&["mcp", "list", "--help"])).unwrap(), Invocation::McpList { .. }));
        assert!(parse(&args(&["mcp", "list", "x"])).unwrap_err().0.contains("too many arguments for 'list'"));
        let add = ["mcp", "add-json", "docs", "-", "--scope", "local", "--client-secret"];
        let Invocation::McpAddJson { parsed } = parse(&args(&add)).unwrap() else { panic!("not mcp add-json") };
        assert_eq!(parsed.positionals, ["docs", "-"]);
        assert_eq!((parsed.value("scope"), parsed.flag("client-secret")), (Some("local"), true));
        assert_eq!(parse(&args(&["mcp", "add-json"])).unwrap_err().0, "error: missing required argument 'name'");
        assert_eq!(parse(&args(&["mcp", "add-json", "x"])).unwrap_err().0, "error: missing required argument 'json'");
        assert!(parse(&args(&["mcp", "add-json", "x", "-", "--scope", "odd"])).is_err());
        assert!(matches!(parse(&args(&["mcp", "remove", "x", "-s", "user"])).unwrap(), Invocation::McpRemove { .. }));
        assert!(matches!(parse(&args(&["mcp", "logout", "x"])).unwrap(), Invocation::McpLogout { .. }));
        assert!(parse(&args(&["mcp", "logout"])).is_err() && parse(&args(&["mcp", "remove", "a", "b"])).is_err());
    }

    #[test]
    fn library_subcommands_take_their_own_options() {
        use crate::library::Command;
        let parse_lib = |argv: &[&str]| match parse(&args(argv)).unwrap() {
            Invocation::Library { command, parsed } => (command, parsed),
            other => panic!("{argv:?}: {other:?}"),
        };
        let (c, p) = parse_lib(&[
            "plugin",
            "install",
            "formatter@acme-tools",
            "--scope",
            "local",
            "--json",
            "--accept-command",
            "ab",
        ]);
        assert_eq!(c, Command::Install);
        assert_eq!(p.positionals, ["formatter@acme-tools"]);
        assert_eq!((p.value("scope"), p.value("accept-command")), (Some("local"), Some("ab")));
        assert!(p.flag("json") && !p.flag("yes"));
        let (c, p) = parse_lib(&["plugins", "i", "x", "-y", "--config", "a=1", "--config", "b=2"]);
        assert_eq!(c, Command::Install);
        assert!(p.flag("yes"));
        assert_eq!(p.values("config"), ["a=1", "b=2"]);
        for rm in ["uninstall", "remove", "rm"] {
            let (c, p) = parse_lib(&["plugin", rm, "x@m", "-s", "user", "--keep-data"]);
            assert_eq!(c, Command::Uninstall);
            assert!(p.flag("keep-data"));
        }
        assert_eq!(parse_lib(&["plugin", "enable", "x@m"]).0, Command::Enable);
        assert_eq!(parse_lib(&["plugin", "disable", "--all"]).0, Command::Disable);
        let (c, p) = parse_lib(&["plugin", "configure", "x@m", "--values-stdin", "--json"]);
        assert_eq!(c, Command::Configure);
        assert!(p.flag("values-stdin"));
        let (c, p) = parse_lib(&[
            "plugin",
            "marketplace",
            "add",
            "acme/tools",
            "--scope",
            "user",
            "--sparse",
            "a",
            "b",
            "--json",
        ]);
        assert_eq!(c, Command::MarketAdd);
        assert_eq!(p.values("sparse"), ["a", "b"]);
        assert!(p.flag("json"));
        assert_eq!(parse_lib(&["plugin", "marketplace", "list", "--json"]).0, Command::MarketList);
        assert_eq!(parse_lib(&["plugin", "marketplace", "rm", "acme-tools"]).0, Command::MarketRemove);
        assert_eq!(parse_lib(&["plugin", "marketplace", "update"]).0, Command::MarketUpdate);
        assert_eq!(parse_lib(&["plugin", "marketplace", "add", "--help"]).0, Command::MarketAdd);

        assert_eq!(parse(&args(&["plugin", "install"])).unwrap_err().0, "error: missing required argument 'plugin'");
        assert_eq!(
            parse(&args(&["plugin", "marketplace", "add"])).unwrap_err().0,
            "error: missing required argument 'source'"
        );
        assert!(
            parse(&args(&["plugin", "enable", "a", "b"])).unwrap_err().0.contains("too many arguments for 'enable'")
        );
        assert!(
            parse(&args(&["plugin", "install", "x", "--scope", "managed"]))
                .unwrap_err()
                .0
                .contains("Allowed choices are user, project, local")
        );
        assert_eq!(
            parse(&args(&["plugin", "marketplace", "add", "x", "-s", "user"])).unwrap_err().0,
            "error: unknown option '-s'"
        );
        assert_eq!(
            parse(&args(&["--settings", "{}", "plugin", "install", "x"])).unwrap_err().0,
            "error: unknown option '--settings'"
        );
    }

    #[test]
    fn plugin_list_and_what_stays_not_simulated() {
        for argv in [&["plugin", "list", "--json"][..], &["plugins", "list", "--json"]] {
            let Invocation::PluginList { parsed } = parse(&args(argv)).unwrap() else { panic!("not plugin list") };
            assert!(parsed.flag("json"), "{argv:?}");
        }
        let Invocation::PluginList { parsed } = parse(&args(&["plugin", "list"])).unwrap() else {
            panic!("not plugin list")
        };
        assert!(!parsed.flag("json"));
        assert!(matches!(parse(&args(&["plugin", "list", "--help"])).unwrap(), Invocation::PluginList { .. }));
        assert!(parse(&args(&["plugin", "list", "x"])).unwrap_err().0.contains("too many arguments"));
        assert_eq!(parse(&args(&["plugin", "list", "--all"])).unwrap_err().0, "error: unknown option '--all'");
        assert_eq!(
            parse(&args(&["--settings", "{}", "plugin", "list", "--json"])).unwrap_err().0,
            "error: unknown option '--settings'"
        );
        assert!(matches!(
            parse(&args(&["plugin", "list", "--json", "--available"])).unwrap(),
            Invocation::PluginList { .. }
        ));
        for other in
            [&["plugin", "details", "x@m"][..], &["plugin", "marketplace"], &["plugins"], &["plugin", "--help"]]
        {
            assert!(matches!(parse(&args(other)).unwrap(), Invocation::NotSimulated(_)), "{other:?}");
        }
    }

    #[test]
    fn splits_tool_rules() {
        assert_eq!(tool_rules(&args(&["Bash(git *) Edit,Read"])), ["Bash(git *)", "Edit", "Read"]);
    }
}
