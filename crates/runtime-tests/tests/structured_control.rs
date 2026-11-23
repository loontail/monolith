//! Chats on the structured transport end to end: host-to-CLI control requests (interrupt,
//! model, mode, effort and Ultracode, Auto) and that they reach the CLI only from the
//! user's calls.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use dardanus_adapter_claude::adapter::error_code;
use dardanus_adapter_claude::structured::{Applied, ReadRequest, UserAction};
use dardanus_core::{EventKind, SessionHandle};
use serde_json::{Value, json};

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn interrupt_ends_the_turn_and_keeps_the_process() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert!(chat.interrupt().await.is_err(), "nothing to interrupt while idle");
    let pid = chat.pid().unwrap();
    let from = rec.mark();
    chat.send(text("slow story")).await.unwrap();
    rec.next_kind(from, EventKind::AgentTextDelta).await;
    chat.interrupt().await.unwrap();
    let err = chat.interrupt().await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert!(err == "interruptSent" || err == "noTurnRunning", "{err}");
    let failed = rec.next_kind(from, EventKind::TurnFailed).await;
    assert_eq!(failed.payload["subtype"], "error_during_execution");
    assert_eq!(failed.payload["interrupted"], true);
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    assert_eq!(chat.pid(), Some(pid), "the process stays");

    // An interrupt while a card is open cancels the request (the CLI withdraws it).
    let from = rec.mark();
    chat.send(text("perm then stop")).await.unwrap();
    rec.next_kind(from, EventKind::InteractionOpened).await;
    chat.interrupt().await.unwrap();
    let closed = rec.next_kind(from, EventKind::InteractionClosed).await;
    assert_eq!(closed.payload["reason"], "cancelled");
    rec.next_kind(from, EventKind::TurnFailed).await;
    assert_eq!(h.log_events("permission_cancelled").len(), 1);

    let from = rec.mark();
    chat.send(text("hello again")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn model_and_mode_changes_use_control_requests_while_running() {
    // The chat stops before its first message and is sent to later (BT-07).
    let h = Harness::new(until_bt07(Options::default())).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert_eq!(chat.set_model(Some("other-model".into())).await.unwrap().as_str(), "now");
    assert_eq!(h.log_events("set_model")[0]["model"], "other-model");
    assert_eq!(chat.set_permission_mode("acceptEdits").await.unwrap().as_str(), "now");
    assert_eq!(h.log_events("set_permission_mode")[0]["mode"], "acceptEdits");
    assert!(chat.set_permission_mode("bypassPermissions").await.is_err(), "never offered");
    assert!(chat.set_model(Some("--bare".into())).await.is_err());
    chat.stop().await.unwrap();
    // Without a process both apply at the next launch.
    assert_eq!(chat.set_permission_mode("plan").await.unwrap().as_str(), "nextStart");
    let from = rec.mark();
    chat.send(text("hi")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let argv: Vec<Value> = h.chat_starts()[1]["argv"].as_array().unwrap().clone();
    let pos = |flag: &str| argv.iter().position(|a| a == flag).unwrap();
    assert_eq!(argv[pos("--permission-mode") + 1], "plan");
    assert_eq!(argv[pos("--model") + 1], "other-model");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_model_catalog_effort_and_ultracode_come_from_the_cli() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // No process yet: the choice is kept for the start and nothing is written.
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    let r = chat.apply_settings(Some("high".into()), true).await.unwrap();
    assert_eq!(r.applied, Applied::NextStart);
    assert!(r.effective.is_none());
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let start = h.chat_starts().last().unwrap().clone();
    assert_eq!(argv_after(&start, "--effort").as_deref(), Some("high"), "the level stays the level");
    assert_eq!(launch_settings(&start)["ultracode"], true, "Ultracode with a level goes in the settings");

    // The catalog of the initialize response: Fable, effort levels per model, Auto.
    let models = rec.wait("models", |e| is_other(e, "modelsChanged")).await;
    let list = models.payload["models"].as_array().unwrap();
    let fable = list.iter().find(|m| m["value"] == "fable").expect("Fable is listed");
    assert_eq!(fable["displayName"], "Fable 5.2");
    assert!(fable["supportedEffortLevels"].as_array().unwrap().iter().any(|l| l == "xhigh"));
    assert_eq!(list.iter().find(|m| m["value"] == "haiku").unwrap()["supportsAutoMode"], false);
    assert!(!models.payload.to_string().contains("example.invalid"), "nothing of the account is kept");
    // The launch read the applied effort back (get_settings), and only that.
    let reported = rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    assert_eq!(reported.payload, json!({ "effort": "high", "ultracode": true }));

    // A live change sends both keys, then reads back what the CLI applies.
    let from = rec.mark();
    let r = chat.apply_settings(Some("low".into()), false).await.unwrap();
    assert_eq!(r.applied, Applied::Now);
    let effective = r.effective.unwrap();
    assert_eq!((effective.effort.as_deref(), effective.ultracode), (Some("low"), Some(false)));
    let sent = h.log_events("apply_flag_settings");
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0]["keys"], json!(["effortLevel", "ultracode"]), "only these two keys, both every time");
    assert_eq!(sent[0]["effortLevel"], "low");
    let changed = rec.wait_from(from, "effortChanged", |e| is_other(e, "effortChanged")).await;
    assert_eq!(changed.payload["applied"], "now");
    assert_eq!(changed.payload["effective"]["effort"], "low");
    // Back to the model's default with Ultracode on: `effortLevel: null`, `ultracode: true`.
    chat.apply_settings(None, true).await.unwrap();
    let sent = h.log_events("apply_flag_settings");
    assert_eq!((sent[1]["effortLevel"].clone(), sent[1]["ultracode"].clone()), (Value::Null, json!(true)));
    assert!(chat.apply_settings(Some("ultra".into()), false).await.is_err(), "only the known levels");
    assert_eq!(h.log_events("apply_flag_settings").len(), 2, "a refused value is never sent");
    // get_settings carries env values: none of them reaches an event.
    rec.drain().await;
    assert!(rec.seen.iter().all(|e| !e.payload.to_string().contains("fake-secret-value")));
    stop_and_check(&h, &chat, &mut rec).await;

    // Ultracode without a level of its own starts as `--effort ultracode`.
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    chat.apply_settings(None, true).await.unwrap();
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let start = h.chat_starts().last().unwrap().clone();
    assert_eq!(argv_after(&start, "--effort").as_deref(), Some("ultracode"));
    assert!(launch_settings(&start).get("ultracode").is_none());
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn control_requests_reach_the_cli_only_from_the_users_calls() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello think")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    let control = |h: &Harness| -> Vec<String> {
        h.log_events("stdin")
            .into_iter()
            .filter(|l| l["type"] == "control_request")
            .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
            .collect()
    };
    // The launch: its handshake and one read-only settings query; nothing else by itself.
    assert_eq!(control(&h), vec!["initialize", "get_settings"]);
    chat.apply_settings(Some("max".into()), false).await.unwrap();
    chat.set_permission_mode("plan").await.unwrap();
    assert_eq!(
        control(&h),
        vec!["initialize", "get_settings", "apply_flag_settings", "get_settings", "set_permission_mode"]
    );
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn auto_mode_runs_where_the_model_has_it_and_is_refused_elsewhere() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert_eq!(chat.set_permission_mode("auto").await.unwrap(), Applied::Now);
    rec.wait("auto", |e| is_other(e, "permissionModeChanged") && e.payload["permissionMode"] == "auto").await;
    // The classifier of the CLI approves what would ask: no card.
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    rec.next_kind(from, EventKind::ToolCallFinished).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(rec.seen[from..].iter().all(|e| e.kind != EventKind::InteractionOpened));
    assert_eq!(h.log_events("auto_approved").len(), 1);
    // A model without Auto: the CLI drops to Manual, and Auto is refused with its reason.
    chat.set_model(Some("haiku".into())).await.unwrap();
    rec.wait("manual", |e| is_other(e, "permissionModeChanged") && e.payload["permissionMode"] == "default").await;
    let err = chat.set_permission_mode("auto").await.unwrap_err();
    assert_eq!(error_code(&err), Some("modeRefused"));
    assert!(err.to_string().contains("auto mode unavailable"), "{err}");
    assert_eq!(chat.permission_mode(), "default", "a refused mode is not kept");
    for mode in ["bypassPermissions", "dontAsk"] {
        assert!(chat.set_permission_mode(mode).await.is_err(), "{mode}");
    }
    stop_and_check(&h, &chat, &mut rec).await;

    // Auto at launch (the next start of a chat that chose it).
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, Some("auto"), Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    assert_eq!(argv_after(h.chat_starts().last().unwrap(), "--permission-mode").as_deref(), Some("auto"));
    chat.terminate().await.unwrap();
}

/// The control subtypes fake-claude received on stdin, in order.
fn control_subtypes(h: &Harness) -> Vec<String> {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| l["type"] == "control_request")
        .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
        .collect()
}

fn widget() -> ReadRequest {
    ReadRequest::McpReadResource { server: "docs".into(), uri: "ui://docs/widget".into() }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_request_the_cli_does_not_offer_is_refused_without_a_write() {
    // A CLI whose init lists only `interrupt_receipt_v1` (2.1.330 offers
    // `mcp_read_resource_v1`, as fake-claude now does by default).
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_CAPABILITIES", "interrupt_receipt_v1")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let before = control_subtypes(&h);
    let err = chat.read(&UserAction::clicked("test"), widget()).await.unwrap_err();
    assert_eq!(error_code(&err), Some("controlRequestRefused"), "{err}");
    let refused = rec.wait_from(from, "refused", |e| is_other(e, "controlRequestRefused")).await;
    assert_eq!(
        refused.payload,
        json!({ "subtype": "mcp_read_resource", "direction": "toCli", "reason": "notOffered", "requirement": "mcp_read_resource_v1" })
    );
    assert_eq!(control_subtypes(&h), before, "nothing was written");
    assert!(!before.contains(&"mcp_read_resource".to_string()));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_offered_request_is_written_and_a_cli_error_reply_is_a_refusal() {
    let caps = "interrupt_receipt_v1,mcp_read_resource_v1";
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_CAPABILITIES", caps)).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let err = chat.read(&UserAction::clicked("test"), widget()).await.unwrap_err();
    assert_eq!(error_code(&err), Some("controlRequestRefused"), "{err}");
    let refused = rec.wait_from(from, "refused", |e| is_other(e, "controlRequestRefused")).await;
    assert_eq!(refused.payload["subtype"], "mcp_read_resource");
    assert_eq!(refused.payload["direction"], "toCli");
    assert_eq!(refused.payload["reason"], "cliError");
    assert!(refused.payload["message"].as_str().unwrap().contains("mcp_read_resource"));
    assert_eq!(control_subtypes(&h).last().map(String::as_str), Some("mcp_read_resource"), "written once offered");
    stop_and_check(&h, &chat, &mut rec).await;
}
