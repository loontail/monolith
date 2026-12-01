//! monolith-adapter-claude: the Claude Code adapter.
//!
//! Static parts:
//!
//! - [`detect`]: install candidates, `claude --version` with a clean environment, version gate.
//! - [`env`]: the child environment (docs/constraints.md Appendix B) built from the user's default block.
//! - [`profiles`]: profile folders with a protected DACL, retention pin, login flow, skip list.
//! - [`auth`]: `claude auth status --json` and the identity check before every launch.
//! - [`identity`]: identity pins (salted e-mail hash, organization) and their comparison.
//! - [`facts`]: an account's e-mail and organization name from a chat's `initialize` and from
//!   `auth status`, in memory only.
//! - [`plugin`]: the per-session runtime folder (bridge plugin, `--settings` file).
//! - [`choices`]: a chat's extension choices as settings keys and a live map.
//! - [`command_line`]: what of an MCP server's or a hook's command line may be shown.
//! - [`context_files`]: what the settings files say about a chat's hooks, skills, servers and
//!   plugins (names and places).
//! - [`extcli`]: the extension library through the CLI's own `plugin`, `plugin marketplace`
//!   and `mcp list` commands (typed, guarded, one at a time per account).
//! - [`extfiles`]: the account's and the project's extension folders and settings keys,
//!   read when the library opens (no process, no credential file, no link followed).
//! - [`extmcp`]: adding, signing out of and removing MCP servers through the CLI's own
//!   commands, with the configuration on stdin.
//! - [`probe`], [`extprobe`]: probes, a chat launch without a message, on a click.
//! - [`hooks_config`]: which hook events the user's, the organization's and the plugins' own
//!   configuration handles (names only).
//! - [`mcp_registry`]: registry entries (hostile text) mapped to servers Claude Code can
//!   start, pinned (the requests are the desktop's, on a click).
//! - [`settings_edit`], [`json_edit`]: the settings writer, one entry of one of the user's settings
//!   files per click, every other byte as it was.
//! - [`rules`]: the permission rules those files and the organization's hold.
//! - [`mapper`]: decision payloads to interaction cards and the answers to them.
//! - [`platform`]: OS helpers (protected folder: a DACL on Windows, owner-only elsewhere; plain-file
//!   open; environment block, argument quoting).
//! - [`policy`]: the read-only managed-policy reader and its key table.
//! - [`runner`]: the injectable command runner used by `detect` and `auth`.
//! - [`vendor`]: checks for vendor conversation ids and transcript paths (Resume targets).
//!
//! Runtime:
//!
//! - [`adapter`]: [`ClaudeAdapter`] and the launch steps of a chat process.
//! - [`structured`], [`stream`]: [`structured::ChatSession`], the chats, and their parser.
//! - [`session`]: what every chat process shares: its timing, its event stream, the clock.
//! - [`hub`]: the app-wide bridge and the dispatcher that routes its messages by session.
//! - [`locks`]: conversation locks, the per-profile cap, per-profile CLI serialization.
//! - [`console`]: pseudo-console spawns with the bundled ConPTY and the inbox fallback.
//! - [`signin`]: add profile, login command, "Check sign-in", default-login adoption,
//!   logout, removal.
//! - [`reports`]: each profile's last reported CLI version and capabilities (gating before
//!   a process's first init, the CLI-version notice).
//! - [`bypass`]: when a chat may use bypass permissions (any folder, with the per-chat
//!   opt-in, where policy allows).
//! - [`attachments`]: images of chats (user attachments, tool-result images) stored by
//!   content hash with thumbnails, caps and the eviction order.
//! - [`stage`]: the copy of one conversation into another account's folder, for a chat that
//!   continues there, and its undo.
//!
//! Nothing here reads credential or account files (hard constraint 2) or talks to the
//! network. Every write to a chat's stdin comes from a user action (hard constraint 4);
//! bridge input never writes or answers (hard constraint 11).

pub mod adapter;
pub mod attachments;
pub mod auth;
pub mod bypass;
pub mod capture;
pub mod choices;
pub mod command_line;
pub mod console;
pub mod context_files;
pub mod detect;
pub mod env;
pub mod extcli;
pub mod extfiles;
pub mod extmcp;
pub mod extprobe;
pub mod facts;
pub mod hooks_config;
pub mod hub;
pub mod identity;
pub mod json_edit;
pub mod locks;
pub mod mapper;
pub mod mcp_login;
pub mod mcp_registry;
pub mod platform;
pub mod plugin;
pub mod policy;
pub mod probe;
pub mod profiles;
pub mod reports;
pub mod rules;
pub mod runner;
pub mod session;
pub mod settings_edit;
pub mod signin;
pub mod skills_admin;
#[cfg(test)]
mod source_scan;
pub mod stage;
pub mod stream;
pub mod structured;
#[cfg(test)]
#[allow(clippy::panic)]
mod test_fixtures;
pub mod tools;
pub mod trust;
pub mod vendor;

pub use adapter::{AdapterConfig, AdapterError, BaseEnv, ClaudeAdapter, LaunchRequest};
pub use hub::BridgeHub;

/// The provider id of this adapter.
pub const PROVIDER_ID: &str = "claude";
