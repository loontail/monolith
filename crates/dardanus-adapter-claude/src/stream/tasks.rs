//! Background work: the CLI's live task set (`system/background_tasks_changed`). The
//! task frames (`system/task_*`) are mapped here once W2-10 lands; until then they are
//! known and quiet (`KNOWN_QUIET`).

use dardanus_core::{EventKind, Timestamp};
use serde_json::{Value, json};

use super::{Mapped, Signal, StreamMapper, clean_text, s};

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
}
