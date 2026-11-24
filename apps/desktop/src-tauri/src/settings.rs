//! The settings the UI may read and write. Only whitelisted keys exist; each value is
//! checked here before anything reaches the store.

use dardanus_core::ProfileId;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
pub enum SettingKey {
    /// "dark" (the default, shown as Black), "light" or "system".
    #[serde(rename = "ui.theme")]
    UiTheme,
    /// The profile new chats start with (an identity choice, never a capacity switch):
    /// a valid profile id.
    #[serde(rename = "ui.defaultProfile")]
    UiDefaultProfile,
    /// "Show thinking summaries" (E1): `true` (the default) or `false`. Chats pass
    /// `--thinking-display summarized` while it is on, once the flag is verified for the
    /// CLI (`dardanus_adapter_claude::adapter::THINKING_DISPLAY_FLAG_VERIFIED`).
    #[serde(rename = "chat.thinkingSummaries")]
    ChatThinkingSummaries,
    /// "Show cost estimates" (W3-05, ux-audit P2-3): `false` (the default) or `true`. The
    /// turn footer shows the API-equivalent estimate, with its label, only while it is on.
    #[serde(rename = "chat.showCostEstimate")]
    ChatShowCostEstimate,
    /// The shell a new terminal starts (W3-15): "auto" (the default: PowerShell 7, then
    /// Windows PowerShell, then Command Prompt) or a shell kind ("pwsh", "cmd", ...).
    #[serde(rename = "terminal.defaultShell")]
    TerminalDefaultShell,
}

/// The "Show thinking summaries" setting as stored (unset or invalid: on).
pub fn thinking_summaries(store: &crate::store::StoreHandle) -> bool {
    store
        .setting_get(SettingKey::ChatThinkingSummaries.as_str())
        .ok()
        .flatten()
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

impl SettingKey {
    pub fn as_str(self) -> &'static str {
        match self {
            SettingKey::UiTheme => "ui.theme",
            SettingKey::UiDefaultProfile => "ui.defaultProfile",
            SettingKey::ChatThinkingSummaries => "chat.thinkingSummaries",
            SettingKey::ChatShowCostEstimate => "chat.showCostEstimate",
            SettingKey::TerminalDefaultShell => "terminal.defaultShell",
        }
    }

    /// Accepts only the values the key allows.
    pub fn validate(self, value: &Value) -> Result<(), String> {
        match self {
            SettingKey::UiTheme => {
                let allowed = ["dark", "light", "system"];
                match value.as_str() {
                    Some(s) if allowed.contains(&s) => Ok(()),
                    _ => Err(format!("expected one of: {}", allowed.join(", "))),
                }
            }
            SettingKey::UiDefaultProfile => match value.as_str() {
                Some(s) if ProfileId::new(s).is_valid() => Ok(()),
                _ => Err("expected a profile id".to_string()),
            },
            SettingKey::ChatThinkingSummaries | SettingKey::ChatShowCostEstimate => match value {
                Value::Bool(_) => Ok(()),
                _ => Err("expected true or false".to_string()),
            },
            SettingKey::TerminalDefaultShell => {
                let is_kind = serde_json::from_value::<crate::shells::ShellKind>(value.clone()).is_ok();
                if is_kind || value.as_str() == Some("auto") {
                    Ok(())
                } else {
                    Err("expected \"auto\" or a shell kind".to_string())
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_serialize_as_dotted_names() {
        assert_eq!(serde_json::to_string(&SettingKey::UiTheme).unwrap(), "\"ui.theme\"");
        let key: SettingKey = serde_json::from_str("\"ui.theme\"").unwrap();
        assert_eq!(key, SettingKey::UiTheme);
        assert_eq!(key.as_str(), "ui.theme");
        let key: SettingKey = serde_json::from_str("\"ui.defaultProfile\"").unwrap();
        assert_eq!(key.as_str(), "ui.defaultProfile");
        assert!(serde_json::from_str::<SettingKey>("\"ui.other\"").is_err());
        // The UI is English only (docs/design/ui-v2.md R12): the language key is gone.
        assert!(serde_json::from_str::<SettingKey>("\"ui.language\"").is_err());
    }

    #[test]
    fn values_are_whitelisted() {
        assert!(SettingKey::UiTheme.validate(&Value::from("light")).is_ok());
        assert!(SettingKey::UiTheme.validate(&Value::from("neon")).is_err());
        assert!(SettingKey::UiTheme.validate(&Value::from(1)).is_err());
        assert!(SettingKey::UiTheme.validate(&Value::from("Dark")).is_err());
        assert!(SettingKey::UiTheme.validate(&Value::Null).is_err());
        assert!(SettingKey::UiDefaultProfile.validate(&Value::from("work1234")).is_ok());
        assert!(SettingKey::UiDefaultProfile.validate(&Value::from("default")).is_ok());
        assert!(SettingKey::UiDefaultProfile.validate(&Value::from("../x")).is_err());
        assert!(SettingKey::UiDefaultProfile.validate(&Value::from("")).is_err());
        assert!(SettingKey::UiDefaultProfile.validate(&Value::Null).is_err());
        let thinking = SettingKey::ChatThinkingSummaries;
        assert_eq!(serde_json::to_string(&thinking).unwrap(), "\"chat.thinkingSummaries\"");
        assert_eq!(thinking.as_str(), "chat.thinkingSummaries");
        assert!(thinking.validate(&Value::Bool(false)).is_ok());
        for bad in [Value::from("true"), Value::from(1), Value::Null] {
            assert!(thinking.validate(&bad).is_err(), "{bad}");
        }
        let cost = SettingKey::ChatShowCostEstimate;
        assert_eq!(serde_json::to_string(&cost).unwrap(), "\"chat.showCostEstimate\"");
        assert_eq!(cost.as_str(), "chat.showCostEstimate");
        assert!(cost.validate(&Value::Bool(true)).is_ok());
        assert!(cost.validate(&Value::from("yes")).is_err());
        let shell = SettingKey::TerminalDefaultShell;
        assert_eq!(serde_json::to_string(&shell).unwrap(), "\"terminal.defaultShell\"");
        for good in ["auto", "pwsh", "windowsPowerShell", "cmd", "gitBash", "wsl"] {
            assert!(shell.validate(&Value::from(good)).is_ok(), "{good}");
        }
        for bad in [Value::from("bash"), Value::from(r"C:\x\evil.exe"), Value::from(1), Value::Null] {
            assert!(shell.validate(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn thinking_summaries_default_to_on() {
        let store = crate::store::StoreHandle::memory(false);
        assert!(thinking_summaries(&store));
        store.setting_set("chat.thinkingSummaries", &Value::Bool(false)).unwrap();
        assert!(!thinking_summaries(&store));
        store.setting_set("chat.thinkingSummaries", &Value::from("nope")).unwrap();
        assert!(thinking_summaries(&store), "an invalid value reads as the default");
    }
}
