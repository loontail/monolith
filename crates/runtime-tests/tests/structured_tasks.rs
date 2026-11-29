//! Background work on the structured transport: a background agent outlives the turn that
//! launched it and ends with its task; the task events, the per-task controls and the close
//! rules; what needs the runtime (live counts, Esc with `perTaskStopAffordance`). fake-claude
//! in `-p` stream-json mode.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::time::{Duration, Instant};

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{OutputTrigger, UserAction, ViewOpen};
use monolith_core::{Event, EventKind, SessionHandle, SessionId};

/// The stdin lines the fake read so far (type and subtype only).
fn stdin_lines(h: &Harness) -> Vec<serde_json::Value> {
    h.log_events("stdin")
}

fn other(e: &Event, name: &str) -> bool {
    e.kind == EventKind::Other(name.into())
}

/// A started chat that ran one message; the recorder's mark after its turn ended.
async fn after_turn(
    h: &Harness,
    profile: &monolith_core::Profile,
    message: &str,
) -> (monolith_adapter_claude::structured::ChatSession, Recorder, usize) {
    let (chat, mut rec) = h.started_chat(profile).await;
    let from = rec.mark();
    chat.send(text(message)).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let at = rec.mark();
    (chat, rec, at)
}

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
    // The CLI's own turn that delivers the notification to the model, labelled.
    let turn = rec.next_kind(ended_at, EventKind::TurnCompleted).await;
    assert_eq!(turn.payload["origin"]["kind"], "task-notification");
    assert!(rec.seen.iter().all(|e| e.kind != EventKind::SubagentStopped || e.payload["toolUseId"] != call.as_str()));
    stop_and_check(&h, &chat, &mut rec).await;
}

/// An `async_launched` agent's task events arrive with the right ids
/// and the nested tree follows `parent_task_id`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn task_events_carry_the_ids_and_the_nested_tree() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "500")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, at) = after_turn(&h, &profile, "background nested please").await;
    let started: Vec<Event> = rec.seen.iter().filter(|e| e.kind == EventKind::TaskStarted).cloned().collect();
    assert_eq!(started.len(), 2, "{:#?}", rec.kinds());
    let (parent, child) = (&started[0].payload, &started[1].payload);
    let launch =
        rec.seen.iter().find(|e| e.kind == EventKind::ToolCallFinished && e.payload["background"].is_object()).unwrap();
    assert_eq!(parent["taskId"], launch.payload["background"]["taskId"], "task id = agent id");
    assert_eq!(parent["toolUseId"], launch.payload["toolUseId"]);
    assert_eq!(
        (parent["kind"].as_str(), parent["depth"].as_u64(), parent["background"].as_bool()),
        (Some("agent"), Some(1), Some(true))
    );
    assert!(parent["runId"].as_str().is_some_and(|r| r.starts_with("run_")));
    assert_eq!(child["parentTaskId"], parent["taskId"]);
    assert_eq!(child["depth"], 2);
    assert!(rec.seen.iter().any(|e| other(e, "subagentBackgrounded") && e.payload["taskId"] == parent["taskId"]));
    let set = rec.seen.iter().rfind(|e| e.kind == EventKind::BackgroundTasksChanged).unwrap();
    let rows = set.payload["tasks"].as_array().unwrap();
    assert!(rows.iter().any(|t| t["parentTaskId"] == parent["taskId"] && t["taskId"] == child["taskId"]), "{rows:?}");
    assert!(rows.iter().all(|t| t["runId"].as_str().is_some()));
    // The child ends before its parent; both end.
    let first = rec.next_kind(at, EventKind::TaskEnded).await;
    assert_eq!(first.payload["taskId"], child["taskId"]);
    let mark = rec.mark();
    let second = rec.next_kind(mark, EventKind::TaskEnded).await;
    assert_eq!(second.payload["taskId"], parent["taskId"]);
    assert_eq!(second.payload["runId"], parent["runId"]);
    assert_eq!(second.payload["usage"]["toolUses"], 1);
    chat.terminate().await.unwrap();
}

/// Stop writes `stop_task` only after the click and the task ends `stopped`; an unknown or
/// ended id is refused without a write.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stop_task_goes_out_only_on_the_click_and_the_task_ends_stopped() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "60000")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, at) = after_turn(&h, &profile, "background please").await;
    let task = rec.seen.iter().find(|e| e.kind == EventKind::TaskStarted).unwrap().payload["taskId"]
        .as_str()
        .unwrap()
        .to_string();
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert!(h.log_events("stop_task").is_empty(), "nothing stops on its own");
    let by = UserAction::clicked("session_stop_task");
    // An unknown id: refused, nothing written.
    let before = stdin_lines(&h).len();
    let err = chat.stop_task(&by, "a0000000000000000").await.unwrap_err();
    assert_eq!(error_code(&err), Some("unknownTask"), "{err}");
    let err = chat.stop_task(&by, "../x").await.unwrap_err();
    assert_eq!(error_code(&err), Some("unknownTask"));
    assert_eq!(stdin_lines(&h).len(), before, "no write for an unknown task");
    // The click.
    chat.stop_task(&by, &task).await.unwrap();
    assert!(h.wait_log("stop_task", 1).await);
    let line = h.log_events("stop_task").remove(0);
    assert_eq!((line["task_id"].as_str(), line["stopped"].as_bool()), (Some(task.as_str()), Some(true)));
    let ended = rec.next_kind(at, EventKind::TaskEnded).await;
    assert_eq!(
        (ended.payload["taskId"].as_str(), ended.payload["status"].as_str()),
        (Some(task.as_str()), Some("stopped"))
    );
    rec.wait_from(at, "the empty set", |e| {
        e.kind == EventKind::BackgroundTasksChanged && e.payload["tasks"].as_array().is_some_and(Vec::is_empty)
    })
    .await;
    // The ended task: refused again without a write.
    let before = stdin_lines(&h).len();
    let err = chat.stop_task(&by, &task).await.unwrap_err();
    assert_eq!(error_code(&err), Some("unknownTask"));
    assert_eq!(stdin_lines(&h).len(), before);
    assert_eq!(h.log_events("stop_task").len(), 1);
    // A background shell stops the same way.
    let from = rec.mark();
    chat.send(text("bgshell please")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat.stop_task(&by, "bash_1").await.unwrap();
    let shell = rec.next_kind(from, EventKind::TaskEnded).await;
    assert_eq!((shell.payload["taskId"].as_str(), shell.payload["status"].as_str()), (Some("bash_1"), Some("stopped")));
    chat.terminate().await.unwrap();
}

/// Esc leaves background agents running. `initialize` declares
/// `forwardSubagentText` and, with the visible per-task Stop, `perTaskStopAffordance`,
/// so the interrupt ends the turn only (the CLI "fails closed" without it). The
/// agent then stops only on its own Stop click.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn esc_leaves_background_agents_running_with_per_task_stop() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "60000")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, _) = after_turn(&h, &profile, "background bgshell please").await;
    let init = h.log_events("initialize").remove(0);
    assert_eq!(init["per_task_stop"], true);
    assert_eq!(init["forward_subagent_text"], true);
    let started = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap();
    assert_eq!(
        (started.payload["perTaskStopAffordance"].as_bool(), started.payload["forwardSubagentText"].as_bool()),
        (Some(true), Some(true))
    );
    let agent = rec.seen.iter().find(|e| e.kind == EventKind::TaskStarted && e.payload["kind"] == "agent").unwrap();
    let agent = agent.payload["taskId"].as_str().unwrap().to_string();
    let from = rec.mark();
    chat.send(text("lengthy reply")).await.unwrap();
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    chat.interrupt().await.unwrap();
    rec.next_kind(from, EventKind::TurnFailed).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(
        !rec.seen[from..].iter().any(|e| e.kind == EventKind::TaskEnded),
        "the interrupt ends no background task: {:?}",
        rec.kinds()
    );
    assert!(h.log_events("stop_task").is_empty());
    assert_eq!(h.log_events("interrupt").len(), 1);
    // The agent and the shell still run: the CLI's set lists both after the interrupt too.
    let set = rec.seen.iter().rfind(|e| e.kind == EventKind::BackgroundTasksChanged).unwrap();
    let kinds: Vec<&str> = set.payload["tasks"].as_array().unwrap().iter().filter_map(|t| t["kind"].as_str()).collect();
    assert_eq!(kinds, ["agent", "shell"], "{}", set.payload);
    // Its own Stop, on the click, ends it.
    let mark = rec.mark();
    chat.stop_task(&UserAction::clicked("session_stop_task"), &agent).await.unwrap();
    let ended = rec.next_kind(mark, EventKind::TaskEnded).await;
    assert_eq!(
        (ended.payload["taskId"].as_str(), ended.payload["status"].as_str()),
        (Some(agent.as_str()), Some("stopped"))
    );
    chat.terminate().await.unwrap();
}

/// A background agent and a background shell appear with live counts (the
/// agent's tool uses and tokens grow from `task_progress`; the shell is in the CLI's set
/// with its call), and none of it writes to the CLI.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_background_agent_and_a_background_shell_appear_with_live_counts() {
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "60000").knob("FAKE_CLAUDE_TASK_PROGRESS_MS", "120"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, at) = after_turn(&h, &profile, "background nested bgshell wakeup please").await;
    let stdin = stdin_lines(&h).len();
    let tasks: Vec<Event> = rec.seen.iter().filter(|e| e.kind == EventKind::TaskStarted).cloned().collect();
    let by_kind = |kind: &str| tasks.iter().filter(|e| e.payload["kind"] == kind).cloned().collect::<Vec<_>>();
    let (agents, shells) = (by_kind("agent"), by_kind("shell"));
    assert_eq!((agents.len(), shells.len()), (2, 1), "{:#?}", rec.kinds());
    let parent = agents[0].payload["taskId"].as_str().unwrap().to_string();
    assert_eq!(agents[1].payload["parentTaskId"], parent.as_str(), "the tree follows parentTaskId");
    let shell = &shells[0].payload;
    assert_eq!((shell["taskId"].as_str(), shell["background"].as_bool()), (Some("bash_1"), Some(true)));
    assert!(shell["toolUseId"].as_str().is_some_and(|c| !c.is_empty()), "Show in chat needs the call");
    let set = rec.seen.iter().rfind(|e| e.kind == EventKind::BackgroundTasksChanged).unwrap();
    let ids: Vec<&str> = set.payload["tasks"].as_array().unwrap().iter().filter_map(|t| t["taskId"].as_str()).collect();
    assert!(ids.contains(&parent.as_str()) && ids.contains(&"bash_1"), "{ids:?}");
    // The scheduled wakeup is listed beside them.
    let schedule = rec.seen.iter().rfind(|e| e.kind == EventKind::ScheduleChanged).expect("the wakeup");
    assert_eq!(schedule.payload["jobs"][0]["source"], "wakeup");
    // Live counts: later frames carry more tool uses and tokens for the same task.
    let first = rec
        .wait_from(at, "progress", |e| e.kind == EventKind::TaskProgress && e.payload["taskId"] == parent.as_str())
        .await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let mark = rec.mark();
    let later = rec
        .wait_from(mark, "more progress", |e| {
            e.kind == EventKind::TaskProgress && e.payload["taskId"] == parent.as_str()
        })
        .await;
    let uses = |e: &Event| e.payload["usage"]["toolUses"].as_u64().unwrap();
    let tokens = |e: &Event| e.payload["usage"]["tokens"].as_u64().unwrap();
    assert!(uses(&later) > uses(&first) && tokens(&later) > tokens(&first), "{} then {}", first.payload, later.payload);
    assert!(later.kind.is_transient(), "progress frames are not stored");
    assert_eq!(stdin_lines(&h).len(), stdin, "showing them writes nothing");
    chat.terminate().await.unwrap();
}

/// The idle ceiling waits for a pending wakeup (with its note, writing nothing) and closes
/// the chat after the wakeup fired; a wakeup that never fires holds it until it expires.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_idle_ceiling_waits_for_a_wakeup_and_resumes_after_it_fires_or_expires() {
    let h = Harness::new(Options { chat_idle_exit: Some(Duration::from_millis(1200)), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, at) = after_turn(&h, &profile, "wakeup soon please").await;
    let scheduled = rec.seen.iter().rfind(|e| e.kind == EventKind::ScheduleChanged).unwrap();
    assert_eq!(scheduled.payload["jobs"][0]["source"], "wakeup");
    assert_eq!(chat.close_facts().unwrap().scheduled, 1);
    let stdin = stdin_lines(&h).len();
    // Past the ceiling: held, with its note.
    let held = rec.wait_from(at, "the idle note", |e| other(e, "idleCeilingHeld")).await;
    assert_eq!(held.payload["reasons"], serde_json::json!(["schedule"]));
    assert!(chat.is_running());
    assert_eq!(stdin_lines(&h).len(), stdin, "extending the ceiling writes nothing");
    // The wakeup fires (a turn the CLI started), then the ceiling applies again.
    let fired = rec
        .wait_from(at, "the fired job", |e| e.kind == EventKind::ScheduleChanged && e.payload["reason"] == "fired")
        .await;
    assert_eq!(fired.payload["jobs"], serde_json::json!([]));
    // Its result names nothing; the lifecycle frame does, and the footer reads it.
    let woken = rec
        .wait_from(at, "the wakeup's turn", |e| {
            e.kind == EventKind::TurnCompleted && e.payload["origin"]["kind"] == "wakeup"
        })
        .await;
    assert_eq!(woken.payload["userMessageIds"], serde_json::json!([]));
    let exit = rec.next_kind(at, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["idleExit"], true);
    assert_eq!(rec.seen.iter().filter(|e| other(e, "idleCeilingHeld")).count(), 1, "one note per hold");

    // A wakeup that never fires: held until it expires, then closed.
    let (chat, mut rec, at) = after_turn(&h, &profile, "wakeup stale please").await;
    assert_eq!(chat.close_facts().unwrap().scheduled, 1);
    let expired = rec
        .wait_from(at, "the expiry", |e| e.kind == EventKind::ScheduleChanged && e.payload["reason"] == "expired")
        .await;
    assert_eq!(expired.payload["jobs"], serde_json::json!([]));
    let exit = rec.next_kind(at, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["idleExit"], true);
    drop(chat);
}

/// A one-shot cron fires from its lifecycle frame alone, so the chat
/// may close right after its turn.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_one_shot_cron_is_marked_fired_by_its_turn() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, at) = after_turn(&h, &profile, "cron oneshot soon please").await;
    let scheduled = rec.seen.iter().rfind(|e| e.kind == EventKind::ScheduleChanged).unwrap();
    assert_eq!(scheduled.payload["jobs"][0]["source"], "cron");
    assert_eq!(scheduled.payload["jobs"][0]["recurring"], false);
    assert!(!chat.may_close());
    let fired = rec
        .wait_from(at, "the fired job", |e| e.kind == EventKind::ScheduleChanged && e.payload["reason"] == "fired")
        .await;
    assert_eq!(fired.payload["jobs"], serde_json::json!([]));
    rec.wait_from(at, "the cron's turn", |e| {
        e.kind == EventKind::TurnCompleted && e.payload["origin"]["kind"] == "cron"
    })
    .await;
    // The CLI's own `idle` follows the result.
    for _ in 0..100 {
        if chat.may_close() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(chat.may_close(), "{:?}", chat.close_facts());
    chat.terminate().await.unwrap();
}

/// A chat with a background agent, an ambient watcher or a session cron is never idle-closed
/// or evicted (one case each), and says why it stays open.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn background_work_watchers_and_crons_are_never_idle_closed_or_evicted() {
    let h = Harness::new(
        Options { chat_idle_exit: Some(Duration::from_millis(500)), ..Options::default() }
            .knob("FAKE_CLAUDE_BACKGROUND_MS", "60000"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let by = UserAction::clicked("session_send");
    for (prompt, reason) in
        [("background please", "background"), ("watcher please", "watcher"), ("cron please", "schedule")]
    {
        let (chat, mut rec, at) = after_turn(&h, &profile, prompt).await;
        let held = rec.wait_from(at, "the idle note", |e| other(e, "idleCeilingHeld")).await;
        assert_eq!(held.payload["reasons"][0], reason, "{prompt}: {}", held.payload);
        let before = chat.timer_wakeups();
        tokio::time::sleep(Duration::from_millis(900)).await;
        let facts = chat.close_facts().unwrap();
        assert!(!facts.may_close(), "{prompt}: {facts:?}");
        assert!(!chat.evict(&by, &SessionId::new("other"), Some("x")).await, "{prompt}: never evicted");
        assert!(chat.is_running(), "{prompt}: not idle-closed past the ceiling");
        assert!(chat.timer_wakeups() - before <= 2, "{prompt}: the timer does not spin");
        assert!(!rec.seen.iter().any(|e| other(e, "chatEvicted")));
        chat.terminate().await.unwrap();
    }
}

/// Automatic eviction: inside the user's launch that met the cap, the oldest idle
/// chat of the account closes (no stdin bytes) with a note that carries the approvals
/// sentence, and the launch goes through on the retry.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn eviction_closes_an_idle_chat_with_its_note_and_the_launch_goes_through() {
    let h = Harness::new(Options { cap: 2, ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (old, mut old_rec, _) = after_turn(&h, &profile, "hello").await;
    let (_busy, _busy_rec, _) = after_turn(&h, &profile, "watcher please").await;
    let (fifth, mut fifth_rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    assert_eq!(error_code(&fifth.launch().await.unwrap_err()), Some("profileBusy"));
    // What the desktop does inside the user's click (sessions/lifecycle.rs).
    let stdin = stdin_lines(&h).len();
    let by = UserAction::clicked("session_start");
    let mark = old_rec.mark();
    assert!(old.evict(&by, fifth.session_id(), Some("Fix the build")).await);
    assert!(old.wait_stopped(Duration::from_secs(8)).await);
    let note = old_rec.wait_from(mark, "the eviction note", |e| other(e, "chatEvicted")).await;
    let message = note.payload["message"].as_str().unwrap();
    assert!(message.contains("Closed to make room for \u{201c}Fix the build\u{201d}."), "{message}");
    assert!(message.contains("Approvals you gave in this chat will be asked again."), "{message}");
    assert_eq!(note.payload["forSessionId"], fifth.session_id().as_str());
    assert_eq!(old_rec.next_kind(mark, EventKind::ProcessExited).await.payload["exitCode"], 0);
    assert_eq!(stdin_lines(&h).len(), stdin, "closing stdin writes nothing");
    fifth.launch().await.unwrap();
    chat_idle(&mut fifth_rec).await;
    fifth.terminate().await.unwrap();
}

/// A process whose input closed but that runs on: the next send says Claude Code is
/// finishing background work after about 2 s (not 20 s, not `conversationOpen`).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_process_that_outlives_its_input_is_finishing_background_work() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_EOF_LINGER_MS", "15000")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, _) = after_turn(&h, &profile, "hello").await;
    // The CLI's `idle` may arrive after the turn's result, and until then the chat is
    // busy (`cli_busy`), so `close_idle` waits for it. The only turn's `running` comes first.
    rec.wait_from(0, "the CLI's idle state", |e| {
        e.kind == EventKind::SessionStateChanged && e.payload["state"] == "idle"
    })
    .await;
    assert!(chat.close_idle(&UserAction::clicked("profile_stop_idle_chats")).await);
    let started = Instant::now();
    let err = chat.send(text("next")).await.unwrap_err();
    let took = started.elapsed();
    assert_eq!(error_code(&err), Some("backgroundWork"), "{err}");
    assert!(took < Duration::from_secs(6), "refused after {took:?}");
    assert!(took >= Duration::from_millis(1500), "it waited a moment first ({took:?})");
    chat.terminate().await.unwrap();
}

/// A task's output from a passive tail of its file (no write), else
/// `get_task_output` at most every 2 s (sooner: the last read again); agents have none.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn task_output_tails_the_file_or_asks_the_cli_at_its_rate() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "60000")).await;
    let profile = h.signed_in_profile().await;
    // An account whose chats ran in many folders: the CLI keeps a folder of its own for each,
    // and this chat's comes after a hundred of them.
    let claude = h.paths.profile_tmp_dir(&profile.id).join("claude");
    for i in 0..100 {
        std::fs::create_dir_all(claude.join(format!("{i:016x}")).join("old-conversation").join("tasks")).unwrap();
    }
    let (chat, _rec, _) = after_turn(&h, &profile, "bgshell please").await;
    let by = UserAction::clicked("session_task_output");
    let stdin = stdin_lines(&h).len();
    let out = chat.task_output(OutputTrigger::Click(&by), "bash_1").await.unwrap();
    assert_eq!(out.source, "file");
    assert!(out.text.contains("VITE ready in 312 ms"), "{:?}", out.text);
    // Its colours stay for the view to draw; nothing else of the terminal does.
    assert!(out.text.contains("\u{1b}[32m➜\u{1b}[0m"), "{:?}", out.text);
    assert_eq!(out.text.matches('\u{1b}').count(), 2, "{:?}", out.text);
    assert_eq!(stdin_lines(&h).len(), stdin, "the tail writes nothing");
    let err = chat.task_output(OutputTrigger::Click(&by), "bash_9").await.unwrap_err();
    assert_eq!(error_code(&err), Some("unknownTask"));
    chat.terminate().await.unwrap();

    // No output file: the CLI's tail, rate-bounded.
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_TASK_OUTPUT", "cli").knob("FAKE_CLAUDE_BACKGROUND_MS", "60000"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, rec, _) = after_turn(&h, &profile, "bgshell background please").await;
    let view = ViewOpen::visible("session_task_output");
    let out = chat.task_output(OutputTrigger::Visible(&view), "bash_1").await.unwrap();
    assert_eq!((out.source, out.cached), ("cli", false));
    assert!(out.text.contains("VITE ready"));
    let again = chat.task_output(OutputTrigger::Visible(&view), "bash_1").await.unwrap();
    assert!(again.cached, "within the rate: the last read");
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let soon = chat.task_output(OutputTrigger::Visible(&view), "bash_1").await.unwrap();
    assert!(soon.cached, "get_task_output at most every 2 s");
    assert_eq!(h.log_events("get_task_output").len(), 1);
    tokio::time::sleep(Duration::from_millis(1000)).await;
    chat.task_output(OutputTrigger::Visible(&view), "bash_1").await.unwrap();
    assert_eq!(h.log_events("get_task_output").len(), 2);
    // An agent has no output to read: refused without a write.
    let agent = rec
        .seen
        .iter()
        .find(|e| e.kind == EventKind::TaskStarted && e.payload["kind"] == "agent")
        .unwrap()
        .payload["taskId"]
        .as_str()
        .unwrap()
        .to_string();
    let err = chat.task_output(OutputTrigger::Visible(&view), &agent).await.unwrap_err();
    assert_eq!(error_code(&err), Some("notAvailable"), "{err}");
    assert_eq!(h.log_events("get_task_output").len(), 2);
    chat.terminate().await.unwrap();
}

/// With only the composer on screen (no view asking), nothing is written
/// while background work runs and reports progress.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn nothing_is_written_while_background_work_runs_with_only_the_composer() {
    let h = Harness::new(
        Options { chat_idle_exit: Some(Duration::from_millis(400)), ..Options::default() }
            .knob("FAKE_CLAUDE_BACKGROUND_MS", "60000")
            .knob("FAKE_CLAUDE_TASK_PROGRESS_MS", "50"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, at) = after_turn(&h, &profile, "background bgshell watcher cron please").await;
    let stdin = stdin_lines(&h).len();
    rec.wait_from(at, "progress", |e| e.kind == EventKind::TaskProgress).await;
    tokio::time::sleep(Duration::from_millis(2500)).await;
    let mark = rec.mark();
    rec.wait_from(mark, "more progress", |e| e.kind == EventKind::TaskProgress).await;
    assert!(!chat.may_close(), "{:?}", chat.close_facts());
    assert_eq!(stdin_lines(&h).len(), stdin, "zero writes: {:?}", &stdin_lines(&h)[stdin..]);
    assert!(chat.is_running());
    chat.terminate().await.unwrap();
}

/// Transient task frames are coalesced into frames at least 16 ms apart, the latest
/// value per task.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn task_progress_is_coalesced_into_frames_of_at_least_16_ms() {
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_BACKGROUND_MS", "800").knob("FAKE_CLAUDE_TASK_PROGRESS_MS", "1"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, at) = after_turn(&h, &profile, "background please").await;
    rec.next_kind(at, EventKind::TaskEnded).await;
    let frames: Vec<&Event> = rec.seen[at..].iter().filter(|e| e.kind == EventKind::TaskProgress).collect();
    assert!(frames.len() >= 3, "{}", frames.len());
    assert!(frames.len() < 120, "coalesced: {} frames for ~800 reports", frames.len());
    for w in frames.windows(2) {
        assert!(
            w[1].ts.0 - w[0].ts.0 >= 16,
            "frames {} and {} are {} ms apart",
            w[0].payload,
            w[1].payload,
            w[1].ts.0 - w[0].ts.0
        );
    }
    let tokens: Vec<u64> = frames.iter().map(|e| e.payload["usage"]["tokens"].as_u64().unwrap()).collect();
    assert!(tokens.windows(2).all(|w| w[1] > w[0]), "the latest per frame: {tokens:?}");
    assert!(frames.iter().all(|e| e.kind.is_transient()));
    chat.terminate().await.unwrap();
}

/// A turn another session injected is labelled, not dropped; the session state arrives
/// with the env.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn injected_turns_are_labelled_and_the_session_state_arrives() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, rec, _) = after_turn(&h, &profile, "peer please").await;
    let injected =
        rec.seen.iter().find(|e| other(e, "userMessage") && e.payload["injected"] == true).expect("the injected turn");
    assert_eq!(injected.payload["origin"], "peer");
    assert!(injected.payload["text"].as_str().unwrap().contains("rebase is done"));
    let states: Vec<&str> = rec
        .seen
        .iter()
        .filter(|e| e.kind == EventKind::SessionStateChanged)
        .filter_map(|e| e.payload["state"].as_str())
        .collect();
    assert_eq!(states.first(), Some(&"running"), "{states:?}");
    let start = h.chat_starts().pop().unwrap();
    assert!(start["env_names"].as_array().unwrap().iter().any(|x| x == "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS"));
    chat.terminate().await.unwrap();
}

/// `session_background` and `session_cancel_queued`: refused without a write when there is
/// nothing to move or the message does not wait; a queued message is dropped on the click.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn background_and_cancel_queued_check_what_they_name() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec, _) = after_turn(&h, &profile, "hello").await;
    let by = UserAction::clicked("session_background");
    let stdin = stdin_lines(&h).len();
    assert_eq!(error_code(&chat.background(&by, None).await.unwrap_err()), Some("noTurnRunning"));
    assert_eq!(error_code(&chat.cancel_queued(&by, "u-unknown").await.unwrap_err()), Some("notQueued"));
    assert_eq!(stdin_lines(&h).len(), stdin);
    // A message queued behind a running turn, dropped on the click.
    let from = rec.mark();
    chat.send(text("lengthy reply")).await.unwrap();
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    assert_eq!(error_code(&chat.background(&by, Some("toolu_nope")).await.unwrap_err()), Some("unknownTask"));
    chat.send(text("and then this")).await.unwrap();
    let queued = rec
        .wait_from(from, "the queued prompt", |e| e.kind == EventKind::UserPrompt && e.payload["queued"] == true)
        .await;
    let item = queued.item_id.unwrap().as_str().to_string();
    chat.cancel_queued(&UserAction::clicked("session_cancel_queued"), &item).await.unwrap();
    let cancelled = rec.wait_from(from, "messagesCancelled", |e| other(e, "messagesCancelled")).await;
    assert_eq!(cancelled.payload["itemIds"], serde_json::json!([item]));
    assert_eq!(h.log_events("cancel_async_message")[0]["cancelled"], true);
    chat.terminate().await.unwrap();
}
