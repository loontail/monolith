//! The identity a chat started under (profiles.md T10): `Session.started_identity` is the
//! fingerprint of its profile's identity pin at the chat's first launch
//! (`identity::pin_fingerprint`: method, organization id and e-mail hash, hashed). The
//! adapter refuses a launch under a pin with another fingerprint (`chatIdentityChanged`),
//! so "Use the new account" never moves the profile's older chats silently. Only stored
//! values are used: nothing new is read from the CLI or the profile folder (C2).

use monolith_adapter_claude::identity::pin_fingerprint;
use monolith_core::{Profile, Session};
use monolith_store::{SessionFilter, Store};

/// The fingerprint a new chat of `profile` starts under (its pin now).
pub(crate) fn current(profile: &Profile) -> Option<String> {
    profile.identity_pin.as_ref().map(pin_fingerprint)
}

/// A chat stored before the fingerprint existed takes its profile's pin now (the first
/// launch after the upgrade); true when it changed. A chat that has one keeps it.
pub(crate) fn fill_in(session: &mut Session, profile: &Profile) -> bool {
    if session.started_identity.is_some() || session.profile_id != profile.id {
        return false;
    }
    session.started_identity = current(profile);
    session.started_identity.is_some()
}

/// Startup: every stored chat without a fingerprint gets its profile's stored pin (the
/// pin it has run under since; chats of a profile without a pin keep none). Returns how
/// many were filled in.
pub(crate) fn backfill(db: &Store) -> usize {
    let rows = match db.list_sessions(&SessionFilter { include_archived: true, ..SessionFilter::default() }) {
        Ok(rows) => rows,
        Err(e) => {
            tracing::warn!(error = %e, "cannot list sessions for the identity backfill");
            return 0;
        }
    };
    let mut filled = 0;
    for row in rows.into_iter().filter(|r| r.session.started_identity.is_none()) {
        let Ok(Some(profile)) = db.get_profile(&row.session.profile_id) else { continue };
        let mut session = row.session;
        if fill_in(&mut session, &profile) {
            match db.upsert_session(&session) {
                Ok(()) => filled += 1,
                Err(e) => tracing::warn!(error = %e, "cannot record a chat's identity"),
            }
        }
    }
    if filled > 0 {
        tracing::info!(filled, "recorded the identity of chats stored before it existed");
    }
    filled
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::{
        IdentityPin, PolicyFlags, ProfileId, Project, ProjectId, ProviderId, SessionId, SessionStatus, Timestamp,
        TransportKind,
    };

    fn profile(email_hash: Option<&str>) -> Profile {
        Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f9fd5".into(),
            home_dir: None,
            env_allowlist: vec![],
            identity_pin: email_hash.map(|h| IdentityPin {
                auth_method: "claude.ai".into(),
                config_directory: "C:\\p".into(),
                organization_id: Some("org".into()),
                email_hash: Some(h.into()),
                pinned_at: Timestamp(1),
            }),
            policy_flags: PolicyFlags::default(),
            created_at: Timestamp(1),
        }
    }

    fn session(id: &str, started: Option<&str>) -> Session {
        Session {
            id: SessionId::new(id),
            provider_id: ProviderId::new("claude"),
            profile_id: ProfileId::new("ab12cd34"),
            project_id: ProjectId::new("p1"),
            worktree_id: None,
            transport: TransportKind::StreamJson,
            vendor_sessions: vec![],
            title: String::new(),
            status: SessionStatus::Exited,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: started.map(str::to_string),
            fork: None,
        }
    }

    #[test]
    fn old_chats_take_their_profiles_pin_and_others_keep_theirs() {
        let db = Store::open_in_memory().unwrap();
        let p = profile(Some("hash-a"));
        db.upsert_profile(&p).unwrap();
        db.upsert_project(&Project { id: ProjectId::new("p1"), name: "p".into(), path: "C:\\p1".into(), repo: None })
            .unwrap();
        db.upsert_session(&session("old", None)).unwrap();
        db.upsert_session(&session("kept", Some("started-elsewhere"))).unwrap();
        assert_eq!(backfill(&db), 1);
        let old = db.get_session(&SessionId::new("old")).unwrap().unwrap();
        assert_eq!(old.started_identity, current(&p));
        let kept = db.get_session(&SessionId::new("kept")).unwrap().unwrap();
        assert_eq!(kept.started_identity.as_deref(), Some("started-elsewhere"), "never overwritten");
        assert_eq!(backfill(&db), 0, "once");

        // A profile without a pin leaves its chats without one.
        let mut unpinned = session("x", None);
        assert!(!fill_in(&mut unpinned, &profile(None)));
        assert_eq!(unpinned.started_identity, None);
        // Another account's pin gives another fingerprint.
        assert_ne!(current(&profile(Some("hash-b"))), current(&p));
    }
}
