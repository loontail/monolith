//! CT-2 end to end against fake-claude: hook runs arrive as `hookRun` events with their outcome
//! and no output; a failed or blocking one says why in one masked, transient line; nothing of
//! what a hook printed reaches the event log or Monolith's own logs; a flood is bounded and
//! counted while failures are all kept; Monolith's own bridge hook leaves no trace. Its own
//! test binary: it installs a global log subscriber.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::collections::BTreeSet;
use std::io::Write;
use std::path::Path;
use std::sync::{Mutex, Once};
use std::time::Duration;

use common::chat::*;
use common::*;
use monolith_adapter_claude::structured::ChatSession;
use monolith_core::{Event, EventKind, Profile, SessionHandle};
use monolith_store::Store;
use serde_json::{Value, json};

/// What every hook of the fake's scenarios prints (`scenarios/hooks.rs`).
const OUTPUT: &str = "fake-hook-output";

static LOGS: Mutex<Vec<u8>> = Mutex::new(Vec::new());
static LOGGING: Once = Once::new();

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

fn capture_logs() {
    LOGGING.call_once(|| {
        tracing_subscriber::fmt()
            .with_env_filter(tracing_subscriber::EnvFilter::new("trace"))
            .with_writer(|| Capture)
            .with_ansi(false)
            .init();
    });
}

/// Sends `prompt` and returns the events of its turn.
async fn turn(chat: &ChatSession, rec: &mut Recorder, prompt: &str) -> Vec<Event> {
    let from = rec.mark();
    chat.send(text(prompt)).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.seen[from..].to_vec()
}

fn of(events: &[Event], kind: EventKind) -> Vec<&Value> {
    events.iter().filter(|e| e.kind == kind).map(|e| &e.payload).collect()
}

/// The chat's stored events, in a database file of their own, as the desktop appends them.
fn event_log(dir: &Path, profile: &Profile, h: &Harness, chat: &ChatSession, events: &[Event]) -> Vec<u8> {
    std::fs::create_dir_all(dir).unwrap();
    let file = dir.join("log.sqlite");
    let store = Store::open(&file).unwrap();
    store.upsert_profile(profile).unwrap();
    store.upsert_project(&h.project).unwrap();
    let mut session = h.session(profile);
    session.id = chat.session_id().clone();
    store.upsert_session(&session).unwrap();
    let mut kept = 0;
    for e in events.iter().filter(|e| !e.kind.is_transient()) {
        store.append_event(&mut e.clone()).unwrap();
        kept += 1;
    }
    let stored = store.events_after(chat.session_id(), 0, 100_000).unwrap();
    assert_eq!(stored.len(), kept);
    drop(store);
    walk(dir).iter().flat_map(|f| std::fs::read(f).unwrap()).collect()
}

fn holds(bytes: &[u8], text: &str) -> bool {
    bytes.windows(text.len()).any(|w| w == text.as_bytes())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn hook_runs_are_kept_without_their_output() {
    capture_logs();
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = h.chat_starts().pop().unwrap();
    let argv = start["argv"].as_array().unwrap();
    assert!(argv.iter().any(|a| a == "--include-hook-events"), "{argv:?}");

    let events = turn(&chat, &mut rec, "hookrun please").await;
    let runs = of(&events, EventKind::HookRun);
    let ends: Vec<(&str, &str, &str, Option<i64>)> = runs
        .iter()
        .map(|p| {
            let s = |k: &str| p[k].as_str().unwrap();
            (s("hookId"), s("name"), s("outcome"), p["exitCode"].as_i64())
        })
        .collect();
    assert_eq!(
        ends,
        [
            ("hook-ok", "PreToolUse:Write", "success", Some(0)),
            ("hook-block", "PreToolUse:Bash", "blocked", Some(2)),
            ("hook-fail", "PostToolUse:Write", "failed", Some(1)),
            ("hook-cancel", "UserPromptSubmit", "cancelled", None),
            ("hook-b", "PostToolUse:Edit", "success", Some(0)),
            ("hook-a", "PostToolUse:Edit", "success", Some(0)),
        ]
    );
    let keys = ["durationMs", "event", "exitCode", "hookId", "name", "order", "outcome", "startedAt"];
    for p in &runs {
        let have: BTreeSet<&str> = p.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(have, BTreeSet::from(keys), "{p}");
        assert!(p["startedAt"].as_i64().unwrap() > 0 && p["durationMs"].as_i64().unwrap() >= 0);
    }
    assert!(runs[0]["durationMs"].as_i64().unwrap() >= 40, "it took a moment: {}", runs[0]);
    // The parallel pair ended in the other order than it started.
    let order: Vec<u64> = runs.iter().map(|p| p["order"].as_u64().unwrap()).collect();
    assert_eq!(order, [1, 2, 3, 4, 6, 5]);

    // Why: one line of the hook's own words, its credential masked, live only.
    let problems = of(&events, EventKind::HookProblem);
    assert_eq!(
        problems,
        [
            &json!({ "hookId": "hook-block", "text": "check-path: C:\\work is outside the project, GITHUB_TOKEN=•••" }),
            &json!({ "hookId": "hook-fail", "text": format!("{OUTPUT} stdout") }),
        ]
    );
    assert!(events.iter().filter(|e| e.kind == EventKind::HookProblem).all(|e| e.kind.is_transient() && e.seq == 0));
    assert!(!rec.seen.iter().any(|e| e.kind == EventKind::Warning), "{:?}", rec.kinds());
    stop_and_check(&h, &chat, &mut rec).await;

    // The event log holds the runs, and nothing a hook printed; nor do the logs.
    let log = event_log(&h.tmp.path().join("log"), &profile, &h, &chat, &rec.seen);
    assert!(holds(&log, "PreToolUse:Bash") && holds(&log, "blocked"));
    let logs = LOGS.lock().unwrap().clone();
    assert!(holds(&logs, "chat process started"), "the logs were captured");
    for printed in [OUTPUT, "check-path", "a1B2c3D4e5F6", "ghp_"] {
        assert!(!holds(&log, printed), "{printed} in the event log");
        assert!(!holds(&logs, printed), "{printed} in the logs");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_flood_is_counted_and_every_failure_is_kept() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;

    // 200 runs at once: the first fifty of each second are kept, one row counts the rest, at
    // the latest when its second is over.
    let from = rec.mark();
    turn(&chat, &mut rec, "hookflood").await;
    let (kept, counts) = loop {
        let runs = rec.seen[from..].iter().filter(|e| e.kind == EventKind::HookRun);
        let (counts, kept): (Vec<&Event>, Vec<&Event>) = runs.partition(|e| e.payload["hookId"].is_null());
        let skipped: u64 = counts.iter().map(|e| e.payload["skipped"].as_u64().unwrap()).sum();
        let all = kept.len() as u64 + skipped;
        assert!(all <= 200, "{all} runs are kept or counted");
        if all == 200 {
            break (kept, counts.len());
        }
        let next = rec.mark();
        rec.wait_from(next, "every run, kept or counted", |e| e.kind == EventKind::HookRun).await;
    };
    // However many seconds the 200 took on this machine.
    let ms = usize::try_from(kept[kept.len() - 1].ts.0 - kept[0].ts.0).unwrap();
    let seconds = ms / 1000 + 1;
    assert!(kept.len() <= 50 * seconds && counts <= seconds, "{} kept, {counts} counts in {ms} ms", kept.len());

    // Failures are kept whatever their number.
    let from = rec.mark();
    turn(&chat, &mut rec, "hookfails").await;
    let fails = of(&rec.seen[from..], EventKind::HookRun);
    assert_eq!(fails.iter().filter(|p| p["outcome"] == "failed").count(), 1200);
    assert_eq!(of(&rec.seen[from..], EventKind::HookProblem).len(), 1200);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Hooks that run in an idle chat are kept, and its process ends in spite of them: the idle
/// ceiling counts from the chat's own last line.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn hooks_of_an_idle_chat_do_not_move_its_idle_ceiling() {
    let h = Harness::new(Options { chat_idle_exit: Some(Duration::from_millis(1500)), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    turn(&chat, &mut rec, "hookidle").await;
    // A run every 200 ms, for longer than this waits.
    rec.wait_from(from, "the idle ceiling", |e| is_other(e, "idleExit")).await;
    assert!(of(&rec.seen[from..], EventKind::HookRun).iter().any(|p| p["name"] == "FileChanged:notes.md"));
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!((&exit.payload["idleExit"], &exit.payload["exitCode"]), (&json!(true), &json!(0)));
    rec.wait_from(from, "exited", |e| state(e, "exited") && e.payload["reason"] == "idle").await;
    chat.terminate().await.unwrap();
}

/// The fake reports the bridge's `Elicitation` hook like any other; nothing of it is kept,
/// unless the project, the account or a loaded plugin handles the event too.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_bridge_hook_leaves_no_trace() {
    async fn elicits(h: &Harness, profile: &Profile) -> Vec<String> {
        let (chat, mut rec) = h.started_chat(profile).await;
        let from = rec.mark();
        chat.send(text("elicit a color")).await.unwrap();
        let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
        chat.answer(request_id(&opened), pick("decline")).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
        let names = of(&rec.seen, EventKind::HookRun).iter().map(|p| p["name"].as_str().unwrap().to_string()).collect();
        stop_and_check(h, &chat, &mut rec).await;
        names
    }
    const KEPT: [&str; 1] = ["Elicitation:fake-mcp"];
    let handler = json!({ "hooks": { "Elicitation": [{ "hooks": [{ "type": "command", "command": "ask.cmd" }] }] } });
    let write = |file: &Path, v: &Value| {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, v.to_string()).unwrap();
    };
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_EXTENSIONS", "rich")).await;
    let profile = h.signed_in_profile().await;
    assert!(elicits(&h, &profile).await.is_empty(), "only the bridge handles it");

    let project = h.project.path.join(".claude").join("settings.json");
    write(&project, &handler);
    assert_eq!(elicits(&h, &profile).await, KEPT, "the project handles it too");
    std::fs::remove_file(&project).unwrap();
    assert!(elicits(&h, &profile).await.is_empty());

    let config = h.adapter.account_config_dir(&profile).unwrap();
    let account = config.join("settings.json");
    let before = std::fs::read(&account).unwrap();
    let mut settings: Value = serde_json::from_slice(&before).unwrap();
    settings["hooks"] = handler["hooks"].clone();
    write(&account, &settings);
    assert_eq!(elicits(&h, &profile).await, KEPT, "the account handles it too");
    std::fs::write(&account, &before).unwrap();
    assert!(elicits(&h, &profile).await.is_empty());

    // A plugin the init names, inside the account's folder.
    let (chat, mut rec) = h.started_chat(&profile).await;
    turn(&chat, &mut rec, "hello").await;
    let started = rec.seen.iter().find(|e| e.kind == EventKind::VendorSessionStarted).unwrap().payload.clone();
    stop_and_check(&h, &chat, &mut rec).await;
    let folder = started["loadedPlugins"].as_array().unwrap().iter().find_map(|p| p["path"].as_str()).unwrap();
    assert!(Path::new(folder).starts_with(&config), "{folder}");
    write(&Path::new(folder).join("hooks").join("hooks.json"), &handler);
    assert_eq!(elicits(&h, &profile).await, KEPT, "a loaded plugin handles it too");
}
