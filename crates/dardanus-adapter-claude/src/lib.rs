//! dardanus-adapter-claude: the Claude Code adapter.
//!
//! Static parts (docs/brief.md §4-§5, Appendix A and B, corrected by
//! docs/research/verification-2026-11-22*):
//!
//! - [`detect`]: install candidates, `claude --version` with a clean environment, version gate.
//! - [`env`]: the Appendix B child environment built from the user's default block.
//! - [`profiles`]: profile folders with a protected DACL, retention pin, login flow, skip list.
//! - [`auth`]: `claude auth status --json` and the identity check before every launch.
//! - [`identity`]: identity pins (salted e-mail hash, organization) and their comparison.
//! - [`plugin`]: the per-session runtime folder (bridge plugin, mod, `--settings` file).
//! - [`choices`]: a chat's extension choices as settings keys and live maps, and the
//!   profile's installed plugins (`claude plugin list --json`).
//! - [`extcli`]: the extension library through the CLI's own `plugin`, `plugin marketplace`
//!   and `mcp list` commands (typed, guarded, one at a time per account).
//! - [`extfiles`]: the account's and the project's extension folders and settings keys,
//!   read when the library opens (no process, no credential file, no link followed).
//! - [`extmcp`]: adding, signing out of and removing MCP servers through the CLI's own
//!   commands, with the configuration on stdin (W4-07).
//! - [`extprobe`]: the MCP probe, a chat launch without a message, on a click.
//! - [`mcp_registry`]: registry entries (hostile text) mapped to servers Claude Code can
//!   start, pinned (W4-07; the requests are the desktop's, on a click).
//! - [`mapper`]: hook and statusline payloads to normalized events and interaction cards.
//! - [`gate`]: the input gate state machine and the text writer rules.
//! - [`platform`]: Windows helpers (protected DACL, environment block, argument quoting).
//! - [`policy`]: the read-only managed-policy reader and its key table (brief §A.10).
//! - [`runner`]: the injectable command runner used by `detect` and `auth`.
//! - [`vendor`]: checks for vendor conversation ids and transcript paths (Resume targets).
//!
//! Runtime (docs/design/session-runtime.md):
//!
//! - [`adapter`]: [`ClaudeAdapter`] and the `AgentAdapter` implementation; start/resume.
//! - [`session`]: [`ClaudeSession`], the per-session event pipeline, input, answers, stop.
//! - [`hub`]: the app-wide bridge and the dispatcher that routes its messages by session.
//! - [`locks`]: conversation locks, the per-profile cap, per-profile CLI serialization.
//! - [`console`]: pseudo-console spawns with the bundled ConPTY and the inbox fallback.
//! - [`signin`]: add profile, login command, "Check sign-in", default-login adoption,
//!   logout, removal.
//! - [`reports`]: each profile's last reported CLI version and capabilities (gating before
//!   a process's first init, the CLI-version notice).
//! - [`bypass`]: when a chat may use bypass permissions (any folder, with the per-chat
//!   opt-in, where policy allows; ADR 0011).
//! - [`attachments`]: images of chats (user attachments, tool-result images) stored by
//!   content hash with thumbnails, caps and the eviction order.
//!
//! Nothing here reads credential or account files or talks to the network (hard
//! constraints 2 and 12). PTY writes happen only in [`session`], from user actions
//! (hard constraint 4); bridge input never writes or answers (hard constraint 11).

pub mod adapter;
pub mod attachments;
pub mod auth;
pub mod bypass;
pub mod capture;
pub mod choices;
pub mod console;
pub mod detect;
pub mod env;
pub mod extcli;
pub mod extfiles;
pub mod extmcp;
pub mod extprobe;
pub mod gate;
pub mod hub;
pub mod identity;
pub mod locks;
pub mod mapper;
pub mod mcp_login;
pub mod mcp_registry;
pub mod platform;
pub mod plugin;
pub mod policy;
pub mod profiles;
pub mod reports;
pub mod runner;
pub mod session;
pub mod signin;
pub mod stream;
pub mod structured;
pub mod trust;
pub mod vendor;

pub use adapter::{AdapterConfig, AdapterError, BaseEnv, ClaudeAdapter, LaunchRequest, SharedAdapter};
pub use hub::BridgeHub;
pub use session::{ClaudeSession, SessionOptions};

/// The provider id of this adapter.
pub const PROVIDER_ID: &str = "claude";
