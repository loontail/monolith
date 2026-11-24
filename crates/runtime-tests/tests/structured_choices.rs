//! W3-02b end to end against fake-claude (docs/design/extensions.md "Per-chat choices"):
//! a chat's extension choices reach its generated `--settings` at the next start and, where
//! the CLI documents it, the running process on the user's click. Skills apply on the next
//! turn; a plugin reload the CLI holds is not applied until the user's second click; a
//! plugin is turned on only when the CLI lists it as installed (nothing is fetched); agents,
//! the output style and the account connectors apply through the restart; `permissions` is
//! never sent live; the organization's policy owns plugins and skills under
//! `strictPluginOnlyCustomization`; a settings key the CLI refuses stops the chat through
//! the `settings_not_in_effect` watch.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{ChatSession, ChoiceApplied, ReloadKind, UserAction};
use monolith_core::{Event, EventKind, ExtensionChange, ExtensionChoices, SkillState};
use serde_json::Value;

fn click(command: &'static str) -> UserAction {
    UserAction::clicked(command)
}

/// The control subtypes fake-claude received on stdin, in order.
fn control_subtypes(h: &Harness) -> Vec<String> {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| l["type"] == "control_request")
        .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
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

/// Accept: a skill state applies on the next fake turn (`apply_flag_settings
/// {skillOverrides}` while it runs; the generated settings at the next start).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_skill_state_applies_on_the_next_turn() {
    let h = Harness::new(rich()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let first = turn(&chat, &mut rec, "hello").await;
    assert!(names(&first.payload["skills"]).contains(&"triage".to_string()));

    let from = rec.mark();
    let change = ExtensionChange::Skill { name: "triage".into(), state: Some(SkillState::Off) };
    let done = chat.choose(&click("session_extensions_choose"), change).await.unwrap();
    assert_eq!(done.applied, ChoiceApplied::Now);
    assert_eq!(done.choices.skills.get("triage"), Some(&SkillState::Off));
    assert!(!done.pending, "the process took it");
    let flags = h.log_events("apply_flag_settings");
    assert_eq!(flags.last().unwrap()["keys"], serde_json::json!(["skillOverrides"]));
    let changed = rec.wait_from(from, "choice", |e| other(e, "extensionChoicesChanged")).await;
    assert_eq!(changed.payload["kind"], "skill");
    assert_eq!(changed.payload["applied"], "now");
    assert_eq!(changed.payload["choices"]["skills"]["triage"], "off");

    let next = turn(&chat, &mut rec, "hello again").await;
    let skills = names(&next.payload["skills"]);
    assert!(!skills.contains(&"triage".to_string()), "{skills:?}");
    assert!(skills.contains(&"release-notes".to_string()));
    assert_eq!(chat.extension_choices().skills.len(), 1);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Accept: a held reload shows the dialog (here: the held answer and its impact); the
/// plugin goes only with the user's second click ("Apply now"), and the full map carries
/// `false` for the plugin.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_held_plugin_reload_waits_for_the_users_second_click() {
    let h = Harness::new(rich()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let first = turn(&chat, &mut rec, "hello").await;
    assert!(names(&first.payload["loadedPlugins"]).contains(&"issue-kit".to_string()));

    let change = ExtensionChange::Plugin { id: "issue-kit@market".into(), on: Some(false) };
    let done = chat.choose(&click("session_extensions_choose"), change).await.unwrap();
    assert_eq!(done.applied, ChoiceApplied::Held, "a turn ran: the reload re-reads the conversation");
    let impact = done.cache_impact.expect("the held reload's impact");
    assert_eq!(impact.servers_removed, ["plugin:issue-kit:tracker"]);
    assert!(done.pending, "the process still has the plugin");
    let subtypes = control_subtypes(&h);
    let tail: Vec<&str> = subtypes.iter().rev().take(2).rev().map(String::as_str).collect();
    assert_eq!(tail, ["apply_flag_settings", "reload_plugins"]);
    assert_eq!(h.log_events("apply_flag_settings").last().unwrap()["keys"], serde_json::json!(["enabledPlugins"]));
    let reloads = h.log_events("reload_plugins");
    assert_eq!((reloads[0]["hold"].as_bool(), reloads[0]["held"].as_bool()), (Some(true), Some(true)));

    // Not applied: the next turn still lists it.
    let still = turn(&chat, &mut rec, "and now").await;
    assert!(names(&still.payload["loadedPlugins"]).contains(&"issue-kit".to_string()));

    // "Apply now": the reload without the hold.
    let from = rec.mark();
    let r = chat.reload_extensions(&click("session_extensions_reload"), ReloadKind::Plugins, false).await.unwrap();
    assert!(!r.unwrap().held);
    let reloaded = rec.wait_from(from, "reloaded", |e| other(e, "extensionsReloaded")).await;
    assert_eq!(reloaded.payload["what"], "plugins");
    // The same click reads the servers once: the plugin's server is gone.
    assert_eq!(control_subtypes(&h).last().map(String::as_str), Some("mcp_status"));
    let status = rec.wait_from(from, "status", |e| e.kind == EventKind::McpStatusChanged).await;
    let servers = names(&status.payload["servers"]);
    assert!(!servers.contains(&"plugin:issue-kit:tracker".to_string()), "{servers:?}");
    assert!(!chat.extension_choices_pending());
    let after = turn(&chat, &mut rec, "after the reload").await;
    let plugins = names(&after.payload["loadedPlugins"]);
    assert!(!plugins.contains(&"issue-kit".to_string()), "{plugins:?}");
    assert!(!names(&after.payload["skills"]).iter().any(|s| s.starts_with("issue-kit:")));
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Accept: never `true` for a plugin that is not installed. A plugin turned on is listed by
/// `plugin list --json` first; one the CLI does not have is left out, and the fake never
/// had to fetch anything.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_plugin_is_turned_on_only_when_the_cli_lists_it_installed() {
    let h = Harness::new(rich()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    turn(&chat, &mut rec, "hello").await;
    let lists = h.log_events("plugin_list").len();

    let on = ExtensionChange::Plugin { id: "lint-kit@market".into(), on: Some(true) };
    let done = chat.choose(&click("session_extensions_choose"), on).await.unwrap();
    assert!(done.skipped.is_empty());
    assert_eq!(h.log_events("plugin_list").len(), lists + 1, "the click listed the installs");
    let gone = ExtensionChange::Plugin { id: "gone-kit@market".into(), on: Some(true) };
    let done = chat.choose(&click("session_extensions_choose"), gone).await.unwrap();
    assert_eq!(done.skipped, ["gone-kit@market"]);
    assert_eq!(done.choices.plugins.len(), 2, "the choice is kept; it is just not sent");

    // The next start (the restart): the list again, `true` only for lint-kit.
    let from = rec.mark();
    chat.restart_for_choices(&click("session_extensions_restart")).await.unwrap();
    rec.next_kind(from, EventKind::ProcessStarted).await;
    let settings = launch_settings(h.chat_starts().last().unwrap());
    assert_eq!(settings["enabledPlugins"]["lint-kit@market"], true);
    assert!(settings["enabledPlugins"].get("gone-kit@market").is_none());
    assert_eq!(settings["enabledPlugins"]["monolith-bridge@inline"], true, "the bridge entry with --plugin-dir");
    let warned = rec
        .wait_from(from, "skipped", |e| e.kind == EventKind::Warning && e.payload["code"] == "pluginChoiceSkipped")
        .await;
    assert!(warned.payload["message"].as_str().unwrap().contains("not installed"));
    let after = turn(&chat, &mut rec, "with lint-kit").await;
    assert!(names(&after.payload["loadedPlugins"]).contains(&"lint-kit".to_string()));
    assert!(h.log_events("plugin_fetch").is_empty(), "nothing was ever fetched");
    // The plugins' server definitions (with an env value) never reach an event or the log.
    for line in h.log_lines() {
        assert!(!line.to_string().contains("fake-plugin-secret-7f3a"), "{line}");
    }
    for e in &rec.seen {
        assert!(!e.payload.to_string().contains("fake-plugin-secret-7f3a"), "{e:?}");
    }
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Agents, the output style and the account connectors apply at the next start only:
/// nothing is sent live for them (`permissions` is never sent live), and "Apply now"
/// restarts the chat with the approvals sentence; an MCP server off goes live (W3-02a's
/// route, behind its switch) and into the next start's denylist.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn next_start_choices_apply_through_the_restart() {
    let h = Harness::new(rich()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let first = turn(&chat, &mut rec, "hello").await;
    assert!(names(&first.payload["agents"]).contains(&"reviewer".to_string()));
    let writes = control_subtypes(&h).len();

    let by = click("session_extensions_choose");
    for change in [
        ExtensionChange::Agent { name: "reviewer".into(), off: true },
        ExtensionChange::OutputStyle { style: Some("Explanatory".into()) },
        ExtensionChange::Connectors { off: true },
    ] {
        let done = chat.choose(&by, change).await.unwrap();
        assert_eq!(done.applied, ChoiceApplied::NextStart);
        assert!(done.pending);
    }
    assert_eq!(control_subtypes(&h).len(), writes, "nothing written for next-start choices");
    let done = chat
        .choose(&click("session_mcp_toggle"), ExtensionChange::Server { name: "docs".into(), off: true })
        .await
        .unwrap();
    assert_eq!(done.applied, ChoiceApplied::Now, "MCP_TOGGLE_LIVE: the same click toggles it live");
    assert!(done.mcp.is_some());
    assert_eq!(control_subtypes(&h)[writes..], ["mcp_toggle", "mcp_status"]);
    assert!(!control_subtypes(&h).iter().any(|s| s == "apply_flag_settings"), "no permissions, no style live");

    let from = rec.mark();
    chat.restart_for_choices(&click("session_extensions_restart")).await.unwrap();
    let notice = rec
        .wait_from(from, "notice", |e| e.kind == EventKind::Notification && e.payload["code"] == "extensionsRestart")
        .await;
    assert!(
        notice.payload["message"].as_str().unwrap().contains("Approvals you gave in this chat will be asked again.")
    );
    rec.next_kind(from, EventKind::ProcessExited).await;
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["resumed"], true, "the transparent resume");
    assert!(!chat.extension_choices_pending());

    assert!(h.wait_log("extension_settings", 2).await, "the second process read its settings");
    let settings = launch_settings(h.chat_starts().last().unwrap());
    assert!(settings["permissions"]["deny"].as_array().unwrap().iter().any(|r| r == "Agent(reviewer)"));
    assert_eq!(settings["outputStyle"], "Explanatory");
    assert_eq!(settings["disableClaudeAiConnectors"], true);
    assert_eq!(settings["deniedMcpServers"], serde_json::json!([{ "serverName": "docs" }]));
    for key in settings.as_object().unwrap().keys() {
        assert!(monolith_adapter_claude::plugin::ALLOWED_SETTINGS_KEYS.contains(&key.as_str()), "{key}");
    }
    let logged = h.log_events("extension_settings");
    let last = logged.last().unwrap();
    assert_eq!((last["agents_denied"].as_u64(), last["output_style"].as_bool()), (Some(1), Some(true)));
    assert_eq!((last["connectors_off"].as_bool(), last["denied_servers"].as_u64()), (Some(true), Some(1)));

    let next = turn(&chat, &mut rec, "after the restart").await;
    assert!(!names(&next.payload["agents"]).contains(&"reviewer".to_string()));
    assert_eq!(next.payload["outputStyle"], "Explanatory");
    let servers = names(&next.payload["mcpServers"]);
    assert!(!servers.iter().any(|s| s == "docs" || s.starts_with("claude.ai")), "{servers:?}");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// The restart is refused without a write while the chat is busy.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_restart_waits_for_an_idle_chat() {
    let h = Harness::new(rich().knob("FAKE_CLAUDE_STREAM_DELAY_MS", "40")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow lengthy")).await.unwrap();
    rec.wait_from(from, "busy", |e| state(e, "working")).await;
    let err = chat.restart_for_choices(&click("session_extensions_restart")).await.unwrap_err();
    assert_eq!(error_code(&err), Some("chatBusy"));
    assert_eq!(h.chat_starts().len(), 1, "still the first process");
    monolith_core::SessionHandle::interrupt(&chat).await.unwrap();
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Accept: a plugin locked by a policy fixture has no switch: under a managed
/// `strictPluginOnlyCustomization`, plugin and skill choices are refused without a write.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_organizations_policy_owns_plugins_and_skills() {
    let h = Harness::new(rich()).await;
    std::fs::write(h.managed_dir().join("managed-settings.json"), r#"{ "strictPluginOnlyCustomization": true }"#)
        .unwrap();
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    turn(&chat, &mut rec, "hello").await;
    let writes = control_subtypes(&h).len();
    let by = click("session_extensions_choose");
    for change in [
        ExtensionChange::Plugin { id: "issue-kit@market".into(), on: Some(false) },
        ExtensionChange::Skill { name: "triage".into(), state: Some(SkillState::Off) },
        ExtensionChange::Server { name: "plugin:issue-kit:tracker".into(), off: true },
    ] {
        let err = chat.choose(&by, change).await.unwrap_err();
        assert_eq!(error_code(&err), Some("policyLocked"));
    }
    assert_eq!(control_subtypes(&h).len(), writes, "refused before any write");
    assert!(chat.extension_choices().is_empty());
    // An agent stays the user's to turn off.
    let ok = chat.choose(&by, ExtensionChange::Agent { name: "reviewer".into(), off: true }).await.unwrap();
    assert_eq!(ok.applied, ChoiceApplied::NextStart);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Accept: a bad key stops the chat through the watch. A CLI that does not take one of the
/// chat's keys says its `--settings` is not in effect, and the chat stops with a warning
/// (the retention pin and the deny rules ride in the same file).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_settings_key_the_cli_refuses_stops_the_chat() {
    let h = Harness::new(rich().knob("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "key:skillOverrides")).await;
    let profile = h.signed_in_profile().await;
    let mut start = h.start_request(&profile, h.chat_session(&profile));
    start.permission_mode = None;
    let mut choices = ExtensionChoices::default();
    choices.skills.insert("triage".into(), SkillState::NameOnly);
    let chat = h
        .adapter
        .open_chat(monolith_adapter_claude::structured::ChatRequest {
            start,
            trusted_fingerprint: Some(h.trusted()),
            resume: false,
            ultracode: false,
            add_dirs: vec![],
            bypass_opt_in: false,
            extensions: choices,
        })
        .unwrap();
    let mut rec = Recorder::of(&chat);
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
    assert_eq!(h.log_events("extension_settings")[0]["skills_off"], 0, "the chat's skill state was in the file");
}
