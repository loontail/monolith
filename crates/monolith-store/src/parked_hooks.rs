//! Hooks taken out of their settings file by their switch in Settings, Tools
//! (docs/design/redesign/context-tools.md 6.10; `0008_parked_hooks.sql`). A row holds the settings
//! writer's put-back operation as JSON; it may hold the command the user wrote, so it is never logged.

use monolith_core::{ProfileId, ProjectId, Timestamp};
use rusqlite::{OptionalExtension, Row, params};

use crate::{Result, Store, StoreError};

/// One hook that is out of its file.
#[derive(Clone, PartialEq, Eq)]
pub struct ParkedHook {
    pub id: String,
    pub profile_id: ProfileId,
    /// The project of a project's or local file; `None` for the account's own.
    pub project_id: Option<ProjectId>,
    /// `user`, `project` or `local`.
    pub file: String,
    pub event: String,
    pub matcher: Option<String>,
    /// The script's or program's name, without an argument.
    pub label: String,
    /// `command`, `http`, `mcp_tool`, `prompt`, `agent` or `other`.
    pub kind: String,
    /// The writer's put-back operation.
    pub entry: String,
    pub parked_at: Timestamp,
}

impl std::fmt::Debug for ParkedHook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ParkedHook")
            .field("id", &self.id)
            .field("profile_id", &self.profile_id)
            .field("project_id", &self.project_id)
            .field("file", &self.file)
            .field("event", &self.event)
            .finish_non_exhaustive()
    }
}

const COLUMNS: &str = "id, profile_id, project_id, file, event, matcher, label, kind, entry, parked_at";

fn hook(row: &Row<'_>) -> rusqlite::Result<ParkedHook> {
    Ok(ParkedHook {
        id: row.get(0)?,
        profile_id: ProfileId::new(row.get::<_, String>(1)?),
        project_id: row.get::<_, Option<String>>(2)?.map(ProjectId::new),
        file: row.get(3)?,
        event: row.get(4)?,
        matcher: row.get(5)?,
        label: row.get(6)?,
        kind: row.get(7)?,
        entry: row.get(8)?,
        parked_at: Timestamp(row.get(9)?),
    })
}

impl Store {
    /// Keeps a hook that was taken out of its file. Its account (and project) must exist.
    pub fn park_hook(&self, h: &ParkedHook) -> Result<()> {
        if !matches!(h.file.as_str(), "user" | "project" | "local") || (h.file == "user") != h.project_id.is_none() {
            return Err(StoreError::Invalid(format!("a parked hook's file {:?}", h.file)));
        }
        self.write(|conn| {
            conn.execute(
                &format!("INSERT INTO parked_hooks ({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"),
                params![
                    h.id,
                    h.profile_id.as_str(),
                    h.project_id.as_ref().map(ProjectId::as_str),
                    h.file,
                    h.event,
                    h.matcher,
                    h.label,
                    h.kind,
                    h.entry,
                    h.parked_at.0
                ],
            )?;
            Ok(())
        })
    }

    /// The account's parked hooks, the oldest first.
    pub fn parked_hooks(&self, profile: &ProfileId) -> Result<Vec<ParkedHook>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT {COLUMNS} FROM parked_hooks WHERE profile_id = ?1 ORDER BY parked_at, id"
        ))?;
        let rows = stmt.query_map([profile.as_str()], hook)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn parked_hook(&self, id: &str) -> Result<Option<ParkedHook>> {
        let conn = self.lock();
        let found =
            conn.query_row(&format!("SELECT {COLUMNS} FROM parked_hooks WHERE id = ?1"), [id], hook).optional()?;
        Ok(found)
    }

    /// The hook is back in its file, or gone for good. Whether it was there.
    pub fn unpark_hook(&self, id: &str) -> Result<bool> {
        self.write(|conn| Ok(conn.execute("DELETE FROM parked_hooks WHERE id = ?1", [id])? > 0))
    }
}
