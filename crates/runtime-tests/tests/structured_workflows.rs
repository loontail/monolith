//! Workflows, the schedule and the checklist end to end: a Workflow run
//! appears and its approval card answers only on a click, it runs in the background and
//! ends (or stops on its own Stop); a session cron appears in the schedule; Claude's
//! checklist fills from the task tools while the setting "Checklist" is on (the `--settings`
//! env, never the process env), and a switch flipped while a chat runs applies from its next
//! start. fake-claude in `-p` stream-json mode.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::time::Duration;

use common::chat::*;
use common::*;
use monolith_adapter_claude::structured::{ChatSession, UserAction};
use monolith_core::{Event, EventKind, SessionHandle};
use serde_json::{Value, json};

const TODO_TOOLS: &str = "CLAUDE_CODE_ENABLE_TODO_TOOLS";

/// The control responses the fake read so far (the host's answers to its requests).
fn answers_written(h: &Harness) -> usize {
    h.log_events("stdin").iter().filter(|l| l["type"] == "control_response").count()
}

fn workflow_started(e: &Event) -> bool {
    e.kind == EventKind::TaskStarted && e.payload["kind"] == "workflow"
}

/// The id of a card's option of `kind` (`allowOnce`, `deny`, ...).
fn option_of(opened: &Event, kind: &str) -> String {
    let options = opened.payload["request"]["options"].as_array().unwrap();
    let o = options.iter().find(|o| o["kind"] == kind).unwrap_or_else(|| panic!("no {kind} option: {options:?}"));
    o["id"].as_str().unwrap().to_string()
}

/// Sends `workflow`, waits for its card and checks that nothing answered it meanwhile.
async fn workflow_card(h: &Harness, chat: &ChatSession, rec: &mut Recorder) -> (usize, Event) {
    let from = rec.mark();
    chat.send(text("workflow please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let req = &opened.payload["request"];
    assert_eq!(req["kind"]["type"], "permission");
    assert_eq!(req["payload"]["route"], "canUseTool");
    assert_eq!(req["payload"]["toolName"], "Workflow");
    let script = req["payload"]["toolInput"]["script"].as_str().expect("the script is the card's content");
    assert!(script.starts_with("export const meta = {\n  name: 'audit-routes',"), "{script}");
    assert!(script.contains("phases: [{ title: 'Discover' }, { title: 'Audit' }, { title: 'Verify' }]"), "{script}");
    rec.wait_from(from, "needsYou", |e| state(e, "needsYou")).await;
    // The card waits for the user: no answer goes out and no run starts on its own.
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(answers_written(h), 0, "nothing answered the card");
    assert!(h.log_events("permission_answer").is_empty());
    assert!(h.log_events("workflow_started").is_empty());
    assert!(!rec.seen[from..].iter().any(workflow_started), "no run before the click");
    assert_eq!(chat.open_interactions().len(), 1);
    (from, opened)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_workflow_appears_and_its_card_answers_only_on_a_click() {
    // Its agents' messages come over its 800 ms, one progress per batch.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "800")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let (from, opened) = workflow_card(&h, &chat, &mut rec).await;

    // The click: Allow once.
    chat.answer(request_id(&opened), pick(&option_of(&opened, "allowOnce"))).await.unwrap();
    assert!(h.wait_log("permission_answer", 1).await);
    let answer = h.log_events("permission_answer").remove(0);
    assert_eq!((answer["tool"].as_str(), answer["behavior"].as_str()), (Some("Workflow"), Some("allow")));
    assert_eq!(answer["updated_permissions"], 0, "allow once keeps no rule");
    let started = rec.wait_from(from, "the workflow task", workflow_started).await;
    let p = &started.payload;
    assert_eq!(p["workflowName"], "audit-routes");
    assert_eq!(p["taskType"], "local_workflow");
    assert_eq!(p["description"], "Audit every route handler for missing auth checks");
    assert_eq!(p["background"], true);
    assert!(p["runId"].as_str().is_some_and(|r| r.starts_with("wf_")), "{p}");
    let task = p["taskId"].as_str().unwrap().to_string();
    let call = p["toolUseId"].as_str().unwrap().to_string();
    let finished = rec
        .wait_from(from, "the Workflow result", |e| {
            e.kind == EventKind::ToolCallFinished && e.payload["toolUseId"] == call
        })
        .await;
    let s = &finished.payload["structured"];
    assert_eq!((s["kind"].as_str(), s["status"].as_str()), (Some("workflow"), Some("async_launched")));
    assert_eq!((s["taskId"].as_str(), s["workflowName"].as_str()), (Some(task.as_str()), Some("audit-routes")));
    assert_eq!(s["runId"], p["runId"]);
    assert!(s.get("transcriptDir").is_none(), "the projection drops the transcript folder");
    let set = rec
        .wait_from(from, "the live set with the run", |e| {
            e.kind == EventKind::BackgroundTasksChanged
                && e.payload["tasks"].as_array().is_some_and(|t| t.iter().any(|x| x["taskId"] == task.as_str()))
        })
        .await;
    let row = set.payload["tasks"].as_array().unwrap().iter().find(|x| x["taskId"] == task.as_str()).unwrap().clone();
    assert_eq!((row["kind"].as_str(), row["taskType"].as_str()), (Some("workflow"), Some("local_workflow")));
    rec.next_kind(from, EventKind::TurnCompleted).await;
    // Just past the turn that launched it (later events may have been read already).
    let turn_at = from + rec.seen[from..].iter().position(|e| e.kind == EventKind::TurnCompleted).unwrap() + 1;
    assert!(chat.close_facts().unwrap().running_tasks >= 1, "{:?}", chat.close_facts());
    assert!(!chat.may_close(), "a running workflow holds the chat");

    // Its progress says its phases, never the label of its last agent as a tool.
    let progress = rec
        .wait_from(from, "the run's phases", |e| {
            e.kind == EventKind::TaskProgress
                && e.payload["taskId"] == task.as_str()
                && e.payload["workflow"]["phases"][0]["agents"]["total"].as_u64().is_some_and(|n| n > 0)
        })
        .await;
    let phases: Vec<&str> = progress.payload["workflow"]["phases"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["title"].as_str().unwrap())
        .collect();
    assert_eq!(phases, ["Discover", "Audit", "Verify"]);
    assert_eq!(progress.payload["lastTool"], Value::Null, "{}", progress.payload);

    // It ends on its own, after the turn: its task, the empty set, the CLI's own turn.
    let ended = rec.next_kind(turn_at, EventKind::TaskEnded).await;
    assert_eq!(ended.payload["workflow"]["phases"][0]["title"], "Discover", "its end keeps its phases");
    assert_eq!(
        (ended.payload["taskId"].as_str(), ended.payload["status"].as_str(), ended.payload["kind"].as_str()),
        (Some(task.as_str()), Some("completed"), Some("workflow"))
    );
    assert_eq!(ended.payload["toolUseId"], call.as_str());
    assert!(ended.payload["summary"].as_str().unwrap().contains("audit-routes"), "{}", ended.payload);
    rec.wait_from(turn_at, "the empty set", |e| {
        e.kind == EventKind::BackgroundTasksChanged && e.payload["tasks"].as_array().is_some_and(Vec::is_empty)
    })
    .await;
    let turn = rec.next_kind(turn_at, EventKind::TurnCompleted).await;
    assert_eq!(turn.payload["origin"]["kind"], "task-notification");
    assert_eq!(answers_written(&h), 1, "one answer: the click");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_denied_workflow_fails_and_starts_no_run() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let (from, opened) = workflow_card(&h, &chat, &mut rec).await;
    let call = opened.payload["request"]["payload"]["toolUseId"].as_str().unwrap().to_string();
    chat.answer(request_id(&opened), pick(&option_of(&opened, "deny"))).await.unwrap();
    let failed = rec
        .wait_from(from, "the failed call", |e| e.kind == EventKind::ToolCallFailed && e.payload["toolUseId"] == call)
        .await;
    assert!(failed.payload["error"].as_str().is_some_and(|m| !m.is_empty()), "{}", failed.payload);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat_idle(&mut rec).await;
    assert!(!rec.seen[from..].iter().any(workflow_started), "{:#?}", rec.kinds());
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::BackgroundTasksChanged));
    assert_eq!(h.log_events("permission_answer")[0]["behavior"], "deny");
    assert!(h.log_events("workflow_started").is_empty());
    assert_eq!(h.log_events("workflow_denied").len(), 1);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_running_workflow_stops_on_its_own_stop() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "60000")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let (from, opened) = workflow_card(&h, &chat, &mut rec).await;
    chat.answer(request_id(&opened), pick(&option_of(&opened, "allowOnce"))).await.unwrap();
    let task = rec.wait_from(from, "the workflow task", workflow_started).await.payload["taskId"]
        .as_str()
        .unwrap()
        .to_string();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let at = from + rec.seen[from..].iter().position(|e| e.kind == EventKind::TurnCompleted).unwrap() + 1;
    assert!(h.log_events("stop_task").is_empty(), "nothing stops on its own");
    chat.stop_task(&UserAction::clicked("session_stop_task"), &task).await.unwrap();
    let line = h.log_events("stop_task").remove(0);
    assert_eq!((line["task_id"].as_str(), line["stopped"].as_bool()), (Some(task.as_str()), Some(true)));
    let ended = rec.next_kind(at, EventKind::TaskEnded).await;
    assert_eq!(
        (ended.payload["taskId"].as_str(), ended.payload["status"].as_str(), ended.payload["kind"].as_str()),
        (Some(task.as_str()), Some("stopped"), Some("workflow"))
    );
    rec.wait_from(at, "the empty set", |e| {
        e.kind == EventKind::BackgroundTasksChanged && e.payload["tasks"].as_array().is_some_and(Vec::is_empty)
    })
    .await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        !rec.seen[at..].iter().any(|e| e.kind == EventKind::TurnCompleted),
        "a stopped run gets no notification turn"
    );
    // Ended: its Stop is refused without a write.
    let before = h.log_events("stdin").len();
    assert!(chat.stop_task(&UserAction::clicked("session_stop_task"), &task).await.is_err());
    assert_eq!(h.log_events("stdin").len(), before);
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_cron_appears_in_the_schedule() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("cron please")).await.unwrap();
    let changed = rec.next_kind(from, EventKind::ScheduleChanged).await;
    assert_eq!(changed.payload["reason"], "scheduled");
    let jobs = changed.payload["jobs"].as_array().unwrap();
    assert_eq!(jobs.len(), 1, "{jobs:?}");
    let job = &jobs[0];
    assert_eq!(job["source"], "cron");
    assert_eq!(job["humanSchedule"], "every 5 minutes");
    assert_eq!(job["recurring"], true);
    assert!(job["nextFireAt"].as_u64().is_some_and(|t| t > 0), "{job}");
    assert!(job["id"].as_str().is_some_and(|id| id.starts_with("cron:")), "{job}");
    assert!(job.get("prompt").is_none(), "a job's prompt is never kept");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(chat.close_facts().unwrap().scheduled, 1);
    chat.terminate().await.unwrap();
}

/// The fake's start line of the last structured run, and the settings it was given (read
/// while the process runs: the runtime folder goes with it).
fn last_start(h: &Harness) -> (Value, Value) {
    let start = h.chat_starts().pop().unwrap();
    let settings = launch_settings(&start);
    (start, settings)
}

fn env_names(start: &Value) -> Vec<String> {
    start["env_names"].as_array().unwrap().iter().filter_map(Value::as_str).map(str::to_string).collect()
}

/// The checklist items `(id, status)` of the last `taskListChanged` from the task tools.
fn checklist(rec: &Recorder, from: usize) -> Vec<(String, String)> {
    let e = rec.seen[from..]
        .iter()
        .rfind(|e| e.kind == EventKind::TaskListChanged && e.payload["source"] == "tasks")
        .expect("a checklist from the task tools");
    e.payload["todos"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| (t["id"].as_str().unwrap().to_string(), t["status"].as_str().unwrap().to_string()))
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_checklist_fills_with_task_tools_on() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    h.adapter.set_checklist(true);
    let (chat, mut rec) = h.started_chat(&profile).await;
    let started = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap();
    assert_eq!(started.payload["checklist"], true);
    let (start, settings) = last_start(&h);
    assert!(!env_names(&start).iter().any(|n| n == TODO_TOOLS), "never in the process env");
    assert_eq!(settings["env"][TODO_TOOLS], "1", "{settings}");
    let switch = h.log_events("task_tools").pop().unwrap();
    assert_eq!((switch["on"].as_bool(), switch["source"].as_str()), (Some(true), Some("settings")));

    let from = rec.mark();
    chat.send(text("todo please")).await.unwrap();
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    let tools: Vec<&str> = init.payload["tools"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    for t in ["TaskCreate", "TaskGet", "TaskList", "TaskUpdate"] {
        assert!(tools.contains(&t), "{t}: {tools:?}");
    }
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let calls: Vec<&str> = rec.seen[from..]
        .iter()
        .filter(|e| e.kind == EventKind::ToolCallStarted)
        .filter_map(|e| e.payload["name"].as_str())
        .collect();
    assert_eq!(calls, ["TaskCreate", "TaskCreate", "TaskCreate", "TaskUpdate", "TaskUpdate"]);
    let pair = |id: &str, status: &str| (id.to_string(), status.to_string());
    assert_eq!(
        checklist(&rec, from),
        vec![pair("1", "completed"), pair("2", "in_progress"), pair("3", "pending")],
        "{:#?}",
        rec.kinds()
    );
    let last = rec.seen[from..].iter().rfind(|e| e.kind == EventKind::TaskListChanged).unwrap();
    assert_eq!(
        last.payload["todos"][1],
        json!({ "id": "2", "content": "Fix the bug", "activeForm": "Fixing the bug", "status": "in_progress" })
    );
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn with_the_switch_off_there_is_no_env_variable_and_no_settings_entry() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    assert!(!h.adapter.checklist());
    let (chat, mut rec) = h.started_chat(&profile).await;
    let started = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap();
    assert_eq!(started.payload["checklist"], false);
    let (start, settings) = last_start(&h);
    assert!(!env_names(&start).iter().any(|n| n == TODO_TOOLS));
    assert!(settings.get("env").and_then(|e| e.get(TODO_TOOLS)).is_none(), "{settings}");
    let switch = h.log_events("task_tools").pop().unwrap();
    assert_eq!((switch["on"].as_bool(), switch["source"].as_str()), (Some(false), None));

    let from = rec.mark();
    chat.send(text("todo please")).await.unwrap();
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    assert!(!init.payload["tools"].as_array().unwrap().iter().any(|t| t == "TaskCreate"));
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::TaskListChanged), "{:#?}", rec.kinds());
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::ToolCallStarted));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_switch_applies_from_the_next_start() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let (_, settings) = last_start(&h);
    assert!(settings.get("env").and_then(|e| e.get(TODO_TOOLS)).is_none());

    // Switched on while the chat runs: the running process stays as it is.
    h.adapter.set_checklist(true);
    let from = rec.mark();
    chat.send(text("todo please")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::TaskListChanged));
    assert!(!rec.seen[from..].iter().any(|e| matches!(e.kind, EventKind::ProcessExited | EventKind::ProcessStarted)));
    assert_eq!(h.chat_starts().len(), 1, "no restart");
    chat_idle(&mut rec).await;

    // The next start (Stop, then the next message resumes the chat) carries the entry.
    stop_and_check(&h, &chat, &mut rec).await;
    let from = rec.mark();
    chat.send(text("todo please")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["checklist"], true);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(h.chat_starts().len(), 2);
    let (start, settings) = last_start(&h);
    assert!(!env_names(&start).iter().any(|n| n == TODO_TOOLS));
    assert_eq!(settings["env"][TODO_TOOLS], "1", "{settings}");
    assert_eq!(checklist(&rec, from).len(), 3);
    chat_idle(&mut rec).await;
    stop_and_check(&h, &chat, &mut rec).await;
}
