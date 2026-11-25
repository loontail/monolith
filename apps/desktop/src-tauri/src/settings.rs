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
    /// The chords the user changed (Settings, Keyboard): `{ "<action>": "<chord>" | null }`,
    /// null for none. An action missing from the object has its default
    /// (src/lib/keys/actions.ts).
    #[serde(rename = "ui.keymap")]
    UiKeymap,
    /// The profile new chats start with (an identity choice, never a capacity switch):
    /// a valid profile id.
    #[serde(rename = "ui.defaultProfile")]
    UiDefaultProfile,
    /// The mode a new chat starts in (Settings, General, Permissions): "default" (the default, shown
    /// as Ask first), "acceptEdits", "plan" or "auto". Never bypass: that is asked per chat.
    #[serde(rename = "chat.defaultPermission")]
    ChatDefaultPermission,
    /// "Thinking summaries": `false` (the default) or `true`. Chats pass
    /// `--thinking-display summarized` while it is on, once the flag is verified for the
    /// CLI (`monolith_adapter_claude::adapter::THINKING_DISPLAY_FLAG_VERIFIED`).
    #[serde(rename = "chat.thinkingSummaries")]
    ChatThinkingSummaries,
    /// "Checklist": `true` (the default) or `false`. Chats of every account start with the agent's
    /// task tools while it is on.
    #[serde(rename = "chat.checklist")]
    ChatChecklist,
    /// "Archive after": 7, 30 (the default) or 90 days without use, or 0 for never.
    #[serde(rename = "chat.archiveAfterDays")]
    ChatArchiveAfterDays,
    /// How Pull brings in what is new (Settings › General): "rebase" (the default) or
    /// "merge". A branch's own `branch.<name>.rebase` wins.
    #[serde(rename = "git.pull")]
    GitPull,
    /// "Fetch in the background" (Settings › General): `false` (the default) or `true`.
    #[serde(rename = "git.backgroundFetch")]
    GitBackgroundFetch,
    /// The shell a new terminal starts (W3-15): "auto" (the default: PowerShell 7, then
    /// Windows PowerShell, then Command Prompt) or a shell kind ("pwsh", "cmd", ...).
    #[serde(rename = "terminal.defaultShell")]
    TerminalDefaultShell,
    /// The editor's per-language code-intelligence settings (W4-10, Settings › Language
    /// servers): `{ "<language>": { "enabled": bool, "formatOnSave": bool } }`. A language
    /// missing from the object is enabled, without format on save.
    #[serde(rename = "editor.languages")]
    EditorLanguages,
    /// "A chat needs you" (Settings, "Notify when"): `true` (the default) or `false`. A Windows
    /// notification when a card opens while the window is not focused, and the number of chats
    /// that wait on the taskbar button.
    #[serde(rename = "notifications.needsYou")]
    NotificationsNeedsYou,
    /// "A chat finished": `false` (the default) or `true`. A Windows notification when a turn
    /// ends with no agent left, while the window is not focused.
    #[serde(rename = "notifications.finished")]
    NotificationsFinished,
    /// "A limit resets": `true` (the default) or `false`. A Windows notification the moment an
    /// account's last refusing plan window resets (limits.rs), while the window is not focused.
    #[serde(rename = "notifications.limitResets")]
    NotificationsLimitResets,
    /// "Keep working in the tray" (ADR 0027): `true` (the default; off in a development instance on
    /// a port of its own, [`dev_instance`]) or `false`. Closing the window hides it and the app goes
    /// on; Quit is in the tray menu and the palette.
    #[serde(rename = "window.keepInTray")]
    WindowKeepInTray,
}

/// Every key, in the order above.
pub const ALL: [SettingKey; 17] = [
    SettingKey::UiTheme,
    SettingKey::UiTextSize,
    SettingKey::UiCodeFont,
    SettingKey::UiKeymap,
    SettingKey::UiDefaultProfile,
    SettingKey::ChatDefaultPermission,
    SettingKey::ChatThinkingSummaries,
    SettingKey::ChatChecklist,
    SettingKey::ChatArchiveAfterDays,
    SettingKey::GitPull,
    SettingKey::GitBackgroundFetch,
    SettingKey::TerminalDefaultShell,
    SettingKey::EditorLanguages,
    SettingKey::NotificationsNeedsYou,
    SettingKey::NotificationsFinished,
    SettingKey::NotificationsLimitResets,
    SettingKey::WindowKeepInTray,
];

const THEMES: [&str; 3] = ["dark", "light", "system"];
const TEXT_SIZES: [&str; 3] = ["small", "normal", "large"];
const CODE_FONTS: [&str; 6] = ["geistMono", "cascadiaMono", "cascadiaCode", "jetBrainsMono", "firaCode", "consolas"];
/// What a new chat may start in; bypass is never among them.
const PERMISSIONS: [&str; 4] = ["default", "acceptEdits", "plan", "auto"];
const PULLS: [&str; 2] = ["merge", "rebase"];
const ARCHIVE_DAYS: [u64; 4] = [0, 7, 30, 90];

/// One of the words `allowed` lists, exactly as written.
fn one_of(value: &Value, allowed: &[&str]) -> Result<(), String> {
    match value.as_str() {
        Some(s) if allowed.contains(&s) => Ok(()),
        _ => Err(format!("expected one of: {}", allowed.join(", "))),
    }
}

/// A development instance beside the user's app: its dev server was given a port
/// (scripts/dev.mjs). Such instances are started and stopped by hand.
fn dev_instance() -> bool {
    is_dev_instance(cfg!(debug_assertions), std::env::var_os("MONOLITH_DEV_PORT").as_deref())
}

fn is_dev_instance(debug: bool, port: Option<&std::ffi::OsStr>) -> bool {
    debug && port.is_some_and(|port| !port.is_empty())
}

/// A switch as stored (unset or invalid: its default, [`SettingKey::default_flag`]).
pub fn flag(store: &crate::store::StoreHandle, key: SettingKey) -> bool {
    store
        .setting_get(key.as_str())
        .ok()
        .flatten()
        .and_then(|v| v.as_bool())
        .unwrap_or(key.default_flag().unwrap_or(false))
}

/// A choice among words as stored (unset or not one of them: none).
pub fn chosen(store: &crate::store::StoreHandle, key: SettingKey) -> Option<String> {
    let value = store.setting_get(key.as_str()).ok().flatten()?;
    key.validate(&value).ok()?;
    value.as_str().map(str::to_string)
}

/// Hands the adapter what chats take from the settings at their next start (at the app's start, and
/// when one of them changes).
pub fn hand_to_chats(store: &crate::store::StoreHandle, adapter: &monolith_adapter_claude::adapter::ClaudeAdapter) {
    adapter.set_thinking_summaries(flag(store, SettingKey::ChatThinkingSummaries));
    adapter.set_checklist(flag(store, SettingKey::ChatChecklist));
}

/// Set once the note about the tray was shown (the core's own: the UI neither reads nor writes it).
const TRAY_NOTICED: &str = "window.trayNoticed";

/// The note about the tray was shown once.
pub fn tray_noticed(store: &crate::store::StoreHandle) -> bool {
    store.setting_get(TRAY_NOTICED).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(false)
}

/// Keeps that the note about the tray was shown.
pub fn note_tray(store: &crate::store::StoreHandle) {
    if let Err(e) = store.setting_set(TRAY_NOTICED, &Value::Bool(true)) {
        tracing::warn!(error = %e, "cannot keep that the tray was explained");
    }
}

impl SettingKey {
    pub fn as_str(self) -> &'static str {
        match self {
            SettingKey::UiTheme => "ui.theme",
            SettingKey::UiTextSize => "ui.textSize",
            SettingKey::UiCodeFont => "ui.codeFont",
            SettingKey::UiKeymap => "ui.keymap",
            SettingKey::UiDefaultProfile => "ui.defaultProfile",
            SettingKey::ChatDefaultPermission => "chat.defaultPermission",
            SettingKey::ChatThinkingSummaries => "chat.thinkingSummaries",
            SettingKey::ChatChecklist => "chat.checklist",
            SettingKey::ChatArchiveAfterDays => "chat.archiveAfterDays",
            SettingKey::GitPull => "git.pull",
            SettingKey::GitBackgroundFetch => "git.backgroundFetch",
            SettingKey::TerminalDefaultShell => "terminal.defaultShell",
            SettingKey::EditorLanguages => "editor.languages",
            SettingKey::NotificationsNeedsYou => "notifications.needsYou",
            SettingKey::NotificationsFinished => "notifications.finished",
            SettingKey::NotificationsLimitResets => "notifications.limitResets",
            SettingKey::WindowKeepInTray => "window.keepInTray",
        }
    }

    /// What an unset (or unreadable) switch reads as; `None` for the other keys.
    pub fn default_flag(self) -> Option<bool> {
        match self {
            SettingKey::ChatChecklist | SettingKey::NotificationsNeedsYou | SettingKey::NotificationsLimitResets => {
                Some(true)
            }
            SettingKey::ChatThinkingSummaries | SettingKey::GitBackgroundFetch | SettingKey::NotificationsFinished => {
                Some(false)
            }
            SettingKey::WindowKeepInTray => Some(!dev_instance()),
            SettingKey::UiTheme
            | SettingKey::UiTextSize
            | SettingKey::UiCodeFont
            | SettingKey::UiKeymap
            | SettingKey::UiDefaultProfile
            | SettingKey::ChatDefaultPermission
            | SettingKey::ChatArchiveAfterDays
            | SettingKey::GitPull
            | SettingKey::TerminalDefaultShell
            | SettingKey::EditorLanguages => None,
        }
    }

    /// Accepts only the values the key allows.
    pub fn validate(self, value: &Value) -> Result<(), String> {
        match self {
            SettingKey::UiTheme => one_of(value, &THEMES),
            SettingKey::UiTextSize => one_of(value, &TEXT_SIZES),
            SettingKey::UiCodeFont => one_of(value, &CODE_FONTS),
            SettingKey::UiKeymap => validate_keymap(value),
            SettingKey::UiDefaultProfile => match value.as_str() {
                Some(s) if ProfileId::new(s).is_valid() => Ok(()),
                _ => Err("expected a profile id".to_string()),
            },
            SettingKey::ChatDefaultPermission => one_of(value, &PERMISSIONS),
            SettingKey::ChatArchiveAfterDays => match value.as_u64() {
                Some(days) if ARCHIVE_DAYS.contains(&days) => Ok(()),
                _ => Err("expected 0, 7, 30 or 90 days".to_string()),
            },
            SettingKey::GitPull => one_of(value, &PULLS),
            SettingKey::ChatThinkingSummaries
            | SettingKey::ChatChecklist
            | SettingKey::GitBackgroundFetch
            | SettingKey::NotificationsNeedsYou
            | SettingKey::NotificationsFinished
            | SettingKey::NotificationsLimitResets
            | SettingKey::WindowKeepInTray => match value {
                Value::Bool(_) => Ok(()),
                _ => Err("expected true or false".to_string()),
            },
            SettingKey::TerminalDefaultShell => {
                let is_kind = serde_json::from_value::<crate::shells::ShellKind>(value.clone())
                    .is_ok_and(crate::shells::ShellKind::is_shell);
                if is_kind || value.as_str() == Some("auto") {
                    Ok(())
                } else {
                    Err("expected \"auto\" or a shell kind".to_string())
                }
            }
            SettingKey::EditorLanguages => validate_languages(value),
        }
    }
}

/// The actions whose chord the user may change.
const BINDABLE: [&str; 14] = [
    "newChat",
    "search",
    "leftSide",
    "rightSide",
    "terminal",
    "git",
    "browser",
    "findFile",
    "nextNeedsYou",
    "chat.send",
    "chat.newLine",
    "card.allow",
    "card.deny",
    "chat.stop",
];

fn validate_keymap(value: &Value) -> Result<(), String> {
    let map = value.as_object().ok_or("expected an object of actions")?;
    if map.len() > 40 {
        return Err("too many actions".to_string());
    }
    for (id, chord) in map {
        if !BINDABLE.contains(&id.as_str()) {
            return Err(format!("not an action: {id:?}"));
        }
        match chord {
            Value::Null => {}
            Value::String(text) if is_chord(text) => {}
            _ => return Err(format!("{id}: expected a chord or null")),
        }
    }
    Ok(())
}

/// `Ctrl+Alt+Shift+KeyG`: the modifiers, each at most once and in this order, then a key.
fn is_chord(text: &str) -> bool {
    let key = ["Ctrl+", "Alt+", "Shift+"].iter().fold(text, |rest, m| rest.strip_prefix(m).unwrap_or(rest));
    let one = |rest: &str, of: fn(&u8) -> bool| rest.len() == 1 && rest.as_bytes().iter().all(of);
    let f_key = |rest: &str| {
        let digits = !rest.starts_with('0') && rest.bytes().all(|b| b.is_ascii_digit());
        digits && rest.parse::<u8>().is_ok_and(|n| (1..=12).contains(&n))
    };
    match key {
        "Backquote" | "Comma" | "Period" | "Slash" | "Backspace" | "Enter" | "Space" => true,
        "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" => true,
        _ => {
            key.strip_prefix("Key").is_some_and(|rest| one(rest, u8::is_ascii_uppercase))
                || key.strip_prefix("Digit").is_some_and(|rest| one(rest, u8::is_ascii_digit))
                || key.strip_prefix('F').is_some_and(f_key)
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
    fn every_key_is_listed_once_under_its_own_name() {
        let mut names: Vec<&str> = ALL.iter().map(|k| k.as_str()).collect();
        for (key, name) in ALL.iter().zip(&names) {
            assert_eq!(serde_json::to_value(key).unwrap(), Value::from(*name));
            assert_eq!(serde_json::from_value::<SettingKey>(Value::from(*name)).unwrap(), *key);
        }
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), ALL.len());
        // A switch's default is a value it takes.
        for key in ALL {
            if let Some(on) = key.default_flag() {
                assert!(key.validate(&Value::Bool(on)).is_ok(), "{}", key.as_str());
            }
        }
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
        let mode = SettingKey::ChatDefaultPermission;
        for good in ["default", "acceptEdits", "plan", "auto"] {
            assert!(mode.validate(&Value::from(good)).is_ok(), "{good}");
        }
        for bad in [Value::from("bypassPermissions"), Value::from("Plan"), Value::from(""), Value::Null] {
            assert!(mode.validate(&bad).is_err(), "{bad}");
        }
        let days = SettingKey::ChatArchiveAfterDays;
        for good in [0, 7, 30, 90] {
            assert!(days.validate(&Value::from(good)).is_ok(), "{good}");
        }
        for bad in [Value::from(1), Value::from(-7), Value::from(30.5), Value::from("30"), Value::Null] {
            assert!(days.validate(&bad).is_err(), "{bad}");
        }
        let shell = SettingKey::TerminalDefaultShell;
        assert_eq!(serde_json::to_string(&shell).unwrap(), "\"terminal.defaultShell\"");
        for good in ["auto", "pwsh", "windowsPowerShell", "cmd", "gitBash", "wsl"] {
            assert!(shell.validate(&Value::from(good)).is_ok(), "{good}");
        }
        // A chat's CLI is no shell to pick.
        for bad in
            [Value::from("bash"), Value::from("chat"), Value::from(r"C:\x\evil.exe"), Value::from(1), Value::Null]
        {
            assert!(shell.validate(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_keymap_takes_known_actions_and_chords() {
        let key = SettingKey::UiKeymap;
        assert_eq!(serde_json::to_string(&key).unwrap(), "\"ui.keymap\"");
        assert_eq!(key.as_str(), "ui.keymap");
        for good in [
            "Ctrl+KeyN",
            "Ctrl+Alt+Shift+Digit0",
            "Alt+ArrowLeft",
            "F1",
            "Shift+F12",
            "Enter",
            "Shift+Enter",
            "Ctrl+Backspace",
            "Ctrl+Period",
            "Ctrl+Comma",
            "Ctrl+Slash",
            "Ctrl+Space",
            "Ctrl+Backquote",
        ] {
            assert!(key.validate(&serde_json::json!({ "newChat": good })).is_ok(), "{good}");
        }
        for bad in [
            "",
            "Ctrl+",
            "Ctrl+Ctrl+KeyN",
            "Shift+Ctrl+KeyN",
            "ctrl+KeyN",
            "Meta+KeyN",
            "Ctrl+Keyn",
            "Ctrl+KeyNN",
            "Ctrl+Key",
            "Ctrl+Digit10",
            "F0",
            "F13",
            "F01",
            "F+1",
            "F",
            "Ctrl+Escape",
            "Tab",
            "Delete",
            "Ctrl+KeyN ",
            "<b>",
        ] {
            assert!(key.validate(&serde_json::json!({ "newChat": bad })).is_err(), "{bad}");
        }
        assert!(key.validate(&serde_json::json!({})).is_ok());
        assert!(key.validate(&serde_json::json!({ "chat.send": null, "card.allow": "Ctrl+Enter" })).is_ok());
        for bad in [
            serde_json::json!([]),
            serde_json::json!("Ctrl+KeyN"),
            Value::Null,
            serde_json::json!({ "settings": "Ctrl+KeyN" }),
            serde_json::json!({ "": null }),
            serde_json::json!({ "newChat": 1 }),
            serde_json::json!({ "newChat": ["Ctrl+KeyN"] }),
        ] {
            assert!(key.validate(&bad).is_err(), "{bad}");
        }
    }

    /// The UI's table and this list name the same actions.
    #[test]
    fn the_bindable_actions_are_the_ones_of_the_ui() {
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/lib/keys/actions.ts");
        let file = std::fs::read_to_string(file).unwrap();
        let table = file.split("export type BindableId =").nth(1).unwrap().split(';').next().unwrap();
        let ids: Vec<&str> = table.split('\'').skip(1).step_by(2).collect();
        assert_eq!(ids, BINDABLE);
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
    fn git_settings_take_their_words_only() {
        let pull = SettingKey::GitPull;
        assert_eq!(serde_json::to_string(&pull).unwrap(), "\"git.pull\"");
        assert_eq!(pull.as_str(), "git.pull");
        for good in ["rebase", "merge"] {
            assert!(pull.validate(&Value::from(good)).is_ok(), "{good}");
        }
        for bad in [Value::from("ff-only"), Value::from(""), Value::Bool(true), Value::Null] {
            assert!(pull.validate(&bad).is_err(), "{bad}");
        }
        let fetch = SettingKey::GitBackgroundFetch;
        assert_eq!(serde_json::to_string(&fetch).unwrap(), "\"git.backgroundFetch\"");
        assert_eq!(fetch.as_str(), "git.backgroundFetch");
        assert!(fetch.validate(&Value::Bool(true)).is_ok());
        for bad in [Value::from("on"), Value::from(1), Value::Null] {
            assert!(fetch.validate(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn notification_and_window_switches_are_whitelisted() {
        for (key, name, default) in [
            (SettingKey::NotificationsNeedsYou, "notifications.needsYou", true),
            (SettingKey::NotificationsFinished, "notifications.finished", false),
            (SettingKey::NotificationsLimitResets, "notifications.limitResets", true),
            (SettingKey::WindowKeepInTray, "window.keepInTray", !dev_instance()),
        ] {
            assert_eq!(serde_json::to_string(&key).unwrap(), format!("\"{name}\""));
            assert_eq!(key.as_str(), name);
            for good in [true, false] {
                assert!(key.validate(&Value::Bool(good)).is_ok(), "{name} {good}");
            }
            for bad in [Value::from("off"), Value::from(0), Value::Null] {
                assert!(key.validate(&bad).is_err(), "{name} {bad}");
            }
            // Unset or unreadable reads as the default, a stored switch as stored.
            let store = crate::store::StoreHandle::memory(false);
            assert_eq!(flag(&store, key), default, "{name} unset");
            store.setting_set(name, &Value::Bool(!default)).unwrap();
            assert_eq!(flag(&store, key), !default, "{name} stored");
            store.setting_set(name, &Value::from("no")).unwrap();
            assert_eq!(flag(&store, key), default, "{name} unreadable");
        }
        // The core's own is not the UI's to read or write.
        assert!(serde_json::from_str::<SettingKey>(&format!("\"{TRAY_NOTICED}\"")).is_err());
    }

    #[test]
    fn only_a_development_instance_on_its_own_port_closes_for_good() {
        let port = Some(std::ffi::OsStr::new("1530"));
        assert!(is_dev_instance(true, port));
        assert!(!is_dev_instance(true, None), "the user's own development build");
        assert!(!is_dev_instance(true, Some(std::ffi::OsStr::new(""))));
        assert!(!is_dev_instance(false, port), "a release build never asks the environment");
    }

    #[test]
    fn the_tray_is_explained_once() {
        let store = crate::store::StoreHandle::memory(false);
        assert!(!tray_noticed(&store));
        note_tray(&store);
        assert!(tray_noticed(&store));
    }

    /// Both are read from the store at start, and again when one changes; unset, thinking summaries
    /// are off and the checklist is on.
    #[test]
    fn chats_take_thinking_summaries_and_the_checklist_from_the_settings() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let store = std::sync::Arc::new(crate::store::StoreHandle::memory(false));
        let rt = crate::runtime::Runtime::for_tests(&paths, std::sync::Arc::clone(&store));
        let taken = || {
            hand_to_chats(&store, &rt.adapter);
            (rt.adapter.thinking_summaries(), rt.adapter.checklist())
        };
        assert_eq!(taken(), (false, true));
        store.setting_set("chat.thinkingSummaries", &Value::Bool(true)).unwrap();
        store.setting_set("chat.checklist", &Value::Bool(false)).unwrap();
        assert_eq!(taken(), (true, false));
        store.setting_set("chat.thinkingSummaries", &Value::from("nope")).unwrap();
        store.setting_set("chat.checklist", &Value::from(0)).unwrap();
        assert_eq!(taken(), (false, true), "an invalid value reads as the default");
    }
}
