//! `vanish`: the CLI asks for a Bash approval (`can_use_tool`) and then exits, leaving the
//! card open on the host's side. A short-lived helper it started keeps stdout open for a
//! moment (as a background helper of the real CLI may), so the host sees the end late,
//! but no process reads stdin any more: an answer cannot be written (BT-16).

use std::process::{Command, Stdio};

use serde_json::json;

use crate::chat::control::{Ask, can_use_tool};
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop, emit};
use crate::log::log;

/// How long the helper holds stdout after the fake exited (beyond the host's 2 s drain).
const LINGER_MS: &str = "2500";

impl Chat {
    pub(super) fn vanish(&mut self, acc: &mut Acc) -> Result<(), Stop> {
        let id = self.tool_id();
        let input = json!({ "command": "echo gone", "description": "Print a test line" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input })],
            "tool_use",
            1,
        )?;
        linger();
        let ask = Ask { decision_reason: Some("This command requires approval".into()), ..Ask::default() };
        let request_id = format!("perm-{}", self.s.uuid());
        emit(&can_use_tool(&request_id, "Bash", &input, &json!([]), &id, &ask, self.legacy.permission));
        log("vanish", json!({}));
        std::process::exit(0);
    }
}

/// Starts `fake-claude --fake-linger` with this process's stdout and without its stdin. On
/// Unix nothing more is needed: the helper's stdin is /dev/null and every other descriptor of
/// this process is close-on-exec, so it cannot hold the stdin pipe.
fn linger() {
    #[cfg(windows)]
    // SAFETY: this process's own standard input handle; only its inherit flag changes, so
    // the helper (which inherits every inheritable handle) does not hold the pipe.
    unsafe {
        use windows::Win32::Foundation::{HANDLE_FLAG_INHERIT, HANDLE_FLAGS, SetHandleInformation};
        use windows::Win32::System::Console::{GetStdHandle, STD_INPUT_HANDLE};
        if let Ok(h) = GetStdHandle(STD_INPUT_HANDLE) {
            let _ = SetHandleInformation(h, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0));
        }
    }
    if let Ok(me) = std::env::current_exe() {
        let _ = Command::new(me)
            .args(["--fake-linger", LINGER_MS])
            .stdin(Stdio::null())
            .stdout(Stdio::inherit())
            .stderr(Stdio::null())
            .spawn();
    }
}
