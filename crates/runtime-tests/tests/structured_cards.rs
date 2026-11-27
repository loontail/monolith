//! Chats on the structured transport end to end: the stdio permission host (allow, deny, a
//! card nothing answers but the user, the scope picker, AskUserQuestion, ExitPlanMode) and
//! elicitations.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::time::Duration;

use common::chat::*;
use common::*;
use monolith_core::{Event, EventKind, InteractionAnswer, SendOutcome, SessionHandle};
use serde_json::json;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn permission_cards_allow_deny_and_wait_for_the_user() {
    let h = Harness::new(Options::default()).await;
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
    // What was answered stays with the answer (chat.md 6.1).
    let answered = rec.next_kind(from, EventKind::InteractionAnswered).await;
    assert_eq!(
        answered.payload["record"],
        json!({ "kind": "permission", "outcome": "allowOnce", "rule": null, "mode": null, "scope": null, "note": null })
    );
    rec.next_kind(from, EventKind::ToolCallFinished).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let answers = h.log_events("permission_answer");
    assert_eq!(answers[0]["behavior"], "allow");
    assert_eq!(answers[0]["has_updated_input"], true);
    // The queued text is a turn of its own: it ends before the next card is looked for, or that
    // card's turn would seem to end with it.
    let queued = rec.mark();
    rec.next_kind(queued, EventKind::TurnCompleted).await;
    chat_idle(&mut rec).await;

    // "Always" sends the offered suggestion back.
    let from = rec.mark();
    chat.send(text("perm again")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.answer(request_id(&opened), pick("always-0")).await.unwrap();
    let answered = rec.next_kind(from, EventKind::InteractionAnswered).await;
    assert_eq!(answered.payload["record"]["outcome"], "allowAlways");
    assert_eq!(answered.payload["record"]["scope"], "localSettings");
    assert_eq!(answered.payload["record"]["rule"], "Bash(echo fake-claude)");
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
        interrupt: false,
    };
    chat.answer(request_id(&opened), deny).await.unwrap();
    let answered = rec.next_kind(from, EventKind::InteractionAnswered).await;
    assert_eq!(
        answered.payload["record"],
        json!({ "kind": "permission", "outcome": "deny", "rule": null, "mode": null, "scope": null, "note": "not now" })
    );
    let failed = rec.next_kind(from, EventKind::ToolCallFailed).await;
    assert_eq!(failed.payload["error"], "not now");
    rec.next_kind(from, EventKind::TurnCompleted).await;

    // optionId null denies (structured mode has no "answer in terminal").
    let from = rec.mark();
    chat.send(text("perm via null")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.answer(request_id(&opened), InteractionAnswer::default()).await.unwrap();
    rec.next_kind(from, EventKind::ToolCallFailed).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;

    // No answer: the card has no expiry and nothing answers it but the user (hard constraint
    // 4). Stop's interrupt withdraws it (the CLI's cancel) or the process end closes it.
    let from = rec.mark();
    chat.send(text("perm and wait")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    assert!(opened.payload["request"]["expiresAt"].is_null());
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(chat.open_interactions().len(), 1, "the card waits for the user");
    let answers = h.log_events("permission_answer");
    assert_eq!(answers.iter().filter(|a| a["behavior"] == "deny").count(), 2, "only the user's denials");
    assert_eq!(answers.iter().filter(|a| a["behavior"] == "allow").count(), 2, "nothing approved by the app");
    let stopped = rec.mark();
    stop_and_check(&h, &chat, &mut rec).await;
    let closed = rec.next_kind(stopped, EventKind::InteractionClosed).await;
    assert!(["cancelled", "sessionEnded"].contains(&closed.payload["reason"].as_str().unwrap()), "{}", closed.payload);
    assert_eq!(h.log_events("permission_answer").len(), 4, "no answer written for the open card");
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
    // V1: a label, or the user's own words (the stdio host took an answer that was no label).
    assert_eq!(req["form"]["properties"]["q0"]["anyOf"][0]["enum"], json!(["Blue", "Red"]));
    assert_eq!(req["form"]["properties"]["q0"]["anyOf"][1]["type"], "string");
    let answer = InteractionAnswer {
        option_id: Some("submit".into()),
        form_values: Some(json!({ "q0": "Red" })),
        message: None,
        destination: None,
        interrupt: false,
    };
    chat.answer(request_id(&opened), answer).await.unwrap();
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["lastAssistantMessage"].as_str().unwrap().contains("You chose Red"));
    let a = &h.log_events("permission_answer")[0];
    assert_eq!(a["tool"], "AskUserQuestion");
    assert_eq!(a["answers"], json!({ "Which color should the button be?": "Red" }));

    // F1 (spike-v1.md Constants): the user's own words go as the answer.
    let from = rec.mark();
    chat.send(text("ask me again")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let answer = InteractionAnswer {
        option_id: Some("submit".into()),
        form_values: Some(json!({ "q0": "Green" })),
        message: None,
        destination: None,
        interrupt: false,
    };
    chat.answer(request_id(&opened), answer).await.unwrap();
    let answered = rec.next_kind(from, EventKind::InteractionAnswered).await;
    assert_eq!(
        answered.payload["record"],
        json!({ "kind": "question", "skipped": false, "note": null, "answers": [
            { "question": "Which color should the button be?", "header": "Color", "chosen": [{ "text": "Green", "own": true }] }
        ] })
    );
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["lastAssistantMessage"].as_str().unwrap().contains("You chose Green"));
    assert_eq!(
        h.log_events("permission_answer")[1]["answers"],
        json!({ "Which color should the button be?": "Green" })
    );
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn exit_plan_mode_approves_with_accept_edits_or_keeps_planning() {
    // A CLI that suggests the mode on the card (2.1.331 does not, V1; the next test).
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_LEGACY", "permission")).await;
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
        interrupt: false,
    };
    chat.answer(request_id(&opened), keep).await.unwrap();
    let answered = rec.next_kind(from, EventKind::InteractionAnswered).await;
    assert_eq!(
        answered.payload["record"],
        json!({ "kind": "plan", "approved": false, "mode": null, "note": "add tests first" })
    );
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["lastAssistantMessage"].as_str().unwrap().contains("add tests first"));
    assert_eq!(chat.permission_mode(), "plan");

    // Approve and accept edits: the CLI switches the mode; the next launch passes it.
    let from = rec.mark();
    chat.send(text("plan again")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.answer(request_id(&opened), pick("approve-mode-0")).await.unwrap();
    let answered = rec.next_kind(from, EventKind::InteractionAnswered).await;
    assert_eq!(answered.payload["record"]["mode"], "acceptEdits");
    assert_eq!(answered.payload["record"]["approved"], true);
    let changed = rec.wait_from(from, "mode change", |e| is_other(e, "permissionModeChanged")).await;
    assert_eq!(changed.payload["permissionMode"], "acceptEdits");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(chat.permission_mode(), "acceptEdits");
    let a = h.log_events("permission_answer");
    assert_eq!(a[1]["updated_permissions"], 1);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// F16 (V1, b1-main:217): the plan's card has no suggestions. Approve continues in the mode
/// before the plan; the picked mode is the same click's own `set_permission_mode`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_plan_card_without_suggestions_is_approved_and_the_mode_follows_on_the_click() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, Some("plan"), Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let from = rec.mark();
    chat.send(text("plan it")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    assert_eq!(option_ids(&opened), vec!["approve", "keep-planning"]);
    let p = &opened.payload["request"]["payload"];
    assert_eq!((&p["displayName"], &p["displayTitle"]), (&json!("ExitPlanMode"), &json!(null)));
    chat.answer(request_id(&opened), pick("approve")).await.unwrap();
    chat.set_permission_mode("acceptEdits").await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(chat.permission_mode(), "acceptEdits");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A plain approve leaves plan mode for the mode before it, not for Ask first: a chat that went
/// from Accept edits into plan mode is in Accept edits again. So "then Ask first" is the host's own
/// `set_permission_mode default` on the click (chat.md 2.18), never the approve alone.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_plain_approve_goes_back_to_the_mode_before_the_plan() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, Some("acceptEdits"), Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let mode_is = |mode: &'static str| {
        move |e: &Event| is_other(e, "permissionModeChanged") && e.payload["permissionMode"] == mode
    };
    let from = rec.mark();
    chat.set_permission_mode("plan").await.unwrap();
    rec.wait_from(from, "plan mode", mode_is("plan")).await;
    let from = rec.mark();
    chat.send(text("plan it")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.answer(request_id(&opened), pick("approve")).await.unwrap();
    // The CLI's own way back, without a word from the host.
    rec.wait_from(from, "the mode before the plan", mode_is("acceptEdits")).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(chat.permission_mode(), "acceptEdits");
    let from = rec.mark();
    chat.set_permission_mode("default").await.unwrap();
    rec.wait_from(from, "Ask first", mode_is("default")).await;
    assert_eq!(chat.permission_mode(), "default");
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
        interrupt: false,
    };
    chat.answer(request_id(&opened), answer).await.unwrap();
    let answered = rec.next_kind(from, EventKind::InteractionAnswered).await;
    let record = &answered.payload["record"];
    assert_eq!(record["kind"], "elicitation");
    assert_eq!(record["outcome"], "accepted");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(h.log_events("elicitation_answer")[0]["action"], "accept");
    // What was typed into the form is in no event of the chat.
    rec.drain().await;
    for e in &rec.seen[from..] {
        assert!(!e.payload.to_string().contains("teal"), "{:?} holds a form value", e.kind);
    }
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
    assert_eq!(monolith_adapter_claude::adapter::error_code(&err), Some("notOpen"), "{err}");
    rec.next_kind(from, EventKind::ProcessExited).await;
    rec.drain().await;
    let closes: Vec<&monolith_core::Event> = rec.seen[from..]
        .iter()
        .filter(|e| e.kind == EventKind::InteractionClosed && e.payload["requestId"] == opened.payload["request"]["id"])
        .collect();
    assert_eq!(closes.len(), 1, "closed once: {:?}", rec.kinds());
    assert_eq!(closes[0].payload["reason"], "sessionEnded", "not expired");
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::InteractionAnswered));
    assert!(h.log_events("permission_answer").is_empty(), "nothing reached a CLI");
    // A second click: still `notOpen`, nothing new.
    let again = chat.answer(id, pick("allow-once")).await.unwrap_err();
    assert_eq!(monolith_adapter_claude::adapter::error_code(&again), Some("notOpen"));
}

/// The ids of a card's options.
fn option_ids(opened: &monolith_core::Event) -> Vec<String> {
    opened.payload["request"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .map(|o| o["id"].as_str().unwrap().to_string())
        .collect()
}

/// W2-06 (protocol.md P23): a card carries the CLI's own wording and reason; a request that
/// needs the user's interaction offers no session or always option; hidden characters open
/// the card on Deny (BT-06).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn cards_say_why_they_ask_and_honour_the_cli_flags() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;

    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let p = &opened.payload["request"]["payload"];
    // F16 (V1): never a title; the display name is the tool's.
    assert!(p.get("displayTitle").is_none_or(serde_json::Value::is_null), "{p}");
    assert_eq!(p["displayName"], "Bash");
    assert_eq!(p["description"], "Print a test line");
    assert_eq!(p["decisionReason"], "This command requires approval");
    assert_eq!(p["decisionReasonType"], "other");
    assert_eq!(p["requiresUserInteraction"], false);
    assert_eq!(p["defaultToNo"], false);
    assert!(p["toolUseId"].as_str().unwrap().starts_with("toolu_"));
    assert!(p.get("hiddenCharacters").is_none() && p.get("matchedAskRule").is_none());
    assert_eq!(p["toolName"], "Bash", "the tool and its full input stay primary");
    assert_eq!(p["toolInput"]["command"], "echo fake-claude");
    chat.answer(request_id(&opened), pick("deny")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    let from = rec.mark();
    chat.send(text("interact with me")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    assert_eq!(opened.payload["request"]["payload"]["requiresUserInteraction"], true);
    assert_eq!(option_ids(&opened), vec!["allow-once", "deny"], "no session or always option");
    assert!(chat.answer(request_id(&opened), pick("always-0")).await.is_err(), "a removed option cannot be answered");
    chat.answer(request_id(&opened), pick("allow-once")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    let from = rec.mark();
    chat.send(text("hidden please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let p = &opened.payload["request"]["payload"];
    assert_eq!(p["hiddenCharacters"], true, "hidden characters open the card on Deny");
    assert_eq!(p["defaultToNo"], false, "the CLI did not advise it: no line says it did");
    assert_eq!(p["toolInput"]["command"], "echo fake\u{202e}-claude", "the input stays as the CLI sent it");
    chat.answer(request_id(&opened), pick("deny")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

/// W2-06 (cli-features B9): "Deny and stop" denies with `interrupt: true` and the turn ends.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn deny_and_stop_denies_with_interrupt_and_ends_the_turn() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let allow_and_stop = InteractionAnswer { interrupt: true, ..pick("allow-once") };
    assert!(chat.answer(request_id(&opened), allow_and_stop).await.is_err(), "only a deny stops");
    let stop = InteractionAnswer { message: Some("wrong folder".into()), interrupt: true, ..pick("deny") };
    chat.answer(request_id(&opened), stop).await.unwrap();
    let failed = rec.next_kind(from, EventKind::ToolCallFailed).await;
    assert_eq!(failed.payload["error"], "wrong folder");
    let ended = rec.next_kind(from, EventKind::TurnFailed).await;
    assert_eq!(ended.payload["interrupted"], true, "{}", ended.payload);
    assert!(!rec.kinds().iter().skip(from).any(|k| k.starts_with("TurnCompleted ")), "no reply after the stop");
    let a = &h.log_events("permission_answer")[0];
    assert_eq!((a["behavior"].as_str(), a["interrupt"].as_bool()), (Some("deny"), Some(true)));
    chat_idle(&mut rec).await;

    // The chat goes on with the next message.
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

/// W2-06 (cli-features B10): the user's answer on an `addDirectories` option adds the folder
/// to the chat's Folders list, and every later launch passes it as `--add-dir`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_added_folder_is_passed_as_add_dir_on_every_later_launch() {
    let h = Harness::new(Options::default()).await;
    let outside = h.project.path.parent().unwrap().join("outside-notes");
    std::fs::create_dir_all(&outside).unwrap();
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert!(argv_after(&h.chat_starts()[0], "--add-dir").is_none(), "no folders yet");

    let from = rec.mark();
    // F17 (V1, b2-resume:21): a Read outside suggests a session rule only, no folder.
    chat.send(text("outside notes")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let req = &opened.payload["request"];
    assert_eq!(req["payload"]["decisionReasonType"], "workingDir");
    assert_eq!(option_ids(&opened), vec!["allow-once", "always-0", "deny"]);
    chat.answer(request_id(&opened), pick("deny")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    // A command that changes a file there suggests the folder too (V1, b1-main:96).
    let from = rec.mark();
    chat.send(text("touchbeside please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let req = &opened.payload["request"];
    assert!(req["payload"]["blockedPath"].as_str().unwrap().ends_with("outside-notes\\local.txt"));
    assert_eq!(option_ids(&opened), vec!["allow-once", "always-0", "always-1", "always-2", "deny"]);
    let folder = &req["options"][2];
    assert_eq!(folder["label"], "Allow, and add this folder to the chat");
    assert_eq!(folder["kind"], "allowSession");
    chat.answer(request_id(&opened), pick("always-1")).await.unwrap();
    let changed = rec.wait_from(from, "foldersChanged", |e| is_other(e, "foldersChanged")).await;
    let dirs: Vec<String> = serde_json::from_value(changed.payload["folders"].clone()).unwrap();
    assert_eq!(dirs.len(), 1);
    assert!(dirs[0].eq_ignore_ascii_case(&outside.display().to_string()), "{dirs:?}");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let a = &h.log_events("permission_answer")[1];
    assert_eq!(a["update_types"], json!(["addDirectories"]));
    assert_eq!(a["directories"], json!([dirs[0]]));
    assert_eq!(chat.folders(), dirs);

    // The next process (a resume) and every one after it pass the folder.
    for round in 0..2 {
        let from = rec.mark();
        chat.stop().await.unwrap();
        rec.next_kind(from, EventKind::ProcessExited).await;
        let from = rec.mark();
        chat.send(text("hello again")).await.unwrap();
        let started = rec.next_kind(from, EventKind::ProcessStarted).await;
        assert_eq!(started.payload["resumed"], true);
        assert_eq!(started.payload["addDirs"].as_array().unwrap().len(), 1, "round {round}");
        rec.next_kind(from, EventKind::TurnCompleted).await;
        let start = h.chat_starts().last().unwrap().clone();
        let passed = argv_after(&start, "--add-dir").unwrap();
        assert!(passed.eq_ignore_ascii_case(&dirs[0]), "{passed}");
        let argv = start["argv"].as_array().unwrap();
        let at = argv.iter().position(|a| a == "--add-dir").unwrap();
        assert_eq!(argv[at + 2], "--permission-mode", "a flag ends the variadic --add-dir");
    }

    // The user removes it: the next launch passes none.
    let from = rec.mark();
    chat.set_folders(vec![]);
    let changed = rec.wait_from(from, "foldersChanged", |e| is_other(e, "foldersChanged")).await;
    assert_eq!(changed.payload["folders"], json!([]));
    chat.stop().await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    let from = rec.mark();
    chat.send(text("and now")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(argv_after(h.chat_starts().last().unwrap(), "--add-dir").is_none());
    stop_and_check(&h, &chat, &mut rec).await;

    // A chat opened with a stored list passes it on its first launch.
    let other = h
        .adapter
        .open_chat(monolith_adapter_claude::structured::ChatRequest {
            start: h.start_request(&profile, h.chat_session(&profile)),
            trusted_fingerprint: Some(h.trusted()),
            resume: false,
            ultracode: false,
            add_dirs: vec![outside.display().to_string(), h.project.path.join("missing").display().to_string()],
            bypass_opt_in: false,
            extensions: Default::default(),
            probe: false,
        })
        .unwrap();
    let mut rec = Recorder::of(&other);
    other.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let start = h.chat_starts().last().unwrap().clone();
    let argv = start["argv"].as_array().unwrap();
    assert_eq!(argv.iter().filter(|a| *a == "--add-dir").count(), 1, "a missing folder is left out");
    stop_and_check(&h, &other, &mut rec).await;
}

/// A project's folders (Settings, Projects) reach every launch of its chats as `--add-dir`, beside
/// the chat's own, and leave with the next start once they are removed; a process that runs keeps
/// what it was started with.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_project_s_folders_reach_every_launch_and_leave_it_when_removed() {
    let h = Harness::new(Options::default()).await;
    let side = |name: &str| {
        let path = h.project.path.parent().unwrap().join(name);
        std::fs::create_dir_all(&path).unwrap();
        path.display().to_string()
    };
    let (docs, shared, own) = (side("docs"), side("shared"), side("own"));
    let given = std::sync::Arc::new(std::sync::Mutex::new(vec![docs.clone()]));
    let (read, project) = (std::sync::Arc::clone(&given), h.project.id.clone());
    h.adapter.set_project_folders(std::sync::Arc::new(move |id| {
        if *id == project { read.lock().unwrap().clone() } else { Vec::new() }
    }));
    let passed = |h: &Harness| -> Vec<String> {
        let start = h.chat_starts().last().unwrap().clone();
        let argv: Vec<String> = serde_json::from_value(start["argv"].clone()).unwrap();
        argv.windows(2).filter(|w| w[0] == "--add-dir").map(|w| w[1].to_lowercase()).collect()
    };
    let lower = |all: &[&String]| all.iter().map(|f| f.to_lowercase()).collect::<Vec<_>>();

    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert_eq!(passed(&h), lower(&[&docs]), "a new chat");
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    // Added while it runs: from the next start, with the chat's own folder after them.
    given.lock().unwrap().push(shared.clone());
    chat.set_folders(vec![own.clone(), docs.clone()]);
    let from = rec.mark();
    chat.stop().await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    let from = rec.mark();
    chat.send(text("hello again")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["resumed"], true);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(passed(&h), lower(&[&docs, &shared, &own]), "each folder once");
    assert_eq!(chat.folders(), [own.clone(), docs.clone()], "the chat's own list is its own");

    // Removed from the project: gone with the next start.
    given.lock().unwrap().clear();
    chat.set_folders(vec![]);
    let from = rec.mark();
    chat.stop().await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    let from = rec.mark();
    chat.send(text("and now")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(passed(&h).is_empty());
    stop_and_check(&h, &chat, &mut rec).await;
}
