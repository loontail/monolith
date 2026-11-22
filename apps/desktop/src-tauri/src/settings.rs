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
}

impl SettingKey {
    pub fn as_str(self) -> &'static str {
        match self {
            SettingKey::UiTheme => "ui.theme",
            SettingKey::UiDefaultProfile => "ui.defaultProfile",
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
    }
}
