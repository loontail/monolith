//! The permission rules of an account as Settings, Permissions lists them (docs/adr/0032;
//! docs/design/permissions.md): what the settings files on disk say, read without the CLI and
//! without a running chat. The rules of one process (the session's grants, Monolith's own launch
//! protections) end with it and are not listed.

use serde::{Deserialize, Serialize};

use crate::tools::{FileProblem, SettingsPlace, ToolScope};

/// What a rule does with a matching tool call: the list of `permissions` it stands in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RuleBehavior {
    Allow,
    Ask,
    Deny,
}

impl RuleBehavior {
    pub const ALL: [RuleBehavior; 3] = [RuleBehavior::Allow, RuleBehavior::Ask, RuleBehavior::Deny];

    /// Its key in a settings file's `permissions`.
    pub fn key(self) -> &'static str {
        match self {
            RuleBehavior::Allow => "allow",
            RuleBehavior::Ask => "ask",
            RuleBehavior::Deny => "deny",
        }
    }
}

/// One rule of one file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RuleRow {
    pub file: SettingsPlace,
    pub list: RuleBehavior,
    /// Its place in the list.
    pub index: u32,
    /// The rule as the file has it, at most [`MAX_RAW`] characters. It may carry hidden
    /// characters, which the UI shows as tokens.
    pub raw: String,
    pub scope: ToolScope,
    /// The file, as the user reads it.
    pub place: String,
    /// What the file was when the rule was read; empty for a rule that cannot be removed.
    pub etag: String,
    /// The organization set it.
    pub locked: bool,
    /// The organization allows only its own rules, and this is another one.
    pub in_effect: bool,
}

/// The rules of the account, and what could not be read.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RulesView {
    /// The organization's, the account's, then each project's by its name; in a file as the file
    /// has them. At most [`MAX_RULES`].
    pub rows: Vec<RuleRow>,
    pub problems: Vec<FileProblem>,
    /// Managed `allowManagedPermissionRulesOnly`.
    pub managed_only: bool,
    /// There are more rules, or more projects, than are read.
    pub truncated: bool,
}

/// The rules of one view at most.
pub const MAX_RULES: usize = 2_000;
/// A rule's text in a view at most (characters).
pub const MAX_RAW: usize = 4_000;

/// The rule a removal takes out: the row it was clicked on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RuleRef {
    pub file: SettingsPlace,
    pub list: RuleBehavior,
    pub index: u32,
    pub raw: String,
    pub etag: String,
}
