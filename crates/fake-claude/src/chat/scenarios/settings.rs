//! `FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT`: after the process's first `system/init`, a
//! `system/informational` with `tag: "settings_not_in_effect"` (extensions.md G13). `flag`
//! names the `--settings` file (its path only); `user` names the user settings file of
//! `CLAUDE_CONFIG_DIR`, which a host must not treat as its own.

use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::json;

use crate::chat::{Chat, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "flag|user", "none", "structured mode: after the first init, settings_not_in_effect naming the --settings file (flag) or the user settings (user)"),
];

/// Sent once per process.
static SENT: AtomicBool = AtomicBool::new(false);

/// The `--settings` value of this process's command line (a file, or inline JSON).
fn settings_arg() -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    args.iter().enumerate().find_map(|(i, a)| match a.strip_prefix("--settings=") {
        Some(v) => Some(v.to_string()),
        None if a == "--settings" => args.get(i + 1).cloned(),
        None => None,
    })
}

impl Chat {
    /// The notice, once, when the knob asks for it.
    // shape: the text is undocumented (extensions.md §8 item 12); the fake names the file
    // by its path, as the CLI's settings errors do.
    pub(in crate::chat) fn settings_not_in_effect(&mut self) {
        let which = std::env::var("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT").ok();
        let path = match which.as_deref().map(str::trim) {
            None | Some("") => return,
            Some("flag") => match settings_arg() {
                Some(p) => p,
                None => return,
            },
            Some("user") => self.s.config_dir.join("settings.json").display().to_string(),
            Some(other) => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "value": other }));
                return;
            }
        };
        if SENT.swap(true, Ordering::AcqRel) {
            return;
        }
        log("settings_not_in_effect", json!({ "which": which }));
        emit(&json!({
            "type": "system", "subtype": "informational", "level": "warning", "tag": "settings_not_in_effect",
            "content": format!("Settings in {path} are not in effect: the file is not valid settings JSON."),
            "uuid": self.s.uuid(), "session_id": self.s.session_id
        }));
    }
}
