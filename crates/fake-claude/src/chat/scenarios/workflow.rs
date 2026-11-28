//! `workflow`: a Workflow call with an inline script whose `meta` names `audit-routes`.
//! In `-p` the call goes through the normal
//! permission evaluation, and the fake always asks (`can_use_tool` with an `addRules`
//! suggestion for `Workflow(audit-routes)`, local and session); bypass and auto approve it as
//! for any other ask.
//!
//! - Allowed: the `WorkflowOutput` (`async_launched`, `taskId`, `runId` `wf_…`, ...) at once,
//!   then `system/task_started` (`local_workflow`, `workflow_name`, `is_backgrounded`, and the
//!   whole script as its `prompt`, as 2.1.331 sends it) and the live set with it. It then runs
//!   as a background agent does (`background.rs`) and ends after `FAKE_CLAUDE_BACKGROUND_MS` of
//!   idle time: `task_updated`, `task_notification` (`FAKE_CLAUDE_BACKGROUND_STATUS`), the
//!   smaller set and a task-notification turn; a `stop_task`, or an interrupt without
//!   `perTaskStopAffordance`, ends it `stopped`.
//! - Its agents' messages come spread over that time ([`FRAMES`], [`Run`]), and each batch of
//!   them gives one `task_progress`, as 2.1.331 reports a run (its code, read from the
//!   binary; no run was recorded): not on a timer. `description` is `"<phase>: <label>"` and
//!   `last_tool_name` `<label>` of the agent the batch changed last, `summary` the script's
//!   `meta.description`, `usage` the rows' tokens and tool calls; `workflow_progress` is the
//!   run's whole row list, except on a batch of only agents' progress less than
//!   [`LIST_EVERY`] after the last list. A run that ends with agents at work first reports
//!   them cut off (`state: error`, the CLI's sentence, `endedWithRun`); its
//!   `task_notification` carries no list (the CLI adds one only behind a flag of its own).
//! - Denied: the call fails with the denial, and no task starts.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::background::Background;
use crate::chat::control::{Ask, Decision};
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};
use crate::log::log;

const NAME: &str = "audit-routes";
const DESCRIPTION: &str = "Audit every route handler for missing auth checks";
const SCRIPT: &str = r#"export const meta = {
  name: 'audit-routes',
  description: 'Audit every route handler for missing auth checks',
  phases: [{ title: 'Discover' }, { title: 'Audit' }, { title: 'Verify' }],
}

phase('Discover')
const found = await agent('List every route file and its handlers')

phase('Audit')
const findings = await Promise.all(
  found.files.map((file, i) => agent(`Check each handler in ${file} for a missing auth check`, { label: `audit:${i + 1}` })),
)

phase('Verify')
await agent('Re-check every finding and drop the false positives', { input: findings })
"#;

/// The run's agents in the order the script starts them: their phase (its `index`, from 1,
/// and title), label (`opts.label`, else the prompt, as the CLI names them) and prompt.
const AGENTS: &[(u64, &str, &str, &str)] = &[
    (1, "Discover", "List every route file and its handlers", "List every route file and its handlers"),
    (2, "Audit", "audit:1", "Check each handler in src/routes/users.ts for a missing auth check"),
    (2, "Audit", "audit:2", "Check each handler in src/routes/orders.ts for a missing auth check"),
    (2, "Audit", "audit:3", "Check each handler in src/routes/admin.ts for a missing auth check"),
    (
        3,
        "Verify",
        "Re-check every finding and drop the false positives",
        "Re-check every finding and drop the false positives",
    ),
];
const PHASES: &[&str] = &["Discover", "Audit", "Verify"];

/// A batch of only agents' progress carries the run's list again no sooner than this after the
/// last one (2.1.331: 10 s); any other batch always carries it.
pub(super) const LIST_EVERY: Duration = Duration::from_secs(10);

/// Where one of the run's agents stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum At {
    /// Started by the script, waiting for a slot: `start` without `startedAt`.
    Queued,
    /// In its slot: `start` with `startedAt`.
    Started,
    /// Its messages come: `progress` with its tokens and tool calls.
    Working,
    Done,
    /// The run ended while it was at work: `error` with `endedWithRun`.
    Cut(&'static str),
}

/// The run's agents' messages in order, one batch each (the CLI reports each batch of row
/// changes): Discover's agent, then two of the three audits while the third waits for a slot,
/// the third, then Verify.
const FRAMES: &[&[(usize, At)]] = &[
    &[(0, At::Started)],
    &[(0, At::Working)],
    &[(0, At::Done)],
    &[(1, At::Started), (2, At::Started), (3, At::Queued)],
    &[(1, At::Working), (2, At::Working)],
    &[(1, At::Done), (3, At::Started)],
    &[(2, At::Done), (3, At::Working)],
    &[(3, At::Done)],
    &[(4, At::Started)],
    &[(4, At::Working)],
    &[(4, At::Done)],
];

/// One `task_progress` of the run: what its frame carries besides the ids.
pub(super) struct Frame {
    /// `workflow_progress`: the whole list, or none.
    pub(super) rows: Option<Value>,
    /// `description` and `last_tool_name`: the agent the batch changed last.
    pub(super) description: String,
    pub(super) label: String,
    /// `usage.total_tokens` and `usage.tool_uses`: the sums of the rows.
    pub(super) tokens: u64,
    pub(super) tool_uses: u64,
}

/// A run's agents as its messages left them.
pub(super) struct Run {
    /// When it started (ms since the epoch), for the rows' times.
    start_ms: u64,
    at: [Option<At>; AGENTS.len()],
    /// Frames sent so far.
    sent: usize,
    /// When the last list went out.
    listed: Option<Instant>,
}

/// The CLI's sentence for an agent the run's end cut off, and its `endedWithRun`.
fn cut_by(status: &str) -> (&'static str, &'static str) {
    match status {
        "failed" => ("Stopped because the workflow failed", "failed"),
        "completed" => ("Stopped because the workflow finished without waiting for it", "completed"),
        _ => ("Stopped because the workflow was stopped", "stopped"),
    }
}

impl Run {
    pub(super) fn new(start_ms: u64) -> Run {
        Run { start_ms, at: [None; AGENTS.len()], sent: 0, listed: None }
    }

    /// Its frames in all.
    pub(super) fn frames() -> usize {
        FRAMES.len()
    }

    /// Frames sent so far.
    pub(super) fn sent(&self) -> usize {
        self.sent
    }

    /// The next batch of its agents' messages, while one is left.
    pub(super) fn next(&mut self, now: Instant) -> Option<Frame> {
        let batch = *FRAMES.get(self.sent)?;
        self.sent += 1;
        for &(agent, at) in batch {
            self.at[agent] = Some(at);
        }
        let progress_only = batch.iter().all(|&(_, at)| at == At::Working);
        let list = !progress_only || self.listed.is_none_or(|t| now.duration_since(t) >= LIST_EVERY);
        let last = batch.last().map_or(0, |&(agent, _)| agent);
        Some(self.frame(last, list, now))
    }

    /// The run ends with `status` (`completed`, `failed`, `stopped`): its agents at work are cut
    /// off, as the CLI's closing rows say; none when no agent was at work.
    pub(super) fn close(&mut self, status: &str, now: Instant) -> Option<Frame> {
        let (_, how) = cut_by(status);
        let mut last = None;
        for (i, at) in self.at.iter_mut().enumerate() {
            // A queued agent never started: it stays as it was.
            if matches!(at, Some(At::Started | At::Working)) {
                *at = Some(At::Cut(how));
                last = Some(i);
            }
        }
        last.map(|agent| self.frame(agent, true, now))
    }

    fn frame(&mut self, last: usize, list: bool, now: Instant) -> Frame {
        let rows = self.rows();
        let sum = |key: &str| rows.iter().filter_map(|r| r[key].as_u64()).sum::<u64>();
        let (tokens, tool_uses) = (sum("tokens"), sum("toolCalls"));
        if list {
            self.listed = Some(now);
        }
        let (_, title, label, _) = AGENTS[last];
        Frame {
            rows: list.then_some(Value::Array(rows)),
            description: format!("{title}: {label}"),
            label: label.to_string(),
            tokens,
            tool_uses,
        }
    }

    /// The run's whole list (2.1.331's rows): a `workflow_phase` per `meta.phases` entry from the
    /// start, a `workflow_agent` per `agent()` call so far.
    fn rows(&self) -> Vec<Value> {
        let mut rows: Vec<Value> = PHASES
            .iter()
            .enumerate()
            .map(|(i, title)| json!({ "type": "workflow_phase", "index": i + 1, "title": title }))
            .collect();
        for (i, ((phase, title, label, prompt), at)) in AGENTS.iter().zip(self.at).enumerate() {
            let Some(at) = at else { continue };
            let queued = self.start_ms + 1_000 * i as u64;
            let (state, worked) = match at {
                At::Queued | At::Started => ("start", false),
                At::Working => ("progress", true),
                At::Done => ("done", true),
                At::Cut(_) => ("error", true),
            };
            let mut row = json!({
                "type": "workflow_agent", "index": i + 1, "label": label, "phaseIndex": phase, "phaseTitle": title,
                "model": "claude-sonnet-5-5", "state": state, "queuedAt": queued, "lastProgressAt": queued + 900,
                "promptPreview": prompt,
            });
            if at != At::Queued {
                row["agentId"] = json!(format!("a{:016x}", 0xf1a0 + i));
                row["startedAt"] = json!(queued + 50);
            }
            if worked {
                row["tokens"] = json!(if at == At::Done { 2_400 } else { 1_500 });
                row["toolCalls"] = json!(if at == At::Done { 5 } else { 3 });
                row["lastToolName"] = json!("Read");
            }
            match at {
                At::Done => {
                    row["durationMs"] = json!(800);
                    row["resultPreview"] = json!("no findings");
                }
                At::Cut(how) => {
                    row["error"] = json!(cut_by(how).0);
                    row["endedWithRun"] = json!(how);
                }
                _ => {}
            }
            rows.push(row);
        }
        rows
    }
}

impl Chat {
    pub(super) fn workflow(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let call = self.tool_id();
        let input = json!({ "script": SCRIPT });
        self.model_call(
            acc,
            vec![
                json!({ "type": "text", "text": "I'll run a workflow that audits the route handlers." }),
                json!({ "type": "tool_use", "id": call, "name": "Workflow", "input": input }),
            ],
            "tool_use",
            2,
        )?;
        // 2.1.331 (o2-ultracode:43): the script's description, no reason and no suggestions.
        let ask = Ask { description: Some(DESCRIPTION.into()), ..Ask::default() };
        let suggestions = if self.legacy.permission {
            let rules = json!([{ "toolName": "Workflow", "ruleContent": NAME }]);
            json!([
                { "type": "addRules", "rules": rules, "behavior": "allow", "destination": "localSettings" },
                { "type": "addRules", "rules": rules, "behavior": "allow", "destination": "session" }
            ])
        } else {
            json!([])
        };
        match self.permission("Workflow", &input, suggestions, &call, ask)? {
            Decision::Allow { .. } => self.launch_workflow(&call, notes),
            Decision::Deny(message) => {
                acc.denials.push(json!({ "tool_name": "Workflow", "tool_use_id": call, "tool_input": input }));
                self.tool_result(&call, json!(message.clone()), true, None, Value::Null);
                log("workflow_denied", json!({ "tool_use_id": call }));
                notes.push(format!("The workflow was denied: {message}"));
            }
        }
        Ok(())
    }

    /// One `task_progress` of a run (`frame`): see the module header. 2.1.331 sends no
    /// `subagent_type` for a run.
    pub(super) fn workflow_progress(&mut self, b: &Background, frame: Frame) {
        let mut f = json!({
            "subtype": "task_progress", "task_id": b.task_id, "run_id": b.run_id, "tool_use_id": b.tool_use_id,
            "description": frame.description,
            "usage": { "total_tokens": frame.tokens, "tool_uses": frame.tool_uses, "duration_ms": b.started.elapsed().as_millis() as u64 },
            "last_tool_name": frame.label, "summary": DESCRIPTION,
        });
        if let Some(rows) = frame.rows {
            f["workflow_progress"] = rows;
        }
        self.system(f);
    }

    /// The approved run: its result at once, then its task in the background.
    fn launch_workflow(&mut self, call: &str, notes: &mut Vec<String>) {
        // shape: task ids of workflows are undocumented; `w` + 16 hex is the fake's (agents
        // have `a` + 16 hex). The run id is `wf_…`.
        let task_id = format!("w{}", self.s.rng.hex(16));
        let run_id = format!("wf_{}", self.s.rng.hex(12));
        // The session folder beside the transcript (`<session>.jsonl` -> `<session>\`); the
        // fake writes nothing there.
        let session_dir = PathBuf::from(self.s.transcript.path_string()).with_extension("");
        let transcript_dir = session_dir.join("workflows").join(&run_id).to_string_lossy().into_owned();
        let script_path =
            session_dir.join("workflows").join("scripts").join(format!("{NAME}.js")).to_string_lossy().into_owned();
        // shape: the result text is the fake's.
        let text = format!(
            "Workflow launched in background.\nworkflow: {NAME}\ntaskId: {task_id}\nrunId: {run_id}\nYou will be notified automatically when it completes."
        );
        self.tool_result(
            call,
            json!([{ "type": "text", "text": text }]),
            false,
            None,
            super::results::workflow_launched(&task_id, NAME, &run_id, DESCRIPTION, &transcript_dir, &script_path),
        );
        // shape: SDKTaskStartedMessage (DTS:6792-6838) with `workflow_name`, and the script as
        // its `prompt` (2.1.331's code: a run's task has the script as its prompt); `spawn_depth:
        // 0` as for a shell (the run is no agent of its own) is the fake's guess.
        self.system(json!({
            "subtype": "task_started", "task_id": task_id, "run_id": run_id, "tool_use_id": call,
            "description": DESCRIPTION, "task_type": "local_workflow", "workflow_name": NAME,
            "prompt": SCRIPT, "is_backgrounded": true, "spawn_depth": 0
        }));
        let output_file = self.task_output_path(&task_id);
        self.background.push(Background::workflow(
            task_id.clone(),
            call.to_string(),
            run_id.clone(),
            output_file,
            NAME,
            DESCRIPTION,
        ));
        self.background_set();
        log("workflow_started", json!({ "task_id": task_id, "run_id": run_id, "tool_use_id": call }));
        notes.push(format!("The {NAME} workflow runs in the background."));
    }
}
