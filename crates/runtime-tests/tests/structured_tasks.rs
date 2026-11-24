//! Background work on the structured transport (docs/design/activity.md): a background
//! agent outlives the turn that launched it and ends with its task (W2-13, CU-05 = BT-13).
//! W2-10 adds the task events, Stop and the close rules here.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use dardanus_core::EventKind;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_background_agent_outlives_its_turn_and_ends_with_its_task_status() {
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "600").knob("FAKE_CLAUDE_BACKGROUND_STATUS", "failed"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("run it in the background")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    // The event a wait returns is the last one seen (these events carry no seq yet).
    let turn_at = rec.mark() - 1;

    // The launch: the Agent call returned at once, its subagent did not stop.
    let launch = rec.seen[from..turn_at]
        .iter()
        .find(|e| e.kind == EventKind::ToolCallFinished && e.payload["background"].is_object())
        .expect("the async_launched result")
        .clone();
    let call = launch.payload["toolUseId"].as_str().unwrap().to_string();
    assert_eq!(launch.payload["background"]["status"], "async_launched");
    let task_id = launch.payload["background"]["taskId"].as_str().unwrap().to_string();
    assert!(!task_id.is_empty());
    assert!(
        !rec.seen[from..turn_at].iter().any(|e| e.kind == EventKind::SubagentStopped),
        "a background launch is not the subagent's end"
    );
    assert!(rec.seen[from..turn_at].iter().any(|e| e.kind == EventKind::BackgroundTasksChanged
        && e.payload["tasks"].as_array().is_some_and(|t| t.len() == 1 && t[0]["taskId"] == task_id.as_str())));

    // Later, with no message from the user: its own work, then its task's end.
    let ended = rec.next_kind(turn_at, EventKind::TaskEnded).await;
    let ended_at = rec.mark() - 1;
    assert_eq!(ended.payload["taskId"], task_id.as_str());
    assert_eq!(ended.payload["toolUseId"], call.as_str());
    assert_eq!(ended.payload["status"], "failed");
    assert!(ended.payload["summary"].as_str().unwrap().contains("failed"), "{}", ended.payload);
    assert!(
        rec.seen[turn_at..ended_at].iter().any(|e| e.kind == EventKind::ToolCallStarted
            && e.payload["parentToolUseId"] == call.as_str()
            && e.payload["name"] == "Read"),
        "the subagent's work arrives after the turn, nested under its call"
    );
    // The notification comes before the set that drops it.
    rec.wait_from(ended_at, "the empty task set", |e| {
        e.kind == EventKind::BackgroundTasksChanged && e.payload["tasks"].as_array().is_some_and(Vec::is_empty)
    })
    .await;
    // The CLI's own turn that delivers the notification to the model.
    rec.next_kind(ended_at, EventKind::TurnCompleted).await;
    assert!(rec.seen.iter().all(|e| e.kind != EventKind::SubagentStopped || e.payload["toolUseId"] != call.as_str()));
    stop_and_check(&h, &chat, &mut rec).await;
}
