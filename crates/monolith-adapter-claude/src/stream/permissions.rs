//! The `list_permission_rules` answer as a [`PermissionRules`] (W3-07;
//! docs/design/permissions.md): what the CLI's `/permissions` lists, with sources, session
//! grants, workspace folders, managed-only, skipped settings files and the `withheld` cut.
//!
//! Read-only (roadmap L2): nothing here or anywhere in Monolith writes a rule. The rule text
//! and its rule-derived description part are kept verbatim (they may carry hidden
//! characters by design, which the UI shows as tokens), only capped; the CLI's prose is
//! cleaned. A row without a known behavior or a rule is dropped.

// shape: sdk.d.ts:5125-5137 (`SDKControlListPermissionRulesResponse`), :5350-5373
// (`SDKControlPermissionRulesState`), :6141-6175 (`SDKPermissionRuleEntry`,
// `SDKPermissionWorkspaceDirectory`), :6579-6592 (`SDKSettingsParseError`) of
// @anthropic-ai/claude-agent-sdk 0.3.330 (Claude Code 2.1.330). V2 confirms the answer of
// the real CLI, with session grants present.

use monolith_core::{
    PermissionRule, PermissionRules, RuleBehavior, RuleDescription, RuleEditability, SettingsError, Timestamp,
    WorkspaceDirectory,
};
use serde_json::Value;

use super::{clean_text, truncate};

/// Rules kept from one answer.
pub const MAX_RULES: usize = 500;
/// Workspace folders kept.
pub const MAX_FOLDERS: usize = 100;
/// Settings errors kept.
pub const MAX_ERRORS: usize = 50;
/// A rule's text, a description part, a path (bytes).
pub const MAX_RULE: usize = 1000;
pub const MAX_PATH: usize = 4096;
/// An error message.
pub const MAX_MESSAGE: usize = 500;
/// A source or editability word.
const MAX_WORD: usize = 32;

fn str_of<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

/// Verbatim, capped (the UI escapes hidden characters at display).
fn raw(v: Option<&str>, max: usize) -> Option<String> {
    v.map(|t| truncate(t, max).0.to_string()).filter(|t| !t.is_empty())
}

/// The CLI's prose: cleaned and capped.
fn prose(v: Option<&str>, max: usize) -> Option<String> {
    v.map(|t| clean_text(truncate(t, max).0).trim().to_string()).filter(|t| !t.is_empty())
}

/// The fixed words around a rule's `emphasis`: cleaned and capped, with the CLI's own spaces
/// kept ("Any Bash command starting with ", V1, spike-v1.md F13). Only spaces is nothing.
fn affix(v: Option<&str>) -> Option<String> {
    v.map(|t| clean_text(truncate(t, MAX_RULE).0)).filter(|t| !t.trim().is_empty())
}

fn behavior(v: Option<&str>) -> Option<RuleBehavior> {
    match v? {
        "allow" => Some(RuleBehavior::Allow),
        "ask" => Some(RuleBehavior::Ask),
        "deny" => Some(RuleBehavior::Deny),
        _ => None,
    }
}

fn editability(v: Option<&str>) -> RuleEditability {
    match v {
        Some("persistent") => RuleEditability::Persistent,
        Some("session") => RuleEditability::Session,
        _ => RuleEditability::Readonly,
    }
}

fn description(v: Option<&Value>) -> Option<RuleDescription> {
    let d = v.filter(|d| d.is_object())?;
    let prefix = affix(str_of(d, "prefix")).unwrap_or_default();
    let emphasis = raw(str_of(d, "emphasis"), MAX_RULE);
    let suffix = affix(str_of(d, "suffix"));
    (!prefix.is_empty() || emphasis.is_some() || suffix.is_some()).then_some(RuleDescription {
        prefix,
        emphasis,
        suffix,
    })
}

fn rule(v: &Value) -> Option<PermissionRule> {
    Some(PermissionRule {
        behavior: behavior(str_of(v, "behavior"))?,
        source: prose(str_of(v, "source"), MAX_WORD).unwrap_or_else(|| "unknown".into()),
        rule: raw(str_of(v, "rule"), MAX_RULE)?,
        description: description(v.get("description")),
        editability: editability(str_of(v, "editability")),
        not_in_effect: v.get("notInEffect").and_then(Value::as_bool) == Some(true),
    })
}

fn list(v: Option<&Value>) -> &[Value] {
    v.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// The answer's `state` (also accepted at the top level) as [`PermissionRules`].
pub fn rules(reply: &Value, read_at: Timestamp) -> PermissionRules {
    let state = reply.get("state").filter(|s| s.is_object()).unwrap_or(reply);
    let mut truncated = false;
    let mut take = |all: &[Value], max: usize| {
        truncated |= all.len() > max;
        all.iter().take(max).cloned().collect::<Vec<Value>>()
    };
    let rule_rows = take(list(state.get("rules")), MAX_RULES);
    let folder_rows = take(list(state.get("workspaceDirectories")), MAX_FOLDERS);
    let error_rows = take(list(state.get("errors")), MAX_ERRORS);
    let rules: Vec<PermissionRule> = rule_rows.iter().filter_map(rule).collect();
    let workspace_directories = folder_rows
        .iter()
        .filter_map(|d| {
            Some(WorkspaceDirectory {
                path: raw(str_of(d, "path"), MAX_PATH)?,
                source: prose(str_of(d, "source"), MAX_WORD).unwrap_or_else(|| "unknown".into()),
            })
        })
        .collect();
    let errors = error_rows
        .iter()
        .filter_map(|e| {
            let message = prose(str_of(e, "message"), MAX_MESSAGE)?;
            Some(SettingsError {
                file: raw(str_of(e, "file"), MAX_PATH),
                path: prose(str_of(e, "path"), MAX_RULE).unwrap_or_default(),
                message,
            })
        })
        .collect();
    PermissionRules {
        rules,
        workspace_directories,
        original_cwd: raw(str_of(state, "originalCwd"), MAX_PATH),
        managed_only: state.get("managedOnly").and_then(Value::as_bool) == Some(true),
        errors,
        withheld: state.get("withheld").and_then(Value::as_bool) == Some(true),
        truncated,
        read_at,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use serde_json::json;

    use super::*;

    #[test]
    fn the_state_becomes_rules_with_sources_and_flags() {
        let reply = json!({ "state": {
            "rules": [
                { "behavior": "allow", "source": "session", "rule": "Bash(npm test:*)", "editability": "session",
                  "description": { "prefix": "Any Bash command starting with", "emphasis": "npm test" } },
                { "behavior": "deny", "source": "flagSettings", "rule": "Read(//c/dh/db/**)", "editability": "readonly" },
                { "behavior": "ask", "source": "projectSettings", "rule": "Bash(git push:*)", "editability": "persistent",
                  "notInEffect": true },
                { "behavior": "allow", "source": "policySettings", "rule": "WebFetch(domain:example.com)", "editability": "readonly" },
                { "behavior": "maybe", "source": "userSettings", "rule": "Read" },
                { "behavior": "allow", "source": "userSettings" },
                { "behavior": "deny", "rule": "Edit", "editability": "weird" }
            ],
            "workspaceDirectories": [ { "path": "C:\\notes", "source": "cliArg" }, { "source": "session" } ],
            "originalCwd": "C:\\proj",
            "managedOnly": true,
            "errors": [ { "file": "C:\\proj\\.claude\\settings.json", "path": "permissions.allow", "message": "Expected array\u{1b}[0m" }, { "path": "" } ],
        } });
        let r = rules(&reply, Timestamp(7));
        assert_eq!(r.rules.len(), 5, "an unknown behavior and a row without a rule are dropped");
        assert_eq!(r.rules[0].behavior, RuleBehavior::Allow);
        assert_eq!(r.rules[0].editability, RuleEditability::Session);
        assert_eq!(
            r.rules[0].description,
            Some(RuleDescription {
                prefix: "Any Bash command starting with".into(),
                emphasis: Some("npm test".into()),
                suffix: None
            })
        );
        assert!(r.rules[2].not_in_effect);
        assert_eq!(r.rules[3].source, "policySettings");
        assert_eq!(r.rules[4].source, "unknown");
        assert_eq!(r.rules[4].editability, RuleEditability::Readonly, "unknown editability reads as read-only");
        assert_eq!(
            r.workspace_directories,
            vec![WorkspaceDirectory { path: "C:\\notes".into(), source: "cliArg".into() }]
        );
        assert_eq!(r.original_cwd.as_deref(), Some("C:\\proj"));
        assert!(r.managed_only);
        assert!(!r.withheld && !r.truncated);
        assert_eq!(r.errors.len(), 1, "an error without a message is dropped");
        assert_eq!(r.errors[0].message, "Expected array[0m", "the escape character is removed");
        assert_eq!(r.read_at, Timestamp(7));
    }

    /// F13 (spike-v1.md, b1-main:148): a description's prefix ends with the space before the
    /// rule's own words.
    #[test]
    fn the_real_descriptions_keep_their_spaces() {
        let text = include_str!("../../../../fixtures/claude/2.1.331/stream/b1-main.ndjson");
        let reply: Value = serde_json::from_str(text.lines().nth(147).unwrap()).unwrap();
        let r = rules(&reply["line"]["response"]["response"], Timestamp(1));
        let readings: Vec<String> = r
            .rules
            .iter()
            .filter_map(|x| x.description.as_ref())
            .map(|d| {
                format!("{}{}{}", d.prefix, d.emphasis.as_deref().unwrap_or(""), d.suffix.as_deref().unwrap_or(""))
            })
            .collect();
        assert_eq!(
            readings,
            [
                "Any Bash command starting with mkdir userdir",
                "The Bash command touch local.txt",
                "The Bash command cp notes.txt sess.txt"
            ]
        );
        let odd = json!({ "state": { "rules": [{ "behavior": "allow", "rule": "X", "description": { "prefix": "  ", "emphasis": "x", "suffix": " (all)\u{7}" } }] } });
        let d = rules(&odd, Timestamp(1)).rules[0].description.clone().unwrap();
        assert_eq!((d.prefix.as_str(), d.suffix.as_deref()), ("", Some(" (all)")));
    }

    #[test]
    fn rule_text_stays_verbatim_and_everything_is_capped() {
        let long = "x".repeat(MAX_RULE + 50);
        let mut many = Vec::new();
        for i in 0..(MAX_RULES + 3) {
            many.push(json!({ "behavior": "allow", "source": "session", "rule": format!("Bash(r{i})") }));
        }
        many[0] = json!({ "behavior": "allow", "source": "session", "rule": "Bash(echo a\u{202e}b)" });
        many[1] = json!({ "behavior": "deny", "source": "x".repeat(100), "rule": long });
        let r = rules(&json!({ "state": { "rules": many, "withheld": true } }), Timestamp(1));
        assert_eq!(r.rules.len(), MAX_RULES);
        assert!(r.truncated);
        assert!(r.withheld);
        assert_eq!(r.rules[0].rule, "Bash(echo a\u{202e}b)", "a hidden character is kept for the UI to show");
        assert_eq!(r.rules[1].rule.len(), MAX_RULE);
        assert_eq!(r.rules[1].source.len(), MAX_WORD);
        assert!(r.original_cwd.is_none());
        // An empty or odd answer is an empty list, never an error.
        let empty = rules(&json!({}), Timestamp(2));
        assert!(empty.rules.is_empty() && empty.workspace_directories.is_empty() && empty.errors.is_empty());
        assert!(!empty.managed_only && !empty.truncated);
        assert!(rules(&json!("nope"), Timestamp(2)).rules.is_empty());
    }
}
