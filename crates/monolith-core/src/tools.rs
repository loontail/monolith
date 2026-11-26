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
    /// A project's `.mcp.json`, its shared MCP servers: Claude Code's `mcp add` and `mcp remove`
    /// write it, Monolith never does.
    McpJson { project_id: ProjectId },
}

/// Whose a row is: where a rule, a hook, a skill, a server or a plugin is set up.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ToolScopeKind {
    /// The account's own settings: every project.
    User,
    /// A project's shared settings.
    Project,
    /// A project's settings of this computer.
    Local,
    /// The organization's.
    Managed,
    /// A plugin's (the Context panel's hooks; never a rule's).
    Plugin,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ToolScope {
    pub kind: ToolScopeKind,
    pub project_id: Option<ProjectId>,
    /// The project's name, or the plugin's; empty where the kind says all (and for the chat's own
    /// project in the Context panel).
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

// ---------------------------------------------------------------------------------------
// Settings, Tools (docs/design/redesign/context-tools.md 2.7, 6.10)
// ---------------------------------------------------------------------------------------

/// The groups of Settings, Tools, in their order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ToolGroup {
    Server,
    Skill,
    Plugin,
    Hook,
}

/// What kind of MCP server a row is: where it is set up.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ServerKind {
    /// The account's own (`claude mcp add --scope user`): every project.
    Account,
    /// The account's, for one project (`--scope local`).
    Local,
    /// A project's `.mcp.json`, shared with whoever has the repository.
    Shared,
    /// A connector of the account on its website.
    Connector,
}

/// Why a row's switch stays where it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ToolLock {
    /// The organization's settings set it.
    Managed,
    /// The organization's policy keeps this kind as it is (`extensionsReadOnly`, `mcpRestricted`).
    Policy,
    /// It comes from the account's website: no settings file reaches it.
    Synced,
}

/// What a row's menu offers, in its order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ToolMenu {
    SignIn,
    Options,
    Update,
    Edit,
    Remove,
    /// The account's page of its website (connectors, synced skills).
    AccountSettings,
}

/// What Tools shows of a hook handler; never its arguments.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct HookFacts {
    pub event: String,
    /// What of the event it is for; `None`: all of it.
    pub matcher: Option<String>,
    pub kind: crate::context::HookKind,
    /// A command hook the form can edit (shell form, nothing in it that looks like a key); the others
    /// are edited in their file.
    pub editable: bool,
}

/// One row of Settings, Tools.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ToolRow {
    /// The same for the same thing in the same place, read after read.
    pub id: String,
    pub group: ToolGroup,
    /// What it is called: a server, a skill, a plugin (without its marketplace), a hook's script.
    pub name: String,
    pub scope: ToolScope,
    /// What its switch says.
    pub on: bool,
    /// It has a switch.
    pub switchable: bool,
    pub locked: Option<ToolLock>,
    pub menu: Vec<ToolMenu>,
    /// A server that asks for a sign-in, as its chats said.
    pub needs_sign_in: bool,
    pub server: Option<ServerKind>,
    /// A plugin's `name@marketplace`.
    pub plugin_id: Option<String>,
    pub hook: Option<HookFacts>,
    /// The hook is out of its file (its switch is off): Monolith keeps it until it goes back.
    pub parked: bool,
    /// The settings file its switch writes, as the user reads it.
    pub place: Option<String>,
    /// What that file was when the row was read.
    pub etag: Option<String>,
}

/// What Settings, Tools shows of an account.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ToolsView {
    /// By group, then name, then whose.
    pub rows: Vec<ToolRow>,
    pub problems: Vec<FileProblem>,
    /// The account's servers were seen once (by a chat or by "Check"); `None`: never.
    pub servers_checked_at: Option<crate::ids::Timestamp>,
    /// There are more rows or projects than are read.
    pub truncated: bool,
}

/// The rows of one view at most.
pub const MAX_TOOL_ROWS: usize = 2_000;

/// A command hook as the form shows and saves it. Its command may hold what the user typed and
/// is never logged.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct HookDraft {
    pub event: String,
    pub matcher: Option<String>,
    pub command: String,
    /// The project it is for (its `settings.local.json`); `None`: every project (the account's).
    pub project_id: Option<ProjectId>,
}

impl std::fmt::Debug for HookDraft {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HookDraft")
            .field("event", &self.event)
            .field("project_id", &self.project_id)
            .field("command_bytes", &self.command.len())
            .finish_non_exhaustive()
    }
}

/// What Monolith knows of a server, for its Edit (the Add form, prefilled): names, the program and
/// the arguments that are safe to show, the address's origin. Values it never read are not here.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ServerDraft {
    pub name: String,
    /// `stdio`, `http` or `sse`, when known.
    pub transport: Option<String>,
    pub program: Option<String>,
    /// Every argument, when all of them are safe to show; `None`: they are typed again.
    pub args: Option<Vec<String>>,
    /// How many arguments there are.
    pub arg_count: u32,
    /// Scheme, host and port of a remote server; the rest of its address is typed again.
    pub origin: Option<String>,
    pub env_names: Vec<String>,
    pub header_names: Vec<String>,
}

/// The hook events the form offers, and whether a matcher selects within them.
pub const HOOK_EVENTS: &[(&str, bool)] = &[
    ("PreToolUse", true),
    ("PostToolUse", true),
    ("PostToolUseFailure", true),
    ("PermissionRequest", true),
    ("PermissionDenied", true),
    ("UserPromptSubmit", false),
    ("Notification", true),
    ("Stop", false),
    ("StopFailure", true),
    ("SubagentStart", true),
    ("SubagentStop", true),
    ("PreCompact", true),
    ("PostCompact", true),
    ("SessionStart", true),
    ("SessionEnd", true),
];

/// A command hook's longest command, and matcher (characters).
pub const MAX_HOOK_COMMAND: usize = 4_000;
pub const MAX_HOOK_MATCHER: usize = 200;

impl HookDraft {
    /// Why it cannot be saved: `hookEvent`, `hookMatcher`, `hookCommand`.
    pub fn check(&self) -> Result<(), &'static str> {
        let Some((_, matcher)) = HOOK_EVENTS.iter().find(|(name, _)| *name == self.event) else {
            return Err("hookEvent");
        };
        let plain = |s: &str| !s.chars().any(|c| c.is_control() && c != '\t');
        match self.matcher.as_deref() {
            Some(m) if !*matcher || m.chars().count() > MAX_HOOK_MATCHER || !plain(m) => return Err("hookMatcher"),
            _ => {}
        }
        let command = self.command.trim();
        if command.is_empty() || command.chars().count() > MAX_HOOK_COMMAND || !plain(command) {
            return Err("hookCommand");
        }
        Ok(())
    }
}

/// A skill's folder name: what `skillOverrides` and `/name` call it.
pub fn is_skill_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !name.starts_with('-')
        && !name.ends_with('-')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft(event: &str, matcher: Option<&str>, command: &str) -> HookDraft {
        HookDraft {
            event: event.into(),
            matcher: matcher.map(str::to_string),
            command: command.into(),
            project_id: None,
        }
    }

    #[test]
    fn a_hook_is_saved_only_for_a_known_event_with_a_plain_command() {
        assert_eq!(draft("PreToolUse", Some("Bash"), "pwsh -File check.ps1").check(), Ok(()));
        assert_eq!(draft("Stop", None, "notify.cmd").check(), Ok(()));
        assert_eq!(draft("Elicitation", None, "x").check(), Err("hookEvent"));
        assert_eq!(draft("Stop", Some("x"), "x").check(), Err("hookMatcher"));
        assert_eq!(draft("PreToolUse", Some("a\nb"), "x").check(), Err("hookMatcher"));
        assert_eq!(draft("PreToolUse", Some(&"m".repeat(201)), "x").check(), Err("hookMatcher"));
        assert_eq!(draft("PreToolUse", None, "  ").check(), Err("hookCommand"));
        assert_eq!(draft("PreToolUse", None, "a\u{1b}[2Jb").check(), Err("hookCommand"));
        assert_eq!(draft("PreToolUse", None, "a\nb").check(), Err("hookCommand"));
        assert_eq!(draft("PreToolUse", None, "a\tb").check(), Ok(()));
        assert_eq!(draft("PreToolUse", None, &"c".repeat(4_001)).check(), Err("hookCommand"));
        assert!(!format!("{:?}", draft("Stop", None, "curl -H token-xyz")).contains("token-xyz"));
    }

    #[test]
    fn skill_names_are_what_the_cli_takes() {
        for ok in ["pdf", "release-notes", "a1", &"a".repeat(64)] {
            assert!(is_skill_name(ok), "{ok}");
        }
        for bad in ["", "-x", "x-", "Pdf", "a b", "a/b", "a.b", "..", &"a".repeat(65)] {
            assert!(!is_skill_name(bad), "{bad:?}");
        }
    }
}
