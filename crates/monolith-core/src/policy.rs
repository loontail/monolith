//! Managed policy as Monolith sees it (hard constraint 8).
//!
//! A [`PolicyView`] says which settings keys turn a Monolith feature off for one profile
//! (and optionally one project folder), where each key was found and what it turns off.
//! It carries key names, sources and effects only: the values stay in the reader's memory
//! (they are never stored, sent in events or logged). The adapter's reader builds it before
//! every launch and on a settings-file change; features consult it and degrade, never work
//! around it.

use serde::{Deserialize, Serialize};

use crate::ids::{ProfileId, ProjectId};

/// Where a key was read, highest rank first for the managed tiers (remote, MDM: HKLM or the
/// managed preferences, files, HKCU; the remote tier is never readable and is not listed).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PolicySourceKind {
    /// `HKLM\SOFTWARE\Policies\ClaudeCode`, value `Settings` (an admin source).
    MachineRegistry,
    /// macOS managed preferences of an MDM profile:
    /// `/Library/Managed Preferences/<user>/com.anthropic.claudecode.plist`, else the device-level
    /// one (an admin source, in HKLM's place).
    ManagedPreferences,
    /// `C:\Program Files\ClaudeCode\managed-settings.json` or a `managed-settings.d\*.json`
    /// drop-in (an admin source).
    ManagedFile,
    /// `C:\Program Files\ClaudeCode\managed-mcp.json` (its presence only).
    ManagedMcp,
    /// `HKCU\SOFTWARE\Policies\ClaudeCode`, value `Settings` (used only when no admin
    /// document is present).
    UserRegistry,
    /// The profile's own `settings.json` (its `CLAUDE_CONFIG_DIR`).
    UserSettings,
    /// The project's `.claude\settings.json`.
    ProjectSettings,
    /// The project's `.claude\settings.local.json`.
    LocalSettings,
}

impl PolicySourceKind {
    /// Managed settings (an organization's policy), as opposed to the user's or the
    /// project's own settings.
    pub fn is_managed(self) -> bool {
        matches!(
            self,
            PolicySourceKind::MachineRegistry
                | PolicySourceKind::ManagedPreferences
                | PolicySourceKind::ManagedFile
                | PolicySourceKind::ManagedMcp
                | PolicySourceKind::UserRegistry
        )
    }

    /// The camelCase name (logs carry this, never a value).
    pub fn as_str(self) -> &'static str {
        match self {
            PolicySourceKind::MachineRegistry => "machineRegistry",
            PolicySourceKind::ManagedPreferences => "managedPreferences",
            PolicySourceKind::ManagedFile => "managedFile",
            PolicySourceKind::ManagedMcp => "managedMcp",
            PolicySourceKind::UserRegistry => "userRegistry",
            PolicySourceKind::UserSettings => "userSettings",
            PolicySourceKind::ProjectSettings => "projectSettings",
            PolicySourceKind::LocalSettings => "localSettings",
        }
    }
}

/// One source: its kind and exactly where it is (a file path, or the registry key and
/// value name), so the badge can name it.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PolicySource {
    pub kind: PolicySourceKind,
    pub location: String,
}

/// What a key turns off in Monolith.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PolicyEffect {
    /// `permissions.disableBypassPermissionsMode` (any scope): bypass is unavailable.
    BypassUnavailable,
    /// `disableAutoMode` (any scope): Auto mode is unavailable.
    AutoUnavailable,
    /// `allowManagedPermissionRulesOnly`: no rule-saving ("remember") options on cards; deny
    /// rules travel in `--disallowedTools`.
    NoRememberRules,
    /// `permissions.denyInsteadOfPrompting`: no cards appear; AskUserQuestion and the plan
    /// tools are unavailable.
    NoPrompts,
    /// `allowManagedHooksOnly`, managed `disableAllHooks`: no Elicitation hook route.
    NoHookRoute,
    /// `strictPluginOnlyCustomization`, managed `enabledPlugins`: those extensions are
    /// read-only.
    ExtensionsReadOnly,
    /// `managed-mcp.json`, `managedMcpServers`, `allowedMcpServers`, `deniedMcpServers`:
    /// app MCP tools are blocked or filtered.
    McpRestricted,
    /// `disableBrowserExternalNavigation` (Boolean true), `browserExternalPageTools`: the
    /// browser pane mirrors them.
    BrowserRestricted,
    /// `requiredMinimumVersion` / `requiredMaximumVersion`, with the installed CLI inside
    /// the range (or not known yet): shown.
    VersionRestricted,
    /// The same keys with the installed CLI outside the range, or a range that excludes
    /// Monolith's version gate: the profile starts no sessions.
    VersionBlocked,
    /// `enforceAnthropicSignIn`: shown.
    SignInEnforced,
    /// `policyHelper`: a helper's output replaces the managed settings; what it says is
    /// unknown ("policy may apply").
    UnknownManaged,
}

impl PolicyEffect {
    /// The camelCase name (logs carry this, never a value).
    pub fn as_str(self) -> &'static str {
        match self {
            PolicyEffect::BypassUnavailable => "bypassUnavailable",
            PolicyEffect::AutoUnavailable => "autoUnavailable",
            PolicyEffect::NoRememberRules => "noRememberRules",
            PolicyEffect::NoPrompts => "noPrompts",
            PolicyEffect::NoHookRoute => "noHookRoute",
            PolicyEffect::ExtensionsReadOnly => "extensionsReadOnly",
            PolicyEffect::McpRestricted => "mcpRestricted",
            PolicyEffect::BrowserRestricted => "browserRestricted",
            PolicyEffect::VersionRestricted => "versionRestricted",
            PolicyEffect::VersionBlocked => "versionBlocked",
            PolicyEffect::SignInEnforced => "signInEnforced",
            PolicyEffect::UnknownManaged => "unknownManaged",
        }
    }
}

/// One key in force (or possibly in force) and what it turns off.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PolicyKey {
    /// The settings key, dotted (`permissions.disableBypassPermissionsMode`), or the file
    /// name `managed-mcp.json`.
    pub key: String,
    pub source: PolicySource,
    pub effect: PolicyEffect,
}

/// Why a source could not be used.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PolicyProblem {
    /// Larger than the reader's cap: not parsed.
    TooLarge,
    /// Not JSON.
    Invalid,
    /// JSON, but not an object.
    NotAnObject,
    /// The OS refused the read, or the value has another type.
    Unreadable,
    /// More drop-in files than the reader reads.
    TooMany,
}

/// A source that exists but could not be read: shown as an "unreadable source" note.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PolicyNote {
    pub source: PolicySource,
    pub problem: PolicyProblem,
}

/// The policy that applies to a profile, and to a project folder when `project_id` is set.
/// Names, sources and effects only, never values.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PolicyView {
    pub profile_id: ProfileId,
    pub project_id: Option<ProjectId>,
    /// The keys found, highest-ranked source first, one entry per key and effect.
    pub keys: Vec<PolicyKey>,
    /// Managed settings may apply that Monolith cannot read: a `policyHelper`, or an admin
    /// document that is present but unreadable, too large or invalid. Server-managed
    /// settings are never readable either; the CLI's own refusals show them.
    pub may_apply_unknown: bool,
    /// Sources that exist but could not be read.
    pub notes: Vec<PolicyNote>,
}

impl PolicyView {
    /// An empty view of `profile_id` (nothing found).
    pub fn empty(profile_id: ProfileId, project_id: Option<ProjectId>) -> PolicyView {
        PolicyView { profile_id, project_id, keys: Vec::new(), may_apply_unknown: false, notes: Vec::new() }
    }

    /// Whether a key with `effect` applies.
    pub fn has(&self, effect: PolicyEffect) -> bool {
        self.keys.iter().any(|k| k.effect == effect)
    }

    /// The keys with `effect`.
    pub fn keys_with(&self, effect: PolicyEffect) -> impl Iterator<Item = &PolicyKey> {
        self.keys.iter().filter(move |k| k.effect == effect)
    }

    /// Nothing to show: no key, no note, nothing unknown.
    pub fn is_clear(&self) -> bool {
        self.keys.is_empty() && self.notes.is_empty() && !self.may_apply_unknown
    }

    /// The same keys, notes and unknown flag (the profile and project aside).
    pub fn same_policy(&self, other: &PolicyView) -> bool {
        self.keys == other.keys && self.notes == other.notes && self.may_apply_unknown == other.may_apply_unknown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(effect: PolicyEffect) -> PolicyKey {
        PolicyKey {
            key: "disableAutoMode".into(),
            source: PolicySource { kind: PolicySourceKind::ManagedFile, location: "m.json".into() },
            effect,
        }
    }

    #[test]
    fn views_serialize_with_camel_case_names_and_no_values() {
        let view = PolicyView {
            profile_id: ProfileId::new("p1"),
            project_id: Some(ProjectId::new("j1")),
            keys: vec![key(PolicyEffect::AutoUnavailable)],
            may_apply_unknown: true,
            notes: vec![PolicyNote {
                source: PolicySource { kind: PolicySourceKind::MachineRegistry, location: "HKLM".into() },
                problem: PolicyProblem::TooLarge,
            }],
        };
        let v = serde_json::to_value(&view).unwrap_or_default();
        assert_eq!(
            v,
            serde_json::json!({
                "profileId": "p1",
                "projectId": "j1",
                "keys": [{
                    "key": "disableAutoMode",
                    "source": { "kind": "managedFile", "location": "m.json" },
                    "effect": "autoUnavailable",
                }],
                "mayApplyUnknown": true,
                "notes": [{ "source": { "kind": "machineRegistry", "location": "HKLM" }, "problem": "tooLarge" }],
            })
        );
        assert!(view.has(PolicyEffect::AutoUnavailable));
        assert!(!view.has(PolicyEffect::NoRememberRules));
        assert!(!view.is_clear());
        assert!(PolicyView::empty(ProfileId::new("p1"), None).is_clear());
    }

    #[test]
    fn names_match_the_wire_names() {
        for kind in [
            PolicySourceKind::MachineRegistry,
            PolicySourceKind::ManagedPreferences,
            PolicySourceKind::ManagedFile,
            PolicySourceKind::ManagedMcp,
            PolicySourceKind::UserRegistry,
            PolicySourceKind::UserSettings,
            PolicySourceKind::ProjectSettings,
            PolicySourceKind::LocalSettings,
        ] {
            assert_eq!(serde_json::to_value(kind).unwrap_or_default(), kind.as_str());
        }
        assert!(PolicySourceKind::UserRegistry.is_managed());
        assert!(PolicySourceKind::ManagedPreferences.is_managed());
        assert!(PolicySourceKind::ManagedPreferences < PolicySourceKind::ManagedFile, "MDM ranks over the file");
        assert!(!PolicySourceKind::UserSettings.is_managed());
        for effect in [
            PolicyEffect::BypassUnavailable,
            PolicyEffect::AutoUnavailable,
            PolicyEffect::NoRememberRules,
            PolicyEffect::NoPrompts,
            PolicyEffect::NoHookRoute,
            PolicyEffect::ExtensionsReadOnly,
            PolicyEffect::McpRestricted,
            PolicyEffect::BrowserRestricted,
            PolicyEffect::VersionRestricted,
            PolicyEffect::VersionBlocked,
            PolicyEffect::SignInEnforced,
            PolicyEffect::UnknownManaged,
        ] {
            assert_eq!(serde_json::to_value(effect).unwrap_or_default(), effect.as_str());
        }
    }
}
