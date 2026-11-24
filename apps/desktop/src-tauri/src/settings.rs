//! The settings the UI may read and write. Only whitelisted keys exist; each value is
//! checked here before anything reaches the store.

use monolith_core::ProfileId;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
pub enum SettingKey {
    /// "dark" (the default, shown as Black), "light" (shown as Fog) or "system".
    #[serde(rename = "ui.theme")]
    UiTheme,
    /// "small", "normal" (the default) or "large": Settings, Appearance, Size.
    #[serde(rename = "ui.textSize")]
    UiTextSize,
    /// The code font by id: "geistMono" (the default), "cascadiaMono", "cascadiaCode",
    /// "jetBrainsMono", "firaCode" or "consolas". Never a family name from outside.
    #[serde(rename = "ui.codeFont")]
    UiCodeFont,
    /// The profile new chats start with (an identity choice, never a capacity switch):
    /// a valid profile id.
    #[serde(rename = "ui.defaultProfile")]
    UiDefaultProfile,
    /// "Show thinking summaries" (E1): `true` (the default) or `false`. Chats pass
    /// `--thinking-display summarized` while it is on, once the flag is verified for the
    /// CLI (`monolith_adapter_claude::adapter::THINKING_DISPLAY_FLAG_VERIFIED`).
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
    /// The editor's per-language code-intelligence settings (W4-10, Settings › Language
    /// servers): `{ "<language>": { "enabled": bool, "formatOnSave": bool } }`. A language
    /// missing from the object is enabled, without format on save.
    #[serde(rename = "editor.languages")]
    EditorLanguages,
    /// "When a chat needs you" (W3-11, Settings › Notifications): `true` (the default) or
    /// `false`. A Windows notification when a card opens while the window is not focused.
    #[serde(rename = "notifications.needsYou")]
    NotificationsNeedsYou,
    /// "When a chat finishes" (W3-11): `true` (the default) or `false`. A Windows
    /// notification when a turn ends with no background task left, while the window is
    /// not focused.
    #[serde(rename = "notifications.finished")]
    NotificationsFinished,
    /// "Count on the taskbar button" (W3-11): `true` (the default) or `false`. The number of
    /// cards that wait for the user, as an overlay on the taskbar button.
    #[serde(rename = "notifications.badge")]
    NotificationsBadge,
    /// The Claude Code version whose "updated: re-verify" note the user dismissed in the
    /// status bar (W3-11): a version string (`A-Z a-z 0-9 . _ -`, at most 100). The note
    /// shows once per version.
    #[serde(rename = "attention.cliVersionSeen")]
    AttentionCliVersionSeen,
}

const THEMES: [&str; 3] = ["dark", "light", "system"];
const TEXT_SIZES: [&str; 3] = ["small", "normal", "large"];
const CODE_FONTS: [&str; 6] = ["geistMono", "cascadiaMono", "cascadiaCode", "jetBrainsMono", "firaCode", "consolas"];

/// One of the words `allowed` lists, exactly as written.
fn one_of(value: &Value, allowed: &[&str]) -> Result<(), String> {
    match value.as_str() {
        Some(s) if allowed.contains(&s) => Ok(()),
        _ => Err(format!("expected one of: {}", allowed.join(", "))),
    }
}

/// A boolean setting as stored (unset or invalid: `default`).
pub fn flag(store: &crate::store::StoreHandle, key: SettingKey, default: bool) -> bool {
    store.setting_get(key.as_str()).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(default)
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
            SettingKey::UiTextSize => "ui.textSize",
            SettingKey::UiCodeFont => "ui.codeFont",
            SettingKey::UiDefaultProfile => "ui.defaultProfile",
            SettingKey::ChatThinkingSummaries => "chat.thinkingSummaries",
            SettingKey::ChatShowCostEstimate => "chat.showCostEstimate",
            SettingKey::TerminalDefaultShell => "terminal.defaultShell",
            SettingKey::EditorLanguages => "editor.languages",
            SettingKey::NotificationsNeedsYou => "notifications.needsYou",
            SettingKey::NotificationsFinished => "notifications.finished",
            SettingKey::NotificationsBadge => "notifications.badge",
            SettingKey::AttentionCliVersionSeen => "attention.cliVersionSeen",
        }
    }

    /// Accepts only the values the key allows.
    pub fn validate(self, value: &Value) -> Result<(), String> {
        match self {
            SettingKey::UiTheme => one_of(value, &THEMES),
            SettingKey::UiTextSize => one_of(value, &TEXT_SIZES),
            SettingKey::UiCodeFont => one_of(value, &CODE_FONTS),
            SettingKey::UiDefaultProfile => match value.as_str() {
                Some(s) if ProfileId::new(s).is_valid() => Ok(()),
                _ => Err("expected a profile id".to_string()),
            },
            SettingKey::ChatThinkingSummaries
            | SettingKey::ChatShowCostEstimate
            | SettingKey::NotificationsNeedsYou
            | SettingKey::NotificationsFinished
            | SettingKey::NotificationsBadge => match value {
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
            SettingKey::EditorLanguages => validate_languages(value),
            SettingKey::AttentionCliVersionSeen => match value.as_str() {
                Some(s)
                    if (1..=100).contains(&s.len())
                        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) =>
                {
                    Ok(())
                }
                _ => Err("expected a version".to_string()),
            },
        }
    }
}

/// `{ "<language>": { "enabled"?: bool, "formatOnSave"?: bool } }`, at most 64 languages
/// with catalog-style ids.
fn validate_languages(value: &Value) -> Result<(), String> {
    let map = value.as_object().ok_or("expected an object of languages")?;
    if map.len() > 64 {
        return Err("too many languages".to_string());
    }
    for (id, prefs) in map {
        let valid_id = !id.is_empty()
            && id.len() <= 32
            && id.starts_with(|c: char| c.is_ascii_lowercase())
            && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "+-_".contains(c));
        if !valid_id {
            return Err(format!("not a language id: {id:?}"));
        }
        let prefs = prefs.as_object().ok_or("expected { enabled, formatOnSave }")?;
        for (k, v) in prefs {
            if !matches!(k.as_str(), "enabled" | "formatOnSave") || !v.is_boolean() {
                return Err(format!("{id}: unexpected {k:?}"));
            }
        }
    }
    Ok(())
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
        let size = SettingKey::UiTextSize;
        assert_eq!(serde_json::to_string(&size).unwrap(), "\"ui.textSize\"");
        assert_eq!(size.as_str(), "ui.textSize");
        for good in ["small", "normal", "large"] {
            assert!(size.validate(&Value::from(good)).is_ok(), "{good}");
        }
        for bad in [Value::from("Large"), Value::from("11px"), Value::from(""), Value::Null, Value::from(12)] {
            assert!(size.validate(&bad).is_err(), "{bad}");
        }
        let font = SettingKey::UiCodeFont;
        assert_eq!(serde_json::to_string(&font).unwrap(), "\"ui.codeFont\"");
        assert_eq!(font.as_str(), "ui.codeFont");
        for good in ["geistMono", "cascadiaMono", "cascadiaCode", "jetBrainsMono", "firaCode", "consolas"] {
            assert!(font.validate(&Value::from(good)).is_ok(), "{good}");
        }
        for bad in [
            Value::from("Comic Sans"),
            Value::from("Geist Mono"),
            Value::from("x;} body{display:none"),
            Value::from(""),
            Value::Null,
            Value::from(0),
        ] {
            assert!(font.validate(&bad).is_err(), "{bad}");
        }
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
    fn editor_languages_take_only_known_booleans() {
        let key = SettingKey::EditorLanguages;
        assert_eq!(serde_json::to_string(&key).unwrap(), "\"editor.languages\"");
        assert_eq!(key.as_str(), "editor.languages");
        let good = serde_json::json!({ "rust": { "enabled": true, "formatOnSave": true }, "c++": {}, "python": { "enabled": false } });
        assert!(key.validate(&good).is_ok());
        for bad in [
            serde_json::json!([]),
            serde_json::json!({ "Rust": {} }),
            serde_json::json!({ "../x": {} }),
            serde_json::json!({ "rust": { "enabled": "yes" } }),
            serde_json::json!({ "rust": { "program": "x.exe" } }),
            serde_json::json!({ "rust": true }),
        ] {
            assert!(key.validate(&bad).is_err(), "{bad}");
        }
        let many: serde_json::Map<String, Value> = (0..65).map(|i| (format!("l{i}"), serde_json::json!({}))).collect();
        assert!(key.validate(&Value::Object(many)).is_err());
    }

    #[test]
    fn notification_switches_and_the_seen_version_are_whitelisted() {
        for (key, name) in [
            (SettingKey::NotificationsNeedsYou, "notifications.needsYou"),
            (SettingKey::NotificationsFinished, "notifications.finished"),
            (SettingKey::NotificationsBadge, "notifications.badge"),
        ] {
            assert_eq!(serde_json::to_string(&key).unwrap(), format!("\"{name}\""));
            assert_eq!(key.as_str(), name);
            assert!(key.validate(&Value::Bool(false)).is_ok());
            for bad in [Value::from("off"), Value::from(0), Value::Null] {
                assert!(key.validate(&bad).is_err(), "{name} {bad}");
            }
        }
        let seen = SettingKey::AttentionCliVersionSeen;
        assert_eq!(seen.as_str(), "attention.cliVersionSeen");
        for good in ["2.1.330", "2.2.0-beta.1", "x"] {
            assert!(seen.validate(&Value::from(good)).is_ok(), "{good}");
        }
        for bad in [Value::from(""), Value::from("2.1 <b>"), Value::from("x".repeat(101)), Value::from(2), Value::Null]
        {
            assert!(seen.validate(&bad).is_err(), "{bad}");
        }
        // Unset or invalid switches read as their default (on).
        let store = crate::store::StoreHandle::memory(false);
        assert!(flag(&store, SettingKey::NotificationsBadge, true));
        store.setting_set("notifications.badge", &Value::Bool(false)).unwrap();
        assert!(!flag(&store, SettingKey::NotificationsBadge, true));
        store.setting_set("notifications.badge", &Value::from("no")).unwrap();
        assert!(flag(&store, SettingKey::NotificationsBadge, true));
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
