//! `claude mcp add-json`, `mcp remove` and `mcp logout` (W4-07, docs/design/extensions.md "MCP
//! servers and registries"; README "MCP servers (W4-07)"): the servers Monolith's library adds
//! and removes. Nothing is fetched, started or signed in.
//!
//! - **State:** `<CLAUDE_CONFIG_DIR>\fake-mcp-servers.json`, only under an explicit
//!   `CLAUDE_CONFIG_DIR`. Per server: the name, the scope, the project, the transport, the
//!   program or the URL's origin, and the **names** of env variables and headers. Never a
//!   value, an argument, a URL path or a client secret, so a test can scan every file for them.
//!   Unlike the real CLI, which writes `.claude.json`, the fake has no file a host must not read.
//! - A **project**-scope server is written to the cwd's `.mcp.json` as it was given (the real
//!   CLI does; the host must not send a literal secret there).
//! - The servers join the MCP set (`chat/mcp.rs`): chats, `mcp list` and `mcp login` know them.
//! - The log holds names, flags and counts only.
//!
//! Every printed text is the fake's unless a page is named (V2 records 2.1.330's own).

use std::io::Read;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

use crate::cli::Parsed;
use crate::knobs::{Knob, knob};
use crate::log::log;
use crate::paths;

#[rustfmt::skip]
pub(crate) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_MCP_ADD", "not-saved|unconfirmed|blocked|echo", "adds", "`mcp add-json`: prints that the server was not saved (with exit 0), may not have been saved, is blocked by a policy, or an error that repeats the JSON it read"),
    knob("FAKE_CLAUDE_MCP_REMOVE", "not-removed|unconfirmed", "removes", "`mcp remove`: prints that the server was not removed, or may not have been removed"),
    knob("FAKE_CLAUDE_MCP_LOGOUT_EXIT", "<exit code>", "0", "exit code of `mcp logout` (not 0: the stored sign-in stays)"),
];

const STATE_FILE: &str = "fake-mcp-servers.json";
const MAX_STDIN: u64 = 1 << 20;

pub const ADD_USAGE: &str = "Usage: claude mcp add-json [options] <name> <json>\n\nAdd an MCP server (stdio, SSE, HTTP, or WebSocket) with a JSON string, or - to\nread it from stdin\n\nOptions:\n  --client-secret      Prompt for OAuth client secret (or set MCP_CLIENT_SECRET\n                       env var)\n  -h, --help           Display help for command\n  -s, --scope <scope>  Configuration scope (local, user, or project) (default:\n                       \"local\")";
pub const REMOVE_USAGE: &str = "Usage: claude mcp remove [options] <name>\n\nRemove an MCP server\n\nOptions:\n  -h, --help           Display help for command\n  -s, --scope <scope>  Configuration scope (local, user, or project); if not\n                       set, removes it from whichever scope has it";
pub const LOGOUT_USAGE: &str = "Usage: claude mcp logout [options] <name>\n\nClear stored OAuth credentials for an MCP server\n\nOptions:\n  -h, --help  Display help for command";

/// One server of the state (module docs: no values).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rec {
    pub name: String,
    pub scope: String,
    /// The project of a `local` server.
    pub project: Option<String>,
    /// `stdio`, `http` or `sse`.
    pub kind: String,
    /// The program's basename, or the URL's origin.
    pub endpoint: String,
    pub arg_count: usize,
    pub env: Vec<String>,
    pub headers: Vec<String>,
}

/// What the state holds: the servers added, and the preset servers removed.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Servers {
    pub added: Vec<Rec>,
    pub removed: Vec<String>,
}

fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default()
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn same_folder(a: &str, b: &str) -> bool {
    a.trim_end_matches(['\\', '/']).eq_ignore_ascii_case(b.trim_end_matches(['\\', '/']))
}

impl Servers {
    fn to_json(&self) -> Value {
        json!({
            "added": self.added.iter().map(|r| json!({
                "name": r.name, "scope": r.scope, "project": r.project, "kind": r.kind, "endpoint": r.endpoint,
                "argCount": r.arg_count, "env": r.env, "headers": r.headers,
            })).collect::<Vec<_>>(),
            "removed": self.removed,
        })
    }

    fn from_json(v: &Value) -> Servers {
        let rows = v.get("added").and_then(Value::as_array).cloned().unwrap_or_default();
        Servers {
            added: rows
                .iter()
                .map(|r| Rec {
                    name: text(r, "name"),
                    scope: text(r, "scope"),
                    project: r.get("project").and_then(Value::as_str).map(str::to_string),
                    kind: text(r, "kind"),
                    endpoint: text(r, "endpoint"),
                    arg_count: r.get("argCount").and_then(Value::as_u64).unwrap_or(0) as usize,
                    env: strs(r.get("env")),
                    headers: strs(r.get("headers")),
                })
                .filter(|r| !r.name.is_empty())
                .collect(),
            removed: strs(v.get("removed")),
        }
    }

    /// The state of the profile (empty without an explicit `CLAUDE_CONFIG_DIR`).
    pub fn load() -> Servers {
        let (config, explicit) = paths::config_dir();
        if !explicit {
            return Servers::default();
        }
        std::fs::read_to_string(config.join(STATE_FILE))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .map(|v| Servers::from_json(&v))
            .unwrap_or_default()
    }

    fn save(&self) -> bool {
        let (config, explicit) = paths::config_dir();
        if !explicit {
            return false;
        }
        let text = serde_json::to_string_pretty(&self.to_json()).unwrap_or_default();
        std::fs::create_dir_all(&config).and_then(|()| std::fs::write(config.join(STATE_FILE), text)).is_ok()
    }

    /// The servers a process in `cwd` knows: the user's, and the local ones of that project.
    pub fn in_folder(&self, cwd: &Path) -> Vec<&Rec> {
        self.added
            .iter()
            .filter(|r| {
                r.scope == "user"
                    || (r.scope == "local"
                        && r.project.as_deref().is_some_and(|p| same_folder(p, &cwd.to_string_lossy())))
            })
            .collect()
    }

    fn position(&self, name: &str, scope: &str, cwd: &str) -> Option<usize> {
        self.added.iter().position(|r| {
            r.name == name
                && r.scope == scope
                && (scope != "local" || r.project.as_deref().is_some_and(|p| same_folder(p, cwd)))
        })
    }
}

impl Rec {
    /// The config a chat's `mcp_status` reports: the stored parts, a fake text for each value.
    pub fn config(&self) -> Value {
        let map = |names: &[String]| -> Map<String, Value> {
            names.iter().map(|n| (n.clone(), json!("fake-stored-value"))).collect()
        };
        if self.kind == "stdio" {
            let args = vec!["fake-arg"; self.arg_count];
            json!({ "type": "stdio", "command": self.endpoint, "args": args, "env": map(&self.env) })
        } else {
            json!({ "type": self.kind, "url": format!("{}/fake-path", self.endpoint), "headers": map(&self.headers) })
        }
    }
}

/// The names the real CLI keeps for its own servers (pages/mcp.md "Configuration warnings").
fn reserved(name: &str) -> bool {
    ["workspace", "claude-in-chrome", "computer-use", "claude preview", "claude browser"]
        .contains(&name.to_ascii_lowercase().as_str())
}

fn fail(message: &str) -> i32 {
    eprintln!("{message}");
    1
}

fn origin(url: &str) -> String {
    let (scheme, rest) = url.split_once("://").unwrap_or(("", url));
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    format!("{scheme}://{}", host.rsplit('@').next().unwrap_or(host))
}

/// What the state keeps of a config, or why it is not one.
fn record(name: &str, scope: &str, cwd: &str, config: &Value) -> Result<Rec, String> {
    let Some(m) = config.as_object() else { return Err("Invalid configuration: expected an object".into()) };
    let keys = |key: &str| -> Vec<String> {
        m.get(key).and_then(Value::as_object).map(|o| o.keys().cloned().collect()).unwrap_or_default()
    };
    let (kind, endpoint) = match (m.get("type").and_then(Value::as_str), m.get("command").and_then(Value::as_str)) {
        (Some("stdio") | None, Some(command)) => {
            let base = command.rsplit(['/', '\\']).next().unwrap_or(command).to_string();
            ("stdio", base)
        }
        (Some(t @ ("http" | "streamable-http" | "sse")), _) => {
            let Some(url) = m.get("url").and_then(Value::as_str) else {
                return Err("Invalid configuration: url: expected string".into());
            };
            (if t == "sse" { "sse" } else { "http" }, origin(url))
        }
        // pages/mcp.md "Option 1".
        (None, None) if m.contains_key("url") => {
            return Err(format!(
                "MCP server \"{name}\" has a \"url\" but no \"type\"; add \"type\": \"http\" (or \"sse\" / \"ws\") to this entry"
            ));
        }
        _ => return Err("Invalid configuration".into()),
    };
    Ok(Rec {
        name: name.into(),
        scope: scope.into(),
        project: (scope == "local").then(|| cwd.to_string()),
        kind: kind.into(),
        endpoint,
        arg_count: m.get("args").and_then(Value::as_array).map_or(0, Vec::len),
        env: keys("env"),
        headers: keys("headers"),
    })
}

fn mcp_json(cwd: &Path) -> PathBuf {
    cwd.join(".mcp.json")
}

fn read_project(cwd: &Path) -> Value {
    std::fs::read_to_string(mcp_json(cwd))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({ "mcpServers": {} }))
}

fn write_project(cwd: &Path, doc: &Value) -> bool {
    // As every write of the fake: only under an explicit config folder.
    paths::config_dir().1
        && std::fs::write(mcp_json(cwd), serde_json::to_string_pretty(doc).unwrap_or_default()).is_ok()
}

/// `claude mcp add-json [-s <scope>] [--client-secret] <name> <json|->`.
pub fn add_json(p: &Parsed) -> i32 {
    crate::library::delay();
    let name = p.positionals.first().cloned().unwrap_or_default();
    let arg = p.positionals.get(1).cloned().unwrap_or_default();
    let scope = p.value("scope").unwrap_or("local").to_string();
    let cwd = std::env::current_dir().unwrap_or_default();
    let cwd_text = cwd.to_string_lossy().into_owned();
    let from_stdin = arg == "-";
    let body = if from_stdin {
        let mut text = String::new();
        let _ = std::io::stdin().lock().take(MAX_STDIN).read_to_string(&mut text);
        text
    } else {
        arg
    };
    let secret = std::env::var("MCP_CLIENT_SECRET").is_ok_and(|v| !v.is_empty());
    let knob = std::env::var("FAKE_CLAUDE_MCP_ADD").unwrap_or_default();
    let done = |outcome: &str, persisted: bool| {
        log(
            "mcp_add",
            json!({
                "name": name, "scope": scope, "stdin": from_stdin, "bytes": body.len(), "outcome": outcome,
                "client_secret": secret, "client_secret_flag": p.flag("client-secret"), "persisted": persisted,
                "cwd": cwd_text,
            }),
        );
    };
    match knob.trim() {
        "echo" => {
            done("failed", false);
            return fail(&format!("\u{1b}[31mInvalid configuration\u{1b}[0m: could not use {body}"));
        }
        "blocked" => {
            done("blocked", false);
            // pages/managed-mcp.md "How restrictions appear to users".
            return fail(&format!("Cannot add MCP server \"{name}\": not allowed by enterprise policy"));
        }
        _ => {}
    }
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')) {
        done("invalid", false);
        return fail(&format!(
            "Invalid name {name}. Names can only contain letters, numbers, hyphens, and underscores."
        ));
    }
    if reserved(&name) {
        done("reserved", false);
        return fail(&format!("Cannot add MCP server \"{name}\": this name is reserved."));
    }
    let config: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(_) => {
            done("invalid", false);
            return fail("Invalid configuration: not valid JSON");
        }
    };
    if p.flag("client-secret") && !secret {
        done("no_secret", false);
        return fail("Error: a client secret is required; set MCP_CLIENT_SECRET or run in a terminal.");
    }
    let rec = match record(&name, &scope, &cwd_text, &config) {
        Ok(r) => r,
        Err(e) => {
            done("invalid", false);
            return fail(&e);
        }
    };
    let mut servers = Servers::load();
    let mut doc = read_project(&cwd);
    let exists = match scope.as_str() {
        "project" => doc["mcpServers"].get(&name).is_some(),
        _ => servers.position(&name, &scope, &cwd_text).is_some(),
    };
    if exists {
        done("exists", false);
        // pages/mcp.md "Add the server that requires authentication".
        return fail(&format!("MCP server {name} already exists in {scope} config"));
    }
    // pages/errors.md "MCP server was not saved or removed" and "may not have been saved".
    if knob.trim() == "not-saved" {
        done("not_saved", false);
        println!("Added {} MCP server {name} to {scope} config", rec.kind);
        eprintln!(
            "MCP server \"{name}\" was not saved to .claude.json. If other Claude Code processes use that file, they may have kept it locked: add the server again."
        );
        return 0;
    }
    if knob.trim() == "unconfirmed" {
        done("unconfirmed", false);
        return fail(&format!(
            "MCP server \"{name}\" may not have been saved: .claude.json could not be read to confirm the change. Run `claude mcp get {name}` to check."
        ));
    }
    let kind = rec.kind.clone();
    let persisted = if scope == "project" {
        if !doc["mcpServers"].is_object() {
            doc["mcpServers"] = json!({});
        }
        doc["mcpServers"][&name] = config;
        write_project(&cwd, &doc)
    } else {
        servers.added.push(rec);
        servers.removed.retain(|n| n != &name);
        servers.save()
    };
    done("added", persisted);
    println!("Added {kind} MCP server {name} to {scope} config");
    0
}

/// `claude mcp remove [-s <scope>] <name>`.
pub fn remove(p: &Parsed) -> i32 {
    crate::library::delay();
    let name = p.positionals.first().cloned().unwrap_or_default();
    let cwd = std::env::current_dir().unwrap_or_default();
    let cwd_text = cwd.to_string_lossy().into_owned();
    let asked = p.value("scope").map(str::to_string);
    let done = |outcome: &str, scope: &str| {
        log("mcp_remove", json!({ "name": name, "scope": scope, "outcome": outcome, "cwd": cwd_text }));
    };
    match std::env::var("FAKE_CLAUDE_MCP_REMOVE").unwrap_or_default().trim() {
        "not-removed" => {
            done("not_removed", asked.as_deref().unwrap_or(""));
            return fail(&format!("MCP server \"{name}\" was not removed from .claude.json."));
        }
        "unconfirmed" => {
            done("unconfirmed", asked.as_deref().unwrap_or(""));
            return fail(&format!("MCP server \"{name}\" may not have been removed: .claude.json could not be read."));
        }
        _ => {}
    }
    let mut servers = Servers::load();
    let mut doc = read_project(&cwd);
    for scope in ["local", "project", "user"] {
        if asked.as_deref().is_some_and(|s| s != scope) {
            continue;
        }
        let found = match scope {
            "project" => {
                let had = doc["mcpServers"].as_object_mut().is_some_and(|m| m.remove(&name).is_some());
                had && write_project(&cwd, &doc)
            }
            _ => match servers.position(&name, scope, &cwd_text) {
                Some(i) => {
                    servers.added.remove(i);
                    servers.save()
                }
                // A server of the `FAKE_CLAUDE_MCP` set.
                None if crate::chat::mcp::Mcp::from_env(&cwd).has(&name, scope) => {
                    servers.removed.push(name.clone());
                    servers.save()
                }
                None => false,
            },
        };
        if found {
            done("removed", scope);
            println!("Removed MCP server {name} from {scope} config");
            return 0;
        }
    }
    done("not_found", asked.as_deref().unwrap_or(""));
    let place = asked.map(|s| format!(" in {s} config")).unwrap_or_default();
    fail(&format!("No MCP server found with name: {name}{place}"))
}

/// `claude mcp logout <name>`: forgets the sign-in marker `mcp login` left.
pub fn logout(p: &Parsed) -> i32 {
    crate::library::delay();
    let name = p.positionals.first().cloned().unwrap_or_default();
    let cwd = std::env::current_dir().unwrap_or_default();
    let code: i32 = std::env::var("FAKE_CLAUDE_MCP_LOGOUT_EXIT").ok().and_then(|v| v.trim().parse().ok()).unwrap_or(0);
    let done = |outcome: &str| log("mcp_logout", json!({ "name": name, "outcome": outcome }));
    if let Err(e) = crate::chat::mcp::Mcp::from_env(&cwd).login_check(&name) {
        done("refused");
        return fail(&e);
    }
    if code != 0 {
        done("failed");
        eprintln!("Error: could not revoke the tokens of {name}.");
        return code;
    }
    let (config, explicit) = paths::config_dir();
    let marker = crate::chat::mcp::marker_dir(&config).join(crate::chat::mcp::marker_name(&name));
    let had = explicit && marker.is_file() && std::fs::remove_file(&marker).is_ok();
    done(if had { "signed_out" } else { "nothing_stored" });
    if had {
        println!("Cleared stored credentials for {name}.");
    } else {
        println!("No stored credentials for {name}.");
    }
    0
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    const SECRET: &str = "fake-mcp-state-secret";

    #[test]
    fn the_state_keeps_names_and_never_a_value() {
        let local = json!({ "type": "stdio", "command": "C:\\n\\npx.cmd", "args": ["-y", "a@1.0.0", "--token", SECRET],
            "env": { "API_KEY": SECRET } });
        let remote = json!({ "type": "streamable-http", "url": format!("https://u:{SECRET}@x.invalid/p?k={SECRET}"),
            "headers": { "Authorization": SECRET }, "oauth": { "clientId": "c" } });
        let a = record("a", "local", r"C:\p", &local).unwrap();
        let b = record("b", "user", r"C:\p", &remote).unwrap();
        assert_eq!((a.kind.as_str(), a.endpoint.as_str(), a.arg_count, a.env.len()), ("stdio", "npx.cmd", 4, 1));
        assert_eq!((b.kind.as_str(), b.endpoint.as_str()), ("http", "https://x.invalid"));
        let s = Servers { added: vec![a, b], removed: vec!["docs".into()] };
        let text = s.to_json().to_string();
        assert!(!text.contains(SECRET), "{text}");
        assert_eq!(Servers::from_json(&s.to_json()), s);
        assert!(!s.added[0].config().to_string().contains(SECRET));
        let names = |cwd: &str| s.in_folder(Path::new(cwd)).iter().map(|r| r.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(r"c:\P\"), ["a", "b"], "a local server in its project only");
        assert_eq!(names(r"C:\q"), ["b"]);
    }

    #[test]
    fn configs_are_checked() {
        for bad in [json!([]), json!({}), json!({ "type": "ws", "url": "wss://x" }), json!({ "type": "http" })] {
            assert!(record("a", "user", "", &bad).is_err(), "{bad}");
        }
        assert!(record("a", "user", "", &json!({ "url": "https://x" })).unwrap_err().contains("no \"type\""));
        assert!(record("a", "user", "", &json!({ "command": "x" })).is_ok());
        assert!(reserved("Workspace") && reserved("Claude Preview") && !reserved("docs"));
    }
}
