//! Probes: a chat launch without a message, on the user's click, that asks the CLI one thing and
//! ends ([`crate::extprobe`] asks for MCP servers; here, for the account's plan usage). The same
//! [`ClaudeAdapter::open_chat`] path runs, so the trust gate, the managed policy, the environment
//! (docs/constraints.md Appendix B), the generated settings, the identity check, the locks and the
//! profile cap all apply unchanged. Nothing is stored, and no user message is ever written.
//!
//! **Plan usage**: "Check" at an account none of
//! whose chats runs. The process runs in the account's own folder (no project), asks `get_usage`
//! and ends, whatever was answered, at most [`USAGE_WINDOW`] after it started.
//!
//! **Models**: the model menu opened for an account no chat of which has reported its catalog yet
//! (a new account, or one a chat just moved to). The process runs in the account's own folder,
//! answers `initialize` with its catalog and ends, at most [`MODELS_WINDOW`] after it started.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use monolith_core::{
    CoreError, EventKind, Profile, Project, ProjectId, ProviderId, Session, SessionHandle, SessionStatus, StartSession,
    VendorSessionRef,
};
use serde_json::Value;

use crate::adapter::{AdapterError, ClaudeAdapter, error_code, new_session_id, new_vendor_session_id};
use crate::extcli::ExtFolder;
use crate::identity;
use crate::structured::{ChatRequest, ChatSession, ReadGrant, UserAction};

/// How long a usage probe may take once its process started.
pub const USAGE_WINDOW: Duration = Duration::from_secs(10);
/// How long a models probe may take once its process started.
pub const MODELS_WINDOW: Duration = Duration::from_secs(15);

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

    /// The model catalog of `profile`, from a process of its own (module docs): the cleaned
    /// entries of its `initialize` answer (`stream::models`). Refused before anything starts:
    /// `trustRequired`, `notSignedIn`, `policyVersionBlocked`, `profileBusy`; after it started,
    /// when the CLI named no models in time.
    pub async fn models_probe(self: &Arc<Self>, by: &UserAction, profile: &Profile) -> Result<Vec<Value>, CoreError> {
        let (cwd, trusted) = {
            let (me, p) = (Arc::clone(self), profile.clone());
            tokio::task::spawn_blocking(move || me.probe_folder(&p, &ExtFolder::Account))
                .await
                .map_err(|e| AdapterError::Io(e.to_string()))??
        };
        let chat = self.probe_chat(profile, cwd, trusted)?;
        // Before the launch: the probe's events wait for it from its first.
        let mut events = chat.events();
        tracing::info!(profile = %profile.id, by = by.command(), "models probe started");
        let asked = async {
            chat.launch().await?;
            Ok::<_, CoreError>(catalog_of(&mut events).await)
        };
        let answer = match tokio::time::timeout(MODELS_WINDOW, asked).await {
            Ok(Ok(Some(models))) if !models.is_empty() => Ok(models),
            Ok(Err(e)) => Err(e),
            Ok(_) | Err(_) => Err(AdapterError::Refused("Claude Code did not name its models".into()).into_core()),
        };
        // Whatever happened: no process of the probe outlives the click.
        chat.close().await;
        let _ = chat.wait_stopped(Duration::from_secs(5)).await;
        tracing::info!(profile = %profile.id, models = answer.as_ref().map_or(0, Vec::len), "models probe ended");
        answer
    }
}

/// The catalog among a chat's events: the `modelsChanged` of its `initialize` answer, which comes
/// right after that answer's `sessionCatalogChanged`; `None` when the answer had none, or the
/// events ended first.
async fn catalog_of(events: &mut monolith_core::EventStream) -> Option<Vec<Value>> {
    let mut answered = false;
    while let Some(e) = std::future::poll_fn(|cx| events.as_mut().poll_next(cx)).await {
        if e.kind == EventKind::Other("modelsChanged".into()) {
            return e.payload["models"].as_array().cloned();
        }
        if answered {
            return None;
        }
        answered = e.kind == EventKind::SessionCatalogChanged;
    }
    None
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use monolith_core::{Event, EventSource, SessionId, Timestamp};
    use serde_json::json;

    use super::*;

    fn stream(kinds: Vec<(EventKind, Value)>) -> monolith_core::EventStream {
        struct Items(std::vec::IntoIter<Event>);
        impl futures_core::Stream for Items {
            type Item = Event;
            fn poll_next(
                mut self: std::pin::Pin<&mut Self>,
                _: &mut std::task::Context<'_>,
            ) -> std::task::Poll<Option<Event>> {
                std::task::Poll::Ready(self.0.next())
            }
        }
        let events: Vec<Event> = kinds
            .into_iter()
            .map(|(kind, payload)| Event::new(SessionId::new("p"), Timestamp(1), kind, EventSource::Stream, payload))
            .collect();
        Box::pin(Items(events.into_iter()))
    }

    #[tokio::test]
    async fn the_catalog_is_the_one_the_initialize_answer_names() {
        let models = json!([{ "value": "opus" }, { "value": "haiku" }]);
        let mut named = stream(vec![
            (EventKind::Other("processStarted".into()), json!({})),
            (EventKind::SessionCatalogChanged, json!({})),
            (EventKind::Other("modelsChanged".into()), json!({ "models": models })),
        ]);
        assert_eq!(catalog_of(&mut named).await.unwrap().len(), 2);
        // An answer without models says so at once: nothing is waited for.
        let mut none = stream(vec![
            (EventKind::SessionCatalogChanged, json!({})),
            (EventKind::Other("statusChanged".into()), json!({})),
            (EventKind::Other("modelsChanged".into()), json!({ "models": models })),
        ]);
        assert_eq!(catalog_of(&mut none).await, None);
        assert_eq!(catalog_of(&mut stream(Vec::new())).await, None);
    }
}
