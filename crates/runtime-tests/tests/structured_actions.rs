//! W3-08 end to end with fake-claude: the rename as the CLI's own title
//! (`rename_session`), Take back (`cancel_async_message` and its receipt), Send now (take
//! back, then `priority: "now"`), and `/compact`, `/recap` and `/goal` sent as the user's
//! messages.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use dardanus_adapter_claude::adapter::error_code;
use dardanus_core::{Event, EventKind, SendOutcome, SessionHandle};
use serde_json::{Value, json};

/// The control subtypes fake-claude received on stdin, in order.
fn control_subtypes(h: &Harness) -> Vec<String> {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| l["type"] == "control_request")
        .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
        .collect()
}

fn count(list: &[String], subtype: &str) -> usize {
    list.iter().filter(|s| *s == subtype).count()
}

fn item_id(e: &Event) -> String {
    e.item_id.as_ref().unwrap().as_str().to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_rename_while_running_writes_one_rename_session_and_a_title_event() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    let from = rec.mark();
    assert!(chat.rename("  Release notes for 0.3 ").await.unwrap(), "the running CLI took it");
    let control = control_subtypes(&h);
    assert_eq!(count(&control, "rename_session"), 1, "{control:?}");
    let sent = h.log_events("rename_session");
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0]["title"], "Release notes for 0.3");
    assert_eq!(sent[0]["source"], "host", "the host names itself as the source");
    // The CLI's own record of the title (its transcript exists after the first message).
    assert_eq!(h.log_events("custom_title").last().unwrap()["written"], true);
    let renamed = rec.wait_from(from, "chatRenamed", |e| is_other(e, "chatRenamed")).await;
    assert_eq!(renamed.payload, json!({ "title": "Release notes for 0.3", "source": "user", "cli": true }));
    assert!(!renamed.kind.is_transient(), "stored: the title survives a reload");

    // Bad titles never reach the CLI.
    for bad in ["   ", "a\u{7}b", &"x".repeat(201)] {
        assert!(chat.rename(bad).await.is_err(), "{bad:?}");
    }
    assert_eq!(count(&control_subtypes(&h), "rename_session"), 1);
    stop_and_check(&h, &chat, &mut rec).await;

    // Without a process only Dardanus's title changes: nothing is written.
    let from = rec.mark();
    assert!(!chat.rename("Offline title").await.unwrap());
    assert_eq!(count(&control_subtypes(&h), "rename_session"), 1, "no process, no request");
    let renamed = rec.wait_from(from, "chatRenamed", |e| is_other(e, "chatRenamed")).await;
    assert_eq!(renamed.payload["cli"], false);
    assert_eq!(renamed.payload["title"], "Offline title");

    // A CLI that refuses it: the title still changes in Dardanus.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_RENAME", "error")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    assert!(!chat.rename("Refused").await.unwrap());
    assert_eq!(count(&control_subtypes(&h), "rename_session"), 1, "written once, no retry");
    let renamed = rec.wait_from(from, "chatRenamed", |e| is_other(e, "chatRenamed")).await;
    assert_eq!(renamed.payload["cli"], false);
    chat.terminate().await.unwrap();
}

/// A slow turn, then a second message queued behind it: its `userPrompt`.
async fn queue_one(chat: &dardanus_adapter_claude::structured::ChatSession, rec: &mut Recorder, msg: &str) -> Event {
    let from = rec.mark();
    chat.send(text("slow story")).await.unwrap();
    rec.next_kind(from, EventKind::AgentTextDelta).await;
    assert_eq!(chat.send(text(msg)).await.unwrap(), SendOutcome::Queued);
    rec.wait_from(from, "queued prompt", |e| e.kind == EventKind::UserPrompt && e.payload["queued"] == true).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn take_back_withdraws_a_queued_message_and_removes_it_after_the_receipt() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = rec.mark();
    let queued = queue_one(&chat, &mut rec, "and then this").await;
    let id = item_id(&queued);
    let from = rec.mark();
    chat.take_back(&id).await.unwrap();
    // The receipt came first: the fake withdrew it, then the event names it.
    let receipt = h.log_events("cancel_async_message");
    assert_eq!(receipt.len(), 1);
    assert_eq!(receipt[0]["cancelled"], true);
    let taken = rec.wait_from(from, "taken back", |e| is_other(e, "messageTakenBack")).await;
    assert_eq!(taken.payload, json!({ "itemId": id, "sendNow": false }));
    assert!(!taken.kind.is_transient(), "stored: a replay drops the bubble too");
    // The running turn ends with nothing left to run: one turn only, then idle.
    let done = rec.next_kind(start, EventKind::TurnCompleted).await;
    assert_eq!(done.payload["queuedTurns"], 0);
    rec.wait_from(start, "idle", |e| state(e, "idle")).await;
    assert_eq!(rec.seen[start..].iter().filter(|e| e.kind == EventKind::TurnCompleted).count(), 1);
    assert_eq!(h.log_events("user_message").len(), 2, "both were written; only the first ran");

    // Again: the CLI has nothing with that id (the receipt says false); no event.
    let from = rec.mark();
    let err = chat.take_back(&id).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notQueued"), "{err}");
    let err = chat.take_back("not-a-message").await.unwrap_err();
    assert!(err.to_string().contains("not a message"), "{err}");
    assert_eq!(count(&control_subtypes(&h), "cancel_async_message"), 2, "the invalid id was never sent");
    rec.drain().await;
    assert!(rec.seen[from..].iter().all(|e| !is_other(e, "messageTakenBack")));
    stop_and_check(&h, &chat, &mut rec).await;
    // No process: nothing to take back, nothing written.
    let err = chat.take_back(&id).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notRunning"));
    assert_eq!(count(&control_subtypes(&h), "cancel_async_message"), 2);

    // The CLI read it first: the bubble stays and the message runs.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_CANCEL_ASYNC", "missed")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = rec.mark();
    let queued = queue_one(&chat, &mut rec, "and then this").await;
    let err = chat.take_back(&item_id(&queued)).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notQueued"));
    let first = rec.next_kind(start, EventKind::TurnCompleted).await;
    let at = rec.seen.iter().position(|e| e.seq == first.seq && e.kind == EventKind::TurnCompleted).unwrap();
    rec.wait_from(at + 1, "its own turn", |e| e.kind == EventKind::TurnCompleted).await;
    assert!(rec.seen[start..].iter().all(|e| !is_other(e, "messageTakenBack")));
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn send_now_takes_the_message_back_and_sends_it_with_priority_now() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = rec.mark();
    let queued = queue_one(&chat, &mut rec, "do this first").await;
    let old = item_id(&queued);
    let from = rec.mark();
    let sent = chat.send_now(&old).await.unwrap();
    assert_eq!(sent.outcome, SendOutcome::Sent);
    let new = sent.item_id.unwrap().as_str().to_string();
    assert_ne!(new, old, "a new message, a new id");
    let taken = rec.wait_from(from, "taken back", |e| is_other(e, "messageTakenBack")).await;
    assert_eq!(taken.payload, json!({ "itemId": old, "sendNow": true }));
    let prompt = rec.wait_from(from, "the now prompt", |e| e.kind == EventKind::UserPrompt).await;
    assert_eq!(item_id(&prompt), new);
    assert_eq!(prompt.payload["text"], "do this first");
    assert_eq!(prompt.payload["queued"], false);
    assert_eq!(prompt.payload["priority"], "now");
    // One click: the take back, then the same message with `priority: "now"`.
    assert_eq!(count(&control_subtypes(&h), "cancel_async_message"), 1);
    let users = h.log_events("user_message");
    assert_eq!(users.last().unwrap()["priority"], "now");
    assert_eq!(users.last().unwrap()["origin"], "human");
    assert_eq!(h.log_events("priority_now")[0]["in_turn"], true);
    // The fake interrupts the running turn to read it; the next turn answers it.
    let failed = rec.next_kind(start, EventKind::TurnFailed).await;
    assert_eq!(failed.payload["interrupted"], true);
    assert_eq!(failed.payload["sendNow"], true);
    let done = rec.next_kind(start, EventKind::TurnCompleted).await;
    assert_eq!(done.payload["userMessageIds"], json!([new]));
    rec.wait_from(start, "idle", |e| state(e, "idle")).await;

    // A message the CLI already read cannot be sent now: nothing is written again.
    let before = h.log_events("user_message").len();
    let err = chat.send_now(&new).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notQueued"));
    assert_eq!(h.log_events("user_message").len(), before);
    assert_eq!(count(&control_subtypes(&h), "cancel_async_message"), 1, "not kept: not even asked");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// The reply text of the turn that answered `msg` (its result's last message).
async fn reply_to(chat: &dardanus_adapter_claude::structured::ChatSession, rec: &mut Recorder, msg: &str) -> Value {
    let from = rec.mark();
    chat.send(text(msg)).await.unwrap();
    let prompt = rec.next_kind(from, EventKind::UserPrompt).await;
    assert_eq!(prompt.payload["text"], msg, "sent exactly as typed");
    rec.next_kind(from, EventKind::TurnCompleted).await.payload["lastAssistantMessage"].clone()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn compact_recap_and_goal_go_out_as_the_users_messages() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    reply_to(&chat, &mut rec, "hello").await;

    // Compact now: exactly the dialog's text; the CLI compacts without a model call.
    let from = rec.mark();
    chat.send(text("/compact keep the API notes")).await.unwrap();
    rec.next_kind(from, EventKind::CompactionStarted).await;
    let finished = rec.next_kind(from, EventKind::CompactionFinished).await;
    assert_eq!(finished.payload["trigger"], "manual");
    assert!(finished.payload["preTokens"].as_u64().unwrap() > 0);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let commands = h.log_events("slash_command");
    assert_eq!(commands.len(), 1);
    assert_eq!(
        (commands[0]["command"].clone(), commands[0]["args"].clone()),
        (json!("compact"), json!("keep the API notes"))
    );

    let recap = reply_to(&chat, &mut rec, "/recap").await;
    assert!(recap.as_str().unwrap().starts_with("Recap:"), "{recap}");
    let set = reply_to(&chat, &mut rec, "/goal all tests in test/auth pass").await;
    assert!(set.as_str().unwrap().starts_with("Goal set: all tests in test/auth pass"), "{set}");
    let cleared = reply_to(&chat, &mut rec, "/goal clear").await;
    assert_eq!(cleared, "Goal cleared: all tests in test/auth pass");
    let none = reply_to(&chat, &mut rec, "/goal").await;
    assert_eq!(none, "No goal set");
    let names: Vec<Value> = h.log_events("slash_command").iter().map(|l| l["command"].clone()).collect();
    assert_eq!(names, vec![json!("compact"), json!("recap"), json!("goal"), json!("goal"), json!("goal")]);
    stop_and_check(&h, &chat, &mut rec).await;

    // A compaction that fails says so.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_COMPACT", "failed")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("/compact")).await.unwrap();
    let finished = rec.next_kind(from, EventKind::CompactionFinished).await;
    assert_eq!(finished.payload["failed"], true);
    assert_eq!(h.log_events("slash_command")[0]["args"], "");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat.terminate().await.unwrap();
}
