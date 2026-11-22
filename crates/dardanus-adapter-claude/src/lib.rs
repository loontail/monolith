//! dardanus-adapter-claude: the static parts of the Claude Code adapter.
//!
//! Pure or narrowly scoped modules the session runtime calls (docs/brief.md §4-§5,
//! Appendix A and B, corrected by docs/research/verification-2026-11-22*):
//!
//! - [`detect`]: install candidates, `claude --version` with a clean environment, version gate.
//! - [`env`]: the Appendix B child environment built from the user's default block.
//! - [`profiles`]: profile folders with a protected DACL, retention pin, login flow, skip list.
//! - [`auth`]: `claude auth status --json` and the identity check before every launch.
//! - [`plugin`]: the per-session runtime folder (bridge plugin, mod, `--settings` file).
//! - [`mapper`]: hook and statusline payloads to normalized events and interaction cards.
//! - [`gate`]: the input gate state machine and the text writer rules.
//! - [`platform`]: Windows helpers (protected DACL, environment block, argument quoting).
//! - [`runner`]: the injectable command runner used by `detect` and `auth`.
//!
//! Nothing here reads credential or account files, writes to a PTY, or talks to the
//! network (hard constraints 2, 4 and 12).

pub mod auth;
pub mod detect;
pub mod env;
pub mod gate;
pub mod mapper;
pub mod platform;
pub mod plugin;
pub mod profiles;
pub mod runner;

/// The provider id of this adapter.
pub const PROVIDER_ID: &str = "claude";
