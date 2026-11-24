//! `FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT`: after the process's first `system/init`, a
//! `system/informational` with `tag: "settings_not_in_effect"` (extensions.md G13). `flag`
//! names the `--settings` file (its path only); `user` names the user settings file of
//! `CLAUDE_CONFIG_DIR`, which a host must not treat as its own; `key:<name>` names the
//! `--settings` file as `flag` does, but only when its JSON has the top-level key `<name>`
//! (a CLI that rejects that key, W3-02b). The fake still applies the file.

use std::sync::atomic::{AtomicBool, Ordering};

use serde_json::json;

use crate::chat::{Chat, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "flag|user|key:<name>", "none", "structured mode: after the first init, settings_not_in_effect naming the --settings file (flag), the user settings (user), or the --settings file only when its JSON has the top-level key <name> (key:<name>)"),
];

/// Sent once per process.
static SENT: AtomicBool = AtomicBool::new(false);

/// What the knob asks for.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Which {
    Flag,
    User,
    /// The `--settings` file, when it has this top-level key.
    Key(String),
}

/// The knob's value; unset or empty gives none, an unknown value (or `key:` without a
/// name) none and a `knob_ignored` line.
fn which(v: Option<&str>) -> Option<Which> {
    match v.map(str::trim) {
        None | Some("") => None,
        Some("flag") => Some(Which::Flag),
        Some("user") => Some(Which::User),
        Some(other) => match other.strip_prefix("key:").map(str::trim) {
            Some(key) if !key.is_empty() => Some(Which::Key(key.to_string())),
            _ => {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "value": other }));
                None
            }
        },
    }
}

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
        let raw = std::env::var("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT").ok();
        let path = match which(raw.as_deref()) {
            None => return,
            Some(Which::Flag) => match settings_arg() {
                Some(p) => p,
                None => return,
            },
            Some(Which::Key(key)) => match settings_arg() {
                Some(p) if self.s.settings.contains_key(&key) => p,
                _ => return,
            },
            Some(Which::User) => self.s.config_dir.join("settings.json").display().to_string(),
        };
        if SENT.swap(true, Ordering::AcqRel) {
            return;
        }
        log("settings_not_in_effect", json!({ "which": raw }));
        emit(&json!({
            "type": "system", "subtype": "informational", "level": "warning", "tag": "settings_not_in_effect",
            "content": format!("Settings in {path} are not in effect: the file is not valid settings JSON."),
            "uuid": self.s.uuid(), "session_id": self.s.session_id
        }));
    }
}

#[cfg(test)]
mod tests {
    use super::{Which, which};

    #[test]
    fn knob_values_parse() {
        assert_eq!(which(None), None);
        assert_eq!(which(Some(" ")), None);
        assert_eq!(which(Some("flag")), Some(Which::Flag));
        assert_eq!(which(Some(" user ")), Some(Which::User));
        assert_eq!(which(Some("key:enabledPlugins")), Some(Which::Key("enabledPlugins".into())));
        assert_eq!(which(Some("key: skillOverrides ")), Some(Which::Key("skillOverrides".into())));
        assert_eq!(which(Some("key:")), None);
        assert_eq!(which(Some("project")), None);
    }
}
