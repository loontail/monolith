//! `system/init` and the `initialize` response: the vendor session, the launch checks,
//! the slash commands and the model catalog.

use monolith_core::{AccountPlan, Event, EventKind, PlanKind, Timestamp};
use serde_json::{Map, Value, json};

use super::{Mapped, Signal, StreamMapper, clean_text, s, truncate};

impl StreamMapper {
    /// `system/init`: the vendor session and the signals for the launch checks.
    pub(super) fn init(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        // Every turn starts with one.
        self.trouble.clear();
        let names = |key: &str| -> Vec<Value> {
            v.get(key)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(|n| Value::String(clean_text(n)))
                .collect()
        };
        let servers = super::extensions::init_servers(v.get("mcp_servers"));
        self.mcp.learn_names(&servers);
        let plugins: Vec<Value> = v
            .get("plugins")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|p| s(p, "name").map(|n| Value::String(clean_text(n))))
            .collect();
        let id = s(v, "session_id").map(str::to_string);
        let mode = s(v, "permissionMode").map(str::to_string);
        let capabilities: Vec<String> =
            names("capabilities").into_iter().filter_map(|c| c.as_str().map(str::to_string)).collect();
        let version = s(v, "claude_code_version").map(clean_text);
        let payload = json!({
                "vendorSessionId": id.clone(),
                "main": true,
                "source": "init",
                "model": s(v, "model"),
                "permissionMode": mode,
                "cwd": s(v, "cwd"),
                "tools": names("tools"),
                "slashCommands": names("slash_commands"),
                "mcpServers": servers,
                "plugins": plugins,
                "apiKeySource": s(v, "apiKeySource"),
                "claudeCodeVersion": version,
                "capabilities": capabilities,
                "outputStyle": s(v, "output_style"),
                "effort": v.get("effort").cloned().unwrap_or(Value::Null),
                // What the chat loaded.
                "loadedPlugins": super::extensions::loaded_plugins(v.get("plugins")),
                "pluginErrors": super::extensions::plugin_errors(v.get("plugin_errors")),
                "skills": super::extensions::names(v.get("skills")),
                "agents": super::extensions::names(v.get("agents")),
                "terminalSlashCommands": super::extensions::names(v.get("terminal_slash_commands")),
                "fastModeState": s(v, "fast_mode_state").map(|f| clean_text(truncate(f, 32).0)),
        });
        // 2.1.330 sends init every turn: stored once per process and
        // when it changes, else a transient with the same payload.
        let kind = if self.last_init.as_ref() == Some(&payload) {
            EventKind::SessionInfo
        } else {
            self.last_init = Some(payload.clone());
            EventKind::VendorSessionStarted
        };
        out.events.push(self.event(ts, kind, payload));
        out.signals.push(Signal::Init {
            session_id: id,
            api_key_source: s(v, "apiKeySource").map(str::to_string),
            permission_mode: mode.clone(),
            model: s(v, "model").map(str::to_string),
            cli_version: version,
            capabilities,
        });
        if let Some(m) = mode {
            // Init carries the mode; a later status with the same one is no change.
            self.reported_mode = Some(m.clone());
            out.signals.push(Signal::PermissionMode(m));
        }
    }
}

/// What an accepted `initialize` response gives the chat, in order: the account's plan
/// (`accountPlan`, a hint for the kind the user confirms), the `/` commands
/// (`commandsChanged`), the agents and output styles (`sessionCatalogChanged`) and the model
/// catalog (`modelsChanged`). `account` is read for `subscriptionType` only (hard constraint 2).
pub fn initialize_events(r: &Value) -> Vec<(EventKind, Value)> {
    let mut out = Vec::new();
    if let Some(plan) = account_plan(r.get("account")) {
        out.push((EventKind::Other("accountPlan".into()), json!({ "plan": plan })));
    }
    let commands = commands(r.get("commands"));
    if !commands.is_empty() {
        out.push((EventKind::Other("commandsChanged".into()), json!({ "commands": commands })));
    }
    out.push((EventKind::SessionCatalogChanged, super::extensions::catalog(r)));
    let models = models(r.get("models"));
    if !models.is_empty() {
        let mut p = json!({ "models": models });
        if let Some(state) = r.get("fast_mode_state").and_then(Value::as_str) {
            p["fastModeState"] = Value::String(clean_text(state));
        }
        out.push((EventKind::Other("modelsChanged".into()), p));
    }
    out
}

/// The init among `events`, if one is: the stored one, or the one that repeats it.
pub fn init_event(events: &[Event]) -> Option<&Event> {
    let init = |e: &&Event| matches!(e.kind, EventKind::VendorSessionStarted | EventKind::SessionInfo);
    events.iter().filter(init).find(|e| e.payload["source"] == "init")
}

/// `[{name, description, argumentHint, aliases?, builtin, origin}]` from SlashCommand
/// objects (or plain names; `origin` from [`super::extensions::command_origin`]).
pub fn commands(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(500)
        .filter_map(|c| match c {
            Value::String(n) => {
                Some(json!({ "name": clean_text(n), "origin": super::extensions::command_origin(n, false) }))
            }
            Value::Object(m) => {
                let name = m.get("name").and_then(Value::as_str)?;
                let mut o = Map::new();
                o.insert("name".into(), Value::String(clean_text(name)));
                if let Some(d) = m.get("description").and_then(Value::as_str) {
                    o.insert("description".into(), Value::String(clean_text(truncate(d, 1000).0)));
                }
                if let Some(h) = m.get("argumentHint").or_else(|| m.get("argument_hint")).and_then(Value::as_str) {
                    o.insert("argumentHint".into(), Value::String(clean_text(truncate(h, 200).0)));
                }
                let aliases: Vec<Value> = m
                    .get("aliases")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(|a| clean_text(truncate(a, 100).0))
                    .filter(|a| !a.is_empty())
                    .take(10)
                    .map(Value::String)
                    .collect();
                if !aliases.is_empty() {
                    o.insert("aliases".into(), Value::Array(aliases));
                }
                let builtin = m.get("builtin").and_then(Value::as_bool).unwrap_or(false);
                o.insert("builtin".into(), Value::Bool(builtin));
                o.insert("origin".into(), Value::String(super::extensions::command_origin(name, builtin).into()));
                Some(Value::Object(o))
            }
            _ => None,
        })
        .collect()
}

/// The effort levels a model may list (`supportedEffortLevels`).
pub const EFFORT_LEVELS: &[&str] = &["low", "medium", "high", "xhigh", "max"];

/// The model catalog of an `initialize` response (`models: ModelInfo[]`), cleaned: each
/// entry `{value, resolvedModel, displayName, description, supportsEffort,
/// supportedEffortLevels, supportsAdaptiveThinking, supportsFastMode, supportsAutoMode}`.
/// An entry without a usable `value` is dropped; at most 100 entries.
pub fn models(v: Option<&Value>) -> Vec<Value> {
    let flag = |m: &Map<String, Value>, key: &str| m.get(key).and_then(Value::as_bool).unwrap_or(false);
    let text = |m: &Map<String, Value>, key: &str, max: usize| {
        m.get(key).and_then(Value::as_str).map(|t| Value::String(clean_text(truncate(t, max).0)))
    };
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter_map(|m| {
            let value = m.get("value").and_then(Value::as_str).map(clean_text)?;
            if value.is_empty() || value.len() > 100 {
                return None;
            }
            let levels: Vec<Value> = m
                .get("supportedEffortLevels")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|l| EFFORT_LEVELS.contains(l))
                .map(|l| Value::String(l.to_string()))
                .collect();
            Some(json!({
                "value": value,
                "resolvedModel": text(m, "resolvedModel", 100),
                "displayName": text(m, "displayName", 100),
                "description": text(m, "description", 500),
                "supportsEffort": flag(m, "supportsEffort"),
                "supportedEffortLevels": levels,
                "supportsAdaptiveThinking": flag(m, "supportsAdaptiveThinking"),
                "supportsFastMode": flag(m, "supportsFastMode"),
                "supportsAutoMode": flag(m, "supportsAutoMode"),
            }))
        })
        .take(100)
        .collect()
}

/// The plan of the signed-in account, from the `initialize` response's `account`
/// (`subscriptionType`): the plain word, or the display name 2.1.331 sends there,
/// as that word ([`plan_of`]). Nothing else of `account` is read here: it can
/// carry the e-mail and the organization's name, which Monolith never keeps (hard constraint 2).
pub fn account_plan(account: Option<&Value>) -> Option<String> {
    plan_of(account?.get("subscriptionType")?.as_str()?)
}

/// The plain word of a plan as the CLI names it: the word itself (`max`, `team_premium`), or its
/// display name ("Claude" and the plan's words, capitalized). Nothing else is taken ([`plan_word`]).
pub fn plan_of(name: &str) -> Option<String> {
    match name.strip_prefix("Claude ") {
        // One to three words of letters and digits, one space between them.
        Some(name) => {
            let words: Vec<&str> = name.split(' ').collect();
            let plain = |w: &&str| !w.is_empty() && w.bytes().all(|b| b.is_ascii_alphanumeric());
            let word = words.join("_").to_ascii_lowercase();
            (words.len() <= 3 && words.iter().all(plain) && plan_word(&word)).then_some(word)
        }
        None => plan_word(name).then(|| name.to_string()),
    }
}

/// A plan word as Monolith shows it and whose it is: a size or a seat may follow the plan's name
/// ("max_20x", "team_premium"). A word this build does not know reads as itself, of unknown kind.
pub fn plan(word: &str) -> Option<AccountPlan> {
    if !plan_word(word) {
        return None;
    }
    let kind = match word.split('_').next() {
        Some("free" | "pro" | "max") => PlanKind::Personal,
        Some("team" | "enterprise") => PlanKind::Organization,
        _ => PlanKind::Unknown,
    };
    let capital = |w: &str| {
        let mut letters = w.chars();
        letters.next().map(|first| first.to_ascii_uppercase().to_string() + letters.as_str())
    };
    let label = word.split('_').filter_map(capital).collect::<Vec<_>>().join(" ");
    Some(AccountPlan { word: word.to_string(), label, kind })
}

/// A plan's plain name as Monolith keeps it: 1-32 characters from `[a-z0-9_]`, a letter first.
pub fn plan_word(plan: &str) -> bool {
    (1..=32).contains(&plan.len())
        && plan.starts_with(|c: char| c.is_ascii_lowercase())
        && plan.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::PlanKind;

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    #[test]
    fn init_maps_to_the_vendor_session_and_signals_the_checks() {
        let mut m = mapper();
        let out = m.map(
            &json!({
                "type": "system", "subtype": "init", "session_id": "0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10",
                "apiKeySource": "none", "model": "m", "permissionMode": "default", "cwd": "C:\\p",
                "tools": ["Read", "Bash"], "slash_commands": ["clear"], "mcp_servers": [{ "name": "db", "status": "connected" }],
                "claude_code_version": "2.1.330", "plugins": [{ "name": "monolith-bridge", "path": "C:\\x" }]
            }),
            Timestamp(1),
        );
        assert_eq!(kinds(&out), vec![EventKind::VendorSessionStarted]);
        let p = &out.events[0].payload;
        assert_eq!(p["main"], true);
        assert_eq!(p["tools"], json!(["Read", "Bash"]));
        assert_eq!(p["mcpServers"][0]["status"], "connected");
        assert_eq!(p["apiKeySource"], "none");
        assert!(matches!(&out.signals[0], Signal::Init { api_key_source: Some(k), .. } if k == "none"));
        assert_eq!(out.signals[1], Signal::PermissionMode("default".into()));
    }

    #[test]
    fn the_model_catalog_is_cleaned() {
        let list = models(Some(&json!([
            { "value": "default", "resolvedModel": "claude-opus-5-5", "displayName": "Default (recommended)", "description": "Opus\u{202e} 5.5",
              "supportsEffort": true, "supportedEffortLevels": ["low", "medium", "high", "xhigh", "max", "ultra"], "supportsAutoMode": true },
            { "value": "fable", "displayName": "Fable 5.2", "supportsFastMode": true },
            { "displayName": "no value" },
            "fable"
        ])));
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["supportedEffortLevels"], json!(["low", "medium", "high", "xhigh", "max"]));
        assert_eq!(list[0]["description"], "Opus 5.5");
        assert_eq!(list[0]["supportsAutoMode"], true);
        assert_eq!(list[1]["value"], "fable");
        assert_eq!(list[1]["resolvedModel"], Value::Null);
        assert_eq!(list[1]["supportsEffort"], false);
        assert!(models(None).is_empty());
    }

    /// The real CLI's `account` names the plan by its display name; the
    /// fixture's is `Claude <Plan>` (the plan itself is replaced there).
    #[test]
    fn the_plans_display_name_gives_its_plain_word() {
        let text = include_str!("../../../../fixtures/claude/2.1.331/stream/a1-control.ndjson");
        let reply: Value = serde_json::from_str(text.lines().nth(1).unwrap()).unwrap();
        let account = &reply["line"]["response"]["response"]["account"];
        let real = account["subscriptionType"].as_str().unwrap();
        let plan = |name: &str| account_plan(Some(&json!({ "subscriptionType": real.replace("<Plan>", name) })));
        assert_eq!(plan("Max").as_deref(), Some("max"));
        assert_eq!(plan("Team Premium").as_deref(), Some("team_premium"));
        assert_eq!(plan("Max 20x").as_deref(), Some("max_20x"));
        assert_eq!(account_plan(Some(account)), None, "the fixture's placeholder is no plan");
        for bad in ["", " Max", "Max ", "Max  5x", "Max <b>", "someone@example.invalid", "Pro-2", "A B C D", "Mäx"] {
            assert_eq!(plan(bad), None, "{bad:?}");
        }
        // Only that form: a name with capitals or spaces may be an organization's.
        for bad in ["Example Org", "Claude", "claude Max", "Claude\u{a0}Max"] {
            assert_eq!(account_plan(Some(&json!({ "subscriptionType": bad }))), None, "{bad:?}");
        }
        assert_eq!(plan(&"x".repeat(33)), None);
    }

    /// Only `subscriptionType` is read, and only a plain plan name.
    #[test]
    fn the_account_plan_is_the_checked_subscription_type_only() {
        let account = |plan: Value| {
            json!({ "email": "someone@example.invalid", "organization": "Example Org", "apiKeySource": "none",
                    "subscriptionType": plan })
        };
        assert_eq!(account_plan(Some(&account(json!("max")))).as_deref(), Some("max"));
        assert_eq!(account_plan(Some(&account(json!("team_premium")))).as_deref(), Some("team_premium"));
        assert_eq!(account_plan(Some(&account(json!("a".repeat(32))))).map(|p| p.len()), Some(32));
        for bad in [
            json!(""),
            json!("Max"),
            json!("max plan"),
            json!("max\u{202e}"),
            json!("pro-2"),
            json!("a".repeat(33)),
            json!("someone@example.invalid"),
            json!(1),
            Value::Null,
        ] {
            assert_eq!(account_plan(Some(&account(bad.clone()))), None, "{bad}");
        }
        assert_eq!(account_plan(Some(&json!({ "email": "someone@example.invalid" }))), None);
        assert_eq!(account_plan(Some(&json!("max"))), None);
        assert_eq!(account_plan(None), None);
    }

    /// The plan's own word says whose it is; an unknown one is shown as
    /// it is and belongs to nobody in particular.
    #[test]
    fn a_plan_word_becomes_a_plan() {
        let of = |word: &str| plan(word).map(|p| (p.label, p.kind));
        assert_eq!(of("pro"), Some(("Pro".into(), PlanKind::Personal)));
        assert_eq!(of("max"), Some(("Max".into(), PlanKind::Personal)));
        assert_eq!(of("max_20x"), Some(("Max 20x".into(), PlanKind::Personal)));
        assert_eq!(of("free"), Some(("Free".into(), PlanKind::Personal)));
        assert_eq!(of("team"), Some(("Team".into(), PlanKind::Organization)));
        assert_eq!(of("team_premium"), Some(("Team Premium".into(), PlanKind::Organization)));
        assert_eq!(of("enterprise"), Some(("Enterprise".into(), PlanKind::Organization)));
        assert_eq!(of("atlas_gold"), Some(("Atlas Gold".into(), PlanKind::Unknown)));
        for no in ["", "Max", "someone@example.invalid", "max plan", "<b>", "20x", &"a".repeat(33)] {
            assert_eq!(of(no), None, "{no}");
        }
        assert_eq!(plan_of("Claude Max"), Some("max".into()));
        assert_eq!(plan_of("Claude Team Premium"), Some("team_premium".into()));
        assert_eq!(plan_of("Someone's Organization"), None);
    }

    fn init_frame(servers: &str) -> Value {
        json!({
            "type": "system", "subtype": "init", "session_id": "0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10",
            "apiKeySource": "none", "model": "claude-opus-5-5", "permissionMode": "default", "cwd": "C:\\p",
            "tools": ["Read"], "mcp_servers": [{ "name": "db", "status": servers }], "claude_code_version": "2.1.330",
            "capabilities": ["interrupt_receipt_v1", "interrupt_cancel_queued_v1"]
        })
    }

    /// 2.1.330 sends init every turn (REAL seq 8 and 21).
    #[test]
    fn an_identical_init_is_a_transient_session_info() {
        let mut m = mapper();
        let first = m.map(&init_frame("pending"), Timestamp(1));
        assert_eq!(kinds(&first), vec![EventKind::VendorSessionStarted]);
        assert!(matches!(
            &first.signals[0],
            Signal::Init { cli_version: Some(v), capabilities, .. }
                if v == "2.1.330" && capabilities == &["interrupt_receipt_v1".to_string(), "interrupt_cancel_queued_v1".to_string()]
        ));
        // The same init on the next turn: live only, with the same payload and signals.
        let again = m.map(&init_frame("pending"), Timestamp(2));
        assert_eq!(kinds(&again), vec![EventKind::SessionInfo]);
        assert!(again.events[0].kind.is_transient());
        assert_eq!(again.events[0].payload, first.events[0].payload);
        assert!(matches!(again.signals[0], Signal::Init { .. }));
        assert_eq!(again.signals[1], Signal::PermissionMode("default".into()));
        // A change (the MCP server connected) is stored.
        assert_eq!(kinds(&m.map(&init_frame("connected"), Timestamp(3))), vec![EventKind::VendorSessionStarted]);
        assert_eq!(kinds(&m.map(&init_frame("connected"), Timestamp(4))), vec![EventKind::SessionInfo]);
        // The next process stores its first init again.
        m.abandon(Timestamp(5), "processExited");
        assert_eq!(kinds(&m.map(&init_frame("connected"), Timestamp(6))), vec![EventKind::VendorSessionStarted]);
    }
}
