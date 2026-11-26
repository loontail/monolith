//! The MCP servers Monolith knows of an account (docs/design/redesign/context-tools.md 6.10): the
//! names its chats' CLIs and "Check" reported, and what Settings, Tools added and removed, with where
//! they are set up. `.claude.json`, which holds the account's and the local ones, is never read. No
//! command, address or value is kept. Settings, Tools lists them ([`known`]).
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

/// What is kept of the account, or `None` before anything reported its servers.
fn stored(rt: &Runtime, profile: &ProfileId) -> Option<Vec<KnownServer>> {
    let stored = rt.store.setting_get(&key(profile)).ok().flatten()?;
    // A value that does not read is none (plan.md R20).
    Some(serde_json::from_value(stored).unwrap_or_default())
}

fn store(rt: &Runtime, profile: &ProfileId, known: &[KnownServer]) {
    if let Ok(v) = serde_json::to_value(known)
        && let Err(err) = rt.store.setting_set(&key(profile), &v)
    {
        tracing::warn!(error = %err, "cannot keep the account's servers");
    }
}

/// Keeps the account's servers that a chat's `mcpStatusChanged` reports. The first report of an
/// account is kept even when it names none: its servers were seen.
pub(super) fn remember(rt: &Runtime, profile: &ProfileId, chat: &SessionId, e: &Event) {
    let project = rt.db().ok().and_then(|db| db.get_session(chat).ok().flatten()).map(|s| s.project_id);
    let seen = servers_of(e, project.as_ref());
    let known = stored(rt, profile);
    if seen.is_empty() && known.is_some() {
        return;
    }
    store(rt, profile, &merged(known.unwrap_or_default(), seen));
}

/// The account's servers as Settings, Tools lists them, and when they were seen last (`None`: never).
pub(crate) fn known(
    rt: &Runtime,
    profile: &ProfileId,
) -> (Vec<monolith_adapter_claude::tools::KnownServer>, Option<Timestamp>) {
    use monolith_adapter_claude::tools::KnownServer as Row;
    use monolith_core::ServerKind;
    let Some(known) = stored(rt, profile) else { return (Vec::new(), None) };
    let at = known.iter().map(|k| k.seen_at).max().unwrap_or(Timestamp(0));
    let rows = known
        .into_iter()
        .filter_map(|k| {
            let kind = match k.scope.as_str() {
                "user" => ServerKind::Account,
                "local" => ServerKind::Local,
                "claudeai" => ServerKind::Connector,
                _ => return None,
            };
            Some(Row { name: k.name, kind, project_id: k.project_id, needs_auth: k.needs_auth })
        })
        .collect();
    (rows, Some(at))
}

/// What "Check" found of the account (in a project, or with none): the account's own servers, and
/// that project's local ones, are what it says now; the others stay.
pub(crate) fn checked(
    rt: &Runtime,
    profile: &ProfileId,
    project: Option<&ProjectId>,
    servers: &[Value],
    at: Timestamp,
) {
    let e = Event::new(
        SessionId::new("check"),
        at,
        EventKind::McpStatusChanged,
        monolith_core::EventSource::App,
        serde_json::json!({ "servers": servers }),
    );
    let seen = servers_of(&e, project);
    let kept = stored(rt, profile).unwrap_or_default().into_iter().filter(|k| match k.scope.as_str() {
        "local" => k.project_id.as_ref() != project,
        _ => false,
    });
    store(rt, profile, &merged(kept.collect(), seen));
}

/// A server Settings, Tools added (`user` or `local`), or removed.
pub(crate) fn changed(
    rt: &Runtime,
    profile: &ProfileId,
    name: &str,
    scope: &str,
    project: Option<&ProjectId>,
    added: bool,
) {
    if !matches!(scope, "user" | "local") {
        return;
    }
    let project_id = (scope == "local").then(|| project.cloned()).flatten();
    let mut known = stored(rt, profile).unwrap_or_default();
    known.retain(|k| !(k.name == name && k.scope == scope && k.project_id == project_id));
    if added {
        let seen_at = monolith_adapter_claude::session::now();
        let server = KnownServer {
            name: name.to_string(),
            scope: scope.to_string(),
            source: Some(scope.to_string()),
            project_id,
            transport: None,
            needs_auth: false,
            seen_at,
        };
        known = merged(known, vec![server]);
    }
    store(rt, profile, &known);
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
