//! Work that outlives the turn, for the host's close predicate (W2-03 `may_close`):
//!
//! - `bgshell`: a Bash call run in the background (`run_in_background: true`); its task
//!   joins the live set (`system/background_tasks_changed`) and stays there until the
//!   process ends;
//! - `watcher`: an ambient task (a watcher the CLI keeps on its own) joins the live set;
//! - `wakeup`: a ScheduleWakeup call (a wakeup the host cannot see in the stream yet).
//!
//! shape: `background_tasks_changed` carries the full live set,
//! `tasks: [{task_id, task_type, description, subagent_type?, ambient?}]` (TS:5876-5909);
//! the task types and texts here are the fake's.

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop, emit};

impl Chat {
    /// `system/background_tasks_changed` with the whole live set.
    fn background_changed(&mut self) {
        let frame = json!({
            "type": "system",
            "subtype": "background_tasks_changed",
            "tasks": self.background.clone(),
            "uuid": self.s.uuid(),
            "session_id": self.s.session_id
        });
        emit(&frame);
    }

    pub(super) fn background_shell(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input =
            json!({ "command": "npm run dev", "description": "Start the dev server", "run_in_background": true });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input })],
            "tool_use",
            1,
        )?;
        let task = format!("bash_{}", self.background.len() + 1);
        self.tool_result(
            &id,
            json!(format!("Command running in background with ID: {task}")),
            false,
            None,
            json!({ "stdout": "", "stderr": "", "interrupted": false, "backgroundTaskId": task }),
        );
        self.background.push(json!({ "task_id": task, "task_type": "local_bash", "description": "npm run dev" }));
        self.background_changed();
        notes.push("The dev server runs in the background.".into());
        Ok(())
    }

    pub(super) fn ambient_watcher(&mut self, notes: &mut Vec<String>) {
        let task = format!("watch_{}", self.background.len() + 1);
        self.background.push(
            json!({ "task_id": task, "task_type": "local_monitor", "description": "Watching the build", "ambient": true }),
        );
        self.background_changed();
        notes.push("A watcher keeps an eye on the build.".into());
    }

    pub(super) fn schedule_wakeup(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input =
            json!({ "delaySeconds": 600, "prompt": "Check the build again", "reason": "the build is still running" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "ScheduleWakeup", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_result(&id, json!("Wakeup scheduled in 600 seconds."), false, None, Value::Null);
        notes.push("A wakeup is scheduled in 10 minutes.".into());
        Ok(())
    }
}
