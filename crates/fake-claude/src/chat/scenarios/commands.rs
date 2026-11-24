//! Built-in commands typed as a message (W3-08; the chat menu sends them as the user's
//! visible message): `/compact [focus]` (compaction without a model call), `/recap` (a
//! one-line summary of the session) and `/goal [condition | clear]` (a session goal that
//! stays until `/goal clear`, an alias, or `/clear`; the fake runs no evaluator). Each is
//! logged as `slash_command` with its name and arguments.

use std::time::Instant;

use serde_json::json;

use crate::chat::turn::Acc;
use crate::chat::{Chat, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(in crate::chat) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_COMPACT", "ok|failed", "ok", "structured mode: `/compact` ends with a compact_boundary (ok) or with compact_result failed (failed)"),
];

/// The aliases of `/goal clear` (the CLI's docs: goal.md).
const GOAL_CLEAR: &[&str] = &["clear", "stop", "off", "reset", "none", "cancel"];
/// The longest goal condition the CLI takes.
const MAX_GOAL_CHARS: usize = 4000;

/// The arguments of `/<name>` when `prompt` is that command (`/name`, or `/name ` and
/// arguments), trimmed.
pub(in crate::chat) fn command<'a>(prompt: &'a str, name: &str) -> Option<&'a str> {
    let rest = prompt.trim().strip_prefix('/')?.strip_prefix(name)?;
    if rest.is_empty() || rest.starts_with(char::is_whitespace) { Some(rest.trim()) } else { None }
}

impl Chat {
    /// `/compact [focus]`: `system/status compacting`, then the `compact_boundary` (trigger
    /// `manual`, the tokens before), `status: null`, and the command's result (no model
    /// call). `FAKE_CLAUDE_COMPACT=failed`: `status: null` with `compact_result: "failed"`.
    // shape: protocol.md §1.4 (`system/status`, `system/compact_boundary {compact_metadata:
    // {trigger, pre_tokens}}`, P26's `compact_result` / `compact_error`); the timing is the fake's.
    pub(in crate::chat) fn compact(&mut self, focus: &str, acc: &Acc, started: Instant) {
        log("slash_command", json!({ "command": "compact", "args": focus }));
        let failed = std::env::var("FAKE_CLAUDE_COMPACT").is_ok_and(|v| v.trim() == "failed");
        let session = self.s.session_id.clone();
        emit(
            &json!({ "type": "system", "subtype": "status", "status": "compacting", "uuid": self.s.uuid(), "session_id": session }),
        );
        // Compaction takes a moment; an interrupt or the end of input meanwhile is ignored.
        let _ = self.pause(self.delay * 20);
        if failed {
            emit(&json!({
                "type": "system", "subtype": "status", "status": null, "compact_result": "failed",
                "compact_error": "Not enough messages to compact.", "uuid": self.s.uuid(), "session_id": session
            }));
        } else {
            let pre_tokens: u64 = self.input_total().max(self.conversation).max(1);
            // The summary replaces the conversation (W3-05's context report reads it).
            self.conversation /= 10;
            emit(&json!({
                "type": "system", "subtype": "compact_boundary",
                "compact_metadata": { "trigger": "manual", "pre_tokens": pre_tokens },
                "uuid": self.s.uuid(), "session_id": session
            }));
            emit(
                &json!({ "type": "system", "subtype": "status", "status": null, "uuid": self.s.uuid(), "session_id": session }),
            );
        }
        self.in_turn = false;
        let r = self.result(acc, "success", false, "", vec![], started, "completed");
        emit(&r);
        self.end_command_turn();
    }

    /// `/recap` and `/goal`: the reply text of the command (its turn makes one model call
    /// with it), or `None` for any other prompt.
    pub(in crate::chat) fn command_reply(&mut self, prompt: &str) -> Option<String> {
        if let Some(args) = command(prompt, "recap") {
            log("slash_command", json!({ "command": "recap", "args": args }));
            let asked = self.prompts.iter().rev().nth(1).map(String::as_str).unwrap_or("nothing yet");
            let asked: String = asked.chars().take(80).collect();
            return Some(format!(
                "Recap: {} messages in this session; the last one before this asked about “{}”.",
                self.prompts.len().saturating_sub(1),
                asked.trim()
            ));
        }
        let args = command(prompt, "goal")?;
        log("slash_command", json!({ "command": "goal", "args": args }));
        let text = if args.is_empty() {
            match &self.goal {
                Some(goal) => format!("Goal active: {goal}"),
                None => "No goal set".to_string(),
            }
        } else if GOAL_CLEAR.contains(&args.to_ascii_lowercase().as_str()) {
            match self.goal.take() {
                Some(goal) => format!("Goal cleared: {goal}"),
                None => "No goal set".to_string(),
            }
        } else {
            let goal: String = args.chars().take(MAX_GOAL_CHARS).collect();
            self.goal = Some(goal.clone());
            format!(
                "Goal set: {goal}\nWorking toward it. (fake-claude runs no evaluator: the goal stays until /goal clear or /clear.)"
            )
        };
        Some(text)
    }

    /// After a command's own result: nothing is answered any more.
    fn end_command_turn(&mut self) {
        self.answering = None;
        (self.echo_stream, self.echo_assistant) = (false, false);
        if self.queue.is_empty() {
            self.session_state("idle");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::command;

    #[test]
    fn commands_match_by_name_and_keep_their_arguments() {
        assert_eq!(command("/compact", "compact"), Some(""));
        assert_eq!(command("  /compact keep the API notes  ", "compact"), Some("keep the API notes"));
        assert_eq!(command("/compactly", "compact"), None);
        assert_eq!(command("compact", "compact"), None);
        assert_eq!(command("/goal all tests pass", "goal"), Some("all tests pass"));
        assert_eq!(command("/recap", "goal"), None);
    }
}
