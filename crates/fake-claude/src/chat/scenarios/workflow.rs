//! `workflow`: a Workflow call with an inline script whose `meta` names `audit-routes`
//! (orchestration.md §2.5; cli-features.md D11). In `-p` the call goes through the normal
//! permission evaluation, and the fake always asks (`can_use_tool` with an `addRules`
//! suggestion for `Workflow(audit-routes)`, local and session); bypass and auto approve it as
//! for any other ask.
//!
//! - Allowed: the `WorkflowOutput` (`async_launched`, `taskId`, `runId` `wf_…`, ...) at once,
//!   then `system/task_started` (`local_workflow`, `workflow_name`, `is_backgrounded`) and
//!   the live set with it (the order of orchestration.md §5). It then runs as a background
//!   agent does (`background.rs`): `task_progress` every `FAKE_CLAUDE_TASK_PROGRESS_MS`; after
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
  found.files.map((file) => agent(`Check each handler in ${file} for a missing auth check`)),
)

phase('Verify')
await agent('Re-check every finding and drop the false positives', { input: findings })
"#;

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
        // shape: field meanings from PY `ToolPermissionContext`; the wording is the fake's.
        let ask = Ask {
            decision_reason: Some("Running a workflow requires approval".into()),
            decision_reason_type: Some("other"),
            title: Some(format!("Claude wants to run the workflow {NAME}")),
            display_name: Some("Workflow".into()),
            description: Some(DESCRIPTION.into()),
            ..Ask::default()
        };
        let rules = json!([{ "toolName": "Workflow", "ruleContent": NAME }]);
        let suggestions = json!([
            { "type": "addRules", "rules": rules, "behavior": "allow", "destination": "localSettings" },
            { "type": "addRules", "rules": rules, "behavior": "allow", "destination": "session" }
        ]);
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
        // have `a` + 16 hex). The run id is `wf_…` (orchestration.md §5).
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
