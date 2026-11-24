//! What Claude Code denies without asking, and the notice auto mode shows (W2-05):
//!
//! - `autodeny`: auto mode's classifier denies a Bash call (`decision_reason_type:
//!   "classifier"`);
//! - `ruledeny`: a deny rule denies a Read of `.env` (`decision_reason_type: "rule"`);
//! - `classifier`: auto mode's classifier-charges notice, which stream-json sends as a
//!   `system` warning (`docs:auto-mode-classifier-billing`).
//!
//! shape: `system/permission_denied {tool_name, tool_use_id, agent_id?,
//! decision_reason_type?, decision_reason?, message}` (TS:2297-2317) comes after the
//! `tool_use` block and before its `is_error` tool result, and the call is listed in the
//! result's `permission_denials`. The texts are the fake's. The real CLI's classifier denies
//! only in auto mode; the fake denies in any mode, so a test needs no mode change. The
//! notice's subtype is a guess: the docs say "a `system` warning message", so the fake sends
//! `system/informational` with `level: "warning"` and the documented text.

use serde_json::json;

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop, emit};

/// The classifier-charges notice as the docs quote it.
pub(super) const CLASSIFIER_NOTICE: &str = "We're changing auto mode to no longer charge for classifier requests in Claude Code. However, this session isn't eligible.";

impl Chat {
    /// `autodeny`: a Bash call that auto mode's classifier denies.
    pub(super) fn auto_deny(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let input = json!({ "command": "rm -rf ../build", "description": "Remove the old build" });
        let message = "Permission to use Bash has been denied by auto mode: the command deletes files outside the working directory.";
        self.denied_call(
            acc,
            "Bash",
            input,
            "classifier",
            "The command deletes files outside the working directory",
            message,
        )?;
        notes.push("Auto mode did not let me remove the build folder.".into());
        Ok(())
    }

    /// `ruledeny`: a Read of `.env` that a deny rule denies.
    pub(super) fn rule_deny(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let path = self.s.cwd.join(".env").to_string_lossy().into_owned();
        let input = json!({ "file_path": path });
        let message = "Permission to use Read has been denied because a deny rule matches.";
        self.denied_call(acc, "Read", input, "rule", "Read(./.env) is in the deny rules (projectSettings)", message)?;
        notes.push("A rule keeps me from reading `.env`.".into());
        Ok(())
    }

    /// One call the CLI denies on its own: the `tool_use`, the denial, the failed result.
    fn denied_call(
        &mut self,
        acc: &mut Acc,
        tool: &str,
        input: serde_json::Value,
        reason_type: &str,
        reason: &str,
        message: &str,
    ) -> Result<(), Stop> {
        let id = self.tool_id();
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": tool, "input": input })],
            "tool_use",
            1,
        )?;
        emit(&json!({
            "type": "system", "subtype": "permission_denied", "tool_name": tool, "tool_use_id": id,
            "decision_reason_type": reason_type, "decision_reason": reason, "message": message,
            "uuid": self.s.uuid(), "session_id": self.s.session_id
        }));
        acc.denials.push(json!({ "tool_name": tool, "tool_use_id": id, "tool_input": input }));
        self.tool_result(&id, json!(message), true, None, serde_json::Value::Null);
        Ok(())
    }

    /// `classifier`: the notice that this session's classifier requests are charged.
    pub(super) fn classifier_notice(&mut self) {
        emit(&json!({
            "type": "system", "subtype": "informational", "level": "warning", "content": CLASSIFIER_NOTICE,
            "uuid": self.s.uuid(), "session_id": self.s.session_id
        }));
    }
}
