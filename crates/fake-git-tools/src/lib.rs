//! Dev-only stand-ins for the programs beside git that sign in, connect and sign, and for the
//! Git hosts' interfaces (README.md). Never shipped; no test or development run uses the real
//! ones, the Windows Credential Manager, `~/.ssh` or `~/.gitconfig`.

// A fixture that cannot start fails its test at once.
pub mod cli;
#[allow(clippy::expect_used)]
pub mod host;
pub mod oauth;
pub mod pulls;
pub mod ssh_keys;
pub mod store;
