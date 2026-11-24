//! Chats on the structured transport end to end: what the stream maps to (tools,
//! subagents and todos nested by parent, the live thinking and output counters).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_core::{EventKind, SessionHandle};
use serde_json::json;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn tools_subagents_and_todos_are_mapped_and_nested() {
    // TodoWrite: 2.1.330 offers no todo tools on Opus 5.5 by default (its Task* tools come
    // with W2-10), so the fake's earlier tool list keeps the TodoWrite mapping covered.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_LEGACY", "tools")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("read todo agent big")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let started: Vec<&monolith_core::Event> =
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
async fn thinking_and_output_counters_stream_live_and_the_turn_totals_thinking() {
    // The omitted display is 2.1.330's default (Opus 5.5).
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("ponder this")).await.unwrap();
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    let progress: Vec<&monolith_core::Event> =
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

// ---------------------------------------------------------------------------------------
// W2-04: what the stream maps to (E11, P9, P12, P13, STATUS "partial text", G13, §8.2)
// ---------------------------------------------------------------------------------------

fn of_kind<'a>(rec: &'a Recorder, from: usize, kind: &EventKind) -> Vec<&'a monolith_core::Event> {
    rec.seen[from..].iter().filter(|e| &e.kind == kind).collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_unchanged_init_is_stored_once_per_process() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    for t in ["hello", "again", "and again"] {
        let at = rec.mark();
        chat.send(text(t)).await.unwrap();
        rec.next_kind(at, EventKind::TurnCompleted).await;
    }
    let stored = of_kind(&rec, from, &EventKind::VendorSessionStarted);
    let live = of_kind(&rec, from, &EventKind::SessionInfo);
    assert_eq!(stored.len(), 1, "one stored init for the process");
    assert_eq!(live.len(), 2, "the same init on the next turns, live only");
    assert!(live.iter().all(|e| e.seq == 0 && e.kind.is_transient()));
    assert_eq!(live[0].payload, stored[0].payload, "checked the same way (vendor id, assigned)");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn output_counts_come_from_the_api_responses_not_the_placeholder() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow tell me a long story")).await.unwrap();
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    let usage = of_kind(&rec, from, &EventKind::UsageUpdated);
    assert_eq!(usage.len(), 1, "one per API response");
    let output = usage[0].payload["usage"]["output"].as_u64().unwrap();
    assert!(output > 8, "the real count, not the message_start placeholder: {output}");
    let live = of_kind(&rec, from, &EventKind::OutputProgress);
    assert_eq!(live.last().unwrap().payload["outputTokens"].as_u64(), Some(output));
    assert_eq!(done.payload["usage"]["output"].as_u64(), Some(output), "the turn's own count agrees");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_interrupted_partial_is_stored_as_its_blocks_text() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow story")).await.unwrap();
    for _ in 0..3 {
        let at = rec.mark();
        rec.next_kind(at, EventKind::AgentTextDelta).await;
    }
    chat.interrupt().await.unwrap();
    let failed = rec.next_kind(from, EventKind::TurnFailed).await;
    assert_eq!(failed.payload["terminalReason"], "aborted_streaming");
    rec.drain().await;
    let partial = rec.seen[from..]
        .iter()
        .find(|e| e.kind == EventKind::AgentText && e.payload["interrupted"] == true)
        .expect("the cut block's text, marked interrupted");
    // A stored event: a reload replays it (the deltas before it were live only).
    assert!(!partial.kind.is_transient());
    let streamed: String = of_kind(&rec, from, &EventKind::AgentTextDelta)
        .iter()
        .filter(|d| d.payload["blockIndex"] == partial.payload["blockIndex"])
        .map(|d| d.payload["delta"].as_str().unwrap().to_string())
        .collect();
    assert!(!streamed.is_empty());
    assert_eq!(partial.payload["text"], streamed.as_str(), "the text streamed until the interrupt");
    // In order: the partial is the block's final text before the turn's end, which is the
    // interrupt's (the timeline puts its "Interrupted" mark after the text); no other text
    // and no completed turn follow.
    let at = |pred: &dyn Fn(&monolith_core::Event) -> bool| rec.seen[from..].iter().position(pred).unwrap();
    let text_at = at(&|e| e.kind == EventKind::AgentText);
    let end_at = at(&|e| e.kind == EventKind::TurnFailed);
    assert!(text_at < end_at, "the partial comes before the turn's end");
    assert_eq!(failed.payload["interrupted"], true);
    assert!(rec.seen[from..].iter().all(|e| e.kind != EventKind::TurnCompleted));
    assert_eq!(of_kind(&rec, from, &EventKind::AgentText).len(), 1, "one block, one final text");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn notifications_refusals_and_lost_writes_reach_the_chat() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("notify refusal declined diskfull")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let note = of_kind(&rec, from, &EventKind::Notification)
        .into_iter()
        .find(|e| e.payload["source"] == "notification")
        .unwrap();
    assert_eq!(note.payload["message"], "Background indexing finished", "P12: the text, not an empty notice");
    assert_eq!((note.payload["level"].as_str(), note.payload["key"].as_str()), (Some("notice"), Some("fake-notice")));
    let refusals: Vec<_> = rec.seen[from..].iter().filter(|e| is_other(e, "modelRefusal")).collect();
    assert_eq!(refusals.len(), 2);
    assert_eq!(refusals[0].payload["fallback"], true);
    assert_eq!(refusals[0].payload["fallbackModel"], "claude-sonnet-5-5");
    let prompt = rec.seen[from..].iter().find(|e| e.kind == EventKind::UserPrompt).unwrap();
    assert_eq!(refusals[0].payload["refusedItemId"], prompt.item_id.as_ref().unwrap().as_str());
    assert_eq!(refusals[1].payload["fallback"], false);
    let refused = rec.seen[from..]
        .iter()
        .find(|e| e.kind == EventKind::AgentText && e.payload["text"] == "I can't help with that request.")
        .unwrap();
    let retracted = rec.seen[from..].iter().find(|e| is_other(e, "messagesRetracted")).unwrap();
    assert_eq!(retracted.payload["reason"], "refusalFallback");
    assert_eq!(retracted.payload["itemIds"], json!([refused.item_id.as_ref().unwrap().as_str()]));
    let lost = rec.seen[from..]
        .iter()
        .find(|e| e.kind == EventKind::Warning && e.payload["code"] == "sessionWritesLost")
        .unwrap();
    assert_eq!(lost.payload["errorCode"], "ENOSPC");
    assert_eq!(lost.payload["lost"], 3);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn settings_not_in_effect_naming_the_generated_file_stops_the_chat() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "flag")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    let warning = rec
        .wait_from(from, "settingsNotInEffect", |e| {
            e.kind == EventKind::Warning && e.payload["code"] == "settingsNotInEffect"
        })
        .await;
    assert!(warning.payload["detail"].as_str().unwrap().contains("settings.json"));
    rec.wait_from(from, "error", |e| state(e, "error") && e.payload["reason"] == "settingsNotInEffect").await;
    let exited = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exited.payload["refused"], "settingsNotInEffect", "Monolith's refusal, not the user's Stop");
    assert!(chat.wait_stopped(std::time::Duration::from_secs(10)).await);

    // The user's own settings file is not Monolith's: shown, and the chat goes on.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "user")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let shown = of_kind(&rec, from, &EventKind::Notification);
    assert!(shown.iter().any(|e| e.payload["tag"] == "settings_not_in_effect"));
    assert!(rec.seen[from..].iter().all(|e| e.payload["code"] != "settingsNotInEffect"));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_changed_cli_version_gives_one_notice_per_profile_and_version() {
    let notices = |rec: &Recorder| {
        rec.seen
            .iter()
            .filter(|e| e.kind == EventKind::Notification && e.payload["code"] == "cliVersionChanged")
            .count()
    };
    // The verified version: no notice, and the profile's record is kept.
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(notices(&rec), 0);
    let record = h.adapter.cli_report(&profile.id).expect("recorded at the init");
    assert_eq!(record.cli_version, "2.1.331");
    assert_eq!(record.capabilities.len(), 23, "2.1.331 (V1)");
    stop_and_check(&h, &chat, &mut rec).await;

    // Claude Code updated: one notice for the profile, whatever its chats and turns.
    let newer = h.with_options(Options::default().knob("FAKE_CLAUDE_VERSION", "2.1.400"));
    newer.seed_cli_report(&profile.id, record);
    let mut total = 0;
    let mut changed = Vec::new();
    for _ in 0..2 {
        let (chat, mut rec) = h.open_chat(&newer, &profile, None, Some(h.trusted()));
        chat.launch().await.unwrap();
        chat_idle(&mut rec).await;
        for t in ["hello", "again"] {
            let at = rec.mark();
            chat.send(text(t)).await.unwrap();
            rec.next_kind(at, EventKind::TurnCompleted).await;
        }
        total += notices(&rec);
        changed.extend(rec.seen.iter().filter(|e| e.kind == EventKind::CliVersionChanged).cloned());
        stop_and_check(&h, &chat, &mut rec).await;
    }
    assert_eq!(total, 1, "one notice per profile and version");
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0].payload["version"], "2.1.400");
    assert_eq!(changed[0].payload["previous"], "2.1.331");
    assert_eq!(changed[0].payload["verifiedVersion"], "2.1.331");
    // Another profile of the same CLI hears it too, once.
    let other = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&newer, &other, None, Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let at = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(at, EventKind::TurnCompleted).await;
    let notice = rec.seen.iter().find(|e| e.payload["code"] == "cliVersionChanged").unwrap();
    assert_eq!(notice.payload["message"], "Claude Code updated to 2.1.400; Monolith was verified with 2.1.331");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// F1: a user still on 2.1.330 (the gate admits it) gets no notice without a record, and
/// their update to the verified 2.1.331 moves the record without one.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_older_admitted_cli_and_its_update_to_the_verified_one_give_no_notice() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_VERSION", "2.1.330")).await;
    let profile = h.signed_in_profile().await;
    let notices = |rec: &Recorder| rec.seen.iter().filter(|e| e.payload["code"] == "cliVersionChanged").count();
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(notices(&rec), 0, "nothing updated");
    assert!(!rec.seen.iter().any(|e| e.kind == EventKind::CliVersionChanged));
    let record = h.adapter.cli_report(&profile.id).expect("recorded at the init");
    assert_eq!(record.cli_version, "2.1.330");
    stop_and_check(&h, &chat, &mut rec).await;

    let newer = h.with_options(Options::default());
    newer.seed_cli_report(&profile.id, record);
    let (chat, mut rec) = h.open_chat(&newer, &profile, None, Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let changed = rec.next_kind(from, EventKind::CliVersionChanged).await;
    assert_eq!((&changed.payload["previous"], &changed.payload["version"]), (&"2.1.330".into(), &"2.1.331".into()));
    assert_eq!(notices(&rec), 0, "an update to the verified version is no news");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// W2-05: what Claude Code denies without asking reaches the chat as its own stored event
/// (auto mode's classifier, a deny rule), the call's row fails, the classifier-charges
/// notice carries its code, and the 2.1.330 tools have kinds of their own (E10).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn denials_without_a_card_the_classifier_notice_and_named_tools() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("autodeny ruledeny classifier skill")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let denials = of_kind(&rec, from, &EventKind::PermissionDenied);
    assert_eq!(denials.len(), 2, "one per denied call");
    assert!(denials.iter().all(|d| !d.kind.is_transient()), "stored: the rows survive a reload");
    let by_type = |t: &str| denials.iter().find(|d| d.payload["reasonType"] == t).copied().unwrap();
    let auto = by_type("classifier");
    assert_eq!(auto.payload["toolName"], "Bash");
    assert_eq!(auto.payload["reason"], "The command deletes files outside the working directory");
    assert!(auto.payload["message"].as_str().unwrap().starts_with("Permission to use Bash has been denied"));
    let rule = by_type("rule");
    assert_eq!(rule.payload["toolName"], "Read");
    assert!(rule.payload["reason"].as_str().unwrap().contains("deny rules"));
    for d in &denials {
        let id = d.payload["toolUseId"].as_str().unwrap();
        assert_eq!(d.item_id.as_ref().map(|i| i.as_str()), Some(id));
        assert!(
            of_kind(&rec, from, &EventKind::ToolCallStarted).iter().any(|e| e.payload["toolUseId"] == id),
            "the row exists before its denial"
        );
        assert!(of_kind(&rec, from, &EventKind::ToolCallFailed).iter().any(|e| e.payload["toolUseId"] == id));
    }
    let notice = of_kind(&rec, from, &EventKind::Notification)
        .into_iter()
        .find(|e| e.payload["code"] == "classifierCharges")
        .expect("the classifier-charges notice");
    assert_eq!(notice.payload["level"], "warning");
    let skill =
        of_kind(&rec, from, &EventKind::ToolCallStarted).into_iter().find(|e| e.payload["name"] == "Skill").unwrap();
    assert_eq!(skill.payload["kind"], "skill");
    assert_eq!(skill.payload["input"]["skill"], "review");
    let done = rec.seen[from..].iter().rev().find(|e| e.kind == EventKind::TurnCompleted).unwrap();
    assert_eq!(done.payload["permissionDenials"], 2);
    stop_and_check(&h, &chat, &mut rec).await;
}
