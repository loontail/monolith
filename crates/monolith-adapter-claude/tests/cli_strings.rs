//! What the installed CLI's binary names (fixtures/claude/<newest>/cli-strings.json, read from
//! its embedded JavaScript by `node scripts/cli-strings.mjs`, never by running it) against what
//! Monolith knows:
//!
//! - every message type and `system` subtype of the SDK schema is one the mapper maps
//!   (`stream::MAPPED_TYPES`, `MAPPED_SYSTEM`), one it leaves quiet (`KNOWN_QUIET`), or one of
//!   [`UNSUPPORTED`] (where the mapper warns once if it comes); a new subtype after a CLI
//!   update fails here until it is mapped or listed;
//! - every control request Monolith sends (`ControlSubtype::ALL`) and `can_use_tool`, which
//!   it serves, are still the CLI's;
//! - the failure codes and `auth status` keys Monolith reads ([`READ`]) are still the CLI's.
//!
//! An entry that is no longer true fails.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::collections::BTreeSet;

use monolith_adapter_claude::stream::{KNOWN_QUIET, MAPPED_SYSTEM, MAPPED_TYPES, StreamMapper};
use monolith_adapter_claude::structured::ControlSubtype;
use monolith_core::{SessionId, Timestamp};
use serde_json::{Value, json};

/// Not seen in a `-p` stream-json chat: the mapper warns once if one comes, and a recording
/// that has one shows what to map.
const NOT_IN_CHATS: &str = "not seen in a -p stream-json chat yet; the mapper warns once if it comes";
/// The CLI's own UI surface protocol (`ui_surface_v1`), which Monolith does not ask for.
const UI_SURFACE: &str = "the CLI's UI surface protocol, which Monolith does not ask for";

/// Message types (`<type>`) and `system` subtypes (`system/<subtype>`) of the SDK schema the
/// mapper neither maps nor leaves quiet, and why.
const UNSUPPORTED: &[(&str, &str)] = &[
    ("active_goal", NOT_IN_CHATS),
    ("api_metrics", NOT_IN_CHATS),
    ("apply_flag_settings", NOT_IN_CHATS),
    ("attachment", NOT_IN_CHATS),
    ("autocompact_state", NOT_IN_CHATS),
    ("bash_command", NOT_IN_CHATS),
    ("compact_progress", NOT_IN_CHATS),
    ("hint_clears", NOT_IN_CHATS),
    ("open_message_selector", NOT_IN_CHATS),
    ("os_notification", NOT_IN_CHATS),
    ("queued_notification", NOT_IN_CHATS),
    ("refusal_continuation", NOT_IN_CHATS),
    ("response_length", NOT_IN_CHATS),
    ("session_notice", NOT_IN_CHATS),
    ("set_expanded_view", NOT_IN_CHATS),
    ("set_in_progress_tool_use_ids", NOT_IN_CHATS),
    ("stream_mode", NOT_IN_CHATS),
    ("tombstone", NOT_IN_CHATS),
    ("system/agents_killed", NOT_IN_CHATS),
    ("system/api_error", NOT_IN_CHATS),
    ("system/away_summary", NOT_IN_CHATS),
    ("system/cloud_session_delta", "cloud sessions only"),
    ("system/code_change_published", NOT_IN_CHATS),
    ("system/dev_intent", NOT_IN_CHATS),
    ("system/feedback_draft_queued", NOT_IN_CHATS),
    ("system/file_attachments_missing", NOT_IN_CHATS),
    ("system/file_snapshot", NOT_IN_CHATS),
    ("system/inherited_asks_settled", NOT_IN_CHATS),
    ("system/instruction_size_warning", NOT_IN_CHATS),
    ("system/late_allow_not_run", NOT_IN_CHATS),
    ("system/memory_saved", NOT_IN_CHATS),
    ("system/model_consent_fallback", NOT_IN_CHATS),
    ("system/model_fallback", NOT_IN_CHATS),
    ("system/peer_message_hold", NOT_IN_CHATS),
    ("system/per_turn_effort_changed", NOT_IN_CHATS),
    ("system/permission_check_status", NOT_IN_CHATS),
    ("system/permission_retry", NOT_IN_CHATS),
    ("system/post_turn_summary", NOT_IN_CHATS),
    ("system/scheduled_task_fire", NOT_IN_CHATS),
    ("system/session_metadata", NOT_IN_CHATS),
    ("system/shell_cwd", NOT_IN_CHATS),
    ("system/stop_hook_summary", NOT_IN_CHATS),
    ("system/task_list_statuses", NOT_IN_CHATS),
    ("system/task_summary", NOT_IN_CHATS),
    ("system/thinking", NOT_IN_CHATS),
    ("system/turn_duration", NOT_IN_CHATS),
    ("system/turn_handoff_available", NOT_IN_CHATS),
    ("system/turn_preempted", NOT_IN_CHATS),
    ("system/vcs_state_changed", NOT_IN_CHATS),
    ("system/ui_focus", UI_SURFACE),
    ("system/ui_invalidate", UI_SURFACE),
    ("system/ui_log", UI_SURFACE),
    ("system/ui_notify", UI_SURFACE),
    ("system/ui_notify_cancel", UI_SURFACE),
    ("system/ui_panes", UI_SURFACE),
    ("system/ui_placed", UI_SURFACE),
    ("system/ui_scroll", UI_SURFACE),
    ("system/ui_status", UI_SURFACE),
    ("system/ui_toast", UI_SURFACE),
];

/// What Monolith reads by name, per list of cli-strings.json, and where.
const READ: &[(&str, &[&str], &str)] = &[
    (
        "failureCodes.assistantErrors",
        &[
            "authentication_failed",
            "billing_error",
            "invalid_request",
            "model_not_found",
            "overloaded",
            "rate_limit",
            "server_error",
            "unknown",
        ],
        "stream/failure.rs",
    ),
    (
        "failureCodes.resultSubtypes",
        &["success", "error_during_execution", "error_max_turns", "error_max_budget_usd"],
        "stream/result.rs",
    ),
    (
        "failureCodes.terminalReasons",
        &["completed", "aborted_streaming", "aborted_tools", "prompt_too_long", "api_error"],
        "stream/result.rs, stream/failure.rs",
    ),
    ("failureCodes.startupFailureReasons", &["org_pin_mismatch"], "stream/result.rs"),
    ("failureCodes.controlErrorCodes", &["auto_mode_model", "bypass_not_launched"], "structured/control.rs"),
    (
        "authStatusKeys",
        &["loggedIn", "authMethod", "configDirectory", "loginExpiresAt", "subscriptionType", "orgName"],
        "auth.rs parse_auth_report",
    ),
];

fn strings() -> Value {
    let (version, dir) = common::newest();
    let path = dir.join("cli-strings.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|_| {
        panic!("{} is missing: node scripts/cli-strings.mjs reads it from Claude Code {version}", path.display())
    });
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(v["version"], version, "{} is another version's", path.display());
    v
}

fn list(v: &Value) -> BTreeSet<String> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
}

/// Whether the mapper warns about a frame of this key (`type` or `system/<subtype>`).
fn warns(key: &str) -> bool {
    let frame = match key.split_once('/') {
        Some(("system", sub)) => json!({ "type": "system", "subtype": sub }),
        _ => json!({ "type": key }),
    };
    let out = StreamMapper::new(SessionId::new("s1")).map(&frame, Timestamp(1));
    out.events.iter().any(|e| e.payload["code"] == "unknownMessage")
}

#[test]
fn every_message_type_and_subtype_of_the_cli_is_mapped_quiet_or_listed() {
    let cli = strings();
    let mut keys: BTreeSet<String> = cli["messageTypes"].as_object().unwrap().keys().cloned().collect();
    keys.extend(list(&cli["messageTypes"]["system"]).into_iter().map(|s| format!("system/{s}")));
    let known = |k: &str| {
        let sub = k.strip_prefix("system/");
        sub.map_or(MAPPED_TYPES.contains(&k), |s| MAPPED_SYSTEM.contains(&s)) || KNOWN_QUIET.contains(&k)
    };
    let listed = |k: &str| UNSUPPORTED.iter().any(|(u, _)| *u == k);
    let mut problems = Vec::new();
    for k in &keys {
        match (known(k), listed(k)) {
            (false, false) => {
                problems.push(format!("{k}: the CLI has it; map it, leave it quiet or list it in UNSUPPORTED"))
            }
            (true, true) => problems.push(format!("{k}: in UNSUPPORTED, but the mapper knows it")),
            _ => {}
        }
        // The tables are the mapper's: what they leave out, it warns about.
        if !known(k) && !warns(k) {
            problems.push(format!("{k}: the mapper maps it, but MAPPED_TYPES/MAPPED_SYSTEM/KNOWN_QUIET do not say so"));
        }
    }
    for (k, _) in UNSUPPORTED {
        if !keys.contains(*k) {
            problems.push(format!("{k}: in UNSUPPORTED, but the CLI does not name it any more"));
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

#[test]
fn the_cli_serves_every_control_request_monolith_sends() {
    let cli = list(&strings()["controlRequests"]);
    let missing: Vec<&str> =
        ControlSubtype::ALL.iter().map(|s| s.wire()).chain(["can_use_tool"]).filter(|s| !cli.contains(*s)).collect();
    assert!(missing.is_empty(), "the CLI no longer names {missing:?}");
    assert!(list(&strings()["controlResponses"]).is_superset(&["success".to_string(), "error".to_string()].into()));
}

#[test]
fn the_codes_and_keys_monolith_reads_are_still_the_clis() {
    let cli = strings();
    let mut problems = Vec::new();
    for (path, names, place) in READ {
        let have = list(cli.pointer(&format!("/{}", path.replace('.', "/"))).unwrap_or(&Value::Null));
        for n in names.iter().filter(|n| !have.contains(**n)) {
            problems.push(format!("{path}: the CLI no longer names {n} ({place} reads it)"));
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}
