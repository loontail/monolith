//! The shapes of the events real conversations give: every recording of the newest
//! fixtures/claude/<version>/stream, as the session makes its events (tests/common), reduced per
//! event kind to each payload path's count, types and words (`scrub_fixtures::shapes`), with the
//! rhythm of the live counters beside them.
//!
//! Kept as fixtures/claude/<version>/events/shapes.json. The UI's dev mocks are held to it
//! (apps/desktop/src/lib/dev/mocks/conformance.test.ts): a field the UI reads is in this file or
//! in the mocks' own list of what no recording has yet. `MONOLITH_UPDATE_FIXTURES=1 cargo test -p
//! monolith-adapter-claude --test event_shapes` writes it again after a change of the mapper or
//! of the recordings; a stale file fails.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::collections::{BTreeMap, BTreeSet};

use monolith_core::{Event, EventKind};
use scrub_fixtures::shapes::Shapes;
use serde_json::{Map, Value, json};

/// How often each value of a count occurred (`{"1": 40, "2": 3}`).
type Histogram = BTreeMap<String, u64>;

fn bump(h: &mut Histogram, key: impl ToString) {
    *h.entry(key.to_string()).or_default() += 1;
}

/// `{min, median, max}` of some numbers (all 0 when there are none).
fn spread(mut v: Vec<i64>) -> Value {
    v.sort_unstable();
    let pick = |i: usize| v.get(i).copied().unwrap_or(0);
    json!({ "min": pick(0), "median": pick(v.len() / 2), "max": v.last().copied().unwrap_or(0) })
}

fn str_of<'a>(e: &'a Event, key: &str) -> Option<&'a str> {
    e.payload.get(key).and_then(Value::as_str)
}

/// The pace of what streams live, per recording, joined:
/// - `responses`: per main-conversation API response (its `messageId`), how many
///   `outputProgress` and `usageUpdated` it had (`"outputProgress=1 usageUpdated=1": n`);
/// - `thinking`: per thinking block (`agentThinkingProgress` `started`), how many estimates
///   followed it, how often an estimate went down, the time between estimates and the last
///   estimate; `withoutBlock` counts estimates outside an open block;
/// - `taskProgress`: per task, how many frames reached the chat, and their spacing.
fn rhythm(all: &[(String, Vec<Event>)]) -> Value {
    let mut responses = Histogram::new();
    let (mut steps, mut down, mut gaps, mut last_estimates) = (Histogram::new(), 0u64, Vec::new(), Vec::new());
    let mut without_block = 0u64;
    let (mut task_frames, mut task_gaps) = (Histogram::new(), Vec::new());
    for (_, events) in all {
        let mut per_message: BTreeMap<String, (u64, u64)> = BTreeMap::new();
        let mut order: Vec<String> = Vec::new();
        // The open block: its key, estimates and the time of the last one.
        let mut block: Option<(String, Vec<i64>, i64)> = None;
        let mut close = |block: &mut Option<(String, Vec<i64>, i64)>| {
            if let Some((_, est, _)) = block.take() {
                bump(&mut steps, est.len());
                down += est.windows(2).filter(|w| w[1] < w[0]).count() as u64;
                if let Some(l) = est.last() {
                    last_estimates.push(*l);
                }
            }
        };
        let mut tasks: BTreeMap<String, Vec<i64>> = BTreeMap::new();
        for e in events {
            match &e.kind {
                EventKind::OutputProgress | EventKind::UsageUpdated => {
                    let id = str_of(e, "messageId").unwrap_or("?").to_string();
                    if !per_message.contains_key(&id) {
                        order.push(id.clone());
                    }
                    let n = per_message.entry(id).or_default();
                    if e.kind == EventKind::OutputProgress { n.0 += 1 } else { n.1 += 1 }
                }
                EventKind::AgentThinkingProgress => {
                    let key = format!("{}:{}", str_of(e, "messageId").unwrap_or("?"), e.payload["blockIndex"]);
                    if e.payload["started"] == true {
                        close(&mut block);
                        block = Some((key, Vec::new(), e.ts.0));
                    } else if e.payload.get("blockIndex").is_none() {
                        without_block += 1;
                    } else if let Some((open, est, t)) = &mut block
                        && *open == key
                    {
                        est.push(e.payload["estimatedTokens"].as_i64().unwrap_or(0));
                        gaps.push(e.ts.0 - *t);
                        *t = e.ts.0;
                    }
                }
                EventKind::AgentThinking => close(&mut block),
                EventKind::TaskProgress => {
                    tasks.entry(str_of(e, "taskId").unwrap_or("?").to_string()).or_default().push(e.ts.0);
                }
                _ => {}
            }
        }
        close(&mut block);
        for id in order {
            let (progress, usage) = per_message[&id];
            bump(&mut responses, format!("outputProgress={progress} usageUpdated={usage}"));
        }
        for times in tasks.values() {
            bump(&mut task_frames, times.len());
            task_gaps.extend(times.windows(2).map(|w| w[1] - w[0]));
        }
    }
    json!({
        "responses": responses,
        "thinking": {
            "estimatesPerBlock": steps,
            "estimatesThatWentDown": down,
            "msBetweenEstimates": spread(gaps),
            "lastEstimate": spread(last_estimates),
            "withoutBlock": without_block,
        },
        "taskProgress": { "framesPerTask": task_frames, "msBetweenFrames": spread(task_gaps) },
    })
}

/// The file's content for the given recordings' events.
fn document(version: &str, all: &[(String, Vec<Event>)]) -> Value {
    let mut kinds = Shapes::new();
    let mut seen_in: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for (name, events) in all {
        for e in events {
            let kind = common::kind_name(&e.kind);
            kinds.entry(kind.clone()).or_default().add(&e.payload);
            seen_in.entry(kind).or_default().insert(name.clone());
        }
    }
    let kinds: Map<String, Value> = kinds
        .iter()
        .map(|(k, shape)| {
            let mut v = shape.to_json();
            v["recordings"] = json!(seen_in[k]);
            (k.clone(), v)
        })
        .collect();
    json!({
        "version": version,
        "recordings": all.iter().map(|(n, _)| n.clone()).collect::<Vec<_>>(),
        "kinds": kinds,
        "rhythm": rhythm(all),
    })
}

fn all_events() -> Vec<(String, Vec<Event>)> {
    common::recordings().iter().map(|r| (r.name.clone(), common::session_events(r))).collect()
}

#[test]
fn the_shapes_file_is_up_to_date() {
    let (version, dir) = common::newest();
    let doc = document(&version, &all_events());
    let path = dir.join("events").join("shapes.json");
    if std::env::var_os("MONOLITH_UPDATE_FIXTURES").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    }
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let known: Value = serde_json::from_str(&text).unwrap_or_default();
    assert!(known == doc, "{} is out of date: run with MONOLITH_UPDATE_FIXTURES=1", path.display());
}

/// The rhythm the dev mocks are held to, as the recordings have it: every API response
/// reports its usage once and its output count at least once; no estimate of a thinking block
/// goes down.
#[test]
fn every_response_reports_its_usage_once_and_estimates_only_grow() {
    let doc = rhythm(&all_events());
    let responses = doc["responses"].as_object().unwrap();
    assert!(!responses.is_empty());
    for key in responses.keys() {
        assert!(key.ends_with("usageUpdated=1"), "{key}");
    }
    assert_eq!(doc["thinking"]["estimatesThatWentDown"], 0);
    assert!(doc["thinking"]["estimatesPerBlock"].as_object().is_some_and(|h| !h.is_empty()));
}
