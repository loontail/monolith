//! Per-chat choices end to end against fake-claude: what the user
//! turned off for one chat reaches its generated `--settings` at the next start. Servers and
//! plugins apply with one restart at the user's next message; a skill also on the next turn of
//! the running process. A busy chat is never restarted, and neither is one without a message.
//! The same restart follows a change of the account's servers and plugins by Monolith. The
//! organization's policy owns plugins and skills under `strictPluginOnlyCustomization`; a settings
//! key the CLI refuses stops the chat through the `settings_not_in_effect` watch.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{ChatRequest, ChatSession, UserAction};
use monolith_core::{Event, EventKind, ExtensionChange, ExtensionChoices, Profile};
use serde_json::{Value, json};

fn click() -> UserAction {
    UserAction::clicked("session_extensions_choose")
}

fn server(name: &str, off: bool) -> ExtensionChange {
    ExtensionChange::Server { name: name.into(), off }
}

fn plugin(id: &str, off: bool) -> ExtensionChange {
    ExtensionChange::Plugin { id: id.into(), off }
}

fn skill(name: &str, off: bool) -> ExtensionChange {
    ExtensionChange::Skill { name: name.into(), off }
}

/// The control subtypes fake-claude received on stdin, in order, without the launch's own reads.
fn control_subtypes(h: &Harness) -> Vec<String> {
    let launch = ["initialize", "get_settings", "get_context_usage", "mcp_status"];
    h.log_events("stdin")
        .into_iter()
        .filter(|l| l["type"] == "control_request")
        .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
        .filter(|s| !launch.contains(&s.as_str()))
        .collect()
}

fn names(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str().map(str::to_string).or_else(|| x["name"].as_str().map(str::to_string)))
        .collect()
}

/// The next init seen from `from` on (`vendorSessionStarted`, or `sessionInfo` for a later
/// init of the same conversation).
async fn init_after(rec: &mut Recorder, from: usize) -> Event {
    rec.wait_from(from, "init", |e| {
        matches!(e.kind, EventKind::VendorSessionStarted | EventKind::SessionInfo) && e.payload.get("skills").is_some()
    })
    .await
}

/// One turn; returns that turn's init.
async fn turn(chat: &ChatSession, rec: &mut Recorder, prompt: &str) -> Event {
    let from = rec.mark();
    chat.send(text(prompt)).await.unwrap();
    let init = init_after(rec, from).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    init
}

fn rich() -> Options {
    Options::default().knob("FAKE_CLAUDE_EXTENSIONS", "rich").knob("FAKE_CLAUDE_MCP", "mixed")
}

fn other(e: &Event, name: &str) -> bool {
    e.kind == EventKind::Other(name.into())
}

/// The restart notices seen from `from` on.
fn restarts(rec: &Recorder, from: usize) -> Vec<Event> {
    let notice = |e: &&Event| e.kind == EventKind::Notification && e.payload["code"] == "toolsRestart";
    rec.seen[from..].iter().filter(notice).cloned().collect()
}

fn open(h: &Harness, profile: &Profile, extensions: ExtensionChoices) -> (ChatSession, Recorder) {
    let mut start = h.start_request(profile, h.chat_session(profile));
    start.permission_mode = None;
    let chat = h
        .adapter
        .open_chat(ChatRequest {
            start,
            trusted_fingerprint: Some(h.trusted()),
            resume: false,
            ultracode: false,
            add_dirs: vec![],
            bypass_opt_in: false,
            extensions,
            probe: false,
        })
        .unwrap();
    let rec = Recorder::of(&chat);
    (chat, rec)
}

/// A skill off applies on the next turn (`apply_flag_settings {skillOverrides}` while the chat
/// runs; the generated settings at the next start).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_skill_off_applies_on_the_next_turn() {
    let h = Harness::new(rich()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let first = turn(&chat, &mut rec, "hello").await;
    assert!(names(&first.payload["skills"]).contains(&"triage".to_string()));

    let from = rec.mark();
    let done = chat.choose(&click(), skill("triage", true)).await.unwrap();
    assert!(done.choices.skills_off.contains("triage"));
    assert!(!done.pending, "the process took it");
    let flags = h.log_events("apply_flag_settings");
    assert_eq!(flags.last().unwrap()["keys"], json!(["skillOverrides"]));
    let changed = rec.wait_from(from, "choice", |e| other(e, "extensionChoicesChanged")).await;
    assert_eq!((changed.payload["kind"].as_str(), changed.payload["off"].as_bool()), (Some("skill"), Some(true)));
    assert_eq!(changed.payload["choices"]["skillsOff"], json!(["triage"]));

    let from = rec.mark();
    let next = turn(&chat, &mut rec, "hello again").await;
    let skills = names(&next.payload["skills"]);
    assert!(!skills.contains(&"triage".to_string()), "{skills:?}");
    assert!(skills.contains(&"release-notes".to_string()));
    assert!(restarts(&rec, from).is_empty(), "nothing to restart for");
    // On again.
    let done = chat.choose(&click(), skill("triage", false)).await.unwrap();
    assert!(done.choices.is_empty() && !done.pending);
    let back = turn(&chat, &mut rec, "and back").await;
    assert!(names(&back.payload["skills"]).contains(&"triage".to_string()));
    stop_and_check(&h, &chat, &mut rec).await;
}

/// "Turn off here" for a server and a plugin: nothing is written for it, one restart at the next
/// message, and the resumed process is without them; "Turn on here" the same way back.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn servers_and_plugins_apply_with_one_restart_at_the_next_message() {
    let h = Harness::new(rich()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let first = turn(&chat, &mut rec, "hello").await;
    assert!(names(&first.payload["mcpServers"]).contains(&"docs".to_string()));
    assert!(names(&first.payload["loadedPlugins"]).contains(&"issue-kit".to_string()));
    let writes = control_subtypes(&h);

    let from = rec.mark();
    for change in [server("docs", true), server("issues", true), plugin("issue-kit@market", true)] {
        let done = chat.choose(&click(), change).await.unwrap();
        assert!(done.pending, "the process still has it");
    }
    rec.drain().await;
    assert_eq!(control_subtypes(&h), writes, "nothing is written for it");
    assert_eq!(h.chat_starts().len(), 1, "and nothing restarts by itself");

    let after = turn(&chat, &mut rec, "go on").await;
    let notices = restarts(&rec, from);
    assert_eq!(notices.len(), 1, "one notice");
    assert_eq!(
        notices[0].payload["message"],
        "Claude Code restarts with the changed tools. Approvals you gave in this chat will be asked again."
    );
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["resumed"], true);
    assert_eq!(h.chat_starts().len(), 2);
    assert!(!chat.extension_choices_pending());
    let settings = launch_settings(h.chat_starts().last().unwrap());
    assert_eq!(settings["deniedMcpServers"], json!([{ "serverName": "docs" }, { "serverName": "issues" }]));
    assert_eq!(settings["disabledMcpjsonServers"], json!(["issues"]), "a project's server is named there too");
    assert_eq!(settings["enabledPlugins"], json!({ "issue-kit@market": false, "monolith-bridge@inline": true }));
    let servers = names(&after.payload["mcpServers"]);
    assert!(!servers.iter().any(|s| s == "docs" || s == "issues" || s.starts_with("plugin:")), "{servers:?}");
    assert!(!names(&after.payload["loadedPlugins"]).contains(&"issue-kit".to_string()));

    // The message after it restarts nothing.
    let from = rec.mark();
    turn(&chat, &mut rec, "once more").await;
    assert!(restarts(&rec, from).is_empty());
    assert_eq!(h.chat_starts().len(), 2);

    // On again: the same way back.
    let from = rec.mark();
    chat.choose(&click(), server("docs", false)).await.unwrap();
    let back = turn(&chat, &mut rec, "with docs").await;
    assert_eq!(restarts(&rec, from).len(), 1);
    assert!(names(&back.payload["mcpServers"]).contains(&"docs".to_string()));
    // Off and on before the message: nothing differs, nothing restarts.
    let from = rec.mark();
    chat.choose(&click(), server("docs", true)).await.unwrap();
    assert!(!chat.choose(&click(), server("docs", false)).await.unwrap().pending);
    turn(&chat, &mut rec, "as before").await;
    assert!(restarts(&rec, from).is_empty());
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A choice of a chat that is not running is written by its next start, and a stored one survives
/// the app: the chat opened with it starts without the server.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_choice_belongs_to_the_chat_and_survives() {
    let h = Harness::new(rich()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = open(&h, &profile, ExtensionChoices::default());
    let done = chat.choose(&click(), server("docs", true)).await.unwrap();
    assert!(!done.pending, "no process to lack it");
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let settings = launch_settings(&h.chat_starts()[0]);
    assert_eq!(settings["deniedMcpServers"], json!([{ "serverName": "docs" }]));
    stop_and_check(&h, &chat, &mut rec).await;

    let stored: ExtensionChoices = serde_json::from_value(serde_json::to_value(&done.choices).unwrap()).unwrap();
    let (again, mut rec) = open(&h, &profile, stored);
    again.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let settings = launch_settings(h.chat_starts().last().unwrap());
    assert_eq!(settings["deniedMcpServers"], json!([{ "serverName": "docs" }]));
    stop_and_check(&h, &again, &mut rec).await;
    // Another chat of the account has it.
    let (other, mut rec) = open(&h, &profile, ExtensionChoices::default());
    other.launch().await.unwrap();
    chat_idle(&mut rec).await;
    assert!(launch_settings(h.chat_starts().last().unwrap()).get("deniedMcpServers").is_none());
    stop_and_check(&h, &other, &mut rec).await;
}

/// A busy process takes the message; the restart waits for a later one.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_busy_chat_is_not_restarted() {
    let h = Harness::new(rich().knob("FAKE_CLAUDE_STREAM_DELAY_MS", "40")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow lengthy")).await.unwrap();
    rec.wait_from(from, "busy", |e| state(e, "working")).await;
    assert!(chat.choose(&click(), server("docs", true)).await.unwrap().pending);
    chat.send(text("queued meanwhile")).await.unwrap();
    assert_eq!(h.chat_starts().len(), 1, "still the first process");
    monolith_core::SessionHandle::interrupt(&chat).await.unwrap();
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    // The restart waits until nothing in the process may be lost, the CLI's own idle state
    // included, which may come just after the chat's.
    let deadline = std::time::Instant::now() + TIMEOUT;
    while !chat.may_close() {
        assert!(std::time::Instant::now() < deadline, "{:?}", chat.close_facts());
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(restarts(&rec, from).is_empty());
    assert!(chat.extension_choices_pending());
    turn(&chat, &mut rec, "now").await;
    assert_eq!(restarts(&rec, from).len(), 1);
    assert_eq!(h.chat_starts().len(), 2);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Monolith changed the account's servers or plugins: each idle chat of that account restarts at
/// its next message, once.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_change_of_the_accounts_tools_restarts_its_chats_at_the_next_message() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    turn(&chat, &mut rec, "hello").await;
    let from = rec.mark();
    h.adapter.tools_changed(&monolith_core::ProfileId::new("another1"));
    turn(&chat, &mut rec, "not mine").await;
    assert!(restarts(&rec, from).is_empty(), "another account's");
    h.adapter.tools_changed(&profile.id);
    assert_eq!(h.chat_starts().len(), 1);
    turn(&chat, &mut rec, "mine").await;
    turn(&chat, &mut rec, "and on").await;
    assert_eq!(restarts(&rec, from).len(), 1);
    assert_eq!(h.chat_starts().len(), 2);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// The click on a failed plugin's Reload: one `reload_plugins`, the servers read once after it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn reload_is_one_click() {
    let h = Harness::new(rich()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    turn(&chat, &mut rec, "hello").await;
    let from = rec.mark();
    let reads = h.log_events("mcp_status").len();
    chat.reload_plugins(&UserAction::clicked("session_extensions_reload")).await.unwrap();
    let reloaded = rec.wait_from(from, "reloaded", |e| other(e, "pluginsReloaded")).await;
    assert_eq!(reloaded.payload["errorCount"], 1);
    let plugins = names(&reloaded.payload["loadedPlugins"]);
    assert!(plugins.contains(&"issue-kit".to_string()) && !plugins.contains(&"broken-kit".to_string()), "{plugins:?}");
    let reloads = h.log_events("reload_plugins");
    assert_eq!((reloads.len(), reloads[0]["hold"].as_bool()), (1, Some(false)), "nothing is held");
    assert_eq!(h.log_events("mcp_status").len(), reads + 1);
    stop_and_check(&h, &chat, &mut rec).await;
    let err = chat.reload_plugins(&UserAction::clicked("session_extensions_reload")).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notRunning"));
}

/// Under a managed `strictPluginOnlyCustomization`, plugin and skill choices are refused without
/// a write.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_organizations_policy_owns_plugins_and_skills() {
    let h = Harness::new(rich()).await;
    std::fs::write(h.managed_dir().join("managed-settings.json"), r#"{ "strictPluginOnlyCustomization": true }"#)
        .unwrap();
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    turn(&chat, &mut rec, "hello").await;
    let writes = control_subtypes(&h).len();
    for change in [plugin("issue-kit@market", true), skill("triage", true), server("plugin:issue-kit:tracker", true)] {
        let err = chat.choose(&click(), change).await.unwrap_err();
        assert_eq!(error_code(&err), Some("policyLocked"));
    }
    assert_eq!(control_subtypes(&h).len(), writes, "refused before any write");
    assert!(chat.extension_choices().is_empty());
    // A server of the user's stays the user's to turn off.
    assert!(chat.choose(&click(), server("docs", true)).await.unwrap().pending);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A CLI that does not take one of the chat's keys says its `--settings` is not in effect, and the
/// chat stops with a warning (the retention pin and the deny rules ride in the same file).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_settings_key_the_cli_refuses_stops_the_chat() {
    let h = Harness::new(rich().knob("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "key:skillOverrides")).await;
    let profile = h.signed_in_profile().await;
    let mut choices = ExtensionChoices::default();
    choices.skills_off.insert("triage".into());
    let (chat, mut rec) = open(&h, &profile, choices);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let from = rec.mark();
    let _ = chat.send(text("hello")).await;
    let warning = rec
        .wait_from(from, "watch", |e| e.kind == EventKind::Warning && e.payload["code"] == "settingsNotInEffect")
        .await;
    assert!(warning.payload["message"].as_str().unwrap().contains("was stopped"));
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["refused"], "settingsNotInEffect");
    assert_eq!(h.log_events("settings_not_in_effect").len(), 1);
    assert_eq!(h.log_events("extension_settings")[0]["skills_off"], 1, "the chat's choice was in the file");
}
