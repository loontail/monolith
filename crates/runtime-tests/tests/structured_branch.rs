//! "Branch chat" end to end on the structured transport, against fake-claude: a
//! branch's first launch forks its parent's conversation into its own (`--resume <parent>
//! --fork-session --session-id <own>`), a branch from an earlier answer resuming at its entry
//! (`--resume-session-at <uuid>`), the init guard in its three cases, the parent's transcript
//! unchanged, nothing written before the user's message, and a fork made again when the
//! branch's own conversation has no transcript yet.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::path::{Path, PathBuf};

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{ChatRequest, ChatSession, FORBIDDEN_FLAGS, STREAM_FLAGS};
use monolith_adapter_claude::vendor;
use monolith_core::{EventKind, ForkKind, ForkOrigin, Profile, Session, SessionHandle, Timestamp};
use serde_json::Value;

/// The transcript of conversation `id` in the profile's own `projects\` folder.
fn transcript(config: &Path, id: &str) -> Option<PathBuf> {
    std::fs::read_dir(config.join("projects"))
        .ok()?
        .flatten()
        .map(|e| e.path().join(format!("{id}.jsonl")))
        .find(|p| p.is_file())
}

fn sha256(path: &Path) -> String {
    monolith_adapter_claude::attachments::sha256_hex(&std::fs::read(path).unwrap())
}

/// A branch of `parent`: a new stored chat of the same profile whose fork origin names the
/// parent's conversation (what the desktop's `session_branch` stores).
fn branch_of(h: &Harness, profile: &Profile, parent: &Session, parent_vendor: &str) -> Session {
    let mut s = h.chat_session(profile);
    s.parent_session_id = Some(parent.id.clone());
    s.fork = Some(ForkOrigin {
        parent: parent.id.clone(),
        parent_profile: profile.id.clone(),
        parent_vendor_session: parent_vendor.to_string(),
        fork_point_seq: 7,
        resume_at: None,
        parent_title: "The parent".into(),
        kind: ForkKind::Branch,
        at: Timestamp(2),
        failed: false,
    });
    s
}

/// Opens `session` as a trusted chat, as the desktop does for a branch (its cost so far is
/// the parent's: `resume`).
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

/// A parent chat with one finished turn: its session, its conversation id and transcript.
async fn parent(h: &Harness, profile: &Profile) -> (ChatSession, Recorder, String, PathBuf) {
    let (chat, mut rec) = h.started_chat(profile).await;
    let from = rec.mark();
    chat.send(text("remember the word lantern")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let id = chat.vendor_session().unwrap();
    let file = transcript(profile.home_dir.as_ref().unwrap(), &id).expect("the parent's transcript");
    (chat, rec, id, file)
}

fn argv(start: &Value) -> Vec<String> {
    start["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect()
}

/// What the fake read on stdin from the process `pid`: `type` and request `subtype`.
fn stdin_of(h: &Harness, pid: &Value) -> Vec<(String, Option<String>)> {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| &l["pid"] == pid)
        .map(|l| (l["type"].as_str().unwrap_or("").to_string(), l["subtype"].as_str().map(str::to_string)))
        .collect()
}

fn parent_session(h: &Harness, profile: &Profile, chat: &ChatSession) -> Session {
    let mut s = h.chat_session(profile);
    s.id = chat.session_id().clone();
    s
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_branch_forks_its_parent_into_its_own_conversation_and_leaves_the_parent_untouched() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let config = profile.home_dir.clone().unwrap();
    let (parent_chat, _prec, source, parent_file) = parent(&h, &profile).await;
    let before = sha256(&parent_file);

    let branch = branch_of(&h, &profile, &parent_session(&h, &profile, &parent_chat), &source);
    let own = branch.vendor_sessions[0].vendor_session_id.clone();
    let (chat, mut rec) = open(&h, &profile, branch);
    // The click's launch: the parent keeps running beside it (its conversation is not locked).
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    assert!(parent_chat.is_running(), "the parent's process is not touched");
    let started = rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["fork"]["source"], source.as_str());
    assert_eq!(started.payload["resumed"], true);
    assert_eq!(started.payload["vendorSessionId"], own.as_str());

    // The arguments: the stream flags first, then the fork in one piece, the mode passed,
    // no forbidden flag.
    let starts = h.chat_starts();
    let args = argv(starts.last().unwrap());
    assert_eq!(&args[..STREAM_FLAGS.len()], STREAM_FLAGS);
    let at = args.iter().position(|a| a == "--resume").expect("--resume");
    assert_eq!(args[at..at + 5], ["--resume", source.as_str(), "--fork-session", "--session-id", own.as_str()]);
    assert_eq!(args.iter().filter(|a| *a == "--resume").count(), 1);
    assert_eq!(argv_after(starts.last().unwrap(), "--permission-mode").as_deref(), Some("default"));
    assert!(!args.iter().any(|a| FORBIDDEN_FLAGS.contains(&a.as_str())), "{args:?}");
    // Nothing reached the CLI without the user's message: the launch's handshake only.
    let pid = started.payload["pid"].clone();
    assert!(stdin_of(&h, &pid).iter().all(|(t, _)| t == "control_request"), "{:?}", stdin_of(&h, &pid));

    // The fork is the branch's own conversation, holding the parent's history.
    let own_file = transcript(&config, &own).expect("the fork's transcript");
    assert!(std::fs::read_to_string(&own_file).unwrap().contains("lantern"));

    // The user's first message: the init reports the assigned id (the guard carries on).
    let from = rec.mark();
    chat.send(text("and now in the branch")).await.unwrap();
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    assert_eq!(init.payload["vendorSessionId"], own.as_str());
    assert_eq!(init.payload["assigned"], true);
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["costUsd"].is_null(), "the first total includes the parent's: no delta ({})", done.payload);
    assert_eq!(chat.vendor_session().as_deref(), Some(own.as_str()));
    assert_eq!(stdin_of(&h, &pid).iter().filter(|(t, _)| t == "user").count(), 1, "only the user's message");

    // The parent's transcript is exactly as it was.
    assert_eq!(sha256(&parent_file), before, "the source transcript is unchanged");
    assert!(!std::fs::read_to_string(&parent_file).unwrap().contains("in the branch"));

    // From now on the branch resumes its own conversation; it never forks again.
    chat.stop().await.unwrap();
    let from = rec.mark();
    chat.send(text("still the branch")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert!(started.payload["fork"].is_null());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let args = argv(h.chat_starts().last().unwrap());
    assert_eq!(argv_after(h.chat_starts().last().unwrap(), "--resume").as_deref(), Some(own.as_str()));
    assert!(!args.iter().any(|a| a == "--fork-session"), "{args:?}");
    assert_eq!(sha256(&parent_file), before);
    parent_chat.stop().await.unwrap();
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A branch from an earlier answer (what `session_branch` stores for Fork under an answer that
/// is not the latest turn's closing one): the first launch resumes the parent at that answer's
/// transcript entry, `--resume-session-at <uuid>` before `--session-id`, and the fork keeps the
/// conversation up to there: the first turn, not the second.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_branch_from_an_earlier_answer_resumes_the_parent_at_its_entry() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let config = profile.home_dir.clone().unwrap();
    let (parent_chat, mut prec, source, parent_file) = parent(&h, &profile).await;
    let answer = prec
        .seen
        .iter()
        .rfind(|e| e.kind == EventKind::AgentText && e.payload["parentToolUseId"].is_null())
        .expect("the first turn's answer")
        .clone();
    let entry = answer.payload["uuid"].as_str().expect("the answer names its transcript entry").to_string();
    let from = prec.mark();
    parent_chat.send(text("now the word marigold")).await.unwrap();
    prec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(std::fs::read_to_string(&parent_file).unwrap().contains("marigold"));
    let before = sha256(&parent_file);

    let mut branch = branch_of(&h, &profile, &parent_session(&h, &profile, &parent_chat), &source);
    branch.fork.as_mut().unwrap().resume_at = Some(entry.clone());
    let own = branch.vendor_sessions[0].vendor_session_id.clone();
    let (chat, mut rec) = open(&h, &profile, branch);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let started = rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["fork"]["source"], source.as_str());
    assert_eq!(started.payload["fork"]["resumeAt"], entry.as_str());
    let args = argv(h.chat_starts().last().unwrap());
    let at = args.iter().position(|a| a == "--resume").expect("--resume");
    assert_eq!(
        args[at..at + 7],
        [
            "--resume",
            source.as_str(),
            "--fork-session",
            "--resume-session-at",
            entry.as_str(),
            "--session-id",
            own.as_str()
        ]
    );
    assert!(!args.iter().any(|a| FORBIDDEN_FLAGS.contains(&a.as_str())), "{args:?}");

    // The fork holds the first turn up to that answer's entry, and nothing of the second (a word
    // fake-claude's filler never says, so only the second message can bring it).
    let kept = std::fs::read_to_string(transcript(&config, &own).expect("the fork's transcript")).unwrap();
    assert!(kept.contains("lantern") && kept.contains(&entry), "{kept}");
    assert!(!kept.contains("marigold"), "{kept}");

    // The user's message goes on in the branch's own conversation; the parent is untouched.
    let from = rec.mark();
    chat.send(text("and now in the branch")).await.unwrap();
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    assert_eq!(init.payload["vendorSessionId"], own.as_str());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(sha256(&parent_file), before, "the source transcript is unchanged");
    parent_chat.stop().await.unwrap();
    stop_and_check(&h, &chat, &mut rec).await;
}

/// The init guard, the parent's id: a CLI that did not fork is stopped through the job before
/// anything but the launch's handshake reached it; nothing of its init is adopted, and the
/// branch never launches again.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_init_guard_stops_a_cli_that_kept_the_parents_conversation() {
    // The init at start: the verdict comes before any user message.
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_FORK_KEEPS_ID", "1").knob("FAKE_CLAUDE_STREAM_INIT", "start"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (parent_chat, _prec, source, parent_file) = parent(&h, &profile).await;
    let before = sha256(&parent_file);
    let branch = branch_of(&h, &profile, &parent_session(&h, &profile, &parent_chat), &source);
    let own = branch.vendor_sessions[0].vendor_session_id.clone();
    let (chat, mut rec) = open(&h, &profile, branch);
    chat.launch().await.unwrap();

    let failed =
        rec.wait("forkFailed", |e| e.kind == EventKind::TurnFailed && e.payload["subtype"] == "forkFailed").await;
    assert!(failed.payload["message"].as_str().unwrap().contains("did not start a new conversation"));
    let init = rec.wait_kind(EventKind::VendorSessionStarted).await;
    assert!(init.payload.get("vendorSessionId").is_none(), "the parent's id is not adopted: {}", init.payload);
    assert_eq!(init.payload["forkFailed"], true);
    let exit = rec.wait_kind(EventKind::ProcessExited).await;
    assert_eq!(exit.payload["refused"], "forkFailed");
    rec.wait("error", |e| state(e, "error") && e.payload["reason"] == "forkFailed").await;
    assert_eq!(chat.vendor_session().as_deref(), Some(own.as_str()), "still the assigned id");
    let pid = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap().payload["pid"].clone();
    assert!(stdin_of(&h, &pid).iter().all(|(t, _)| t == "control_request"), "{:?}", stdin_of(&h, &pid));
    assert_eq!(sha256(&parent_file), before);

    // The next message is refused before anything starts.
    let launches = h.chat_starts().len();
    let refused = chat.send(text("try again")).await.unwrap_err();
    assert_eq!(error_code(&refused), Some("forkFailed"));
    assert_eq!(h.chat_starts().len(), launches, "no new process");
    assert_eq!(sha256(&parent_file), before);
}

/// The same guard with 2.1.330's per-message init: the verdict comes with the first
/// message's init, so that message already reached the CLI; the process is stopped there
/// and nothing it printed after the init shows in the branch.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn with_per_message_init_the_guard_stops_at_the_first_messages_init() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_FORK_KEEPS_ID", "1")).await;
    let profile = h.signed_in_profile().await;
    let (parent_chat, _prec, source, _file) = parent(&h, &profile).await;
    let branch = branch_of(&h, &profile, &parent_session(&h, &profile, &parent_chat), &source);
    let own = branch.vendor_sessions[0].vendor_session_id.clone();
    let (chat, mut rec) = open(&h, &profile, branch);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let from = rec.mark();
    chat.send(text("hello branch")).await.unwrap();
    rec.wait_from(from, "forkFailed", |e| e.kind == EventKind::TurnFailed && e.payload["subtype"] == "forkFailed")
        .await;
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["refused"], "forkFailed");
    rec.drain().await;
    assert!(
        !rec.seen[from..].iter().any(|e| e.kind == EventKind::AgentText || e.kind == EventKind::TurnCompleted),
        "the parent conversation's answer is not shown here"
    );
    assert_eq!(chat.vendor_session().as_deref(), Some(own.as_str()));
    let refused = chat.send(text("again")).await.unwrap_err();
    assert_eq!(error_code(&refused), Some("forkFailed"));
}

/// The init guard, another new id: the CLI forked under an id of its own choosing; the
/// branch adopts it and resumes it from then on.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_init_guard_adopts_an_id_the_cli_chose_for_the_fork() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_FORK_IGNORES_SESSION_ID", "1")).await;
    let profile = h.signed_in_profile().await;
    let (parent_chat, _prec, source, parent_file) = parent(&h, &profile).await;
    let before = sha256(&parent_file);
    let branch = branch_of(&h, &profile, &parent_session(&h, &profile, &parent_chat), &source);
    let own = branch.vendor_sessions[0].vendor_session_id.clone();
    let (chat, mut rec) = open(&h, &profile, branch);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let from = rec.mark();
    chat.send(text("hello from the branch")).await.unwrap();
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    let chosen = init.payload["vendorSessionId"].as_str().unwrap().to_string();
    assert!(chosen != own && chosen != source, "{chosen}");
    assert_eq!(init.payload["assigned"], false);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(chat.vendor_session().as_deref(), Some(chosen.as_str()));

    chat.stop().await.unwrap();
    let from = rec.mark();
    chat.send(text("back again")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let last = h.chat_starts().last().cloned().unwrap();
    assert_eq!(argv_after(&last, "--resume").as_deref(), Some(chosen.as_str()));
    assert!(!argv(&last).iter().any(|a| a == "--fork-session"));
    assert_eq!(sha256(&parent_file), before);
    chat.terminate().await.unwrap();
}

/// A branch whose process ended before its own conversation had a transcript (a CLI that
/// writes the fork with its first message) forks again at its next launch.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_branch_without_a_transcript_of_its_own_forks_again() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_FORK_TRANSCRIPT", "first-message")).await;
    let profile = h.signed_in_profile().await;
    let config = profile.home_dir.clone().unwrap();
    let (parent_chat, _prec, source, parent_file) = parent(&h, &profile).await;
    let before = sha256(&parent_file);
    let branch = branch_of(&h, &profile, &parent_session(&h, &profile, &parent_chat), &source);
    let own = branch.vendor_sessions[0].vendor_session_id.clone();
    let (chat, mut rec) = open(&h, &profile, branch);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    chat.stop().await.unwrap();
    assert!(!vendor::has_transcript(&config, &own));

    let from = rec.mark();
    chat.send(text("the first message")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["fork"]["source"], source.as_str());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let own_file = transcript(&config, &own).expect("written with the first message");
    let text_now = std::fs::read_to_string(&own_file).unwrap();
    assert!(text_now.contains("lantern") && text_now.contains("the first message"));
    assert_eq!(sha256(&parent_file), before);

    chat.stop().await.unwrap();
    let from = rec.mark();
    chat.send(text("and on")).await.unwrap();
    assert!(rec.next_kind(from, EventKind::ProcessStarted).await.payload["fork"].is_null());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(argv_after(h.chat_starts().last().unwrap(), "--resume").as_deref(), Some(own.as_str()));
    chat.terminate().await.unwrap();
}

/// A fork the CLI has no transcript for is refused before anything starts; so is a fork of a
/// conversation the chat's stored origin does not name.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_fork_needs_the_parents_transcript_in_the_accounts_own_folder() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let parent = h.chat_session(&profile);
    let gone = monolith_adapter_claude::adapter::new_vendor_session_id();
    let (chat, _rec) = open(&h, &profile, branch_of(&h, &profile, &parent, &gone));
    let refused = chat.launch().await.unwrap_err();
    assert_eq!(error_code(&refused), Some("noTranscript"), "{refused}");
    assert!(h.chat_starts().is_empty(), "nothing started");

    // The launch request itself cannot name another conversation than the stored origin.
    let mut req = monolith_adapter_claude::adapter::LaunchRequest {
        start: h.start_request(&profile, branch_of(&h, &profile, &parent, &gone)),
        resume: None,
        fork: Some(monolith_adapter_claude::adapter::new_vendor_session_id()),
    };
    let e = h.adapter.check_fork_source(
        req.fork.as_deref().unwrap(),
        &req.start.session,
        &profile,
        &req.start.session.vendor_sessions[0].vendor_session_id,
    );
    assert_eq!(e.unwrap_err().code(), "refused");
    req.fork = Some(r"C:\elsewhere\x.jsonl".into());
    let e = h.adapter.check_fork_source(req.fork.as_deref().unwrap(), &req.start.session, &profile, "own");
    assert_eq!(e.unwrap_err().code(), "invalid", "never a path");
}
