//! Claude's checklist from the task tools (orchestration G9): TaskCreate, TaskUpdate and
//! TaskList feed `taskListChanged` with ids (`source: "tasks"`), as TodoWrite does without
//! them (`tools.rs`). 2.1.330 offers the task tools only on some models or with an opt-in
//! (W3-01c's switch); this is the mapping.
//!
//! An item is `{id, content, activeForm, status}`: the subject and active form from the
//! call's input (TaskCreate returns only `{task: {id, subject}}`), the status from TaskUpdate
//! (`deleted` removes it) or a TaskList snapshot (which replaces the list). Streamed
//! TaskUpdate input may name its fields `id`, `task_id` or `active_form`; the CLI repairs
//! them before the call runs (todo-tracking.md:71), and so does this reader.

use monolith_core::{EventKind, Timestamp};
use serde_json::{Value, json};

use super::{Mapped, StreamMapper, clean_text, s, truncate};

/// Items kept at most.
const MAX_ITEMS: usize = 200;

/// One checklist item.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChecklistItem {
    pub id: String,
    pub content: String,
    pub active_form: String,
    /// `pending`, `in_progress` or `completed`.
    pub status: &'static str,
}

fn text(v: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| s(v, k)).map(|t| clean_text(truncate(t, 500).0))
}

fn status(v: Option<&str>) -> &'static str {
    match v {
        Some("in_progress") => "in_progress",
        Some("completed") => "completed",
        _ => "pending",
    }
}

impl StreamMapper {
    fn checklist_changed(&self, tool_use_id: &str, ts: Timestamp, out: &mut Mapped) {
        let todos: Vec<Value> = self
            .checklist
            .iter()
            .map(|i| json!({ "id": i.id, "content": i.content, "activeForm": i.active_form, "status": i.status }))
            .collect();
        out.events.push(self.event(
            ts,
            EventKind::TaskListChanged,
            json!({ "todos": todos, "toolUseId": tool_use_id, "source": "tasks" }),
        ));
    }

    /// A finished TaskCreate, TaskUpdate or TaskList call (its W2-09 projection).
    pub(super) fn checklist_result(
        &mut self,
        tool: &str,
        tool_use_id: &str,
        projected: Option<&Value>,
        ts: Timestamp,
        out: &mut Mapped,
    ) {
        let input = self.call_info.get(tool_use_id).and_then(|i| i.input.clone()).unwrap_or(Value::Null);
        let Some(r) = projected else { return };
        match tool {
            "TaskCreate" => {
                let Some(task) = r.get("task") else { return };
                let Some(id) = s(task, "id").map(clean_text) else { return };
                let content = text(&input, &["subject"]).or_else(|| text(task, &["subject"])).unwrap_or_default();
                let active_form = text(&input, &["activeForm", "active_form"]).unwrap_or_else(|| content.clone());
                self.checklist.retain(|i| i.id != id);
                if self.checklist.len() < MAX_ITEMS {
                    self.checklist.push(ChecklistItem { id, content, active_form, status: "pending" });
                }
            }
            "TaskUpdate" => {
                if r.get("success").and_then(Value::as_bool) == Some(false) {
                    return;
                }
                let Some(id) = s(r, "taskId").map(clean_text) else { return };
                let to = r.get("statusChange").and_then(|c| s(c, "to")).or_else(|| s(&input, "status"));
                if to == Some("deleted") {
                    self.checklist.retain(|i| i.id != id);
                } else {
                    let Some(item) = self.checklist.iter_mut().find(|i| i.id == id) else { return };
                    if to.is_some() {
                        item.status = status(to);
                    }
                    if let Some(subject) = text(&input, &["subject"]) {
                        item.content = subject;
                    }
                    if let Some(active) = text(&input, &["activeForm", "active_form"]) {
                        item.active_form = active;
                    }
                }
            }
            "TaskList" => {
                let rows = r.get("tasks").and_then(Value::as_array).cloned().unwrap_or_default();
                let old = std::mem::take(&mut self.checklist);
                for row in rows.iter().take(MAX_ITEMS) {
                    let Some(id) = s(row, "id").map(clean_text) else { continue };
                    let known = old.iter().find(|i| i.id == id);
                    let content =
                        text(row, &["subject"]).or_else(|| known.map(|k| k.content.clone())).unwrap_or_default();
                    let active_form = known.map_or_else(|| content.clone(), |k| k.active_form.clone());
                    self.checklist.push(ChecklistItem { id, content, active_form, status: status(s(row, "status")) });
                }
            }
            _ => return,
        }
        self.checklist_changed(tool_use_id, ts, out);
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::mapper;
    use crate::stream::*;

    fn call(m: &mut StreamMapper, id: &str, name: &str, input: Value) {
        m.map(
            &json!({ "type": "assistant", "message": { "id": format!("m-{id}"), "content": [{ "type": "tool_use", "id": id, "name": name, "input": input }] } }),
            Timestamp(1),
        );
    }

    fn result(m: &mut StreamMapper, id: &str, structured: Value) -> Mapped {
        m.map(
            &json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": "ok" }] }, "tool_use_result": structured }),
            Timestamp(2),
        )
    }

    fn todos(out: &Mapped) -> Value {
        out.events.iter().find(|e| e.kind == EventKind::TaskListChanged).unwrap().payload["todos"].clone()
    }

    /// TS:4625-4689 (`TaskCreateOutput`, `TaskUpdateOutput`, `TaskListOutput`).
    #[test]
    fn task_tools_feed_the_checklist_with_ids() {
        let mut m = mapper();
        call(
            &mut m,
            "t1",
            "TaskCreate",
            json!({ "subject": "Fix the bug", "description": "…", "activeForm": "Fixing the bug" }),
        );
        let c = result(&mut m, "t1", json!({ "task": { "id": "1", "subject": "Fix the bug" } }));
        assert_eq!(
            todos(&c),
            json!([{ "id": "1", "content": "Fix the bug", "activeForm": "Fixing the bug", "status": "pending" }])
        );
        assert_eq!(c.events.last().unwrap().payload["source"], "tasks");
        call(&mut m, "t2", "TaskCreate", json!({ "subject": "Add a test" }));
        result(&mut m, "t2", json!({ "task": { "id": "2", "subject": "Add a test" } }));
        // A repaired field name, and the status change.
        call(&mut m, "t3", "TaskUpdate", json!({ "task_id": "1", "status": "in_progress" }));
        let u = result(
            &mut m,
            "t3",
            json!({ "success": true, "taskId": "1", "updatedFields": ["status"], "statusChange": { "from": "pending", "to": "in_progress" } }),
        );
        assert_eq!(todos(&u)[0]["status"], "in_progress");
        call(&mut m, "t4", "TaskUpdate", json!({ "taskId": "2", "status": "deleted" }));
        let d = result(&mut m, "t4", json!({ "success": true, "taskId": "2", "updatedFields": ["status"] }));
        assert_eq!(todos(&d).as_array().unwrap().len(), 1);
        // A snapshot replaces the list and keeps the known active forms.
        call(&mut m, "t5", "TaskList", json!({}));
        let l = result(
            &mut m,
            "t5",
            json!({ "tasks": [{ "id": "1", "subject": "Fix the bug", "status": "completed" }, { "id": "3", "subject": "Ship" }] }),
        );
        assert_eq!(
            todos(&l),
            json!([{ "id": "1", "content": "Fix the bug", "activeForm": "Fixing the bug", "status": "completed" },
                   { "id": "3", "content": "Ship", "activeForm": "Ship", "status": "pending" }])
        );
    }
}
