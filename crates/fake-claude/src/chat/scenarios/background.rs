//! `background`: an Explore subagent launched in the background, as `-p` starts every
//! subagent but `web-fetch` (sub-agents.md, "Run subagents in foreground or background").
//! The Agent call gets `system/task_started`, `system/background_tasks_changed` with the
//! task, and the `async_launched` result at once, and the turn ends. After
//! `FAKE_CLAUDE_BACKGROUND_MS` of idle time the subagent reads `Cargo.toml` (its messages
//! carry `parent_tool_use_id` and `agent_id`), then `task_updated`, `task_notification`
//! with `FAKE_CLAUDE_BACKGROUND_STATUS`, the empty `background_tasks_changed`, and a
//! task-notification turn (a user message with `origin.kind: "task-notification"`, a
//! reply, a `result` with the same origin). End of input delivers the notification at once,
//! without the turn. Shapes: Agent SDK reference (`AgentOutput`, `SDKTaskStartedMessage`,
//! `SDKTaskNotificationMessage`, `SDKBackgroundTasksChangedMessage`).

use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_BACKGROUND_MS", "<ms>", "400", "structured mode: idle time before the `background` agent ends (its task_notification)"),
    knob("FAKE_CLAUDE_BACKGROUND_STATUS", "completed|failed|stopped", "completed", "structured mode: the status of the `background` agent's task_notification"),
];

const DESCRIPTION: &str = "Map the crates";
const PROMPT: &str = "List the crates and what each one does";

/// A background agent that has not ended yet.
pub(in crate::chat) struct Background {
    task_id: String,
    tool_use_id: String,
    output_file: String,
    started: Instant,
    due: Instant,
}

fn idle_time() -> Duration {
    let ms = std::env::var("FAKE_CLAUDE_BACKGROUND_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(400);
    Duration::from_millis(ms)
}

fn end_status() -> &'static str {
    match std::env::var("FAKE_CLAUDE_BACKGROUND_STATUS").ok().as_deref() {
        Some("failed") => "failed",
        Some("stopped") => "stopped",
        _ => "completed",
    }
}

impl Chat {
    pub(super) fn background_agent(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let call = self.tool_id();
        let agent_id = format!("a{}", self.s.rng.hex(16));
        let input = json!({ "subagent_type": "Explore", "description": DESCRIPTION, "prompt": PROMPT, "run_in_background": true });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": call, "name": "Agent", "input": input })],
            "tool_use",
            1,
        )?;
        self.system(json!({
            "subtype": "task_started", "task_id": agent_id, "tool_use_id": call, "description": DESCRIPTION,
            "task_type": "local_agent", "subagent_type": "Explore", "prompt": PROMPT, "is_backgrounded": true, "spawn_depth": 1
        }));
        let output_file = std::env::temp_dir()
            .join("claude")
            .join(&self.s.session_id)
            .join("tasks")
            .join(format!("{agent_id}.output"))
            .to_string_lossy()
            .into_owned();
        let now = Instant::now();
        self.background.push(Background {
            task_id: agent_id.clone(),
            tool_use_id: call.clone(),
            output_file: output_file.clone(),
            started: now,
            due: now + idle_time(),
        });
        self.background_set();
        let text = format!(
            "Async agent launched successfully.\nagentId: {agent_id}\nThe agent is working in the background. You will be notified automatically when it completes."
        );
        self.tool_result(
            &call,
            json!([{ "type": "text", "text": text }]),
            false,
            None,
            json!({ "status": "async_launched", "isAsync": true, "agentId": agent_id, "description": DESCRIPTION,
                    "prompt": PROMPT, "outputFile": output_file, "canReadOutputFile": true }),
        );
        log("background_agent", json!({ "task_id": agent_id }));
        notes.push("An Explore agent maps the crates in the background.".into());
        Ok(())
    }

    /// When the next background agent ends, if one runs.
    pub(in crate::chat) fn background_due(&self) -> Option<Instant> {
        self.background.iter().map(|b| b.due).min()
    }

    /// Ends the background agents that are due (every one with `all`, at the end of input).
    pub(in crate::chat) fn finish_background(&mut self, all: bool) {
        let now = Instant::now();
        let (due, rest): (Vec<Background>, Vec<Background>) =
            std::mem::take(&mut self.background).into_iter().partition(|b| all || b.due <= now);
        self.background = rest;
        for b in due {
            self.end_background(&b);
        }
    }

    fn end_background(&mut self, b: &Background) {
        // The subagent's own work, then its task's end.
        let read = self.tool_id();
        let input = json!({ "file_path": self.s.cwd.join("Cargo.toml").to_string_lossy() });
        let msg = self.s.assistant_message(
            json!([{ "type": "tool_use", "id": read, "name": "Read", "input": input }]),
            "tool_use",
            0,
        );
        let uuid = self.s.uuid();
        emit(&json!({ "type": "assistant", "message": msg, "parent_tool_use_id": b.tool_use_id, "agent_id": b.task_id,
                      "session_id": self.s.session_id, "uuid": uuid }));
        let (path, content) = (input["file_path"].as_str().unwrap_or("Cargo.toml").to_string(), "1\t[workspace]\n");
        self.tool_result(&read, json!(content), false, Some(&b.tool_use_id), super::results::read_text(&path, content));
        let status = end_status();
        let ms = b.started.elapsed().as_millis() as u64;
        self.system(json!({ "subtype": "task_updated", "task_id": b.task_id, "patch": { "status": status } }));
        let summary = format!("Agent \"{DESCRIPTION}\" {status}");
        self.system(json!({
            "subtype": "task_notification", "task_id": b.task_id, "tool_use_id": b.tool_use_id, "status": status,
            "output_file": b.output_file, "summary": summary,
            "usage": { "total_tokens": 1200, "tool_uses": 1, "duration_ms": ms }
        }));
        self.background_set();
        log("background_agent_ended", json!({ "task_id": b.task_id, "status": status, "turn": !self.eof }));
        if !self.eof {
            self.notification_turn(b, status, &summary);
        }
    }

    /// The turn the CLI starts on its own to deliver a task notification to the model.
    fn notification_turn(&mut self, b: &Background, status: &str, summary: &str) {
        let started = Instant::now();
        self.in_turn = true;
        self.interrupted = false;
        let origin = json!({ "kind": "task-notification" });
        let note = format!(
            "<task-notification>\n<task-id>{}</task-id>\n<tool-use-id>{}</tool-use-id>\n<status>{status}</status>\n<summary>{summary}</summary>\n</task-notification>",
            b.task_id, b.tool_use_id
        );
        let uuid = self.s.uuid();
        emit(&json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": note }] },
                      "parent_tool_use_id": null, "origin": origin, "session_id": self.s.session_id, "uuid": uuid }));
        let mut acc = Acc::default();
        let text = format!("The background agent ended ({status}): {summary}.");
        let r = self.model_call(&mut acc, vec![json!({ "type": "text", "text": text })], "end_turn", 2);
        self.in_turn = false;
        let mut result = match r {
            Ok(()) => self.result(&acc, "success", false, &text, vec![], started, "completed"),
            Err(_) => self.result(
                &acc,
                "error_during_execution",
                true,
                "",
                vec!["Request was aborted.".into()],
                started,
                "aborted_streaming",
            ),
        };
        result["origin"] = origin;
        emit(&result);
        self.interrupted = false;
    }

    /// `system/background_tasks_changed` with the whole live set: the background agents
    /// plus the other live tasks (`work.rs`: background shells, ambient watchers).
    pub(in crate::chat) fn background_set(&mut self) {
        let mut tasks: Vec<Value> = self
            .background
            .iter()
            .map(|b| json!({ "task_id": b.task_id, "task_type": "local_agent", "subagent_type": "Explore", "description": DESCRIPTION }))
            .collect();
        tasks.extend(self.live_tasks.iter().cloned());
        self.system(json!({ "subtype": "background_tasks_changed", "tasks": tasks }));
    }

    fn system(&mut self, mut v: Value) {
        v["type"] = json!("system");
        v["session_id"] = json!(self.s.session_id);
        v["uuid"] = json!(self.s.uuid());
        emit(&v);
    }
}
