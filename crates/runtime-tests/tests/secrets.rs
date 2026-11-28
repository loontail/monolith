//! No bridge token (or any token-shaped value) in the CLI's command line, the session's
//! events, the runtime files, fake-claude's record of what it got, or Monolith's own logs
//! at trace level; and nothing of the `initialize` response's `account`
//! but its checked plan (its e-mail and organization name never reach an event or a log
//! line; they stay in the account's facts in memory). Its own test binary: it installs a
//! global log subscriber.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::Write;
use std::sync::Mutex;

use common::chat::{pick, request_id, text};
use common::*;
use monolith_core::{EventKind, SessionHandle};

static LOGS: Mutex<Vec<u8>> = Mutex::new(Vec::new());

struct Capture;

impl Write for Capture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        LOGS.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn no_token_shaped_value_in_argv_events_files_or_logs() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::new("trace"))
        .with_writer(|| Capture)
        .with_ansi(false)
        .init();
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // fake-claude's `initialize` answers with an `account` that carries an e-mail and an
    // organization name beside `subscriptionType` (FAKE_CLAUDE_PLAN: "Claude Max", the display
    // name the real CLI sends).
    let (chat, mut rec) = h.started_chat(&profile).await;
    let started = rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["profileId"], profile.id.as_str(), "the chat's process names its account");
    let plan = rec.wait("accountPlan", |e| is_other(e, "accountPlan")).await;
    assert_eq!(plan.payload, serde_json::json!({ "plan": "max" }), "the plan and nothing else");
    // The e-mail and the organization's name are the account's facts in memory, for its page.
    let facts = h.adapter.account_facts().get(&profile.id).expect("the initialize named them");
    assert_eq!(facts.email.as_deref(), Some("someone@example.invalid"));
    assert_eq!(facts.organization.as_deref(), Some("Example Org (fake)"));
    for f in walk(&h.paths.session_runtime(chat.session_id())) {
        assert!(!has_token_shape(&String::from_utf8_lossy(&std::fs::read(&f).unwrap())), "{}", f.display());
    }
    // A card answered on the control protocol, and one through the bridge's hook.
    for (prompt, option) in [("perm please", "allow-once"), ("elicit", "decline")] {
        let from = rec.mark();
        chat.send(text(prompt)).await.unwrap();
        let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
        chat.answer(request_id(&opened), pick(option)).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
    }
    chat.stop().await.unwrap();
    rec.wait_kind(EventKind::ProcessExited).await;

    // The chat goes on in another account: its copy, its fork and its
    // first message there log no folder, e-mail or message text.
    let other = h.signed_in_profile().await;
    let mut session = h.chat_session(&profile);
    session.id = chat.session_id().clone();
    let source = chat.vendor_session().unwrap();
    session.vendor_sessions[0].vendor_session_id = source.clone();
    monolith_adapter_claude::stage::stage(
        profile.home_dir.as_ref().unwrap(),
        other.home_dir.as_ref().unwrap(),
        &source,
    )
    .unwrap();
    session.move_account(monolith_core::Moving {
        to: other.id.clone(),
        from_name: "Claude Work".into(),
        to_name: "Claude Personal".into(),
        source: Some(source),
        vendor_session: monolith_adapter_claude::adapter::new_vendor_session_id(),
        identity: other.identity_pin.as_ref().map(monolith_adapter_claude::identity::pin_fingerprint),
        at: monolith_core::Timestamp(5),
    });
    let moved = h
        .adapter
        .open_chat(monolith_adapter_claude::structured::ChatRequest {
            start: h.start_request(&other, session),
            trusted_fingerprint: Some(h.trusted()),
            resume: true,
            ultracode: false,
            add_dirs: vec![],
            bypass_opt_in: false,
            extensions: Default::default(),
            probe: false,
        })
        .unwrap();
    let mut moved_rec = Recorder::of(&moved);
    moved.send(text("the private word is quillfeather")).await.unwrap();
    moved_rec.wait_kind(EventKind::TurnCompleted).await;
    moved.stop().await.unwrap();
    moved_rec.wait_kind(EventKind::ProcessExited).await;

    let starts = h.log_events("start");
    assert!(starts.iter().any(|l| l["argv"].as_array().is_some_and(|a| a.iter().any(|x| x == "--settings"))));
    for line in &starts {
        assert!(!has_token_shape(&line["argv"].to_string()), "argv: {}", line["argv"]);
    }
    assert!(!has_token_shape(&std::fs::read_to_string(&h.log).unwrap()), "fake-claude's record");
    for e in &rec.seen {
        let line = serde_json::to_string(e).unwrap();
        assert!(!has_token_shape(&line), "event {:?}", e.kind);
        assert!(!line.contains("example.invalid"), "the account e-mail in event {:?}", e.kind);
        assert!(!line.contains("Example Org"), "the organization name in event {:?}", e.kind);
    }
    let logs = String::from_utf8_lossy(&LOGS.lock().unwrap()).into_owned();
    assert!(logs.contains("chat process started"), "the logs were captured");
    assert!(!has_token_shape(&logs), "a token-shaped value in the logs");
    assert!(!logs.contains("Bearer"), "no authorization header in the logs");
    assert!(!logs.contains("example.invalid"), "the account e-mail in the logs");
    assert!(!logs.contains("Example Org"), "the organization name in the logs");
    assert!(!logs.contains("quillfeather"), "a message's text in the logs");
    for p in [&profile, &other] {
        let folder = p.home_dir.as_ref().unwrap().display().to_string();
        assert!(!logs.contains(&folder), "an account folder in the logs");
    }
}
