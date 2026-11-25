//! Helpers shared by the structured-transport runtime tests (`structured_*.rs`).

use monolith_adapter_claude::structured::{ChatMessage, ChatSession};
use monolith_core::{EventKind, InteractionAnswer, RequestId, SessionHandle};
use serde_json::Value;

use super::{Harness, Recorder};

pub fn pick(id: &str) -> InteractionAnswer {
    InteractionAnswer {
        option_id: Some(id.into()),
        form_values: None,
        message: None,
        destination: None,
        interrupt: false,
    }
}

pub fn text(t: &str) -> ChatMessage {
    ChatMessage { text: t.into(), attachments: vec![] }
}

pub fn request_id(e: &monolith_core::Event) -> RequestId {
    serde_json::from_value(e.payload["request"]["id"].clone()).unwrap()
}

pub fn state(e: &monolith_core::Event, s: &str) -> bool {
    e.kind == EventKind::StatusChanged && e.payload["state"] == s
}

/// What a launch writes to stdin by itself: its handshake and its reads, sorted.
pub const LAUNCH_REQUESTS: [&str; 4] = ["get_context_usage", "get_settings", "initialize", "mcp_status"];

/// Stops the chat and checks the exit cleanup.
pub async fn stop_and_check(h: &Harness, chat: &ChatSession, rec: &mut Recorder) {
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

/// The settings file a running chat was started with (`--settings <file>`).
pub fn launch_settings(start: &Value) -> Value {
    let argv = start["argv"].as_array().unwrap();
    let at = argv.iter().position(|a| a == "--settings").unwrap();
    serde_json::from_str(&std::fs::read_to_string(argv[at + 1].as_str().unwrap()).unwrap()).unwrap()
}

pub fn argv_after(start: &Value, flag: &str) -> Option<String> {
    let argv = start["argv"].as_array().unwrap();
    argv.iter().position(|a| a == flag).and_then(|i| argv.get(i + 1)).and_then(Value::as_str).map(str::to_string)
}
