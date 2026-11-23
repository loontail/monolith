//! Chats on the structured transport end to end: what the stream maps to (tools,
//! subagents and todos nested by parent, the live thinking and output counters).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use dardanus_core::EventKind;
use serde_json::json;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn tools_subagents_and_todos_are_mapped_and_nested() {
    // TodoWrite: 2.1.330 offers no todo tools on Opus 5.5 by default (its Task* tools come
    // with W2-10), so the fake's earlier tool list keeps the TodoWrite mapping covered.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_LEGACY", "tools")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("read todo agent big")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let started: Vec<&dardanus_core::Event> =
        rec.seen[from..].iter().filter(|e| e.kind == EventKind::ToolCallStarted).collect();
    let kinds: Vec<&str> = started.iter().map(|e| e.payload["kind"].as_str().unwrap()).collect();
    assert!(
        kinds.contains(&"read") && kinds.contains(&"todo") && kinds.contains(&"task") && kinds.contains(&"search"),
        "{kinds:?}"
    );
    let task = started.iter().find(|e| e.payload["kind"] == "task").unwrap();
    let task_id = task.payload["toolUseId"].as_str().unwrap().to_string();
    let sub = rec.seen.iter().find(|e| e.kind == EventKind::SubagentStarted).unwrap();
    assert_eq!(sub.payload["agentType"], "Explore");
    assert_eq!(sub.payload["toolUseId"], task_id.as_str());
    let child = started.iter().find(|e| e.payload["parentToolUseId"] == task_id.as_str()).expect("a nested tool call");
    assert_eq!(child.payload["name"], "Read");
    assert!(
        rec.seen.iter().any(|e| e.kind == EventKind::SubagentStopped && e.payload["toolUseId"] == task_id.as_str())
    );
    let todos = rec.seen.iter().find(|e| e.kind == EventKind::TaskListChanged).unwrap();
    assert_eq!(todos.payload["todos"].as_array().unwrap().len(), 3);
    assert_eq!(
        todos.payload["todos"][1],
        json!({ "content": "Fix the bug", "activeForm": "Fixing the bug", "status": "in_progress" })
    );
    let big = rec
        .seen
        .iter()
        .filter(|e| e.kind == EventKind::ToolCallFinished)
        .find(|e| e.payload["result"]["truncated"] == true)
        .expect("the 100 KB result is truncated for storage");
    assert_eq!(big.payload["result"]["bytes"], 100_000);
    let finished = rec.seen.iter().filter(|e| e.kind == EventKind::ToolCallFinished).count();
    assert_eq!(finished, started.len(), "every call finished");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn thinking_and_output_counters_stream_live_and_the_turn_totals_thinking() {
    // The omitted display is 2.1.330's default (Opus 5.5).
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("ponder this")).await.unwrap();
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    let progress: Vec<&dardanus_core::Event> =
        rec.seen[from..].iter().filter(|e| e.kind == EventKind::AgentThinkingProgress).collect();
    assert!(progress.len() >= 10, "{}", progress.len());
    assert_eq!(progress[0].payload["started"], true, "the start of the block opens the live row");
    assert!(progress.iter().all(|e| e.seq == 0 && e.kind.is_transient()));
    let estimates: Vec<u64> = progress[1..].iter().map(|e| e.payload["estimatedTokens"].as_u64().unwrap()).collect();
    assert!(estimates.windows(2).all(|w| w[0] < w[1]), "a running estimate: {estimates:?}");
    let thinking = rec.seen[from..].iter().find(|e| e.kind == EventKind::AgentThinking).unwrap();
    assert_eq!(thinking.payload["text"], "", "omitted display");
    assert_eq!(progress[1].payload["messageId"], thinking.payload["messageId"]);
    assert_eq!(progress[1].payload["blockIndex"], thinking.payload["blockIndex"]);
    assert!(
        rec.seen[from..]
            .iter()
            .any(|e| e.kind == EventKind::OutputProgress && e.payload["outputTokens"].as_u64().unwrap() > 0)
    );
    assert_eq!(done.payload["usage"]["thinking"].as_u64().unwrap(), *estimates.last().unwrap());
    stop_and_check(&h, &chat, &mut rec).await;
}
