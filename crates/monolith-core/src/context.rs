//! What the settings files say about the hooks, skills, MCP servers and plugins of one chat
//! (the Context panel, Loaded): names, places and counts. No value of a variable, a header or an
//! argument is kept. Read by the adapter; nothing here acts (pure data).

use serde::{Deserialize, Serialize};

/// Where a hook, a skill, a server or a plugin is set up.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ToolScopeKind {
    /// The account's own settings.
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

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ToolScope {
    pub kind: ToolScopeKind,
    /// The plugin's name; empty for the others.
    pub label: String,
}

impl ToolScope {
    pub fn of(kind: ToolScopeKind) -> ToolScope {
        ToolScope { kind, label: String::new() }
    }

    pub fn plugin(name: &str) -> ToolScope {
        ToolScope { kind: ToolScopeKind::Plugin, label: name.to_string() }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NamedScope {
    pub name: String,
    pub scope: ToolScope,
}

/// What a hook handler is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum HookKind {
    Command,
    Http,
    McpTool,
    Prompt,
    Agent,
    Other,
}

/// One hook handler of the layers a chat reads.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ContextHook {
    /// The same for the same handler at the same place of its file.
    pub id: String,
    pub event: String,
    /// What of the event it is for; `None`: all of it.
    pub matcher: Option<String>,
    /// The script's or the program's own name, a host, or `server tool`; never an argument.
    /// Empty for a prompt or an agent.
    pub label: String,
    pub kind: HookKind,
    /// How many arguments its command has.
    pub arg_count: u32,
    pub scope: ToolScope,
    /// The file it is in, as it is shown (`.claude\settings.json`).
    pub file: String,
}

/// A loaded plugin's own facts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub name: String,
    pub version: Option<String>,
    /// Its marketplace, else its folder.
    pub from: Option<String>,
}

/// Why a file could not be read.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FileProblemCode {
    /// Not valid JSON (the problem's `line` says where), or no object.
    Invalid,
    TooLarge,
    Link,
    Unreadable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FileProblem {
    /// The file, as it is shown.
    pub file: String,
    pub scope: ToolScope,
    pub code: FileProblemCode,
    pub line: Option<u32>,
}

/// What the files say about one chat.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ContextFiles {
    /// In the order the CLI reads them: account, project, local, organization, plugins.
    pub hooks: Vec<ContextHook>,
    /// Skills the files turn off.
    pub skills_off: Vec<NamedScope>,
    /// MCP servers the files turn off, by name.
    pub servers_off: Vec<NamedScope>,
    pub plugins: Vec<PluginInfo>,
    /// The account or the organization turns every hook off. (What a project says of it is
    /// overridden by the launch.)
    pub all_hooks_off: Option<ToolScope>,
    pub problems: Vec<FileProblem>,
}
