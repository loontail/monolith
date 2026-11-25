//! Hook runs in a chat's event log (CT-2; docs/design/chat-structured.md §2): hooks run with
//! every tool call, so a long chat would store them without end. Its log keeps the newest
//! [`KEPT`] and is trimmed to them every [`TRIMMED_EVERY`] runs.

use std::sync::atomic::{AtomicU32, Ordering};

use monolith_core::{EventKind, SessionId};
use monolith_store::{Store, StoreError};

/// The hook runs a chat's event log keeps.
const KEPT: u32 = 1_000;
const TRIMMED_EVERY: u32 = 100;

/// The hook runs stored for an open chat since it was opened.
#[derive(Debug, Default)]
pub(super) struct HookRuns(AtomicU32);

impl HookRuns {
    /// A run was stored. The first one trims too: the chat may have been opened and closed
    /// often, with fewer than [`TRIMMED_EVERY`] runs each time.
    pub(super) fn stored(&self, db: &Store, session: &SessionId) -> Result<(), StoreError> {
        let count = self.0.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
        if count == 1 || count.is_multiple_of(TRIMMED_EVERY) {
            let gone = db.cap_kind(session, &EventKind::HookRun, KEPT)?;
            if gone > 0 {
                tracing::debug!(%session, gone, "older hook runs left the event log");
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::{
        Event, EventSource, PolicyFlags, Profile, ProfileId, Project, ProjectId, ProviderId, Session, SessionStatus,
        Timestamp,
    };
    use serde_json::json;

    use super::*;

    /// A database with the chat `s1`.
    fn database() -> Store {
        let db = Store::open_in_memory().unwrap();
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f9fd5".into(),
            home_dir: None,
            env_allowlist: vec![],
            identity_pin: None,
            policy_flags: PolicyFlags::default(),
            created_at: Timestamp(1),
        };
        db.upsert_profile(&profile).unwrap();
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: r"C:\p1".into(), repo: None };
        db.upsert_project(&project).unwrap();
        let session = Session {
            id: SessionId::new("s1"),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id,
            project_id: project.id,
            worktree_id: None,
            vendor_sessions: vec![],
            title: "Demo".into(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
        };
        db.upsert_session(&session).unwrap();
        db
    }

    fn append(db: &Store, kind: EventKind, n: u32) {
        let payload = json!({ "hookId": format!("h{n}") });
        let mut e = Event::new(SessionId::new("s1"), Timestamp(i64::from(n)), kind, EventSource::Stream, payload);
        db.append_event(&mut e).unwrap();
    }

    fn ids(db: &Store, kind: &EventKind) -> Vec<String> {
        let events = db.events_after(&SessionId::new("s1"), 0, 10_000).unwrap();
        let of_kind = events.iter().filter(|e| e.kind == *kind);
        of_kind.map(|e| e.payload["hookId"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn a_chat_keeps_its_newest_thousand_hook_runs() {
        let db = database();
        let runs = HookRuns::default();
        for n in 1..=1_200 {
            if n % 10 == 0 {
                append(&db, EventKind::ToolCallFinished, n);
            }
            append(&db, EventKind::HookRun, n);
            runs.stored(&db, &SessionId::new("s1")).unwrap();
            if n % 100 == 99 {
                let kept = ids(&db, &EventKind::HookRun).len();
                assert!(kept < 1_100, "{kept} after {n}");
            }
        }
        let kept = ids(&db, &EventKind::HookRun);
        assert_eq!(kept.len(), 1_000);
        assert_eq!((kept[0].as_str(), kept[999].as_str()), ("h201", "h1200"));
        assert_eq!(ids(&db, &EventKind::ToolCallFinished).len(), 120, "nothing else goes");

        // Opened again and again with a few runs each time, the log does not grow.
        for n in 0..50 {
            let runs = HookRuns::default();
            for m in 1..=60 {
                append(&db, EventKind::HookRun, 2_000 + 60 * n + m);
                runs.stored(&db, &SessionId::new("s1")).unwrap();
            }
        }
        assert!(ids(&db, &EventKind::HookRun).len() < 1_100);
    }
}
