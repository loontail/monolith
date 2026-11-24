//! The permission rules a chat's CLI applies, as its `list_permission_rules` control request
//! reports them (W3-07; docs/design/permissions.md).
//!
//! Read-only (roadmap L2): Monolith shows these rules and never writes one. A rule reaches a
//! settings file only through the user's answer on a card, which the CLI saves itself
//! (docs/design/chat-structured.md §3). The adapter builds a [`PermissionRules`] from the
//! CLI's answer with every string capped; a rule's text is kept verbatim otherwise (it may
//! carry hidden characters, which the UI shows as tokens).

use serde::{Deserialize, Serialize};

use crate::ids::Timestamp;

/// What a rule does with a matching tool call.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RuleBehavior {
    Allow,
    Ask,
    Deny,
}

/// Where a rule lives, as the CLI reports it: `persistent` (a settings file: user, project,
/// local), `session` (in this process only: `session`, `cliArg`), `readonly` (policy, flag
/// settings, commands and every other source). An unknown value reads as `readonly`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RuleEditability {
    Persistent,
    Session,
    Readonly,
}

/// The CLI's plain-language reading of a rule ("Any Bash command starting with npm run"):
/// fixed words around the rule-derived `emphasis`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RuleDescription {
    pub prefix: String,
    pub emphasis: Option<String>,
    pub suffix: Option<String>,
}

/// One rule with its source.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PermissionRule {
    pub behavior: RuleBehavior,
    /// The CLI's source: `userSettings`, `projectSettings`, `localSettings`, `flagSettings`
    /// (the launch's `--settings`), `policySettings` (managed), `cliArg`, `command`,
    /// `session`, `mcpMount`, `toolsNarrowing`, `mcpServerPolicy`, `hostCredential`, or a
    /// newer one (kept, capped).
    pub source: String,
    /// The stored rule as the CLI holds it (`Bash(npm test:*)`), capped.
    pub rule: String,
    pub description: Option<RuleDescription>,
    pub editability: RuleEditability,
    /// Managed `allowManagedPermissionRulesOnly` applies and this rule, from a non-policy
    /// file, is ignored by the session.
    pub not_in_effect: bool,
}

/// One folder of the chat's permission scope besides its working folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDirectory {
    pub path: String,
    /// A settings source, `cliArg` (`--add-dir`, the chat's Folders list) or `session`.
    pub source: String,
}

/// A settings file the CLI skipped (its rules are not in effect and not listed).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SettingsError {
    pub file: Option<String>,
    /// The field's dot path, empty for a whole-file error.
    pub path: String,
    pub message: String,
}

/// A chat's rules as its CLI reported them at `read_at`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PermissionRules {
    pub rules: Vec<PermissionRule>,
    pub workspace_directories: Vec<WorkspaceDirectory>,
    /// The session's original working folder (`None` when the CLI withheld it).
    pub original_cwd: Option<String>,
    /// Managed `allowManagedPermissionRulesOnly`: only policy rules apply.
    pub managed_only: bool,
    pub errors: Vec<SettingsError>,
    /// The CLI cut this answer (a connection that stores its answers).
    pub withheld: bool,
    /// Monolith's caps dropped entries (rules, folders or errors).
    pub truncated: bool,
    pub read_at: Timestamp,
}
