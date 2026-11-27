//! The shared close predicate `may_close` and what closes a chat's process with it (W2-03,
//! docs/design/chat-structured.md §1): "Stop idle chats of <account>" when the profile cap
//! refuses a launch (BT-10, the click part), the chats that are never closable (an open
//! card, a pending control request, background work, an ambient watcher, a wakeup), and
//! app exit (BT-15). fake-claude in `-p` stream-json mode on pipes, the real locks.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;
use std::time::{Duration, Instant};

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{ChatSession, EXIT_GRACE, UserAction, end_all};
use monolith_core::{EventKind, SendOutcome, SessionHandle};

/// A started chat that has answered one message and is idle again.
async fn idle_chat(h: &Harness, profile: &monolith_core::Profile, message: &str) -> (ChatSession, Recorder) {
    let (chat, mut rec) = h.started_chat(profile).await;
    let from = rec.mark();
    chat.send(text(message)).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    (chat, rec)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn four_idle_chats_and_a_fifth_launch_close_only_on_the_click() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let mut chats = Vec::new();
    for i in 0..4 {
        chats.push(idle_chat(&h, &profile, &format!("hello {i}")).await);
    }
    let (fifth, mut fifth_rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    let err = fifth.launch().await.unwrap_err();
    assert_eq!(error_code(&err), Some("profileBusy"), "{err}");

    // Nothing closes on its own: the refusal only lists what could be stopped.
    tokio::time::sleep(Duration::from_millis(800)).await;
    for (chat, _) in &chats {
        assert!(chat.is_running(), "a chat closed without the user's click");
        assert!(chat.may_close(), "{:?}", chat.close_facts());
    }

    // The click: every checked chat's stdin closes (no stdin bytes), then the launch once.
    let stdin_before = h.log_events("stdin").len();
    let marks: Vec<usize> = chats.iter().map(|(_, r)| r.mark()).collect();
    let by = UserAction::clicked("profile_stop_idle_chats");
    for (chat, _) in &chats {
        assert!(chat.close_idle(&by).await, "an idle chat is closable");
    }
    for (chat, _) in &chats {
        assert!(chat.wait_stopped(Duration::from_secs(8)).await, "the chat ended after its input closed");
    }
    for ((_, rec), from) in chats.iter_mut().zip(marks) {
        let exit = rec.next_kind(from, EventKind::ProcessExited).await;
        assert_eq!(exit.payload["exitCode"], 0, "it ended on its own, not through the job");
        assert_eq!(exit.payload["stopRequested"], true);
        rec.wait_from(from, "exited", |e| state(e, "exited")).await;
    }
    assert_eq!(h.log_events("stdin").len(), stdin_before, "closing stdin writes nothing");
    assert_eq!(h.adapter.locks().running(&profile.id), 0, "the slots are free");
    fifth.launch().await.unwrap();
    chat_idle(&mut fifth_rec).await;
    fifth.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn busy_chats_are_never_closable_and_not_idle_closed() {
    let h = Harness::new(
        Options { chat_idle_exit: Some(Duration::from_millis(600)), ..Options::default() }
            .knob("FAKE_CLAUDE_CONTROL_DELAY_MS", "1500"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let by = UserAction::clicked("profile_stop_idle_chats");

    // An open card.
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    rec.next_kind(from, EventKind::InteractionOpened).await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let facts = chat.close_facts().unwrap();
    assert!(facts.open_cards == 1 && !facts.may_close(), "{facts:?}");
    assert!(!chat.close_idle(&by).await, "a chat with an open card is never closed");
    assert!(chat.is_running(), "nor idle-closed");
    chat.terminate().await.unwrap();

    // A control request that waits for its response.
    let (chat, _rec) = h.started_chat(&profile).await;
    let (applied, ()) = tokio::join!(chat.set_model(Some("other-model".into())), async {
        tokio::time::sleep(Duration::from_millis(400)).await;
        let facts = chat.close_facts().unwrap();
        // At least the set_model; under load the launch's get_settings readback may still wait too.
        assert!(facts.control_requests >= 1 && !facts.may_close(), "{facts:?}");
        assert!(!chat.close_idle(&by).await, "a chat with a pending control request is never closed");
    });
    assert_eq!(applied.unwrap().as_str(), "now");
    assert!(chat.is_running());
    chat.terminate().await.unwrap();

    // Background work: a background shell, an ambient watcher, a scheduled wakeup.
    for (prompt, what) in [("bgshell please", "background"), ("watcher please", "ambient"), ("wakeup please", "wakeup")]
    {
        let (chat, mut rec) = h.started_chat(&profile).await;
        let from = rec.mark();
        chat.send(text(prompt)).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
        rec.wait_from(from, "idle", |e| state(e, "idle")).await;
        let before = chat.timer_wakeups();
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let facts = chat.close_facts().unwrap();
        assert!(!facts.may_close(), "{what}: {facts:?}");
        match what {
            "background" => assert_eq!(facts.background_tasks, 1),
            "ambient" => {
                assert_eq!(facts.background_tasks, 1, "ambient tasks count");
                let set = rec.seen[from..].iter().rfind(|e| e.kind == EventKind::BackgroundTasksChanged).unwrap();
                assert_eq!(set.payload["tasks"].as_array().unwrap().len(), 0, "the event lists no ambient task");
            }
            _ => assert_eq!((facts.scheduled, facts.schedule_unknown), (1, false), "the wakeup is pending (W2-10)"),
        }
        assert!(!chat.close_idle(&by).await, "{what}: never closed");
        assert!(chat.is_running(), "{what}: not idle-closed past the idle ceiling");
        assert!(chat.timer_wakeups() - before <= 2, "{what}: the timer does not spin");
        chat.terminate().await.unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn four_working_chats_leave_nothing_to_close() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let mut chats = Vec::new();
    for i in 0..4 {
        let (chat, mut rec) = h.started_chat(&profile).await;
        let from = rec.mark();
        chat.send(text(&format!("lengthy reply {i}"))).await.unwrap();
        rec.wait_from(from, "working", |e| state(e, "working")).await;
        chats.push((chat, rec));
    }
    let (fifth, _rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    let err = fifth.launch().await.unwrap_err();
    assert_eq!(error_code(&err), Some("profileBusy"));
    for (chat, _) in &chats {
        assert!(!chat.may_close(), "a working chat is not closable: {:?}", chat.close_facts());
    }
    for (chat, _) in &chats {
        chat.terminate().await.unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn app_exit_ends_three_live_chats_within_3_s_without_a_job_kill() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let mut recs = Vec::new();
    let mut chats: Vec<Arc<ChatSession>> = Vec::new();
    for i in 0..2 {
        let (chat, rec) = idle_chat(&h, &profile, &format!("hello {i}")).await;
        chats.push(Arc::new(chat));
        recs.push(rec);
    }
    // The third works: the user's confirmed quit interrupts its turn first.
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("lengthy reply")).await.unwrap();
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    chats.push(Arc::new(chat));
    recs.push(rec);
    let marks: Vec<usize> = recs.iter().map(Recorder::mark).collect();

    let started = Instant::now();
    let by = UserAction::clicked("app_quit");
    let killed = end_all(&chats, Some(&by), EXIT_GRACE).await;
    let took = started.elapsed();
    assert_eq!(killed, 0, "no job kill");
    assert!(took < Duration::from_secs(3), "the chats took {took:?} to end");
    for (rec, from) in recs.iter_mut().zip(marks) {
        let exit = rec.next_kind(from, EventKind::ProcessExited).await;
        assert_eq!(exit.payload["exitCode"], 0, "{}", exit.payload);
    }
    for chat in &chats {
        assert!(!chat.is_running());
    }

    // An exit that is not the user's writes nothing: stdin closes, no interrupt.
    let (chat, mut rec) = idle_chat(&h, &profile, "hello again").await;
    let chat = Arc::new(chat);
    let stdin = h.log_events("stdin").len();
    let from = rec.mark();
    assert_eq!(end_all(std::slice::from_ref(&chat), None, EXIT_GRACE).await, 0);
    assert_eq!(rec.next_kind(from, EventKind::ProcessExited).await.payload["exitCode"], 0);
    assert_eq!(h.log_events("stdin").len(), stdin, "nothing written");
}

/// F19 (V1 Part D): a process whose input closed may live on for as long as a background
/// shell runs. The idle ceiling, "Stop idle chats" and eviction end it through the job after
/// the grace, and the exit counts as theirs. Closing the input writes nothing (C4).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_process_that_outlives_its_closed_input_ends_through_the_job() {
    let options = Options {
        chat_idle_exit: Some(Duration::from_millis(600)),
        stop_grace: Some(Duration::from_millis(1500)),
        ..Options::default()
    };
    let h = Harness::new(options.knob("FAKE_CLAUDE_EOF_LINGER_MS", "60000")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = idle_chat(&h, &profile, "hello").await;
    let from = rec.mark();
    rec.wait_from(0, "the idle ceiling", |e| e.kind == EventKind::Other("idleExit".into())).await;
    let stdin = h.log_events("stdin").len();
    let started = Instant::now();
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    let took = started.elapsed();
    assert!(took < Duration::from_secs(6), "the job ended it after the grace, not {took:?}");
    assert_eq!((&exit.payload["idleExit"], &exit.payload["stopRequested"]), (&true.into(), &false.into()));
    assert!(exit.payload["error"].is_null(), "an idle exit is no failure: {}", exit.payload);
    rec.wait_from(from, "exited", |e| state(e, "exited")).await;
    assert!(!chat.is_running());
    assert_eq!(h.log_events("stdin").len(), stdin, "closing the input writes nothing");

    // "Stop idle chats" and eviction (the same close).
    let options = Options { stop_grace: Some(Duration::from_millis(1500)), ..Options::default() };
    let h = Harness::new(options.knob("FAKE_CLAUDE_EOF_LINGER_MS", "60000")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = idle_chat(&h, &profile, "hello").await;
    rec.wait_from(0, "the CLI's idle state", |e| {
        e.kind == EventKind::SessionStateChanged && e.payload["state"] == "idle"
    })
    .await;
    let stdin = h.log_events("stdin").len();
    let from = rec.mark();
    assert!(chat.close_idle(&UserAction::clicked("profile_stop_idle_chats")).await);
    assert!(chat.wait_stopped(Duration::from_secs(6)).await, "within the grace and the job's end");
    assert_eq!(rec.next_kind(from, EventKind::ProcessExited).await.payload["stopRequested"], true);
    assert_eq!(h.log_events("stdin").len(), stdin);
}

/// F19: Stop and quit with a running background shell. The CLI stays up, silent, after its
/// input ends (V1, d2-stdin-closed); the job ends it and every chat's wait is one grace.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stop_and_quit_never_wait_for_a_background_shell() {
    let h = Harness::new(Options { stop_grace: Some(Duration::from_millis(1500)), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = idle_chat(&h, &profile, "bgshell please").await;
    let from = rec.mark();
    let started = Instant::now();
    chat.stop().await.unwrap();
    assert!(started.elapsed() < Duration::from_secs(6), "Stop took {:?}", started.elapsed());
    assert!(!chat.is_running());
    assert_eq!(rec.next_kind(from, EventKind::ProcessExited).await.payload["stopRequested"], true);
    assert_eq!(h.log_events("eof_linger").len(), 1, "the CLI outlived its input");

    let mut chats = Vec::new();
    for _ in 0..3 {
        let (chat, _rec) = idle_chat(&h, &profile, "bgshell please").await;
        chats.push(Arc::new(chat));
    }
    let stdin = h.log_events("stdin").len();
    let started = Instant::now();
    let killed = end_all(&chats, None, EXIT_GRACE).await;
    let took = started.elapsed();
    assert!(took < EXIT_GRACE + Duration::from_secs(2), "one grace for all, not {took:?}");
    assert!(killed <= 3 && chats.iter().all(|c| !c.is_running()));
    assert_eq!(h.log_events("stdin").len(), stdin, "nothing written");
}

/// A CLI that reads no more input (a hung event loop) while a long message is on its way: the
/// pipe holds about 4 KiB, so the write blocks. The send, Stop and the user's quit still end
/// within their bounds, the job ends the process, and the message says it was not sent.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_cli_that_reads_no_input_holds_up_neither_stop_nor_quit() {
    let options = Options {
        stop_grace: Some(Duration::from_millis(1500)),
        chat_input_wait: Some(Duration::from_millis(500)),
        chat_control_timeout: Some(Duration::from_millis(1500)),
        ..Options::default()
    };
    let h = Harness::new(options).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = idle_chat(&h, &profile, "deaf from now on").await;
    assert_eq!(h.log_events("stdin_deaf").len(), 1);
    let from = rec.mark();
    let started = Instant::now();
    // 200 KiB of text: far more than the pipe holds.
    assert_eq!(chat.send(text(&"x".repeat(200 << 10))).await.unwrap(), SendOutcome::Sent);
    assert!(started.elapsed() < Duration::from_secs(5), "the send took {:?}", started.elapsed());
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    // The composer's Stop: the interrupt cannot be read; the error says so (the window then
    // offers "Stop now"), within the control bound.
    let started = Instant::now();
    let unanswered = chat.interrupt().await.unwrap_err();
    assert_eq!(error_code(&unanswered), Some("interruptUnanswered"), "{unanswered}");
    assert!(started.elapsed() < Duration::from_secs(5), "the interrupt took {:?}", started.elapsed());
    let started = Instant::now();
    chat.stop().await.unwrap();
    let took = started.elapsed();
    assert!(took < Duration::from_secs(10), "Stop took {took:?}");
    assert!(!chat.is_running());
    assert_eq!(rec.next_kind(from, EventKind::ProcessExited).await.payload["stopRequested"], true);
    rec.wait_from(from, "inputNotSent", |e| e.kind == EventKind::Warning && e.payload["code"] == "inputNotSent").await;

    // The user's quit: the interrupt cannot be written either; the job ends what is left.
    let (chat, _rec) = idle_chat(&h, &profile, "deaf once more").await;
    chat.send(text(&"y".repeat(200 << 10))).await.unwrap();
    let chats = vec![Arc::new(chat)];
    let started = Instant::now();
    let killed = end_all(&chats, Some(&UserAction::clicked("app_quit")), EXIT_GRACE).await;
    let took = started.elapsed();
    assert!(killed <= 1, "{killed}");
    assert!(took < EXIT_GRACE + Duration::from_secs(5), "the quit took {took:?}");
    assert!(chats.iter().all(|c| !c.is_running()));
}
