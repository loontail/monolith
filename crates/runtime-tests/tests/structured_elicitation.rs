//! W3-07 end to end against fake-claude: MCP elicitations on the chat's own channel (ADR
//! "Elicitation route"). An `elicitation` control request becomes a card answered only on a
//! click, counted on the fake's stdin; Decline and Cancel; one nothing answers but the user; a
//! URL-mode card
//! opens nothing by itself and closes on `elicitation_complete`; without the plugin's hook
//! (the option off, or the managed policy's `noHookRoute`) a structured chat registers no
//! HTTP hook and passes no `--plugin-dir`; with the hook the bridge route still works.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::time::Duration;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::ChatSession;
use monolith_core::{Event, EventKind, InteractionAnswer, SessionHandle};
use serde_json::{Value, json};

/// The host's control responses fake-claude received on stdin.
fn responses(h: &Harness) -> usize {
    h.log_events("stdin").into_iter().filter(|l| l["type"] == "control_response").count()
}

fn no_hook() -> Options {
    Options { elicitation_hook: Some(false), ..Options::default() }
}

/// The elicitation card the prompt opens.
async fn elicitation_card(chat: &ChatSession, rec: &mut Recorder, prompt: &str) -> Event {
    let from = rec.mark();
    chat.send(text(prompt)).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    assert_eq!(opened.payload["request"]["kind"]["type"], "elicitation");
    opened
}

fn option_ids(opened: &Event) -> Vec<String> {
    opened.payload["request"]["options"].as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap().into()).collect()
}

/// The account's own `disableAllHooks` stays the user's word: the launch does not turn the hooks on
/// again, so there is no bridge hook either. A project's word is overridden.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_account_that_turns_every_hook_off_keeps_them_off() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let project = h.project.path.join(".claude");
    std::fs::create_dir_all(&project).unwrap();
    std::fs::write(project.join("settings.json"), r#"{ "disableAllHooks": true }"#).unwrap();
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert_eq!(launch_settings(&h.chat_starts().pop().unwrap())["disableAllHooks"], false);
    stop_and_check(&h, &chat, &mut rec).await;

    let account = h.adapter.account_config_dir(&profile).unwrap();
    std::fs::write(account.join("settings.json"), r#"{ "disableAllHooks": true }"#).unwrap();
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let start = h.chat_starts().pop().unwrap();
    assert!(launch_settings(&start).get("disableAllHooks").is_none());
    assert_eq!(argv_after(&start, "--plugin-dir"), None);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn without_the_hook_a_structured_chat_registers_no_http_hook_and_passes_no_plugin_dir() {
    let h = Harness::new(no_hook()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = h.chat_starts().pop().unwrap();
    let argv: Vec<&str> = start["argv"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    assert!(!argv.contains(&"--plugin-dir"), "{argv:?}");
    assert!(argv.contains(&"--settings") && argv.contains(&"--permission-prompt-tool"));
    // The settings carry no plugin entry and no hook switch; the runtime folder no plugin.
    let settings = launch_settings(&start);
    assert!(settings.get("enabledPlugins").is_none() && settings.get("disableAllHooks").is_none(), "{settings}");
    assert!(settings.get("hooks").is_none());
    assert!(!h.paths.session_runtime(chat.session_id()).join("plugin").exists());
    // No bridge address or token reaches the CLI, and no plugin-folder watch flag.
    let names: Vec<&str> = start["env_names"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    for name in ["MONOLITH_BRIDGE_PORT", "MONOLITH_BRIDGE_TOKEN", "CLAUDE_CODE_PLUGIN_DIR_WATCH"] {
        assert!(!names.iter().any(|n| n.eq_ignore_ascii_case(name)), "{name} in {names:?}");
    }
    let started = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap();
    assert_eq!(started.payload["elicitationHook"], false);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn with_the_hook_the_plugin_registers_only_the_elicitation_hook() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = h.chat_starts().pop().unwrap();
    let dir = argv_after(&start, "--plugin-dir").expect("the plugin while the hook route is on");
    let hooks: Value = serde_json::from_str(
        &std::fs::read_to_string(std::path::Path::new(&dir).join("hooks").join("hooks.json")).unwrap(),
    )
    .unwrap();
    let events: Vec<&String> = hooks["hooks"].as_object().unwrap().keys().collect();
    assert_eq!(events, ["Elicitation"]);
    let started = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap();
    assert_eq!(started.payload["elicitationHook"], true);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_elicitation_request_becomes_a_card_answered_only_on_a_click() {
    let h = Harness::new(no_hook()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let opened = elicitation_card(&chat, &mut rec, "elicit a color").await;
    let request = &opened.payload["request"];
    assert_eq!(request["payload"]["route"], "elicitation");
    assert_eq!(request["payload"]["mcpServerName"], "fake-mcp");
    assert_eq!(request["payload"]["propertyOrder"], json!(["shade", "color"]), "the server's own field order");
    assert_eq!(request["payload"]["declinedWhenUnanswered"], true);
    assert!(request["expiresAt"].is_null(), "no expiry: only the user answers it");
    assert!(option_ids(&opened).contains(&"accept".to_string()));
    // Nothing answers it on its own: no control response while the card is open.
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(responses(&h), 0, "only the click answers");
    assert!(h.log_events("elicitation_answer").is_empty());

    let from = rec.mark();
    let answer = InteractionAnswer {
        option_id: Some("accept".into()),
        form_values: Some(json!({ "color": "teal", "shade": "dark", "notInTheForm": "x" })),
        ..InteractionAnswer::default()
    };
    chat.answer(request_id(&opened), answer).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(responses(&h), 1, "one answer for one click");
    let a = &h.log_events("elicitation_answer")[0];
    assert_eq!(a["route"], "stdio");
    assert_eq!(a["action"], "accept");
    assert_eq!(a["keys"], json!(["action", "content"]));
    assert_eq!(a["content"], json!({ "color": "teal", "shade": "dark" }), "only the schema's own fields go back");
    // A second click on the answered card writes nothing.
    let again = chat.answer(request_id(&opened), pick("decline")).await.unwrap_err();
    assert_eq!(error_code(&again), Some("notOpen"));
    assert_eq!(responses(&h), 1);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn decline_and_cancel_go_back_as_the_user_chose() {
    let h = Harness::new(no_hook()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;

    let opened = elicitation_card(&chat, &mut rec, "elicit a color").await;
    // Deny and stop is for Claude Code's own requests only.
    let stop = InteractionAnswer { option_id: Some("decline".into()), interrupt: true, ..InteractionAnswer::default() };
    let e = chat.answer(request_id(&opened), stop).await.unwrap_err();
    assert_eq!(error_code(&e), Some("invalidAnswer"));
    let from = rec.mark();
    chat.answer(request_id(&opened), pick("decline")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    let opened = elicitation_card(&chat, &mut rec, "elicit again").await;
    let from = rec.mark();
    chat.answer(request_id(&opened), pick("cancel")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    let opened = elicitation_card(&chat, &mut rec, "elicit once more").await;
    let from = rec.mark();
    // No option (the card's dismissal) cancels, as on the hook route.
    chat.answer(request_id(&opened), InteractionAnswer::default()).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    let actions: Vec<Value> = h.log_events("elicitation_answer").into_iter().map(|a| a["action"].clone()).collect();
    assert_eq!(actions, [json!("decline"), json!("cancel"), json!("cancel")]);
    assert!(h.log_events("elicitation_answer").iter().all(|a| a["content"].is_null()), "no content without accept");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Hard constraint 4: no timer answers an elicitation. The card waits for the user; Stop closes
/// it (the CLI's cancel or the process end), and nothing was written for it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_unanswered_elicitation_waits_for_the_user() {
    let h = Harness::new(no_hook()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let opened = elicitation_card(&chat, &mut rec, "elicit a color").await;
    assert!(opened.payload["request"]["expiresAt"].is_null());
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(chat.open_interactions().len(), 1, "the card waits for the user");
    assert_eq!(responses(&h), 0);
    let from = rec.mark();
    stop_and_check(&h, &chat, &mut rec).await;
    let closed = rec.next_kind(from, EventKind::InteractionClosed).await;
    assert_eq!(closed.payload["requestId"], opened.payload["request"]["id"]);
    assert!(["cancelled", "sessionEnded"].contains(&closed.payload["reason"].as_str().unwrap()), "{}", closed.payload);
    assert!(h.log_events("elicitation_answer").is_empty(), "nothing answered it");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_url_elicitation_is_accepted_only_on_a_click_and_its_completion_is_recorded() {
    let h = Harness::new(no_hook()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let opened = elicitation_card(&chat, &mut rec, "elicit link").await;
    let payload = &opened.payload["request"]["payload"];
    assert_eq!(payload["mode"], "url");
    assert_eq!(payload["url"], "https://tracker.example.com/connect?state=fake-state");
    assert_eq!(payload["displayTitle"], "Connect Fake Tracker");
    assert_eq!(payload["description"], "Opens the tracker's sign-in page");
    let id = payload["elicitationId"].as_str().unwrap().to_string();
    assert!(option_ids(&opened).contains(&"open-url".to_string()));
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(responses(&h), 0);
    let from = rec.mark();
    chat.answer(request_id(&opened), pick("open-url")).await.unwrap();
    let done = rec.wait_from(from, "elicitationCompleted", |e| is_other(e, "elicitationCompleted")).await;
    assert_eq!(done.payload, json!({ "mcpServerName": "fake-mcp", "elicitationId": id }));
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(h.log_events("elicitation_answer")[0]["action"], "accept");
    assert_eq!(responses(&h), 1);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_url_card_closes_on_elicitation_complete_without_an_answer() {
    let h = Harness::new(no_hook().knob("FAKE_CLAUDE_ELICIT_COMPLETE", "early")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let opened = elicitation_card(&chat, &mut rec, "elicit link").await;
    let from = rec.mark();
    let closed = rec.next_kind(from, EventKind::InteractionClosed).await;
    assert_eq!(closed.payload["reason"], "completed");
    assert_eq!(closed.payload["requestId"], opened.payload["request"]["id"]);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(responses(&h), 0, "Monolith chose no answer for the user");
    assert!(chat.open_interactions().is_empty());
    let e = chat.answer(request_id(&opened), pick("open-url")).await.unwrap_err();
    assert_eq!(error_code(&e), Some("notOpen"));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn under_a_managed_hooks_policy_the_chat_uses_the_stdio_route() {
    let h = Harness::new(Options::default()).await;
    std::fs::write(h.managed_dir().join("managed-settings.json"), r#"{ "allowManagedHooksOnly": true }"#).unwrap();
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = h.chat_starts().pop().unwrap();
    assert!(argv_after(&start, "--plugin-dir").is_none(), "the plugin's hook would not run: no plugin");
    let opened = elicitation_card(&chat, &mut rec, "elicit a color").await;
    assert_eq!(opened.payload["request"]["payload"]["route"], "elicitation");
    let from = rec.mark();
    chat.answer(request_id(&opened), pick("decline")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(h.log_events("elicitation_answer")[0]["route"], "stdio");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn with_the_hook_an_elicitation_still_comes_through_the_bridge() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let opened = elicitation_card(&chat, &mut rec, "elicit a color").await;
    assert!(opened.payload["request"]["payload"].get("route").is_none(), "the hook route's card");
    let from = rec.mark();
    let answer = InteractionAnswer {
        option_id: Some("accept".into()),
        form_values: Some(json!({ "color": "teal" })),
        ..InteractionAnswer::default()
    };
    chat.answer(request_id(&opened), answer).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let a = &h.log_events("elicitation_answer")[0];
    assert_eq!((a["route"].as_str(), a["action"].as_str()), (Some("hook"), Some("accept")));
    assert_eq!(responses(&h), 0, "the hook answered; nothing on stdin");
    stop_and_check(&h, &chat, &mut rec).await;
}
