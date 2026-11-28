//! A workflow run's phases, from the rows its task frames carry.
//!
//! A `local_workflow` task's `system/task_progress` carries `workflow_progress`: the run's
//! whole list of rows each time (it replaces the last one), and a frame of only agents'
//! progress may carry none. Its `description` and `last_tool_name` name the agent that
//! changed last (`"<phase>: <label>"`, `<label>`): neither is a phase nor a tool. The run's
//! `task_notification` may carry the list too (`workflow_progress`, with the count of rows
//! left out under `workflow_progress_omitted`).
//!
//! The rows (2.1.331):
//! - `{type: "workflow_phase", index, title, kind?: "child"}`: every phase of `meta.phases`
//!   from the start, then one per new `phase()` title (a child workflow's own is `child`),
//!   `index` counting from 1 in that order;
//! - `{type: "workflow_agent", index, label, state: start | progress | done | error,
//!   phaseIndex?, phaseTitle?, queuedAt?, startedAt?, durationMs?, lastProgressAt?, tokens?,
//!   endedWithRun?, skipped?, ...}`: one per `agent()` call; `start` without `startedAt`
//!   waits for a slot (queued); an agent the run's end cut off is `error` with
//!   `endedWithRun` (`completed | failed | stopped`: how the run ended), one the user
//!   skipped `error` with `skipped: true`;
//! - `{type: "workflow_log", ...}`: not read.
//!
//! [`progress`] reads them into counts per phase, bounded whatever the run's size: the
//! phases in order, each with its agents queued, running, done, failed, stopped (cut off by
//! the run's end) and skipped (by the user), when its first agent started and when its last
//! finished one ended.

use std::collections::HashMap;

use serde_json::{Value, json};

use super::{clean_text, s, truncate};

/// The most phases kept (more are dropped; a run is meant to have a handful).
const MAX_PHASES: usize = 64;
/// The most rows read of one list.
const MAX_ROWS: usize = 20_000;
/// The longest phase title kept, in bytes.
const MAX_TITLE: usize = 200;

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

#[derive(Debug)]
struct Phase {
    index: i64,
    title: String,
    child: bool,
    agents: Counts,
    tokens: u64,
    started_at: Option<u64>,
    ended_at: Option<u64>,
}

impl Phase {
    fn new(index: i64, title: String, child: bool) -> Phase {
        Phase { index, title, child, agents: Counts::default(), tokens: 0, started_at: None, ended_at: None }
    }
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
    let t = clean_text(truncate(s(v, key)?, MAX_TITLE).0);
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
/// skipped}, tokens, startedAt, endedAt}], agents: {...}}` from a run's rows: phases in their
/// order, agents counted under the phase they name (all of them under `agents`). A phase only
/// an agent names (its row is missing) comes from the agent's `phaseTitle`.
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
        if matches!(at, Stand::Done | Stand::Failed | Stand::Stopped | Stand::Skipped) {
            let ran = count(row, "startedAt").zip(count(row, "durationMs")).map(|(a, d)| a.saturating_add(d));
            if let Some(t) = ran.or_else(|| count(row, "lastProgressAt")) {
                phase.ended_at = Some(phase.ended_at.map_or(t, |p| p.max(t)));
            }
        }
    }
    phases.sort_by_key(|p| p.index);
    let phases: Vec<Value> = phases
        .iter()
        .map(|p| {
            json!({
                "index": p.index, "title": p.title, "child": p.child, "agents": p.agents.json(),
                "tokens": p.tokens, "startedAt": p.started_at, "endedAt": p.ended_at,
            })
        })
        .collect();
    json!({ "phases": phases, "agents": all.json() })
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
                    "tokens": 900, "startedAt": 1000, "endedAt": 7000 })
        );
        assert_eq!(
            phases[1]["agents"],
            json!({ "total": 3, "queued": 1, "running": 1, "done": 0, "failed": 0, "stopped": 0, "skipped": 1 }),
            "a skipped agent is no cut one"
        );
        assert_eq!(phases[1]["startedAt"], 7200);
        assert_eq!(phases[2]["agents"]["stopped"], 1, "cut off by the run's end");
        assert_eq!(phases[2]["agents"]["skipped"], 0);
        assert!(!p.to_string().contains("Clean the comments"), "no prompt is kept");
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

    #[test]
    fn a_huge_run_stays_bounded() {
        let mut rows: Vec<Value> = (1..=200).map(|i| phase(i, &format!("Phase {i}"))).collect();
        rows.extend((1..=5000).map(|i| agent(i, 1 + i % 200, "Phase", "done", json!({}))));
        let p = progress(&rows);
        assert_eq!(p["phases"].as_array().unwrap().len(), MAX_PHASES);
        assert_eq!(p["agents"]["done"], 5000);
        assert!(p.to_string().len() < 16 << 10, "{}", p.to_string().len());
    }
}
