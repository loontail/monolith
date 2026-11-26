//! The MCP probe (W4-06; extensions research §3.2 "MCP servers" (2), §7, §8 item 7): the
//! servers an account has (in a project, or with no project), asked from the CLI itself
//! because the user and local scopes live in `.claude.json`, which Monolith never reads
//! (hard constraint 2).
//!
//! - **On a click only**, never when a view opens: the probe starts Claude Code for real, so
//!   the folder's hooks run and its servers start. It needs the caller's [`UserAction`].
//! - **It is a chat launch without a message.** The same [`ClaudeAdapter::open_chat`] path
//!   runs, so the trust gate, the managed policy, the Appendix B environment, the
//!   generated settings, the identity check, the locks and the profile cap all apply
//!   unchanged. Nothing is stored: the session is never in the database and its events have no
//!   reader. No user message and no answer is ever written: `initialize`, the launch's one
//!   `get_settings` readback and `mcp_status` are all it sends, and all of them only read.
//! - **Trust (C10).** A project folder runs only while Monolith's trust matches
//!   (`trustRequired`). Without a project it runs in the account's own folder, and only when
//!   the trust gate finds nothing there or above it that would run: Monolith owns that
//!   folder but never trusts anything in it for the user.
//! - **Bounded.** At most [`PROBE_WINDOW`], then the process is closed whatever it said.
//!
//! V2 has to confirm that a run without a message writes no transcript, which hooks fire
//! and what it fetches (extensions research §8 item 7).

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use monolith_core::{
    CoreError, Profile, Project, ProjectId, ProviderId, Session, SessionStatus, StartSession, VendorSessionRef,
};
use serde_json::Value;

use crate::adapter::{AdapterError, ClaudeAdapter, new_session_id, new_vendor_session_id};
use crate::extcli::ExtFolder;
use crate::structured::{ChatRequest, McpViewRead, UserAction, ViewOpen};
use crate::{identity, trust};

/// How long a probe waits for servers that are still connecting.
pub const PROBE_WINDOW: Duration = Duration::from_secs(20);

/// What a probe found.
#[derive(Clone, Debug, PartialEq)]
pub struct Probe {
    /// `McpServerView` rows ([`crate::structured`]): names, states and tools, never a
    /// server's `config`.
    pub servers: Vec<Value>,
    /// Some servers were still connecting when the window closed.
    pub pending: bool,
}

/// Whether any row is still connecting.
fn pending(servers: &[Value]) -> bool {
    servers.iter().any(|s| s.get("status").and_then(Value::as_str) == Some("pending"))
}

impl ClaudeAdapter {
    /// The folder a probe runs in and the fingerprint it may launch with (blocking): the
    /// project's recorded trust, or, for the account's own folder, the fingerprint of a folder
    /// in which nothing runs. Refused: `trustRequired`.
    fn probe_folder(&self, profile: &Profile, folder: &ExtFolder) -> Result<(PathBuf, String), AdapterError> {
        let cwd = self.ext_cwd(profile, folder)?;
        match folder {
            ExtFolder::Project { trusted_fingerprint, .. } => {
                Ok((cwd, trusted_fingerprint.clone().ok_or(AdapterError::TrustRequired)?))
            }
            ExtFolder::Account => {
                let report = trust::inspect(&cwd);
                if !report.items.is_empty() {
                    return Err(AdapterError::TrustRequired);
                }
                Ok((cwd, report.fingerprint))
            }
        }
    }

    /// Asks the CLI which MCP servers `profile` has (module docs). Refused before anything
    /// starts: `trustRequired`, `notSignedIn`, `policyVersionBlocked`, `profileBusy`.
    pub async fn ext_probe(
        self: &Arc<Self>,
        by: &UserAction,
        view: &ViewOpen,
        profile: &Profile,
        folder: &ExtFolder,
    ) -> Result<Probe, CoreError> {
        let (cwd, trusted) = {
            let (me, p, f) = (Arc::clone(self), profile.clone(), folder.clone());
            tokio::task::spawn_blocking(move || me.probe_folder(&p, &f))
                .await
                .map_err(|e| AdapterError::Io(e.to_string()))??
        };
        let now = crate::session::now();
        let project = Project { id: ProjectId::new("library-probe"), name: String::new(), path: cwd, repo: None };
        let session = Session {
            id: new_session_id()?,
            provider_id: ProviderId::new(crate::PROVIDER_ID),
            profile_id: profile.id.clone(),
            project_id: project.id.clone(),
            worktree_id: None,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: new_vendor_session_id(),
                transcript_path: None,
                started_at: now,
            }],
            title: String::new(),
            status: SessionStatus::Starting,
            parent_session_id: None,
            created_at: now,
            archived: false,
            started_identity: profile.identity_pin.as_ref().map(identity::pin_fingerprint),
            fork: None,
        };
        let chat = self.open_chat(ChatRequest {
            start: StartSession {
                session,
                profile: profile.clone(),
                project,
                worktree: None,
                permission_mode: None,
                model: None,
                effort: None,
            },
            trusted_fingerprint: Some(trusted),
            resume: false,
            ultracode: false,
            add_dirs: Vec::new(),
            bypass_opt_in: false,
            extensions: Default::default(),
            probe: true,
        })?;
        tracing::info!(profile = %profile.id, by = by.command(), "mcp probe started");
        let result = match chat.launch().await {
            Ok(()) => {
                // Asks when the process is ready, then on the view schedule (2, 5 and 15 s).
                let deadline = tokio::time::Instant::now() + PROBE_WINDOW;
                let mut opened = true;
                while tokio::time::Instant::now() < deadline {
                    let read = chat.mcp_view(view, opened).await.unwrap_or_else(|e| {
                        // Not answered: the next read goes out as if this one had not.
                        tracing::debug!(profile = %profile.id, error = %e, "an mcp probe read failed");
                        McpViewRead::default()
                    });
                    if read.asked {
                        opened = false;
                        if read.next_in_ms.is_none() {
                            break;
                        }
                    } else if !chat.is_running() {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(read.next_in_ms.unwrap_or(250).clamp(50, 1_000))).await;
                }
                match chat.mcp_servers() {
                    Some(servers) => Ok(Probe { pending: pending(&servers), servers }),
                    None => Err(AdapterError::Refused("Claude Code did not report its MCP servers".into()).into_core()),
                }
            }
            Err(e) => Err(e),
        };
        // Whatever happened: no process of the probe outlives the click.
        chat.close().await;
        let _ = chat.wait_stopped(Duration::from_secs(5)).await;
        tracing::info!(profile = %profile.id, servers = result.as_ref().map_or(0, |p| p.servers.len()), "mcp probe ended");
        result
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::pending;

    #[test]
    fn a_probe_is_pending_while_a_server_connects() {
        assert!(pending(&[json!({ "name": "a", "status": "connected" }), json!({ "name": "b", "status": "pending" })]));
        assert!(!pending(&[json!({ "name": "a", "status": "needs-auth" })]));
        assert!(!pending(&[]));
    }
}
