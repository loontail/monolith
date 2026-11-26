//! What the settings files say about the hooks, skills, MCP servers and plugins of one chat
//! (the Context panel, Loaded): names, places and counts. No value of a variable, a header or an
//! argument is kept. Read by the adapter; nothing here acts (pure data).

use serde::{Deserialize, Serialize};

use crate::tools::ToolScope;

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

/// A settings file of a chat's layers that could not be read, as the Context panel shows it (a
/// line under the hooks). Unlike [`crate::tools::FileProblem`] it names no file to act on: the
/// chat's folder may be a worktree's.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ContextFileProblem {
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
    pub problems: Vec<ContextFileProblem>,
}
