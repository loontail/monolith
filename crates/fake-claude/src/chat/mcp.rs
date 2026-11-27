//! MCP servers (W3-02a, docs/design/extensions.md "fake-claude"): the set a chat loaded,
//! each server's status over time, and the control requests `mcp_status`, `mcp_toggle`
//! and `mcp_reconnect`; also the sign-in marker that `claude mcp login` writes
//! (`commands.rs`) and the `FAKE_CLAUDE_EXTENSIONS` switch of the richer init lists
//! (`init.rs`).
//!
//! - **Presets** (`FAKE_CLAUDE_MCP`): `one` (`fake-mcp`, a connected user stdio server),
//!   `none`, `mixed` (a project stdio server whose `config` holds env and argument values,
//!   a plugin server with an MCP App tool, a user HTTP server that needs sign-in, a failed
//!   local server whose error repeats an env value, and an account connector), and
//!   `pending` (`mixed` with the project, plugin and HTTP servers pending until
//!   `FAKE_CLAUDE_MCP_CONNECT_MS` after the start; `FAKE_CLAUDE_MCP_SETTLE` says what the
//!   stdio ones become).
//! - **`.mcp.json`** of the launch folder: its servers join every preset (source and scope
//!   `project`). They are pending until the connect time; then a stdio server connects (or
//!   fails, as `FAKE_CLAUDE_MCP_SETTLE` says) and an HTTP or SSE server needs sign-in.
//!   Their `config` echoes the file, values included, as the real CLI's does: the host
//!   must strip them.
//! - **Sign-in.** `claude mcp login <name>` records `<CLAUDE_CONFIG_DIR>\fake-mcp-auth\<name>`
//!   (the text `signed-in`, never a token; only under an explicit `CLAUDE_CONFIG_DIR`). An
//!   OAuth server (http, sse, claudeai-proxy) is connected when that marker existed at the
//!   start or at its last `mcp_reconnect`, else `needs-auth`.
//!
//! - **Left out** (W3-02b, `extensions.rs`): `--settings` `deniedMcpServers`,
//!   `disabledMcpjsonServers` (project servers) and `disableClaudeAiConnectors` keep
//!   servers out of the set for the whole process, and a plugin that is not loaded takes
//!   its `plugin:<plugin>:<server>` servers with it until a `reload_plugins` loads it.
//!   A server out of the set is absent from init, `mcp_status`, `mcp_toggle` and
//!   `mcp_reconnect` ("Server not found").
//!
//! The log records server names and counts, never a `config` value or an error text.

use std::path::{Path, PathBuf};
use std::time::Instant;

use serde_json::{Value, json};

use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_MCP", "one|none|mixed|pending", "one", "structured mode and `mcp login`: the MCP server set (one: fake-mcp; mixed: a server per status and source; pending: mixed with three servers pending until they settle)"),
    knob("FAKE_CLAUDE_MCP_CONNECT_MS", "<ms>|never", "4000", "structured mode: pending MCP servers (the `pending` preset, `.mcp.json`) settle this long after the start"),
    knob("FAKE_CLAUDE_MCP_SETTLE", "connected|failed", "connected", "structured mode: what a pending stdio MCP server settles to (failed: error \"Connection closed\"; one started with `--port <n>` exits with code 1, the port in use)"),
    knob("FAKE_CLAUDE_MCP_DISABLED", "<name>[,<name>...]", "none", "structured mode: the MCP servers the project's own list turned off earlier (`mcp_toggle` turns them on again)"),
    knob("FAKE_CLAUDE_MCP_STATUS", "refuse", "answers", "structured mode: `mcp_status` gets an error response"),
    knob("FAKE_CLAUDE_MCP_LOGIN_EXIT", "<exit code>", "0", "exit code of `mcp login` (0 records the sign-in marker under an explicit CLAUDE_CONFIG_DIR)"),
    knob("FAKE_CLAUDE_EXTENSIONS", "rich", "plain", "structured mode: init and initialize list more skills, plugins, a plugin load error, plugin agents, plugin and MCP-prompt commands and a plugin output style"),
];

/// `FAKE_CLAUDE_MCP_CONNECT_MS` when unset.
const CONNECT_MS: u64 = 4000;
/// At most this many `.mcp.json` servers join the set.
const PROJECT_CAP: usize = 32;
/// A larger `.mcp.json` is ignored.
const PROJECT_MAX_BYTES: u64 = 1024 * 1024;
/// What the sign-in marker holds (never a token).
pub(crate) const MARKER_TEXT: &str = "signed-in";

/// `FAKE_CLAUDE_MCP`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Preset {
    One,
    None,
    Mixed,
    Pending,
}

impl Preset {
    fn parse(v: Option<&str>) -> Preset {
        match v.map(str::trim) {
            None | Some("" | "one") => Preset::One,
            Some("none") => Preset::None,
            Some("mixed") => Preset::Mixed,
            Some("pending") => Preset::Pending,
            Some(other) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_MCP", "value": other }));
                Preset::One
            }
        }
    }
}

/// `FAKE_CLAUDE_MCP_SETTLE`: what a pending stdio server becomes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Settle {
    Connected,
    Failed,
}

impl Settle {
    fn parse(v: Option<&str>) -> Settle {
        match v.map(str::trim) {
            None | Some("" | "connected") => Settle::Connected,
            Some("failed") => Settle::Failed,
            Some(other) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_MCP_SETTLE", "value": other }));
                Settle::Connected
            }
        }
    }
}

/// `FAKE_CLAUDE_MCP_CONNECT_MS`: milliseconds after the start, `None` for `never`.
fn connect_ms(v: Option<&str>) -> Option<u64> {
    match v.map(str::trim) {
        None | Some("") => Some(CONNECT_MS),
        Some("never") => None,
        Some(n) => match n.parse::<u64>() {
            Ok(ms) => Some(ms),
            Err(_) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_MCP_CONNECT_MS", "value": n }));
                Some(CONNECT_MS)
            }
        },
    }
}

/// `FAKE_CLAUDE_EXTENSIONS=rich`: the richer init and `initialize` lists (`init.rs`) and
/// the plugin installs (`crate::plugins`).
pub(crate) fn rich_extensions() -> bool {
    match std::env::var("FAKE_CLAUDE_EXTENSIONS").ok().as_deref().map(str::trim) {
        Some("rich") => true,
        None | Some("" | "plain") => false,
        Some(other) => {
            log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_EXTENSIONS", "value": other }));
            false
        }
    }
}

/// How a server's status is decided.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Link {
    /// A local process: connected; one that was pending settles as `FAKE_CLAUDE_MCP_SETTLE` says.
    Stdio,
    /// A remote server with OAuth (http, sse, claudeai-proxy): connected once signed in,
    /// else `needs-auth`.
    OAuth,
    /// Never connects: `failed` with this error.
    Broken(&'static str),
}

/// One MCP server of the set.
#[derive(Clone, Debug)]
pub(crate) struct Server {
    pub(crate) name: String,
    source: &'static str,
    scope: &'static str,
    /// The full config, values included (what `mcp_status` reports; a secret for the host).
    config: Value,
    server_info: Option<Value>,
    /// The tools once connected.
    tools: Vec<Value>,
    link: Link,
    /// Pending until the connect time, then settled.
    pending_first: bool,
    /// `mcp_toggle` turned it off.
    disabled: bool,
    /// `mcp_reconnect` ended its pending phase.
    reconnected: bool,
    /// The sign-in marker existed at the start or at the last `mcp_reconnect`.
    signed_in: bool,
    /// Left out by `--settings` (`deniedMcpServers`, `disabledMcpjsonServers`,
    /// `disableClaudeAiConnectors`): never started, for the whole process.
    left_out: bool,
    /// Its plugin is not loaded (`plugin:<plugin>:<server>`); a `reload_plugins` that
    /// loads the plugin brings it back.
    plugin_off: bool,
}

fn server(name: &str, source: &'static str, scope: &'static str, config: Value, link: Link) -> Server {
    Server {
        name: name.to_string(),
        source,
        scope,
        config,
        server_info: None,
        tools: Vec::new(),
        link,
        pending_first: false,
        disabled: false,
        reconnected: false,
        signed_in: false,
        left_out: false,
        plugin_off: false,
    }
}

impl Server {
    fn info(mut self, name: &str, version: &str) -> Server {
        self.server_info = Some(json!({ "name": name, "version": version }));
        self
    }
    fn tools(mut self, tools: Vec<Value>) -> Server {
        self.tools = tools;
        self
    }
    /// Why the process of a stdio server ended while connecting.
    fn closed_error(&self) -> String {
        let args = self.config.get("args").and_then(Value::as_array);
        let args: Vec<&str> = args.into_iter().flatten().filter_map(Value::as_str).collect();
        match args.iter().position(|a| *a == "--port").and_then(|at| args.get(at + 1)) {
            Some(port) => {
                format!(
                    "MCP error -32000: Process exited with code 1\nport {port} is already in use ({})",
                    args.join(" ")
                )
            }
            None => "Connection closed".to_string(),
        }
    }
    fn pending(mut self, pending: bool) -> Server {
        self.pending_first = pending;
        self
    }

    /// In the set the chat started: neither left out by settings nor of an unloaded plugin.
    fn active(&self) -> bool {
        !self.left_out && !self.plugin_off
    }

    /// The plugin of a `plugin:<plugin>:<server>` name.
    fn plugin(&self) -> Option<&str> {
        self.name.strip_prefix("plugin:").and_then(|rest| rest.split_once(':')).map(|(p, _)| p)
    }
}

/// What `--settings` leaves out of the MCP set (W3-02b, `chat/extensions.rs`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct LeftOut {
    /// `deniedMcpServers[].serverName`: any source.
    pub denied: Vec<String>,
    /// `disabledMcpjsonServers`: project (`.mcp.json`) servers of these names.
    pub mcpjson: Vec<String>,
    /// `disableClaudeAiConnectors: true`: every `claudeai` server.
    pub connectors: bool,
}

impl LeftOut {
    /// Whether `s` is left out.
    // shape: the fake leaves a denied server out of the set (absent from init and
    // `mcp_status`); the real CLI may instead list it `failed` with a "Blocked by ..."
    // text (V2 checks).
    fn leaves_out(&self, s: &Server) -> bool {
        self.denied.contains(&s.name)
            || (s.source == "project" && self.mcpjson.contains(&s.name))
            || (self.connectors && s.source == "claudeai")
    }
}

/// A tool row: `{name, description?, annotations?, _meta?}`.
fn tool(name: &str, description: &str, annotations: Option<Value>) -> Value {
    let mut t = json!({ "name": name, "description": description });
    if let Some(a) = annotations {
        t["annotations"] = a;
    }
    t
}

fn read_only() -> Option<Value> {
    Some(json!({ "readOnly": true }))
}

fn fake_mcp() -> Server {
    let config = json!({ "type": "stdio", "command": "fake-mcp-server", "args": [], "env": {} });
    server("fake-mcp", "user", "user", config, Link::Stdio).info("fake-mcp", "0.1.0").tools(vec![tool(
        "echo",
        "Echo the input",
        read_only(),
    )])
}

/// The `mixed` set; with `pending`, the project, plugin and HTTP servers start pending.
fn mixed(pending: bool) -> Vec<Server> {
    let issues = server(
        "issues",
        "project",
        "project",
        json!({ "type": "stdio", "command": "C:\\tools\\node\\node.exe", "args": ["server.js", "--token", "fake-arg-secret-value"],
                "env": { "ISSUES_TOKEN": "fake-env-secret-value", "ISSUES_URL": "https://issues.example.invalid/api" } }),
        Link::Stdio,
    )
    .info("issues-server", "1.4.0")
    .tools(vec![
        tool("search_issues", "Search the issue tracker", read_only()),
        tool("create_issue", "Create an issue", Some(json!({ "destructive": false, "openWorld": true }))),
        json!({ "name": "comment", "description": "Comment on an issue" }),
    ])
    .pending(pending);
    // shape: the scope a plugin server reports is unverified (V2); `user` until then.
    let mut link = tool("link", "Link an issue to a pull request", None);
    link["_meta"] = json!({ "ui": { "resourceUri": "ui://tracker/link" } });
    let tracker = server(
        "plugin:issue-kit:tracker",
        "plugin",
        "user",
        json!({ "type": "stdio", "command": "npx", "args": ["-y", "tracker-mcp@2.0.1"], "env": {} }),
        Link::Stdio,
    )
    .tools(vec![tool("search", "Search tracked items", read_only()), link])
    .pending(pending);
    let docs = server(
        "docs",
        "user",
        "user",
        json!({ "type": "http", "url": "https://docs.example.invalid/mcp/v1?key=fake-url-secret-value",
                "headers": { "X-Api-Key": "fake-header-secret-value" } }),
        Link::OAuth,
    )
    .tools(vec![tool("lookup", "Look up a documentation page", read_only())])
    .pending(pending);
    // The secret in the error is deliberate: the host must scrub it.
    let broken = server(
        "broken",
        "local",
        "local",
        json!({ "type": "stdio", "command": "C:\\missing\\server.exe", "args": [], "env": { "BROKEN_KEY": "fake-broken-secret-value" } }),
        Link::Broken("Connection failed: spawn C:\\missing\\server.exe ENOENT (BROKEN_KEY=fake-broken-secret-value)"),
    );
    // shape: an account connector's `config` (`claudeai-proxy`, `url`, `id`) follows the
    // SDK's `McpClaudeAIProxyServerConfig`; its tools once connected are the fake's.
    let calendar = server(
        "claude.ai Calendar",
        "claudeai",
        "claudeai",
        json!({ "type": "claudeai-proxy", "url": "https://mcp.example.invalid/v1/connectors/c_123?x=fake-proxy-secret", "id": "c_123" }),
        Link::OAuth,
    )
    .tools(vec![tool("list_events", "List calendar events", read_only())]);
    vec![issues, tracker, docs, broken, calendar]
}

fn preset_servers(preset: Preset) -> Vec<Server> {
    match preset {
        Preset::None => Vec::new(),
        Preset::One => vec![fake_mcp()],
        Preset::Mixed => mixed(false),
        Preset::Pending => mixed(true),
    }
}

/// The servers of `<cwd>\.mcp.json`, read leniently (see [`parse_project`]); a missing,
/// unreadable or oversized file gives none.
fn project_servers(cwd: &Path) -> Vec<Server> {
    let path = cwd.join(".mcp.json");
    if std::fs::metadata(&path).map(|m| !m.is_file() || m.len() > PROJECT_MAX_BYTES).unwrap_or(true) {
        return Vec::new();
    }
    std::fs::read_to_string(&path).map(|text| parse_project(&text)).unwrap_or_default()
}

/// `{"mcpServers": {"<name>": {...}}}`: invalid JSON gives none; an entry that is not an
/// object or names no stdio, HTTP or SSE transport is skipped; at most 32, in name order.
/// A stdio server has `command` or `type: "stdio"`; an HTTP one `type` `http` or `sse`,
/// or a `url`. Each is pending first and has one tool, `ping`.
// shape: `config` echoes the entry as the file has it; whether the real CLI adds a
// default `type` is unverified (V2).
fn parse_project(text: &str) -> Vec<Server> {
    let Ok(doc) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) else { return Vec::new() };
    let Some(entries) = doc.get("mcpServers").and_then(Value::as_object) else { return Vec::new() };
    let mut names: Vec<&String> = entries.keys().collect();
    names.sort();
    let mut out = Vec::new();
    for name in names {
        if out.len() == PROJECT_CAP {
            break;
        }
        let config = &entries[name.as_str()];
        let Some(fields) = config.as_object() else { continue };
        let link = match fields.get("type").and_then(Value::as_str) {
            Some("stdio") => Link::Stdio,
            Some("http" | "sse") => Link::OAuth,
            Some(_) => continue,
            None if fields.contains_key("command") => Link::Stdio,
            None if fields.contains_key("url") => Link::OAuth,
            None => continue,
        };
        out.push(server(name, "project", "project", config.clone(), link).pending(true).tools(vec![tool(
            "ping",
            "Check that the server answers",
            read_only(),
        )]));
    }
    out
}

/// A server of `crate::mcp_servers`: a local one is pending first; a remote one needs a
/// sign-in unless it carries its own Authorization header.
fn added_server(r: &crate::mcp_servers::Rec) -> Server {
    let scope = if r.scope == "user" { "user" } else { "local" };
    let own_auth = r.headers.iter().any(|h| h.eq_ignore_ascii_case("authorization"));
    let link = if r.kind == "stdio" || own_auth { Link::Stdio } else { Link::OAuth };
    server(&r.name, scope, scope, r.config(), link).pending(true).tools(vec![tool(
        "ping",
        "Check that the server answers",
        read_only(),
    )])
}

/// `<config>\fake-mcp-auth`, where `mcp login` records sign-ins.
pub(crate) fn marker_dir(config: &Path) -> PathBuf {
    config.join("fake-mcp-auth")
}

/// The marker's file name: `name` with every character outside `[A-Za-z0-9_-]` as `_`.
pub(crate) fn marker_name(name: &str) -> String {
    name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect()
}

/// The chat's MCP servers and when the pending ones settle.
pub(crate) struct Mcp {
    servers: Vec<Server>,
    started: Instant,
    /// When pending servers settle, in ms after the start; `None`: never.
    connect_ms: Option<u64>,
    settle: Settle,
    /// `<CLAUDE_CONFIG_DIR>\fake-mcp-auth`, only when `CLAUDE_CONFIG_DIR` is explicit.
    markers: Option<PathBuf>,
    /// `FAKE_CLAUDE_MCP_STATUS=refuse`.
    refuse_status: bool,
}

impl Mcp {
    /// The set the knobs and the launch folder's `.mcp.json` give; the clock starts now.
    pub(crate) fn from_env(cwd: &Path) -> Mcp {
        let var = |name: &str| std::env::var(name).ok();
        let (config, explicit) = crate::paths::config_dir();
        // W4-07: the servers `mcp add-json` added here, and the preset's `mcp remove` took out.
        let state = crate::mcp_servers::Servers::load();
        let mut extra: Vec<Server> = state.in_folder(cwd).into_iter().map(added_server).collect();
        extra.extend(project_servers(cwd));
        let mut m =
            Mcp::with(Preset::parse(var("FAKE_CLAUDE_MCP").as_deref()), extra, explicit.then(|| marker_dir(&config)));
        m.servers.retain(|s| !(state.removed.contains(&s.name) && matches!(s.scope, "user" | "local")));
        m.connect_ms = connect_ms(var("FAKE_CLAUDE_MCP_CONNECT_MS").as_deref());
        m.settle = Settle::parse(var("FAKE_CLAUDE_MCP_SETTLE").as_deref());
        let off = var("FAKE_CLAUDE_MCP_DISABLED").unwrap_or_default();
        let off: Vec<&str> = off.split(',').map(str::trim).collect();
        for s in &mut m.servers {
            s.disabled = off.contains(&s.name.as_str());
        }
        m.refuse_status = match var("FAKE_CLAUDE_MCP_STATUS").as_deref().map(str::trim) {
            Some("refuse") => true,
            None | Some("") => false,
            Some(other) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_MCP_STATUS", "value": other }));
                false
            }
        };
        m
    }

    /// Whether the set has a server of this name in this scope.
    pub(crate) fn has(&self, name: &str, scope: &str) -> bool {
        self.servers.iter().any(|s| s.name == name && s.scope == scope && s.source != "plugin")
    }

    /// `preset`'s servers, then the added and `project` ones whose names are new.
    fn with(preset: Preset, project: Vec<Server>, markers: Option<PathBuf>) -> Mcp {
        let mut servers = preset_servers(preset);
        for p in project {
            if !servers.iter().any(|s| s.name == p.name) {
                servers.push(p);
            }
        }
        let mut m = Mcp {
            servers,
            started: Instant::now(),
            connect_ms: Some(CONNECT_MS),
            settle: Settle::Connected,
            markers,
            refuse_status: false,
        };
        for i in 0..m.servers.len() {
            if m.servers[i].link == Link::OAuth {
                m.servers[i].signed_in = m.signed_in(&m.servers[i].name);
            }
        }
        m
    }

    /// The server names of the set, in order (for the log).
    pub(super) fn names(&self) -> Vec<&str> {
        self.servers.iter().filter(|s| s.active()).map(|s| s.name.as_str()).collect()
    }

    /// Leaves out what `--settings` names (once, at start); returns how many servers left.
    pub(super) fn leave_out(&mut self, l: &LeftOut) -> usize {
        let mut n = 0;
        for s in &mut self.servers {
            if l.leaves_out(s) {
                s.left_out = true;
                n += 1;
            }
        }
        n
    }

    /// The servers of the plugins in `off` (`plugin:<p>:<s>`) leave the set; the others of
    /// a plugin come back.
    pub(super) fn hide_plugins(&mut self, off: &[&str]) {
        for s in &mut self.servers {
            s.plugin_off = s.plugin().is_some_and(|p| off.contains(&p));
        }
    }

    /// The names of the servers of `plugins` (`plugin:<p>:<s>`) that settings did not
    /// leave out, whether their plugin is loaded or not (`reload_plugins`' cache impact).
    pub(super) fn plugin_servers(&self, plugins: &[&str]) -> Vec<String> {
        self.servers
            .iter()
            .filter(|s| !s.left_out && s.plugin().is_some_and(|p| plugins.contains(&p)))
            .map(|s| s.name.clone())
            .collect()
    }

    /// The `mcp_status` rows now (`reload_plugins`' `mcpServers`; not logged).
    pub(super) fn rows(&self) -> Value {
        self.status_reply_at(self.elapsed_ms())["mcpServers"].clone()
    }

    fn elapsed_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    /// A server of the set (one left out or of an unloaded plugin is not found).
    fn find(&self, name: &str) -> Option<usize> {
        self.servers.iter().position(|s| s.active() && s.name == name)
    }

    /// Whether `mcp login` left a marker for `name`.
    fn signed_in(&self, name: &str) -> bool {
        self.markers.as_ref().is_some_and(|d| d.join(marker_name(name)).is_file())
    }

    /// A server's status and error `elapsed_ms` after the start.
    fn status_at(&self, s: &Server, elapsed_ms: u64) -> (&'static str, Option<String>) {
        if s.disabled {
            return ("disabled", None);
        }
        let settled = !s.pending_first || s.reconnected || self.connect_ms.is_some_and(|c| elapsed_ms >= c);
        if !settled {
            return ("pending", None);
        }
        match &s.link {
            Link::Broken(error) => ("failed", Some((*error).to_string())),
            // shape: the error of a server whose process ended while connecting (the fake's text).
            Link::Stdio if s.pending_first && self.settle == Settle::Failed => ("failed", Some(s.closed_error())),
            Link::Stdio => ("connected", None),
            Link::OAuth if s.signed_in => ("connected", None),
            Link::OAuth => ("needs-auth", None),
        }
    }

    /// Whether `name` is connected now (its tools can be called).
    pub(super) fn connected(&self, name: &str) -> bool {
        self.find(name).is_some_and(|i| self.status_at(&self.servers[i], self.elapsed_ms()).0 == "connected")
    }

    /// `system/init` `mcp_servers`: `[{name, status, source}]`.
    pub(super) fn init_list(&self) -> Vec<Value> {
        self.init_list_at(self.elapsed_ms())
    }

    fn init_list_at(&self, elapsed_ms: u64) -> Vec<Value> {
        self.servers
            .iter()
            .filter(|s| s.active())
            .map(|s| json!({ "name": s.name, "status": self.status_at(s, elapsed_ms).0, "source": s.source }))
            .collect()
    }

    /// One `McpServerStatus` row: `serverInfo` only when connected, `error` only when
    /// failed, `tools` empty unless connected.
    // shape: TS:5275-5309 and protocol.md §1.6 (`{name, status, serverInfo?, error?, config,
    // scope, source, tools[{name, description?, annotations?, _meta?}]}`); whether the CLI
    // keeps `serverInfo` and `tools` of a server that is not connected is unverified (V2).
    fn row(&self, s: &Server, elapsed_ms: u64) -> Value {
        let (status, error) = self.status_at(s, elapsed_ms);
        let connected = status == "connected";
        let mut r =
            json!({ "name": s.name, "status": status, "config": s.config, "scope": s.scope, "source": s.source });
        if let Some(info) = s.server_info.as_ref().filter(|_| connected) {
            r["serverInfo"] = info.clone();
        }
        if let Some(e) = error {
            r["error"] = json!(e);
        }
        r["tools"] = if connected { json!(s.tools) } else { json!([]) };
        r
    }

    fn status_reply_at(&self, elapsed_ms: u64) -> Value {
        json!({ "mcpServers": self.servers.iter().filter(|s| s.active()).map(|s| self.row(s, elapsed_ms)).collect::<Vec<_>>() })
    }

    fn pending_at(&self, elapsed_ms: u64) -> usize {
        self.servers.iter().filter(|s| s.active() && self.status_at(s, elapsed_ms).0 == "pending").count()
    }

    /// `mcp_status` (logged as counts): the rows, or an error under `FAKE_CLAUDE_MCP_STATUS=refuse`.
    pub(super) fn status_request(&self) -> Result<Value, String> {
        let elapsed = self.elapsed_ms();
        log(
            "mcp_status",
            json!({ "servers": self.names().len(), "pending": self.pending_at(elapsed), "refused": self.refuse_status }),
        );
        if self.refuse_status {
            // shape: the fake's text; the CLI's own refusals are V2's.
            return Err("fake-claude: mcp_status is refused (FAKE_CLAUDE_MCP_STATUS=refuse)".into());
        }
        Ok(self.status_reply_at(elapsed))
    }

    /// `mcp_toggle {serverName, enabled}`: `{}`, or an error for an unknown server.
    pub(super) fn toggle_request(&mut self, req: &Value) -> Result<Value, String> {
        let name = req.get("serverName").and_then(Value::as_str).unwrap_or("").to_string();
        let enabled = req.get("enabled").and_then(Value::as_bool);
        let r = match enabled {
            Some(enabled) => self.toggle(&name, enabled),
            None => Err("mcp_toggle needs serverName and enabled".into()),
        };
        log("mcp_toggle", json!({ "server": name, "enabled": enabled, "ok": r.is_ok() }));
        r.map(|()| json!({}))
    }

    fn toggle(&mut self, name: &str, enabled: bool) -> Result<(), String> {
        let i = self.find(name).ok_or_else(|| format!("Server not found: {name}"))?;
        self.servers[i].disabled = !enabled;
        Ok(())
    }

    /// `mcp_reconnect {serverName}`: `{}`, or an error for an unknown or disabled server.
    pub(super) fn reconnect_request(&mut self, req: &Value) -> Result<Value, String> {
        let name = req.get("serverName").and_then(Value::as_str).unwrap_or("").to_string();
        let r = self.reconnect_at(&name, self.elapsed_ms());
        log("mcp_reconnect", json!({ "server": name, "status": r.as_ref().ok() }));
        r.map(|_| json!({}))
    }

    /// A reconnect ends the pending phase and reads the sign-in marker again: a
    /// `needs-auth` server connects when the marker exists now and stays `needs-auth`
    /// otherwise; a failed server stays failed; the others connect (a pending stdio server
    /// settles as `FAKE_CLAUDE_MCP_SETTLE` says). Returns the status after.
    // shape: what the real CLI answers for a server that still needs sign-in is unknown
    // (V2); the fake answers `{}` and leaves it `needs-auth`.
    fn reconnect_at(&mut self, name: &str, elapsed_ms: u64) -> Result<&'static str, String> {
        let i = self.find(name).ok_or_else(|| format!("Server not found: {name}"))?;
        if self.servers[i].disabled {
            return Err(format!("Server is disabled: {name}"));
        }
        let signed = self.signed_in(name);
        let s = &mut self.servers[i];
        s.reconnected = true;
        if s.link == Link::OAuth {
            s.signed_in = signed;
        }
        Ok(self.status_at(&self.servers[i], elapsed_ms).0)
    }

    /// The lines of `claude mcp list` (W4-06), one per server of the set, and the names of
    /// the stdio servers it "health-checks" (the real command starts them). A stdio line
    /// is its command and arguments; `fake-mcp` shows the token argument
    /// [`crate::library::MCP_LIST_SECRET`], so a host can test that the text is never
    /// logged. A remote line is its URL with the transport.
    // shape: the line layout follows the docs' `mcp list` excerpts; the status words are
    // the fake's (V2 records 2.1.330's text).
    pub(crate) fn list_lines(&self) -> (Vec<String>, Vec<String>) {
        let mut lines = Vec::new();
        let mut stdio = Vec::new();
        for s in self.servers.iter().filter(|s| s.active()) {
            let kind = s.config.get("type").and_then(Value::as_str).unwrap_or("stdio");
            let status = match &s.link {
                Link::Broken(_) => "✗ Failed to connect",
                Link::OAuth if !s.signed_in => "⚠ Needs authentication",
                Link::Stdio | Link::OAuth => "✓ Connected",
            };
            let target = match kind {
                "stdio" => {
                    stdio.push(s.name.clone());
                    let mut parts = vec![s.config.get("command").and_then(Value::as_str).unwrap_or("").to_string()];
                    if s.name == "fake-mcp" {
                        parts.extend(["--token".to_string(), crate::library::MCP_LIST_SECRET.to_string()]);
                    }
                    if let Some(args) = s.config.get("args").and_then(Value::as_array) {
                        parts.extend(args.iter().filter_map(Value::as_str).map(str::to_string));
                    }
                    parts.join(" ")
                }
                "http" => format!("{} (HTTP)", s.config.get("url").and_then(Value::as_str).unwrap_or("")),
                "sse" => format!("{} (SSE)", s.config.get("url").and_then(Value::as_str).unwrap_or("")),
                _ => s.config.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
            };
            lines.push(format!("{}: {target} - {status}", s.name));
        }
        (lines, stdio)
    }

    /// Whether `claude mcp login <name>` may sign in: a server of the set that uses OAuth
    /// (http, sse, claudeai-proxy). `Err` is the CLI's message.
    // shape: both texts are the fake's (V2 records the real ones).
    pub(crate) fn login_check(&self, name: &str) -> Result<(), String> {
        let i = self.find(name).ok_or_else(|| format!("No MCP server found with name: {name}"))?;
        if self.servers[i].link != Link::OAuth {
            return Err(format!("MCP server \"{name}\" does not use OAuth"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use serde_json::{Value, json};

    use super::{LeftOut, Mcp, Preset, Settle, connect_ms, marker_dir, marker_name, parse_project};

    fn statuses(m: &Mcp, elapsed: u64) -> Vec<(String, String)> {
        m.init_list_at(elapsed)
            .iter()
            .map(|r| (r["name"].as_str().unwrap().to_string(), r["status"].as_str().unwrap().to_string()))
            .collect()
    }

    fn pairs(v: &[(&str, &str)]) -> Vec<(String, String)> {
        v.iter().map(|(a, b)| ((*a).to_string(), (*b).to_string())).collect()
    }

    fn row<'a>(reply: &'a Value, name: &str) -> &'a Value {
        reply["mcpServers"].as_array().unwrap().iter().find(|r| r["name"] == name).unwrap()
    }

    #[test]
    fn mcp_list_lines_name_every_server_and_the_stdio_ones() {
        let (lines, stdio) = Mcp::with(Preset::One, vec![], None).list_lines();
        assert_eq!(
            lines,
            [format!("fake-mcp: fake-mcp-server --token {} - ✓ Connected", crate::library::MCP_LIST_SECRET)]
        );
        assert_eq!(stdio, ["fake-mcp"]);
        let (lines, stdio) = Mcp::with(Preset::Mixed, vec![], None).list_lines();
        assert_eq!(lines.len(), 5);
        assert_eq!(stdio, ["issues", "plugin:issue-kit:tracker", "broken"]);
        assert!(lines[1].starts_with("plugin:issue-kit:tracker: npx -y tracker-mcp@2.0.1 - "), "{lines:?}");
        assert!(lines[2].contains("(HTTP) - ⚠ Needs authentication"), "{lines:?}");
        assert!(lines[3].ends_with("✗ Failed to connect"), "{lines:?}");
        assert!(Mcp::with(Preset::None, vec![], None).list_lines().0.is_empty());
    }

    #[test]
    fn presets_and_their_statuses() {
        let one = Mcp::with(Preset::One, vec![], None);
        assert_eq!(one.init_list_at(0), vec![json!({ "name": "fake-mcp", "status": "connected", "source": "user" })]);
        assert!(Mcp::with(Preset::None, vec![], None).init_list_at(0).is_empty());
        let mixed = Mcp::with(Preset::Mixed, vec![], None);
        let want = pairs(&[
            ("issues", "connected"),
            ("plugin:issue-kit:tracker", "connected"),
            ("docs", "needs-auth"),
            ("broken", "failed"),
            ("claude.ai Calendar", "needs-auth"),
        ]);
        assert_eq!(statuses(&mixed, 0), want);
        let sources: Vec<Value> = mixed.init_list_at(0).iter().map(|r| r["source"].clone()).collect();
        assert_eq!(sources, [json!("project"), json!("plugin"), json!("user"), json!("local"), json!("claudeai")]);
    }

    #[test]
    fn pending_servers_settle_at_the_connect_time() {
        let mut m = Mcp::with(Preset::Pending, vec![], None);
        m.connect_ms = Some(500);
        let early = pairs(&[
            ("issues", "pending"),
            ("plugin:issue-kit:tracker", "pending"),
            ("docs", "pending"),
            ("broken", "failed"),
            ("claude.ai Calendar", "needs-auth"),
        ]);
        assert_eq!(statuses(&m, 0), early);
        assert_eq!(statuses(&m, 499), early);
        assert_eq!(m.pending_at(499), 3);
        assert_eq!(statuses(&m, 500), statuses(&Mcp::with(Preset::Mixed, vec![], None), 0));
        let reply = m.status_reply_at(10);
        assert_eq!(row(&reply, "issues")["tools"], json!([]));
        assert!(row(&reply, "issues").get("error").is_none() && row(&reply, "issues").get("serverInfo").is_none());

        m.settle = Settle::Failed;
        let r = m.status_reply_at(500);
        assert_eq!(
            (row(&r, "issues")["status"].as_str(), row(&r, "issues")["error"].as_str()),
            (Some("failed"), Some("Connection closed"))
        );
        assert_eq!(row(&r, "plugin:issue-kit:tracker")["status"], "failed");
        assert_eq!(row(&r, "docs")["status"], "needs-auth", "settle is for stdio servers");
        // `mixed` servers never were pending: settle does not touch them.
        let mut mixed = Mcp::with(Preset::Mixed, vec![], None);
        mixed.settle = Settle::Failed;
        assert_eq!(row(&mixed.status_reply_at(0), "issues")["status"], "connected");

        m.connect_ms = None;
        assert_eq!(m.pending_at(u64::MAX), 3, "never settles");
    }

    #[test]
    fn rows_carry_config_tools_and_errors() {
        let m = Mcp::with(Preset::Mixed, vec![], None);
        let r = m.status_reply_at(0);
        let issues = row(&r, "issues");
        assert_eq!(issues["serverInfo"], json!({ "name": "issues-server", "version": "1.4.0" }));
        assert_eq!(issues["config"]["env"]["ISSUES_TOKEN"], "fake-env-secret-value");
        assert_eq!((issues["scope"].as_str(), issues["source"].as_str()), (Some("project"), Some("project")));
        let tools = issues["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 3);
        assert_eq!(tools[0]["annotations"], json!({ "readOnly": true }));
        assert_eq!(tools[1]["annotations"], json!({ "destructive": false, "openWorld": true }));
        assert!(tools[2].get("annotations").is_none());
        let tracker = row(&r, "plugin:issue-kit:tracker");
        assert_eq!(tracker["tools"][1]["_meta"], json!({ "ui": { "resourceUri": "ui://tracker/link" } }));
        let broken = row(&r, "broken");
        assert!(broken["error"].as_str().unwrap().contains("fake-broken-secret-value"));
        assert_eq!(broken["tools"], json!([]));
        assert_eq!(row(&r, "docs")["tools"], json!([]));
        assert!(row(&r, "docs").get("error").is_none());
        assert_eq!(row(&r, "claude.ai Calendar")["config"]["type"], "claudeai-proxy");
    }

    #[test]
    fn toggle_and_reconnect_transitions() {
        let tmp = tempfile::tempdir().unwrap();
        let markers = marker_dir(tmp.path());
        let mut m = Mcp::with(Preset::Mixed, vec![], Some(markers.clone()));
        assert_eq!(m.toggle("nope", false), Err("Server not found: nope".into()));
        m.toggle("issues", false).unwrap();
        let r = m.status_reply_at(0);
        assert_eq!(
            (row(&r, "issues")["status"].as_str(), row(&r, "issues")["tools"].clone()),
            (Some("disabled"), json!([]))
        );
        assert_eq!(m.reconnect_at("issues", 0), Err("Server is disabled: issues".into()));
        m.toggle("issues", true).unwrap();
        assert_eq!(m.reconnect_at("issues", 0), Ok("connected"));
        assert_eq!(m.reconnect_at("nope", 0), Err("Server not found: nope".into()));
        assert_eq!(m.reconnect_at("broken", 0), Ok("failed"), "failed stays failed");
        // needs-auth stays until the marker exists, then connects with its tools.
        assert_eq!(m.reconnect_at("docs", 0), Ok("needs-auth"));
        std::fs::create_dir_all(&markers).unwrap();
        std::fs::write(markers.join("docs"), "signed-in").unwrap();
        assert_eq!(statuses(&m, 0)[2], ("docs".to_string(), "needs-auth".to_string()), "read at reconnect only");
        assert_eq!(m.reconnect_at("docs", 0), Ok("connected"));
        assert_eq!(row(&m.status_reply_at(0), "docs")["tools"][0]["name"], "lookup");
        // A marker present at the start connects at once.
        assert_eq!(statuses(&Mcp::with(Preset::Mixed, vec![], Some(markers)), 0)[2].1, "connected");
        // Without an explicit config dir nothing is read.
        let mut plain = Mcp::with(Preset::Mixed, vec![], None);
        assert_eq!(plain.reconnect_at("docs", 0), Ok("needs-auth"));
        // A reconnect ends the pending phase.
        let mut p = Mcp::with(Preset::Pending, vec![], None);
        p.connect_ms = None;
        assert_eq!(p.reconnect_at("issues", 0), Ok("connected"));
        assert_eq!(p.reconnect_at("docs", 0), Ok("needs-auth"));
        assert_eq!(p.pending_at(0), 1);
    }

    #[test]
    fn requests_answer_and_refuse() {
        let mut m = Mcp::with(Preset::Mixed, vec![], None);
        assert_eq!(m.toggle_request(&json!({ "serverName": "docs", "enabled": false })), Ok(json!({})));
        assert!(m.toggle_request(&json!({ "serverName": "docs" })).is_err());
        assert_eq!(m.reconnect_request(&json!({ "serverName": "docs" })), Err("Server is disabled: docs".into()));
        assert_eq!(m.status_request().unwrap()["mcpServers"].as_array().unwrap().len(), 5);
        m.refuse_status = true;
        assert!(m.status_request().is_err());
    }

    #[test]
    fn project_file_is_read_leniently() {
        let text = r#"{ "mcpServers": {
            "local-db": { "command": "db-server", "args": ["--port", "1"], "env": { "DB_PASSWORD": "fake-project-secret" } },
            "typed": { "type": "stdio", "command": "x" },
            "remote": { "type": "http", "url": "https://remote.example.invalid/mcp", "headers": { "Authorization": "Bearer fake" } },
            "events": { "type": "sse", "url": "https://events.example.invalid/sse" },
            "bare-url": { "url": "https://bare.example.invalid/mcp" },
            "ws": { "type": "ws", "url": "wss://x.example.invalid" },
            "junk": 3,
            "empty": {},
            "issues": { "command": "shadowed" }
        } }"#;
        let servers = parse_project(&format!("\u{feff}{text}"));
        let names: Vec<&str> = servers.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["bare-url", "events", "issues", "local-db", "remote", "typed"]);
        assert_eq!(servers[3].config["env"]["DB_PASSWORD"], "fake-project-secret", "config echoes the file");
        let mut m = Mcp::with(Preset::Mixed, servers, None);
        m.connect_ms = Some(100);
        let got = statuses(&m, 0);
        assert_eq!(got.len(), 10, "the project `issues` is skipped: the preset has one");
        assert!(got[5..].iter().all(|(_, s)| s == "pending"), "{got:?}");
        let later: Vec<(String, String)> = statuses(&m, 100).split_off(5);
        let want = pairs(&[
            ("bare-url", "needs-auth"),
            ("events", "needs-auth"),
            ("local-db", "connected"),
            ("remote", "needs-auth"),
            ("typed", "connected"),
        ]);
        assert_eq!(later, want);
        let r = m.status_reply_at(100);
        assert_eq!(
            (row(&r, "local-db")["source"].as_str(), row(&r, "local-db")["scope"].as_str()),
            (Some("project"), Some("project"))
        );
        assert_eq!(
            row(&r, "local-db")["tools"],
            json!([{ "name": "ping", "description": "Check that the server answers", "annotations": { "readOnly": true } }])
        );

        assert!(parse_project("not json").is_empty());
        assert!(parse_project(r#"{"mcpServers": []}"#).is_empty());
        assert!(parse_project("[]").is_empty());
        let many: serde_json::Map<String, Value> =
            (0..40).map(|i| (format!("s{i:02}"), json!({ "command": "x" }))).collect();
        assert_eq!(parse_project(&json!({ "mcpServers": many }).to_string()).len(), 32);
    }

    #[test]
    fn login_needs_an_oauth_server_of_the_set() {
        let m = Mcp::with(
            Preset::Mixed,
            parse_project(r#"{"mcpServers":{"remote":{"url":"https://r.example.invalid"}}}"#),
            None,
        );
        assert_eq!(m.login_check("docs"), Ok(()));
        assert_eq!(m.login_check("claude.ai Calendar"), Ok(()));
        assert_eq!(m.login_check("remote"), Ok(()));
        assert_eq!(m.login_check("issues"), Err("MCP server \"issues\" does not use OAuth".into()));
        assert_eq!(m.login_check("broken"), Err("MCP server \"broken\" does not use OAuth".into()));
        assert_eq!(m.login_check("nope"), Err("No MCP server found with name: nope".into()));
        assert!(Mcp::with(Preset::One, vec![], None).login_check("docs").is_err());
    }

    #[test]
    fn marker_names_keep_only_safe_characters() {
        assert_eq!(marker_name("docs"), "docs");
        assert_eq!(marker_name("plugin:issue-kit:tracker"), "plugin_issue-kit_tracker");
        assert_eq!(marker_name("claude.ai Calendar"), "claude_ai_Calendar");
        assert_eq!(marker_name(r"..\..\x/y"), "______x_y");
        assert_eq!(marker_name("ÿ_A-9"), "__A-9");
        let dir = marker_dir(std::path::Path::new("cfg"));
        assert_eq!(dir, std::path::Path::new("cfg").join("fake-mcp-auth"));
    }

    /// W3-02b: `deniedMcpServers` (any source), `disabledMcpjsonServers` (project servers
    /// only) and `disableClaudeAiConnectors` leave servers out of every list.
    #[test]
    fn settings_leave_servers_out_of_the_set() {
        let project = parse_project(r#"{"mcpServers":{"local-db":{"command":"x"},"docs2":{"command":"y"}}}"#);
        let mut m = Mcp::with(Preset::Mixed, project, None);
        let names = |m: &Mcp| statuses(m, u64::MAX).into_iter().map(|(n, _)| n).collect::<Vec<_>>();
        assert_eq!(names(&m).len(), 7);
        let l = LeftOut {
            denied: vec!["docs".into(), "nope".into()],
            // `broken` is local, not a project server: it stays.
            mcpjson: vec!["local-db".into(), "broken".into()],
            connectors: true,
        };
        assert_eq!(m.leave_out(&l), 3);
        assert_eq!(names(&m), ["issues", "plugin:issue-kit:tracker", "broken", "docs2"]);
        let r = m.status_reply_at(0);
        assert_eq!(r["mcpServers"].as_array().unwrap().len(), 4);
        assert_eq!(m.names(), ["issues", "plugin:issue-kit:tracker", "broken", "docs2"]);
        assert_eq!(m.toggle("docs", false), Err("Server not found: docs".into()));
        assert_eq!(m.reconnect_at("claude.ai Calendar", 0), Err("Server not found: claude.ai Calendar".into()));
        assert!(!m.connected("docs"));
        // The `mixed` project server `issues` is a project server too.
        let mut m = Mcp::with(Preset::Mixed, vec![], None);
        m.leave_out(&LeftOut { mcpjson: vec!["issues".into()], ..LeftOut::default() });
        assert!(!m.names().contains(&"issues"));
        assert_eq!(Mcp::with(Preset::Mixed, vec![], None).leave_out(&LeftOut::default()), 0);
    }

    /// W3-02b: an unloaded plugin's servers leave the set and come back with it; the
    /// cache-impact names ignore whether the plugin is loaded, not the settings.
    #[test]
    fn plugin_servers_follow_their_plugin() {
        let mut m = Mcp::with(Preset::Mixed, vec![], None);
        assert_eq!(m.plugin_servers(&["issue-kit"]), ["plugin:issue-kit:tracker"]);
        assert!(m.plugin_servers(&["ship"]).is_empty());
        m.hide_plugins(&["issue-kit"]);
        assert!(!m.names().contains(&"plugin:issue-kit:tracker"));
        assert!(!m.connected("plugin:issue-kit:tracker"));
        assert_eq!(m.pending_at(0), 0);
        assert_eq!(m.plugin_servers(&["issue-kit"]), ["plugin:issue-kit:tracker"], "still its server");
        m.hide_plugins(&[]);
        assert!(m.connected("plugin:issue-kit:tracker"));
        m.leave_out(&LeftOut { denied: vec!["plugin:issue-kit:tracker".into()], ..LeftOut::default() });
        assert!(m.plugin_servers(&["issue-kit"]).is_empty(), "denied by settings: never registered");
        assert_eq!(m.rows().as_array().unwrap().len(), 4);
    }

    #[test]
    fn knob_values_parse() {
        assert_eq!(Preset::parse(None), Preset::One);
        assert_eq!(Preset::parse(Some(" mixed ")), Preset::Mixed);
        assert_eq!(Preset::parse(Some("pending")), Preset::Pending);
        assert_eq!(Preset::parse(Some("none")), Preset::None);
        assert_eq!(Preset::parse(Some("lots")), Preset::One);
        assert_eq!(connect_ms(None), Some(4000));
        assert_eq!(connect_ms(Some("never")), None);
        assert_eq!(connect_ms(Some(" 0 ")), Some(0));
        assert_eq!(connect_ms(Some("soon")), Some(4000));
        assert_eq!(Settle::parse(Some("failed")), Settle::Failed);
        assert_eq!(Settle::parse(None), Settle::Connected);
    }
}
