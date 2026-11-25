//! What the settings of an account's tools and rules have in common: the files they are in, whose
//! they are, and why one cannot be read (docs/adr/0032).

use serde::{Deserialize, Serialize};

use crate::ids::ProjectId;

/// A settings file, as IPC names it. The core finds the file itself; no path comes from the page.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SettingsPlace {
    /// The account's own: every project.
    User,
    /// A project's `.claude\settings.json`, shared with whoever has the repository.
    Project { project_id: ProjectId },
    /// A project's `.claude\settings.local.json`, this user's own.
    Local { project_id: ProjectId },
    /// The organization's, by its order; never written.
    Managed { index: u32 },
}

/// Whose a row is: where a hook, a skill, a server, a plugin or a rule is set up.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ToolScopeKind {
    /// The account's own settings: every project.
    User,
    /// The project's shared settings.
    Project,
    /// The project's settings of this computer.
    Local,
    /// The organization's.
    Managed,
    /// A plugin's.
    Plugin,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ToolScope {
    pub kind: ToolScopeKind,
    pub project_id: Option<ProjectId>,
    /// The project's name, or the plugin's; empty where the kind says all.
    pub label: String,
}

impl ToolScope {
    /// Of no project in particular (a chat's own layers say which project they are).
    pub fn of(kind: ToolScopeKind) -> ToolScope {
        ToolScope { kind, project_id: None, label: String::new() }
    }

    pub fn plugin(name: &str) -> ToolScope {
        ToolScope { kind: ToolScopeKind::Plugin, project_id: None, label: name.to_string() }
    }

    pub fn user() -> ToolScope {
        ToolScope { kind: ToolScopeKind::User, project_id: None, label: String::new() }
    }

    pub fn managed() -> ToolScope {
        ToolScope { kind: ToolScopeKind::Managed, project_id: None, label: String::new() }
    }

    pub fn project(kind: ToolScopeKind, id: ProjectId, name: &str) -> ToolScope {
        ToolScope { kind, project_id: Some(id), label: name.to_string() }
    }
}

/// A settings file that cannot be read.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FileProblem {
    pub file: SettingsPlace,
    pub scope: ToolScope,
    /// The file, as the user reads it.
    pub place: String,
    /// `settingsInvalid`, `settingsDuplicate`, `settingsTooLarge`, `settingsLink`,
    /// `settingsBusy`, `denied`, or `unavailable` (a project's folder did not answer in time).
    pub code: String,
    /// The line it stopped at, where that says something.
    pub line: Option<u32>,
}
