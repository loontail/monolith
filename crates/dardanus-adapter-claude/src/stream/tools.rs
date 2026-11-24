//! Tool calls: the tool kinds the chat shows, `tool_use` blocks, subagent starts and the
//! TodoWrite checklist.

use dardanus_core::{EventKind, ItemId, Timestamp};
use serde_json::{Value, json};

use super::{MAX_INPUT_BYTES, Mapped, StreamMapper, ToolCall, clean_text, has_hidden, s};

/// The tool kind the chat shows (spec §2) and, for MCP tools, the server name.
///
/// The 2.1.330 tools have kinds of their own (E10 = protocol.md P25): `workflow`
/// (Workflow), `skill` (Skill), `message` (SendMessage, SendToProject*), `schedule`
/// (ScheduleWakeup, Cron*, RemoteTrigger), `worktree` (EnterWorktree, ExitWorktree),
/// `agents` (ListAgents), `notify` (PushNotification), `findings` (ReportFindings) and
/// `checklist` (TaskCreate, TaskUpdate, TaskList, TaskGet; P25 calls it `task`, which has
/// meant the subagent tool since the first version of the contract).
pub fn tool_kind(name: &str) -> (&'static str, Option<String>) {
    if let Some(rest) = name.strip_prefix("mcp__") {
        let server = rest.split("__").next().filter(|s| !s.is_empty()).map(str::to_string);
        return ("mcp", server);
    }
    let kind = match name {
        "Read" | "NotebookRead" => "read",
        "Edit" | "MultiEdit" | "NotebookEdit" => "edit",
        "Write" => "write",
        "Bash" | "BashOutput" | "KillShell" | "KillBash" | "TaskStop" | "TaskOutput" | "PowerShell" | "Monitor" => {
            "bash"
        }
        "Grep" | "Glob" | "LS" | "ToolSearch" | "LSP" => "search",
        "WebFetch" | "WebSearch" | "web_search" | "web_fetch" => "web",
        "Task" | "Agent" => "task",
        "TodoWrite" => "todo",
        "ExitPlanMode" | "EnterPlanMode" => "plan",
        "AskUserQuestion" => "question",
        "Workflow" => "workflow",
        "Skill" => "skill",
        "SendMessage" => "message",
        n if n.starts_with("SendToProject") => "message",
        "ScheduleWakeup" | "CronCreate" | "CronDelete" | "CronList" | "RemoteTrigger" => "schedule",
        "EnterWorktree" | "ExitWorktree" => "worktree",
        "ListAgents" => "agents",
        "PushNotification" => "notify",
        "ReportFindings" => "findings",
        "TaskCreate" | "TaskUpdate" | "TaskList" | "TaskGet" => "checklist",
        _ => "other",
    };
    (kind, None)
}

pub(super) fn is_subagent_tool(name: &str) -> bool {
    matches!(name, "Task" | "Agent")
}

/// A tool input as stored: the input itself, or a stub when it is too large.
fn stored_input(input: &Value) -> (Value, bool) {
    let size = serde_json::to_vec(input).map(|v| v.len()).unwrap_or(0);
    if size <= MAX_INPUT_BYTES { (input.clone(), false) } else { (json!({ "bytes": size }), true) }
}

impl StreamMapper {
    pub(super) fn tool_use(&mut self, block: &Value, parent: Option<&str>, ts: Timestamp, out: &mut Mapped) {
        let id = s(block, "id").unwrap_or("").to_string();
        let name = s(block, "name").unwrap_or("").to_string();
        let input = block.get("input").cloned().unwrap_or_else(|| json!({}));
        let (kind, server) = tool_kind(&name);
        let (stored, input_truncated) = stored_input(&input);
        let mut p = json!({ "toolUseId": id, "name": clean_text(&name), "kind": kind, "input": stored });
        if input_truncated {
            p["inputTruncated"] = Value::Bool(true);
        }
        if let Some(pid) = parent {
            p["parentToolUseId"] = Value::String(pid.to_string());
        }
        if let Some(server) = &server {
            p["mcpServer"] = Value::String(clean_text(server));
        }
        if has_hidden(&input) {
            p["hiddenCharacters"] = Value::Bool(true);
        }
        let mut e = self.event(ts, EventKind::ToolCallStarted, p);
        e.item_id = Some(ItemId::new(id.clone()));
        out.events.push(e);
        let mut call = ToolCall { name: name.clone(), started: ts, agent_type: None, description: None };
        if is_subagent_tool(&name) {
            let agent_type = s(&input, "subagent_type").unwrap_or("general-purpose").to_string();
            let description = s(&input, "description").map(clean_text);
            let mut p = json!({ "toolUseId": id, "agentType": clean_text(&agent_type), "description": description });
            if let Some(pid) = parent {
                p["parentToolUseId"] = Value::String(pid.to_string());
            }
            out.events.push(self.event(ts, EventKind::SubagentStarted, p));
            call.agent_type = Some(agent_type);
            call.description = description;
        }
        if name == "TodoWrite" {
            let todos: Vec<Value> = input
                .get("todos")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|t| {
                    json!({
                        "content": s(t, "content").map(clean_text).unwrap_or_default(),
                        "activeForm": s(t, "activeForm").map(clean_text).unwrap_or_default(),
                        "status": s(t, "status").unwrap_or("pending"),
                    })
                })
                .collect();
            let mut p = json!({ "todos": todos, "toolUseId": id });
            if let Some(pid) = parent {
                p["parentToolUseId"] = Value::String(pid.to_string());
            }
            out.events.push(self.event(ts, EventKind::TaskListChanged, p));
        }
        // W2-10: the call's parent and the task tools' input (tasks.rs, checklist.rs).
        self.note_tool_use(&id, &name, &input, parent);
        if !id.is_empty() {
            self.tools.insert(id, call);
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    #[test]
    fn tool_kinds_follow_the_spec() {
        assert_eq!(tool_kind("Read").0, "read");
        assert_eq!(tool_kind("MultiEdit").0, "edit");
        assert_eq!(tool_kind("Write").0, "write");
        assert_eq!(tool_kind("Bash").0, "bash");
        assert_eq!(tool_kind("Grep").0, "search");
        assert_eq!(tool_kind("WebFetch").0, "web");
        assert_eq!(tool_kind("Agent").0, "task");
        assert_eq!(tool_kind("TodoWrite").0, "todo");
        assert_eq!(tool_kind("ExitPlanMode").0, "plan");
        assert_eq!(tool_kind("AskUserQuestion").0, "question");
        assert_eq!(tool_kind("mcp__github__create_issue"), ("mcp", Some("github".into())));
        assert_eq!(tool_kind("Whatever").0, "other");
    }

    /// E10 = P25: the 2.1.330 tools that read "Used a tool" before (bugs-reported.md E10).
    #[test]
    fn tools_of_2_1_330_have_kinds_of_their_own() {
        for (name, kind) in [
            ("Workflow", "workflow"),
            ("Skill", "skill"),
            ("SendMessage", "message"),
            ("SendToProjectSession", "message"),
            ("ScheduleWakeup", "schedule"),
            ("CronCreate", "schedule"),
            ("CronDelete", "schedule"),
            ("CronList", "schedule"),
            ("RemoteTrigger", "schedule"),
            ("EnterWorktree", "worktree"),
            ("ExitWorktree", "worktree"),
            ("ListAgents", "agents"),
            ("PushNotification", "notify"),
            ("ReportFindings", "findings"),
            ("TaskCreate", "checklist"),
            ("TaskUpdate", "checklist"),
            ("TaskList", "checklist"),
            ("TaskGet", "checklist"),
            ("TaskStop", "bash"),
            ("DesignSync", "other"),
        ] {
            assert_eq!(tool_kind(name), (kind, None), "{name}");
        }
        // The provisional row of a streaming input carries the same kind (E3).
        let mut m = mapper();
        m.map(&json!({ "type": "stream_event", "event": { "type": "message_start", "message": { "id": "m1", "usage": {} } } }), Timestamp(1));
        let start = m.map(&json!({ "type": "stream_event", "event": { "type": "content_block_start", "index": 0, "content_block": { "type": "tool_use", "id": "s1", "name": "Skill", "input": {} } } }), Timestamp(2));
        assert_eq!(start.events[0].kind, EventKind::ToolInputProgress);
        assert_eq!(start.events[0].payload["kind"], "skill");
    }

    #[test]
    fn tools_subagents_and_todos_nest_by_parent_tool_use_id() {
        let mut m = mapper();
        let a = m.map(&json!({ "type": "assistant", "message": { "id": "m1", "content": [
            { "type": "tool_use", "id": "task_1", "name": "Agent", "input": { "subagent_type": "Explore", "description": "Find it", "prompt": "..." } }
        ] }, "parent_tool_use_id": null }), Timestamp(1));
        assert_eq!(kinds(&a), vec![EventKind::ToolCallStarted, EventKind::SubagentStarted]);
        assert_eq!(a.events[0].payload["kind"], "task");
        assert_eq!(
            a.events[1].payload,
            json!({ "toolUseId": "task_1", "agentType": "Explore", "description": "Find it" })
        );
        let p = m.map(&json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": "Find it" }] }, "parent_tool_use_id": "task_1" }), Timestamp(2));
        assert_eq!(kinds(&p), vec![EventKind::Other("subagentPrompt".into())]);
        let c = m.map(
            &json!({ "type": "assistant", "message": { "id": "m2", "content": [
            { "type": "tool_use", "id": "r1", "name": "Read", "input": { "file_path": "C:\\p\\a.rs" } }
        ] }, "parent_tool_use_id": "task_1" }),
            Timestamp(3),
        );
        assert_eq!(c.events[0].payload["parentToolUseId"], "task_1");
        assert!(!c.signals.contains(&Signal::Activity), "subagent output is not main-turn activity");
        let r = m.map(&json!({ "type": "user", "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": "r1", "content": [{ "type": "text", "text": "fn main() {}" }, { "type": "image", "source": {} }] }
        ] }, "parent_tool_use_id": "task_1" }), Timestamp(13));
        assert_eq!(kinds(&r), vec![EventKind::ToolCallFinished]);
        assert_eq!(
            r.events[0].payload["result"],
            json!({ "text": "fn main() {}", "truncated": false, "bytes": 12, "images": 1 })
        );
        assert_eq!(r.events[0].payload["durationMs"], 10);
        let done = m.map(
            &json!({ "type": "user", "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": "task_1", "content": "found" }
        ] }, "parent_tool_use_id": null }),
            Timestamp(20),
        );
        assert_eq!(kinds(&done), vec![EventKind::SubagentStopped, EventKind::ToolCallFinished]);
        let t = m.map(&json!({ "type": "assistant", "message": { "id": "m3", "content": [
            { "type": "tool_use", "id": "t1", "name": "TodoWrite", "input": { "todos": [{ "content": "A", "activeForm": "Doing A", "status": "in_progress", "id": "x" }] } }
        ] }, "parent_tool_use_id": null }), Timestamp(21));
        assert_eq!(kinds(&t), vec![EventKind::ToolCallStarted, EventKind::TaskListChanged]);
        assert_eq!(
            t.events[1].payload["todos"],
            json!([{ "content": "A", "activeForm": "Doing A", "status": "in_progress" }])
        );
        let f = m.map(&json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": "denied", "is_error": true }] } }), Timestamp(22));
        assert_eq!(f.events[0].kind, EventKind::ToolCallFailed);
        assert_eq!(f.events[0].payload["error"], "denied");
    }
}
