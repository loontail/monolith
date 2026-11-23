//! `read`: a Read of the project README (no approval).

use serde_json::json;

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

impl Chat {
    pub(super) fn read_file(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input = json!({ "file_path": self.s.cwd.join("README.md").to_string_lossy() });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Read", "input": input })],
            "tool_use",
            1,
        )?;
        self.pause(self.delay)?;
        self.tool_result(&id, json!("1\t# Fake project\n"), false, None, json!({ "type": "text" }));
        notes.push("The README says it is a fake project.".into());
        Ok(())
    }
}
