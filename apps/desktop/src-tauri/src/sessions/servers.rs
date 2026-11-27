//! The MCP servers Monolith knows of an account (docs/design/redesign/context-tools.md 6.10): the
//! names its chats' CLIs and "Check" reported, and what Settings, Tools added and removed, with where
//! they are set up. `.claude.json`, which holds the account's and the local ones, is never read. No
//! command, address or value is kept. Settings, Tools lists them ([`known`]).
//!
//! A report names every server its CLI has: the account's own and its connectors, and the local
//! ones of the chat's project are what it says, so a server removed outside Monolith goes at the
//! next chat start or "Check". Of a project's `.mcp.json` servers (the file says which there are)
//! only those that ask for a sign-in are kept. Not kept: plugins' servers.

use std::collections::BTreeSet;

use super::*;
use serde_json::Value;

/// Servers kept per account; the ones seen longest ago go first.
const MAX_SERVERS: usize = 200;

/// One server of an account.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KnownServer {
    name: String,
    /// `user`, `local`, `claudeai`, or `project` (a `.mcp.json` server that asks for a sign-in).
    scope: String,
    source: Option<String>,
    /// The project a `local` or `project` server belongs to.
    project_id: Option<ProjectId>,
    transport: Option<String>,
    needs_auth: bool,
    seen_at: Timestamp,
}

fn key(id: &ProfileId) -> String {
    format!("profile.knownServers.{id}")
}

/// The servers of an `mcpStatusChanged` that are kept.
fn servers_of(e: &Event, project: Option<&ProjectId>) -> Vec<KnownServer> {
    let text = |row: &Value, key: &str| row[key].as_str().map(str::to_string);
    let rows = e.payload["servers"].as_array().into_iter().flatten();
    rows.filter_map(|row| {
        let source = text(row, "source");
        let scope = text(row, "scope").or_else(|| source.clone())?;
        let needs_auth = row["status"] == "needs-auth";
        let project_id = match scope.as_str() {
            "user" | "claudeai" => None,
            "local" => Some(project?.clone()),
            "project" if needs_auth => Some(project?.clone()),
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
            needs_auth,
            seen_at: e.ts,
        })
    })
    .collect()
}

/// `known` after a report of the account's servers (in `project`, or in none): the account's own,
/// its connectors and that project's servers are what it says, the others stay; and so do those in
/// `keep` (a chat's own "Turn off here" may leave one out of its report).
fn replaced(
    known: Vec<KnownServer>,
    seen: Vec<KnownServer>,
    project: Option<&ProjectId>,
    keep: &BTreeSet<String>,
) -> Vec<KnownServer> {
    let reported = |k: &KnownServer| match k.scope.as_str() {
        "user" | "claudeai" => true,
        "local" | "project" => project.is_some() && k.project_id.as_ref() == project,
        _ => false,
    };
    let kept = known.into_iter().filter(|k| !reported(k) || keep.contains(&k.name));
    merged(kept.collect(), seen)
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

/// Keeps what a chat's `mcpStatusChanged` reports of the account's servers ([`replaced`]). A report
/// that names none is kept too: its servers were seen.
pub(super) fn remember(rt: &Runtime, profile: &ProfileId, chat: &SessionId, e: &Event) {
    let project = rt.db().ok().and_then(|db| db.get_session(chat).ok().flatten()).map(|s| s.project_id);
    let seen = servers_of(e, project.as_ref());
    let off: BTreeSet<String> =
        load_options(rt, chat).extensions.map(|c| c.servers_off.into_keys().collect()).unwrap_or_default();
    store(rt, profile, &replaced(stored(rt, profile).unwrap_or_default(), seen, project.as_ref(), &off));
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
                "project" => ServerKind::Shared,
                _ => return None,
            };
            Some(Row { name: k.name, kind, project_id: k.project_id, needs_auth: k.needs_auth })
        })
        .collect();
    (rows, Some(at))
}

/// What "Check" found of the account (in a project, or with none), as a chat's report is kept
/// ([`replaced`]).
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
    store(rt, profile, &replaced(stored(rt, profile).unwrap_or_default(), seen, project, &BTreeSet::new()));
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
                    { "name": "tracker", "scope": "project", "source": "project", "status": "needs-auth" },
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
                ("tracker", "project", true, true),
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

    /// A report says what the account has: a server removed outside Monolith goes, one the chat
    /// turned off for itself stays, and other projects' stay.
    #[test]
    fn a_report_replaces_what_it_can_say() {
        let (p1, p2) = (ProjectId::new("p1"), ProjectId::new("p2"));
        let report = |ts: i64, rows: Value, project: Option<&ProjectId>| servers_of(&event(ts, rows), project);
        let before = report(
            1,
            json!([
                { "name": "docs", "scope": "user" },
                { "name": "browser", "scope": "user" },
                { "name": "claude.ai Calendar", "source": "claudeai" },
                { "name": "scratch", "scope": "local" },
                { "name": "tracker", "scope": "project", "status": "needs-auth" },
            ]),
            Some(&p1),
        );
        let elsewhere = report(1, json!([{ "name": "notes", "scope": "local" }]), Some(&p2));
        let known = merged(merged(Vec::new(), before), elsewhere);
        let names = |known: &[KnownServer]| -> BTreeSet<String> { known.iter().map(|k| k.name.clone()).collect() };
        // docs was removed in a terminal; browser is turned off for this chat; tracker signed in.
        let now = report(2, json!([{ "name": "claude.ai Calendar", "source": "claudeai" }]), Some(&p1));
        let keep: BTreeSet<String> = ["browser".to_string()].into();
        let after = replaced(known.clone(), now.clone(), Some(&p1), &keep);
        assert_eq!(names(&after), ["browser", "claude.ai Calendar", "notes"].map(String::from).into());
        // Without a project, the projects' servers stay.
        let after = replaced(known, now, None, &BTreeSet::new());
        assert_eq!(names(&after), ["claude.ai Calendar", "notes", "scratch", "tracker"].map(String::from).into());
    }
}
