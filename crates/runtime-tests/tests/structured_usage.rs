//! End to end against fake-claude: the context's figures come from the turns
//! (no request); an open view's reads are bounded, counted on
//! the fake's stdin; `get_settings` keeps only the effort; `get_usage` goes out on the user's
//! click, and for an account view at most once a minute; the plan's rate limits; the
//! `/context` and `/usage` reports.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{ControlSubtype, ReadGrant, UserAction, ViewOpen};
use monolith_core::{EventKind, SessionHandle};
use serde_json::{Value, json};

/// The control subtypes fake-claude received on stdin, in order.
fn control_subtypes(h: &Harness) -> Vec<String> {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| l["type"] == "control_request")
        .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
        .collect()
}

/// The user messages fake-claude received on stdin.
fn user_lines(h: &Harness) -> usize {
    h.log_events("stdin").into_iter().filter(|l| l["type"] == "user").count()
}

fn count(list: &[String], subtype: &str) -> usize {
    list.iter().filter(|s| *s == subtype).count()
}

/// Past the read-only floor of `get_context_usage` and `get_settings` (1 s,
/// `ControlSubtype::min_interval`); the fake's turns end within milliseconds.
async fn past_the_floor() {
    tokio::time::sleep(std::time::Duration::from_millis(1_100)).await;
}

fn click() -> UserAction {
    UserAction::clicked("profile_limits_check")
}

fn view() -> ViewOpen {
    ViewOpen::visible("session_usage_view")
}

/// The answers of the launch's own reads are in.
async fn launch_settled(rec: &mut Recorder) {
    rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    rec.wait("usage", |e| e.kind == EventKind::ContextUsageReported).await;
    rec.wait("servers", |e| e.kind == EventKind::McpStatusChanged).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_figures_come_from_the_turns_and_the_composer_alone_writes_no_reads() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    launch_settled(&mut rec).await;
    // The launch the user started: its handshake and its reads.
    let launch = control_subtypes(&h);
    let mut kinds = launch.clone();
    kinds.sort();
    assert_eq!(kinds, LAUNCH_REQUESTS);
    // Five turns with only the composer on screen.
    let mut last = 0;
    for n in 1..=5 {
        let from = rec.mark();
        chat.send(text(&format!("hello {n}"))).await.unwrap();
        let done = rec.next_kind(from, EventKind::TurnCompleted).await;
        let tokens = done.payload["contextTokens"].as_u64().unwrap();
        assert!(tokens > 0, "turn {n}: {}", done.payload);
        // The last response's usage.
        let usage = rec.seen.iter().rev().find(|e| e.kind == EventKind::UsageUpdated).expect("usage");
        assert_eq!(usage.payload["contextTokens"].as_u64(), Some(tokens), "the last response's usage");
        assert_eq!(done.payload["contextWindow"], 200_000, "measured against the main model's window");
        last = tokens;
        rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    }
    assert!(last > 0);
    // The stdin-write counter: five messages and no read-only request of any kind.
    assert_eq!(user_lines(&h), 5);
    assert_eq!(control_subtypes(&h), launch, "no get_context_usage or get_settings across five turns");
    assert_eq!(rec.count(&EventKind::ContextUsageReported), 1, "only the launch's");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_open_usage_view_reads_on_open_and_at_most_once_per_turn() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    launch_settled(&mut rec).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let before = control_subtypes(&h);

    // The tab opens: one request of each kind.
    let from = rec.mark();
    assert_eq!(
        chat.view_reads(&view(), false).await.asked,
        vec![ControlSubtype::GetContextUsage, ControlSubtype::GetSettings]
    );
    let report = rec.next_kind(from, EventKind::ContextUsageReported).await;
    rec.wait_from(from, "settings", |e| is_other(e, "settingsReported")).await;
    let after_open = control_subtypes(&h);
    // One of each and nothing else; `view_reads` sends the two at once, in no fixed order.
    let mut written = after_open[before.len()..].to_vec();
    written.sort();
    assert_eq!(written, ["get_context_usage", "get_settings"]);
    // The breakdown, bounded: categories, instruction files with tokens, MCP tools,
    // skills, agents; the display fields and the API usage are dropped.
    let p = &report.payload;
    assert_eq!(p["maxTokens"], 200_000);
    assert_eq!(p["autoCompactThreshold"], 167_000);
    assert!(p["totalTokens"].as_u64().unwrap() > 16_000);
    let categories = p["categories"].as_array().unwrap();
    assert!(categories.iter().any(|c| c["id"] == "messages" && c["kind"] == "used"));
    assert!(categories.iter().any(|c| c["kind"] == "free"));
    let files = p["memoryFiles"].as_array().unwrap();
    assert!(files.iter().any(|f| f["path"].as_str().unwrap().ends_with("CLAUDE.md") && f["tokens"] == 612));
    assert_eq!(p["mcpTools"][0]["serverName"], "issues");
    assert_eq!(p["skills"]["included"], 2);
    assert_eq!(p["skills"]["items"][1]["pluginName"], "issue-kit");
    assert_eq!(p["agents"][0]["agentType"], "reviewer");
    for dropped in ["gridRows", "color", "apiUsage"] {
        assert!(!p.to_string().contains(dropped), "{dropped}");
    }
    // The kinds of the conversation's tokens stay (the Messages page of the panel).
    assert_eq!(p["messageBreakdown"]["toolCallsByType"], json!([]));
    assert!(p["messageBreakdown"]["userMessageTokens"].as_u64().unwrap() > 0);

    // The view stays open and calls again before a turn ends: nothing more is written.
    for _ in 0..3 {
        assert!(chat.view_reads(&view(), false).await.asked.is_empty());
    }
    assert_eq!(control_subtypes(&h), after_open);

    // A turn ends at once: the floor refuses the read without a write and keeps it due.
    let from = rec.mark();
    chat.send(text("quick")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let written = control_subtypes(&h);
    assert!(chat.view_reads(&view(), false).await.asked.is_empty(), "within the floor");
    assert_eq!(control_subtypes(&h), written, "nothing written");
    past_the_floor().await;
    assert_eq!(chat.view_reads(&view(), false).await.asked.len(), 2, "still this turn's one read");
    assert!(chat.view_reads(&view(), false).await.asked.is_empty());

    // A turn ends while it is open: at most one more of each.
    for n in 0..2 {
        let from = rec.mark();
        chat.send(text(&format!("next {n}"))).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
        past_the_floor().await;
        let first = chat.view_reads(&view(), false).await.asked;
        let second = chat.view_reads(&view(), false).await.asked;
        assert_eq!(first.len(), 2, "one of each after the turn");
        assert!(second.is_empty());
    }
    // Two turns with the view closed (no calls), then it opens again: one of each.
    for n in 0..2 {
        let from = rec.mark();
        chat.send(text(&format!("closed {n}"))).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
    }
    past_the_floor().await;
    assert_eq!(chat.view_reads(&view(), false).await.asked.len(), 2);
    assert!(chat.view_reads(&view(), false).await.asked.is_empty());
    let all = control_subtypes(&h);
    let turns = 1 + 1 + 2 + 2;
    assert_eq!(count(&all, "get_context_usage"), 6, "the launch, open, three turns, reopen: {all:?}");
    assert!(count(&all, "get_context_usage") <= 1 + turns, "never more than one per turn");
    // Every one in its `summary` detail: no token-count API calls.
    let details: Vec<Value> = h.log_events("get_context_usage").into_iter().map(|l| l["detail"].clone()).collect();
    assert_eq!(details, vec![json!("summary"); 6]);
    assert_eq!(count(&all, "get_usage"), 0, "never from a view");

    // No process: nothing to read, nothing written.
    let from = rec.mark();
    chat.stop().await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    let stopped = control_subtypes(&h);
    assert!(chat.view_reads(&view(), false).await.asked.is_empty());
    assert_eq!(control_subtypes(&h), stopped);
    // A new process starts its own count: its first view read goes out again.
    let from = rec.mark();
    chat.send(text("again")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    past_the_floor().await;
    assert_eq!(chat.view_reads(&view(), false).await.asked.len(), 2);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_effective_effort_keeps_only_the_applied_effort() {
    // A cap (a model or policy limit): the CLI applies less than the chat asked for.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_EFFORT_CAP", "high")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    chat.apply_settings(Some("max".into()), false).await.unwrap();
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let launch = rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    assert_eq!(
        launch.payload,
        json!({ "effort": "high", "ultracode": false, "ultracodeAvailable": true, "sources": ["account", "chat"] }),
        "capped at high"
    );
    assert_eq!(argv_after(h.chat_starts().last().unwrap(), "--effort").as_deref(), Some("max"));
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    past_the_floor().await;
    let from = rec.mark();
    chat.view_reads(&view(), false).await;
    let read = rec.wait_from(from, "settings", |e| is_other(e, "settingsReported")).await;
    assert_eq!(read.payload, launch.payload, "only `applied.effort` (and Ultracode), and the sources' names");
    // The reply carries env values (effective and per source): none reaches an event.
    rec.drain().await;
    for e in &rec.seen {
        let text = e.payload.to_string();
        assert!(!text.contains("fake-secret-value") && !text.contains("fake-token-value"), "{:?}: {text}", e.kind);
    }
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn plan_usage_is_asked_only_on_the_click_and_limits_come_from_the_stream() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // No process: refused, nothing written.
    let (idle, _idle_rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    let err = idle.plan_usage(ReadGrant::from(&click())).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notRunning"));
    let (chat, mut rec) = h.started_chat(&profile).await;
    // The plan's windows near a limit (`rate_limit_event`, passive).
    let from = rec.mark();
    chat.send(text("show limits")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let limits: Vec<Value> =
        rec.seen[from..].iter().filter(|e| e.kind == EventKind::RateLimitUpdated).map(|e| e.payload.clone()).collect();
    let weekly = limits.iter().find(|l| l["rateLimitType"] == "seven_day" && l["status"] == "allowed_warning").unwrap();
    assert_eq!(weekly["utilization"], 0.91);
    assert!(weekly["resetsAt"].as_i64().unwrap() > 1_700_000_000_000, "milliseconds");
    // The five-hour window's use comes in `unifiedWindows`, in every event.
    assert!(limits.iter().any(|l| l["rateLimitType"] == "five_hour" && l["utilization"] == 0.34));
    let windows: Vec<&str> =
        weekly["windows"].as_array().unwrap().iter().map(|w| w["window"].as_str().unwrap()).collect();
    assert_eq!(windows, ["five_hour", "seven_day"]);
    // Turns and an open view never ask for plan usage.
    chat.view_reads(&view(), false).await;
    assert_eq!(count(&control_subtypes(&h), "get_usage"), 0);
    assert!(h.log_events("get_usage").is_empty());

    // The click: one `get_usage`, its windows only.
    let from = rec.mark();
    let usage = chat.plan_usage(ReadGrant::from(&click())).await.unwrap();
    assert_eq!(count(&control_subtypes(&h), "get_usage"), 1);
    assert_eq!(h.log_events("get_usage")[0]["skip_behaviors"], true);
    assert_eq!(usage["available"], true);
    let windows = usage["windows"].as_array().unwrap();
    assert_eq!(windows[0]["window"], "five_hour");
    assert_eq!(windows[1]["utilization"], 91.0);
    assert_eq!(windows[2]["label"], "Fable");
    let reported = rec.wait_from(from, "planUsageReported", |e| is_other(e, "planUsageReported")).await;
    assert_eq!(reported.payload, usage);
    for dropped in ["subscription", "behaviors", "credits", "session"] {
        assert!(!usage.to_string().contains(dropped), "{dropped}");
    }

    // An account view the user opened: once, then not before a minute has passed; a click is never
    // held back here.
    let accounts = || ViewOpen::visible("profiles_limits_refresh");
    assert!(chat.plan_usage(ReadGrant::from(&accounts())).await.is_ok());
    let soon = chat.plan_usage(ReadGrant::from(&accounts())).await.unwrap_err();
    assert_eq!(error_code(&soon), Some("tooSoon"));
    assert_eq!(count(&control_subtypes(&h), "get_usage"), 2, "nothing was written");
    assert!(chat.plan_usage(ReadGrant::from(&click())).await.is_ok());
    assert_eq!(count(&control_subtypes(&h), "get_usage"), 3);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn typed_context_and_usage_commands_carry_their_reports() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    launch_settled(&mut rec).await;
    let launch = control_subtypes(&h);
    let from = rec.mark();
    chat.send(text("/context")).await.unwrap();
    let answer = rec.next_kind(from, EventKind::AgentText).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(answer.payload["text"].as_str().unwrap().contains("| Category | Tokens |"));
    let report = &answer.payload["contextReport"];
    assert_eq!(report["maxTokens"], 200_000);
    assert!(report["categories"].as_array().unwrap().len() >= 3);
    let from = rec.mark();
    chat.send(text("/usage")).await.unwrap();
    let answer = rec.next_kind(from, EventKind::AgentText).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let limits = answer.payload["usageReport"]["limits"].as_array().unwrap();
    assert_eq!(limits.len(), 3);
    assert_eq!(limits[1]["percent"], 91.0);
    assert_eq!(limits[2]["scope"], "Fable");
    // Typed commands are the user's own messages: Monolith wrote no request for them.
    assert_eq!(control_subtypes(&h), launch);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_context_read_is_reported_and_only_try_again_asks_once_more() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_CONTEXT_USAGE", "refuse")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    // The launch's own read says nothing: no view asked for it.
    rec.wait("servers", |e| e.kind == EventKind::McpStatusChanged).await;
    assert!(!rec.seen.iter().any(|e| is_other(e, "controlRequestRefused")));
    let from = rec.mark();
    let reads = chat.view_reads(&view(), false).await;
    assert_eq!(reads.asked.len(), 2);
    // The view learns which kind Claude Code did not answer, and why.
    let failed: Vec<_> = reads.failed.iter().map(|(s, e)| (*s, error_code(e))).collect();
    assert_eq!(failed, vec![(ControlSubtype::GetContextUsage, Some("controlRequestRefused"))]);
    let refused = rec
        .wait_from(from, "refused", |e| {
            is_other(e, "controlRequestRefused") && e.payload["subtype"] == "get_context_usage"
        })
        .await;
    assert_eq!(refused.payload["reason"], "cliError");
    // The view's own next call waits for a finished turn.
    let next = chat.view_reads(&view(), false).await;
    assert!(next.asked.is_empty() && next.failed.is_empty(), "no retry of its own");
    // The user's Try again reads once more what was not answered, and only that.
    past_the_floor().await;
    let again = chat.view_reads(&view(), true).await;
    assert_eq!(again.asked, vec![ControlSubtype::GetContextUsage]);
    assert_eq!(again.failed.len(), 1);
    let all = control_subtypes(&h);
    assert_eq!(count(&all, "get_context_usage"), 3, "the launch's, the view's and Try again's");
    assert_eq!(count(&all, "get_settings"), 2, "the launch's and the view's");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// "Check" at an account none of whose chats runs: a process of its own
/// in the account's folder asks `get_usage` once and ends; no message is written and nothing of a
/// project runs. Signed out, it is refused before anything starts.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_usage_probe_asks_once_and_ends() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let usage = h.adapter.usage_probe(&click(), &profile).await.unwrap();
    assert_eq!(usage["available"], true);
    assert_eq!(usage["windows"][0]["window"], "five_hour");
    assert_eq!(count(&control_subtypes(&h), "get_usage"), 1);
    assert_eq!(user_lines(&h), 0, "no message, no model call");
    let start = h.chat_starts().pop().unwrap();
    let cwd = start["cwd"].as_str().unwrap().to_lowercase();
    let root = h.paths.profile_root(&profile.id).display().to_string().to_lowercase();
    assert!(cwd.contains(&root), "{cwd} is the account's own folder");
    assert_eq!(h.adapter.locks().running(&profile.id), 0, "it ended");

    let out = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "none"));
    let err = out.usage_probe(&click(), &profile).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notSignedIn"));
    assert_eq!(h.chat_starts().len(), 1, "nothing started");
}

/// The model menu of an account no chat of which reported its catalog: a process of its own in
/// the account's folder answers `initialize` with the catalog and ends; no message is written.
/// Signed out, it is refused before anything starts.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_models_probe_reads_the_catalog_and_ends() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let models = h.adapter.models_probe(&click(), &profile).await.unwrap();
    assert!(models.iter().any(|m| m["value"] == "default"), "{models:?}");
    assert!(models.iter().all(|m| m["supportedEffortLevels"].is_array()), "cleaned as a chat's are");
    assert_eq!(user_lines(&h), 0, "no message, no model call");
    let start = h.chat_starts().pop().unwrap();
    let cwd = start["cwd"].as_str().unwrap().to_lowercase();
    let root = h.paths.profile_root(&profile.id).display().to_string().to_lowercase();
    assert!(cwd.contains(&root), "{cwd} is the account's own folder");
    assert_eq!(h.adapter.locks().running(&profile.id), 0, "it ended");

    let out = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "none"));
    let err = out.models_probe(&click(), &profile).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notSignedIn"));
    assert_eq!(h.chat_starts().len(), 1, "nothing started");
}
