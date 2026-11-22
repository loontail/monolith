//! The settings the UI may read and write. Only whitelisted keys exist; each has a fixed
//! set of values, checked here before anything reaches the store.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
pub enum SettingKey {
    /// "dark" (the default), "light" or "system".
    #[serde(rename = "ui.theme")]
    UiTheme,
}

impl SettingKey {
    pub fn as_str(self) -> &'static str {
        match self {
            SettingKey::UiTheme => "ui.theme",
        }
    }

    fn allowed(self) -> &'static [&'static str] {
        match self {
            SettingKey::UiTheme => &["dark", "light", "system"],
        }
    }

    /// Accepts only one of the key's allowed strings.
    pub fn validate(self, value: &Value) -> Result<(), String> {
        let allowed = self.allowed();
        match value.as_str() {
            Some(s) if allowed.contains(&s) => Ok(()),
            _ => Err(format!("expected one of: {}", allowed.join(", "))),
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
    }
}
