//! Hook, statusline and auth-status fixtures (synthetic, built from the documented
//! shapes in hooks.md / statusline.md / cli-reference.md for 2.1.330) through the mappers.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};

use dardanus_adapter_claude::auth::{check_identity, parse_auth_status};
use dardanus_adapter_claude::gate::{InputGate, Observation, normalize_prompt};
use dardanus_adapter_claude::mapper::{MAPPER_SCHEMA, MapContext, map_hook, map_statusline, parse_background_tasks};
use dardanus_adapter_claude::plugin::{DECISION_EVENTS, HTTP_HOOK_EVENTS, RELAY_HOOK_EVENTS};
use dardanus_core::{BackgroundTaskKind, EventKind, EventSource, ProfileId, RateWindow, SessionId, Timestamp};
use serde_json::Value;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join(MAPPER_SCHEMA.trim_start_matches("claude-hooks/"))
}

fn load(name: &str) -> Value {
    let path = fixtures().join(name);
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))).unwrap()
}

fn hook(name: &str) -> (String, Value) {
    let body = load(&format!("hooks/{name}.json"));
    (body["hook_event_name"].as_str().unwrap().to_string(), body)
}

fn ctx(session: &SessionId) -> MapContext<'_> {
    MapContext { session, ts: Timestamp(1_000), cli_version: Some("2.1.330") }
}

#[test]
fn every_fixture_maps_and_every_registered_event_has_a_fixture() {
    let sid = SessionId::new("s1");
    let mut seen = std::collections::BTreeSet::new();
    for entry in std::fs::read_dir(fixtures().join("hooks")).unwrap() {
        let path = entry.unwrap().path();
        let body: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let event = body["hook_event_name"].as_str().unwrap().to_string();
        let events = map_hook(&event, &body, &ctx(&sid));
        assert!(!events.is_empty(), "{}", path.display());
        for e in &events {
            assert_eq!(e.session_id, sid);
            assert_eq!(e.source, EventSource::Hook);
            assert_eq!(e.payload["hookEvent"], event.as_str());
            assert_eq!(e.payload["cliVersion"], "2.1.330");
            assert!(e.raw.is_none(), "raw vendor payloads are not kept by the mapper");
        }
        seen.insert(event);
    }
    for event in HTTP_HOOK_EVENTS.iter().chain(RELAY_HOOK_EVENTS) {
        assert!(seen.contains(*event), "no fixture for {event}");
    }
}

#[test]
fn chat_mirror_events() {
    let sid = SessionId::new("s1");
    let c = ctx(&sid);

    let (name, body) = hook("SessionStart");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::VendorSessionStarted);
    assert_eq!(e.payload["vendorSessionId"], "0b6c5e3a-1f2d-4c3b-9a8e-7d6c5b4a3f21");
    assert_eq!(e.payload["source"], "startup");
    assert_eq!(e.payload["main"], true);
    assert!(e.payload["transcriptPath"].as_str().unwrap().ends_with(".jsonl"));
    let (name, body) = hook("SessionStart-resume");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.payload["contextTokens"], 182340);
    assert_eq!(e.payload["promptCacheLikelyExpired"], true);

    let (name, body) = hook("UserPromptSubmit");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::UserPrompt);
    assert_eq!(e.payload["permissionMode"], "default");
    assert_eq!(normalize_prompt(e.payload["prompt"].as_str().unwrap()), "Explain this:\nfn main() {}");

    let (name, body) = hook("MessageDisplay");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::AgentText);
    assert_eq!((e.payload["index"].as_u64(), e.payload["final"].as_bool()), (Some(0), Some(false)));
    assert_eq!(e.payload["delta"], "Here is the plan:\n");
    let (name, body) = hook("MessageDisplay-final");
    assert_eq!(map_hook(&name, &body, &c)[0].payload["final"], true);

    let (name, body) = hook("PreToolUse");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::ToolCallStarted);
    assert_eq!(e.payload["toolUseId"], "toolu_01ABC");
    assert_eq!(e.payload["toolInput"]["file_path"], r"C:\work\demo\src\index.ts");
    assert_eq!(e.payload["effort"], "high");
    let (name, body) = hook("PreToolUse-subagent-mcp");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.payload["agentId"], "agent-abc123");
    assert_eq!(e.payload["mcpServer"]["source"], "user");

    let (name, body) = hook("PostToolUse");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::ToolCallFinished);
    assert_eq!(e.payload["toolResponse"]["type"], "create");
    assert_eq!(e.payload["durationMs"], 12);

    let (name, body) = hook("PostToolUseFailure");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::ToolCallFailed);
    assert_eq!(e.payload["isInterrupt"], false);
    assert!(e.payload["error"].as_str().unwrap().starts_with("Exit code 1"));

    let (name, body) = hook("PermissionDenied");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::ToolCallFailed);
    assert_eq!(e.payload["deniedByAutoMode"], true);
    assert_eq!(e.payload["reason"], "[Irreversible Local Destruction]");

    let (name, body) = hook("PostToolBatch");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::Other("ToolBatchCompleted".into()));
    assert_eq!(e.payload["toolUseIds"], serde_json::json!(["toolu_01R1", "toolu_01R2"]));
    assert!(e.payload.get("tool_calls").is_none(), "large responses are not copied");

    let (name, body) = hook("PreCompact");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::CompactionStarted);
    assert!(e.payload.get("customInstructions").is_none(), "null stays absent");
    let (name, body) = hook("PostCompact");
    assert_eq!(map_hook(&name, &body, &c)[0].kind, EventKind::CompactionFinished);

    let (name, body) = hook("SessionEnd");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::VendorSessionEnded);
    assert_eq!(e.payload["reason"], "prompt_input_exit");

    let (name, body) = hook("CwdChanged");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::Other("CwdChanged".into()));
    assert_eq!(e.payload["newCwd"], r"C:\work\demo\src");
}

#[test]
fn turns_subagents_tasks_and_notifications() {
    let sid = SessionId::new("s1");
    let c = ctx(&sid);

    let (name, body) = hook("Stop");
    let events = map_hook(&name, &body, &c);
    assert_eq!(events.len(), 2);
    assert_eq!(events[0].kind, EventKind::TurnCompleted);
    assert_eq!(events[0].payload["lastAssistantMessage"], "I've completed the refactoring.");
    assert_eq!(events[0].payload["backgroundTasks"].as_array().unwrap().len(), 3, "entries without id are skipped");
    assert_eq!(events[0].payload["sessionCrons"][0]["recurring"], true);
    assert_eq!(events[1].kind, EventKind::BackgroundTasksChanged);
    let tasks = parse_background_tasks(&body);
    assert_eq!(
        tasks.iter().map(|t| t.kind.clone()).collect::<Vec<_>>(),
        vec![BackgroundTaskKind::Shell, BackgroundTaskKind::Workflow, BackgroundTaskKind::McpTask]
    );
    assert_eq!(tasks[1].name.as_deref(), Some("custom"));

    let (name, body) = hook("StopFailure");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::TurnFailed);
    assert_eq!(e.payload["error"], "rateLimit");
    assert_eq!(e.payload["blocksInput"], true);
    assert_eq!(e.payload["message"], "API Error: Rate limit reached");

    let (name, body) = hook("SubagentStart");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::SubagentStarted);
    assert_eq!(e.payload["agentType"], "Explore");
    let (name, body) = hook("SubagentStop");
    let events = map_hook(&name, &body, &c);
    assert_eq!(events[0].kind, EventKind::SubagentStopped);
    assert_eq!(events[0].payload["internal"], true, "an empty agent_type is an internal agent");
    assert_eq!(events[1].kind, EventKind::BackgroundTasksChanged);

    let (name, body) = hook("TaskCreated");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::TaskListChanged);
    assert_eq!(
        (e.payload["change"].as_str(), e.payload["taskSubject"].as_str()),
        (Some("created"), Some("Implement user authentication"))
    );
    let (name, body) = hook("TaskCompleted");
    assert_eq!(map_hook(&name, &body, &c)[0].payload["change"], "completed");

    let (name, body) = hook("Notification-permission_prompt");
    let e = &map_hook(&name, &body, &c)[0];
    assert_eq!(e.kind, EventKind::Notification);
    assert_eq!(
        (e.payload["notificationType"].as_str(), e.payload["class"].as_str()),
        (Some("permission_prompt"), Some("dialogOpen"))
    );
    let (name, body) = hook("Notification-quota_auto_resume_stale");
    assert_eq!(map_hook(&name, &body, &c)[0].payload["class"], "usageLimitResetWaiting");
}

#[test]
fn hook_fixtures_drive_the_gate() {
    let sid = SessionId::new("s1");
    let c = ctx(&sid);
    let mut gate = InputGate::new();
    gate.observe(Observation::ProcessStarted, Timestamp(0));
    let feed = |gate: &mut InputGate, name: &str, at: i64| {
        let (event, body) = hook(name);
        for e in map_hook(&event, &body, &c) {
            let obs = match &e.kind {
                EventKind::VendorSessionStarted => {
                    Some(Observation::SessionStart { agent_id: e.payload["agentId"].as_str().map(str::to_string) })
                }
                EventKind::UserPrompt => Some(Observation::TurnStarted),
                EventKind::ToolCallStarted | EventKind::ToolCallFinished | EventKind::ToolCallFailed => {
                    Some(Observation::ToolEvent)
                }
                EventKind::TurnCompleted => Some(Observation::TurnCompleted),
                EventKind::TurnFailed => {
                    Some(Observation::TurnFailed(e.payload["errorRaw"].as_str().unwrap().to_string()))
                }
                EventKind::Notification => {
                    Some(Observation::Notification(e.payload["notificationType"].as_str().unwrap().to_string()))
                }
                _ => None,
            };
            if let Some(o) = obs {
                gate.observe(o, Timestamp(at));
            }
        }
    };
    use dardanus_adapter_claude::gate::{GateDecision, HoldReason};
    assert_eq!(gate.decide(Timestamp(1)), GateDecision::Hold(HoldReason::NotStarted));
    feed(&mut gate, "SessionStart", 10);
    assert_eq!(gate.decide(Timestamp(11)), GateDecision::Send);
    feed(&mut gate, "UserPromptSubmit", 20);
    assert_eq!(gate.decide(Timestamp(21)), GateDecision::Queue);
    feed(&mut gate, "Notification-permission_prompt", 30);
    assert!(matches!(gate.decide(Timestamp(31)), GateDecision::Hold(HoldReason::Notification(_))));
    feed(&mut gate, "PostToolUse", 40);
    assert_eq!(gate.decide(Timestamp(41)), GateDecision::Queue);
    feed(&mut gate, "Stop", 50);
    assert_eq!(gate.decide(Timestamp(51)), GateDecision::Send);
    feed(&mut gate, "StopFailure", 60);
    assert_eq!(gate.decide(Timestamp(61)), GateDecision::Hold(HoldReason::UsageLimit));
}

#[test]
fn statusline_usage_rate_limits_and_vim_mode() {
    let sid = SessionId::new("s1");
    let profile = ProfileId::new("ab12cd34");
    let body = load("statusline.json");
    let u = map_statusline(&body, &MapContext { session: &sid, ts: Timestamp(5_000), cli_version: None }, &profile);
    assert_eq!(u.vim_mode.as_deref(), Some("NORMAL"));
    assert_eq!(u.cli_version.as_deref(), Some("2.1.330"));
    assert_eq!(u.model.as_deref(), Some("claude-opus-5-5"));
    let usage = u.usage.clone().unwrap();
    assert_eq!(
        (usage.input_tokens, usage.output_tokens, usage.cache_read_tokens, usage.cache_write_tokens),
        (15234, 4521, 2000, 5000)
    );
    assert_eq!(usage.cost_estimate_usd, Some(0.4213));
    assert_eq!(usage.context_used_pct, Some(8.0));
    assert_eq!(u.rate_limits.len(), 2);
    assert_eq!(u.rate_limits[0].window, RateWindow::FiveHour);
    assert_eq!(u.rate_limits[0].used_pct, 23.5);
    assert_eq!(u.rate_limits[0].resets_at, Some(Timestamp(1_796_119_200_000)));
    assert_eq!(u.rate_limits[0].observed_at, Timestamp(5_000));
    assert_eq!(u.rate_limits[0].profile_id, profile);
    assert_eq!(u.rate_limits[1].window, RateWindow::SevenDay);
    assert_eq!(
        u.events.iter().map(|e| e.kind.clone()).collect::<Vec<_>>(),
        vec![EventKind::UsageUpdated, EventKind::RateLimitUpdated]
    );
    assert!(u.events.iter().all(|e| e.source == EventSource::Statusline));

    // Before the first API response: no rate limits, a window can be missing.
    let mut early = body.clone();
    early.as_object_mut().unwrap().remove("rate_limits");
    early.as_object_mut().unwrap().remove("vim");
    let u = map_statusline(&early, &MapContext { session: &sid, ts: Timestamp(5_000), cli_version: None }, &profile);
    assert!(u.rate_limits.is_empty() && u.vim_mode.is_none());
    assert_eq!(u.events.len(), 1);
    let u = map_statusline(
        &serde_json::json!({ "rate_limits": { "seven_day": { "used_percentage": 3 } } }),
        &MapContext { session: &sid, ts: Timestamp(1), cli_version: None },
        &profile,
    );
    assert_eq!(u.rate_limits.len(), 1);
    assert_eq!(u.rate_limits[0].resets_at, None);
}

#[test]
fn auth_status_fixtures_and_identity() {
    let dir = Path::new(r"C:\Users\<user>\AppData\Local\Dardanus\profiles\ab12cd34\claude");
    let text = |name: &str| serde_json::to_string(&load(name)).unwrap();
    let signed_in = parse_auth_status(&text("auth-status-signed-in.json"), Some(0)).unwrap();
    assert_eq!(check_identity(&signed_in, Some(dir)), Ok(()));
    assert_eq!(signed_in.expires_at, Some(Timestamp(1_796_119_200_000)));
    let out = parse_auth_status(&text("auth-status-signed-out.json"), Some(1)).unwrap();
    assert!(check_identity(&out, Some(dir)).is_err());
    let key = parse_auth_status(&text("auth-status-api-key.json"), Some(0)).unwrap();
    assert!(check_identity(&key, Some(dir)).unwrap_err().to_string().contains("api_key"));
}

#[test]
fn decision_events_are_registered_as_http_hooks() {
    for e in DECISION_EVENTS {
        assert!(HTTP_HOOK_EVENTS.contains(e));
    }
}
