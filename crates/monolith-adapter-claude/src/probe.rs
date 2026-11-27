//! Probes: a chat launch without a message, on the user's click, that asks the CLI one thing and
//! ends ([`crate::extprobe`] asks for MCP servers; here, for the account's plan usage). The same
//! [`ClaudeAdapter::open_chat`] path runs, so the trust gate, the managed policy, the Appendix B
//! environment, the generated settings, the identity check, the locks and the profile cap all
//! apply unchanged. Nothing is stored, and no user message is ever written.
//!
//! **Plan usage** (docs/design/redesign/accounts-settings.md 6.5): "Check" at an account none of
//! whose chats runs. The process runs in the account's own folder (no project), asks `get_usage`
//! and ends, whatever was answered, at most [`USAGE_WINDOW`] after it started.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use monolith_core::{
    CoreError, Profile, Project, ProjectId, ProviderId, Session, SessionStatus, StartSession, VendorSessionRef,
};
use serde_json::Value;

use crate::adapter::{AdapterError, ClaudeAdapter, error_code, new_session_id, new_vendor_session_id};
use crate::extcli::ExtFolder;
use crate::identity;
use crate::structured::{ChatRequest, ChatSession, ReadGrant, UserAction};

/// How long a usage probe may take once its process started.
pub const USAGE_WINDOW: Duration = Duration::from_secs(10);

impl ClaudeAdapter {
    /// A chat that is never stored, in `cwd`.
    pub(crate) fn probe_chat(
        self: &Arc<Self>,
        profile: &Profile,
        cwd: PathBuf,
        trusted: String,
    ) -> Result<ChatSession, AdapterError> {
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
                profile_id: None,
            }],
            title: String::new(),
            status: SessionStatus::Starting,
            parent_session_id: None,
            created_at: now,
            archived: false,
            started_identity: profile.identity_pin.as_ref().map(identity::pin_fingerprint),
            fork: None,
            moves: Vec::new(),
        };
        self.open_chat(ChatRequest {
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
        })
    }

    /// The plan usage of `profile`, from a process of its own (module docs). Refused before
    /// anything starts: `trustRequired`, `notSignedIn`, `policyVersionBlocked`, `profileBusy`.
    pub async fn usage_probe(self: &Arc<Self>, by: &UserAction, profile: &Profile) -> Result<Value, CoreError> {
        let (cwd, trusted) = {
            let (me, p) = (Arc::clone(self), profile.clone());
            tokio::task::spawn_blocking(move || me.probe_folder(&p, &ExtFolder::Account))
                .await
                .map_err(|e| AdapterError::Io(e.to_string()))??
        };
        let chat = self.probe_chat(profile, cwd, trusted)?;
        tracing::info!(profile = %profile.id, by = by.command(), "usage probe started");
        let asked = async {
            chat.launch().await?;
            loop {
                match chat.plan_usage(ReadGrant::from(by)).await {
                    // Until the process is ready.
                    Err(e) if error_code(&e) == Some("notRunning") && chat.is_running() => {
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                    answer => return answer,
                }
            }
        };
        let answer = match tokio::time::timeout(USAGE_WINDOW, asked).await {
            Ok(answer) => answer,
            Err(_) => Err(AdapterError::Refused("Claude Code did not answer in time".into()).into_core()),
        };
        // Whatever happened: no process of the probe outlives the click.
        chat.close().await;
        let _ = chat.wait_stopped(Duration::from_secs(5)).await;
        tracing::info!(profile = %profile.id, answered = answer.is_ok(), "usage probe ended");
        answer
    }
}
