//! AI-1 end to end against fake-claude's `agents` (docs/design/redesign/agents-inbox.md 6.1,
//! 6.7): the model and usage of every response of an agent, once; its prompt, its answer and
//! the reason it failed; and a parent's Stop, which ends what it started.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::collections::BTreeMap;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::UserAction;
use monolith_core::{Event, EventKind, SessionHandle};
use serde_json::{Value, json};

fn other(e: &Event, name: &str) -> bool {
    e.kind == EventKind::Other(name.into())
}

fn notified(e: &Event) -> bool {
    e.kind == EventKind::TurnCompleted && e.payload["origin"]["kind"] == "task-notification"
}

fn payloads(events: &[Event], kind: &EventKind) -> Vec<Value> {
    events.iter().filter(|e| e.kind == *kind).map(|e| e.payload.clone()).collect()
}

/// Each token once: input, cache write and output.
fn once(usage: &Value) -> u64 {
    ["input", "cacheWrite", "output"].iter().map(|k| usage[k].as_u64().unwrap()).sum()
}

/// The CLI's totals of `model`, each token once (0 without a row).
fn total(turn: &Value, model: &str) -> u64 {
    let rows = turn["modelUsage"].as_array().unwrap();
    rows.iter()
        .filter(|r| r["model"] == model)
        .map(|r| {
            ["inputTokens", "cacheWriteTokens", "outputTokens"].iter().map(|k| r[k].as_u64().unwrap()).sum::<u64>()
        })
        .sum()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn agents_report_each_response_once_and_keep_their_prompt_and_answer() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_AGENT_STEP_MS", "60")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("agents please")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let at = rec.mark();
    rec.wait_from(at, "the first agent's turn", notified).await;
    let at = rec.mark();
    let last = rec.wait_from(at, "the second agent's turn", notified).await.payload;
    let events = rec.seen[from..].to_vec();

    // What each was asked, by whom it was started, and on which model it was launched.
    let started = payloads(&events, &EventKind::TaskStarted);
    let names: Vec<&str> = started.iter().map(|s| s["description"].as_str().unwrap()).collect();
    assert_eq!(names, ["Trace how a session starts", "Check resize callers", "Read the manifests", "Find the tests"]);
    assert_eq!(
        started[0]["prompt"],
        "Map how a session starts, resizes and ends. List every caller with its file and line."
    );
    assert!(started.iter().all(|s| s["prompt"].as_str().is_some_and(|p| !p.is_empty())));
    assert!(started[2..].iter().all(|s| s["parentTaskId"] == started[0]["taskId"] && s["depth"] == 2));
    let launched = |s: &Value| {
        let call = &s["toolUseId"];
        let done = events.iter().find(|e| e.kind == EventKind::ToolCallFinished && e.payload["toolUseId"] == *call);
        done.unwrap().payload["structured"]["resolvedModel"].as_str().unwrap().to_string()
    };
    let models: Vec<String> = started.iter().map(launched).collect();
    assert_eq!(models[0], "claude-sonnet-5-5");
    assert_eq!(models[2..], ["claude-haiku-5-5", "claude-haiku-5-5"]);

    // One `agentUsage` per response (five steps and the answer), stored, with its model.
    let usage: Vec<&Event> = events.iter().filter(|e| other(e, "agentUsage")).collect();
    assert!(usage.iter().all(|e| !e.kind.is_transient()), "a reload keeps them");
    let mut seen: BTreeMap<String, u64> = BTreeMap::new();
    for (s, model) in started.iter().zip(&models) {
        let own: Vec<&Value> = usage.iter().map(|e| &e.payload).filter(|p| p["toolUseId"] == s["toolUseId"]).collect();
        let mut ids: Vec<&str> = own.iter().map(|p| p["messageId"].as_str().unwrap()).collect();
        assert_eq!(ids.len(), 6, "{}", s["description"]);
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), 6, "once per message, also when it has several blocks: {}", s["description"]);
        assert!(own.iter().all(|p| p["agentId"] == s["taskId"] && p["model"] == model.as_str()));
        *seen.entry(model.clone()).or_default() += own.iter().map(|p| once(&p["usage"])).sum::<u64>();
    }

    // Its end: its answer, marked as one, and the CLI's own count.
    let ended = payloads(&events, &EventKind::TaskEnded);
    assert_eq!(ended.len(), 4);
    let end = |s: &Value| ended.iter().find(|e| e["taskId"] == s["taskId"]).unwrap().clone();
    for s in &started {
        let e = end(s);
        assert_eq!((&e["status"], &e["report"]), (&json!("completed"), &json!(true)), "{}", s["description"]);
        assert!(e["summary"].as_str().is_some_and(|t| !t.is_empty()));
    }
    assert!(end(&started[0])["summary"].as_str().unwrap().starts_with("## How a session starts\n"));
    let counts: Vec<u64> = started.iter().map(|s| end(s)["usage"]["tokens"].as_u64().unwrap()).collect();
    assert_eq!(counts, [48_980, 31_740, 9_880, 6_400]);

    // The running totals have every response; the frames' output counts are placeholders, so
    // what they add up to is a little less.
    assert_eq!(total(&last, "claude-sonnet-5-5"), counts[0]);
    assert_eq!(total(&last, "claude-haiku-5-5"), counts[2] + counts[3]);
    for model in ["claude-sonnet-5-5", "claude-haiku-5-5"] {
        let (framed, all) = (seen[model], total(&last, model));
        assert!(framed < all && all - framed < 1_500, "{model}: {framed} of {all}");
    }
    // The main conversation's responses name themselves, once each.
    let main = payloads(&events, &EventKind::UsageUpdated);
    let mut ids: Vec<&str> = main.iter().map(|p| p["messageId"].as_str().unwrap()).collect();
    assert!(ids.len() >= 4);
    ids.sort_unstable();
    ids.dedup();
    assert_eq!(ids.len(), main.len());
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A parent's Stop ends what it started, in the registry too: its children are refused a Stop
/// of their own without a write. The other agent and the dev server run on.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stopping_a_parent_ends_its_children_in_the_registry() {
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_AGENT_STEP_MS", "300").knob("FAKE_CLAUDE_EOF_LINGER_MS", "0"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("agents bgshell cron")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    for _ in 0..2 {
        let at = rec.mark();
        rec.wait_from(at, "a child", |e| e.kind == EventKind::TaskStarted && e.payload["parentTaskId"].is_string())
            .await;
    }
    let started = payloads(&rec.seen[from..], &EventKind::TaskStarted);
    let task = |name: &str| {
        let s = started.iter().find(|s| s["description"] == name).unwrap_or_else(|| panic!("{name}: {started:#?}"));
        s["taskId"].as_str().unwrap().to_string()
    };
    let (parent, sibling, shell) =
        (task("Trace how a session starts"), task("Check resize callers"), task("npm run dev"));
    let children = [task("Read the manifests"), task("Find the tests")];
    assert!(rec.seen[from..].iter().any(|e| e.kind == EventKind::ScheduleChanged), "the cron");

    let by = UserAction::clicked("session_stop_task");
    let at = rec.mark();
    chat.stop_task(&by, &parent).await.unwrap();
    rec.wait_from(at, "the parent's end", |e| e.kind == EventKind::TaskEnded && e.payload["taskId"] == parent.as_str())
        .await;
    let ended = payloads(&rec.seen[at..], &EventKind::TaskEnded);
    let stopped: Vec<&str> =
        ended.iter().filter(|e| e["status"] == "stopped").map(|e| e["taskId"].as_str().unwrap()).collect();
    assert!(children.iter().all(|c| stopped.contains(&c.as_str())), "{ended:#?}");
    assert!(ended.iter().all(|e| e["report"] == false), "no answer came");
    rec.wait_from(at, "the smaller set", |e| {
        e.kind == EventKind::BackgroundTasksChanged
            && e.payload["tasks"].as_array().is_some_and(|t| {
                let ids: Vec<&str> = t.iter().filter_map(|t| t["taskId"].as_str()).collect();
                ids == [sibling.as_str(), shell.as_str()]
            })
    })
    .await;
    let stdin = h.log_events("stdin").len();
    for ended in [&parent, &children[0], &children[1]] {
        let err = chat.stop_task(&by, ended).await.unwrap_err();
        assert_eq!(error_code(&err), Some("unknownTask"), "{err}");
    }
    assert_eq!(h.log_events("stdin").len(), stdin, "nothing was written for them");
    assert_eq!(h.log_events("stop_task").len(), 1, "one Stop, on the click");
    // The others still stop on their own.
    for running in [&sibling, &shell] {
        chat.stop_task(&by, running).await.unwrap();
        rec.wait_from(at, "its end", |e| {
            e.kind == EventKind::TaskEnded
                && e.payload["taskId"] == running.as_str()
                && e.payload["status"] == "stopped"
        })
        .await;
    }
    chat.terminate().await.unwrap();
}

/// Why a task failed comes with its update; its end's summary is the CLI's line, no answer.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_failed_agent_says_why() {
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_AGENT_STEP_MS", "20").knob("FAKE_CLAUDE_BACKGROUND_STATUS", "failed"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("agents please")).await.unwrap();
    let ended = rec.next_kind(from, EventKind::TaskEnded).await.payload;
    assert_eq!((&ended["status"], &ended["report"]), (&json!("failed"), &json!(false)));
    let update = rec.seen[from..]
        .iter()
        .find(|e| e.kind == EventKind::TaskUpdated && e.payload["taskId"] == ended["taskId"])
        .expect("its update");
    assert_eq!(update.payload["status"], "failed");
    assert_eq!(update.payload["error"], "API Error: 500 Internal server error");
    chat.terminate().await.unwrap();
}
