//! `todo`: Claude's checklist. 2.1.330 offers no todo tools on Opus 5.5 by default
//! (TD:13-30; REAL's init), so by default the turn only says so.
//!
//! - With the task tools on (`CLAUDE_CODE_ENABLE_TODO_TOOLS`, `init::task_tools`; W3-01c's
//!   checklist switch): three TaskCreate calls (`{subject, description, activeForm}`, ids
//!   counted per process from "1"), then TaskUpdate marks the first `completed` and the
//!   second `in_progress`. Each result carries its `TaskCreateOutput` / `TaskUpdateOutput`.
//! - With `FAKE_CLAUDE_LEGACY=tools`: one TodoWrite call with three todos (the earlier fake).

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

/// The checklist: subject, description, active form.
const STEPS: &[(&str, &str, &str)] = &[
    ("Read the code", "Read the module around the failing test", "Reading the code"),
    ("Fix the bug", "Fix the off-by-one in the parser", "Fixing the bug"),
    ("Run the tests", "Run the whole test suite", "Running the tests"),
];

impl Chat {
    pub(super) fn todos(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        if self.legacy.tools {
            return self.todo_write(acc, notes);
        }
        if self.task_tools {
            return self.task_checklist(acc, notes);
        }
        notes.push("I have no todo tool here.".into());
        Ok(())
    }

    fn todo_write(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input = json!({ "todos": [
            { "content": "Read the code", "activeForm": "Reading the code", "status": "completed" },
            { "content": "Fix the bug", "activeForm": "Fixing the bug", "status": "in_progress" },
            { "content": "Run the tests", "activeForm": "Running the tests", "status": "pending" }
        ] });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "TodoWrite", "input": input })],
            "tool_use",
            1,
        )?;
        let structured = super::results::todo_write(&input["todos"]);
        self.tool_result(&id, json!("Todos have been modified successfully."), false, None, structured);
        notes.push("I made a plan with three steps.".into());
        Ok(())
    }

    /// Three TaskCreate calls in one model call, then two TaskUpdate calls in the next.
    // shape: the inputs of orchestration.md §2.8 (protocol.md P16, TOOLS:2800-2866); the
    // tool_result texts follow the real CLI's ("Task #1 created successfully: …", "Updated
    // task #1 status"), unconfirmed until V1.
    fn task_checklist(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let mut created: Vec<(String, String, &str)> = Vec::new();
        let mut blocks: Vec<Value> = Vec::new();
        for (subject, description, active) in STEPS {
            let call = self.tool_id();
            self.tasks_created += 1;
            let task = self.tasks_created.to_string();
            blocks.push(json!({ "type": "tool_use", "id": call, "name": "TaskCreate",
                                "input": { "subject": subject, "description": description, "activeForm": active } }));
            created.push((call, task, subject));
        }
        self.model_call(acc, blocks, "tool_use", 1)?;
        for (call, task, subject) in &created {
            let text = format!("Task #{task} created successfully: {subject}");
            self.tool_result(call, json!(text), false, None, super::results::task_create(task, subject));
        }
        let updates = [(&created[0].1, "pending", "completed"), (&created[1].1, "pending", "in_progress")];
        let mut calls = Vec::new();
        let mut blocks: Vec<Value> = Vec::new();
        for (task, _, to) in &updates {
            let call = self.tool_id();
            blocks.push(json!({ "type": "tool_use", "id": call, "name": "TaskUpdate",
                                "input": { "taskId": task, "status": to } }));
            calls.push(call);
        }
        self.model_call(acc, blocks, "tool_use", 1)?;
        for (call, (task, from, to)) in calls.iter().zip(updates) {
            let text = format!("Updated task #{task} status");
            self.tool_result(call, json!(text), false, None, super::results::task_update(task, from, to));
        }
        notes.push("I made a checklist with three steps.".into());
        Ok(())
    }
}
