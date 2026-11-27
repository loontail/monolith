//! Hooks taken out of their settings file by their switch in Settings, Tools
//! (docs/design/redesign/context-tools.md 6.10; `0008_parked_hooks.sql`). A row holds the settings
//! writer's put-back operation as JSON; it may hold the command the user wrote, so it is never logged.
//!
//! A hook of the account's own file is the account's and goes with it. One of a project's files is the
//! project's, listed for every account, and a project is not forgotten while it keeps one.

use monolith_core::{ProfileId, ProjectId, Timestamp};
use rusqlite::{OptionalExtension, Row, params};

use crate::{Result, Store, StoreError};

/// Where a hook's change stood, so that one the app did not finish is told apart.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ParkState {
    /// Kept, and maybe not out of its file yet.
    Parking,
    /// Out of its file.
    Parked,
    /// Maybe back in its file already.
    Returning,
}

impl ParkState {
    fn word(self) -> &'static str {
        match self {
            ParkState::Parking => "parking",
            ParkState::Parked => "parked",
            ParkState::Returning => "returning",
        }
    }

    fn of(word: &str) -> rusqlite::Result<ParkState> {
        match word {
            "parking" => Ok(ParkState::Parking),
            "parked" => Ok(ParkState::Parked),
            "returning" => Ok(ParkState::Returning),
            _ => Err(rusqlite::Error::InvalidColumnType(9, "state".into(), rusqlite::types::Type::Text)),
        }
    }
}

/// Whose a parked hook's file is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ParkedOf {
    /// The account's own `settings.json`.
    Account(ProfileId),
    /// A project's `.claude\settings.json` (`shared`) or `settings.local.json`.
    Project { project_id: ProjectId, shared: bool },
}

/// One hook that is out of its file.
#[derive(Clone, PartialEq, Eq)]
pub struct ParkedHook {
    pub id: String,
    pub of: ParkedOf,
    pub event: String,
    pub matcher: Option<String>,
    /// The script's or program's name, without an argument.
    pub label: String,
    /// `command`, `http`, `mcp_tool`, `prompt`, `agent` or `other`.
    pub kind: String,
    /// The writer's put-back operation.
    pub entry: String,
    pub state: ParkState,
    pub parked_at: Timestamp,
}

impl std::fmt::Debug for ParkedHook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ParkedHook")
            .field("id", &self.id)
            .field("of", &self.of)
            .field("event", &self.event)
            .field("state", &self.state)
            .finish_non_exhaustive()
    }
}

const COLUMNS: &str = "id, profile_id, project_id, file, event, matcher, label, kind, entry, state, parked_at";

fn hook(row: &Row<'_>) -> rusqlite::Result<ParkedHook> {
    let profile = row.get::<_, Option<String>>(1)?;
    let project = row.get::<_, Option<String>>(2)?;
    let file: String = row.get(3)?;
    let of = match (profile, project) {
        (Some(profile), None) => ParkedOf::Account(ProfileId::new(profile)),
        (None, Some(project)) => ParkedOf::Project { project_id: ProjectId::new(project), shared: file == "project" },
        _ => return Err(rusqlite::Error::InvalidColumnType(1, "profile_id".into(), rusqlite::types::Type::Null)),
    };
    Ok(ParkedHook {
        id: row.get(0)?,
        of,
        event: row.get(4)?,
        matcher: row.get(5)?,
        label: row.get(6)?,
        kind: row.get(7)?,
        entry: row.get(8)?,
        state: ParkState::of(&row.get::<_, String>(9)?)?,
        parked_at: Timestamp(row.get(10)?),
    })
}

impl Store {
    /// Keeps a hook that is taken out of its file. Its account or project must exist.
    pub fn park_hook(&self, h: &ParkedHook) -> Result<()> {
        let (profile, project, file) = match &h.of {
            ParkedOf::Account(profile) => (Some(profile.as_str()), None, "user"),
            ParkedOf::Project { project_id, shared } => {
                (None, Some(project_id.as_str()), if *shared { "project" } else { "local" })
            }
        };
        self.write(|conn| {
            conn.execute(
                &format!("INSERT INTO parked_hooks ({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"),
                params![
                    h.id,
                    profile,
                    project,
                    file,
                    h.event,
                    h.matcher,
                    h.label,
                    h.kind,
                    h.entry,
                    h.state.word(),
                    h.parked_at.0
                ],
            )?;
            Ok(())
        })
    }

    /// The parked hooks an account sees: its own file's and every project's, the oldest first.
    pub fn parked_hooks(&self, profile: &ProfileId) -> Result<Vec<ParkedHook>> {
        self.parked_where("profile_id = ?1 OR project_id IS NOT NULL", profile.as_str())
    }

    /// The parked hooks of one project's files.
    pub fn project_parked_hooks(&self, project: &ProjectId) -> Result<Vec<ParkedHook>> {
        self.parked_where("project_id = ?1", project.as_str())
    }

    /// The parked hooks of an account's own file.
    pub fn account_parked_hooks(&self, profile: &ProfileId) -> Result<Vec<ParkedHook>> {
        self.parked_where("profile_id = ?1", profile.as_str())
    }

    fn parked_where(&self, filter: &str, key: &str) -> Result<Vec<ParkedHook>> {
        let conn = self.lock();
        let mut stmt =
            conn.prepare_cached(&format!("SELECT {COLUMNS} FROM parked_hooks WHERE {filter} ORDER BY parked_at, id"))?;
        let rows = stmt.query_map([key], hook)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn parked_hook(&self, id: &str) -> Result<Option<ParkedHook>> {
        let conn = self.lock();
        let found =
            conn.query_row(&format!("SELECT {COLUMNS} FROM parked_hooks WHERE id = ?1"), [id], hook).optional()?;
        Ok(found)
    }

    /// Where the hook's change stands now. Whether it was there.
    pub fn set_parked_state(&self, id: &str, state: ParkState) -> Result<bool> {
        self.write(|conn| {
            Ok(conn.execute("UPDATE parked_hooks SET state = ?2 WHERE id = ?1", params![id, state.word()])? > 0)
        })
    }

    /// The hook is back in its file, or gone for good. Whether it was there.
    pub fn unpark_hook(&self, id: &str) -> Result<bool> {
        self.write(|conn| Ok(conn.execute("DELETE FROM parked_hooks WHERE id = ?1", [id])? > 0))
    }
}

/// Refuses to forget a project while one of its hooks is kept here only (`Invalid`).
pub(crate) fn check_none_of(conn: &rusqlite::Connection, project: &ProjectId) -> Result<()> {
    let kept: i64 =
        conn.query_row("SELECT count(*) FROM parked_hooks WHERE project_id = ?1", [project.as_str()], |row| {
            row.get(0)
        })?;
    if kept > 0 {
        return Err(StoreError::Invalid(format!("project {project} keeps {kept} hooks that are off")));
    }
    Ok(())
}
