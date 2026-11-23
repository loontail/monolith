//! Chats on the structured transport end to end (ADR 0008, docs/design/chat-structured.md):
//! fake-claude in `-p` stream-json mode on pipes, the real bridge, the real locks. Start,
//! init and streamed replies, tools, subagents and todos, the stdio permission host
//! (allow, deny, expiry, AskUserQuestion, ExitPlanMode), interrupt, the transparent
//! resume after an exit, the trust gate, the `apiKeySource` refusal, the environment, and
//! what never reaches argv, files or events.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::time::Duration;

use common::*;
use dardanus_adapter_claude::adapter::error_code;
use dardanus_adapter_claude::structured::{Applied, ChatMessage, FORBIDDEN_FLAGS, STREAM_FLAGS};
use dardanus_core::{EventKind, InteractionAnswer, RequestId, SendOutcome, SessionHandle};
use serde_json::{Value, json};

fn pick(id: &str) -> InteractionAnswer {
    InteractionAnswer { option_id: Some(id.into()), form_values: None, message: None, destination: None }
}

fn text(t: &str) -> ChatMessage {
    ChatMessage { text: t.into(), attachments: vec![] }
}

fn request_id(e: &dardanus_core::Event) -> RequestId {
    serde_json::from_value(e.payload["request"]["id"].clone()).unwrap()
}

fn state(e: &dardanus_core::Event, s: &str) -> bool {
    e.kind == EventKind::StatusChanged && e.payload["state"] == s
}

/// Stops the chat and checks the exit cleanup (as for the PTY transport).
async fn stop_and_check(h: &Harness, chat: &dardanus_adapter_claude::structured::ChatSession, rec: &mut Recorder) {
    let id = chat.session_id().clone();
    let from = rec.mark();
    chat.stop().await.unwrap();
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["stopRequested"], true);
    assert_eq!(exit.payload["runtimeRemoved"], true);
    rec.wait_from(from, "exited", |e| state(e, "exited")).await;
    assert!(!chat.is_running());
    assert!(!h.paths.session_runtime(&id).exists(), "runtime folder removed");
    assert!(!h.hub.has_session(&id), "bridge route and tokens gone");
    assert_eq!(h.adapter.locks().running(chat.profile_id()), 0, "locks released");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_chat_starts_streams_a_reply_and_completes_the_turn() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let started = rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["transport"], "streamJson");
    assert_eq!(started.payload["resumed"], false);
    let init = rec.wait_kind(EventKind::VendorSessionStarted).await;
    assert_eq!(init.payload["main"], true);
    assert_eq!(init.payload["apiKeySource"], "none");
    assert_eq!(init.payload["assigned"], true, "the id Dardanus assigned with --session-id");
    assert!(init.payload["tools"].as_array().unwrap().iter().any(|t| t == "AskUserQuestion"));
    let commands = rec.wait("commands", |e| is_other(e, "commandsChanged")).await;
    assert!(commands.payload["commands"].as_array().unwrap().iter().any(|c| c["name"] == "review"));
    assert!(rec.seen.iter().any(|e| state(e, "starting")), "starting before idle");

    let from = rec.mark();
    assert_eq!(chat.send(text("hello think")).await.unwrap(), SendOutcome::Sent);
    let prompt = rec.next_kind(from, EventKind::UserPrompt).await;
    assert_eq!(prompt.payload["text"], "hello think");
    assert!(prompt.item_id.is_some());
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    let thinking = rec.next_kind(from, EventKind::AgentThinking).await;
    assert_eq!(thinking.payload["redacted"], false);
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["costUsd"].as_f64().unwrap() > 0.0, "{}", done.payload);
    assert!(done.payload["usage"]["output"].as_u64().unwrap() > 0);
    assert!(done.payload["numTurns"].as_u64().unwrap() >= 1);
    rec.wait_from(from, "idle again", |e| state(e, "idle")).await;
    // The prompt precedes everything the CLI answered.
    let at = |k: EventKind| rec.seen[from..].iter().position(|e| e.kind == k).unwrap();
    assert!(at(EventKind::UserPrompt) < at(EventKind::AgentThinking));
    assert!(at(EventKind::UserPrompt) < at(EventKind::AgentTextDelta));

    // The streamed deltas add up to the final text of the same block.
    let finals: Vec<&dardanus_core::Event> =
        rec.seen.iter().filter(|e| e.kind == EventKind::AgentText && e.seq == 0).collect();
    let last = finals.last().unwrap();
    let (mid, bi) = (last.payload["messageId"].clone(), last.payload["blockIndex"].clone());
    let streamed: String = rec
        .seen
        .iter()
        .filter(|e| {
            e.kind == EventKind::AgentTextDelta && e.payload["messageId"] == mid && e.payload["blockIndex"] == bi
        })
        .map(|e| e.payload["delta"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(streamed, last.payload["text"].as_str().unwrap());
    assert!(rec.seen.iter().any(|e| e.kind == EventKind::AgentThinkingDelta));

    // The user's text went with origin human, as one message of text blocks.
    let um = h.log_events("user_message");
    assert_eq!(um.len(), 1);
    assert_eq!(um[0]["origin"], "human");
    assert_eq!(um[0]["blocks"], json!(["text"]));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn tools_subagents_and_todos_are_mapped_and_nested() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("read todo agent big")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let started: Vec<&dardanus_core::Event> =
        rec.seen[from..].iter().filter(|e| e.kind == EventKind::ToolCallStarted).collect();
    let kinds: Vec<&str> = started.iter().map(|e| e.payload["kind"].as_str().unwrap()).collect();
    assert!(
        kinds.contains(&"read") && kinds.contains(&"todo") && kinds.contains(&"task") && kinds.contains(&"search"),
        "{kinds:?}"
    );
    let task = started.iter().find(|e| e.payload["kind"] == "task").unwrap();
    let task_id = task.payload["toolUseId"].as_str().unwrap().to_string();
    let sub = rec.seen.iter().find(|e| e.kind == EventKind::SubagentStarted).unwrap();
    assert_eq!(sub.payload["agentType"], "Explore");
    assert_eq!(sub.payload["toolUseId"], task_id.as_str());
    let child = started.iter().find(|e| e.payload["parentToolUseId"] == task_id.as_str()).expect("a nested tool call");
    assert_eq!(child.payload["name"], "Read");
    assert!(
        rec.seen.iter().any(|e| e.kind == EventKind::SubagentStopped && e.payload["toolUseId"] == task_id.as_str())
    );
    let todos = rec.seen.iter().find(|e| e.kind == EventKind::TaskListChanged).unwrap();
    assert_eq!(todos.payload["todos"].as_array().unwrap().len(), 3);
    assert_eq!(
        todos.payload["todos"][1],
        json!({ "content": "Fix the bug", "activeForm": "Fixing the bug", "status": "in_progress" })
    );
    let big = rec
        .seen
        .iter()
        .filter(|e| e.kind == EventKind::ToolCallFinished)
        .find(|e| e.payload["result"]["truncated"] == true)
        .expect("the 100 KB result is truncated for storage");
    assert_eq!(big.payload["result"]["bytes"], 100_000);
    let finished = rec.seen.iter().filter(|e| e.kind == EventKind::ToolCallFinished).count();
    assert_eq!(finished, started.len(), "every call finished");
    stop_and_check(&h, &chat, &mut rec).await;
}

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
async fn interrupt_ends_the_turn_and_keeps_the_process() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert!(chat.interrupt().await.is_err(), "nothing to interrupt while idle");
    let pid = chat.pid().unwrap();
    let from = rec.mark();
    chat.send(text("slow story")).await.unwrap();
    rec.next_kind(from, EventKind::AgentTextDelta).await;
    chat.interrupt().await.unwrap();
    let err = chat.interrupt().await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert!(err == "interruptSent" || err == "noTurnRunning", "{err}");
    let failed = rec.next_kind(from, EventKind::TurnFailed).await;
    assert_eq!(failed.payload["subtype"], "error_during_execution");
    assert_eq!(failed.payload["interrupted"], true);
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    assert_eq!(chat.pid(), Some(pid), "the process stays");

    // An interrupt while a card is open cancels the request (the CLI withdraws it).
    let from = rec.mark();
    chat.send(text("perm then stop")).await.unwrap();
    rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.interrupt().await.unwrap();
    let closed = rec.next_kind(from, EventKind::InteractionClosed).await;
    assert_eq!(closed.payload["reason"], "cancelled");
    rec.next_kind(from, EventKind::TurnFailed).await;
    assert_eq!(h.log_events("permission_cancelled").len(), 1);

    let from = rec.mark();
    chat.send(text("hello again")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn after_an_exit_the_next_message_resumes_transparently() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let vendor = chat.vendor_session().unwrap();

    // The process ends on its own after this turn.
    let from = rec.mark();
    chat.send(text("say bye")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["exitCode"], 0);
    rec.wait_from(from, "exited", |e| state(e, "exited")).await;
    assert!(!chat.is_running());
    assert!(!h.paths.session_runtime(chat.session_id()).exists());

    // The next message starts `--resume <id>` and is delivered.
    let from = rec.mark();
    assert_eq!(chat.send(text("are you back")).await.unwrap(), SendOutcome::Sent);
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["resumed"], true);
    assert_eq!(started.payload["vendorSessionId"], vendor.as_str());
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["lastAssistantMessage"].as_str().unwrap().contains("are you back"));
    let starts = h.chat_starts();
    assert_eq!(starts.len(), 2);
    let argv: Vec<String> =
        starts[1]["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
    let at = argv.iter().position(|a| a == "--resume").expect("--resume");
    assert_eq!(argv[at + 1], vendor);
    assert!(!argv.iter().any(|a| a == "--session-id"));

    // A crash mid-turn: the chat shows the error, running calls fail, the next send resumes.
    let from = rec.mark();
    chat.send(text("tool then crash")).await.unwrap();
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["exitCode"], 3);
    rec.wait_from(from, "error", |e| state(e, "error") && e.payload["reason"] == "processExited").await;
    let from = rec.mark();
    chat.send(text("still there")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_idle_ceiling_ends_the_process_and_a_send_resumes() {
    let h = Harness::new(Options { chat_idle_exit: Some(Duration::from_millis(1200)), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle exit", |e| is_other(e, "idleExit")).await;
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["idleExit"], true);
    let st = rec.wait_from(from, "exited", |e| state(e, "exited")).await;
    assert_eq!(st.payload["reason"], "idle");
    assert_eq!(h.adapter.locks().running(&profile.id), 0, "the profile slot is free");
    let from = rec.mark();
    chat.send(text("again")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(rec.next_kind(from, EventKind::ProcessStarted).await.payload["resumed"], true);
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_trust_gate_refuses_until_the_folder_is_trusted_and_again_when_it_changes() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, _rec) = h.open_chat(&h.adapter, &profile, None, None);
    let err = chat.launch().await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert_eq!(err, "trustRequired");
    assert_eq!(chat.state(), "error");
    assert!(h.chat_starts().is_empty(), "nothing was spawned");
    assert!(h.log_events("auth_status").len() == 1, "only the sign-in check ran (no launch got that far)");

    // Trusted: it starts. A changed folder (a new hook) asks again at the next launch.
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    chat.stop().await.unwrap();
    let dir = h.project.path.join(".claude");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("settings.json"),
        r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "x" }] }] } }"#,
    )
    .unwrap();
    let err = chat.send(text("hi")).await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert_eq!(err, "trustRequired");
    let report = dardanus_adapter_claude::trust::inspect(
        &dardanus_adapter_claude::adapter::normalize_cwd(&h.project.path).unwrap(),
    );
    assert!(report.items.iter().any(|i| i.kind == "hook" && i.name == "Stop"));
    chat.set_context(profile.clone(), h.project.clone(), Some(report.fingerprint.clone()));
    let from = rec.mark();
    chat.send(text("hi")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat.stop().await.unwrap();

    // A project apiKeyHelper refuses chats whatever is trusted.
    std::fs::write(dir.join("settings.local.json"), r#"{ "apiKeyHelper": "get-key.cmd" }"#).unwrap();
    let report = dardanus_adapter_claude::trust::inspect(
        &dardanus_adapter_claude::adapter::normalize_cwd(&h.project.path).unwrap(),
    );
    chat.set_context(profile.clone(), h.project.clone(), Some(report.fingerprint));
    let err = chat.send(text("hi")).await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert_eq!(err, "projectApiKeyHelper");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_api_key_source_other_than_none_stops_the_chat_before_any_message() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_API_KEY_SOURCE", "ANTHROPIC_API_KEY")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    chat.launch().await.unwrap();
    let w =
        rec.wait("apiKeySource warning", |e| e.kind == EventKind::Warning && e.payload["code"] == "apiKeySource").await;
    assert_eq!(w.payload["apiKeySource"], "ANTHROPIC_API_KEY");
    rec.wait("error", |e| state(e, "error") && e.payload["reason"] == "apiKeySource").await;
    rec.wait_kind(EventKind::ProcessExited).await;
    assert!(chat.wait_stopped(Duration::from_secs(10)).await);
    let err = chat.send(text("hi")).await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert_eq!(err, "apiKeySource");
    assert!(h.log_events("user_message").is_empty(), "no message ever reached the CLI");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn argv_env_files_and_events_hold_no_secrets_or_forbidden_flags() {
    let poisoned = vec![
        ("ANTHROPIC_API_KEY".to_string(), "sk-ant-test-poison".to_string()),
        ("CLAUDE_CODE_ENTRYPOINT".to_string(), "sdk-ts".to_string()),
        ("CLAUDE_CODE_SIMPLE".to_string(), "1".to_string()),
        ("CLAUDECODE".to_string(), "1".to_string()),
        ("CLAUDE_CODE_RESUME_INTERRUPTED_TURN".to_string(), "1".to_string()),
        ("CLAUDE_CODE_HOST_SCHEDULED_RUN".to_string(), "1".to_string()),
        ("CLAUDE_AGENT_SDK_CLIENT_APP".to_string(), "x/1".to_string()),
    ];
    let h = Harness::new(Options { extra_env: poisoned.clone(), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;

    // stdin: the launch's initialize and its read-only get_settings only; nothing is
    // written without a call.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let stdin = h.log_events("stdin");
    assert_eq!(stdin.len(), 2, "{stdin:?}");
    assert_eq!(stdin[0]["subtype"], "initialize");
    assert_eq!(stdin[1]["subtype"], "get_settings");

    let from = rec.mark();
    chat.send(text("tool please")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    tokio::time::sleep(Duration::from_millis(1000)).await;
    let stdin = h.log_events("stdin");
    assert_eq!(stdin.len(), 3, "one line per call: {stdin:?}");
    assert_eq!(stdin[2]["type"], "user");

    let start = &h.chat_starts()[0];
    let argv: Vec<String> = start["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
    for flag in STREAM_FLAGS {
        assert!(argv.iter().any(|a| a == flag), "{flag} missing from {argv:?}");
    }
    assert_eq!(&argv[..STREAM_FLAGS.len()], STREAM_FLAGS);
    for bad in FORBIDDEN_FLAGS {
        assert!(!argv.iter().any(|a| a == bad), "{bad} in argv");
    }
    let at = argv.iter().position(|a| a == "--permission-mode").expect("always a permission mode");
    assert_eq!(argv[at + 1], "default");
    for a in &argv {
        assert!(!has_token_shape(a), "token-shaped argument {a}");
    }
    let names: Vec<String> =
        start["env_names"].as_array().unwrap().iter().map(|n| n.as_str().unwrap().to_string()).collect();
    for (bad, _) in &poisoned {
        assert!(!names.iter().any(|n| n.eq_ignore_ascii_case(bad)), "{bad} reached the child");
    }
    assert!(names.iter().any(|n| n == "CLAUDE_CODE_STARTUP_FAILURE_RESULTS"));
    assert!(names.iter().any(|n| n == "TERM_PROGRAM"));
    assert_eq!(start["env"]["TERM_PROGRAM"], "Dardanus");

    let runtime = h.paths.session_runtime(chat.session_id());
    for f in walk(&runtime) {
        let t = String::from_utf8_lossy(&std::fs::read(&f).unwrap()).into_owned();
        assert!(!has_token_shape(&t), "{} holds a token-shaped value", f.display());
    }
    stop_and_check(&h, &chat, &mut rec).await;
    for e in &rec.seen {
        let t = serde_json::to_string(&e.payload).unwrap();
        assert!(!has_token_shape(&t), "event {:?} holds a token-shaped value", e.kind);
        assert!(!t.contains("example.invalid"), "the initialize e-mail reached an event");
        assert!(!t.contains("sk-ant-"), "{t}");
    }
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
async fn model_and_mode_changes_use_control_requests_while_running() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert_eq!(chat.set_model(Some("other-model".into())).await.unwrap().as_str(), "now");
    assert_eq!(h.log_events("set_model")[0]["model"], "other-model");
    assert_eq!(chat.set_permission_mode("acceptEdits").await.unwrap().as_str(), "now");
    assert_eq!(h.log_events("set_permission_mode")[0]["mode"], "acceptEdits");
    assert!(chat.set_permission_mode("bypassPermissions").await.is_err(), "never offered");
    assert!(chat.set_model(Some("--bare".into())).await.is_err());
    chat.stop().await.unwrap();
    // Without a process both apply at the next launch.
    assert_eq!(chat.set_permission_mode("plan").await.unwrap().as_str(), "nextStart");
    let from = rec.mark();
    chat.send(text("hi")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let argv: Vec<Value> = h.chat_starts()[1]["argv"].as_array().unwrap().clone();
    let pos = |flag: &str| argv.iter().position(|a| a == flag).unwrap();
    assert_eq!(argv[pos("--permission-mode") + 1], "plan");
    assert_eq!(argv[pos("--model") + 1], "other-model");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_no_console_sign_in_runs_auth_login_and_reports_only_its_exit() {
    let h = Harness::new(Options::default()).await;
    let profile = h.adapter.new_profile("New", "#4f9fd5", dardanus_core::Timestamp(1)).unwrap();
    let (adapter, p) = (std::sync::Arc::clone(&h.adapter), profile.clone());
    let login = tokio::task::spawn_blocking(move || adapter.login_process(&p)).await.unwrap().unwrap();
    let code = tokio::task::spawn_blocking(move || login.wait(Some(TIMEOUT))).await.unwrap();
    assert_eq!(code, Some(0));
    let runs = h.log_events("auth_login");
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0]["method"], "default", "no method flag is chosen for the user");
    assert_eq!(runs[0]["console"], false, "no console");
    let start = h.log_events("start").into_iter().find(|l| l["argv"][0] == "auth").unwrap();
    assert_eq!(start["argv"], json!(["auth", "login"]));
    assert!(start["cwd"].as_str().unwrap().ends_with("login"), "{}", start["cwd"]);

    // A CLI that needs a console fails without one: the dialog offers the console.
    let tty = h.with_options(Options::default().knob("FAKE_CLAUDE_LOGIN", "tty"));
    let p = profile.clone();
    let login = tokio::task::spawn_blocking(move || tty.login_process(&p)).await.unwrap().unwrap();
    let code = tokio::task::spawn_blocking(move || login.wait(Some(TIMEOUT))).await.unwrap();
    assert_eq!(code, Some(1));

    // Cancel ends it at once.
    let slow = h.with_options(Options::default().knob("FAKE_CLAUDE_LOGIN_MS", "60000"));
    let p = profile.clone();
    let login = tokio::task::spawn_blocking(move || slow.login_process(&p)).await.unwrap().unwrap();
    login.terminate();
    let code = tokio::task::spawn_blocking(move || login.wait(Some(TIMEOUT))).await.unwrap();
    assert!(code.is_some(), "the cancelled sign-in ended");
}

/// The settings file a running chat was started with (`--settings <file>`).
fn launch_settings(start: &Value) -> Value {
    let argv = start["argv"].as_array().unwrap();
    let at = argv.iter().position(|a| a == "--settings").unwrap();
    serde_json::from_str(&std::fs::read_to_string(argv[at + 1].as_str().unwrap()).unwrap()).unwrap()
}

fn argv_after(start: &Value, flag: &str) -> Option<String> {
    let argv = start["argv"].as_array().unwrap();
    argv.iter().position(|a| a == flag).and_then(|i| argv.get(i + 1)).and_then(Value::as_str).map(str::to_string)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_model_catalog_effort_and_ultracode_come_from_the_cli() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // No process yet: the choice is kept for the start and nothing is written.
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    let r = chat.apply_settings(Some("high".into()), true).await.unwrap();
    assert_eq!(r.applied, Applied::NextStart);
    assert!(r.effective.is_none());
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let start = h.chat_starts().last().unwrap().clone();
    assert_eq!(argv_after(&start, "--effort").as_deref(), Some("high"), "the level stays the level");
    assert_eq!(launch_settings(&start)["ultracode"], true, "Ultracode with a level goes in the settings");

    // The catalog of the initialize response: Fable, effort levels per model, Auto.
    let models = rec.wait("models", |e| is_other(e, "modelsChanged")).await;
    let list = models.payload["models"].as_array().unwrap();
    let fable = list.iter().find(|m| m["value"] == "fable").expect("Fable is listed");
    assert_eq!(fable["displayName"], "Fable 5.2");
    assert!(fable["supportedEffortLevels"].as_array().unwrap().iter().any(|l| l == "xhigh"));
    assert_eq!(list.iter().find(|m| m["value"] == "haiku").unwrap()["supportsAutoMode"], false);
    assert!(!models.payload.to_string().contains("example.invalid"), "nothing of the account is kept");
    // The launch read the applied effort back (get_settings), and only that.
    let reported = rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    assert_eq!(reported.payload, json!({ "effort": "high", "ultracode": true }));

    // A live change sends both keys, then reads back what the CLI applies.
    let from = rec.mark();
    let r = chat.apply_settings(Some("low".into()), false).await.unwrap();
    assert_eq!(r.applied, Applied::Now);
    let effective = r.effective.unwrap();
    assert_eq!((effective.effort.as_deref(), effective.ultracode), (Some("low"), Some(false)));
    let sent = h.log_events("apply_flag_settings");
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0]["keys"], json!(["effortLevel", "ultracode"]), "only these two keys, both every time");
    assert_eq!(sent[0]["effortLevel"], "low");
    let changed = rec.wait_from(from, "effortChanged", |e| is_other(e, "effortChanged")).await;
    assert_eq!(changed.payload["applied"], "now");
    assert_eq!(changed.payload["effective"]["effort"], "low");
    // Back to the model's default with Ultracode on: `effortLevel: null`, `ultracode: true`.
    chat.apply_settings(None, true).await.unwrap();
    let sent = h.log_events("apply_flag_settings");
    assert_eq!((sent[1]["effortLevel"].clone(), sent[1]["ultracode"].clone()), (Value::Null, json!(true)));
    assert!(chat.apply_settings(Some("ultra".into()), false).await.is_err(), "only the known levels");
    assert_eq!(h.log_events("apply_flag_settings").len(), 2, "a refused value is never sent");
    // get_settings carries env values: none of them reaches an event.
    rec.drain().await;
    assert!(rec.seen.iter().all(|e| !e.payload.to_string().contains("fake-secret-value")));
    stop_and_check(&h, &chat, &mut rec).await;

    // Ultracode without a level of its own starts as `--effort ultracode`.
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    chat.apply_settings(None, true).await.unwrap();
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let start = h.chat_starts().last().unwrap().clone();
    assert_eq!(argv_after(&start, "--effort").as_deref(), Some("ultracode"));
    assert!(launch_settings(&start).get("ultracode").is_none());
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn control_requests_reach_the_cli_only_from_the_users_calls() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello think")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    let control = |h: &Harness| -> Vec<String> {
        h.log_events("stdin")
            .into_iter()
            .filter(|l| l["type"] == "control_request")
            .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
            .collect()
    };
    // The launch: its handshake and one read-only settings query; nothing else by itself.
    assert_eq!(control(&h), vec!["initialize", "get_settings"]);
    chat.apply_settings(Some("max".into()), false).await.unwrap();
    chat.set_permission_mode("plan").await.unwrap();
    assert_eq!(
        control(&h),
        vec!["initialize", "get_settings", "apply_flag_settings", "get_settings", "set_permission_mode"]
    );
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn auto_mode_runs_where_the_model_has_it_and_is_refused_elsewhere() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert_eq!(chat.set_permission_mode("auto").await.unwrap(), Applied::Now);
    rec.wait("auto", |e| is_other(e, "permissionModeChanged") && e.payload["permissionMode"] == "auto").await;
    // The classifier of the CLI approves what would ask: no card.
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    rec.next_kind(from, EventKind::ToolCallFinished).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(rec.seen[from..].iter().all(|e| e.kind != EventKind::InteractionOpened));
    assert_eq!(h.log_events("auto_approved").len(), 1);
    // A model without Auto: the CLI drops to Manual, and Auto is refused with its reason.
    chat.set_model(Some("haiku".into())).await.unwrap();
    rec.wait("manual", |e| is_other(e, "permissionModeChanged") && e.payload["permissionMode"] == "default").await;
    let err = chat.set_permission_mode("auto").await.unwrap_err();
    assert_eq!(error_code(&err), Some("modeRefused"));
    assert!(err.to_string().contains("auto mode unavailable"), "{err}");
    assert_eq!(chat.permission_mode(), "default", "a refused mode is not kept");
    for mode in ["bypassPermissions", "dontAsk"] {
        assert!(chat.set_permission_mode(mode).await.is_err(), "{mode}");
    }
    stop_and_check(&h, &chat, &mut rec).await;

    // Auto at launch (the next start of a chat that chose it).
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, Some("auto"), Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    assert_eq!(argv_after(h.chat_starts().last().unwrap(), "--permission-mode").as_deref(), Some("auto"));
    chat.terminate().await.unwrap();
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
async fn thinking_and_output_counters_stream_live_and_the_turn_totals_thinking() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_THINKING_DISPLAY", "omitted")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("ponder this")).await.unwrap();
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    let progress: Vec<&dardanus_core::Event> =
        rec.seen[from..].iter().filter(|e| e.kind == EventKind::AgentThinkingProgress).collect();
    assert!(progress.len() >= 10, "{}", progress.len());
    assert_eq!(progress[0].payload["started"], true, "the start of the block opens the live row");
    assert!(progress.iter().all(|e| e.seq == 0 && e.kind.is_transient()));
    let estimates: Vec<u64> = progress[1..].iter().map(|e| e.payload["estimatedTokens"].as_u64().unwrap()).collect();
    assert!(estimates.windows(2).all(|w| w[0] < w[1]), "a running estimate: {estimates:?}");
    let thinking = rec.seen[from..].iter().find(|e| e.kind == EventKind::AgentThinking).unwrap();
    assert_eq!(thinking.payload["text"], "", "omitted display");
    assert_eq!(progress[1].payload["messageId"], thinking.payload["messageId"]);
    assert_eq!(progress[1].payload["blockIndex"], thinking.payload["blockIndex"]);
    assert!(
        rec.seen[from..]
            .iter()
            .any(|e| e.kind == EventKind::OutputProgress && e.payload["outputTokens"].as_u64().unwrap() > 0)
    );
    assert_eq!(done.payload["usage"]["thinking"].as_u64().unwrap(), *estimates.last().unwrap());
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_open_card_past_the_idle_deadline_does_not_spin_the_timer() {
    let h = Harness::new(Options {
        chat_idle_exit: Some(Duration::from_millis(200)),
        chat_decision_timeout: Some(Duration::from_secs(30)),
        ..Options::default()
    })
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let before = chat.timer_wakeups();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let woke = chat.timer_wakeups() - before;
    assert!(woke <= 3, "the timer woke {woke} times while a card was open past the idle deadline");
    assert!(chat.is_running(), "an open card keeps the process");
    chat.answer(request_id(&opened), pick("deny")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    // Once nothing runs, the idle ceiling still ends the process.
    rec.wait_from(from, "idle exit", |e| is_other(e, "idleExit")).await;
    rec.next_kind(from, EventKind::ProcessExited).await;
}
