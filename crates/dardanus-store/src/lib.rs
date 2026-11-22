//! dardanus-store: Dardanus's own SQLite database (brief 6.2, 7): migrations, the
//! append-only per-session event log, projections the UI reads (sessions, profiles,
//! projects, open interactions, rate limits), settings, and FTS5 search.
//!
//! The API is synchronous; async callers wrap calls in `spawn_blocking`. One `Store`
//! holds one connection behind a mutex (WAL mode, foreign keys on).
//!
//! CONTRACT (owned by the lead): signatures below are fixed for Phase 1; the bodies are
//! implemented by the store task.

use std::path::{Path, PathBuf};

use dardanus_core::{
    Event, InteractionRequest, Profile, ProfileId, Project, ProjectId, RateLimit, Session, SessionId, SessionStatus,
    Timestamp,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("database schema {found} is newer than this build supports ({supported})")]
    TooNew { found: u32, supported: u32 },
    #[error("invalid: {0}")]
    Invalid(String),
}

pub type Result<T> = std::result::Result<T, StoreError>;

/// State of an interaction request in the projection.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InteractionState {
    Open,
    Answered,
    /// Timed out, disconnected or the session ended: read-only (brief 8.4).
    Expired,
    HandedBack,
}

/// One row of the sidebar projection.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRow {
    pub session: Session,
    pub project_path: PathBuf,
    pub profile_label: String,
    pub profile_color: String,
    pub last_event_at: Option<Timestamp>,
    pub open_interactions: u32,
    pub running_subagents: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionFilter {
    pub profile_id: Option<ProfileId>,
    pub project_id: Option<ProjectId>,
    pub include_archived: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub session_id: SessionId,
    pub event_seq: u64,
    /// Highlighted excerpt (plain text with match markers chosen by the store).
    pub snippet: String,
    pub rank: f64,
}

pub struct Store {
    #[allow(dead_code)]
    conn: std::sync::Mutex<rusqlite::Connection>,
}

impl Store {
    /// Opens (or creates) the database file, enables WAL and foreign keys, and runs
    /// pending migrations. Refuses a schema newer than this build.
    pub fn open(path: &Path) -> Result<Store> {
        let _ = path;
        unimplemented!("store task")
    }

    /// An in-memory database with the full schema (tests).
    pub fn open_in_memory() -> Result<Store> {
        unimplemented!("store task")
    }

    pub fn schema_version(&self) -> Result<u32> {
        unimplemented!("store task")
    }

    // Settings: small JSON values by key (e.g. "ui.language", "ui.theme").
    pub fn setting_get(&self, key: &str) -> Result<Option<serde_json::Value>> {
        let _ = key;
        unimplemented!("store task")
    }
    pub fn setting_set(&self, key: &str, value: &serde_json::Value) -> Result<()> {
        let _ = (key, value);
        unimplemented!("store task")
    }

    // Profiles
    pub fn upsert_profile(&self, profile: &Profile) -> Result<()> {
        let _ = profile;
        unimplemented!("store task")
    }
    pub fn get_profile(&self, id: &ProfileId) -> Result<Option<Profile>> {
        let _ = id;
        unimplemented!("store task")
    }
    pub fn list_profiles(&self) -> Result<Vec<Profile>> {
        unimplemented!("store task")
    }
    pub fn delete_profile(&self, id: &ProfileId) -> Result<()> {
        let _ = id;
        unimplemented!("store task")
    }

    // Projects
    pub fn upsert_project(&self, project: &Project) -> Result<()> {
        let _ = project;
        unimplemented!("store task")
    }
    pub fn get_project(&self, id: &ProjectId) -> Result<Option<Project>> {
        let _ = id;
        unimplemented!("store task")
    }
    /// Finds a project by its folder (case-insensitive on Windows).
    pub fn find_project_by_path(&self, path: &Path) -> Result<Option<Project>> {
        let _ = path;
        unimplemented!("store task")
    }
    pub fn list_projects(&self) -> Result<Vec<Project>> {
        unimplemented!("store task")
    }

    // Sessions
    pub fn upsert_session(&self, session: &Session) -> Result<()> {
        let _ = session;
        unimplemented!("store task")
    }
    pub fn get_session(&self, id: &SessionId) -> Result<Option<Session>> {
        let _ = id;
        unimplemented!("store task")
    }
    pub fn list_sessions(&self, filter: &SessionFilter) -> Result<Vec<SessionRow>> {
        let _ = filter;
        unimplemented!("store task")
    }
    pub fn set_session_status(&self, id: &SessionId, status: SessionStatus) -> Result<()> {
        let _ = (id, status);
        unimplemented!("store task")
    }
    pub fn set_session_title(&self, id: &SessionId, title: &str) -> Result<()> {
        let _ = (id, title);
        unimplemented!("store task")
    }
    pub fn set_session_archived(&self, id: &SessionId, archived: bool) -> Result<()> {
        let _ = (id, archived);
        unimplemented!("store task")
    }
    /// Deletes a session, its events, interactions and search rows.
    pub fn delete_session(&self, id: &SessionId) -> Result<()> {
        let _ = id;
        unimplemented!("store task")
    }

    // Event log: append-only per session.
    /// Appends `event`, assigning the next per-session `seq` (written back into `event`).
    pub fn append_event(&self, event: &mut Event) -> Result<u64> {
        let _ = event;
        unimplemented!("store task")
    }
    /// Events of a session with `seq > after_seq`, in order, at most `limit`.
    pub fn events_after(&self, session: &SessionId, after_seq: u64, limit: u32) -> Result<Vec<Event>> {
        let _ = (session, after_seq, limit);
        unimplemented!("store task")
    }

    // Interaction projection
    pub fn upsert_interaction(&self, request: &InteractionRequest, state: InteractionState) -> Result<()> {
        let _ = (request, state);
        unimplemented!("store task")
    }
    /// Open requests, of one session or (None) of all sessions: the Inbox (brief 8.2).
    pub fn open_interactions(&self, session: Option<&SessionId>) -> Result<Vec<InteractionRequest>> {
        let _ = session;
        unimplemented!("store task")
    }

    // Rate limits: latest value per profile and window wins (brief 8.6).
    pub fn upsert_rate_limit(&self, limit: &RateLimit) -> Result<()> {
        let _ = limit;
        unimplemented!("store task")
    }
    pub fn rate_limits(&self, profile: &ProfileId) -> Result<Vec<RateLimit>> {
        let _ = profile;
        unimplemented!("store task")
    }

    // Search (FTS5 over prompts and agent text across all sessions and profiles).
    pub fn index_text(&self, session: &SessionId, event_seq: u64, text: &str) -> Result<()> {
        let _ = (session, event_seq, text);
        unimplemented!("store task")
    }
    pub fn search(&self, query: &str, limit: u32) -> Result<Vec<SearchHit>> {
        let _ = (query, limit);
        unimplemented!("store task")
    }

    /// Retention: deletes events, search rows and closed interactions older than
    /// `before` for sessions of `profile` (brief 5.6). Returns deleted event count.
    pub fn purge_older_than(&self, profile: &ProfileId, before: Timestamp) -> Result<u64> {
        let _ = (profile, before);
        unimplemented!("store task")
    }
}
