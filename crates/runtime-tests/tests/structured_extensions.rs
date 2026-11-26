//! End to end against fake-claude (docs/design/extensions.md): what a chat loaded (init lists,
//! the `initialize` catalog), the MCP status of a launch and of an open Context view (ADR 0009)
//! counted on the fake's stdin, the MCP clicks (Reconnect, Turn on), the server of a plugin's
//! tool, the stripped server config, and the CLI's own `claude mcp login`. Its own test binary:
//! one test installs a global log subscriber.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::Write;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::{AdapterError, error_code};
use monolith_adapter_claude::mcp_login::McpLoginFolder;
use monolith_adapter_claude::structured::{ChatSession, LAUNCH_MCP_READS, UserAction, ViewOpen};
use monolith_core::{Event, EventKind};
use serde_json::{Value, json};

/// The fake's secret values in the `mixed` and `pending` sets (config env, header, URL and
/// argument values, the connector's URL query, a value in an error text) and its sign-in's
/// authorization code: none may reach an event, a file or a log line.
const SECRETS: &[&str] = &[
    "fake-env-secret-value",
    "fake-arg-secret-value",
    "fake-url-secret-value",
    "fake-header-secret-value",
    "fake-broken-secret-value",
    "fake-proxy-secret",
    "fake-mcp-oauth-code-value",
];

/// The control subtypes fake-claude received on stdin, in order.
fn control_subtypes(h: &Harness) -> Vec<String> {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| l["type"] == "control_request")
        .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
        .collect()
}

fn count(h: &Harness, subtype: &str) -> usize {
    control_subtypes(h).iter().filter(|s| *s == subtype).count()
}

fn view() -> ViewOpen {
    ViewOpen::visible("session_extensions_view")
}

fn click(command: &'static str) -> UserAction {
    UserAction::clicked(command)
}

/// The rows of the latest `mcpStatusChanged` seen.
fn latest_servers(rec: &Recorder) -> Vec<Value> {
    rec.seen
        .iter()
        .rev()
        .find(|e| e.kind == EventKind::McpStatusChanged)
        .map(|e| e.payload["servers"].as_array().unwrap().clone())
        .unwrap_or_default()
}

fn status_of(servers: &[Value], name: &str) -> Option<String> {
    servers.iter().find(|s| s["name"] == name).and_then(|s| s["status"].as_str()).map(str::to_string)
}

/// F12 (V1): three `commands_changed` while the account's skills load are one event with the
/// last list, after `initialize`'s; a list that stayed the same is none.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn commands_that_change_while_skills_load_reach_the_chat_once() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_COMMANDS_CHANGED", "grow")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let has = |e: &monolith_core::Event, name: &str| {
        e.payload["commands"].as_array().unwrap().iter().any(|c| c["name"] == name)
    };
    let grown =
        rec.wait("the grown list", |e| is_other(e, "commandsChanged") && has(e, "anthropic-skills:skill-1")).await;
    assert!(has(&grown, "anthropic-skills:skill-3"), "the last list");
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    rec.drain().await;
    assert_eq!(rec.seen.iter().filter(|e| is_other(e, "commandsChanged")).count(), 2, "initialize's, then one");
    stop_and_check(&h, &chat, &mut rec).await;

    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    tokio::time::sleep(std::time::Duration::from_millis(2600)).await;
    rec.drain().await;
    assert_eq!(rec.seen.iter().filter(|e| is_other(e, "commandsChanged")).count(), 1, "nothing changed");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A started chat that has run one turn (2.1.330's init comes with the first message).
async fn chat_after_a_turn(h: &Harness) -> (ChatSession, Recorder) {
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    (chat, rec)
}

/// The launch's own answer, then the view opens: one more `mcp_status`.
async fn open_view(chat: &ChatSession, rec: &mut Recorder) {
    rec.wait("the launch's servers", |e| e.kind == EventKind::McpStatusChanged).await;
    assert!(chat.mcp_view(&view(), true).await.unwrap().asked);
    rec.drain().await;
}

/// Sleeps until `at` after `t0`.
async fn until(t0: Instant, at: Duration) {
    let now = t0.elapsed();
    if at > now {
        tokio::time::sleep(at - now).await;
    }
}

fn row<'a>(servers: &'a [Value], name: &str) -> &'a Value {
    servers.iter().find(|s| s["name"] == name).unwrap()
}

/// The watch of a launch: a server that starts in 2 s is seen starting in 2 s, and connected since
/// then; nothing is asked any more once none is pending.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_launch_sees_how_long_a_server_takes_to_start() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "2000"))
            .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let connected = |e: &Event| {
        e.kind == EventKind::McpStatusChanged
            && status_of(e.payload["servers"].as_array().unwrap(), "issues").as_deref() == Some("connected")
    };
    let seen = rec.wait("connected", connected).await;
    assert_eq!(seen.payload["trigger"], "launch");
    let started = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap().ts.0;
    let servers = seen.payload["servers"].as_array().unwrap();
    let issues = row(servers, "issues");
    let took = issues["startedInMs"].as_i64().unwrap();
    assert!((1_500..=2_900).contains(&took), "{took}");
    let since = issues["connectedAt"].as_i64().unwrap();
    assert!((since - started - took).abs() < 200, "{since} {started} {took}");
    assert!(row(servers, "docs").get("connectedAt").is_none(), "it asks for a sign-in");
    let reads = count(&h, "mcp_status");
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(count(&h, "mcp_status"), reads, "nothing pending: the watch ended");
    // A view's answer says the same: no new event.
    rec.drain().await;
    let events = rec.count(&EventKind::McpStatusChanged);
    assert!(chat.mcp_view(&view(), true).await.unwrap().asked);
    rec.drain().await;
    assert_eq!(rec.count(&EventKind::McpStatusChanged), events);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// No server pending: one `mcp_status` per launch. One that never connects: at most
/// [`LAUNCH_MCP_READS`], and none after 30 s; the reads neither keep the chat busy nor are its
/// activity.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_launch_watch_is_bounded() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    rec.wait("the servers", |e| e.kind == EventKind::McpStatusChanged).await;
    rec.wait("the usage", |e| e.kind == EventKind::ContextUsageReported).await;
    let mut launch = control_subtypes(&h);
    launch.sort();
    assert_eq!(launch, LAUNCH_REQUESTS);
    stop_and_check(&h, &chat, &mut rec).await;

    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "never"))
            .await;
    let profile = h.signed_in_profile().await;
    let t0 = Instant::now();
    let (chat, mut rec) = h.started_chat(&profile).await;
    until(t0, Duration::from_millis(1_200)).await;
    assert!(count(&h, "mcp_status") >= 2, "the watch runs");
    assert!(chat.may_close(), "its reads do not keep the chat");
    until(t0, Duration::from_millis(31_000)).await;
    let reads = count(&h, "mcp_status");
    assert!((10..=usize::from(LAUNCH_MCP_READS)).contains(&reads), "{reads}");
    until(t0, Duration::from_millis(36_000)).await;
    assert_eq!(count(&h, "mcp_status"), reads, "never after 30 s");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// The watch ends with its process.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_launch_watch_ends_on_a_stop() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "never"))
            .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    rec.wait("the servers", |e| e.kind == EventKind::McpStatusChanged).await;
    stop_and_check(&h, &chat, &mut rec).await;
    let reads = count(&h, "mcp_status");
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(count(&h, "mcp_status"), reads);
}

/// What a failed server says of itself: its exit code, its reason with a safe argument in it, and
/// no secret one.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_failed_server_keeps_its_exit_code_and_its_reason() {
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_MCP_CONNECT_MS", "0").knob("FAKE_CLAUDE_MCP_SETTLE", "failed"),
    )
    .await;
    let config = json!({ "mcpServers": { "design-bridge": {
        "command": "C:\\bin\\bridge.exe", "args": ["--port", "4110", "--token", "fake-arg-secret-value"], "env": {}
    } } });
    std::fs::write(h.project.path.join(".mcp.json"), config.to_string()).unwrap();
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let seen = rec.wait("the servers", |e| e.kind == EventKind::McpStatusChanged).await;
    let bridge = row(seen.payload["servers"].as_array().unwrap(), "design-bridge");
    assert_eq!(bridge["status"], "failed");
    assert_eq!(bridge["failure"]["exitCode"], 1);
    let reason = bridge["failure"]["reason"].as_str().unwrap();
    assert!(reason.starts_with("port 4110 is already in use"), "{reason}");
    assert_eq!(bridge["endpoint"], json!({ "program": "bridge.exe", "argCount": 4 }));
    assert!(!seen.payload.to_string().contains("fake-arg-secret-value"));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_open_view_reads_every_5_s_while_a_server_is_pending() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "never"))
            .await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    let t0 = Instant::now();
    let open = chat.mcp_view(&view(), true).await.unwrap();
    assert!(open.asked);
    let wait = open.next_in_ms.expect("a server is pending: the view may ask again");
    assert!((4_500..=5_000).contains(&wait), "{wait}");
    // An impatient view: it calls every 250 ms for 12 s.
    let mut at = Vec::new();
    while t0.elapsed() < Duration::from_millis(12_000) {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if chat.mcp_view(&view(), false).await.unwrap().asked {
            at.push(t0.elapsed().as_millis());
        }
    }
    assert_eq!(at.len(), 2, "5 s and 10 s: {at:?}");
    assert!(at.iter().zip([5_000, 10_000]).all(|(a, step)| *a >= step && *a < step + 1_500), "{at:?}");
    rec.drain().await;
    assert_eq!(status_of(&latest_servers(&rec), "issues").as_deref(), Some("pending"));
    // Opened again within the floor: refused before a write, the schedule starts over.
    let again = chat.mcp_view(&view(), true).await.unwrap();
    assert_eq!(again.asked, t0.elapsed() > Duration::from_millis(*at.last().unwrap() as u64 + 2_000));
    assert!(again.next_in_ms.is_some());
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Claude Code refuses the view's `mcp_status`: the view gets the reason (its error row and Try
/// again), nothing follows up on it, and the user's Try again asks once more.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_view_read_is_the_views_error() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP_STATUS", "refuse")).await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    let before = count(&h, "mcp_status");
    let e = chat.mcp_view(&view(), true).await.expect_err("refused by Claude Code");
    assert_eq!(error_code(&e), Some("controlRequestRefused"));
    assert_eq!(count(&h, "mcp_status"), before + 1);
    // A follow-up has nothing to follow: no schedule was given.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!chat.mcp_view(&view(), false).await.unwrap().asked);
    assert_eq!(count(&h, "mcp_status"), before + 1);
    // Try again (an open) past the floor: one more request, refused again.
    tokio::time::sleep(Duration::from_millis(2_100)).await;
    assert!(chat.mcp_view(&view(), true).await.is_err());
    assert_eq!(count(&h, "mcp_status"), before + 2);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_closed_panel_writes_no_control_request_across_five_turns() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "0"))
        .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    rec.wait("usage", |e| e.kind == EventKind::ContextUsageReported).await;
    rec.wait("servers", |e| e.kind == EventKind::McpStatusChanged).await;
    let launch = control_subtypes(&h);
    for n in 1..=5 {
        let from = rec.mark();
        chat.send(text(&format!("hello {n}"))).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
        rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    }
    let users = h.log_events("stdin").into_iter().filter(|l| l["type"] == "user").count();
    assert_eq!(users, 5);
    assert_eq!(control_subtypes(&h), launch, "only the launch's");
    assert_eq!(rec.count(&EventKind::McpStatusChanged), 1);
    // Init told the composer what it may show (servers with their sources).
    let init = rec.seen.iter().rev().find(|e| e.kind == EventKind::VendorSessionStarted).unwrap();
    let servers = init.payload["mcpServers"].as_array().unwrap();
    assert!(servers.iter().any(|s| s["name"] == "docs" && s["status"] == "needs-auth" && s["source"] == "user"));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn init_lists_plugin_errors_the_catalog_and_the_bridge() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_EXTENSIONS", "rich")).await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    let init = rec.seen.iter().find(|e| e.kind == EventKind::VendorSessionStarted).unwrap().clone();
    let p = &init.payload;
    assert_eq!(p["pluginErrors"][0]["plugin"], "broken-kit");
    assert!(p["pluginErrors"][0]["message"].as_str().unwrap().contains("hooks.json"));
    let skills: Vec<&str> = p["skills"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    assert!(skills.contains(&"issue-kit:triage-plus") && skills.contains(&"release-notes"), "{skills:?}");
    assert!(p["agents"].as_array().unwrap().iter().any(|a| a == "issue-kit:triager"));
    assert!(p["terminalSlashCommands"].as_array().unwrap().iter().any(|c| c == "login"));
    let plugins = p["loadedPlugins"].as_array().unwrap();
    let issue_kit = plugins.iter().find(|x| x["name"] == "issue-kit").unwrap();
    assert!(issue_kit["own"] == false && issue_kit["path"].is_string());
    assert_eq!((&issue_kit["id"], &issue_kit["marketplace"]), (&json!("issue-kit@market"), &json!("market")));
    // The bridge row: present exactly when the launch passed Monolith's plugin, marked as
    // Monolith's own, without its path (the chat's runtime folder).
    let start = h.chat_starts().last().unwrap().clone();
    let passed = argv_after(&start, "--plugin-dir").is_some();
    let own: Vec<&Value> = plugins.iter().filter(|x| x["own"] == true).collect();
    assert_eq!(own.len(), usize::from(passed), "{plugins:?}");
    for o in own {
        assert_eq!(o["name"], "monolith-bridge");
        assert!(o.get("path").is_none());
    }
    // The initialize catalog: agents and output styles; commands with origins.
    let catalog = rec.seen.iter().find(|e| e.kind == EventKind::SessionCatalogChanged).unwrap();
    let agents = catalog.payload["agents"].as_array().unwrap();
    assert!(agents.iter().any(|a| a["name"] == "issue-kit:triager" && a["model"] == "sonnet"));
    assert!(catalog.payload["availableOutputStyles"].as_array().unwrap().iter().any(|s| s == "issue-kit:Terse"));
    assert!(catalog.payload.get("account").is_none());
    let commands = rec.seen.iter().find(|e| is_other(e, "commandsChanged")).unwrap();
    let origin = |name: &str| {
        commands.payload["commands"].as_array().unwrap().iter().find(|c| c["name"] == name).map(|c| c["origin"].clone())
    };
    assert_eq!(origin("clear"), Some(json!("builtin")));
    assert_eq!(origin("issue-kit:triage"), Some(json!("plugin")));
    assert_eq!(origin("mcp__issues__summarize"), Some(json!("mcpPrompt")));
    assert_eq!(origin("anthropic-skills:pdf"), Some(json!("account")));
    assert_eq!(origin("release-notes"), Some(json!("custom")));
    stop_and_check(&h, &chat, &mut rec).await;
}

/// W3-02c: what the `/` menu and the timeline's source chips read. A plugin's skill and a
/// plugin's agent reach the events with their `<plugin>:` names (the rows split them); init
/// names the terminal-only commands the menu hides; every command of the list has an origin
/// (the menu's groups).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn plugin_skills_and_agents_keep_their_names_and_commands_their_origins() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_EXTENSIONS", "rich")).await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    let from = rec.mark();
    chat.send(text("skill agent")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let skill = rec.seen[from..]
        .iter()
        .find(|e| e.kind == EventKind::ToolCallStarted && e.payload["kind"] == "skill")
        .expect("the Skill call");
    assert_eq!(skill.payload["input"]["skill"], "issue-kit:triage-plus");
    let agent = rec.seen[from..].iter().find(|e| e.kind == EventKind::SubagentStarted).expect("the subagent");
    assert_eq!(agent.payload["agentType"], "issue-kit:triager");
    let init = rec.seen.iter().find(|e| e.kind == EventKind::VendorSessionStarted).unwrap();
    let terminal: Vec<&str> =
        init.payload["terminalSlashCommands"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    assert_eq!(terminal, ["config", "login", "theme", "vim"]);
    let commands = rec.seen.iter().find(|e| is_other(e, "commandsChanged")).unwrap();
    let list = commands.payload["commands"].as_array().unwrap();
    assert_eq!(list.len(), 7, "{list:?}");
    for c in list {
        assert!(
            ["builtin", "custom", "plugin", "account", "mcpPrompt"].contains(&c["origin"].as_str().unwrap()),
            "{c}"
        );
    }
    let clear = list.iter().find(|c| c["name"] == "clear").unwrap();
    assert_eq!(clear["aliases"], json!(["reset", "new"]));
    assert_eq!(clear["builtin"], true);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_plugin_servers_tool_maps_to_its_server() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "mixed")).await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    // Before any mcp_status: from init's server names.
    let from = rec.mark();
    chat.send(text("mcpcall")).await.unwrap();
    let call = rec
        .wait_from(from, "the MCP call", |e| e.kind == EventKind::ToolCallStarted && e.payload["kind"] == "mcp")
        .await;
    assert_eq!(call.payload["name"], "mcp__plugin_issue-kit_tracker__search");
    assert_eq!(call.payload["mcpServer"], "plugin:issue-kit:tracker", "not `plugin_issue-kit_tracker`");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    // After the view read the tool lists: the same server.
    assert!(chat.mcp_view(&view(), true).await.unwrap().asked);
    let from = rec.mark();
    chat.send(text("mcpcall again")).await.unwrap();
    let call = rec
        .wait_from(from, "the MCP call", |e| e.kind == EventKind::ToolCallStarted && e.payload["kind"] == "mcp")
        .await;
    assert_eq!(call.payload["mcpServer"], "plugin:issue-kit:tracker");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn turn_on_and_reconnect_are_clicks_each_followed_by_one_status() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "mixed").knob("FAKE_CLAUDE_MCP_DISABLED", "issues"))
            .await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    open_view(&chat, &mut rec).await;
    assert_eq!(status_of(&latest_servers(&rec), "issues").as_deref(), Some("disabled"));
    let before = control_subtypes(&h);
    let enable = || click("session_mcp_enable");

    // An unknown server, or one that is not off: refused, nothing written.
    for name in ["nope", "docs", ""] {
        let err = chat.mcp_enable(&enable(), name).await.unwrap_err();
        assert_eq!(error_code(&err), Some("unknownServer"), "{name}");
    }
    assert_eq!(control_subtypes(&h), before);

    // Turn on: one mcp_toggle, then one mcp_status.
    let from = rec.mark();
    chat.mcp_enable(&enable(), "issues").await.unwrap();
    let after = control_subtypes(&h);
    assert_eq!(after[before.len()..], ["mcp_toggle", "mcp_status"]);
    let toggled = h.log_events("mcp_toggle");
    assert_eq!((toggled.len(), &toggled[0]["server"], &toggled[0]["enabled"]), (1, &json!("issues"), &json!(true)));
    let changed = rec.next_kind(from, EventKind::McpStatusChanged).await;
    assert_eq!(changed.payload["trigger"], "action");
    let servers = latest_servers(&rec);
    assert_eq!(status_of(&servers, "issues").as_deref(), Some("connected"));
    assert!(row(&servers, "issues")["connectedAt"].is_i64());
    // Reconnect a server that needs a sign-in: it still does (no sign-in yet).
    let n = control_subtypes(&h).len();
    chat.mcp_reconnect(&click("session_mcp_reconnect"), "docs").await.unwrap();
    assert_eq!(control_subtypes(&h)[n..], ["mcp_reconnect", "mcp_status"]);
    rec.drain().await;
    assert_eq!(status_of(&latest_servers(&rec), "docs").as_deref(), Some("needs-auth"));
    assert_eq!(count(&h, "mcp_toggle"), 1);
    stop_and_check(&h, &chat, &mut rec).await;
    // No process: refused, nothing written.
    let n = control_subtypes(&h).len();
    for err in [
        chat.mcp_reconnect(&click("session_mcp_reconnect"), "docs").await.unwrap_err(),
        chat.mcp_enable(&enable(), "issues").await.unwrap_err(),
    ] {
        assert_eq!(error_code(&err), Some("notRunning"));
    }
    assert_eq!(control_subtypes(&h).len(), n);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_plugin_server_under_a_read_only_policy_is_not_turned_on_or_reconnected() {
    let h = Harness::new(
        Options::default()
            .knob("FAKE_CLAUDE_MCP", "mixed")
            .knob("FAKE_CLAUDE_MCP_DISABLED", "plugin:issue-kit:tracker, issues"),
    )
    .await;
    std::fs::write(h.managed_dir().join("managed-settings.json"), r#"{ "strictPluginOnlyCustomization": true }"#)
        .unwrap();
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    open_view(&chat, &mut rec).await;
    let before = control_subtypes(&h);
    let tracker = "plugin:issue-kit:tracker";
    for err in [
        chat.mcp_enable(&click("session_mcp_enable"), tracker).await.unwrap_err(),
        chat.mcp_reconnect(&click("session_mcp_reconnect"), tracker).await.unwrap_err(),
    ] {
        assert_eq!(error_code(&err), Some("policyLocked"));
    }
    assert_eq!(control_subtypes(&h), before, "nothing written");
    // A server the policy does not own still turns on.
    chat.mcp_enable(&click("session_mcp_enable"), "issues").await.unwrap();
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_clis_mcp_login_signs_in_and_a_reconnect_connects() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "mixed").knob("FAKE_CLAUDE_LOGIN_MS", "50")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    open_view(&chat, &mut rec).await;
    assert_eq!(status_of(&latest_servers(&rec), "docs").as_deref(), Some("needs-auth"));

    // A project server's sign-in needs the project's trust (C10).
    let project = McpLoginFolder::Project { folder: h.project.path.clone(), trusted_fingerprint: None };
    assert!(matches!(h.adapter.mcp_login_command(&profile, "docs", &project), Err(AdapterError::TrustRequired)));
    let changed = McpLoginFolder::Project { folder: h.project.path.clone(), trusted_fingerprint: Some("other".into()) };
    assert!(matches!(h.adapter.mcp_login_command(&profile, "docs", &changed), Err(AdapterError::TrustRequired)));
    let trusted = McpLoginFolder::Project { folder: h.project.path.clone(), trusted_fingerprint: Some(h.trusted()) };
    let spec = h.adapter.mcp_login_command(&profile, "docs", &trusted).unwrap();
    assert_eq!(spec.args, ["mcp", "login", "docs"], "no --no-browser, nothing else");
    assert!(matches!(
        h.adapter.mcp_login_command(&profile, "--no-browser", &McpLoginFolder::Profile),
        Err(AdapterError::Invalid(_))
    ));
    assert!(h.log_events("mcp_login").is_empty(), "nothing ran without the user's click");

    // The user-scope server: in the profile's own folder, on pipes without a console.
    let login = h.adapter.mcp_login_process(&profile, "docs", &McpLoginFolder::Profile).unwrap();
    assert_eq!(login.wait(Some(Duration::from_secs(30))), Some(0));
    let ran = h.log_events("mcp_login");
    assert_eq!(ran.len(), 1);
    assert_eq!(ran[0]["name"], "docs");
    assert_eq!(ran[0]["console"], false);
    assert_eq!(ran[0]["no_browser"], false);
    let cwd = ran[0]["cwd"].as_str().unwrap().to_lowercase();
    assert!(cwd.ends_with("\\login"), "the profile's own folder: {cwd}");
    assert!(!cwd.contains(&h.project.path.display().to_string().to_lowercase()));
    // Then the click's reconnect: connected.
    let from = rec.mark();
    chat.mcp_reconnect(&click("session_mcp_sign_in"), "docs").await.unwrap();
    rec.next_kind(from, EventKind::McpStatusChanged).await;
    assert_eq!(status_of(&latest_servers(&rec), "docs").as_deref(), Some("connected"));
    // The CLI's output is dropped: its authorization code is in no file Monolith wrote.
    rec.drain().await;
    let events = serde_json::to_string(&rec.seen.iter().map(|e| e.payload.clone()).collect::<Vec<_>>()).unwrap();
    assert!(!events.contains("fake-mcp-oauth-code-value"));
    assert!(!any_file_contains(&h.paths.root, "fake-mcp-oauth-code-value"), "no output kept");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_failed_mcp_login_signs_nothing_in() {
    let h = Harness::new(
        Options::default()
            .knob("FAKE_CLAUDE_MCP", "mixed")
            .knob("FAKE_CLAUDE_LOGIN_MS", "0")
            .knob("FAKE_CLAUDE_MCP_LOGIN_EXIT", "1"),
    )
    .await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    let profile = h.signed_in_profile().await;
    let login = h.adapter.mcp_login_process(&profile, "docs", &McpLoginFolder::Profile).unwrap();
    assert_eq!(login.wait(Some(Duration::from_secs(30))), Some(1));
    chat.mcp_reconnect(&click("session_mcp_reconnect"), "docs").await.unwrap();
    rec.drain().await;
    assert_eq!(status_of(&latest_servers(&rec), "docs").as_deref(), Some("needs-auth"));
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Whether any file under `dir` contains `needle`.
fn any_file_contains(dir: &std::path::Path, needle: &str) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else { return false };
    entries.flatten().any(|e| {
        let path = e.path();
        if path.is_dir() {
            any_file_contains(&path, needle)
        } else {
            std::fs::read(&path).is_ok_and(|b| String::from_utf8_lossy(&b).contains(needle))
        }
    })
}

static LOGS: Mutex<Vec<u8>> = Mutex::new(Vec::new());

struct Capture;

impl Write for Capture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        LOGS.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// C2: a server's `config` (env, header, URL and argument values) and a value inside its
/// error text reach no event, no file Monolith wrote and no log line, at trace level.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn server_config_values_never_reach_events_files_or_logs() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::new("trace"))
        .with_writer(|| Capture)
        .with_ansi(false)
        .init();
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "mixed").knob("FAKE_CLAUDE_LOGIN_MS", "0")).await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    open_view(&chat, &mut rec).await;
    chat.mcp_reconnect(&click("session_mcp_reconnect"), "issues").await.unwrap();
    chat.mcp_reconnect(&click("session_mcp_reconnect"), "broken").await.unwrap();
    let profile = h.signed_in_profile().await;
    let login = h.adapter.mcp_login_process(&profile, "docs", &McpLoginFolder::Profile).unwrap();
    assert_eq!(login.wait(Some(Duration::from_secs(30))), Some(0));
    let from = rec.mark();
    chat.send(text("mcpcall")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.drain().await;
    // The rows that were kept: names, origins, counts.
    let servers = latest_servers(&rec);
    let broken = servers.iter().find(|s| s["name"] == "broken").unwrap();
    assert!(broken["error"].as_str().unwrap().contains("ENOENT"), "{broken}");
    let docs = servers.iter().find(|s| s["name"] == "docs").unwrap();
    assert_eq!(docs["endpoint"], json!({ "origin": "https://docs.example.invalid" }));
    assert_eq!(docs["headerNames"], json!(["X-Api-Key"]));
    let events: Vec<&Event> = rec.seen.iter().collect();
    let text = serde_json::to_string(&events.iter().map(|e| e.payload.clone()).collect::<Vec<_>>()).unwrap();
    for secret in SECRETS {
        assert!(!text.contains(secret), "{secret} in an event");
        assert!(!any_file_contains(&h.paths.root, secret), "{secret} in a file Monolith wrote");
    }
    stop_and_check(&h, &chat, &mut rec).await;
    let logs = String::from_utf8_lossy(&LOGS.lock().unwrap()).into_owned();
    assert!(logs.contains("mcp status"), "the capture saw Monolith's log");
    for secret in SECRETS {
        assert!(!logs.contains(secret), "{secret} in a log line");
    }
}
