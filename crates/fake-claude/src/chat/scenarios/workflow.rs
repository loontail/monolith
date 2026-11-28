//! `workflow`: a Workflow call with an inline script whose `meta` names `audit-routes`.
//! In `-p` the call goes through the normal
//! permission evaluation, and the fake always asks (`can_use_tool` with an `addRules`
//! suggestion for `Workflow(audit-routes)`, local and session); bypass and auto approve it as
//! for any other ask.
//!
//! - Allowed: the `WorkflowOutput` (`async_launched`, `taskId`, `runId` `wf_…`, ...) at once,
//!   then `system/task_started` (`local_workflow`, `workflow_name`, `is_backgrounded`) and
//!   the live set with it. It then runs as a background
//!   agent does (`background.rs`): `task_progress` every `FAKE_CLAUDE_TASK_PROGRESS_MS`, each
//!   with the run's whole row list as 2.1.331 sends it ([`progress_rows`]); after
//!   `FAKE_CLAUDE_BACKGROUND_MS` of idle time `task_updated`, `task_notification`
//!   (`FAKE_CLAUDE_BACKGROUND_STATUS`), the smaller set and a task-notification turn; a
//!   `stop_task`, or an interrupt without `perTaskStopAffordance`, ends it `stopped`.
//! - Denied: the call fails with the denial, and no task starts.

use std::path::PathBuf;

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
  phases: ['Discover', 'Audit', 'Verify'],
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

/// Where each agent stands after the run's n-th progress (none: not started yet): Discover's
/// agent, then two of the three audits while the third waits for a slot, the third, then
/// Verify, then all done; with the agent that changed last.
const STEPS: &[(&[&str], usize)] = &[
    (&["progress", "", "", "", ""], 0),
    (&["done", "progress", "progress", "start", ""], 3),
    (&["done", "done", "done", "progress", ""], 3),
    (&["done", "done", "done", "done", "progress"], 4),
    (&["done", "done", "done", "done", "done"], 4),
];

/// The run's `workflow_progress` after its `report`-th progress (from 1), with the
/// `description` and `last_tool_name` its frame carries: `"<phase>: <label>"` and `<label>` of
/// the agent that changed last. Shape: the CLI's rows (2.1.331): a `workflow_phase` per
/// `meta.phases` entry from the start, a `workflow_agent` per `agent()` call so far; a queued
/// agent is `start` without `startedAt`. `start_ms` is when the run started (ms since the epoch).
pub(super) fn progress_rows(report: u64, start_ms: u64) -> (Value, String, String) {
    let at = (report.max(1) as usize).min(STEPS.len()) - 1;
    let (states, last) = STEPS[at];
    let mut rows: Vec<Value> = PHASES
        .iter()
        .enumerate()
        .map(|(i, title)| json!({ "type": "workflow_phase", "index": i + 1, "title": title }))
        .collect();
    for (i, ((phase, title, label, prompt), state)) in AGENTS.iter().zip(states.iter()).enumerate() {
        if state.is_empty() {
            continue;
        }
        let queued = start_ms + 1_000 * i as u64;
        let mut row = json!({
            "type": "workflow_agent", "index": i + 1, "label": label, "phaseIndex": phase, "phaseTitle": title,
            "model": "claude-sonnet-5-5", "state": state, "queuedAt": queued, "lastProgressAt": queued + 900,
            "promptPreview": prompt,
        });
        if *state != "start" {
            row["agentId"] = json!(format!("a{:016x}", 0xf1a0 + i));
            row["startedAt"] = json!(queued + 50);
            row["tokens"] = json!(1_500);
            row["toolCalls"] = json!(3);
        }
        if *state == "done" {
            row["durationMs"] = json!(800);
            row["resultPreview"] = json!("no findings");
        }
        rows.push(row);
    }
    let (_, title, label, _) = AGENTS[last];
    (Value::Array(rows), format!("{title}: {label}"), label.to_string())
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
        // shape: SDKTaskStartedMessage (DTS:6792-6838) with `workflow_name`; `spawn_depth: 0`
        // as for a shell (the run is no agent of its own) is the fake's guess.
        self.system(json!({
            "subtype": "task_started", "task_id": task_id, "run_id": run_id, "tool_use_id": call,
            "description": DESCRIPTION, "task_type": "local_workflow", "workflow_name": NAME,
            "is_backgrounded": true, "spawn_depth": 0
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
