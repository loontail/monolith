//! Hook runs as the stream reports them, without a hook: `hookrun` (a few runs, one per
//! outcome, and a parallel pair), `hookflood` (200 successful runs at once) and `hookfails`
//! (1,200 failed runs at once). Only with `--include-hook-events`, like the CLI. What the
//! hooks "printed" holds [`OUTPUT`], so a test can look for it where it must not be.
// shape: `hook_id`, `hook_name`, `hook_event`, `stdout`, `stderr`, `output`, `exit_code` and
// `outcome` (agent-sdk__typescript.md); the order of parallel frames is spike S1's.

use std::time::Duration;

use serde_json::json;

use crate::chat::{Chat, Stop, emit};
use crate::hook_frames::Run;
use crate::log::log;

/// What every run of the scenarios prints.
const OUTPUT: &str = "fake-hook-output";
/// The runs of `hookflood` and `hookfails`.
const FLOOD: usize = 200;
const FAILS: usize = 1200;

impl Chat {
    /// Whether hook runs are reported; the log says when they are not.
    fn reports_hooks(&self) -> bool {
        if !self.hook_events {
            log("hook_frames_off", json!({}));
        }
        self.hook_events
    }

    fn hook_start(&mut self, id: &str, name: &str) {
        let uuid = self.s.uuid();
        emit(&Run { id, event: event_of(name), name, session: &self.s.session_id }.started(uuid));
    }

    fn hook_end(&mut self, id: &str, name: &str, outcome: &str, exit_code: Option<i32>, stderr: &str) {
        let uuid = self.s.uuid();
        let run = Run { id, event: event_of(name), name, session: &self.s.session_id };
        emit(&run.response(uuid, outcome, exit_code, &format!("{OUTPUT} stdout\n"), stderr));
    }

    /// `hookrun`: a run that works and takes a moment, one that blocks the call (exit 2), one
    /// that fails without a word on stderr, one that is cancelled, and two parallel ones that
    /// end in the other order.
    pub(super) fn hook_runs(&mut self) -> Result<(), Stop> {
        if !self.reports_hooks() {
            return Ok(());
        }
        self.hook_start("hook-ok", "PreToolUse:Write");
        self.pause(Duration::from_millis(60))?;
        self.hook_end("hook-ok", "PreToolUse:Write", "success", Some(0), "");

        // Assembled here: the sources hold nothing that looks like a credential.
        let token = format!("ghp_{}", "a1B2c3D4e5F6".repeat(3));
        let why = format!(
            "\u{1b}[31mcheck-path: C:\\work is outside the project, GITHUB_TOKEN={token}\u{1b}[0m\n{OUTPUT} stderr\n"
        );
        self.hook_start("hook-block", "PreToolUse:Bash");
        self.hook_end("hook-block", "PreToolUse:Bash", "error", Some(2), &why);

        self.hook_start("hook-fail", "PostToolUse:Write");
        self.hook_end("hook-fail", "PostToolUse:Write", "error", Some(1), "");

        self.hook_start("hook-cancel", "UserPromptSubmit");
        self.hook_end("hook-cancel", "UserPromptSubmit", "cancelled", None, "");

        self.hook_start("hook-a", "PostToolUse:Edit");
        self.hook_start("hook-b", "PostToolUse:Edit");
        self.hook_end("hook-b", "PostToolUse:Edit", "success", Some(0), "");
        self.hook_end("hook-a", "PostToolUse:Edit", "success", Some(0), "");
        Ok(())
    }

    /// `hookflood`, `hookfails`: many runs at once.
    pub(super) fn hook_flood(&mut self, fails: bool) {
        if !self.reports_hooks() {
            return;
        }
        let (kind, count, outcome, code) =
            if fails { ("fail", FAILS, "error", 1) } else { ("flood", FLOOD, "success", 0) };
        for n in 0..count {
            let id = format!("{kind}-{n}");
            self.hook_start(&id, "PostToolUse:Read");
            self.hook_end(&id, "PostToolUse:Read", outcome, Some(code), &format!("{OUTPUT} stderr {n}\n"));
        }
    }
}

fn event_of(name: &str) -> &str {
    name.split(':').next().unwrap_or(name)
}
