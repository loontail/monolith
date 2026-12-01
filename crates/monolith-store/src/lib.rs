//! monolith-store: Monolith's own SQLite database: the append-only
//! per-session event log, projections the UI reads (sessions, profiles, projects, open
//! interactions), settings, and FTS5 search.
//!
//! The API is synchronous; async callers wrap calls in `spawn_blocking`. One `Store`
//! holds one connection behind a mutex (WAL mode, foreign keys on).
//!
//! CONTRACT (owned by the lead): signatures below are fixed; the bodies are
//! implemented by the store task.
//!
//! Implementation notes:
//! - Tables: `migrations/0001_initial.sql`; the attachment index is
//!   `migrations/0003_w2-09_attachments.sql` ([`AttachmentRow`]), the browser profiles are
//!   `migrations/0007_browser_profiles.sql`. Domain structs are stored whole as JSON next to
//!   denormalized, indexed columns (ids, status, archived, timestamps, path key); one write
//!   path per table keeps the two in step.
//! - There are no migrations. A build has a database file per layout of its tables
//!   (`migrations/mod.rs`): changed SQL starts a new file, the earlier one is not read.
//! - Every write runs in an IMMEDIATE transaction, so a second connection to the same file
//!   (another process) waits on `busy_timeout` instead of failing on a lock upgrade.
//! - Deletes are idempotent; updates of a missing row return [`StoreError::NotFound`].

mod attachments;
mod browser_profiles;
mod codec;
mod fts;
mod git;
mod git_profiles;
mod migrations;
mod parked_hooks;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use monolith_core::{
    Event, EventKind, InteractionRequest, ItemId, LimitStop, Profile, ProfileId, Project, ProjectId, Session,
    SessionId, SessionStatus, Timestamp, Worktree, WorktreeId,
};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

pub use crate::attachments::{AttachmentOrigin, AttachmentRow};
pub use crate::codec::path_key;
use crate::codec::{enum_from_text, enum_text, join_tagged, now_ms, path_text, split_tagged, to_i64, to_u64};
pub use crate::git::{CommitOrder, GitFolder, GitFolderOptions, JournalRow, ProjectRepo};
pub use crate::git_profiles::GitRepoRow;
pub use crate::parked_hooks::{ParkState, ParkedHook, ParkedOf};

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    #[error("not found: {0}")]
    NotFound(String),
    /// The file's tables are not the ones this build creates.
    #[error("the database has another layout ({found:08x}, not {expected:08x})")]
    OtherLayout { found: u32, expected: u32 },
    #[error("invalid: {0}")]
    Invalid(String),
    /// Refused because rows still refer to it (a project that sessions belong to).
    #[error("{what} still has {sessions} sessions")]
    InUse { what: String, sessions: u64 },
}

pub type Result<T> = std::result::Result<T, StoreError>;

/// State of an interaction request in the projection.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InteractionState {
    Open,
    Answered,
    /// Timed out, disconnected or the session ended: read-only.
    Expired,
}

/// One row of the sidebar projection.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRow {
    pub session: Session,
    pub project_path: PathBuf,
    pub profile_label: String,
    pub profile_color: String,
    /// The latest event but hook runs, which are no activity of the chat.
    pub last_event_at: Option<Timestamp>,
    pub open_interactions: u32,
    pub running_subagents: u32,
    /// The chat is exited and its latest `statusChanged` says an app exit cut a turn or a
    /// wait (`interrupted: true`, written by the desktop's startup pass).
    pub interrupted: bool,
    /// The chat's latest turn end is a refusal at a plan limit and nothing was sent after it.
    pub limit_stop: Option<LimitStop>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionFilter {
    pub profile_id: Option<ProfileId>,
    pub project_id: Option<ProjectId>,
    pub include_archived: bool,
}

/// A chat whose texts match, by the event of its best one.
#[derive(Clone, Debug, PartialEq)]
pub struct ChatHit {
    pub session_id: SessionId,
    pub event_seq: u64,
    pub item_id: Option<ItemId>,
    pub kind: EventKind,
    pub ts: Timestamp,
    /// Highlighted excerpt (plain text with match markers chosen by the store).
    pub snippet: String,
}

/// Opens a highlighted match inside [`ChatHit::snippet`] (U+0002). Indexed text never
/// contains the markers: [`Store::index_text`] strips them.
pub const SNIPPET_MATCH_START: &str = "\u{2}";
/// Closes a highlighted match inside [`ChatHit::snippet`] (U+0003).
pub const SNIPPET_MATCH_END: &str = "\u{3}";
/// Marks text cut from either end of a snippet.
pub const SNIPPET_ELLIPSIS: &str = "\u{2026}";
/// Tokens per snippet (FTS5 allows 1-64).
const SNIPPET_TOKENS: i64 = 16;
/// A word that is everywhere matches every text: only the newest of those are ranked, so a
/// search takes milliseconds however long the history is.
const RANKED_TEXTS: i64 = 3_000;

const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

pub struct Store {
    conn: std::sync::Mutex<rusqlite::Connection>,
}

fn write_setting(conn: &Connection, key: &str, value: &serde_json::Value) -> Result<()> {
    if key.is_empty() {
        return Err(StoreError::Invalid("empty setting key".to_string()));
    }
    let text = serde_json::to_string(value)?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![key, text],
    )?;
    Ok(())
}

fn write_profile(conn: &Connection, profile: &Profile) -> Result<()> {
    if !profile.id.is_valid() {
        return Err(StoreError::Invalid(format!("profile id {:?}", profile.id.as_str())));
    }
    let data = serde_json::to_string(profile)?;
    conn.execute(
        "INSERT INTO profiles (id, provider_id, label, color, created_at, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (id) DO UPDATE SET provider_id = excluded.provider_id, label = excluded.label,
             color = excluded.color, created_at = excluded.created_at, data = excluded.data",
        params![
            profile.id.as_str(),
            profile.provider_id.as_str(),
            profile.label,
            profile.color,
            profile.created_at.0,
            data
        ],
    )?;
    Ok(())
}

impl Store {
    /// Opens (or creates) this build's database in `dir`, the data root's `db` folder. The
    /// file's name carries the layout of the tables, so a file of another layout (an earlier
    /// build's, a later one's) is neither read nor changed: it stays next to this one.
    ///
    /// The folder must exist: it is created by the caller with a protected DACL.
    pub fn open_in(dir: &Path) -> Result<Store> {
        Self::open(&dir.join(migrations::file_name()))
    }

    /// Opens (or creates) the database file, enables WAL and foreign keys, and creates the
    /// tables in an empty one. Refuses a file that is not a Monolith database (`Invalid`) and
    /// one of another layout (`OtherLayout`), both untouched.
    pub fn open(path: &Path) -> Result<Store> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let conn = Connection::open_with_flags(path, flags)?;
        conn.busy_timeout(BUSY_TIMEOUT)?;
        migrations::check(&conn)?;
        let _mode: String = conn.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get(0))?;
        Self::init(conn)
    }

    /// An in-memory database with the full schema (tests).
    pub fn open_in_memory() -> Result<Store> {
        Self::init(Connection::open_in_memory()?)
    }

    /// Whether this connection can write (tests: a full disk, a database that is locked).
    pub fn set_writable(&self, writable: bool) -> Result<()> {
        Ok(self.lock().pragma_update(None, "query_only", !writable)?)
    }

    fn init(mut conn: Connection) -> Result<Store> {
        conn.busy_timeout(BUSY_TIMEOUT)?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        let foreign_keys: bool = conn.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        if !foreign_keys {
            return Err(StoreError::Invalid("SQLite foreign keys are unavailable".to_string()));
        }
        migrations::create(&mut conn)?;
        Ok(Store { conn: Mutex::new(conn) })
    }

    /// The connection; a poisoned mutex is recovered (an interrupted transaction was
    /// rolled back when it was dropped).
    fn lock(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Runs `f` in an IMMEDIATE transaction and commits if it succeeds.
    fn write<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }

    // Settings: small JSON values by key (e.g. "ui.theme").
    pub fn setting_get(&self, key: &str) -> Result<Option<serde_json::Value>> {
        let conn = self.lock();
        let text: Option<String> =
            conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| row.get(0)).optional()?;
        Ok(text.map(|t| serde_json::from_str(&t)).transpose()?)
    }
    pub fn setting_set(&self, key: &str, value: &serde_json::Value) -> Result<()> {
        write_setting(&self.lock(), key, value)
    }
    /// The keys that start with `prefix`.
    pub fn setting_keys(&self, prefix: &str) -> Result<Vec<String>> {
        let conn = self.lock();
        let mut stmt =
            conn.prepare_cached("SELECT key FROM settings WHERE substr(key, 1, length(?1)) = ?1 ORDER BY key")?;
        let keys = stmt.query_map([prefix], |row| row.get(0))?;
        Ok(keys.collect::<rusqlite::Result<_>>()?)
    }
    /// Removes a setting (a deleted chat's options). Idempotent.
    pub fn setting_delete(&self, key: &str) -> Result<()> {
        self.lock().execute("DELETE FROM settings WHERE key = ?1", [key])?;
        Ok(())
    }

    // Profiles
    /// Inserts or replaces a profile. Ids must pass [`ProfileId::is_valid`] (they name folders).
    pub fn upsert_profile(&self, profile: &Profile) -> Result<()> {
        write_profile(&self.lock(), profile)
    }
    /// Inserts a new profile together with its settings, or nothing.
    pub fn insert_profile(&self, profile: &Profile, settings: &[(String, serde_json::Value)]) -> Result<()> {
        self.write(|conn| {
            write_profile(conn, profile)?;
            for (key, value) in settings {
                write_setting(conn, key, value)?;
            }
            Ok(())
        })
    }
    pub fn get_profile(&self, id: &ProfileId) -> Result<Option<Profile>> {
        let conn = self.lock();
        let data: Option<String> =
            conn.query_row("SELECT data FROM profiles WHERE id = ?1", [id.as_str()], |row| row.get(0)).optional()?;
        Ok(data.map(|d| serde_json::from_str(&d)).transpose()?)
    }
    /// All profiles, oldest first.
    pub fn list_profiles(&self) -> Result<Vec<Profile>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached("SELECT data FROM profiles ORDER BY created_at, id")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        rows.map(|data| Ok(serde_json::from_str(&data?)?)).collect()
    }
    /// Deletes a profile. Refused (`Invalid`) while sessions still
    /// belong to it: their history is deleted explicitly with [`Store::delete_session`].
    pub fn delete_profile(&self, id: &ProfileId) -> Result<()> {
        self.write(|conn| {
            let sessions: i64 =
                conn.query_row("SELECT count(*) FROM sessions WHERE profile_id = ?1", [id.as_str()], |row| row.get(0))?;
            if sessions > 0 {
                return Err(StoreError::Invalid(format!("profile {id} still has {sessions} sessions")));
            }
            conn.execute("DELETE FROM profiles WHERE id = ?1", [id.as_str()])?;
            Ok(())
        })
    }

    // Projects
    /// Inserts or replaces a project by id. Two projects cannot share a folder (`Invalid`).
    pub fn upsert_project(&self, project: &Project) -> Result<()> {
        let path = path_text(&project.path)?;
        let key = path_key(&project.path);
        let data = serde_json::to_string(project)?;
        self.write(|conn| {
            let owner: Option<String> =
                conn.query_row("SELECT id FROM projects WHERE path_key = ?1", [&key], |row| row.get(0)).optional()?;
            if let Some(owner) = owner.filter(|owner| owner != project.id.as_str()) {
                return Err(StoreError::Invalid(format!("folder {path} already belongs to project {owner}")));
            }
            conn.execute(
                "INSERT INTO projects (id, path, path_key, data) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (id) DO UPDATE SET path = excluded.path, path_key = excluded.path_key,
                     data = excluded.data",
                params![project.id.as_str(), path, key, data],
            )?;
            Ok(())
        })
    }
    pub fn get_project(&self, id: &ProjectId) -> Result<Option<Project>> {
        let conn = self.lock();
        let data: Option<String> =
            conn.query_row("SELECT data FROM projects WHERE id = ?1", [id.as_str()], |row| row.get(0)).optional()?;
        Ok(data.map(|d| serde_json::from_str(&d)).transpose()?)
    }
    /// Finds a project by its folder (case-insensitive on Windows).
    pub fn find_project_by_path(&self, path: &Path) -> Result<Option<Project>> {
        let conn = self.lock();
        let data: Option<String> = conn
            .query_row("SELECT data FROM projects WHERE path_key = ?1", [path_key(path)], |row| row.get(0))
            .optional()?;
        Ok(data.map(|d| serde_json::from_str(&d)).transpose()?)
    }
    /// All projects, ordered by folder.
    pub fn list_projects(&self) -> Result<Vec<Project>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached("SELECT data FROM projects ORDER BY path_key")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        rows.map(|data| Ok(serde_json::from_str(&data?)?)).collect()
    }
    /// Forgets a project: only Monolith's record goes (with its choice of a browser profile),
    /// never the folder. Refused with [`StoreError::InUse`] while sessions (archived ones
    /// included) belong to it; their history is deleted explicitly with
    /// [`Store::delete_session`]. Refused (`Invalid`) while it keeps a hook that is out of its
    /// file ([`Store::park_hook`]): it goes back first. Idempotent.
    pub fn delete_project(&self, id: &ProjectId) -> Result<()> {
        self.write(|conn| {
            let sessions: i64 =
                conn.query_row("SELECT count(*) FROM sessions WHERE project_id = ?1", [id.as_str()], |row| row.get(0))?;
            if sessions > 0 {
                return Err(StoreError::InUse { what: format!("project {id}"), sessions: to_u64(sessions, "count")? });
            }
            parked_hooks::check_none_of(conn, id)?;
            conn.execute("DELETE FROM projects WHERE id = ?1", [id.as_str()])?;
            conn.execute("DELETE FROM settings WHERE key = ?1", [browser_profiles::project_key(id.as_str())])?;
            Ok(())
        })
    }

    // Worktrees
    /// Inserts or replaces a Monolith worktree. Its project must exist (`NotFound`); two
    /// live worktrees cannot share a folder (`Invalid`), and a removed one stays removed.
    pub fn upsert_worktree(&self, worktree: &Worktree) -> Result<()> {
        let path = path_text(&worktree.path)?;
        let key = path_key(&worktree.path);
        let data = serde_json::to_string(worktree)?;
        self.write(|conn| {
            let project: Option<i64> = conn
                .query_row("SELECT 1 FROM projects WHERE id = ?1", [worktree.project_id.as_str()], |row| row.get(0))
                .optional()?;
            if project.is_none() {
                return Err(StoreError::NotFound(format!("project {}", worktree.project_id)));
            }
            if worktree.removed_at.is_none() {
                let owner: Option<String> = conn
                    .query_row("SELECT id FROM worktrees WHERE path_key = ?1 AND removed_at IS NULL", [&key], |row| {
                        row.get(0)
                    })
                    .optional()?;
                if let Some(owner) = owner.filter(|o| o != worktree.id.as_str()) {
                    return Err(StoreError::Invalid(format!("folder {path} already belongs to worktree {owner}")));
                }
                let removed: Option<Option<i64>> = conn
                    .query_row("SELECT removed_at FROM worktrees WHERE id = ?1", [worktree.id.as_str()], |row| {
                        row.get(0)
                    })
                    .optional()?;
                if matches!(removed, Some(Some(_))) {
                    return Err(StoreError::Invalid(format!("worktree {} was removed", worktree.id)));
                }
            }
            conn.execute(
                "INSERT INTO worktrees (id, project_id, path, path_key, branch, created_at, removed_at, data)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT (id) DO UPDATE SET project_id = excluded.project_id, path = excluded.path,
                     path_key = excluded.path_key, branch = excluded.branch, created_at = excluded.created_at,
                     removed_at = excluded.removed_at, data = excluded.data",
                params![
                    worktree.id.as_str(),
                    worktree.project_id.as_str(),
                    path,
                    key,
                    worktree.branch,
                    worktree.created_at.0,
                    worktree.removed_at.map(|t| t.0),
                    data
                ],
            )?;
            Ok(())
        })
    }
    pub fn get_worktree(&self, id: &WorktreeId) -> Result<Option<Worktree>> {
        let conn = self.lock();
        let data: Option<String> =
            conn.query_row("SELECT data FROM worktrees WHERE id = ?1", [id.as_str()], |row| row.get(0)).optional()?;
        Ok(data.map(|d| serde_json::from_str(&d)).transpose()?)
    }
    /// Worktrees of one project (or all), oldest first; removed ones only when asked.
    pub fn list_worktrees(&self, project: Option<&ProjectId>, include_removed: bool) -> Result<Vec<Worktree>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached(
            "SELECT data FROM worktrees
             WHERE (?1 IS NULL OR project_id = ?1) AND (?2 OR removed_at IS NULL)
             ORDER BY created_at, id",
        )?;
        let rows =
            stmt.query_map(params![project.map(ProjectId::as_str), include_removed], |row| row.get::<_, String>(0))?;
        rows.map(|data| Ok(serde_json::from_str(&data?)?)).collect()
    }
    /// Marks a worktree removed (its folder is gone); its row and its chats stay.
    pub fn set_worktree_removed(&self, id: &WorktreeId, at: Timestamp) -> Result<()> {
        self.write(|conn| {
            let data: Option<String> = conn
                .query_row("SELECT data FROM worktrees WHERE id = ?1", [id.as_str()], |row| row.get(0))
                .optional()?;
            let mut worktree: Worktree =
                serde_json::from_str(&data.ok_or_else(|| StoreError::NotFound(format!("worktree {id}")))?)?;
            if worktree.removed_at.is_none() {
                worktree.removed_at = Some(at);
            }
            conn.execute(
                "UPDATE worktrees SET removed_at = ?2, data = ?3 WHERE id = ?1",
                params![id.as_str(), worktree.removed_at.map(|t| t.0), serde_json::to_string(&worktree)?],
            )?;
            Ok(())
        })
    }
    /// The chats that run (or ran) in a worktree.
    pub fn sessions_in_worktree(&self, id: &WorktreeId) -> Result<Vec<Session>> {
        let conn = self.lock();
        let mut stmt =
            conn.prepare_cached("SELECT data FROM sessions WHERE worktree_id = ?1 ORDER BY created_at, id")?;
        let rows = stmt.query_map([id.as_str()], |row| row.get::<_, String>(0))?;
        rows.map(|data| Ok(serde_json::from_str(&data?)?)).collect()
    }

    // Sessions
    /// Inserts or replaces a session. Its profile and project must exist (`NotFound`), and
    /// an existing session keeps its profile: only [`Store::move_session`] changes it.
    pub fn upsert_session(&self, session: &Session) -> Result<()> {
        self.write(|conn| {
            let profile_exists: Option<i64> = conn
                .query_row("SELECT 1 FROM profiles WHERE id = ?1", [session.profile_id.as_str()], |row| row.get(0))
                .optional()?;
            if profile_exists.is_none() {
                return Err(StoreError::NotFound(format!("profile {}", session.profile_id)));
            }
            let project_exists: Option<i64> = conn
                .query_row("SELECT 1 FROM projects WHERE id = ?1", [session.project_id.as_str()], |row| row.get(0))
                .optional()?;
            if project_exists.is_none() {
                return Err(StoreError::NotFound(format!("project {}", session.project_id)));
            }
            let current_profile: Option<String> = conn
                .query_row("SELECT profile_id FROM sessions WHERE id = ?1", [session.id.as_str()], |row| row.get(0))
                .optional()?;
            if let Some(current) = current_profile.filter(|p| p != session.profile_id.as_str()) {
                return Err(StoreError::Invalid(format!(
                    "session {} belongs to profile {current}; its profile cannot change",
                    session.id
                )));
            }
            write_session(conn, session)
        })
    }
    /// A chat goes on in another account, or back: in one transaction the stored row must still
    /// be `expected`'s and the new account must exist (`NotFound`), `event` is appended (its seq
    /// written back, and given to a move that waits for it) and the row is written with its new
    /// account. Returns the event's seq.
    pub fn move_session(&self, session: &mut Session, expected: &ProfileId, event: &mut Event) -> Result<u64> {
        if event.session_id != session.id {
            return Err(StoreError::Invalid("the event belongs to another session".into()));
        }
        let seq = self.write(|conn| {
            let current: Option<String> = conn
                .query_row("SELECT profile_id FROM sessions WHERE id = ?1", [session.id.as_str()], |row| row.get(0))
                .optional()?;
            match current {
                None => return Err(StoreError::NotFound(format!("session {}", session.id))),
                Some(p) if p != expected.as_str() => {
                    return Err(StoreError::Invalid(format!("session {} is not in {expected} any more", session.id)));
                }
                Some(_) => {}
            }
            let target: Option<i64> = conn
                .query_row("SELECT 1 FROM profiles WHERE id = ?1", [session.profile_id.as_str()], |row| row.get(0))
                .optional()?;
            if target.is_none() {
                return Err(StoreError::NotFound(format!("profile {}", session.profile_id)));
            }
            let seq = insert_event(conn, event)?;
            if let Some(m) = session.moves.last_mut().filter(|m| m.seq == 0) {
                m.seq = seq;
            }
            write_session(conn, session)?;
            Ok(seq)
        })?;
        event.seq = seq;
        Ok(seq)
    }
    pub fn get_session(&self, id: &SessionId) -> Result<Option<Session>> {
        read_session(&self.lock(), id)
    }
    /// The sidebar projection: sessions with their profile badge, project folder, last
    /// activity and open interaction count, most recently active first.
    ///
    /// `running_subagents` is 0: the database keeps no tasks.
    pub fn list_sessions(&self, filter: &SessionFilter) -> Result<Vec<SessionRow>> {
        let open = enum_text(&InteractionState::Open)?;
        let (exited, _) = split_tagged(&SessionStatus::Exited, "state", "kind")?;
        let (status_changed, _) = split_tagged(&monolith_core::EventKind::StatusChanged, "type", "value")?;
        let (turn_failed, _) = split_tagged(&EventKind::TurnFailed, "type", "value")?;
        let (turn_completed, _) = split_tagged(&EventKind::TurnCompleted, "type", "value")?;
        let (user_prompt, _) = split_tagged(&EventKind::UserPrompt, "type", "value")?;
        let conn = self.lock();
        // `interrupted`: the latest status change of an exited chat (a backward walk of
        // its log on the primary key, usually a few rows). The limit stop: the latest prompt or
        // turn end, when it is a turn refused at a limit (the same walk, back to the turn's end
        // or, while a turn runs, to its prompt).
        let mut stmt = conn.prepare_cached(
            "SELECT s.data, p.path, pr.label, pr.color, s.last_event_at,
                    (SELECT count(*) FROM interactions i WHERE i.session_id = s.id AND i.state = ?4),
                    CASE WHEN s.status = ?5 THEN coalesce(
                        (SELECT json_extract(e.payload, '$.interrupted') = 1 FROM events e
                         WHERE e.session_id = s.id AND e.kind = ?6
                         ORDER BY e.seq DESC LIMIT 1), 0) ELSE 0 END,
                    (SELECT CASE WHEN e.kind = ?7 AND json_extract(e.payload, '$.cause') = 'limit'
                                 THEN json_object('resetsAt', json_extract(e.payload, '$.limit.resetsAt'),
                                                  'window', json_extract(e.payload, '$.limit.window')) END
                     FROM events e
                     WHERE e.session_id = s.id AND e.kind IN (?7, ?8, ?9)
                     ORDER BY e.seq DESC LIMIT 1)
             FROM sessions s
             JOIN projects p ON p.id = s.project_id
             JOIN profiles pr ON pr.id = s.profile_id
             WHERE (?1 IS NULL OR s.profile_id = ?1)
               AND (?2 IS NULL OR s.project_id = ?2)
               AND (?3 OR s.archived = 0)
             ORDER BY coalesce(s.last_event_at, s.created_at) DESC, s.id",
        )?;
        let rows = stmt.query_map(
            params![
                filter.profile_id.as_ref().map(ProfileId::as_str),
                filter.project_id.as_ref().map(ProjectId::as_str),
                filter.include_archived,
                open,
                exited,
                status_changed,
                turn_failed,
                turn_completed,
                user_prompt
            ],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, Option<i64>>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                    row.get::<_, Option<String>>(7)?,
                ))
            },
        )?;
        let mut out = Vec::new();
        for row in rows {
            let (data, path, label, color, last_event_at, open, interrupted, limit) = row?;
            out.push(SessionRow {
                session: serde_json::from_str(&data)?,
                project_path: PathBuf::from(path),
                profile_label: label,
                profile_color: color,
                last_event_at: last_event_at.map(Timestamp),
                open_interactions: u32::try_from(open).unwrap_or(u32::MAX),
                running_subagents: 0,
                interrupted: interrupted != 0,
                limit_stop: limit.as_deref().map(limit_stop_of),
            });
        }
        Ok(out)
    }
    pub fn set_session_status(&self, id: &SessionId, status: SessionStatus) -> Result<()> {
        self.update_session(id, |session| session.status = status)
    }
    pub fn set_session_title(&self, id: &SessionId, title: &str) -> Result<()> {
        self.update_session(id, |session| session.title = title.to_owned())
    }
    /// Sets the title when `replaces` says so of the stored one, in the same write; returns
    /// whether it did. A title Monolith picks (a first message's first line, a generated
    /// one) never overwrites one the user gave meanwhile.
    pub fn set_session_title_if(
        &self,
        id: &SessionId,
        title: &str,
        replaces: impl FnOnce(&str) -> bool,
    ) -> Result<bool> {
        self.write(|conn| {
            let mut session = read_session(conn, id)?.ok_or_else(|| StoreError::NotFound(format!("session {id}")))?;
            if !replaces(&session.title) {
                return Ok(false);
            }
            session.title = title.to_owned();
            write_session(conn, &session)?;
            Ok(true)
        })
    }
    pub fn set_session_archived(&self, id: &SessionId, archived: bool) -> Result<()> {
        self.update_session(id, |session| session.archived = archived)
    }
    fn update_session(&self, id: &SessionId, change: impl FnOnce(&mut Session)) -> Result<()> {
        self.write(|conn| {
            let mut session = read_session(conn, id)?.ok_or_else(|| StoreError::NotFound(format!("session {id}")))?;
            change(&mut session);
            write_session(conn, &session)
        })
    }
    /// Deletes a session, its events, interactions and search rows.
    ///
    /// Child sessions (subagents, forks) keep their `parent_session_id`. Idempotent.
    pub fn delete_session(&self, id: &SessionId) -> Result<()> {
        // events, interactions and (through events) search rows go by ON DELETE CASCADE.
        self.lock().execute("DELETE FROM sessions WHERE id = ?1", [id.as_str()])?;
        Ok(())
    }
    /// The highest event seq the session was ever given (0 before its first event; a purge
    /// does not lower it); `None` for an unknown session. A branch's fork point.
    pub fn last_seq(&self, id: &SessionId) -> Result<Option<u64>> {
        let seq: Option<i64> = self
            .lock()
            .query_row("SELECT last_seq FROM sessions WHERE id = ?1", [id.as_str()], |row| row.get(0))
            .optional()?;
        seq.map(|s| to_u64(s, "last seq")).transpose()
    }
    /// The latest stored event of `kind` in a session: its seq and item id ("Branch
    /// from here" names the latest user message).
    pub fn latest_of_kind(
        &self,
        session: &SessionId,
        kind: &monolith_core::EventKind,
    ) -> Result<Option<(u64, Option<String>)>> {
        let (kind, kind_value) = split_tagged(kind, "type", "value")?;
        let row: Option<(i64, Option<String>)> = self
            .lock()
            .prepare_cached(
                "SELECT seq, item_id FROM events
                 WHERE session_id = ?1 AND kind = ?2 AND kind_value IS ?3
                 ORDER BY seq DESC LIMIT 1",
            )?
            .query_row(params![session.as_str(), kind, kind_value], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()?;
        row.map(|(seq, item)| Ok((to_u64(seq, "event seq")?, item))).transpose()
    }

    /// The latest stored event of `kind` in a session whose item id is `item` ("Branch from
    /// here" on an answer names its text, `<messageId>:<blockIndex>`).
    pub fn event_of_item(
        &self,
        session: &SessionId,
        kind: &monolith_core::EventKind,
        item: &str,
    ) -> Result<Option<Event>> {
        let (kind, kind_value) = split_tagged(kind, "type", "value")?;
        let row = self
            .lock()
            .prepare_cached(
                "SELECT seq, ts, kind, kind_value, source, payload, raw, turn_id, item_id
                 FROM events WHERE session_id = ?1 AND kind = ?2 AND kind_value IS ?3 AND item_id = ?4
                 ORDER BY seq DESC LIMIT 1",
            )?
            .query_row(params![session.as_str(), kind, kind_value, item], EventRow::read)
            .optional()?;
        row.map(|row| row.into_event(session)).transpose()
    }

    /// Events of `kind` in a session with `seq > after_seq`, in order, at most `limit` (a branch
    /// from an answer reads the conversations the chat started after it this way).
    pub fn events_of_kind(
        &self,
        session: &SessionId,
        kind: &monolith_core::EventKind,
        after_seq: u64,
        limit: u32,
    ) -> Result<Vec<Event>> {
        let (kind, kind_value) = split_tagged(kind, "type", "value")?;
        let after = i64::try_from(after_seq).unwrap_or(i64::MAX);
        let conn = self.lock();
        let mut stmt = conn.prepare_cached(
            "SELECT seq, ts, kind, kind_value, source, payload, raw, turn_id, item_id
             FROM events WHERE session_id = ?1 AND kind = ?2 AND kind_value IS ?3 AND seq > ?4
             ORDER BY seq LIMIT ?5",
        )?;
        let rows =
            stmt.query_map(params![session.as_str(), kind, kind_value, after, i64::from(limit)], EventRow::read)?;
        rows.map(|row| row?.into_event(session)).collect()
    }

    /// Keeps the newest `keep` events of `kind` in a session and deletes the older ones with
    /// their search rows; returns how many went. For kinds a chat can produce without end
    /// (hook runs). Like a purge it leaves holes in the numbering and never lowers the last
    /// seq; the session's other events and its `last_event_at` stay.
    pub fn cap_kind(&self, session: &SessionId, kind: &monolith_core::EventKind, keep: u32) -> Result<u64> {
        let (kind, kind_value) = split_tagged(kind, "type", "value")?;
        self.write(|conn| {
            let gone = conn
                .prepare_cached(
                    "DELETE FROM events
                     WHERE session_id = ?1 AND kind = ?2 AND kind_value IS ?3
                       AND seq <= (SELECT seq FROM events
                                   WHERE session_id = ?1 AND kind = ?2 AND kind_value IS ?3
                                   ORDER BY seq DESC LIMIT 1 OFFSET ?4)",
                )?
                .execute(params![session.as_str(), kind, kind_value, i64::from(keep)])?;
            Ok(u64::try_from(gone).unwrap_or(u64::MAX))
        })
    }

    // Event log: append-only per session.
    /// Appends `event`, assigning the next per-session `seq` (written back into `event`).
    ///
    /// `seq` is max(seq)+1 of the session, and never reuses a number that a purge removed,
    /// so `events_after` cursors stay valid. The session must exist (`NotFound`).
    pub fn append_event(&self, event: &mut Event) -> Result<u64> {
        let seq = self.write(|conn| insert_event(conn, event))?;
        event.seq = seq;
        Ok(seq)
    }
    /// Events of a session with `seq > after_seq`, in order, at most `limit`.
    pub fn events_after(&self, session: &SessionId, after_seq: u64, limit: u32) -> Result<Vec<Event>> {
        self.events_between(session, after_seq, u64::MAX, limit)
    }
    /// Events of a session with `after_seq < seq <= up_to_seq`, in order, at most `limit`:
    /// a branch shows its parent's history up to the fork point this way, by reference
    /// (a purge of the parent applies to it too).
    pub fn events_between(
        &self,
        session: &SessionId,
        after_seq: u64,
        up_to_seq: u64,
        limit: u32,
    ) -> Result<Vec<Event>> {
        let after = i64::try_from(after_seq).unwrap_or(i64::MAX);
        let up_to = i64::try_from(up_to_seq).unwrap_or(i64::MAX);
        let conn = self.lock();
        let mut stmt = conn.prepare_cached(
            "SELECT seq, ts, kind, kind_value, source, payload, raw, turn_id, item_id
             FROM events WHERE session_id = ?1 AND seq > ?2 AND seq <= ?4 ORDER BY seq LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![session.as_str(), after, i64::from(limit), up_to], EventRow::read)?;
        rows.map(|row| row?.into_event(session)).collect()
    }

    // Interaction projection
    /// Inserts a request or updates its state and content (the latest call wins). The
    /// session must exist (`NotFound`); a request id cannot move to another session.
    pub fn upsert_interaction(&self, request: &InteractionRequest, state: InteractionState) -> Result<()> {
        let (kind, _) = split_tagged(&request.kind, "type", "value")?;
        let state = enum_text(&state)?;
        let data = serde_json::to_string(request)?;
        let now = now_ms();
        self.write(|conn| {
            let session_exists: Option<i64> = conn
                .query_row("SELECT 1 FROM sessions WHERE id = ?1", [request.session_id.as_str()], |row| row.get(0))
                .optional()?;
            if session_exists.is_none() {
                return Err(StoreError::NotFound(format!("session {}", request.session_id)));
            }
            let changed = conn.execute(
                "INSERT INTO interactions (id, session_id, kind, state, expires_at, created_at, updated_at, request)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)
                 ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, state = excluded.state,
                     expires_at = excluded.expires_at, updated_at = excluded.updated_at, request = excluded.request
                 WHERE interactions.session_id = excluded.session_id",
                params![
                    request.id.as_str(),
                    request.session_id.as_str(),
                    kind,
                    state,
                    request.expires_at.map(|t| t.0),
                    now,
                    data
                ],
            )?;
            if changed == 0 {
                return Err(StoreError::Invalid(format!("request {} belongs to another session", request.id)));
            }
            Ok(())
        })
    }
    /// Open requests, of one session or (None) of all sessions: the Inbox.
    ///
    /// Oldest first. The state is what the caller last stored: `expires_at` alone does not
    /// close a request.
    pub fn open_interactions(&self, session: Option<&SessionId>) -> Result<Vec<InteractionRequest>> {
        let open = enum_text(&InteractionState::Open)?;
        let conn = self.lock();
        let requests: Vec<String> = match session {
            Some(session) => conn
                .prepare_cached(
                    "SELECT request FROM interactions WHERE session_id = ?1 AND state = ?2
                     ORDER BY created_at, rowid",
                )?
                .query_map(params![session.as_str(), open], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?,
            None => conn
                .prepare_cached("SELECT request FROM interactions WHERE state = ?1 ORDER BY created_at, rowid")?
                .query_map(params![open], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?,
        };
        requests.iter().map(|data| Ok(serde_json::from_str(data)?)).collect()
    }

    // Search (FTS5 over prompts and agent text across all sessions and profiles).
    /// Indexes `text` as the searchable text of event `event_seq` (replacing earlier text
    /// of that event; empty text removes it). The event must exist (`NotFound`); its search
    /// row goes away with it on purge or session delete.
    pub fn index_text(&self, session: &SessionId, event_seq: u64, text: &str) -> Result<()> {
        let seq = to_i64(event_seq, "event seq")?;
        self.write(|conn| upsert_search_text(conn, session, seq, text))
    }
    /// Full-text search across all sessions and profiles: the best text of each session that
    /// has one, best match first, at most `limit` sessions.
    ///
    /// Each whitespace-separated term of `query` must occur (as a word prefix); FTS5
    /// syntax in the input is searched as plain text, so no input is a syntax error. Of the
    /// texts that match the newest [`RANKED_TEXTS`] are ranked (FTS5's bm25). Matches in
    /// `snippet` are wrapped in [`SNIPPET_MATCH_START`] / [`SNIPPET_MATCH_END`].
    pub fn search_chats(&self, query: &str, limit: u32) -> Result<Vec<ChatHit>> {
        let Some(expression) = fts::match_expression(query).filter(|_| limit > 0) else {
            return Ok(Vec::new());
        };
        let conn = self.lock();
        // Prepared first: a schema problem stays an error instead of an empty result.
        let mut texts = conn.prepare_cached(SEARCH_SQL)?;
        let (expression, found) = match query_search(&mut texts, &expression) {
            Err(err) if is_match_refused(&err) => match fts::phrase_expression(query) {
                Some(phrase) => match query_search(&mut texts, &phrase) {
                    Err(err) if is_match_refused(&err) => return Ok(Vec::new()),
                    found => (phrase, found?),
                },
                None => return Ok(Vec::new()),
            },
            found => (expression, found?),
        };
        let best = best_per_session(found, limit as usize);
        let mut snippets = query_snippets(&conn, &expression, &best)?;
        let mut events =
            conn.prepare_cached("SELECT ts, kind, kind_value, item_id FROM events WHERE session_id = ?1 AND seq = ?2")?;
        best.into_iter()
            .map(|text| {
                let (ts, kind, kind_value, item_id): (i64, String, Option<String>, Option<String>) = events
                    .query_row(params![text.session_id, text.event_seq], |row| {
                        Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
                    })?;
                Ok(ChatHit {
                    session_id: SessionId(text.session_id),
                    event_seq: to_u64(text.event_seq, "event seq")?,
                    item_id: item_id.map(Into::into),
                    kind: join_tagged("type", "value", &kind, kind_value.as_deref())?,
                    ts: Timestamp(ts),
                    snippet: snippets.remove(&text.rowid).unwrap_or_default(),
                })
            })
            .collect()
    }
}

/// A limit stop from the `{resetsAt, window}` the list's query read of the turn's `limit`; what
/// is missing or of another type is not known.
fn limit_stop_of(json: &str) -> LimitStop {
    let limit: serde_json::Value = serde_json::from_str(json).unwrap_or_default();
    LimitStop {
        resets_at: limit["resetsAt"].as_i64().filter(|at| *at > 0).map(Timestamp),
        window: limit["window"].as_str().filter(|w| !w.is_empty()).map(str::to_owned),
    }
}

fn read_session(conn: &Connection, id: &SessionId) -> Result<Option<Session>> {
    let data: Option<String> =
        conn.query_row("SELECT data FROM sessions WHERE id = ?1", [id.as_str()], |row| row.get(0)).optional()?;
    Ok(data.map(|d| serde_json::from_str(&d)).transpose()?)
}

/// The single write path of `sessions`: the JSON and its column copies together. Keeps
/// `last_seq` and `last_event_at`, which only the event log moves.
fn write_session(conn: &Connection, session: &Session) -> Result<()> {
    let data = serde_json::to_string(session)?;
    let (status, _) = split_tagged(&session.status, "state", "kind")?;
    conn.prepare_cached(
        "INSERT INTO sessions (id, provider_id, profile_id, project_id, worktree_id, parent_session_id, title,
             status, archived, created_at, data, started_identity)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT (id) DO UPDATE SET provider_id = excluded.provider_id, profile_id = excluded.profile_id,
             project_id = excluded.project_id, worktree_id = excluded.worktree_id,
             parent_session_id = excluded.parent_session_id, title = excluded.title, status = excluded.status,
             archived = excluded.archived, created_at = excluded.created_at, data = excluded.data,
             started_identity = excluded.started_identity",
    )?
    .execute(params![
        session.id.as_str(),
        session.provider_id.as_str(),
        session.profile_id.as_str(),
        session.project_id.as_str(),
        session.worktree_id.as_ref().map(|w| w.as_str()),
        session.parent_session_id.as_ref().map(SessionId::as_str),
        session.title,
        status,
        session.archived,
        session.created_at.0,
        data,
        session.started_identity
    ])?;
    Ok(())
}

/// Assigns the next seq of the event's session and inserts the event; returns the seq. A hook
/// run is no activity of the chat: hooks run in idle ones too, so it leaves `last_event_at`.
fn insert_event(conn: &Connection, event: &Event) -> Result<u64> {
    let active = event.kind != EventKind::HookRun;
    let seq: Option<i64> = conn
        .prepare_cached(
            "UPDATE sessions
             SET last_seq = max(last_seq, coalesce((SELECT max(seq) FROM events WHERE session_id = ?1), 0)) + 1,
                 last_event_at = CASE WHEN ?3 THEN max(coalesce(last_event_at, ?2), ?2) ELSE last_event_at END
             WHERE id = ?1
             RETURNING last_seq",
        )?
        .query_row(params![event.session_id.as_str(), event.ts.0, active], |row| row.get(0))
        .optional()?;
    let seq = seq.ok_or_else(|| StoreError::NotFound(format!("session {}", event.session_id)))?;
    let (kind, kind_value) = split_tagged(&event.kind, "type", "value")?;
    let source = enum_text(&event.source)?;
    let payload = serde_json::to_string(&event.payload)?;
    let raw = event.raw.as_ref().map(serde_json::to_string).transpose()?;
    conn.prepare_cached(
        "INSERT INTO events (session_id, seq, ts, kind, kind_value, source, payload, raw, turn_id, item_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
    )?
    .execute(params![
        event.session_id.as_str(),
        seq,
        event.ts.0,
        kind,
        kind_value,
        source,
        payload,
        raw,
        event.turn_id.as_ref().map(|t| t.as_str()),
        event.item_id.as_ref().map(|i| i.as_str()),
    ])?;
    to_u64(seq, "event seq")
}

fn upsert_search_text(conn: &Connection, session: &SessionId, seq: i64, text: &str) -> Result<()> {
    let text: String = text.chars().filter(|c| !matches!(c, '\u{2}' | '\u{3}')).collect();
    if text.trim().is_empty() {
        conn.prepare_cached("DELETE FROM search_docs WHERE session_id = ?1 AND event_seq = ?2")?
            .execute(params![session.as_str(), seq])?;
        return Ok(());
    }
    let event_exists: Option<i64> = conn
        .prepare_cached("SELECT 1 FROM events WHERE session_id = ?1 AND seq = ?2")?
        .query_row(params![session.as_str(), seq], |row| row.get(0))
        .optional()?;
    if event_exists.is_none() {
        return Err(StoreError::NotFound(format!("event {seq} of session {session}")));
    }
    conn.prepare_cached(
        "INSERT INTO search_docs (session_id, event_seq, text) VALUES (?1, ?2, ?3)
         ON CONFLICT (session_id, event_seq) DO UPDATE SET text = excluded.text
         WHERE search_docs.text <> excluded.text",
    )?
    .execute(params![session.as_str(), seq, text])?;
    Ok(())
}

/// The newest texts that match, scored (bm25: the lower the better).
const SEARCH_SQL: &str = "SELECT rowid, session_id, event_seq, bm25(search_fts)
     FROM search_fts WHERE search_fts MATCH ?1 ORDER BY rowid DESC LIMIT ?2";
/// A snippet is costly and needs the query that found its text: the query runs again, in the same
/// order, and the CASE makes it only for the texts that are shown.
const SNIPPETS_SQL: &str = "SELECT rowid, CASE WHEN rowid IN (SELECT value FROM json_each(?2))
         THEN snippet(search_fts, 0, ?3, ?4, ?5, ?6) END
     FROM search_fts WHERE search_fts MATCH ?1 ORDER BY rowid DESC LIMIT ?7";

struct FoundText {
    rowid: i64,
    session_id: String,
    event_seq: i64,
    score: f64,
}

fn query_search(stmt: &mut rusqlite::CachedStatement<'_>, expression: &str) -> rusqlite::Result<Vec<FoundText>> {
    stmt.query_map(params![expression, RANKED_TEXTS], |row| {
        Ok(FoundText { rowid: row.get(0)?, session_id: row.get(1)?, event_seq: row.get(2)?, score: row.get(3)? })
    })?
    .collect()
}

/// The best text of each session, best first; of two equal ones the newer.
fn best_per_session(mut found: Vec<FoundText>, limit: usize) -> Vec<FoundText> {
    found.sort_by(|a, b| a.score.total_cmp(&b.score).then(b.rowid.cmp(&a.rowid)));
    let mut seen = HashSet::new();
    found.retain(|text| seen.len() < limit && seen.insert(text.session_id.clone()));
    found
}

fn query_snippets(conn: &Connection, expression: &str, shown: &[FoundText]) -> Result<HashMap<i64, String>> {
    let mut snippets = HashMap::new();
    if shown.is_empty() {
        return Ok(snippets);
    }
    let ids = serde_json::to_string(&shown.iter().map(|text| text.rowid).collect::<Vec<_>>())?;
    let mut stmt = conn.prepare_cached(SNIPPETS_SQL)?;
    let mut rows = stmt.query(params![
        expression,
        ids,
        SNIPPET_MATCH_START,
        SNIPPET_MATCH_END,
        SNIPPET_ELLIPSIS,
        SNIPPET_TOKENS,
        RANKED_TEXTS
    ])?;
    while snippets.len() < shown.len() {
        let Some(row) = rows.next()? else { break };
        if let Some(snippet) = row.get(1)? {
            snippets.insert(row.get(0)?, snippet);
        }
    }
    Ok(snippets)
}

/// With [`SEARCH_SQL`] already prepared, a plain SQLITE_ERROR while running it means FTS5
/// refused the MATCH expression ("fts5: syntax error near ...", "unterminated string",
/// ...); IO, corruption, locking and memory failures carry other codes.
fn is_match_refused(err: &rusqlite::Error) -> bool {
    matches!(err, rusqlite::Error::SqliteFailure(e, _) if e.code == rusqlite::ErrorCode::Unknown)
}

/// One `events` row as read, decoded by [`EventRow::into_event`].
struct EventRow {
    seq: i64,
    ts: i64,
    kind: String,
    kind_value: Option<String>,
    source: String,
    payload: String,
    raw: Option<String>,
    turn_id: Option<String>,
    item_id: Option<String>,
}

impl EventRow {
    /// A row of `SELECT seq, ts, kind, kind_value, source, payload, raw, turn_id, item_id`.
    fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<EventRow> {
        Ok(EventRow {
            seq: row.get(0)?,
            ts: row.get(1)?,
            kind: row.get(2)?,
            kind_value: row.get(3)?,
            source: row.get(4)?,
            payload: row.get(5)?,
            raw: row.get(6)?,
            turn_id: row.get(7)?,
            item_id: row.get(8)?,
        })
    }

    fn into_event(self, session: &SessionId) -> Result<Event> {
        Ok(Event {
            seq: to_u64(self.seq, "event seq")?,
            ts: Timestamp(self.ts),
            session_id: session.clone(),
            turn_id: self.turn_id.map(Into::into),
            item_id: self.item_id.map(Into::into),
            kind: join_tagged("type", "value", &self.kind, self.kind_value.as_deref())?,
            payload: serde_json::from_str(&self.payload)?,
            source: enum_from_text(&self.source)?,
            raw: self.raw.map(|raw| serde_json::from_str(&raw)).transpose()?,
        })
    }
}
