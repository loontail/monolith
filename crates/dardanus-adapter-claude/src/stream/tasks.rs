//! Background work: the CLI's live task set (`system/background_tasks_changed`) and the end
//! of a background task (`system/task_notification`, `taskEnded`; W2-13's minimal mapping
//! for CU-05 = BT-13). The other task frames (`system/task_started`, `task_progress`,
//! `task_updated`) are mapped here once W2-10 lands; until then they are known and quiet
//! (`KNOWN_QUIET`). Payloads: docs/design/activity.md.

use dardanus_core::{EventKind, Timestamp};
use serde_json::{Value, json};

use super::{MAX_RESULT_BYTES, Mapped, Signal, StreamMapper, clean_text, s, truncate};

/// The end states a task notification names (Agent SDK `SDKTaskNotificationMessage`).
const END_STATUSES: &[&str] = &["completed", "failed", "stopped"];

impl StreamMapper {
    /// `system/background_tasks_changed`: the full live set without ambient tasks in the
    /// event; the signal counts them too (the close predicate, W2-03).
    pub(super) fn background_tasks(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let all = v.get("tasks").and_then(Value::as_array).map_or(0, Vec::len);
        let tasks: Vec<Value> = v
            .get("tasks")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|t| t.get("ambient").and_then(Value::as_bool) != Some(true))
            .map(|t| {
                json!({
                    "taskId": s(t, "task_id"),
                    "taskType": s(t, "task_type"),
                    "description": s(t, "description").map(clean_text),
                    "subagentType": s(t, "subagent_type"),
                })
            })
            .collect();
        out.signals.push(Signal::BackgroundTasks(all));
        out.events.push(self.event(ts, EventKind::BackgroundTasksChanged, json!({ "tasks": tasks })));
    }

    /// `system/task_notification`: a background task completed, failed or was stopped.
    /// `toolUseId` is the call that launched it: the notification's own, else the Agent call
    /// whose `async_launched` result named this task. An unknown status reads `stopped`
    /// (neither completed nor failed).
    pub(super) fn task_notification(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let task_id = s(v, "task_id").filter(|t| !t.is_empty()).map(clean_text);
        let launched = task_id.as_deref().and_then(|t| self.background.remove(t));
        let tool_use_id = s(v, "tool_use_id").filter(|t| !t.is_empty()).map(str::to_string).or(launched);
        if task_id.is_none() && tool_use_id.is_none() {
            return;
        }
        if let Some(call) = &tool_use_id {
            self.background.retain(|_, c| c != call);
        }
        let status = s(v, "status").filter(|st| END_STATUSES.contains(st)).unwrap_or("stopped");
        let (summary, _) = truncate(s(v, "summary").unwrap_or(""), MAX_RESULT_BYTES);
        let mut p = json!({
            "taskId": task_id,
            "toolUseId": tool_use_id,
            "status": status,
            "summary": clean_text(summary),
        });
        if v.get("ambient").and_then(Value::as_bool) == Some(true) {
            p["ambient"] = Value::Bool(true);
        }
        out.events.push(self.event(ts, EventKind::TaskEnded, p));
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    fn agent_call(m: &mut StreamMapper, id: &str) {
        m.map(&json!({ "type": "assistant", "message": { "id": format!("m-{id}"), "content": [
            { "type": "tool_use", "id": id, "name": "Agent", "input": { "subagent_type": "Explore", "description": "Map it", "run_in_background": true } }
        ] } }), Timestamp(1));
    }

    fn launched(id: &str, structured: Value) -> Value {
        json!({ "type": "user", "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": id, "content": [{ "type": "text", "text": "Async agent launched successfully." }] }
        ] }, "parent_tool_use_id": null, "tool_use_result": structured })
    }

    #[test]
    fn a_background_agent_runs_on_until_its_task_notification() {
        let mut m = mapper();
        agent_call(&mut m, "toolu_bg");
        let r = m.map(
            &launched(
                "toolu_bg",
                json!({ "status": "async_launched", "isAsync": true, "agentId": "a5c2e8f41b09d7a36", "description": "Map it", "prompt": "...", "outputFile": "C:\\t\\a.output" }),
            ),
            Timestamp(5),
        );
        assert_eq!(kinds(&r), vec![EventKind::ToolCallFinished], "launched is not stopped");
        assert_eq!(
            r.events[0].payload["background"],
            json!({ "status": "async_launched", "taskId": "a5c2e8f41b09d7a36" })
        );
        // The notification names the task only: the launch result supplies the call.
        let n = m.map(
            &json!({ "type": "system", "subtype": "task_notification", "task_id": "a5c2e8f41b09d7a36", "status": "failed", "output_file": "C:\\t\\a.output", "summary": "Agent \"Map it\" failed\u{202e}" }),
            Timestamp(9),
        );
        assert_eq!(kinds(&n), vec![EventKind::TaskEnded]);
        assert_eq!(
            n.events[0].payload,
            json!({ "taskId": "a5c2e8f41b09d7a36", "toolUseId": "toolu_bg", "status": "failed", "summary": "Agent \"Map it\" failed" })
        );
        assert!(EventKind::TaskEnded.persistence() == dardanus_core::Persistence::Stored);
        assert!(m.background.is_empty());
    }

    #[test]
    fn remote_launches_and_other_task_ends() {
        let mut m = mapper();
        agent_call(&mut m, "toolu_remote");
        let r = m.map(
            &launched(
                "toolu_remote",
                json!({ "status": "remote_launched", "taskId": "task_r1", "sessionUrl": "https://example.invalid/s", "description": "Map it", "prompt": "...", "outputFile": "x" }),
            ),
            Timestamp(5),
        );
        assert_eq!(r.events[0].payload["background"], json!({ "status": "remote_launched", "taskId": "task_r1" }));
        let n = m.map(
            &json!({ "type": "system", "subtype": "task_notification", "task_id": "task_r1", "tool_use_id": "toolu_remote", "status": "whatever", "summary": "" }),
            Timestamp(6),
        );
        assert_eq!(n.events[0].payload["status"], "stopped", "an unknown end reads stopped");
        assert_eq!(n.events[0].payload["toolUseId"], "toolu_remote");
        // A background Bash (no Agent call): the task id only; ambient ones say so.
        let b = m.map(
            &json!({ "type": "system", "subtype": "task_notification", "task_id": "b1", "status": "completed", "summary": "done", "ambient": true }),
            Timestamp(7),
        );
        assert_eq!(b.events[0].payload["toolUseId"], Value::Null);
        assert_eq!(b.events[0].payload["ambient"], true);
        assert!(
            m.map(&json!({ "type": "system", "subtype": "task_notification", "status": "completed" }), Timestamp(8))
                .events
                .is_empty(),
            "nothing to attribute it to"
        );
        // A completed (foreground) Agent result still stops its subagent at once.
        agent_call(&mut m, "toolu_fg");
        let f = m.map(&launched("toolu_fg", json!({ "status": "completed", "agentId": "a2" })), Timestamp(9));
        assert_eq!(kinds(&f), vec![EventKind::SubagentStopped, EventKind::ToolCallFinished]);
        assert_eq!(f.events[1].payload.get("background"), None);
        // The quiet task frames stay quiet.
        assert!(
            m.map(&json!({ "type": "system", "subtype": "task_started", "task_id": "x" }), Timestamp(9))
                .events
                .is_empty()
        );
    }
}
