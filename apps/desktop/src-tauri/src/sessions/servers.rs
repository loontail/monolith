//! The MCP servers Monolith knows of an account (docs/design/redesign/context-tools.md 6.10): the
//! names its chats' CLIs reported, with where they are set up. `.claude.json`, which holds the
//! account's and the local ones, is never read. No command, address or value is kept.
//!
//! Not kept: servers a file or a plugin says (they are read from there), and those of one chat.

use super::*;
use serde_json::Value;

/// Servers kept per account; the ones seen longest ago go first.
const MAX_SERVERS: usize = 200;

/// One server of an account.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KnownServer {
    name: String,
    /// `user`, `local` or `claudeai`.
    scope: String,
    source: Option<String>,
    /// The project a `local` server belongs to.
    project_id: Option<ProjectId>,
    transport: Option<String>,
    needs_auth: bool,
    seen_at: Timestamp,
}

fn key(id: &ProfileId) -> String {
    format!("profile.knownServers.{id}")
}

/// The servers of an `mcpStatusChanged` that are the account's own.
fn servers_of(e: &Event, project: Option<&ProjectId>) -> Vec<KnownServer> {
    let text = |row: &Value, key: &str| row[key].as_str().map(str::to_string);
    let rows = e.payload["servers"].as_array().into_iter().flatten();
    rows.filter_map(|row| {
        let source = text(row, "source");
        let scope = text(row, "scope").or_else(|| source.clone())?;
        let project_id = match scope.as_str() {
            "user" | "claudeai" => None,
            "local" => Some(project?.clone()),
            _ => return None,
        };
        if source.as_deref() == Some("plugin") {
            return None;
        }
        Some(KnownServer {
            name: text(row, "name")?,
            scope,
            source,
            project_id,
            transport: text(row, "transport"),
            needs_auth: row["status"] == "needs-auth",
            seen_at: e.ts,
        })
    })
    .collect()
}

/// `known` with what was just seen.
fn merged(mut known: Vec<KnownServer>, seen: Vec<KnownServer>) -> Vec<KnownServer> {
    for server in seen {
        let same = |k: &&mut KnownServer| {
            (&k.name, &k.scope, &k.project_id) == (&server.name, &server.scope, &server.project_id)
        };
        match known.iter_mut().find(same) {
            Some(k) => *k = server,
            None => known.push(server),
        }
    }
    if known.len() > MAX_SERVERS {
        known.sort_by_key(|k| std::cmp::Reverse(k.seen_at));
        known.truncate(MAX_SERVERS);
    }
    known
}

/// Keeps the account's servers that a chat's `mcpStatusChanged` reports.
pub(super) fn remember(rt: &Runtime, profile: &ProfileId, chat: &SessionId, e: &Event) {
    let project = rt.db().ok().and_then(|db| db.get_session(chat).ok().flatten()).map(|s| s.project_id);
    let seen = servers_of(e, project.as_ref());
    if seen.is_empty() {
        return;
    }
    let stored = rt.store.setting_get(&key(profile)).ok().flatten();
    let known: Vec<KnownServer> = stored.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
    let next = merged(known, seen);
    if let Ok(v) = serde_json::to_value(&next)
        && let Err(err) = rt.store.setting_set(&key(profile), &v)
    {
        tracing::warn!(error = %err, "cannot keep the account's servers");
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use monolith_core::EventSource;
    use serde_json::json;

    fn event(ts: i64, servers: Value) -> Event {
        let payload = json!({ "servers": servers, "trigger": "launch" });
        Event::new(SessionId::new("s1"), Timestamp(ts), EventKind::McpStatusChanged, EventSource::App, payload)
    }

    #[test]
    fn the_accounts_servers_are_kept_by_name_and_place() {
        let project = ProjectId::new("p1");
        let seen = servers_of(
            &event(
                1,
                json!([
                    { "name": "docs", "scope": "user", "source": "user", "transport": "http", "status": "needs-auth",
                      "endpoint": { "origin": "https://docs.example.invalid" }, "envNames": ["SECRET_NAME"] },
                    { "name": "scratch", "scope": "local", "source": "local", "status": "connected" },
                    { "name": "claude.ai Calendar", "source": "claudeai", "transport": "claudeai-proxy" },
                    { "name": "issues", "scope": "project", "source": "project" },
                    { "name": "plugin:kit:tracker", "scope": "user", "source": "plugin" },
                    { "name": "managed", "scope": "managed" },
                    { "scope": "user" }
                ]),
            ),
            Some(&project),
        );
        let got: Vec<(&str, &str, bool, bool)> =
            seen.iter().map(|s| (s.name.as_str(), s.scope.as_str(), s.project_id.is_some(), s.needs_auth)).collect();
        assert_eq!(
            got,
            [
                ("docs", "user", false, true),
                ("scratch", "local", true, false),
                ("claude.ai Calendar", "claudeai", false, false),
            ]
        );
        let text = serde_json::to_string(&seen).unwrap();
        assert!(!text.contains("example.invalid") && !text.contains("SECRET_NAME"), "{text}");
        assert!(servers_of(&event(1, json!([{ "name": "x", "scope": "local" }])), None).is_empty());
    }

    #[test]
    fn what_is_seen_again_replaces_itself_and_the_oldest_go() {
        let one = |ts: i64, name: &str, status: &str| {
            servers_of(&event(ts, json!([{ "name": name, "scope": "user", "status": status }])), None)
        };
        let known = merged(merged(vec![], one(1, "docs", "needs-auth")), one(2, "docs", "connected"));
        assert_eq!((known.len(), known[0].needs_auth, known[0].seen_at), (1, false, Timestamp(2)));
        let mut known = known;
        for n in 0..MAX_SERVERS as i64 {
            known = merged(known, one(10 + n, &format!("s{n}"), "connected"));
        }
        assert_eq!(known.len(), MAX_SERVERS);
        assert!(!known.iter().any(|k| k.name == "docs"), "seen longest ago");
    }
}
