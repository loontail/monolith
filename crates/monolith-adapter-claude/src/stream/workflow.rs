//! A workflow run's phases, from the rows its task frames carry.
//!
//! A `local_workflow` task's `system/task_progress` carries `workflow_progress`: the run's
//! whole list of rows each time (it replaces the last one). 2.1.331's code (read from the
//! binary; no run was recorded) sends one frame per batch of row changes (its agents'
//! messages, batched over 16 ms), and leaves the list out of a batch of only agents' progress
//! within 10 s of the last list. Its `description` and `last_tool_name` name the agent the
//! batch changed last (`"<phase>: <label>"`, `<label>`): neither is a phase nor a tool; its
//! `summary` is the script's `meta.description` (or the usage-limit wait's sentence). When the
//! run ends with agents at work, a last frame marks them cut off (`error`, `endedWithRun`).
//! The run's `task_notification` may carry the list too (`workflow_progress`, with the count
//! of rows left out under `workflow_progress_omitted`), only behind a flag of the CLI's own.
//! The fields Monolith reads and why none is confirmed by a recording: fake-claude's
//! `tests/stream_shapes.rs` (`UNCONFIRMED`).
//!
//! The rows (2.1.331's schema):
//! - `{type: "workflow_phase", index, title, kind?: "child"}`: every phase of `meta.phases`
//!   from the start, then one per new `phase()` title (a child workflow's own is `child`),
//!   `index` counting from 1 in that order;
//! - `{type: "workflow_agent", index, label, state: start | progress | done | error,
//!   phaseIndex?, phaseTitle?, queuedAt?, startedAt?, durationMs?, lastProgressAt?, tokens?,
//!   toolCalls?, error?, endedWithRun?, skipped?, blocked?, cached?, promptPreview?,
//!   resultPreview?, ...}`: one per `agent()` call; `start` without `startedAt` (and without
//!   tokens) but with `queuedAt` waits for a slot (queued, the CLI's own reading); an agent the
//!   run's end cut off is `error` with `endedWithRun` (`completed | failed | stopped`: how the
//!   run ended), one the user skipped `error` with `skipped: true`;
//! - `workflow_log` rows never reach the stream (the CLI leaves them out of its frames).
//!
//! [`progress`] reads them into counts per phase, bounded whatever the run's size: the
//! phases in order, each with its agents queued, running, done, failed, stopped (cut off by
//! the run's end) and skipped (by the user), when its first agent started and when its last
//! finished one ended; and the agents the panel names under their phase (`listed`): each
//! one's label, where it stands, its tokens and times and why it failed. Those at work and
//! those that failed come first, then the newest that finished, a bounded number of them.
//! No prompt and no result is kept.

use std::cmp::Reverse;
use std::collections::HashMap;

use serde_json::{Value, json};

use super::{clean_text, s, truncate};

/// The most phases kept (more are dropped; a run is meant to have a handful).
const MAX_PHASES: usize = 64;
/// The most rows read of one list.
const MAX_ROWS: usize = 20_000;
/// The longest phase title kept, in bytes.
const MAX_TITLE: usize = 200;
/// The most agents named of one run, and of one of its phases (the rest are only counted).
const MAX_LISTED: usize = 160;
const MAX_LISTED_PHASE: usize = 40;
/// The longest agent label kept, and the longest reason an agent failed, in bytes.
const MAX_LABEL: usize = 120;
const MAX_ERROR: usize = 200;

/// How many agents stand where.
#[derive(Clone, Copy, Debug, Default)]
struct Counts {
    queued: u64,
    running: u64,
    done: u64,
    failed: u64,
    stopped: u64,
    skipped: u64,
}

impl Counts {
    fn add(&mut self, at: Stand) {
        match at {
            Stand::Queued => self.queued += 1,
            Stand::Running => self.running += 1,
            Stand::Done => self.done += 1,
            Stand::Failed => self.failed += 1,
            Stand::Stopped => self.stopped += 1,
            Stand::Skipped => self.skipped += 1,
        }
    }

    fn total(&self) -> u64 {
        self.queued + self.running + self.done + self.failed + self.stopped + self.skipped
    }

    fn json(&self) -> Value {
        json!({
            "total": self.total(), "queued": self.queued, "running": self.running,
            "done": self.done, "failed": self.failed, "stopped": self.stopped, "skipped": self.skipped,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stand {
    Queued,
    Running,
    Done,
    Failed,
    /// Cut off by the run's end.
    Stopped,
    /// Skipped by the user while the run went on.
    Skipped,
}

impl Stand {
    fn name(self) -> &'static str {
        match self {
            Stand::Queued => "queued",
            Stand::Running => "running",
            Stand::Done => "done",
            Stand::Failed => "failed",
            Stand::Stopped => "stopped",
            Stand::Skipped => "skipped",
        }
    }

    /// Which agents are named first when a run has more than are kept: those at work, those
    /// waiting for a slot, those that failed or were cut off, then those that finished.
    fn rank(self) -> u8 {
        match self {
            Stand::Running => 0,
            Stand::Queued => 1,
            Stand::Failed => 2,
            Stand::Stopped => 3,
            Stand::Done => 4,
            Stand::Skipped => 5,
        }
    }

    fn ended(self) -> bool {
        matches!(self, Stand::Done | Stand::Failed | Stand::Stopped | Stand::Skipped)
    }
}

#[derive(Debug)]
struct Phase {
    index: i64,
    title: String,
    child: bool,
    agents: Counts,
    tokens: u64,
    started_at: Option<u64>,
    ended_at: Option<u64>,
    /// The agents named under it, in the order the run started them.
    listed: Vec<Value>,
}

impl Phase {
    fn new(index: i64, title: String, child: bool) -> Phase {
        Phase {
            index,
            title,
            child,
            agents: Counts::default(),
            tokens: 0,
            started_at: None,
            ended_at: None,
            listed: Vec::new(),
        }
    }
}

/// An agent the panel may name under its phase.
#[derive(Debug)]
struct Listed<'a> {
    /// Its phase's place in the list being read.
    slot: usize,
    index: i64,
    at: Stand,
    row: &'a Value,
}

/// What is kept of an agent's row: its label, where it stands, its tokens, when it started,
/// how long it ran once it ended, and why it failed; what it does not say is left out.
fn listed_row(row: &Value, index: i64, at: Stand) -> Value {
    let mut out = json!({ "index": index, "state": at.name() });
    let fields = [
        ("label", words(row, "label", MAX_LABEL).map(Value::from)),
        ("tokens", count(row, "tokens").map(Value::from)),
        ("startedAt", count(row, "startedAt").map(Value::from)),
        ("durationMs", count(row, "durationMs").filter(|_| at.ended()).map(Value::from)),
        ("error", words(row, "error", MAX_ERROR).filter(|_| at == Stand::Failed).map(Value::from)),
    ];
    for (key, value) in fields {
        if let Some(v) = value {
            out[key] = v;
        }
    }
    out
}

/// A row's whole number (a JS number: an integer, or a float with nothing after the point).
fn int(v: &Value, key: &str) -> Option<i64> {
    let n = v.get(key)?;
    n.as_i64().or_else(|| n.as_f64().filter(|f| f.fract() == 0.0 && f.abs() < 9e15).map(|f| f as i64))
}

/// A time or a count of a row: a number not below zero.
fn count(v: &Value, key: &str) -> Option<u64> {
    let n = v.get(key)?;
    n.as_u64().or_else(|| n.as_f64().filter(|f| f.is_finite() && *f >= 0.0 && *f < 9e15).map(|f| f as u64))
}

fn title(v: &Value, key: &str) -> Option<String> {
    words(v, key, MAX_TITLE)
}

/// A string of a row on one line, without hidden characters, at most `max` bytes.
fn words(v: &Value, key: &str, max: usize) -> Option<String> {
    let t = clean_text(truncate(s(v, key)?, max).0);
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    (!t.is_empty()).then_some(t)
}

/// Where an agent row stands: `start` with neither a start time nor tokens but a queue time
/// waits for a slot (the CLI's own reading of a started agent).
fn stand(row: &Value) -> Option<Stand> {
    match s(row, "state")? {
        "done" => Some(Stand::Done),
        "error" if row.get("skipped") == Some(&Value::Bool(true)) => Some(Stand::Skipped),
        "error" if row.get("endedWithRun").is_some_and(|e| !e.is_null() && *e != Value::Bool(false)) => {
            Some(Stand::Stopped)
        }
        "error" => Some(Stand::Failed),
        "start" | "progress" => {
            let started = row.get("startedAt").is_some_and(|t| !t.is_null());
            let queued = row.get("queuedAt").is_some_and(|t| !t.is_null());
            let worked = count(row, "tokens").unwrap_or(0) > 0;
            Some(if started || !queued || worked { Stand::Running } else { Stand::Queued })
        }
        _ => None,
    }
}

/// `{phases: [{index, title, child, agents: {total, queued, running, done, failed, stopped,
/// skipped}, tokens, startedAt, endedAt, listed: [{index, label, state, tokens, startedAt,
/// durationMs, error}]}], agents: {...}}` from a run's rows: phases in their order, agents
/// counted under the phase they name (all of them under `agents`), some of them named
/// ([`MAX_LISTED`], [`MAX_LISTED_PHASE`]; [`Stand::rank`] says which). A phase only an agent
/// names (its row is missing) comes from the agent's `phaseTitle`.
pub(super) fn progress(rows: &[Value]) -> Value {
    let rows = &rows[..rows.len().min(MAX_ROWS)];
    let mut phases: Vec<Phase> = Vec::new();
    let mut by_index: HashMap<i64, usize> = HashMap::new();
    for row in rows.iter().filter(|r| s(r, "type") == Some("workflow_phase")) {
        let (Some(index), Some(name)) = (int(row, "index"), title(row, "title")) else { continue };
        let child = s(row, "kind") == Some("child");
        if let Some(&at) = by_index.get(&index) {
            // The later row of the same phase wins.
            phases[at].title = name;
            phases[at].child = child;
        } else if phases.len() < MAX_PHASES {
            by_index.insert(index, phases.len());
            phases.push(Phase::new(index, name, child));
        }
    }
    let mut all = Counts::default();
    let mut named: Vec<Listed<'_>> = Vec::new();
    for row in rows.iter().filter(|r| s(r, "type") == Some("workflow_agent")) {
        let Some(at) = stand(row) else { continue };
        all.add(at);
        let Some(index) = int(row, "phaseIndex") else { continue };
        let slot = match by_index.get(&index) {
            Some(&slot) => slot,
            None => {
                let Some(name) = title(row, "phaseTitle").filter(|_| phases.len() < MAX_PHASES) else { continue };
                by_index.insert(index, phases.len());
                phases.push(Phase::new(index, name, false));
                phases.len() - 1
            }
        };
        let phase = &mut phases[slot];
        phase.agents.add(at);
        phase.tokens = phase.tokens.saturating_add(count(row, "tokens").unwrap_or(0));
        let started = count(row, "startedAt").or_else(|| count(row, "queuedAt"));
        if let Some(t) = started {
            phase.started_at = Some(phase.started_at.map_or(t, |p| p.min(t)));
        }
        if at.ended() {
            let ran = count(row, "startedAt").zip(count(row, "durationMs")).map(|(a, d)| a.saturating_add(d));
            if let Some(t) = ran.or_else(|| count(row, "lastProgressAt")) {
                phase.ended_at = Some(phase.ended_at.map_or(t, |p| p.max(t)));
            }
        }
        if let Some(index) = int(row, "index") {
            named.push(Listed { slot, index, at, row });
        }
    }
    name_agents(&mut phases, named);
    phases.sort_by_key(|p| p.index);
    let phases: Vec<Value> = phases
        .iter()
        .map(|p| {
            json!({
                "index": p.index, "title": p.title, "child": p.child, "agents": p.agents.json(),
                "tokens": p.tokens, "startedAt": p.started_at, "endedAt": p.ended_at, "listed": p.listed,
            })
        })
        .collect();
    json!({ "phases": phases, "agents": all.json() })
}

/// Names the agents the panel shows under their phases: those at work and those that failed
/// first, then the newest, at most [`MAX_LISTED_PHASE`] of a phase and [`MAX_LISTED`] in all;
/// under each phase in the order the run started them.
fn name_agents(phases: &mut [Phase], mut named: Vec<Listed<'_>>) {
    named.sort_by_key(|a| (a.at.rank(), Reverse(a.index)));
    let mut kept: Vec<Listed<'_>> = Vec::new();
    let mut per_phase = vec![0usize; phases.len()];
    for a in named {
        if kept.len() >= MAX_LISTED {
            break;
        }
        let Some(n) = per_phase.get_mut(a.slot) else { continue };
        if *n < MAX_LISTED_PHASE {
            *n += 1;
            kept.push(a);
        }
    }
    kept.sort_by_key(|a| a.index);
    for a in kept {
        if let Some(phase) = phases.get_mut(a.slot) {
            phase.listed.push(listed_row(a.row, a.index, a.at));
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn phase(index: i64, title: &str) -> Value {
        json!({ "type": "workflow_phase", "index": index, "title": title })
    }

    fn agent(index: i64, phase: i64, title: &str, state: &str, more: Value) -> Value {
        let mut row = json!({ "type": "workflow_agent", "index": index, "label": format!("{}:{index}", title.to_lowercase()),
            "phaseIndex": phase, "phaseTitle": title, "state": state, "promptPreview": "Clean the comments of one batch" });
        for (k, v) in more.as_object().unwrap() {
            row[k] = v.clone();
        }
        row
    }

    #[test]
    fn rows_become_phases_with_their_agents_counted() {
        let rows = vec![
            phase(1, "Clean"),
            phase(2, "Review"),
            phase(3, "Write"),
            agent(1, 1, "Clean", "done", json!({ "startedAt": 1000, "durationMs": 4000, "tokens": 900 })),
            agent(2, 1, "Clean", "error", json!({ "startedAt": 1500, "lastProgressAt": 7000, "error": "boom" })),
            agent(3, 2, "Review", "progress", json!({ "queuedAt": 7100, "startedAt": 7200, "tokens": 50 })),
            agent(4, 2, "Review", "start", json!({ "queuedAt": 7300 })),
            agent(5, 2, "Review", "error", json!({ "skipped": true, "error": "skipped by user" })),
            agent(6, 3, "Write", "error", json!({ "startedAt": 9000, "endedWithRun": "stopped" })),
            json!({ "type": "workflow_log", "message": "a line" }),
        ];
        let p = progress(&rows);
        assert_eq!(
            p["agents"],
            json!({ "total": 6, "queued": 1, "running": 1, "done": 1, "failed": 1, "stopped": 1, "skipped": 1 })
        );
        let phases = p["phases"].as_array().unwrap();
        assert_eq!(phases.len(), 3);
        assert_eq!(
            phases[0],
            json!({ "index": 1, "title": "Clean", "child": false,
                    "agents": { "total": 2, "queued": 0, "running": 0, "done": 1, "failed": 1, "stopped": 0, "skipped": 0 },
                    "tokens": 900, "startedAt": 1000, "endedAt": 7000,
                    "listed": [
                        { "index": 1, "label": "clean:1", "state": "done", "tokens": 900, "startedAt": 1000, "durationMs": 4000 },
                        { "index": 2, "label": "clean:2", "state": "failed", "startedAt": 1500, "error": "boom" },
                    ] })
        );
        assert_eq!(
            phases[1]["agents"],
            json!({ "total": 3, "queued": 1, "running": 1, "done": 0, "failed": 0, "stopped": 0, "skipped": 1 }),
            "a skipped agent is no cut one"
        );
        assert_eq!(phases[1]["startedAt"], 7200);
        let stands: Vec<&Value> = phases[1]["listed"].as_array().unwrap().iter().map(|a| &a["state"]).collect();
        assert_eq!(stands, vec![&json!("running"), &json!("queued"), &json!("skipped")]);
        assert!(phases[1]["listed"][2].get("error").is_none(), "a skipped agent did not fail");
        assert_eq!(phases[2]["agents"]["stopped"], 1, "cut off by the run's end");
        assert_eq!(phases[2]["agents"]["skipped"], 0);
        assert_eq!(phases[2]["listed"][0]["state"], "stopped");
        assert!(!p.to_string().contains("Clean the comments"), "no prompt is kept");
    }

    #[test]
    fn those_at_work_and_those_that_failed_are_named_first() {
        // One phase of 60 agents: 50 done, then 2 failed and 8 at work.
        let mut rows = vec![phase(1, "Audit")];
        rows.extend((1..=50).map(|i| agent(i, 1, "Audit", "done", json!({ "startedAt": i, "durationMs": 10 }))));
        rows.extend((51..=52).map(|i| agent(i, 1, "Audit", "error", json!({ "error": "no\nmatch \u{202e}here" }))));
        rows.extend((53..=60).map(|i| agent(i, 1, "Audit", "progress", json!({ "startedAt": i, "tokens": 10 }))));
        let p = progress(&rows);
        let listed = p["phases"][0]["listed"].as_array().unwrap();
        assert_eq!(listed.len(), MAX_LISTED_PHASE);
        let indexes: Vec<i64> = listed.iter().map(|a| a["index"].as_i64().unwrap()).collect();
        // The newest 30 done ones, then the failed and the working, in the run's order.
        assert_eq!(indexes, (21..=60).collect::<Vec<_>>());
        assert_eq!(listed[30]["error"], "no match here", "on one line, without hidden characters");
        assert_eq!(listed[39]["state"], "running");
        assert!(listed[39].get("durationMs").is_none());
        // Of many phases, no more than MAX_LISTED in all.
        let mut many: Vec<Value> = (1..=10).map(|i| phase(i, &format!("P{i}"))).collect();
        many.extend((1..=400).map(|i| agent(i, 1 + i % 10, "P", "done", json!({}))));
        let p = progress(&many);
        let named: usize =
            p["phases"].as_array().unwrap().iter().map(|ph| ph["listed"].as_array().unwrap().len()).sum();
        assert_eq!(named, MAX_LISTED);
    }

    #[test]
    fn odd_rows_are_skipped_and_titles_cleaned() {
        let rows = vec![
            json!({ "type": "workflow_phase", "index": 2, "title": "  Re\u{202e}view\n now " }),
            json!({ "type": "workflow_phase", "index": 1.0, "title": "Find", "kind": "child" }),
            json!({ "type": "workflow_phase", "title": "no index" }),
            json!({ "type": "workflow_phase", "index": 3, "title": " " }),
            json!({ "type": "workflow_agent", "index": 1, "state": "dancing", "phaseIndex": 1 }),
            json!({ "type": "workflow_agent", "index": 2, "state": "start" }),
            // An agent of a phase whose row is not there brings its title.
            agent(3, 9, "Verify", "done", json!({ "lastProgressAt": 50 })),
            json!("not a row"),
        ];
        let p = progress(&rows);
        let titles: Vec<(&Value, &Value, &Value)> =
            p["phases"].as_array().unwrap().iter().map(|r| (&r["index"], &r["title"], &r["child"])).collect();
        assert_eq!(
            titles,
            vec![
                (&json!(1), &json!("Find"), &json!(true)),
                (&json!(2), &json!("Review now"), &json!(false)),
                (&json!(9), &json!("Verify"), &json!(false)),
            ]
        );
        assert_eq!(p["agents"]["total"], 2, "the unknown state is not counted; the one without a phase is");
        assert_eq!(p["phases"][2]["endedAt"], 50);
        assert_eq!(progress(&[])["phases"], json!([]));
        assert_eq!(progress(&[])["agents"]["total"], 0);
    }

    /// 2.1.331's closing rows of a stopped run (its code): the agents at work are `error` with
    /// the CLI's sentence and `endedWithRun`, one still waiting for a slot stays queued; a run
    /// that hides its script names its phases by number and withholds errors; a row the safety
    /// classifier blocked is a failure.
    #[test]
    fn the_closing_rows_of_a_stopped_run_with_a_hidden_script() {
        let rows = vec![
            phase(1, "phase 1"),
            agent(
                1,
                1,
                "phase 1",
                "error",
                json!({ "startedAt": 10, "endedWithRun": "stopped",
                "error": "Stopped because the workflow was stopped" }),
            ),
            agent(2, 1, "phase 1", "start", json!({ "queuedAt": 20 })),
            agent(
                3,
                1,
                "phase 1",
                "error",
                json!({ "startedAt": 30, "blocked": true,
                "error": "error details withheld for this workflow" }),
            ),
        ];
        let p = progress(&rows);
        assert_eq!(p["phases"][0]["title"], "phase 1");
        assert_eq!(
            p["phases"][0]["agents"],
            json!({ "total": 3, "queued": 1, "running": 0, "done": 0, "failed": 1, "stopped": 1, "skipped": 0 })
        );
        let listed = p["phases"][0]["listed"].as_array().unwrap();
        assert!(listed.iter().all(|a| a.get("error").is_none() || a["state"] == "failed"), "{listed:?}");
    }

    #[test]
    fn a_huge_run_stays_bounded() {
        let mut rows: Vec<Value> = (1..=200).map(|i| phase(i, &format!("Phase {i}"))).collect();
        rows.extend((1..=5000).map(|i| agent(i, 1 + i % 200, "Phase", "done", json!({}))));
        let p = progress(&rows);
        assert_eq!(p["phases"].as_array().unwrap().len(), MAX_PHASES);
        assert_eq!(p["agents"]["done"], 5000);
        // The phases' counts and the agents named of them.
        assert!(p.to_string().len() < 32 << 10, "{}", p.to_string().len());
    }
}
