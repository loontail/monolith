//! A dev capture (`MONOLITH_DEV_CAPTURE=1`: `{ts, dir, line}` per line, `ts` the wall clock in
//! ms) as a fixture recording (`{t, dir, line}`), before it is scrubbed:
//!
//! - `t`: ms from the capture's first line;
//! - ids: `msg_…`, `toolu_…`, `srvtoolu_…` and `req_…` values renumbered in order of first
//!   appearance (lines in order, an object's keys sorted) with one counter (`msg_0001`,
//!   `toolu_0002`), the same id the same number everywhere;
//! - base64: a long base64 string (an image, a document) becomes `<N base64 characters>`;
//! - MCP names: every server name (init's `mcp_servers`, an `mcp_status` answer, a
//!   `serverName`) becomes `server_<n>` and every tool of a server `tool_<n>`, the same in every
//!   field that names them, `mcp__<server>__<tool>` included (a server's name in a tool's name is
//!   the CLI's normalized form, `[^A-Za-z0-9_-]` as `_`).

use std::collections::HashMap;

use serde_json::{Map, Value, json};

/// The prefixes of the ids that are renumbered.
pub const ID_PREFIXES: &[&str] = &["msg_", "toolu_", "srvtoolu_", "req_"];

/// A base64 string longer than this is replaced.
pub const MAX_BASE64: usize = 64;

/// The CLI's form of a server name inside a tool's name.
pub fn normalized(name: &str) -> String {
    name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).collect()
}

fn is_base64(s: &str) -> bool {
    s.len() > MAX_BASE64
        && s.len().is_multiple_of(4)
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
        && s.bytes().any(|b| b.is_ascii_digit())
}

fn id_prefix(s: &str) -> Option<&'static str> {
    ID_PREFIXES.iter().copied().find(|p| {
        s.strip_prefix(p).is_some_and(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_alphanumeric()))
    })
}

#[derive(Default)]
struct Names {
    ids: HashMap<String, String>,
    next_id: usize,
    /// Server name (and its normalized form) to its placeholder.
    servers: HashMap<String, String>,
    server_count: usize,
    /// (server placeholder, tool) to the tool's placeholder.
    tools: HashMap<(String, String), String>,
}

impl Names {
    fn server(&mut self, name: &str) -> String {
        if let Some(p) = self.servers.get(name).or_else(|| self.servers.get(&normalized(name))) {
            return p.clone();
        }
        self.server_count += 1;
        let p = format!("server_{}", self.server_count);
        self.servers.insert(name.to_string(), p.clone());
        self.servers.insert(normalized(name), p.clone());
        p
    }

    fn tool(&mut self, server: &str, tool: &str) -> String {
        let n = self.tools.len() + 1;
        self.tools.entry((server.to_string(), tool.to_string())).or_insert_with(|| format!("tool_{n}")).clone()
    }

    /// Learns the server names a line names (module docs).
    fn learn(&mut self, v: &Value) {
        match v {
            Value::Object(o) => {
                for (k, child) in o {
                    match (k.as_str(), child) {
                        ("mcp_servers" | "mcpServers" | "servers", Value::Array(rows)) => {
                            for name in rows.iter().filter_map(|r| r.get("name").and_then(Value::as_str)) {
                                self.server(name);
                            }
                        }
                        ("serverName" | "server_name", Value::String(name)) => {
                            self.server(name);
                        }
                        _ => {}
                    }
                    self.learn(child);
                }
            }
            Value::Array(items) => items.iter().for_each(|i| self.learn(i)),
            _ => {}
        }
    }

    fn string(&mut self, s: &str) -> String {
        if is_base64(s) {
            return format!("<{} base64 characters>", s.len());
        }
        if let Some(prefix) = id_prefix(s) {
            if let Some(n) = self.ids.get(s) {
                return n.clone();
            }
            self.next_id += 1;
            let n = format!("{prefix}{:04}", self.next_id);
            self.ids.insert(s.to_string(), n.clone());
            return n;
        }
        if let Some(rest) = s.strip_prefix("mcp__")
            && let Some((server, tool)) = rest.split_once("__")
            && let Some(p) = self.servers.get(server).cloned()
        {
            let t = self.tool(&p, tool);
            return format!("mcp__{p}__{t}");
        }
        self.servers.get(s).cloned().unwrap_or_else(|| s.to_string())
    }

    fn value(&mut self, v: &Value, server: Option<&str>) -> Value {
        match v {
            Value::String(s) => Value::String(self.string(s)),
            Value::Array(items) => Value::Array(items.iter().map(|i| self.value(i, server)).collect()),
            Value::Object(o) => {
                // A server's row: its tools by bare name are that server's.
                let own = o
                    .get("name")
                    .and_then(Value::as_str)
                    .filter(|n| o.contains_key("tools") && self.servers.contains_key(*n))
                    .map(|n| self.servers[n].clone());
                let mut out = Map::new();
                for (k, child) in o {
                    let child = match (k.as_str(), child, server) {
                        ("name", Value::String(tool), Some(p)) if !tool.starts_with("mcp__") => {
                            Value::String(self.tool(p, tool))
                        }
                        ("tools", Value::Array(_), _) if own.is_some() => self.value(child, own.as_deref()),
                        ("tools", Value::Array(_), _) => self.value(child, None),
                        _ => self.value(child, None),
                    };
                    out.insert(k.clone(), child);
                }
                Value::Object(out)
            }
            other => other.clone(),
        }
    }
}

/// A capture's text as a recording's (module docs). Lines that are not JSON objects with a
/// `line` are dropped; a line with `t` already keeps it.
///
/// # Errors
/// When no line is a capture row.
pub fn normalize(capture: &str) -> Result<String, String> {
    let rows: Vec<Value> = capture
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|r| r.get("line").is_some() && r.get("dir").is_some())
        .collect();
    if rows.is_empty() {
        return Err("no capture rows ({ts, dir, line})".into());
    }
    let first = rows.iter().filter_map(|r| r["ts"].as_i64()).min().unwrap_or(0);
    let mut names = Names::default();
    for r in &rows {
        names.learn(&r["line"]);
    }
    let mut out = String::new();
    for r in rows {
        let t = r["t"].as_i64().unwrap_or_else(|| r["ts"].as_i64().unwrap_or(first) - first);
        let line = names.value(&r["line"], None);
        out.push_str(&json!({ "t": t, "dir": r["dir"], "line": line }).to_string());
        out.push('\n');
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(text: &str) -> Vec<Value> {
        text.lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }

    #[test]
    fn times_start_at_zero_and_ids_are_renumbered_everywhere() {
        let capture = [
            json!({ "ts": 1_700_000_000_100_i64, "dir": "out", "line": { "type": "assistant", "message": { "id": "msg_01AbC", "content": [{ "type": "tool_use", "id": "toolu_01XyZ", "name": "Read" }] } } }),
            json!({ "ts": 1_700_000_000_350_i64, "dir": "out", "line": { "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "toolu_01XyZ" }] } } }),
            json!({ "ts": 1_700_000_000_400_i64, "dir": "in", "line": { "type": "control_request", "request_id": "req_9", "request": { "subtype": "interrupt" } } }),
        ]
        .iter()
        .map(Value::to_string)
        .collect::<Vec<_>>()
        .join("\n");
        let out = rows(&normalize(&capture).unwrap());
        assert_eq!(out.iter().map(|r| r["t"].as_i64().unwrap()).collect::<Vec<_>>(), [0, 250, 300]);
        // Keys in their sorted order: `content` comes before `id`.
        assert_eq!(out[0]["line"]["message"]["content"][0]["id"], "toolu_0001");
        assert_eq!(out[0]["line"]["message"]["id"], "msg_0002");
        assert_eq!(
            out[1]["line"]["message"]["content"][0]["tool_use_id"], "toolu_0001",
            "the same id, the same number"
        );
        assert_eq!(out[2]["line"]["request_id"], "req_0003");
    }

    #[test]
    fn base64_goes_and_mcp_names_agree_across_fields() {
        let data = "iVBORw0KGgo".repeat(12) + "AAAA";
        let capture = [
            json!({ "ts": 5, "dir": "out", "line": { "type": "system", "subtype": "init", "mcp_servers": [{ "name": "claude.ai Issue Tracker", "status": "connected" }] } }),
            json!({ "ts": 6, "dir": "out", "line": { "type": "assistant", "message": { "content": [{ "type": "tool_use", "name": "mcp__claude_ai_Issue_Tracker__search" }] } } }),
            json!({ "ts": 7, "dir": "out", "line": { "type": "control_response", "response": { "response": { "mcpServers": [{ "name": "claude.ai Issue Tracker", "tools": [{ "name": "search" }, { "name": "create" }] }] } } } }),
            json!({ "ts": 8, "dir": "out", "line": { "type": "user", "message": { "content": [{ "type": "image", "source": { "data": data } }] }, "serverName": "claude.ai Issue Tracker" } }),
        ]
        .iter()
        .map(Value::to_string)
        .collect::<Vec<_>>()
        .join("\n");
        let out = rows(&normalize(&capture).unwrap());
        assert_eq!(out[0]["line"]["mcp_servers"][0]["name"], "server_1");
        assert_eq!(out[1]["line"]["message"]["content"][0]["name"], "mcp__server_1__tool_1");
        let tools = &out[2]["line"]["response"]["response"]["mcpServers"][0]["tools"];
        assert_eq!((&tools[0]["name"], &tools[1]["name"]), (&json!("tool_1"), &json!("tool_2")));
        assert_eq!(out[3]["line"]["serverName"], "server_1");
        assert_eq!(
            out[3]["line"]["message"]["content"][0]["source"]["data"],
            format!("<{} base64 characters>", data.len())
        );
        assert!(normalize("not json\n").is_err());
    }
}
