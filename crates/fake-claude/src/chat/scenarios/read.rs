//! `read`: a Read of the project README (no approval, unless an ask rule of `--settings`
//! matches it).

use serde_json::{Value, json};

use crate::chat::control::Decision;
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn read_file(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let path = self.s.cwd.join("README.md").to_string_lossy().into_owned();
        let input = json!({ "file_path": path });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Read", "input": input })],
            "tool_use",
            1,
        )?;
        if let Decision::Deny(message) = self.read_ask(&input, &path, &id, None)? {
            acc.denials.push(json!({ "tool_name": "Read", "tool_use_id": id, "tool_input": input }));
            self.tool_result(&id, json!(message.clone()), true, None, Value::Null);
            notes.push(format!("The Read was denied: {message}"));
            return Ok(());
        }
        self.tool_started(&id, "Read");
        self.pause(self.delay)?;
        self.tool_result(&id, json!("1\t# Fake project\n"), false, None, json!({ "type": "text" }));
        notes.push("The README says it is a fake project.".into());
        Ok(())
    }

    /// The permission of a Read of `path`: asked only when an ask rule matches; from a
    /// subagent with its `agent_id`.
    pub(super) fn read_ask(
        &mut self,
        input: &Value,
        path: &str,
        tool_use_id: &str,
        agent_id: Option<&str>,
    ) -> Result<Decision, Stop> {
        let Some(mut ask) = self.rule_ask("Read", path) else {
            return Ok(Decision::Allow { input: input.clone(), permissions: vec![] });
        };
        let name = std::path::Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned());
        // shape: PY `ToolPermissionContext` gives "Claude wants to read foo.txt" and "Read file".
        ask.title = Some(format!("Claude wants to read {}", name.as_deref().unwrap_or(path)));
        ask.display_name = Some("Read file".into());
        ask.agent_id = agent_id.map(str::to_string);
        self.permission("Read", input, json!([]), tool_use_id, ask)
    }
}
