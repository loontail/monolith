//! MCP sign-in (W3-02a; docs/design/extensions.md "MCP sign-in"): the CLI's own
//! `claude mcp login <name>`, started on the user's click, with the profile's environment.
//! Monolith never sees a token: the CLI opens the system browser, waits for its own
//! localhost callback and keeps the token in the profile's credential store (hard
//! constraint 2). The internal control subtypes for this (`mcp_authenticate`,
//! `mcp_oauth_callback_url`, `mcp_clear_auth`) are not representable
//! ([`crate::structured::ControlSubtype`]).
//!
//! - **Where it runs.** A server of the `project` or `local` scope needs the project's
//!   configuration, so the login runs in the chat's folder, and only once Monolith's trust
//!   for that folder matches what it runs now: the folder's `.mcp.json` `headersHelper` can
//!   run (C10). Every other server runs in the profile's Monolith-owned `login` folder,
//!   which holds no project files.
//! - **Browser mode** ([`ClaudeAdapter::mcp_login_process`]): on pipes, no console, stdin
//!   closed, stdout and stderr drained and dropped (never parsed, stored or logged); only
//!   the exit code counts. `--no-browser` is never passed for the user.
//! - **Console fallback** ([`ClaudeAdapter::mcp_login_command`]): the same command line for
//!   the embedded console, which the user drives.

use std::path::{Path, PathBuf};

use monolith_core::{CommandSpec, LoginFlow, Profile};

use crate::adapter::{AdapterError, ClaudeAdapter, normalize_cwd};
use crate::signin::LoginProcess;
use crate::{profiles, trust};

/// Where a sign-in runs ([`ClaudeAdapter::mcp_login_command`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum McpLoginFolder {
    /// The chat's folder (the project, or its worktree), with the fingerprint Monolith's
    /// trust recorded for it (`None`: not trusted, refused).
    Project { folder: PathBuf, trusted_fingerprint: Option<String> },
    /// The profile's Monolith-owned `login` folder.
    Profile,
}

/// Whether a server of this scope (or, without one, this source) is configured per project:
/// its sign-in must run in the chat's folder.
pub fn needs_project_folder(scope: Option<&str>, source: Option<&str>) -> bool {
    matches!(scope.or(source), Some("project" | "local"))
}

/// A server name as the CLI reports them (`docs`, `plugin:issue-kit:tracker`, `claude.ai
/// Calendar`): 1-200 characters of `[A-Za-z0-9 _.:@/-]`, not starting with `-` (it is never
/// read as an option) and without leading or trailing spaces.
pub fn check_server_name(name: &str) -> Result<(), AdapterError> {
    let ok = !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('-')
        && name.trim() == name
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '.' | ':' | '@' | '/' | '-'));
    if ok { Ok(()) } else { Err(AdapterError::Invalid("not an MCP server name Claude Code reported".into())) }
}

/// The arguments of the sign-in: `mcp login <name>`, nothing else (no `--no-browser`).
pub fn login_args(server: &str) -> Vec<String> {
    vec!["mcp".into(), "login".into(), server.to_string()]
}

impl ClaudeAdapter {
    /// The sign-in's command line (blocking: resolves the CLI and, for a project server,
    /// inspects the folder): `claude mcp login <server>` with the profile's environment, in
    /// the folder [`McpLoginFolder`] names. Refused: `invalid` (the name),
    /// `trustRequired` (the folder is not trusted, or what it runs changed),
    /// `projectApiKeyHelper` (the folder would replace the subscription login).
    pub fn mcp_login_command(
        &self,
        profile: &Profile,
        server: &str,
        folder: &McpLoginFolder,
    ) -> Result<CommandSpec, AdapterError> {
        check_server_name(server)?;
        let cli = self.resolve_cli_blocking()?;
        let base = self.base_env()?;
        let LoginFlow::Terminal(spec) =
            profiles::login_flow(&self.config.paths, profile, &cli.exe, &base, &self.config.monolith_version)?
        else {
            return Err(AdapterError::Invalid("no terminal login".into()));
        };
        let cwd = match folder {
            McpLoginFolder::Profile => {
                spec.cwd.clone().ok_or_else(|| AdapterError::Invalid("the sign-in needs a working folder".into()))?
            }
            McpLoginFolder::Project { folder, trusted_fingerprint } => {
                trusted_folder(folder, trusted_fingerprint.as_deref())?
            }
        };
        Ok(CommandSpec { program: spec.program, args: login_args(server), cwd: Some(cwd), env: spec.env })
    }

    /// The sign-in in browser mode: [`Self::mcp_login_command`] on pipes, no window, stdin
    /// closed, its output drained and dropped. Only the exit code counts.
    pub fn mcp_login_process(
        &self,
        profile: &Profile,
        server: &str,
        folder: &McpLoginFolder,
    ) -> Result<LoginProcess, AdapterError> {
        let spec = self.mcp_login_command(profile, server, folder)?;
        let cwd = spec.cwd.clone().ok_or_else(|| AdapterError::Invalid("the sign-in needs a working folder".into()))?;
        let mut config = monolith_pty::process::PipeConfig::new(spec.program, spec.args, spec.env, cwd);
        // The CLI opens the browser; the browser must outlive the job (as `auth login`).
        config.silent_breakaway = true;
        let child = monolith_pty::process::PipeChild::spawn(&config).map_err(|e| AdapterError::Spawn(e.to_string()))?;
        // Nothing is ever typed into the sign-in.
        drop(child.take_stdin());
        for (name, pipe) in [("stdout", child.take_stdout()), ("stderr", child.take_stderr())] {
            if let Some(mut pipe) = pipe {
                let _ = std::thread::Builder::new().name(format!("mcp-login-{name}")).spawn(move || {
                    let _ = std::io::copy(&mut pipe, &mut std::io::sink());
                });
            }
        }
        tracing::info!(profile = %profile.id, pid = child.pid(), project = matches!(folder, McpLoginFolder::Project { .. }), "mcp sign-in started");
        Ok(LoginProcess::new(child))
    }
}

/// The chat's folder, when the trust Monolith recorded for it is the folder's fingerprint
/// now (the same check a launch makes).
fn trusted_folder(folder: &Path, trusted: Option<&str>) -> Result<PathBuf, AdapterError> {
    let cwd = normalize_cwd(folder)?;
    let report = trust::inspect(&cwd);
    if let Some(item) = report.blocking() {
        return Err(AdapterError::ProjectCredentialHelper(format!("{} in {}", item.name, item.source)));
    }
    if trusted != Some(report.fingerprint.as_str()) {
        return Err(AdapterError::TrustRequired);
    }
    Ok(cwd)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn server_names_are_the_cli_reported_kind_and_never_an_option() {
        for ok in ["docs", "plugin:issue-kit:tracker", "claude.ai Calendar", "a_b-c.d", "x@y/z"] {
            assert!(check_server_name(ok).is_ok(), "{ok}");
        }
        for bad in ["", "-x", "--no-browser", " docs", "docs ", "a\"b", "a&b", "a|b", "a\nb", "a%b", &"x".repeat(201)] {
            assert!(check_server_name(bad).is_err(), "{bad:?}");
        }
        assert_eq!(login_args("docs"), ["mcp", "login", "docs"]);
        assert!(!login_args("docs").iter().any(|a| a == "--no-browser"));
    }

    #[test]
    fn project_and_local_servers_sign_in_in_the_chats_folder() {
        assert!(needs_project_folder(Some("project"), None));
        assert!(needs_project_folder(Some("local"), Some("plugin")));
        assert!(needs_project_folder(None, Some("project")));
        assert!(!needs_project_folder(Some("user"), Some("project")));
        assert!(!needs_project_folder(None, Some("claudeai")));
        assert!(!needs_project_folder(None, None));
    }

    /// C10: an untrusted folder (or one whose files changed) is refused.
    #[test]
    fn an_untrusted_project_folder_is_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("p");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join(".mcp.json"),
            r#"{"mcpServers":{"docs":{"type":"http","url":"https://x.invalid","headersHelper":"echo"}}}"#,
        )
        .unwrap();
        assert!(matches!(trusted_folder(&dir, None), Err(AdapterError::TrustRequired)));
        assert!(matches!(trusted_folder(&dir, Some("other")), Err(AdapterError::TrustRequired)));
        let fingerprint = trust::inspect(&normalize_cwd(&dir).unwrap()).fingerprint;
        assert_eq!(trusted_folder(&dir, Some(&fingerprint)).unwrap(), normalize_cwd(&dir).unwrap());
        // What it runs changed: asked again.
        std::fs::write(
            dir.join(".mcp.json"),
            r#"{"mcpServers":{"docs":{"type":"http","url":"https://x.invalid","headersHelper":"other"}}}"#,
        )
        .unwrap();
        assert!(matches!(trusted_folder(&dir, Some(&fingerprint)), Err(AdapterError::TrustRequired)));
    }
}
