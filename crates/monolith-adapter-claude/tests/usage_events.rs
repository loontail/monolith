//! What a chat's tokens and its agents' facts are counted from, on the real conversations b1,
//! b2 (its resume) and b3 (a background agent): fixtures/claude/2.1.331/stream.
//!
//! The events the mapper gives for them are kept as fixtures/claude/2.1.331/events/<name>.json
//! (one event per line: kind, time, payload). The UI's tests read the same files
//! (`apps/desktop/src/lib/usage/tokens.test.ts`), so both sides agree on real frames.
//! `MONOLITH_UPDATE_FIXTURES=1 cargo test -p monolith-adapter-claude --test usage_events`
//! writes them again after a change here.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use monolith_adapter_claude::stream::StreamMapper;
use monolith_core::{Event, EventKind, SessionId, Timestamp};
use serde_json::{Value, json};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/claude/2.1.331")
}

/// The events of one recorded conversation, at the recording's times (ms from its start).
fn events(name: &str) -> Vec<Event> {
    let path = fixtures().join("stream").join(format!("{name}.ndjson"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut mapper = StreamMapper::new(SessionId::new("s1"));
    text.lines()
        .map(|l| serde_json::from_str::<Value>(l).unwrap())
        .filter(|r| r["dir"] == "out" && r["line"].is_object())
        .flat_map(|r| mapper.map(&r["line"], Timestamp(r["t"].as_i64().unwrap_or(0))).events)
        .collect()
}

fn other(e: &Event, name: &str) -> bool {
    e.kind == EventKind::Other(name.into())
}

/// The part of the events the tokens and the agents' facts are read from.
fn kept(all: Vec<Event>) -> Vec<Value> {
    let mut agent_calls = BTreeSet::new();
    let mut out = Vec::new();
    for e in all {
        let call = e.payload["toolUseId"].as_str().unwrap_or("").to_string();
        let mut payload = e.payload.clone();
        let keep = match &e.kind {
            EventKind::UsageUpdated
            | EventKind::TurnCompleted
            | EventKind::TurnFailed
            | EventKind::TaskStarted
            | EventKind::TaskUpdated
            | EventKind::TaskEnded
            | EventKind::BackgroundTasksChanged
            | EventKind::SubagentStarted => true,
            EventKind::ToolCallStarted => e.payload["kind"] == "task" && agent_calls.insert(call),
            EventKind::ToolCallFinished => agent_calls.contains(&call),
            // Which conversation it is, without the lists an init carries.
            EventKind::VendorSessionStarted => {
                payload =
                    json!({ "vendorSessionId": payload["vendorSessionId"], "main": true, "source": payload["source"] });
                true
            }
            _ => other(&e, "agentUsage") || other(&e, "subagentBackgrounded"),
        };
        if keep {
            out.push(json!({ "kind": e.kind, "ts": e.ts.0, "payload": payload }));
        }
    }
    out
}

fn counted(e: &Value) -> (String, u64) {
    let p = &e["payload"];
    let usage = &p["usage"];
    let n = |k: &str| usage[k].as_u64().unwrap();
    let key = format!("{} {}", p["toolUseId"].as_str().unwrap_or(""), p["messageId"].as_str().unwrap());
    (key, n("input") + n("cacheWrite") + n("output"))
}

/// The CLI's running totals of a turn end, each token once, or None when it has none.
fn totals(e: &Value) -> Option<u64> {
    let rows = e["payload"]["modelUsage"].as_array()?;
    let n = |row: &Value, k: &str| row[k].as_u64().unwrap();
    Some(rows.iter().map(|r| n(r, "inputTokens") + n(r, "cacheWriteTokens") + n(r, "outputTokens")).sum())
}

/// At each turn end: what the responses add up to since the last one, on top of its totals,
/// against the totals the CLI reports (`(counted, reported)`).
fn turns(events: &[Value], mut base: u64) -> Vec<(u64, Option<u64>)> {
    let mut live: BTreeMap<String, u64> = BTreeMap::new();
    let mut out = Vec::new();
    for e in events {
        match e["kind"]["value"].as_str().or_else(|| e["kind"]["type"].as_str()).unwrap() {
            "usageUpdated" | "agentUsage" => {
                let (key, n) = counted(e);
                live.insert(key, n);
            }
            "vendorSessionStarted" if e["payload"]["source"] == "reset" => {
                base = 0;
                live.clear();
            }
            "turnCompleted" | "turnFailed" => {
                let reported = totals(e);
                out.push((base + live.values().sum::<u64>(), reported));
                if let Some(n) = reported {
                    base = n;
                    live.clear();
                }
            }
            _ => {}
        }
    }
    out
}

/// Every API response is reported once: counted as input + cache write + output they give the
/// CLI's own totals at every turn end, an interrupted one included. A conversation's `/clear`
/// starts over. Only a subagent's output is a placeholder (b3: 7 for 8).
#[test]
fn the_responses_add_up_to_the_cli_totals() {
    let b1 = kept(events("b1-main"));
    let sums =
        [(14_192, Some(14_192)), (17_442, Some(17_442)), (18_263, Some(18_263)), (0, None), (40_069, Some(40_069))];
    assert_eq!(turns(&b1, 0), sums);
    // The resumed process's totals go on from the first one's.
    let b2 = kept(events("b2-resume"));
    assert_eq!(turns(&b2, 40_069), [(48_161, Some(48_161)), (53_346, Some(53_346))]);
    let b3 = kept(events("b3-background"));
    assert_eq!(turns(&b3, 0), [(35_483, Some(35_484)), (38_945, Some(38_945)), (39_391, Some(39_391))]);
}

#[test]
fn the_kept_events_are_the_ones_the_ui_tests_read() {
    for name in ["b1-main", "b2-resume", "b3-background"] {
        let rows = kept(events(name));
        let path = fixtures().join("events").join(format!("{name}.json"));
        if std::env::var_os("MONOLITH_UPDATE_FIXTURES").is_some() {
            let lines: Vec<String> = rows.iter().map(Value::to_string).collect();
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, format!("[\n{}\n]\n", lines.join(",\n"))).unwrap();
        }
        let text = std::fs::read_to_string(&path).unwrap_or_default();
        let known: Vec<Value> = serde_json::from_str(&text).unwrap_or_default();
        assert!(known == rows, "{} is out of date: run with MONOLITH_UPDATE_FIXTURES=1", path.display());
    }
}
