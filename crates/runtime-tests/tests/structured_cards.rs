//! Chats on the structured transport end to end: the stdio permission host (allow, deny,
//! expiry, the scope picker, AskUserQuestion, ExitPlanMode) and elicitations.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::time::Duration;

use common::chat::*;
use common::*;
use dardanus_core::{EventKind, InteractionAnswer, SendOutcome, SessionHandle};
use serde_json::json;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn permission_cards_allow_deny_and_expire_into_a_denial() {
    let h =
        Harness::new(Options { chat_decision_timeout: Some(Duration::from_millis(1500)), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;

    // Allow once: the call runs with its input.
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let req = &opened.payload["request"];
    assert_eq!(req["kind"]["type"], "permission");
    assert_eq!(req["payload"]["route"], "canUseTool");
    assert_eq!(req["payload"]["deniedWhenUnanswered"], true);
    let ids: Vec<&str> = req["options"].as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap()).collect();
    // The fake suggests one rule for localSettings and for session: one option, both in its picker.
    assert!(ids.contains(&"allow-once") && ids.contains(&"deny") && ids.len() == 3, "{ids:?}");
    assert_eq!(req["options"][1]["scopes"], json!(["localSettings", "session", "projectSettings", "userSettings"]));
    rec.wait_from(from, "needsYou", |e| state(e, "needsYou")).await;
    assert_eq!(chat.open_interactions().len(), 1);
    // Text sent while the card is open is queued by the CLI.
    assert_eq!(chat.send(text("and then")).await.unwrap(), SendOutcome::Queued);
    let id = request_id(&opened);
    chat.answer(id.clone(), pick("allow-once")).await.unwrap();
    assert!(chat.answer(id, pick("allow-once")).await.is_err(), "a card is answerable once");
    rec.next_kind(from, EventKind::ToolCallFinished).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let answers = h.log_events("permission_answer");
    assert_eq!(answers[0]["behavior"], "allow");
    assert_eq!(answers[0]["has_updated_input"], true);
    chat_idle(&mut rec).await;

    // "Always" sends the offered suggestion back.
    let from = rec.mark();
    chat.send(text("perm again")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.answer(request_id(&opened), pick("always-0")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(h.log_events("permission_answer")[1]["updated_permissions"], 1);

    // Deny with a message: the call fails, the turn goes on.
    let from = rec.mark();
    chat.send(text("perm once more")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let deny = InteractionAnswer {
        option_id: Some("deny".into()),
        form_values: None,
        message: Some("not now".into()),
        destination: None,
    };
    chat.answer(request_id(&opened), deny).await.unwrap();
    let failed = rec.next_kind(from, EventKind::ToolCallFailed).await;
    assert_eq!(failed.payload["error"], "not now");
    rec.next_kind(from, EventKind::TurnCompleted).await;

    // optionId null denies (structured mode has no "answer in terminal").
    let from = rec.mark();
    chat.send(text("perm via null")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.answer(request_id(&opened), InteractionAnswer::hand_back()).await.unwrap();
    rec.next_kind(from, EventKind::ToolCallFailed).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;

    // No answer in time: the card closes and the call is denied.
    let from = rec.mark();
    chat.send(text("perm and wait")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    assert!(opened.payload["request"]["expiresAt"].is_number());
    let closed = rec.next_kind(from, EventKind::InteractionClosed).await;
    assert_eq!(closed.payload["reason"], "expired");
    rec.next_kind(from, EventKind::ToolCallFailed).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let answers = h.log_events("permission_answer");
    assert_eq!(answers.iter().filter(|a| a["behavior"] == "deny").count(), 3);
    assert_eq!(answers.iter().filter(|a| a["behavior"] == "allow").count(), 2, "nothing approved by the app");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ask_user_question_answers_reach_the_cli() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("ask me")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let req = &opened.payload["request"];
    assert_eq!(req["kind"]["type"], "question");
    assert_eq!(req["form"]["properties"]["q0"]["enum"], json!(["Blue", "Red"]));
    let answer = InteractionAnswer {
        option_id: Some("submit".into()),
        form_values: Some(json!({ "q0": "Red" })),
        message: None,
        destination: None,
    };
    chat.answer(request_id(&opened), answer).await.unwrap();
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["lastAssistantMessage"].as_str().unwrap().contains("You chose Red"));
    let a = &h.log_events("permission_answer")[0];
    assert_eq!(a["tool"], "AskUserQuestion");
    assert_eq!(a["answers"], json!({ "Which color should the button be?": "Red" }));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn exit_plan_mode_approves_with_accept_edits_or_keeps_planning() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, Some("plan"), Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    assert_eq!(
        h.chat_starts()[0]["argv"].as_array().unwrap().windows(2).filter(|w| w[0] == "--permission-mode").count(),
        1
    );

    // Keep planning with feedback: denied, the mode stays.
    let from = rec.mark();
    chat.send(text("plan it")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let req = &opened.payload["request"];
    assert_eq!(req["kind"]["type"], "planApproval");
    let ids: Vec<&str> = req["options"].as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap()).collect();
    assert_eq!(ids, vec!["approve", "approve-mode-0", "keep-planning"]);
    let keep = InteractionAnswer {
        option_id: Some("keep-planning".into()),
        form_values: None,
        message: Some("add tests first".into()),
        destination: None,
    };
    chat.answer(request_id(&opened), keep).await.unwrap();
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["lastAssistantMessage"].as_str().unwrap().contains("add tests first"));
    assert_eq!(chat.permission_mode(), "plan");

    // Approve and accept edits: the CLI switches the mode; the next launch passes it.
    let from = rec.mark();
    chat.send(text("plan again")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.answer(request_id(&opened), pick("approve-mode-0")).await.unwrap();
    let changed = rec.wait_from(from, "mode change", |e| is_other(e, "permissionModeChanged")).await;
    assert_eq!(changed.payload["permissionMode"], "acceptEdits");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(chat.permission_mode(), "acceptEdits");
    let a = h.log_events("permission_answer");
    assert_eq!(a[1]["updated_permissions"], 1);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn elicitations_arrive_through_the_hook_and_are_answered_from_the_card() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("elicit a color")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    assert_eq!(opened.payload["request"]["kind"]["type"], "elicitation");
    let answer = InteractionAnswer {
        option_id: Some("accept".into()),
        form_values: Some(json!({ "color": "teal" })),
        message: None,
        destination: None,
    };
    chat.answer(request_id(&opened), answer).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(h.log_events("elicitation_answer")[0]["action"], "accept");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_user_picks_where_an_always_rule_is_saved() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let option = opened.payload["request"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] == "always-0")
        .unwrap()
        .clone();
    assert_eq!(option["scope"], "localSettings", "the suggestion of the CLI is the default");
    let answer = InteractionAnswer { destination: Some("userSettings".into()), ..pick("always-0") };
    chat.answer(request_id(&opened), answer).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let sent = &h.log_events("permission_answer")[0];
    assert_eq!(sent["destinations"], json!(["userSettings"]));
    assert_eq!(sent["update_types"], json!(["addRules"]));
    assert_eq!(sent["rules"], json!([[{ "toolName": "Bash", "ruleContent": "echo fake-claude" }]]), "the same rule");

    // Without a pick the destination of the CLI goes back; a scope never offered is refused.
    let from = rec.mark();
    chat.send(text("perm again")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let bad = InteractionAnswer { destination: Some("cliArg".into()), ..pick("always-0") };
    assert!(chat.answer(request_id(&opened), bad).await.is_err());
    chat.answer(request_id(&opened), pick("always-0")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(h.log_events("permission_answer")[1]["destinations"], json!(["localSettings"]));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_answer_the_process_can_no_longer_take_closes_the_card_with_session_ended() {
    // BT-16: the CLI asks, then its process ends; the user's click comes too late.
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("vanish please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let id = request_id(&opened);
    // The CLI is gone by now, but its helper holds stdout for 2.5 s, so the exit cleanup
    // (which would close the card first) waits for the 2 s drain: the write itself fails.
    assert!(h.wait_log("vanish", 1).await);
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::ProcessExited), "still draining");
    let err = chat.answer(id.clone(), pick("allow-once")).await.unwrap_err();
    assert_eq!(dardanus_adapter_claude::adapter::error_code(&err), Some("notOpen"), "{err}");
    rec.next_kind(from, EventKind::ProcessExited).await;
    rec.drain().await;
    let closes: Vec<&dardanus_core::Event> = rec.seen[from..]
        .iter()
        .filter(|e| e.kind == EventKind::InteractionClosed && e.payload["requestId"] == opened.payload["request"]["id"])
        .collect();
    assert_eq!(closes.len(), 1, "closed once: {:?}", rec.kinds());
    assert_eq!(closes[0].payload["reason"], "sessionEnded", "not expired");
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::InteractionAnswered));
    assert!(h.log_events("permission_answer").is_empty(), "nothing reached a CLI");
    // A second click: still `notOpen`, nothing new.
    let again = chat.answer(id, pick("allow-once")).await.unwrap_err();
    assert_eq!(dardanus_adapter_claude::adapter::error_code(&again), Some("notOpen"));
}
