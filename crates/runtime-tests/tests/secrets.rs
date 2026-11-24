//! No bridge token (or any token-shaped value) in the CLI's command line, the session's
//! events, the runtime files, fake-claude's record of what it got, or Dardanus's own logs
//! at trace level (brief §9.3, §9.5); and nothing of the `initialize` response's `account`
//! but its checked plan (its e-mail and organization name never reach an event or a log
//! line; profiles.md T12, W3-04). Its own test binary: it installs a global log subscriber.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::Write;
use std::sync::Mutex;

use common::chat::text;
use common::*;
use dardanus_core::{EventKind, SessionHandle, UserInput};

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
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    let runtime = h.paths.session_runtime(s.session_id());
    for f in walk(&runtime) {
        assert!(!has_token_shape(&String::from_utf8_lossy(&std::fs::read(&f).unwrap())), "{}", f.display());
    }
    s.send_input(UserInput::Typed("perm please".into())).await.unwrap();
    let opened = rec.wait_kind(EventKind::InteractionOpened).await;
    let id: dardanus_core::RequestId = serde_json::from_value(opened.payload["request"]["id"].clone()).unwrap();
    s.answer(
        id,
        dardanus_core::InteractionAnswer {
            option_id: Some("allow-once".into()),
            form_values: None,
            message: None,
            destination: None,
            interrupt: false,
        },
    )
    .await
    .unwrap();
    rec.wait_kind(EventKind::TurnCompleted).await;
    s.stop().await.unwrap();
    rec.wait_kind(EventKind::ProcessExited).await;

    // A structured chat: fake-claude's `initialize` answers with an `account` that carries
    // an e-mail and an organization name beside `subscriptionType` (FAKE_CLAUDE_PLAN: "Claude
    // Max", the display name the real CLI sends, F3).
    let (chat, mut chat_rec) = h.started_chat(&profile).await;
    let started = chat_rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["profileId"], profile.id.as_str(), "the chat's process names its account");
    let plan = chat_rec.wait("accountPlan", |e| is_other(e, "accountPlan")).await;
    assert_eq!(plan.payload, serde_json::json!({ "plan": "max" }), "the plan and nothing else");
    chat.send(text("hello")).await.unwrap();
    chat_rec.wait_kind(EventKind::TurnCompleted).await;

    let starts = h.log_events("start");
    assert!(starts.iter().any(|l| l["argv"].as_array().is_some_and(|a| a.iter().any(|x| x == "--settings"))));
    for line in &starts {
        assert!(!has_token_shape(&line["argv"].to_string()), "argv: {}", line["argv"]);
    }
    assert!(!has_token_shape(&std::fs::read_to_string(&h.log).unwrap()), "fake-claude's record");
    for e in &rec.seen {
        assert!(!has_token_shape(&serde_json::to_string(e).unwrap()), "event {:?}", e.kind);
    }
    for e in rec.seen.iter().chain(&chat_rec.seen) {
        let line = serde_json::to_string(e).unwrap();
        assert!(!line.contains("example.invalid"), "the account e-mail in event {:?}", e.kind);
        assert!(!line.contains("Example Org"), "the organization name in event {:?}", e.kind);
    }
    chat.stop().await.unwrap();
    let logs = String::from_utf8_lossy(&LOGS.lock().unwrap()).into_owned();
    assert!(logs.contains("claude session started"), "the logs were captured");
    assert!(!has_token_shape(&logs), "a token-shaped value in the logs");
    assert!(!logs.contains("Bearer"), "no authorization header in the logs");
    assert!(!logs.contains("example.invalid"), "the account e-mail in the logs");
    assert!(!logs.contains("Example Org"), "the organization name in the logs");
}
