//! `outside`: a Read of a file in a folder beside the project (`<cwd>\..\outside-notes`),
//! which asks as the real CLI does for a path outside the working folders (V1, b2-resume:21):
//! `workingDir`, the path as its description and one suggestion, a session read rule for the
//! folder. No `addDirectories` and no `blocked_path`; those come on a Bash card
//! (`touchbeside`, `bash.rs`).

use std::path::PathBuf;

use serde_json::{Value, json};

use crate::chat::control::{Ask, Decision};
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    /// The folder beside the project that `outside` reads from and `touchbeside` writes to.
    pub(super) fn beside_dir(&self) -> PathBuf {
        self.s.cwd.parent().map_or_else(|| self.s.cwd.join(".."), PathBuf::from).join("outside-notes")
    }

    pub(super) fn read_outside(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let dir = self.beside_dir().to_string_lossy().into_owned();
        let path = format!("{dir}\\notes.md");
        let input = json!({ "file_path": path });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Read", "input": input })],
            "tool_use",
            1,
        )?;
        // The rule content uses the CLI's `//c/...` form for the drive.
        let rule = format!("//{}/**", dir.replacen(':', "", 1).replace('\\', "/").to_lowercase());
        let suggestions = json!([
            { "type": "addRules", "rules": [{ "toolName": "Read", "ruleContent": rule }], "behavior": "allow", "destination": "session" }
        ]);
        let ask = Ask {
            decision_reason: Some("Path is outside allowed working directories".into()),
            decision_reason_type: Some("workingDir"),
            description: Some(path.clone()),
            ..Ask::default()
        };
        match self.permission("Read", &input, suggestions, &id, ask)? {
            Decision::Allow { .. } => {
                self.tool_started(&id, "Read");
                self.pause(self.delay)?;
                self.tool_result(&id, json!("1\t# Notes\n"), false, None, json!({ "type": "text" }));
                notes.push("The notes beside the project were read.".into());
            }
            Decision::Deny(message) => {
                acc.denials.push(json!({ "tool_name": "Read", "tool_use_id": id, "tool_input": input }));
                self.tool_result(&id, json!(message.clone()), true, None, Value::Null);
                notes.push(format!("The Read outside the project was denied: {message}"));
            }
        }
        Ok(())
    }
}
