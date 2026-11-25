//! What a chat loaded (W3-02a; docs/design/extensions.md): the extension lists of
//! `system/init`, the `initialize` catalog (agents, output styles), the `mcp_status`
//! answer as [`McpServerView`](mcp_status) rows, and the MCP server a tool call belongs to.
//!
//! An MCP server's `config` is treated as a secret (hard constraint 2): only the env and
//! header **names**, the URL **origin**, the program's **basename**, the script it runs, the
//! **argument count** and, when every one of them is safe, the arguments
//! ([`crate::command_line`]) are kept. Its error text is scrubbed of the config's other values
//! and of URL paths and queries. Nothing here logs a value.

use std::collections::HashMap;

use monolith_core::{Event, EventKind, Timestamp};
use serde_json::{Map, Value, json};

use super::{clean_text, truncate};
use crate::command_line;

/// Servers kept from one `mcp_status` answer or init.
pub const MAX_SERVERS: usize = 100;
/// Tools kept per server.
pub const MAX_TOOLS: usize = 200;
/// Names kept per init list (skills, agents, commands).
pub const MAX_NAMES: usize = 500;
/// Plugins kept per init.
pub const MAX_PLUGINS: usize = 200;
/// Plugin load errors kept per init.
pub const MAX_PLUGIN_ERRORS: usize = 50;
/// The length an error or message text is capped at.
pub const MAX_ERROR: usize = 500;
/// The characters a failure's reason is capped at.
pub const MAX_REASON: usize = 300;
/// Arguments kept of one server.
const MAX_ARGS: usize = 50;

/// The statuses the CLI reports (`McpServerStatus.status`, sdk.d.ts); anything else shows
/// as the CLI named it, cleaned and capped.
pub const MCP_STATUSES: &[&str] = &["connected", "failed", "needs-auth", "pending", "disabled"];

fn text(v: Option<&Value>, max: usize) -> Option<String> {
    v.and_then(Value::as_str).map(|t| clean_text(truncate(t, max).0)).filter(|t| !t.is_empty())
}

/// A short word the CLI reports (a status, a source, a scope, a type): cleaned, at most 32
/// characters.
fn word(v: Option<&Value>) -> Option<String> {
    text(v, 32)
}

/// The names of an init list (`skills`, `agents`, `terminal_slash_commands`), cleaned, at
/// most [`MAX_NAMES`]. Objects with a `name` count as their name.
pub fn names(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|n| match n {
            Value::String(n) => Some(n.as_str()),
            Value::Object(o) => o.get("name").and_then(Value::as_str),
            _ => None,
        })
        .map(|n| clean_text(truncate(n, 200).0))
        .filter(|n| !n.is_empty())
        .take(MAX_NAMES)
        .map(Value::String)
        .collect()
}

/// Init's `mcp_servers`: `[{name, status, source?}]`.
pub fn init_servers(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let name = text(m.get("name"), 200)?;
            let mut o = json!({ "name": name, "status": word(m.get("status")) });
            if let Some(source) = word(m.get("source")) {
                o["source"] = Value::String(source);
            }
            Some(o)
        })
        .take(MAX_SERVERS)
        .collect()
}

/// Init's `plugins`: `[{name, own, id?, marketplace?, path?}]`, without the CLI's built-in ones.
/// `own` marks Monolith's bridge ([`crate::plugin::PLUGIN_NAME`]), whose path (the chat's runtime
/// folder) is not kept. `id` is what settings files call it (`name@marketplace`).
pub fn loaded_plugins(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| {
            let name = text(p.get("name"), 200)?;
            let source = text(p.get("source"), 201);
            let marketplace = source.as_deref().and_then(|s| s.rsplit_once('@')).map(|(_, m)| m);
            if marketplace == Some("builtin") {
                return None;
            }
            let own = name == crate::plugin::PLUGIN_NAME;
            let mut o = json!({ "name": name, "own": own });
            if !own && let Some(path) = text(p.get("path"), 1000) {
                o["path"] = Value::String(path);
            }
            if !own && let (Some(id), Some(marketplace)) = (&source, marketplace) {
                o["marketplace"] = Value::String(marketplace.to_string());
                o["id"] = Value::String(id.clone());
            }
            Some(o)
        })
        .take(MAX_PLUGINS)
        .collect()
}

/// Init's `plugin_errors`: `[{plugin, type, message, path?}]`, the message capped.
pub fn plugin_errors(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|e| {
            let plugin = text(e.get("plugin"), 200).or_else(|| text(e.get("name"), 200))?;
            let mut o = json!({
                "plugin": plugin,
                "type": word(e.get("type")),
                "message": text(e.get("message").or_else(|| e.get("error")), MAX_ERROR),
            });
            if let Some(path) = text(e.get("path"), 1000) {
                o["path"] = Value::String(path);
            }
            Some(o)
        })
        .take(MAX_PLUGIN_ERRORS)
        .collect()
}

/// Where a slash command comes from (W3-02c groups the `/` menu by it): `builtin` (the
/// CLI's own, `SlashCommand.builtin`), `mcpPrompt` (`mcp__…`), `account` (synced from the
/// account, `anthropic-skills:…`), `plugin` (`<plugin>:<name>`), else `custom` (a skill or
/// command file of the user or the project).
pub fn command_origin(name: &str, builtin: bool) -> &'static str {
    if builtin {
        "builtin"
    } else if name.starts_with("mcp__") {
        "mcpPrompt"
    } else if name.starts_with("anthropic-skills:") {
        "account"
    } else if name.contains(':') {
        "plugin"
    } else {
        "custom"
    }
}

/// How long a `system/commands_changed` waits for the next one: 2.1.331 sends up to three in
/// the first two seconds, as the account's skills load (V1, spike-v1.md F12; each holds the
/// whole list, and the event is stored).
pub const COMMANDS_FOLD_MS: i64 = 2000;

/// Folds `commandsChanged` events: what changes within [`COMMANDS_FOLD_MS`] goes out once, as
/// the latest list, and a list like the one published last not at all.
#[derive(Debug, Default)]
pub struct CommandFold {
    waiting: Option<(Event, Timestamp)>,
    published: Option<Value>,
}

/// Whether an event is a `commandsChanged`.
fn is_commands(e: &Event) -> bool {
    matches!(&e.kind, EventKind::Other(k) if k == "commandsChanged")
}

impl CommandFold {
    /// Takes the stream's `commandsChanged` events out of `events`; they wait here.
    pub fn take(&mut self, events: &mut Vec<Event>, ts: Timestamp) {
        for e in events.extract_if(.., |e| is_commands(e)) {
            let due = self.waiting.as_ref().map_or(Timestamp(ts.0.saturating_add(COMMANDS_FOLD_MS)), |(_, due)| *due);
            self.waiting = Some((e, due));
        }
    }

    /// Events go out: a `commandsChanged` among them (`initialize`, a reload, the fold's own)
    /// is the list published last, and what waited is older than it.
    pub fn publishing(&mut self, events: &[Event]) {
        if let Some(e) = events.iter().rfind(|e| is_commands(e)) {
            self.published = Some(e.payload.clone());
            self.waiting = None;
        }
    }

    /// When the waiting list goes out (None: none waits).
    pub fn due(&self) -> Option<Timestamp> {
        self.waiting.as_ref().map(|(_, due)| *due)
    }

    /// The waiting list once its time has come, unless it is the one published last.
    pub fn flush_due(&mut self, ts: Timestamp) -> Option<Event> {
        if self.due().is_some_and(|d| d <= ts) { self.flush(ts) } else { None }
    }

    /// The waiting list now (the process ended).
    pub fn flush(&mut self, ts: Timestamp) -> Option<Event> {
        let (mut e, _) = self.waiting.take()?;
        e.ts = ts;
        (self.published.as_ref() != Some(&e.payload)).then_some(e)
    }
}

/// The `sessionCatalogChanged` payload of an `initialize` response: `{agents[{name,
/// description?, model?}], outputStyle?, availableOutputStyles[], fastModeState?}`.
pub fn catalog(r: &Value) -> Value {
    let agents: Vec<Value> = r
        .get("agents")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|a| {
            let name = text(a.get("name"), 200)?;
            let mut o = json!({ "name": name });
            if let Some(d) = text(a.get("description"), 1000) {
                o["description"] = Value::String(d);
            }
            if let Some(m) = text(a.get("model"), 100) {
                o["model"] = Value::String(m);
            }
            Some(o)
        })
        .take(200)
        .collect();
    let styles: Vec<Value> = names(r.get("available_output_styles")).into_iter().take(100).collect();
    json!({
        "agents": agents,
        "outputStyle": text(r.get("output_style"), 100),
        "availableOutputStyles": styles,
        "fastModeState": word(r.get("fast_mode_state")),
    })
}

/// A server name as it appears in its tools' names: every character outside
/// `[A-Za-z0-9_-]` becomes `_` (`plugin:issue-kit:tracker` → `plugin_issue-kit_tracker`).
// shape: Claude Code's MCP name normalization (extensions.md §1.1, `pages/mcp.md`
// §Plugin-provided MCP servers); V2 checks it for account connectors.
pub fn normalized(name: &str) -> String {
    name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect()
}

/// A tool's name as the model calls it: `mcp__<normalized server>__<tool>` (a name that is
/// already qualified stays).
pub fn qualified(server: &str, tool: &str) -> String {
    if tool.starts_with("mcp__") { tool.to_string() } else { format!("mcp__{}__{}", normalized(server), tool) }
}

/// `scheme://host[:port]` of an `http`, `https`, `ws` or `wss` URL; nothing else of it
/// (user info, path, query and fragment are dropped).
pub fn url_origin(url: &str) -> Option<String> {
    let (scheme, rest) = url.trim().split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if !matches!(scheme.as_str(), "http" | "https" | "ws" | "wss") {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("");
    let ok = !host.is_empty()
        && host.len() <= 255
        && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']' | '_'));
    ok.then(|| format!("{scheme}://{}", host.to_ascii_lowercase()))
}

/// A server's transport from its config `type` (stdio when it names a `command`).
fn transport(config: &Map<String, Value>) -> &'static str {
    match config.get("type").and_then(Value::as_str) {
        Some("stdio") => "stdio",
        Some("http") => "http",
        Some("sse" | "sse-ide") => "sse",
        Some("ws" | "ws-ide") => "ws",
        Some("sdk") => "sdk",
        Some("claudeai-proxy") => "claudeai-proxy",
        Some(_) => "other",
        None if config.contains_key("command") => "stdio",
        None if config.contains_key("url") => "http",
        None => "other",
    }
}

/// The names of an object's keys (env, headers), cleaned, at most 50.
fn key_names(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_object)
        .into_iter()
        .flat_map(|m| m.keys())
        .map(|k| clean_text(truncate(k, 64).0))
        .filter(|k| !k.is_empty())
        .take(50)
        .map(Value::String)
        .collect()
}

/// A local server's program and arguments.
fn command_of(config: &Map<String, Value>) -> Option<(&str, Vec<&str>)> {
    let program = config.get("command").and_then(Value::as_str)?;
    let args = config.get("args").and_then(Value::as_array).into_iter().flatten();
    // What is no text counts as an argument that is not shown.
    Some((program, args.map(|a| a.as_str().unwrap_or_default()).collect()))
}

/// Every value of `config` that must not reach a stored text: env and header values, the
/// arguments that are not safe, the URL and the command (at least 4 characters each).
fn secrets(config: &Map<String, Value>) -> Vec<String> {
    let mut out = Vec::new();
    for key in ["env", "headers"] {
        for v in config.get(key).and_then(Value::as_object).into_iter().flat_map(|m| m.values()) {
            if let Some(t) = v.as_str() {
                out.push(t.to_string());
            }
        }
    }
    if let Some((program, args)) = command_of(config) {
        let safe = command_line::read(program, &args).safe;
        out.extend(args.iter().zip(safe).filter(|(_, safe)| !safe).map(|(a, _)| (*a).to_string()));
    }
    for key in ["url", "command", "headersHelper"] {
        if let Some(t) = config.get(key).and_then(Value::as_str) {
            out.push(t.to_string());
        }
    }
    out.retain(|t| t.chars().count() >= 4);
    // Longest first, so a value that contains another is replaced whole.
    out.sort_by_key(|t| std::cmp::Reverse(t.len()));
    out
}

/// `text` with every secret replaced by `…` and every URL cut to its origin.
pub fn scrub(text: &str, secrets: &[String]) -> String {
    let mut t = text.to_string();
    for s in secrets {
        if t.contains(s.as_str()) {
            t = t.replace(s.as_str(), "…");
        }
    }
    scrub_urls(&t)
}

/// Every `http(s)://` or `ws(s)://` URL in `text` cut to its origin (`…` after it when
/// something was cut).
fn scrub_urls(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) =
        ["http://", "https://", "ws://", "wss://"].iter().filter_map(|p| rest.to_ascii_lowercase().find(p)).min()
    {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        let end =
            tail.find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ')' | '>' | ',')).unwrap_or(tail.len());
        let url = &tail[..end];
        match url_origin(url) {
            Some(origin) => {
                out.push_str(&origin);
                if url.len() > origin.len() {
                    out.push('…');
                }
            }
            None => out.push('…'),
        }
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

/// Why a server failed: `{exitCode?, reason?}` of its scrubbed error. The reason is the last line
/// that says anything but how the process ended.
fn failure(error: &str) -> Value {
    let mut exit_code = None;
    let mut reason = None;
    for line in error.lines().map(str::trim) {
        let line = without_mcp_code(line);
        if line.is_empty() || line.starts_with("at ") {
            continue;
        }
        let rest = match exit(line) {
            Some((code, before, after)) => {
                exit_code = Some(code);
                if after.is_empty() { if is_only_process(before) { "" } else { before } } else { after }
            }
            None => line,
        };
        if !rest.is_empty() {
            reason = Some(rest);
        }
    }
    let mut o = json!({});
    if let Some(code) = exit_code {
        o["exitCode"] = json!(code);
    }
    if let Some(reason) = reason {
        let reason: String = clean_text(reason).chars().take(MAX_REASON).collect();
        o["reason"] = Value::String(reason);
    }
    o
}

/// The text after `MCP error -32000: `.
fn without_mcp_code(line: &str) -> &str {
    let Some(rest) = line.strip_prefix("MCP error ") else { return line };
    match rest.split_once(':') {
        Some((code, rest)) if code.trim().parse::<i64>().is_ok() => rest.trim(),
        _ => line,
    }
}

/// `exit 1`, `exited with code 1`, `exit code 1`: the code, what stands before it and after it.
fn exit(line: &str) -> Option<(u32, &str, &str)> {
    let lower = line.to_ascii_lowercase();
    for (at, _) in lower.match_indices("exit") {
        let mut rest = &lower[at + 4..];
        for word in ["ed", " with", " code"] {
            rest = rest.strip_prefix(word).unwrap_or(rest);
        }
        let Some(digits) = rest.strip_prefix(' ') else { continue };
        let len = digits.bytes().take_while(u8::is_ascii_digit).count();
        if !(1..=5).contains(&len) {
            continue;
        }
        let Ok(code) = digits[..len].parse() else { continue };
        let end = lower.len() - digits.len() + len;
        let (before, after) = (&line[..at], &line[end..]);
        return Some((
            code,
            before.trim().trim_end_matches([':', ',', '(', '-']).trim_end(),
            after.trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | ',' | '.' | ')' | '-')),
        ));
    }
    None
}

/// What stands before an exit code says only whose it is ("Process", "Connection failed: server").
fn is_only_process(before: &str) -> bool {
    let last = before.rsplit(':').next().unwrap_or(before).trim().to_ascii_lowercase();
    ["", "process", "server", "server process", "mcp server", "command", "the process", "the server"]
        .contains(&last.as_str())
}

/// A boolean annotation under either name (`readOnly` or MCP's `readOnlyHint`).
fn hint(annotations: Option<&Value>, key: &str) -> Option<bool> {
    let a = annotations?;
    a.get(key).or_else(|| a.get(format!("{key}Hint"))).and_then(Value::as_bool)
}

/// One tool of a server: `{name, qualified, readOnly?, destructive?, openWorld?, hasUi}`.
fn tool_view(server: &str, t: &Value) -> Option<Value> {
    let name = text(t.get("name"), 200)?;
    let annotations = t.get("annotations");
    let meta = t.get("_meta");
    let has_ui = meta.and_then(Value::as_object).is_some_and(|m| {
        m.get("ui").is_some_and(|u| !u.is_null()) || m.keys().any(|k| k.starts_with("ui/") || k.ends_with("/ui"))
    });
    let mut o = json!({ "name": name, "qualified": clean_text(&qualified(server, &name)), "hasUi": has_ui });
    for key in ["readOnly", "destructive", "openWorld"] {
        if let Some(b) = hint(annotations, key) {
            o[key] = Value::Bool(b);
        }
    }
    Some(o)
}

/// What a local server runs: `{program, script?, args?, argCount}`, the arguments only when every
/// one of them is safe; `argCount` does not count the script.
fn command_view(program: &str, args: &[&str]) -> Value {
    let shown = command_line::read(program, args);
    let mut o = json!({ "program": shown.program, "argCount": shown.others() });
    if let Some(script) = &shown.script {
        o["script"] = Value::String(script.clone());
    }
    if !args.is_empty() && args.len() <= MAX_ARGS && shown.all_safe() {
        // A script or a program is shown without its folder, as the rest of the row.
        let named = |a: &&str| {
            let path = a.contains(['\\', '/']) && !a.starts_with('@') && a.len() > 2;
            if path { command_line::basename(a) } else { (*a).to_string() }
        };
        o["args"] = args.iter().map(named).map(Value::String).collect();
    }
    o
}

/// One `McpServerStatus` as a `McpServerView` (docs/design/extensions.md): `config` reduced
/// to names, the origin and the command's safe parts, the error scrubbed.
fn server_view(m: &Value) -> Option<Value> {
    let name = text(m.get("name"), 200)?;
    let empty = Map::new();
    let config = m.get("config").and_then(Value::as_object).unwrap_or(&empty);
    let transport = transport(config);
    let mut o = json!({
        "name": name,
        "status": word(m.get("status")).unwrap_or_else(|| "other".into()),
        "transport": transport,
        "envNames": key_names(config.get("env")),
        "headerNames": key_names(config.get("headers")),
        "hasHeadersHelper": config.get("headersHelper").is_some_and(|h| !h.is_null()),
    });
    for key in ["source", "scope"] {
        if let Some(w) = word(m.get(key)) {
            o[key] = Value::String(w);
        }
    }
    let endpoint = match (command_of(config), config.get("url").and_then(Value::as_str)) {
        (Some((program, args)), _) => Some(command_view(program, &args)),
        (None, Some(url)) => url_origin(url).map(|origin| json!({ "origin": origin })),
        (None, None) => None,
    };
    if let Some(e) = endpoint {
        o["endpoint"] = e;
    }
    if let Some(info) = m.get("serverInfo").filter(|i| i.is_object()) {
        o["serverInfo"] = json!({ "name": text(info.get("name"), 100), "version": text(info.get("version"), 50) });
    }
    if let Some(error) = m.get("error").and_then(Value::as_str).filter(|e| !e.trim().is_empty()) {
        let scrubbed = scrub(error, &secrets(config));
        if o["status"] == "failed" {
            o["failure"] = failure(&scrubbed);
        }
        o["error"] = Value::String(clean_text(truncate(&scrubbed, MAX_ERROR).0));
    }
    let tools: Vec<Value> = m
        .get("tools")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|t| tool_view(&name, t))
        .take(MAX_TOOLS)
        .collect();
    o["tools"] = Value::Array(tools);
    Some(o)
}

/// The `mcp_status` answer (`{mcpServers: McpServerStatus[]}`) as `McpServerView` rows, at
/// most [`MAX_SERVERS`]. `config` never leaves this function.
// shape: sdk.d.ts `McpServerStatus` and the Python SDK's `mcp_status`; V2 checks it for raw
// clients (extensions.md §8 item 1).
pub fn mcp_status(reply: &Value) -> Vec<Value> {
    reply
        .get("mcpServers")
        .or_else(|| reply.get("mcp_servers"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(server_view)
        .take(MAX_SERVERS)
        .collect()
}

/// Whether a server of a view or init list is still connecting.
pub fn any_pending(servers: &[Value]) -> bool {
    servers.iter().any(|s| s.get("status").and_then(Value::as_str) == Some("pending"))
}

/// Which MCP server a tool belongs to: the tool lists of the latest `mcp_status`, then the
/// longest `mcp__<normalized name>__` prefix among the known server names, then the first
/// segment of the name (W3-02a G10: plugin servers are `plugin:<p>:<s>` while their tools
/// are `mcp__plugin_<p>_<s>__<tool>`).
#[derive(Debug, Default)]
pub struct McpTools {
    /// Qualified tool name to server name, from `mcp_status`.
    tools: HashMap<String, String>,
    /// The server names init and `mcp_status` reported.
    names: Vec<String>,
    /// Each server's reported `source`.
    sources: HashMap<String, String>,
}

impl McpTools {
    /// The servers of an init (names only; the tool lists stay).
    pub fn learn_names(&mut self, servers: &[Value]) {
        for server in servers {
            let Some(name) = server.get("name").and_then(Value::as_str) else { continue };
            if !self.names.iter().any(|n| n == name) && self.names.len() < MAX_SERVERS * 2 {
                self.names.push(name.to_string());
            }
            if let Some(source) = server.get("source").and_then(Value::as_str)
                && self.sources.len() < MAX_SERVERS * 2
            {
                self.sources.insert(name.to_string(), source.to_string());
            }
        }
    }

    /// Whether init or `mcp_status` reported a server of that name.
    pub fn knows(&self, name: &str) -> bool {
        self.names.iter().any(|n| n == name)
    }

    /// The `source` the CLI reported for a server, if any.
    pub fn source_of(&self, name: &str) -> Option<&str> {
        self.sources.get(name).map(String::as_str)
    }

    /// The servers of an `mcp_status` answer ([`mcp_status`] rows): their tools from now on.
    pub fn learn_status(&mut self, servers: &[Value]) {
        self.learn_names(servers);
        for server in servers {
            let Some(name) = server.get("name").and_then(Value::as_str) else { continue };
            self.tools.retain(|_, s| s != name);
            for t in server.get("tools").and_then(Value::as_array).into_iter().flatten() {
                if let Some(q) = t.get("qualified").and_then(Value::as_str) {
                    self.tools.insert(q.to_string(), name.to_string());
                }
            }
        }
    }

    /// The server of the MCP tool `tool` (`None` for a tool that is not `mcp__…`).
    pub fn server_of(&self, tool: &str) -> Option<String> {
        let rest = tool.strip_prefix("mcp__")?;
        if let Some(name) = self.tools.get(tool) {
            return Some(name.clone());
        }
        let by_prefix = self
            .names
            .iter()
            .filter(|n| rest.strip_prefix(normalized(n).as_str()).is_some_and(|r| r.starts_with("__")))
            .max_by_key(|n| normalized(n).len());
        if let Some(name) = by_prefix {
            return Some(name.clone());
        }
        rest.split("__").next().filter(|s| !s.is_empty()).map(str::to_string)
    }
}

/// The tool's server named in a payload: `mcpServer` set from [`McpTools::server_of`].
pub(super) fn set_server(p: &mut Value, tools: &McpTools, name: &str) {
    if let Some(server) = tools.server_of(name) {
        p["mcpServer"] = Value::String(clean_text(&server));
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// F12 (spike-v1.md, a1-control:60-62): three lists in two seconds are one event; a list
    /// like the published one is none.
    #[test]
    fn commands_that_change_while_skills_load_are_one_event() {
        let text = include_str!("../../../../fixtures/claude/2.1.331/stream/a1-control.ndjson");
        let mut m = crate::stream::StreamMapper::new(monolith_core::SessionId::new("s1"));
        let mut fold = CommandFold::default();
        let mut now = 0;
        for l in text.lines() {
            let r: Value = serde_json::from_str(l).unwrap();
            if r["dir"] != "out" || r["line"]["subtype"] != "commands_changed" {
                continue;
            }
            now = r["t"].as_i64().unwrap();
            let mut events = m.map(&r["line"], Timestamp(now)).events;
            assert_eq!(events.len(), 1);
            fold.take(&mut events, Timestamp(now));
            assert!(events.is_empty(), "held");
            assert!(fold.flush_due(Timestamp(now)).is_none());
        }
        let due = fold.due().unwrap();
        assert!(due.0 <= now + COMMANDS_FOLD_MS && due.0 > now, "counted from the first one");
        let e = fold.flush_due(due).expect("the latest list");
        assert_eq!((e.ts, e.payload["commands"].as_array().unwrap().len()), (due, 3));
        fold.publishing(std::slice::from_ref(&e));
        assert!(fold.due().is_none());
        // The same list again: nothing. A new one: one event, at the process's end too.
        let list = |names: &[&str]| {
            let commands: Vec<Value> = names.iter().map(|n| json!({ "name": n })).collect();
            let mut mapper = crate::stream::StreamMapper::new(monolith_core::SessionId::new("s1"));
            mapper
                .map(&json!({ "type": "system", "subtype": "commands_changed", "commands": commands }), Timestamp(1))
                .events
        };
        let mut same = list(&["a", "b"]);
        fold.take(&mut same, Timestamp(10));
        assert!(fold.flush(Timestamp(11)).is_some());
        fold.publishing(&list(&["a", "b"]));
        fold.take(&mut list(&["a", "b"]), Timestamp(20));
        assert!(fold.flush(Timestamp(21)).is_none());
        // What another path published meanwhile (a reload) replaces the waiting one.
        fold.take(&mut list(&["a"]), Timestamp(30));
        fold.publishing(&list(&["c"]));
        assert!(fold.due().is_none());
    }

    /// V1's whole `/` list (a1-control:2): 57 commands, each with its origin.
    #[test]
    fn the_real_command_list_maps_to_its_origins() {
        let text = include_str!("../../../../fixtures/claude/2.1.331/stream/a1-control.ndjson");
        let reply: Value = serde_json::from_str(text.lines().nth(1).unwrap()).unwrap();
        let list = crate::stream::commands(reply["line"]["response"]["response"].get("commands"));
        assert_eq!(list.len(), 57);
        let count = |o: &str| list.iter().filter(|c| c["origin"] == o).count();
        assert_eq!(count("builtin") + count("account") + count("custom") + count("plugin") + count("mcpPrompt"), 57);
        assert!(count("builtin") > 40, "{}", count("builtin"));
        assert!(list.iter().all(|c| c["name"].as_str().is_some_and(|n| !n.is_empty())));
    }

    /// fake-claude's `mixed` set, as `mcp_status` reports it (values are fake secrets).
    fn mixed() -> Value {
        json!({ "mcpServers": [
            { "name": "issues", "status": "connected", "scope": "project", "source": "project",
              "serverInfo": { "name": "issues-server", "version": "1.4.0" },
              "config": { "type": "stdio", "command": "C:\\tools\\node\\node.exe", "args": ["server.js", "--token", "fake-arg-secret-value"],
                          "env": { "ISSUES_TOKEN": "fake-env-secret-value", "ISSUES_URL": "https://issues.example.invalid/api" } },
              "tools": [
                { "name": "search_issues", "description": "Search", "annotations": { "readOnly": true } },
                { "name": "create_issue", "annotations": { "destructiveHint": false, "openWorldHint": true } },
                { "name": "comment" } ] },
            { "name": "plugin:issue-kit:tracker", "status": "connected", "scope": "user", "source": "plugin",
              "config": { "type": "stdio", "command": "npx", "args": ["-y", "tracker-mcp@2.0.1"], "env": {} },
              "tools": [ { "name": "search" }, { "name": "link", "_meta": { "ui": { "resourceUri": "ui://tracker/link" } } } ] },
            { "name": "docs", "status": "needs-auth", "scope": "user", "source": "user",
              "config": { "type": "http", "url": "https://docs.example.invalid/mcp/v1?key=fake-url-secret-value",
                          "headers": { "X-Api-Key": "fake-header-secret-value" } }, "tools": [] },
            { "name": "broken", "status": "failed", "scope": "local", "source": "local",
              "config": { "type": "stdio", "command": "C:\\missing\\server.exe", "args": [], "env": { "BROKEN_KEY": "fake-broken-secret-value" } },
              "error": "Connection failed: spawn C:\\missing\\server.exe ENOENT (BROKEN_KEY=fake-broken-secret-value) see https://help.example.invalid/x?y=z", "tools": [] },
            { "name": "claude.ai Calendar", "status": "needs-auth", "scope": "claudeai", "source": "claudeai",
              "config": { "type": "claudeai-proxy", "url": "https://mcp.example.invalid/v1/connectors/c_123?x=fake-proxy-secret", "id": "c_123" }, "tools": [] }
        ]})
    }

    #[test]
    fn mcp_status_keeps_names_origins_and_counts_but_no_config_values() {
        let rows = mcp_status(&mixed());
        assert_eq!(rows.len(), 5);
        let text = serde_json::to_string(&rows).unwrap();
        for secret in [
            "fake-arg-secret-value",
            "fake-env-secret-value",
            "fake-url-secret-value",
            "fake-header-secret-value",
            "fake-broken-secret-value",
            "fake-proxy-secret",
            "issues.example.invalid/api",
            "C:\\\\tools",
            "/mcp/v1",
            "c_123",
            "?y=z",
        ] {
            assert!(!text.contains(secret), "{secret} leaked: {text}");
        }
        let issues = &rows[0];
        assert_eq!(issues["transport"], "stdio");
        assert_eq!(issues["endpoint"], json!({ "program": "node.exe", "script": "server.js", "argCount": 2 }));
        assert_eq!(issues["envNames"], json!(["ISSUES_TOKEN", "ISSUES_URL"]));
        assert_eq!(issues["serverInfo"], json!({ "name": "issues-server", "version": "1.4.0" }));
        assert_eq!((issues["source"].as_str(), issues["scope"].as_str()), (Some("project"), Some("project")));
        assert_eq!(
            issues["tools"][0],
            json!({ "name": "search_issues", "qualified": "mcp__issues__search_issues", "hasUi": false, "readOnly": true })
        );
        assert_eq!(issues["tools"][1]["destructive"], false);
        assert_eq!(issues["tools"][1]["openWorld"], true);
        let tracker = &rows[1];
        assert_eq!(tracker["tools"][0]["qualified"], "mcp__plugin_issue-kit_tracker__search");
        assert_eq!(tracker["tools"][1]["hasUi"], true);
        assert_eq!(
            tracker["endpoint"],
            json!({ "program": "npx", "script": "tracker-mcp@2.0.1", "argCount": 1, "args": ["-y", "tracker-mcp@2.0.1"] })
        );
        let docs = &rows[2];
        assert_eq!(docs["endpoint"], json!({ "origin": "https://docs.example.invalid" }));
        assert_eq!(docs["headerNames"], json!(["X-Api-Key"]));
        assert_eq!(docs["status"], "needs-auth");
        let broken = &rows[3];
        assert_eq!(
            broken["error"],
            "Connection failed: spawn … ENOENT (BROKEN_KEY=…) see https://help.example.invalid…"
        );
        assert_eq!(
            broken["failure"],
            json!({ "reason": "Connection failed: spawn … ENOENT (BROKEN_KEY=…) see https://help.example.invalid…" })
        );
        assert!(docs.get("failure").is_none());
        assert_eq!(rows[4]["transport"], "claudeai-proxy");
        assert_eq!(rows[4]["endpoint"], json!({ "origin": "https://mcp.example.invalid" }));
        assert!(any_pending(&[json!({ "status": "pending" })]));
        assert!(!any_pending(&rows));
        assert!(mcp_status(&json!({})).is_empty());
        assert!(mcp_status(&json!({ "mcpServers": [{ "status": "connected" }] })).is_empty(), "no name, no row");
    }

    /// A safe argument stays readable in an error, a secret one does not; the exit code and the
    /// reason are told apart.
    #[test]
    fn a_failure_keeps_the_exit_code_and_the_reason() {
        let row = |args: Value, error: &str| {
            let server = json!({ "name": "design-bridge", "status": "failed", "error": error,
                "config": { "type": "stdio", "command": "C:\\bin\\bridge.exe", "args": args } });
            mcp_status(&json!({ "mcpServers": [server] })).remove(0)
        };
        let failed = row(
            json!(["--port", "4110", "--token", "fake-arg-secret-value"]),
            "MCP error -32000: Process exited with code 1\nport 4110 is already in use (token fake-arg-secret-value)",
        );
        assert_eq!(failed["failure"], json!({ "exitCode": 1, "reason": "port 4110 is already in use (token …)" }));
        assert_eq!(failed["endpoint"], json!({ "program": "bridge.exe", "argCount": 4 }));
        let shown = row(json!(["--port", "4110"]), "x");
        assert_eq!(shown["endpoint"]["args"], json!(["--port", "4110"]));
        for (error, want) in [
            ("exit 3", json!({ "exitCode": 3 })),
            ("Server exited with code 1", json!({ "exitCode": 1 })),
            ("Connection failed: process exited with code 127.", json!({ "exitCode": 127 })),
            (
                "Process exited with code 1: port 4110 is in use",
                json!({ "exitCode": 1, "reason": "port 4110 is in use" }),
            ),
            ("port 4110 is in use (exit code 1)", json!({ "exitCode": 1, "reason": "port 4110 is in use" })),
            ("MCP error -32000: Connection closed", json!({ "reason": "Connection closed" })),
            ("a first line\nthe reason\n    at run (x.js:1)\n", json!({ "reason": "the reason" })),
            ("the exit 123456 is no code", json!({ "reason": "the exit 123456 is no code" })),
            ("Existing connection", json!({ "reason": "Existing connection" })),
            ("bad \u{202e}word", json!({ "reason": "bad word" })),
            ("   \n ", Value::Null),
        ] {
            assert_eq!(row(json!([]), error).get("failure").cloned().unwrap_or(Value::Null), want, "{error}");
        }
        assert_eq!(failure(&"x".repeat(900))["reason"].as_str().unwrap().chars().count(), MAX_REASON);
    }

    #[test]
    fn origins_drop_user_info_paths_and_queries() {
        assert_eq!(
            url_origin("https://u:p@Example.invalid:8443/a?b#c").as_deref(),
            Some("https://example.invalid:8443")
        );
        assert_eq!(url_origin("wss://h.invalid").as_deref(), Some("wss://h.invalid"));
        assert_eq!(url_origin("file:///C:/x"), None);
        assert_eq!(url_origin("javascript://x"), None);
        assert_eq!(url_origin("https://"), None);
        assert_eq!(scrub("a https://x.invalid/p?q=1 b", &[]), "a https://x.invalid… b");
        assert_eq!(scrub("token abcd and abcdef", &["abcdef".into(), "abcd".into()]), "token … and …");
    }

    #[test]
    fn plugin_servers_and_names_with_double_underscores_map_to_their_server() {
        let mut tools = McpTools::default();
        tools.learn_names(&init_servers(Some(&json!([
            { "name": "plugin:issue-kit:tracker", "status": "pending", "source": "plugin" },
            { "name": "a__b", "status": "connected" },
            { "name": "a", "status": "connected" },
            { "name": "claude.ai Calendar", "status": "needs-auth" }
        ]))));
        // Before any mcp_status: the longest normalized prefix.
        assert_eq!(
            tools.server_of("mcp__plugin_issue-kit_tracker__search").as_deref(),
            Some("plugin:issue-kit:tracker")
        );
        assert_eq!(tools.server_of("mcp__a__b__tool").as_deref(), Some("a__b"));
        assert_eq!(tools.server_of("mcp__a__tool").as_deref(), Some("a"));
        assert_eq!(tools.server_of("mcp__claude_ai_Calendar__list").as_deref(), Some("claude.ai Calendar"));
        assert_eq!(tools.server_of("mcp__unknown__x").as_deref(), Some("unknown"), "the old first segment");
        assert_eq!(tools.server_of("Read"), None);
        // The tool lists of mcp_status win.
        tools.learn_status(&[
            json!({ "name": "odd", "tools": [{ "name": "t", "qualified": "mcp__plugin_issue-kit_tracker__link" }] }),
        ]);
        assert_eq!(tools.server_of("mcp__plugin_issue-kit_tracker__link").as_deref(), Some("odd"));
    }

    #[test]
    fn init_lists_are_cleaned_and_the_bridge_is_marked_without_its_path() {
        let plugins = loaded_plugins(Some(&json!([
            { "name": crate::plugin::PLUGIN_NAME, "path": "C:\\runtime\\s1\\plugin", "source": "monolith-bridge@inline" },
            { "name": "issue-kit", "path": "C:\\Users\\<user>\\.claude\\plugins\\cache\\m\\issue-kit\\1.2.0", "source": "issue-kit@m" },
            { "name": "core", "source": "core@builtin" },
            { "path": "no name" }
        ])));
        assert_eq!(plugins.len(), 2);
        assert_eq!(plugins[0], json!({ "name": "monolith-bridge", "own": true }));
        assert_eq!(plugins[1]["own"], false);
        assert_eq!((plugins[1]["id"].as_str(), plugins[1]["marketplace"].as_str()), (Some("issue-kit@m"), Some("m")));
        assert!(plugins[1]["path"].as_str().unwrap().ends_with("1.2.0"));
        let errors = plugin_errors(Some(&json!([
            { "plugin": "broken-kit", "type": "hooks-invalid", "message": format!("bad\u{202e} {}", "x".repeat(900)), "path": "C:\\p" }
        ])));
        assert_eq!(errors[0]["plugin"], "broken-kit");
        assert!(errors[0]["message"].as_str().unwrap().len() <= MAX_ERROR);
        assert!(!errors[0]["message"].as_str().unwrap().contains('\u{202e}'));
        assert_eq!(names(Some(&json!(["a", { "name": "b" }, 3, ""]))), vec![json!("a"), json!("b")]);
        let servers =
            init_servers(Some(&json!([{ "name": "x", "status": "pending", "source": "project" }, { "status": "x" }])));
        assert_eq!(servers, vec![json!({ "name": "x", "status": "pending", "source": "project" })]);
    }

    #[test]
    fn command_origins_and_the_catalog() {
        assert_eq!(command_origin("clear", true), "builtin");
        assert_eq!(command_origin("mcp__issues__summarize", false), "mcpPrompt");
        assert_eq!(command_origin("anthropic-skills:pdf", false), "account");
        assert_eq!(command_origin("issue-kit:triage", false), "plugin");
        assert_eq!(command_origin("release-notes", false), "custom");
        let c = catalog(&json!({
            "agents": [{ "name": "Explore", "description": "Fast", "model": "haiku" }, { "name": "reviewer" }, { "x": 1 }],
            "output_style": "default", "available_output_styles": ["default", "Learning"], "fast_mode_state": "off",
            "account": { "email": "someone@example.invalid" }
        }));
        assert_eq!(c["agents"].as_array().unwrap().len(), 2);
        assert_eq!(c["agents"][0], json!({ "name": "Explore", "description": "Fast", "model": "haiku" }));
        assert_eq!(c["availableOutputStyles"], json!(["default", "Learning"]));
        assert_eq!(c["outputStyle"], "default");
        assert!(!c.to_string().contains("example.invalid"));
    }
}
