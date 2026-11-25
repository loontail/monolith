//! `agent`: an Explore subagent (with `FAKE_CLAUDE_EXTENSIONS=rich` the plugin's
//! `issue-kit:triager`, W3-02c, while the chat lists it) that reads the README; its messages carry
//! `parent_tool_use_id` (its text only with `--forward-subagent-text`). The call is
//! `Agent` in `tool_use` (init lists the tool as `Task`). An ask rule of `--settings` for
//! Read makes the subagent's Read ask, with its `agent_id`. Its two responses, the Read and the
//! answer (also when its text is not forwarded), are in the process totals.

use serde_json::{Value, json};

use crate::chat::control::Decision;
use crate::chat::turn::{Acc, api_usage};
use crate::chat::{Chat, Stop, emit};

impl Chat {
    pub(super) fn subagent(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let task = self.tool_id();
        let agent_id = format!("a{}", self.s.rng.hex(16));
        let triager = self.rich && self.init_agents().contains(&"issue-kit:triager");
        let agent_type = if triager { "issue-kit:triager" } else { "Explore" };
        let input = json!({ "subagent_type": agent_type, "description": "Look around", "prompt": "Find the README" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": task, "name": "Agent", "input": input })],
            "tool_use",
            1,
        )?;
        // A foreground Agent call has heartbeats too since 2.1.257 (TS:5744).
        self.tool_started(&task, "Agent");
        self.sub(&task, json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": "Find the README" }] }, "parent_tool_use_id": task }));
        let read = self.tool_id();
        let path = self.s.cwd.join("README.md").to_string_lossy().into_owned();
        let rinput = json!({ "file_path": path });
        let responses = [api_usage(1_100, 0, 30), api_usage(1_200, 1_100, 20)];
        let msg = self.agent_message(
            json!([{ "type": "tool_use", "id": read, "name": "Read", "input": rinput }]),
            "tool_use",
            &responses[0],
        );
        self.sub(&task, json!({ "type": "assistant", "message": msg, "parent_tool_use_id": task }));
        let found = match self.read_ask(&rinput, &path, &read, Some(&agent_id))? {
            Decision::Allow { .. } => {
                self.pause(self.delay)?;
                let content = "1\t# Fake project\n";
                self.tool_result(&read, json!(content), false, Some(&task), super::results::read_text(&path, content));
                "The README is at the root."
            }
            Decision::Deny(message) => {
                self.tool_result(&read, json!(message), true, Some(&task), Value::Null);
                "I could not read the README."
            }
        };
        let msg = self.agent_message(json!([{ "type": "text", "text": found }]), "end_turn", &responses[1]);
        if self.forward_text {
            self.sub(&task, json!({ "type": "assistant", "message": msg, "parent_tool_use_id": task }));
        }
        self.pause(self.delay)?;
        self.tool_result(
            &task,
            json!([{ "type": "text", "text": found }]),
            false,
            None,
            super::results::agent_completed(
                &agent_id,
                agent_type,
                &self.s.model,
                "Find the README",
                found,
                2 * self.delay.as_millis() as u64,
                &responses,
            ),
        );
        notes.push(if found.starts_with("The README") { "The agent found the README.".into() } else { found.into() });
        Ok(())
    }

    fn sub(&mut self, _task: &str, mut v: Value) {
        v["session_id"] = json!(self.s.session_id);
        v["uuid"] = json!(self.s.uuid());
        emit(&v);
    }
}
