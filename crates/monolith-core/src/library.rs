//! The extension library of an account (W4-06; docs/design/extensions.md "Library"): what
//! the account has (its plugins, marketplaces and extension files, each with its source)
//! and the changes the user asks for, which run the CLI's own commands on a click.
//!
//! Pure data and its checks (no IO). The adapter fills these from the CLI's `--json`
//! output and the account's non-credential folders; every text in them was cleaned there
//! (CLI output is hostile text). Nothing here holds a secret: option values marked
//! sensitive never reach these types, and plugin MCP server definitions keep their names
//! only.

use serde::{Deserialize, Serialize};

use crate::ids::Timestamp;

/// Where an install, a switch or a declaration lives (the CLI's `--scope`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum LibraryScope {
    /// The account's own settings: every project.
    User,
    /// The project's shared `.claude\settings.json` (committed): only on an explicit share.
    Project,
    /// The project's `.claude\settings.local.json`: this account, this project.
    Local,
}

impl LibraryScope {
    pub fn as_str(self) -> &'static str {
        match self {
            LibraryScope::User => "user",
            LibraryScope::Project => "project",
            LibraryScope::Local => "local",
        }
    }

    pub fn parse(s: &str) -> Option<LibraryScope> {
        match s {
            "user" => Some(LibraryScope::User),
            "project" => Some(LibraryScope::Project),
            "local" => Some(LibraryScope::Local),
            _ => None,
        }
    }

    /// The scope writes a file of the project (`project`, `local`): the command runs in it.
    pub fn in_project(self) -> bool {
        !matches!(self, LibraryScope::User)
    }
}

/// One change the user asks for (a click). Each becomes exactly one CLI command.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LibraryAction {
    /// `plugin install <id> --scope <s> --json [--accept-command <sha256>]`: the hash only
    /// after the user's second click on the command the CLI showed.
    Install { id: String, scope: LibraryScope, accept_sha256: Option<String> },
    /// `plugin update <id> --scope <s> --json [--accept-command <sha256>]`: as an install, the hash
    /// only after the user's second click on the command the CLI showed.
    Update { id: String, scope: LibraryScope, accept_sha256: Option<String> },
    /// `plugin uninstall <id> --scope <s> --json [--keep-data]`.
    Uninstall { id: String, scope: LibraryScope, keep_data: bool },
    /// `plugin enable <id> --scope <s> --json`.
    Enable { id: String, scope: LibraryScope },
    /// `plugin disable <id> --scope <s> --json`.
    Disable { id: String, scope: LibraryScope },
    /// `plugin marketplace add <source> --scope user --json`.
    MarketplaceAdd { source: String },
    /// `plugin marketplace remove <name> --json` (every scope; uninstalls its plugins).
    MarketplaceRemove { name: String },
    /// `plugin marketplace update <name> --json`.
    MarketplaceUpdate { name: String },
}

impl LibraryAction {
    /// The kind (logs).
    pub fn kind(&self) -> &'static str {
        match self {
            LibraryAction::Install { .. } => "install",
            LibraryAction::Update { .. } => "update",
            LibraryAction::Uninstall { .. } => "uninstall",
            LibraryAction::Enable { .. } => "enable",
            LibraryAction::Disable { .. } => "disable",
            LibraryAction::MarketplaceAdd { .. } => "marketplaceAdd",
            LibraryAction::MarketplaceRemove { .. } => "marketplaceRemove",
            LibraryAction::MarketplaceUpdate { .. } => "marketplaceUpdate",
        }
    }

    /// The plugin scope it names (`None` for marketplace commands, which are the account's).
    pub fn scope(&self) -> Option<LibraryScope> {
        match self {
            LibraryAction::Install { scope, .. }
            | LibraryAction::Update { scope, .. }
            | LibraryAction::Uninstall { scope, .. }
            | LibraryAction::Enable { scope, .. }
            | LibraryAction::Disable { scope, .. } => Some(*scope),
            _ => None,
        }
    }

    /// The command may make the CLI go online (a clone, a download, a declared command).
    pub fn may_use_network(&self) -> bool {
        matches!(
            self,
            LibraryAction::Install { .. }
                | LibraryAction::Update { .. }
                | LibraryAction::MarketplaceAdd { .. }
                | LibraryAction::MarketplaceUpdate { .. }
        )
    }
}

/// How far a marketplace's publisher is vouched for (constraint 6: neutral words in the UI,
/// the names stay data).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum MarketplaceTier {
    /// The CLI vendor's own marketplaces (accepted only from its GitHub organization).
    Official,
    /// The vendor's community marketplace (same organization, other publishers).
    Community,
    /// Hosted for the account by its provider (`--claudeai`).
    Account,
    /// Anyone else.
    ThirdParty,
}

/// The vendor's GitHub organization the official and community names are accepted from
/// (extensions research §1.3).
pub const VENDOR_ORG: &str = "anthropics";
/// The official marketplace's source, offered once per account (it is auto-added only by
/// an interactive terminal session, so Monolith accounts lack it).
pub const OFFICIAL_SOURCE: &str = "anthropics/claude-plugins-official";
/// The official marketplace's name.
pub const OFFICIAL_NAME: &str = "claude-plugins-official";
/// The community marketplace's name.
pub const COMMUNITY_NAME: &str = "claude-community";
/// Official marketplaces whose auto-update is off by default (pages/plugins__loading.md
/// "Which marketplaces and plugins auto-update").
pub const OFFICIAL_UPDATE_OFF: &[&str] = &["knowledge-work-plugins", "first-party-plugins"];

/// The tier of a marketplace from its name and where it comes from: `source` is the CLI's
/// kind (`github`, `git`, `url`, `directory`, `file`, `claudeai`), `location` the repository
/// (`owner/repo`) or the URL.
pub fn tier(name: &str, source: &str, location: Option<&str>) -> MarketplaceTier {
    if source == "claudeai" {
        return MarketplaceTier::Account;
    }
    let loc = location.unwrap_or("").to_ascii_lowercase();
    let org = format!("{VENDOR_ORG}/");
    let vendor = match source {
        "github" => loc.starts_with(&org),
        "git" | "url" => {
            let rest = loc.strip_prefix("https://").or_else(|| loc.strip_prefix("http://")).unwrap_or("");
            rest.strip_prefix("github.com/").is_some_and(|r| r.starts_with(&org))
        }
        _ => false,
    };
    match (vendor, name) {
        (true, COMMUNITY_NAME) => MarketplaceTier::Community,
        (true, _) => MarketplaceTier::Official,
        _ => MarketplaceTier::ThirdParty,
    }
}

/// Whether a marketplace auto-updates when no settings file says: on for the vendor's own
/// (but [`OFFICIAL_UPDATE_OFF`]) and for account-hosted ones, off for everything else.
pub fn auto_update_default(name: &str, tier: MarketplaceTier) -> bool {
    match tier {
        MarketplaceTier::Official => !OFFICIAL_UPDATE_OFF.contains(&name),
        MarketplaceTier::Account => true,
        MarketplaceTier::Community | MarketplaceTier::ThirdParty => false,
    }
}

/// A marketplace name as the CLI lists it: 1-100 characters of `[A-Za-z0-9._-]`, not
/// starting with `-` or `.`.
pub fn is_marketplace_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && !name.starts_with(['-', '.'])
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// A marketplace source the user typed (`owner/repo`, a git or https URL, a local path):
/// 1-500 characters, trimmed, no control character, never starting with `-` (it is never
/// read as an option).
pub fn is_marketplace_source(source: &str) -> bool {
    !source.is_empty()
        && source.len() <= 500
        && source.trim() == source
        && !source.starts_with('-')
        && !source.chars().any(char::is_control)
}

/// A `--accept-command` value: the 64 lowercase hex digits a `shownCommand` reported.
pub fn is_sha256(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
}

/// One plugin the account has installed (`plugin list --json`), with what the UI shows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LibraryPlugin {
    /// `name@marketplace` (also `@skills-dir`, `@synced`).
    pub id: String,
    pub name: String,
    /// The part after `@`.
    pub origin: String,
    /// `user`, `project`, `local`, `managed`, `synced`, `session`.
    pub scope: Option<String>,
    pub version: Option<String>,
    /// On in the merged settings files.
    pub enabled: bool,
    /// Load errors (cleaned, at most 3 shown) and how many there were.
    pub errors: Vec<String>,
    pub error_count: u32,
    /// Warnings that are not load errors.
    pub note_count: u32,
    /// The plugin declares options (`configure` shows them).
    pub has_user_config: bool,
    /// The project's shared settings turn it on.
    pub project_enabled: Option<bool>,
    pub installed_at: Option<String>,
    pub last_updated: Option<String>,
    /// Its MCP servers, by name only (definitions can hold env and header values: dropped).
    pub mcp_servers: Vec<String>,
}

/// One plugin an added marketplace offers that the account has not installed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    /// `name@marketplace`.
    pub plugin_id: String,
    pub name: String,
    pub marketplace: String,
    pub description: Option<String>,
    pub version: Option<String>,
    pub install_count: Option<u64>,
    /// How the marketplace entry is fetched: `path` (in the marketplace), `github`, `git`,
    /// `url`, `npm`, `command` (a declared command runs, shown before it does), or `other`.
    pub source_kind: String,
    /// Marked deprecated by its marketplace (hidden by default).
    pub deprecated: bool,
}

/// One marketplace the account added (`plugin marketplace list --json`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LibraryMarketplace {
    pub name: String,
    /// `github`, `git`, `url`, `directory`, `file`, `claudeai` or `other`.
    pub source: String,
    /// `owner/repo`, the URL without credentials, query or fragment, or the local path.
    pub location: Option<String>,
    /// The pinned branch, tag or commit.
    pub git_ref: Option<String>,
    pub tier: MarketplaceTier,
    /// Refreshes itself and updates its plugins in the background (files change after the
    /// user reviewed them).
    pub auto_update: bool,
    /// `settings` (a settings file says) or `default`.
    pub auto_update_from: String,
}

/// A part of the lists that could not be read.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ListProblem {
    /// `plugins` or `marketplaces`.
    pub part: String,
    pub code: String,
    pub message: String,
}

/// What the CLI lists for an account (and project), at one time.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LibraryLists {
    pub as_of: Timestamp,
    pub installed: Vec<LibraryPlugin>,
    pub available: Vec<CatalogEntry>,
    pub marketplaces: Vec<LibraryMarketplace>,
    pub problems: Vec<ListProblem>,
}

/// A command a marketplace declares (a command-source install, or the `headersHelper` that
/// fetches an archive), as the CLI showed it without running it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ShownCommand {
    /// Verbatim, with every hidden or control character as a visible `⟨U+XXXX⟩` token.
    pub command: String,
    /// What `--accept-command` takes after the user's click.
    pub sha256: String,
    pub plugin_id: Option<String>,
    pub marketplace: Option<String>,
    /// `command`, `headersHelper`, … as the CLI says.
    pub kind: Option<String>,
    /// `false`: a hash passed earlier no longer matches what is shown now.
    pub matched: Option<bool>,
    /// It held hidden or control characters (shown as tokens).
    pub hidden_characters: bool,
    /// It is longer than Monolith shows: it cannot be accepted here, since the user cannot
    /// read all of what would run.
    pub truncated: bool,
}

/// What one library command did (its `--json` result line, cleaned).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LibraryOutcome {
    /// It did what was asked (exit 0 and not `failed`, or already in that state).
    pub ok: bool,
    /// The action's kind ([`LibraryAction::kind`]).
    pub action: String,
    /// The CLI's `outcome` (`ok`, `failed`).
    pub outcome: Option<String>,
    /// The CLI's own message, cleaned and capped (shown verbatim).
    pub message: String,
    pub failure_code: Option<String>,
    pub plugin_id: Option<String>,
    pub scope: Option<String>,
    pub marketplace: Option<String>,
    /// The CLI showed a declared command and did not run it: the user may accept exactly
    /// it with a second click.
    pub shown_command: Option<ShownCommand>,
    /// Required options still unset after an install (Configure offers them).
    pub unset_option_count: Option<u32>,
    pub already_in_goal_state: bool,
    /// An uninstall kept the plugin's data folder.
    pub kept_data: Option<bool>,
    /// An uninstall kept options and secrets (the CLI's reason).
    pub saved_kept: Option<String>,
    /// A declared command ran and failed.
    pub command_failed: bool,
    /// Plugins a marketplace removal uninstalled.
    pub uninstalled: Vec<String>,
    pub exit_code: Option<i32>,
    pub at: Timestamp,
}

/// Exactly what a click will run, shown before it does (D5).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LibraryPreview {
    /// `claude`, then the arguments, exactly as they are passed (no shell).
    pub program: String,
    pub args: Vec<String>,
    /// `account` (the account's own empty folder) or `project`.
    pub folder: String,
    /// The project folder, for `project`.
    pub folder_path: Option<String>,
    /// The files the CLI writes: `userSettings`, `projectSettings`, `localSettings`,
    /// `pluginCache`, `credentials` (options marked sensitive, uninstall deletes them).
    pub writes: Vec<String>,
    /// The account is the adopted default login: the change reaches the user's own
    /// Claude Code setup outside Monolith, so it asks once more.
    pub own_setup: bool,
    /// Refused: the organization's policy makes these extensions read-only.
    pub policy_locked: bool,
    /// The CLI may go online for it (a clone, a download, a declared command).
    pub network: bool,
}

/// One option a plugin declares (`plugin configure --json`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PluginOption {
    pub key: String,
    pub title: Option<String>,
    pub description: Option<String>,
    /// `string`, `number`, `boolean`, `directory`, `file` or `other`.
    pub kind: String,
    /// Masked in the form; its value is never shown, kept or logged.
    pub sensitive: bool,
    pub required: bool,
    pub configured: bool,
    /// The saved or starting value of an option that is not sensitive.
    pub value: Option<String>,
    pub choices: Vec<String>,
}

/// A plugin's options.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PluginOptions {
    pub plugin_id: String,
    pub options: Vec<PluginOption>,
}

/// What saving options did (`plugin configure --values-stdin --json`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct OptionsSaved {
    pub ok: bool,
    pub saved: Vec<String>,
    pub unconfigured: Vec<String>,
    /// The option the CLI refused, when one was at fault.
    pub refused_option: Option<String>,
    /// The CLI's message (cleaned).
    pub message: String,
}

/// One extension file of the account or the project (read on open; no CLI process).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ExtensionFile {
    /// `skill`, `agent`, `command`, `outputStyle` or `workflow`.
    pub kind: String,
    pub name: String,
    /// `personal` (the account's folder), `synced` (from the account, `skills\synced`),
    /// `project` (the project folder) or `parent` (a folder above it, up to the repository).
    pub source: String,
    pub description: Option<String>,
    /// From its frontmatter: `allowedTools`, `hooks`, `injected`, `contextFork`,
    /// `mcpServers`, `permissionMode`, `modelInvocationOff`, `badHeader`, `tooLarge`, `link`.
    pub flags: Vec<String>,
    /// Relative to its root (`skills\triage\SKILL.md`, `..\.claude\agents\a.md`).
    pub path: String,
}

/// Hooks a settings file declares, per event.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct HookGroup {
    /// `user`, `project` or `local`.
    pub scope: String,
    pub event: String,
    /// How many hook commands it runs.
    pub count: u32,
    /// The first command's program name (no arguments).
    pub program: Option<String>,
}

/// One extension switch a settings file sets (never `.claude.json`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SettingSwitch {
    /// `user`, `project` or `local`.
    pub scope: String,
    /// `enabledPlugins`, `skillOverrides`, `outputStyle`, `extraKnownMarketplaces`,
    /// `deniedMcpServers`, `disabledMcpjsonServers`, `enabledMcpjsonServers`, or a flag
    /// (`syncClaudeAiSkills`, `syncClaudeAiPlugins`, `disableBundledSkills`,
    /// `disableClaudeAiConnectors`, `enableAllProjectMcpServers`).
    pub key: String,
    /// The plugin id, skill, server or marketplace name it is about (none for a flag).
    pub name: Option<String>,
    /// `true`, `false`, a skill state, a style name, or `autoUpdate:true|false|unset`.
    pub value: String,
}

/// What the account's (and project's) folders and settings files say, read on open.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LibraryFiles {
    pub at: Timestamp,
    pub files: Vec<ExtensionFile>,
    pub hooks: Vec<HookGroup>,
    pub switches: Vec<SettingSwitch>,
    /// Settings files or folders that could not be read (names only).
    pub unreadable: Vec<String>,
    /// A list was cut at its cap.
    pub truncated: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiers_come_from_the_vendor_org_only() {
        assert_eq!(tier(OFFICIAL_NAME, "github", Some(OFFICIAL_SOURCE)), MarketplaceTier::Official);
        assert_eq!(
            tier(COMMUNITY_NAME, "github", Some("anthropics/claude-plugins-community")),
            MarketplaceTier::Community
        );
        assert_eq!(
            tier("anthropic-agent-skills", "git", Some("https://github.com/Anthropics/skills.git")),
            MarketplaceTier::Official
        );
        // The official name from anyone else is third-party.
        assert_eq!(tier(OFFICIAL_NAME, "github", Some("someone/claude-plugins-official")), MarketplaceTier::ThirdParty);
        assert_eq!(tier(OFFICIAL_NAME, "url", Some("https://evil.invalid/anthropics/x")), MarketplaceTier::ThirdParty);
        assert_eq!(tier("acme-tools", "directory", Some(r"C:\m")), MarketplaceTier::ThirdParty);
        assert_eq!(tier("org-library", "claudeai", None), MarketplaceTier::Account);
        assert!(auto_update_default(OFFICIAL_NAME, MarketplaceTier::Official));
        assert!(!auto_update_default("knowledge-work-plugins", MarketplaceTier::Official));
        assert!(!auto_update_default("acme-tools", MarketplaceTier::ThirdParty));
        assert!(!auto_update_default(COMMUNITY_NAME, MarketplaceTier::Community));
        assert!(auto_update_default("org-library", MarketplaceTier::Account));
    }

    #[test]
    fn names_sources_and_hashes_are_checked() {
        for ok in ["acme-tools", "claude-plugins-official", "a.b_c"] {
            assert!(is_marketplace_name(ok), "{ok}");
        }
        for bad in ["", "-x", ".x", "a b", "a/b", &"x".repeat(101)] {
            assert!(!is_marketplace_name(bad), "{bad:?}");
        }
        for ok in ["acme/tools", "https://example.invalid/m.git", r"C:\My Markets\m", "git@host:a/b.git"] {
            assert!(is_marketplace_source(ok), "{ok}");
        }
        for bad in ["", "--claudeai", "-y", " acme/tools", "a\nb", "a\u{1b}b", &"x".repeat(501)] {
            assert!(!is_marketplace_source(bad), "{bad:?}");
        }
        assert!(is_sha256(&"a".repeat(64)));
        assert!(!is_sha256(&"A".repeat(64)) && !is_sha256(&"a".repeat(63)) && !is_sha256(&"g".repeat(64)));
    }

    #[test]
    fn actions_serialize_with_their_kind_and_camel_case_fields() {
        let a = LibraryAction::Install { id: "f@m".into(), scope: LibraryScope::User, accept_sha256: None };
        let v = serde_json::to_value(&a).unwrap_or_default();
        assert_eq!(v, serde_json::json!({ "kind": "install", "id": "f@m", "scope": "user", "acceptSha256": null }));
        let back: LibraryAction = serde_json::from_value(serde_json::json!({
            "kind": "uninstall", "id": "f@m", "scope": "local", "keepData": true
        }))
        .unwrap_or(a);
        assert_eq!(back, LibraryAction::Uninstall { id: "f@m".into(), scope: LibraryScope::Local, keep_data: true });
        assert!(LibraryAction::MarketplaceAdd { source: "a/b".into() }.may_use_network());
        assert!(!LibraryAction::Enable { id: "f@m".into(), scope: LibraryScope::User }.may_use_network());
        assert!(LibraryScope::Local.in_project() && !LibraryScope::User.in_project());
    }
}
