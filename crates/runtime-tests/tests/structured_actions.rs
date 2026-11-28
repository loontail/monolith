//! End to end with fake-claude: the rename as the CLI's own title
//! (`rename_session`), the first message's generated title (`generate_session_title`), Take back (`cancel_queued`: `cancel_async_message` and its
//! receipt), Send now (the same take back, then `priority: "now"`), and `/compact`,
//! `/recap` and `/goal` sent as the user's messages. Archive: an idle process ends quietly,
//! work is refused with what runs (`chatWorking`'s list)
//! until "Stop and archive", a send that is still launching goes first, and an archived chat
//! takes no message.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{ChatSession, UserAction};
use monolith_core::{Event, EventKind, SendOutcome, SessionHandle};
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

/// The bubble's Take back: the cancel, on the click.
async fn take_back(chat: &ChatSession, id: &str) -> Result<(), monolith_core::CoreError> {
    chat.cancel_queued(&UserAction::clicked("session_cancel_queued"), id).await
}

fn withdrawn(e: &Event) -> bool {
    is_other(e, "messagesCancelled")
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

    // Without a process only Monolith's title changes: nothing is written.
    let from = rec.mark();
    assert!(!chat.rename("Offline title").await.unwrap());
    assert_eq!(count(&control_subtypes(&h), "rename_session"), 1, "no process, no request");
    let renamed = rec.wait_from(from, "chatRenamed", |e| is_other(e, "chatRenamed")).await;
    assert_eq!(renamed.payload["cli"], false);
    assert_eq!(renamed.payload["title"], "Offline title");

    // A CLI that refuses it: the title still changes in Monolith.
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

/// The send of a chat's first message asks for its title (`generate_session_title`): one
/// request, the message as its description and `persist` (the CLI keeps it, `/resume` lists
/// it), on the send's own action. The caller keeps the answer as the stored
/// `chatRenamed {source: "generated"}`; a chat never asks twice, and the CLI's
/// `session_title_changed` is no unknown message.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_first_message_asks_once_for_a_title_the_cli_keeps() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    let first = "fix the flaky login test in the auth module\nand tell me what broke";
    chat.send(text(first)).await.unwrap();
    let by = UserAction::clicked("session_send");
    let title = chat.generate_title(&by, first).await;
    assert_eq!(title.as_deref(), Some("Fix the flaky login test"));
    assert_eq!(count(&control_subtypes(&h), "generate_session_title"), 1);
    let asked = h.log_events("generate_session_title");
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0]["persist"], true, "the CLI keeps the title as the conversation's own");
    assert_eq!(asked[0]["bytes"], first.len(), "the whole message is the description");
    assert_eq!(h.log_events("ai_title").last().unwrap()["written"], true, "the transcript has it");
    chat.keep_generated_title(title.as_deref().unwrap());
    let renamed = rec.wait_from(from, "chatRenamed", |e| is_other(e, "chatRenamed")).await;
    assert_eq!(renamed.payload, json!({ "title": "Fix the flaky login test", "source": "generated", "cli": true }));
    assert!(!renamed.kind.is_transient(), "stored: the title survives a reload");
    rec.next_kind(from, EventKind::TurnCompleted).await;

    // Once per chat: a later call writes nothing.
    assert_eq!(chat.generate_title(&by, "and now the second message").await, None);
    assert_eq!(count(&control_subtypes(&h), "generate_session_title"), 1, "never asked twice");
    // A rename the CLI reports back, like the generated title: no warning.
    assert!(chat.rename("Login test").await.unwrap());
    rec.wait_from(from, "the rename", |e| is_other(e, "chatRenamed") && e.payload["source"] == "user").await;
    rec.drain().await;
    let unknown: Vec<_> = rec.seen.iter().filter(|e| e.payload["code"] == "unknownMessage").collect();
    assert!(unknown.is_empty(), "{unknown:?}");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A title the CLI refuses or does not make: `None`, one request, no retry, no event.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_title_the_cli_does_not_make_changes_nothing() {
    for mode in ["error", "none"] {
        let h = Harness::new(Options::default().knob("FAKE_CLAUDE_TITLE", mode)).await;
        let profile = h.signed_in_profile().await;
        let (chat, mut rec) = h.started_chat(&profile).await;
        let from = rec.mark();
        chat.send(text("write the release notes for version three")).await.unwrap();
        let by = UserAction::clicked("session_send");
        assert_eq!(chat.generate_title(&by, "write the release notes for version three").await, None, "{mode}");
        assert_eq!(count(&control_subtypes(&h), "generate_session_title"), 1, "{mode}: written once");
        rec.next_kind(from, EventKind::TurnCompleted).await;
        rec.drain().await;
        assert!(rec.seen[from..].iter().all(|e| !is_other(e, "chatRenamed")), "{mode}");
        assert!(rec.seen[from..].iter().all(|e| e.payload["subtype"] != "generate_session_title"), "{mode}: silent");
        stop_and_check(&h, &chat, &mut rec).await;
    }

    // No process ready (none started): nothing is written.
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    stop_and_check(&h, &chat, &mut rec).await;
    let by = UserAction::clicked("session_send");
    assert_eq!(chat.generate_title(&by, "a message that never went out").await, None);
    assert_eq!(count(&control_subtypes(&h), "generate_session_title"), 0);
}

/// A slow turn, then a second message queued behind it: its `userPrompt`.
async fn queue_one(chat: &ChatSession, rec: &mut Recorder, msg: &str) -> Event {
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
    take_back(&chat, &id).await.unwrap();
    // The receipt came first: the fake withdrew it, then the event names it.
    let receipt = h.log_events("cancel_async_message");
    assert_eq!(receipt.len(), 1);
    assert_eq!(receipt[0]["cancelled"], true);
    let taken = rec.wait_from(from, "taken back", withdrawn).await;
    assert_eq!(taken.payload, json!({ "itemIds": [id], "reason": "takenBack" }));
    assert!(!taken.kind.is_transient(), "stored: a replay drops the bubble too");
    // The running turn ends with nothing left to run: one turn only, then idle.
    let done = rec.next_kind(start, EventKind::TurnCompleted).await;
    assert_eq!(done.payload["queuedTurns"], 0);
    rec.wait_from(start, "idle", |e| state(e, "idle")).await;
    assert_eq!(rec.seen[start..].iter().filter(|e| e.kind == EventKind::TurnCompleted).count(), 1);
    assert_eq!(h.log_events("user_message").len(), 2, "both were written; only the first ran");

    // Again, or an id that never waited: refused without a write; no event.
    let from = rec.mark();
    for id in [id.as_str(), "not-a-message"] {
        let err = take_back(&chat, id).await.unwrap_err();
        assert_eq!(error_code(&err), Some("notQueued"), "{err}");
    }
    assert_eq!(count(&control_subtypes(&h), "cancel_async_message"), 1, "one request per take back");
    rec.drain().await;
    assert!(rec.seen[from..].iter().all(|e| !withdrawn(e)));
    stop_and_check(&h, &chat, &mut rec).await;
    // No process: nothing to take back, nothing written.
    let err = take_back(&chat, &id).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notRunning"));
    assert_eq!(count(&control_subtypes(&h), "cancel_async_message"), 1);

    // The CLI read it first: the bubble stays and the message runs.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_CANCEL_ASYNC", "missed")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = rec.mark();
    let queued = queue_one(&chat, &mut rec, "and then this").await;
    let err = take_back(&chat, &item_id(&queued)).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notQueued"));
    assert_eq!(count(&control_subtypes(&h), "cancel_async_message"), 1, "asked once");
    let first = rec.next_kind(start, EventKind::TurnCompleted).await;
    let at = rec.seen.iter().position(|e| e.seq == first.seq && e.kind == EventKind::TurnCompleted).unwrap();
    rec.wait_from(at + 1, "its own turn", |e| e.kind == EventKind::TurnCompleted).await;
    assert!(rec.seen[start..].iter().all(|e| !withdrawn(e)));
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
    let taken = rec.wait_from(from, "taken back", withdrawn).await;
    assert_eq!(taken.payload, json!({ "itemIds": [old], "reason": "sendNow" }));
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

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_send_now_the_running_turn_reads_stops_nothing() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_SEND_NOW", "fold")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = rec.mark();
    let queued = queue_one(&chat, &mut rec, "do this first").await;
    let new = chat.send_now(&item_id(&queued)).await.unwrap().item_id.unwrap().as_str().to_string();
    // The CLI reads it in the running turn (it moved that turn's work to the background).
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while h.log_events("priority_now").is_empty() {
        assert!(std::time::Instant::now() < deadline, "the message never reached the CLI");
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert_eq!(h.log_events("priority_now")[0]["fold"], true);
    // The user stops that turn: its end is Stop's, not a Send now's interrupt.
    chat.interrupt().await.unwrap();
    let failed = rec.next_kind(start, EventKind::TurnFailed).await;
    assert_eq!(failed.payload["interrupted"], true);
    assert!(failed.payload.get("sendNow").is_none(), "{}", failed.payload);
    assert!(failed.payload["userMessageIds"].as_array().unwrap().contains(&json!(new)), "{}", failed.payload);
    rec.wait_from(start, "idle", |e| state(e, "idle")).await;
    assert!(rec.seen[start..].iter().all(|e| e.kind != EventKind::TurnCompleted), "no turn of its own");
    chat.terminate().await.unwrap();
}

/// The reply text of the turn that answered `msg` (its result's last message).
async fn reply_to(chat: &ChatSession, rec: &mut Recorder, msg: &str) -> Value {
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

/// Archive on the click.
fn archive_click() -> UserAction {
    UserAction::clicked("session_archive")
}

/// Waits until the chat's process holds `what` (the facts come with the turn's last events).
async fn held(chat: &ChatSession, what: &str) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while !chat.close_facts().is_some_and(|f| f.held_by().contains(&what)) {
        assert!(std::time::Instant::now() < deadline, "{what} never held the chat: {:?}", chat.close_facts());
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn archive_ends_an_idle_process_quietly_and_the_chat_takes_no_message_until_unarchived() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    reply_to(&chat, &mut rec, "hello").await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;

    let stdin = h.log_events("stdin").len();
    let from = rec.mark();
    chat.archive(&archive_click(), false).await.unwrap();
    assert!(chat.archived());
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["exitCode"], 0, "it ended on its own, not through the job");
    assert_eq!(exit.payload["stopRequested"], true);
    assert_eq!(h.log_events("stdin").len(), stdin, "nothing written: the input closed");

    // An archived chat starts no process for a message, a retry or a command.
    let starts = h.chat_starts().len();
    let err = chat.send(text("one more thing")).await.unwrap_err();
    assert_eq!(error_code(&err), Some("chatArchived"), "{err}");
    assert_eq!(h.chat_starts().len(), starts, "no launch");
    assert!(!chat.is_running());

    // Unarchive writes nothing and starts nothing; the next message resumes the chat.
    chat.unarchive();
    assert!(!chat.archived());
    assert_eq!(h.chat_starts().len(), starts);
    let reply = reply_to(&chat, &mut rec, "one more thing").await;
    assert!(reply.is_string(), "{reply}");
    assert_eq!(h.chat_starts().len(), starts + 1);
    chat.terminate().await.unwrap();

    // A chat without a process is archived at once.
    let (fresh, _rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    fresh.archive(&archive_click(), false).await.unwrap();
    assert!(fresh.archived() && !fresh.is_running());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn archive_refuses_work_with_what_runs_and_stop_ends_it_first() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;

    // A turn: refused and named, nothing stops, the chat stays.
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow story")).await.unwrap();
    rec.next_kind(from, EventKind::AgentTextDelta).await;
    assert_eq!(chat.archive(&archive_click(), false).await.unwrap_err(), ["turn"]);
    assert!(!chat.archived() && chat.is_running());
    assert_eq!(h.log_events("interrupt").len(), 0, "nothing stopped");
    // "Stop and archive": the turn stops as Stop does, then the chat is archived.
    chat.archive(&archive_click(), true).await.unwrap();
    assert!(chat.archived());
    rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(h.log_events("interrupt").len(), 1, "the turn was interrupted first");
    assert!(!chat.is_running());

    // A pending wakeup and a watcher hold an idle process: refused and named.
    for (prompt, what) in [("wakeup please", "schedule"), ("watcher please", "watcher")] {
        let (chat, mut rec) = h.started_chat(&profile).await;
        let from = rec.mark();
        chat.send(text(prompt)).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
        held(&chat, what).await;
        assert_eq!(chat.archive(&archive_click(), false).await.unwrap_err(), [what], "{what}");
        assert!(!chat.archived() && chat.is_running(), "{what}: still there");
        let from = rec.mark();
        chat.archive(&archive_click(), true).await.unwrap();
        rec.next_kind(from, EventKind::ProcessExited).await;
        assert!(chat.archived(), "{what}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn archive_waits_for_a_send_that_is_still_launching_the_cli() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // The launch checks the sign-in first (seconds); the chat says `starting` meanwhile.
    let slow = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH_DELAY_MS", "1500"));
    let (chat, mut rec) = h.open_chat(&slow, &profile, None, Some(h.trusted()));
    let (sent, archived) = tokio::join!(chat.send(text("slow story")), async {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        assert_eq!(chat.state(), "starting", "the launch is under way");
        assert!(!chat.is_running(), "no process yet");
        chat.archive(&archive_click(), false).await
    });
    assert_eq!(sent.unwrap(), SendOutcome::Sent);
    assert_eq!(archived.unwrap_err(), ["turn"], "the message went first and its turn counts");
    assert!(!chat.archived());
    let from = rec.mark();
    chat.archive(&archive_click(), true).await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    assert!(chat.archived());
}
