//! The dev raw capture (`MONOLITH_DEV_CAPTURE=1`, debug builds): every stream-json line
//! of a chat lands in `<MONOLITH_HOME>\captures\<session>.ndjson`, without the account of
//! the `initialize` response and without the rest of `get_settings`. Its own test binary,
//! since the switch is the process environment.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::*;
use monolith_adapter_claude::structured::ChatMessage;
use monolith_core::{EventKind, SessionHandle};
use serde_json::Value;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_capture_holds_both_directions_without_the_account_or_settings_values() {
    // SAFETY: the only test of this binary; nothing else reads the environment meanwhile.
    unsafe { std::env::set_var(monolith_adapter_claude::capture::ENV, "1") };
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(ChatMessage { text: "hello think".into(), attachments: vec![] }).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    chat.stop().await.unwrap();
    let file = monolith_adapter_claude::capture::path(&h.paths, chat.session_id());
    let text = std::fs::read_to_string(&file).unwrap();
    let lines: Vec<Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    let dir = |d: &str| lines.iter().filter(|l| l["dir"] == d).count();
    assert!(dir("in") >= 3 && dir("out") > 10, "in {} out {}", dir("in"), dir("out"));
    let kind = |l: &Value| l["line"]["type"].as_str().unwrap_or("").to_string();
    assert!(lines.iter().any(|l| l["dir"] == "in" && kind(l) == "user"), "the user line");
    assert!(lines.iter().any(|l| l["dir"] == "out" && kind(l) == "result"), "the result");
    assert!(lines.iter().any(|l| l["dir"] == "out" && kind(l) == "stream_event"), "the partial messages");
    assert!(!text.contains("example.invalid"), "the account e-mail is cut");
    assert!(!text.contains("fake-secret-value"), "settings values are cut");
    assert!(text.contains("\"apiKeySource\""), "the account keeps only apiKeySource");
    // Release builds compile the capture out (`capture::AVAILABLE`; a unit test checks it).
}
