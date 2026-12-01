//! Chats on the structured transport end to end: host-to-CLI control requests (interrupt,
//! model, mode, effort and Ultracode, Auto) and that they reach the CLI only from the
//! user's calls.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{Applied, ReadRequest, UserAction};
use monolith_core::{EventKind, SessionHandle};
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
    // The chat stops before its first message and is sent to later.
    let h = Harness::new(Options::default()).await;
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

/// A pick while a turn runs goes to the CLI at once, as a control request beside the turn: the
/// model, the mode, the effort and Ultracode apply now, and the turn goes on to its end.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn picks_apply_at_once_while_a_turn_runs() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow please")).await.unwrap();
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    assert_eq!(chat.set_model(Some("sonnet".into())).await.unwrap(), Applied::Now);
    assert_eq!(chat.set_permission_mode("acceptEdits").await.unwrap(), Applied::Now);
    let r = chat.apply_settings(Some("high".into()), true).await.unwrap();
    assert_eq!(r.applied, Applied::Now);
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::TurnCompleted), "the turn still runs");
    assert_eq!(h.log_events("set_model")[0]["model"], "sonnet");
    assert_eq!(h.log_events("set_permission_mode")[0]["mode"], "acceptEdits");
    assert_eq!(h.log_events("apply_flag_settings")[0]["effortLevel"], "high");
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_ne!(done.payload["interrupted"], true);
    assert_eq!(h.chat_starts().len(), 1, "nothing restarted");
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
    let row = |value: &str| list.iter().find(|m| m["value"] == value).unwrap().clone();
    assert_eq!(row("haiku")["supportsAutoMode"], true, "V1: every model but Haiku 4.5");
    let haiku45 = row("claude-haiku-4-5-20251001");
    assert_eq!((&haiku45["supportsAutoMode"], &haiku45["supportsEffort"]), (&json!(false), &json!(false)));
    assert!(!models.payload.to_string().contains("example.invalid"), "nothing of the account is kept");
    // The launch read the applied effort back (get_settings), and the sources' names.
    let reported = rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    assert_eq!(
        reported.payload,
        json!({ "effort": "high", "ultracode": true, "ultracodeAvailable": true, "sources": ["account", "chat"] })
    );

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

/// Where the model has no Ultracode the request succeeds and stays
/// off; the readback of the same click says so, and a model change reads it again.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn ultracode_on_a_model_without_it_is_reported_unavailable() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    let reads = |h: &Harness| h.log_events("get_settings").len();
    let before = reads(&h);
    assert_eq!(chat.set_model(Some("claude-haiku-4-5-20251001".into())).await.unwrap(), Applied::Now);
    assert_eq!(reads(&h), before, "without Ultracode picked a model change reads nothing");
    let from = rec.mark();
    let r = chat.apply_settings(None, true).await.unwrap();
    assert_eq!(r.applied, Applied::Now, "the CLI took it without an error");
    let effective = r.effective.unwrap();
    assert_eq!((effective.ultracode, effective.ultracode_available), (Some(false), Some(false)));
    let changed = rec.wait_from(from, "effortChanged", |e| is_other(e, "effortChanged")).await;
    let effective = &changed.payload["effective"];
    assert_eq!(
        (&effective["effort"], &effective["ultracode"], &effective["ultracodeAvailable"]),
        (&Value::Null, &json!(false), &json!(false))
    );
    // A model that has it: the request the CLI kept is on now, and the chat hears it.
    let from = rec.mark();
    chat.set_model(Some("opus".into())).await.unwrap();
    let reported = rec.wait_from(from, "settings", |e| is_other(e, "settingsReported")).await;
    assert_eq!((&reported.payload["ultracode"], &reported.payload["ultracodeAvailable"]), (&json!(true), &json!(true)));
    stop_and_check(&h, &chat, &mut rec).await;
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
    rec.wait("usage", |e| e.kind == EventKind::ContextUsageReported).await;
    rec.wait("servers", |e| e.kind == EventKind::McpStatusChanged).await;
    let control = |h: &Harness| -> Vec<String> {
        h.log_events("stdin")
            .into_iter()
            .filter(|l| l["type"] == "control_request")
            .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
            .collect()
    };
    // The launch: its handshake and its three reads; nothing else by itself.
    let mut launch = control(&h);
    launch.sort();
    assert_eq!(launch, LAUNCH_REQUESTS);
    chat.apply_settings(Some("max".into()), false).await.unwrap();
    chat.set_permission_mode("plan").await.unwrap();
    assert_eq!(control(&h)[launch.len()..], ["apply_flag_settings", "get_settings", "set_permission_mode"]);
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
    // A model without Auto: the CLI drops to Manual, and Auto is refused by its code.
    chat.set_model(Some("claude-haiku-4-5-20251001".into())).await.unwrap();
    rec.wait("manual", |e| is_other(e, "permissionModeChanged") && e.payload["permissionMode"] == "default").await;
    let err = chat.set_permission_mode("auto").await.unwrap_err();
    assert_eq!(error_code(&err), Some("autoNotForModel"));
    assert!(err.to_string().contains("Auto mode is not available for this model"), "{err}");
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

use monolith_core::SendOutcome;

// ---------------------------------------------------------------------------------------
// Default while running, changes during a launch, the queue and Stop, gating before the
// first init, the thinking display
// ---------------------------------------------------------------------------------------

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn default_while_running_resets_the_model_and_a_resume_names_it() {
    let h = Harness::new(Options::default()).await;
    h.adapter.set_thinking_summaries(true);
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(chat.set_model(Some("opus".into())).await.unwrap(), Applied::Now);
    assert_eq!(chat.set_model(None).await.unwrap(), Applied::Now, "Default reaches the running CLI (E4)");
    let sent = h.log_events("set_model");
    let last = sent.last().unwrap();
    assert_eq!(last["model_key"], false, "{{\"subtype\":\"set_model\"}}: no model at all");
    assert_eq!(last["model"], "fake-model", "the CLI's default again");
    let changed =
        rec.wait_from(from, "modelChanged", |e| is_other(e, "modelChanged") && e.payload["model"].is_null()).await;
    assert_eq!(changed.payload["applied"], "now");
    let from = rec.mark();
    chat.stop().await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    // A resume restores the transcript's model: Default is named.
    let from = rec.mark();
    chat.send(text("again")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let starts = h.chat_starts();
    assert_eq!(argv_after(starts.last().unwrap(), "--model").as_deref(), Some("default"));
    assert!(argv_after(&starts[0], "--model").is_none(), "a new conversation needs no flag for it");
    // With the setting on, every launch passes the thinking display flag (verified on the
    // real CLI), and none with the setting off.
    for start in &starts {
        assert_eq!(argv_after(start, "--thinking-display").as_deref(), Some("summarized"), "{start}");
    }
    stop_and_check(&h, &chat, &mut rec).await;
    h.adapter.set_thinking_summaries(false);
    let from = rec.mark();
    chat.launch().await.unwrap();
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    let starts = h.chat_starts();
    assert!(argv_after(starts.last().unwrap(), "--thinking-display").is_none(), "the setting is off");
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn changes_during_a_launch_are_applied_once_it_is_ready() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;

    // While the launch checks the sign-in (seconds): the spawn reads both again.
    let slow = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH_DELAY_MS", "1500"));
    let (chat, mut rec) = h.open_chat(&slow, &profile, Some("acceptEdits"), Some(h.trusted()));
    let (launched, (mode, model)) = tokio::join!(chat.launch(), async {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        tokio::join!(chat.set_permission_mode("plan"), chat.set_model(Some("haiku".into())))
    });
    launched.unwrap();
    assert_eq!(mode.unwrap(), Applied::Now, "applied, not left for the next start");
    assert_eq!(model.unwrap(), Applied::Now);
    let start = h.chat_starts().last().unwrap().clone();
    assert_eq!(argv_after(&start, "--permission-mode").as_deref(), Some("plan"), "re-read before the arguments");
    assert_eq!(argv_after(&start, "--model").as_deref(), Some("haiku"));
    chat_idle(&mut rec).await;
    chat.terminate().await.unwrap();

    // While the process starts but is not ready yet: the call waits for it, then sends.
    let late = h.with_options(Options::default().knob("FAKE_CLAUDE_INITIALIZE_DELAY_MS", "1500"));
    let (chat, mut rec) = h.open_chat(&late, &profile, Some("acceptEdits"), Some(h.trusted()));
    chat.launch().await.unwrap();
    assert_eq!(chat.state(), "starting");
    assert_eq!(chat.set_permission_mode("plan").await.unwrap(), Applied::Now);
    let control = control_subtypes(&h);
    let at = control.iter().rposition(|s| s == "initialize").unwrap();
    assert!(control[at + 1..].iter().any(|s| s == "set_permission_mode"), "{control:?}");
    // The next init reports the CLI's mode, which is the requested one: nothing undoes it.
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let init = rec.seen[from..].iter().find(|e| e.kind == EventKind::VendorSessionStarted).unwrap();
    assert_eq!(init.payload["permissionMode"], "plan");
    assert_eq!(chat.permission_mode(), "plan");
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_queued_message_keeps_the_chat_working_and_stop_drops_it() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow story")).await.unwrap();
    rec.next_kind(from, EventKind::AgentTextDelta).await;
    assert_eq!(chat.send(text("and then this")).await.unwrap(), SendOutcome::Queued);
    let first = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(first.payload["queuedTurns"], 1);
    let at = rec.seen.iter().position(|e| e.seq == first.seq && e.kind == EventKind::TurnCompleted).unwrap();
    let second = rec.wait_from(at + 1, "second turn", |e| e.kind == EventKind::TurnCompleted).await;
    assert_eq!(second.payload["queuedTurns"], 0);
    let end = rec.seen.iter().position(|e| e.seq == second.seq && e.kind == EventKind::TurnCompleted).unwrap();
    let idle = rec.seen[at..end].iter().find(|e| state(e, "idle"));
    assert!(idle.is_none(), "working until the count is 0 (BT-09): {idle:?}");
    // Claude reads it when its lifecycle says `started`, and only then.
    let prompt = rec.seen.iter().find(|e| e.kind == EventKind::UserPrompt && e.payload["queued"] == true).unwrap();
    let started: Vec<&monolith_core::Event> = rec.seen.iter().filter(|e| is_other(e, "messagesStarted")).collect();
    assert_eq!(started.len(), 1, "only a message that was queued");
    assert_eq!(started[0].payload["itemIds"], json!([prompt.item_id.as_ref().unwrap().as_str()]));
    rec.wait_from(end, "idle", |e| state(e, "idle")).await;

    // Stop: the interrupt drops the queued message too, and the receipt names it.
    let from = rec.mark();
    chat.send(text("slow story again")).await.unwrap();
    rec.next_kind(from, EventKind::AgentTextDelta).await;
    chat.send(text("never mind")).await.unwrap();
    let queued =
        rec.wait_from(from, "queued prompt", |e| e.kind == EventKind::UserPrompt && e.payload["queued"] == true).await;
    chat.stop().await.unwrap();
    let cancelled = rec.wait_from(from, "cancelled", |e| is_other(e, "messagesCancelled")).await;
    assert_eq!(cancelled.payload["itemIds"], json!([queued.item_id.as_ref().unwrap().as_str()]));
    let interrupts = h.log_events("interrupt");
    assert_eq!(interrupts.last().unwrap()["cancel_queued"], true);
    rec.next_kind(from, EventKind::ProcessExited).await;
    let ended = |k: EventKind| rec.seen[from..].iter().filter(|e| e.kind == k).count();
    assert_eq!((ended(EventKind::TurnFailed), ended(EventKind::TurnCompleted)), (1, 0), "no turn for it");

    // A CLI without `interrupt_cancel_queued_v1`: Stop sends the plain interrupt.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_CAPABILITIES", "interrupt_receipt_v1")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow story")).await.unwrap();
    rec.next_kind(from, EventKind::AgentTextDelta).await;
    chat.stop().await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(h.log_events("interrupt").last().unwrap()["cancel_queued"], false);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn before_its_first_init_a_process_is_gated_on_the_profiles_record() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // No record yet: refused without a write, as before.
    let (chat, mut rec) = h.started_chat(&profile).await;
    let err = chat.read(&UserAction::clicked("test"), widget()).await.unwrap_err();
    assert_eq!(error_code(&err), Some("controlRequestRefused"));
    let refused = rec.wait("refused", |e| is_other(e, "controlRequestRefused")).await;
    assert_eq!(refused.payload["reason"], "notOffered");
    assert!(!control_subtypes(&h).contains(&"mcp_read_resource".to_string()));
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;

    // The next process of the profile, same CLI version: offered before any message.
    let (chat, mut rec) = h.started_chat(&profile).await;
    let err = chat.read(&UserAction::clicked("test"), widget()).await.unwrap_err();
    let refused = rec.wait("refused", |e| is_other(e, "controlRequestRefused")).await;
    assert_eq!(refused.payload["reason"], "cliError", "{err}: written, and the fake answers it with an error");
    assert!(control_subtypes(&h).iter().any(|s| s == "mcp_read_resource"), "written before any message");
    stop_and_check(&h, &chat, &mut rec).await;

    // Another CLI version: the record does not count.
    let newer = h.with_options(Options::default().knob("FAKE_CLAUDE_VERSION", "2.1.400"));
    newer.seed_cli_report(&profile.id, h.adapter.cli_report(&profile.id).unwrap());
    let (chat, mut rec) = h.open_chat(&newer, &profile, None, Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    h.wait_launch_requests().await;
    let before = control_subtypes(&h).len();
    assert!(chat.read(&UserAction::clicked("test"), widget()).await.is_err());
    let refused = rec.wait("refused", |e| is_other(e, "controlRequestRefused")).await;
    assert_eq!(refused.payload["reason"], "notOffered");
    assert_eq!(control_subtypes(&h).len(), before, "nothing was written");
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_answer_names_its_call_and_an_approved_call_is_timed_from_the_answer() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    // The user takes a while to decide: that time is not the tool's.
    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
    chat.answer(request_id(&opened), pick("allow-once")).await.unwrap();
    let finished = rec.next_kind(from, EventKind::ToolCallFinished).await;
    let ms = finished.payload["durationMs"].as_i64().unwrap();
    assert!(ms < 1000, "timed from the answer: {ms} ms");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    // The answer carries `toolUseID` and how the user decided.
    let answer = h.log_events("permission_answer").pop().unwrap();
    assert_eq!(answer["names_call"], true);
    assert_eq!(answer["classification"], "user_temporary");
    stop_and_check(&h, &chat, &mut rec).await;
}
