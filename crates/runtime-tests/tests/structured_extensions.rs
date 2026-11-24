//! W3-02a end to end against fake-claude (docs/design/extensions.md): what a chat loaded
//! (init lists, the `initialize` catalog), the MCP status of an open Extensions view
//! (decision D1 (a), ADR 0009) counted on the fake's stdin, the MCP clicks (Turn off,
//! Reconnect), the server of a plugin's tool, the stripped server config, and the CLI's own
//! `claude mcp login`. Its own test binary: one test installs a global log subscriber.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::Write;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use common::chat::*;
use common::*;
use dardanus_adapter_claude::adapter::{AdapterError, error_code};
use dardanus_adapter_claude::mcp_login::McpLoginFolder;
use dardanus_adapter_claude::structured::{ChatSession, UserAction, ViewOpen};
use dardanus_core::{Event, EventKind};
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
    let has = |e: &dardanus_core::Event, name: &str| {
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

/// The view opens: one `mcp_status`, and its answer seen.
async fn open_view(chat: &ChatSession, rec: &mut Recorder) {
    let from = rec.mark();
    assert!(chat.mcp_view(&view(), true).await.asked);
    rec.next_kind(from, EventKind::McpStatusChanged).await;
}

/// Sleeps until `at` after `t0`.
async fn until(t0: Instant, at: Duration) {
    let now = t0.elapsed();
    if at > now {
        tokio::time::sleep(at - now).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn pending_servers_connect_through_bounded_reads_while_the_view_is_open() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "3500"))
            .await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    let before = count(&h, "mcp_status");
    assert_eq!(before, 0, "nothing before a view opened");

    // The view opens: one mcp_status; servers are pending.
    let t0 = Instant::now();
    let from = rec.mark();
    let open = chat.mcp_view(&view(), true).await;
    assert!(open.asked);
    let wait = open.next_in_ms.expect("a server is pending: the view may ask again");
    assert!((1_500..=2_000).contains(&wait), "{wait}");
    rec.next_kind(from, EventKind::McpStatusChanged).await;
    assert_eq!(status_of(&latest_servers(&rec), "issues").as_deref(), Some("pending"));
    // A call before its time writes nothing.
    assert!(!chat.mcp_view(&view(), false).await.asked);
    assert_eq!(count(&h, "mcp_status"), 1);

    // 2 s: still pending.
    until(t0, Duration::from_millis(2_050)).await;
    let second = chat.mcp_view(&view(), false).await;
    assert!(second.asked, "the 2 s step");
    assert!(second.next_in_ms.is_some());
    // 5 s: connected; nothing is pending, so nothing more is asked.
    until(t0, Duration::from_millis(5_050)).await;
    let from = rec.mark();
    let third = chat.mcp_view(&view(), false).await;
    assert!(third.asked, "the 5 s step");
    assert_eq!(third.next_in_ms, None, "nothing pending: no more reads");
    rec.next_kind(from, EventKind::McpStatusChanged).await;
    let servers = latest_servers(&rec);
    assert_eq!(status_of(&servers, "issues").as_deref(), Some("connected"));
    assert_eq!(status_of(&servers, "plugin:issue-kit:tracker").as_deref(), Some("connected"));
    assert_eq!(status_of(&servers, "docs").as_deref(), Some("needs-auth"));
    let issues = servers.iter().find(|s| s["name"] == "issues").unwrap();
    assert_eq!(issues["tools"][0]["qualified"], "mcp__issues__search_issues");
    until(t0, Duration::from_millis(15_100)).await;
    assert!(!chat.mcp_view(&view(), false).await.asked, "the 15 s step is not used: nothing pending");
    assert_eq!(count(&h, "mcp_status"), 3, "open, 2 s, 5 s");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_server_that_stays_pending_is_asked_at_most_four_times_and_never_after_20_s() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "never"))
            .await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    let t0 = Instant::now();
    assert!(chat.mcp_view(&view(), true).await.asked);
    // An impatient view: it calls every 250 ms for 21 s.
    let mut asked = 1;
    let mut at = Vec::new();
    while t0.elapsed() < Duration::from_millis(21_000) {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if chat.mcp_view(&view(), false).await.asked {
            asked += 1;
            at.push(t0.elapsed().as_millis());
        }
    }
    assert_eq!(asked, 4, "open, 2, 5 and 15 s: {at:?}");
    assert_eq!(count(&h, "mcp_status"), 4);
    rec.drain().await;
    assert!(at.iter().zip([2_000, 5_000, 15_000]).all(|(a, step)| *a >= step && *a < step + 1_500), "{at:?}");
    // Every row is still pending; the window is closed.
    assert_eq!(status_of(&latest_servers(&rec), "issues").as_deref(), Some("pending"));
    assert_eq!(chat.mcp_view(&view(), false).await.next_in_ms, None);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_composer_alone_writes_no_mcp_status_across_five_turns() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "0"))
        .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    let launch = control_subtypes(&h);
    assert_eq!(launch, vec!["initialize", "get_settings"]);
    for n in 1..=5 {
        let from = rec.mark();
        chat.send(text(&format!("hello {n}"))).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
        rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    }
    // The stdin-write counter: five messages and no mcp_status (the composer's Extensions
    // chip reads what init reported).
    let users = h.log_events("stdin").into_iter().filter(|l| l["type"] == "user").count();
    assert_eq!(users, 5);
    assert_eq!(control_subtypes(&h), launch, "no mcp_status, toggle or reconnect across five turns");
    assert!(h.log_events("mcp_status").is_empty());
    assert_eq!(rec.count(&EventKind::McpStatusChanged), 0);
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
    assert!(plugins.iter().any(|x| x["name"] == "issue-kit" && x["own"] == false && x["path"].is_string()));
    // The bridge row: present exactly when the launch passed Dardanus's plugin, marked as
    // Dardanus's own, without its path (the chat's runtime folder).
    let start = h.chat_starts().last().unwrap().clone();
    let passed = argv_after(&start, "--plugin-dir").is_some();
    let own: Vec<&Value> = plugins.iter().filter(|x| x["own"] == true).collect();
    assert_eq!(own.len(), usize::from(passed), "{plugins:?}");
    for o in own {
        assert_eq!(o["name"], "dardanus-bridge");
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
    assert!(chat.mcp_view(&view(), true).await.asked);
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
async fn turn_off_and_reconnect_are_clicks_each_followed_by_one_status() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "mixed")).await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    open_view(&chat, &mut rec).await;
    let before = control_subtypes(&h);

    // An unknown server: refused, nothing written.
    let err = chat.mcp_toggle(&click("session_mcp_toggle"), "nope", false).await.unwrap_err();
    assert_eq!(error_code(&err), Some("unknownServer"));
    assert_eq!(control_subtypes(&h), before);

    // Turn off: one mcp_toggle, then one mcp_status; the server reads disabled.
    let from = rec.mark();
    chat.mcp_toggle(&click("session_mcp_toggle"), "issues", false).await.unwrap();
    let after = control_subtypes(&h);
    assert_eq!(after[before.len()..], ["mcp_toggle", "mcp_status"]);
    let toggled = h.log_events("mcp_toggle");
    assert_eq!((toggled.len(), &toggled[0]["server"], &toggled[0]["enabled"]), (1, &json!("issues"), &json!(false)));
    let changed = rec.next_kind(from, EventKind::McpStatusChanged).await;
    assert_eq!(changed.payload["trigger"], "action");
    assert_eq!(status_of(&latest_servers(&rec), "issues").as_deref(), Some("disabled"));
    // Turn on again.
    chat.mcp_toggle(&click("session_mcp_toggle"), "issues", true).await.unwrap();
    rec.drain().await;
    assert_eq!(status_of(&latest_servers(&rec), "issues").as_deref(), Some("connected"));
    // Reconnect a server that needs a sign-in: it still does (no sign-in yet).
    let n = control_subtypes(&h).len();
    chat.mcp_reconnect(&click("session_mcp_reconnect"), "docs").await.unwrap();
    assert_eq!(control_subtypes(&h)[n..], ["mcp_reconnect", "mcp_status"]);
    rec.drain().await;
    assert_eq!(status_of(&latest_servers(&rec), "docs").as_deref(), Some("needs-auth"));
    assert_eq!(count(&h, "mcp_toggle"), 2);
    stop_and_check(&h, &chat, &mut rec).await;
    // No process: refused, nothing written.
    let n = control_subtypes(&h).len();
    let err = chat.mcp_reconnect(&click("session_mcp_reconnect"), "docs").await.unwrap_err();
    assert_eq!(error_code(&err), Some("notRunning"));
    assert_eq!(control_subtypes(&h).len(), n);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_plugin_server_under_a_read_only_policy_has_no_turn_off() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "mixed")).await;
    std::fs::write(h.managed_dir().join("managed-settings.json"), r#"{ "strictPluginOnlyCustomization": true }"#)
        .unwrap();
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    assert!(chat.mcp_view(&view(), true).await.asked);
    let before = control_subtypes(&h);
    let err = chat.mcp_toggle(&click("session_mcp_toggle"), "plugin:issue-kit:tracker", false).await.unwrap_err();
    assert_eq!(error_code(&err), Some("policyLocked"));
    assert_eq!(control_subtypes(&h), before, "nothing written");
    // A server the policy does not own still turns off.
    chat.mcp_toggle(&click("session_mcp_toggle"), "issues", false).await.unwrap();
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
    // The CLI's output is dropped: its authorization code is in no file Dardanus wrote.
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
/// error text reach no event, no file Dardanus wrote and no log line, at trace level.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn server_config_values_never_reach_events_files_or_logs() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::new("trace"))
        .with_writer(|| Capture)
        .with_ansi(false)
        .init();
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "mixed").knob("FAKE_CLAUDE_LOGIN_MS", "0")).await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    assert!(chat.mcp_view(&view(), true).await.asked);
    chat.mcp_toggle(&click("session_mcp_toggle"), "issues", false).await.unwrap();
    chat.mcp_toggle(&click("session_mcp_toggle"), "issues", true).await.unwrap();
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
        assert!(!any_file_contains(&h.paths.root, secret), "{secret} in a file Dardanus wrote");
    }
    stop_and_check(&h, &chat, &mut rec).await;
    let logs = String::from_utf8_lossy(&LOGS.lock().unwrap()).into_owned();
    assert!(logs.contains("mcp status"), "the capture saw Dardanus's log");
    for secret in SECRETS {
        assert!(!logs.contains(secret), "{secret} in a log line");
    }
}
