//! Continue in another account end to end on the structured transport, against fake-claude with
//! two account folders that hold canary credential files (docs/design/redesign/accounts-settings.md
//! 6.6, 6.12): the desktop's steps (the copy into the target's own folder, the row in the target
//! account) as `session_continue` takes them, then the chat as the desktop opens it. Nothing is
//! launched or written to a CLI by the move; the user's first message launches `--resume <source>
//! --fork-session --session-id <assigned>` with the target's `CLAUDE_CONFIG_DIR`; the source's
//! transcript and the canaries stay byte-identical; the init guard in its three cases; the old
//! conversation is never resumed in the new account; back again; a pending branch; `/clear`; a
//! fork written with its first message; the target's own cap.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::path::{Path, PathBuf};

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::{error_code, new_vendor_session_id};
use monolith_adapter_claude::identity::pin_fingerprint;
use monolith_adapter_claude::stage;
use monolith_adapter_claude::structured::{ChatRequest, ChatSession};
use monolith_adapter_claude::vendor;
use monolith_core::{EventKind, ForkKind, ForkOrigin, MoveState, Moving, Profile, Session, SessionHandle, Timestamp};
use serde_json::Value;

const CANARY: &str = "canary: never copied, changed or listed";

/// The transcript of conversation `id` in an account's `projects\` folder.
fn transcript(config: &Path, id: &str) -> Option<PathBuf> {
    stage::find_transcript(config, id).ok()
}

fn sha256(path: &Path) -> String {
    stage::hash_file(path).unwrap()
}

fn config(p: &Profile) -> PathBuf {
    p.home_dir.clone().unwrap()
}

/// Two signed-in accounts, each with a canary credential file of its own.
async fn accounts(h: &Harness) -> (Profile, Profile) {
    let a = h.signed_in_profile().await;
    let b = h.signed_in_profile().await;
    for p in [&a, &b] {
        std::fs::write(config(p).join(".credentials.json"), CANARY).unwrap();
    }
    (a, b)
}

/// Every file name under an account folder (relative, `/`-separated).
fn files(dir: &Path) -> Vec<String> {
    walk(dir).into_iter().map(|p| p.strip_prefix(dir).unwrap().display().to_string().replace('\\', "/")).collect()
}

fn canaries_intact(a: &Profile, b: &Profile) {
    for p in [a, b] {
        assert_eq!(std::fs::read_to_string(config(p).join(".credentials.json")).unwrap(), CANARY);
    }
    let target_files = files(&config(b));
    assert_eq!(target_files.iter().filter(|f| f.ends_with(".credentials.json")).count(), 1, "{target_files:?}");
}

/// The desktop's move (6.6.3 steps 7 and 10): the conversation copied into `to`'s folder, the
/// chat's row in `to` with a new conversation id assigned there.
fn moved(mut session: Session, from: &Profile, to: &Profile, source: Option<&str>) -> Session {
    if let Some(src) = source {
        stage::stage(&config(from), &config(to), src).unwrap();
    }
    session.move_account(Moving {
        to: to.id.clone(),
        from_name: "Claude Work".into(),
        to_name: "Claude Personal".into(),
        source: source.map(str::to_string),
        vendor_session: new_vendor_session_id(),
        identity: to.identity_pin.as_ref().map(pin_fingerprint),
        at: Timestamp(5),
    });
    session.moves.last_mut().unwrap().seq = 9;
    session
}

/// Opens `session` in `profile` as the desktop does at the first message after a move.
fn open(h: &Harness, profile: &Profile, session: Session) -> (ChatSession, Recorder) {
    let chat = h
        .adapter
        .open_chat(ChatRequest {
            start: h.start_request(profile, session),
            trusted_fingerprint: Some(h.trusted()),
            resume: true,
            ultracode: false,
            add_dirs: vec![],
            bypass_opt_in: false,
            extensions: Default::default(),
            probe: false,
        })
        .unwrap();
    let rec = Recorder::of(&chat);
    (chat, rec)
}

/// A chat of `profile` with one finished turn: its stored session, conversation and transcript.
async fn source_chat(h: &Harness, profile: &Profile) -> (Session, String, PathBuf) {
    let (chat, mut rec) = h.started_chat(profile).await;
    let from = rec.mark();
    chat.send(text("remember the word lantern")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let id = chat.vendor_session().unwrap();
    let file = transcript(&config(profile), &id).expect("the source's transcript");
    let mut session = h.chat_session(profile);
    session.id = chat.session_id().clone();
    session.vendor_sessions[0].vendor_session_id = id.clone();
    session.vendor_sessions[0].profile_id = Some(profile.id.clone());
    stop_and_check(h, &chat, &mut rec).await;
    (session, id, file)
}

fn argv(start: &Value) -> Vec<String> {
    start["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect()
}

/// What the fake read on stdin from the process `pid`.
fn stdin_of(h: &Harness, pid: &Value) -> Vec<String> {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| &l["pid"] == pid)
        .map(|l| l["type"].as_str().unwrap_or("").to_string())
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_first_message_forks_the_copy_in_the_new_accounts_own_folder() {
    let h = Harness::new(Options::default()).await;
    let (a, b) = accounts(&h).await;
    let (session, source, source_file) = source_chat(&h, &a).await;
    let before = sha256(&source_file);
    let launches = h.chat_starts().len();
    let target_before = files(&config(&b));

    // The move launches nothing and writes nothing to a CLI.
    let session = moved(session, &a, &b, Some(&source));
    assert_eq!(h.chat_starts().len(), launches, "nothing launched by the move");
    let copy = transcript(&config(&b), &source).expect("the copy in the target's folder");
    assert_eq!(sha256(&copy), before);
    let added: Vec<String> = files(&config(&b)).into_iter().filter(|f| !target_before.contains(f)).collect();
    let folder = copy.parent().unwrap().file_name().unwrap().to_string_lossy().into_owned();
    assert!(!added.is_empty());
    assert!(
        added.iter().all(|f| f.starts_with(&format!("projects/{folder}/{source}"))),
        "only the conversation's files were added: {added:?}"
    );
    canaries_intact(&a, &b);
    // The old conversation is never resumed in the new account, though its copy is there.
    assert!(!h.adapter.is_resumable(&session, &b, &source));
    let assigned = session.assigned_vendor().unwrap().to_string();
    assert_eq!(h.adapter.resume_target(&session, &b).as_deref(), Some(assigned.as_str()));

    let (chat, mut rec) = open(&h, &b, session);
    let from = rec.mark();
    chat.send(text("and what was the word?")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["fork"]["source"], source.as_str());
    assert_eq!(started.payload["fork"]["move"], true);
    let start = h.chat_starts().last().cloned().unwrap();
    assert_eq!(start["env"]["CLAUDE_CONFIG_DIR"], config(&b).display().to_string(), "the target's folder");
    let args = argv(&start);
    let at = args.iter().position(|a| a == "--resume").expect("--resume");
    assert_eq!(args[at..at + 5], ["--resume", source.as_str(), "--fork-session", "--session-id", assigned.as_str()]);
    assert_eq!(args.iter().filter(|a| *a == "--resume").count(), 1);
    // The init names the assigned id: the guard carries on; the answer knows the conversation.
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    assert_eq!(init.payload["vendorSessionId"], assigned.as_str());
    assert_eq!(init.payload["assigned"], true);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let pid = started.payload["pid"].clone();
    assert_eq!(stdin_of(&h, &pid).iter().filter(|t| *t == "user").count(), 1, "only the user's message");
    let own = transcript(&config(&b), &assigned).expect("the fork's transcript in the target");
    let text_now = std::fs::read_to_string(own).unwrap();
    assert!(text_now.contains("lantern") && text_now.contains("what was the word"));
    // The source is exactly as it was; nothing went into the source account.
    assert_eq!(sha256(&source_file), before);
    assert!(transcript(&config(&a), &assigned).is_none());
    canaries_intact(&a, &b);

    // From now on it resumes its own conversation in the target, never forking again.
    chat.stop().await.unwrap();
    let from = rec.mark();
    chat.send(text("go on")).await.unwrap();
    assert!(rec.next_kind(from, EventKind::ProcessStarted).await.payload["fork"].is_null());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(argv_after(h.chat_starts().last().unwrap(), "--resume").as_deref(), Some(assigned.as_str()));
    assert_eq!(sha256(&source_file), before);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// The init guard of a moved chat: the source's id (the CLI did not fork) stops it with
/// `continueFailed`, nothing of the init is adopted, and its launches are refused until undone.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_cli_that_did_not_fork_is_stopped_with_continue_failed() {
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_FORK_KEEPS_ID", "1").knob("FAKE_CLAUDE_STREAM_INIT", "start"),
    )
    .await;
    let (a, b) = accounts(&h).await;
    let (session, source, source_file) = source_chat(&h, &a).await;
    let before = sha256(&source_file);
    let session = moved(session, &a, &b, Some(&source));
    let assigned = session.assigned_vendor().unwrap().to_string();
    let (chat, mut rec) = open(&h, &b, session);
    chat.launch().await.unwrap();
    let failed = rec
        .wait("continueFailed", |e| e.kind == EventKind::TurnFailed && e.payload["subtype"] == "continueFailed")
        .await;
    assert_eq!(failed.payload["cause"], "start");
    // The account it went to: the line names it, and the summary is offered there (R11).
    assert_eq!(failed.payload["account"]["id"], b.id.as_str());
    let message = failed.payload["message"].as_str().unwrap();
    assert!(!message.contains("another account") && !message.contains("other account"), "{message}");
    let init = rec.wait_kind(EventKind::VendorSessionStarted).await;
    assert!(init.payload.get("vendorSessionId").is_none(), "the source's id is not adopted: {}", init.payload);
    let exit = rec.wait_kind(EventKind::ProcessExited).await;
    assert_eq!(exit.payload["refused"], "continueFailed");
    assert_eq!(chat.vendor_session().as_deref(), Some(assigned.as_str()));
    assert_eq!(sha256(&source_file), before);
    let launches = h.chat_starts().len();
    let refused = chat.send(text("again")).await.unwrap_err();
    assert_eq!(error_code(&refused), Some("continueFailed"));
    assert_eq!(h.chat_starts().len(), launches, "no new process");
}

/// The init guard's other new id: the CLI forked under an id of its own; the chat adopts it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_fork_under_an_id_the_cli_chose_is_adopted() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_FORK_IGNORES_SESSION_ID", "1")).await;
    let (a, b) = accounts(&h).await;
    let (session, source, _) = source_chat(&h, &a).await;
    let session = moved(session, &a, &b, Some(&source));
    let assigned = session.assigned_vendor().unwrap().to_string();
    let (chat, mut rec) = open(&h, &b, session);
    let from = rec.mark();
    chat.send(text("hello from the new account")).await.unwrap();
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    let chosen = init.payload["vendorSessionId"].as_str().unwrap().to_string();
    assert!(chosen != assigned && chosen != source);
    assert_eq!(init.payload["assigned"], false);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat.stop().await.unwrap();
    let from = rec.mark();
    chat.send(text("again")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(argv_after(h.chat_starts().last().unwrap(), "--resume").as_deref(), Some(chosen.as_str()));
    chat.terminate().await.unwrap();
}

/// A → B → A: the second move forks B's own conversation in A; A's first one stays untouched,
/// and is never resumed as the chat's current one.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn there_and_back_again() {
    let h = Harness::new(Options::default()).await;
    let (a, b) = accounts(&h).await;
    let (session, first, first_file) = source_chat(&h, &a).await;
    let first_hash = sha256(&first_file);
    let session = moved(session, &a, &b, Some(&first));
    let in_b = session.assigned_vendor().unwrap().to_string();
    let (chat, mut rec) = open(&h, &b, session.clone());
    let from = rec.mark();
    chat.send(text("in B")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
    // What the desktop stored meanwhile: the CLI took the move.
    let mut session = session;
    session.moves.last_mut().unwrap().state = MoveState::Done;
    let session = moved(session, &b, &a, Some(&in_b));
    let back = session.assigned_vendor().unwrap().to_string();
    assert!(!h.adapter.is_resumable(&session, &a, &in_b), "B's conversation is forked in A, not resumed");
    assert_eq!(h.adapter.resume_target(&session, &a).as_deref(), Some(back.as_str()), "its own new one");
    let (chat, mut rec) = open(&h, &a, session);
    let from = rec.mark();
    chat.send(text("back in A")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["fork"]["source"], in_b.as_str());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let start = h.chat_starts().last().cloned().unwrap();
    assert_eq!(start["env"]["CLAUDE_CONFIG_DIR"], config(&a).display().to_string());
    let own = transcript(&config(&a), &back).expect("the fork in A");
    let text_now = std::fs::read_to_string(own).unwrap();
    assert!(text_now.contains("in B") && text_now.contains("back in A") && text_now.contains("lantern"));
    assert_eq!(sha256(&first_file), first_hash, "A's first conversation is untouched");
    canaries_intact(&a, &b);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A chat that was itself a branch whose fork was still to be made moves with its parent's
/// conversation; the branch's own fork is not made any more.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_pending_branch_moves_with_its_parents_conversation() {
    let h = Harness::new(Options::default()).await;
    let (a, b) = accounts(&h).await;
    let (parent, parent_vendor, parent_file) = source_chat(&h, &a).await;
    let before = sha256(&parent_file);
    let mut branch = h.chat_session(&a);
    branch.parent_session_id = Some(parent.id.clone());
    branch.fork = Some(ForkOrigin {
        parent: parent.id.clone(),
        parent_profile: a.id.clone(),
        parent_vendor_session: parent_vendor.clone(),
        fork_point_seq: 3,
        parent_title: "The parent".into(),
        kind: ForkKind::Branch,
        at: Timestamp(2),
        failed: false,
    });
    assert!(branch.pending_fork().is_some());
    let session = moved(branch, &a, &b, Some(&parent_vendor));
    assert!(session.pending_fork().is_none());
    let (chat, mut rec) = open(&h, &b, session);
    let from = rec.mark();
    chat.send(text("the branch goes on in B")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["fork"]["source"], parent_vendor.as_str());
    assert_eq!(started.payload["fork"]["move"], true);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(sha256(&parent_file), before);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// After `/clear` the chat follows a newer conversation: that one is what moves.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn after_clear_the_newer_conversation_moves() {
    let h = Harness::new(Options::default()).await;
    let (a, b) = accounts(&h).await;
    let (chat, mut rec) = h.started_chat(&a).await;
    let from = rec.mark();
    chat.send(text("first conversation")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let first = chat.vendor_session().unwrap();
    let from = rec.mark();
    chat.send(text("/clear")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let from = rec.mark();
    chat.send(text("second conversation")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let second = chat.vendor_session().unwrap();
    assert_ne!(first, second, "the chat moved on");
    stop_and_check(&h, &chat, &mut rec).await;
    let mut session = h.chat_session(&a);
    session.id = chat.session_id().clone();
    session.vendor_sessions[0].vendor_session_id = first.clone();
    session.record_vendor_session(&second, None, Timestamp(4), &a.id);
    // The newest one Monolith may resume in the source account.
    assert_eq!(h.adapter.resume_target(&session, &a).as_deref(), Some(second.as_str()));
    let session = moved(session, &a, &b, Some(&second));
    let (chat, mut rec) = open(&h, &b, session);
    let from = rec.mark();
    chat.send(text("where were we?")).await.unwrap();
    assert_eq!(rec.next_kind(from, EventKind::ProcessStarted).await.payload["fork"]["source"], second.as_str());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A CLI that writes a fork's transcript with its first message: a launch that ended before it
/// forks the copy again.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_fork_written_with_its_first_message_is_made_again() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_FORK_TRANSCRIPT", "first-message")).await;
    let (a, b) = accounts(&h).await;
    let (session, source, _) = source_chat(&h, &a).await;
    let session = moved(session, &a, &b, Some(&source));
    let assigned = session.assigned_vendor().unwrap().to_string();
    let (chat, mut rec) = open(&h, &b, session);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    chat.stop().await.unwrap();
    assert!(!vendor::has_transcript(&config(&b), &assigned));
    let from = rec.mark();
    chat.send(text("the first message")).await.unwrap();
    assert_eq!(rec.next_kind(from, EventKind::ProcessStarted).await.payload["fork"]["source"], source.as_str());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(vendor::has_transcript(&config(&b), &assigned));
    chat.terminate().await.unwrap();
}

/// Nothing said yet: the chat starts a conversation of its own in the new account, no fork.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_fresh_chat_starts_its_own_conversation_there() {
    let h = Harness::new(Options::default()).await;
    let (a, b) = accounts(&h).await;
    let session = moved(h.chat_session(&a), &a, &b, None);
    let assigned = session.assigned_vendor().unwrap().to_string();
    let (chat, mut rec) = open(&h, &b, session);
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert!(started.payload["fork"].is_null());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(argv_after(h.chat_starts().last().unwrap(), "--session-id").as_deref(), Some(assigned.as_str()));
    assert!(vendor::has_transcript(&config(&b), &assigned));
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A target without a sign-in refuses the launch before anything starts; the target's own cap
/// counts, never the source account's chats.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_target_signs_in_and_its_own_cap_counts() {
    let h = Harness::new(Options { cap: 1, ..Options::default() }).await;
    let (a, b) = accounts(&h).await;
    let (session, source, _) = source_chat(&h, &a).await;
    let session = moved(session, &a, &b, Some(&source));
    let mut signed_out = b.clone();
    signed_out.identity_pin = None;
    let (chat, _rec) = open(&h, &signed_out, session.clone());
    let refused = chat.send(text("hi")).await.unwrap_err();
    assert_eq!(error_code(&refused), Some("notSignedIn"));
    // A running chat of the source account takes nothing of the target's room.
    let (a_chat, mut a_rec) = h.started_chat(&a).await;
    let (chat, mut rec) = open(&h, &b, session.clone());
    let from = rec.mark();
    chat.send(text("hi")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    // A second chat of the target is over its cap of one.
    let (other, _orec) = open(&h, &b, h.chat_session(&b));
    let busy = other.launch().await.unwrap_err();
    assert_eq!(error_code(&busy), Some("profileBusy"));
    stop_and_check(&h, &chat, &mut rec).await;
    stop_and_check(&h, &a_chat, &mut a_rec).await;
}
