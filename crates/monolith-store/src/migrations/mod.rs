//! Numbered schema migrations, tracked with `PRAGMA user_version`.
//!
//! Migration N (1-based) brings the schema from version N-1 to N. Each runs in its own
//! IMMEDIATE transaction together with the version bump, so a failed migration leaves the
//! database at the previous version. Never edit a released migration; append a new one.

use rusqlite::{Connection, TransactionBehavior};

use crate::{Result, StoreError};

/// `PRAGMA application_id` of a Monolith database ("DRDN"), set by migration 1.
pub(crate) const APPLICATION_ID: i64 = 0x4452_444E;

pub(crate) const MIGRATIONS: &[&str] = &[
    include_str!("0001_initial.sql"),
    include_str!("0002_w2-03_started_identity.sql"),
    include_str!("0003_w2-09_attachments.sql"),
    include_str!("0004_w2-11_worktrees.sql"),
    include_str!("0005_git.sql"),
    include_str!("0006_git_profiles.sql"),
];

/// The schema version this build creates and understands.
pub(crate) const LATEST: u32 = MIGRATIONS.len() as u32;

pub(crate) fn user_version(conn: &Connection) -> Result<u32> {
    let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    u32::try_from(version).map_err(|_| StoreError::Invalid(format!("negative schema version {version}")))
}

/// Refuses a file that is not a Monolith database or whose schema is newer than this
/// build, before anything is written to it.
pub(crate) fn check_compatible(conn: &Connection) -> Result<()> {
    let app_id: i64 = conn.pragma_query_value(None, "application_id", |row| row.get(0))?;
    let version = user_version(conn)?;
    if app_id != 0 && app_id != APPLICATION_ID {
        return Err(StoreError::Invalid(format!("not a Monolith database (application_id {app_id})")));
    }
    if app_id == APPLICATION_ID && version > LATEST {
        return Err(StoreError::TooNew { found: version, supported: LATEST });
    }
    if app_id == 0 {
        let objects: i64 = conn.query_row("SELECT count(*) FROM sqlite_schema", [], |row| row.get(0))?;
        if version != 0 || objects != 0 {
            return Err(StoreError::Invalid("not a Monolith database".to_string()));
        }
    }
    Ok(())
}

/// Applies every pending migration of this build.
pub(crate) fn migrate(conn: &mut Connection) -> Result<u32> {
    migrate_with(conn, MIGRATIONS)
}

pub(crate) fn migrate_with(conn: &mut Connection, migrations: &[&str]) -> Result<u32> {
    let supported = u32::try_from(migrations.len()).unwrap_or(u32::MAX);
    loop {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Read inside the write lock: another process may have migrated meanwhile.
        let current = user_version(&tx)?;
        if current > supported {
            return Err(StoreError::TooNew { found: current, supported });
        }
        let Some(sql) = migrations.get(current as usize) else {
            return Ok(current);
        };
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", i64::from(current) + 1)?;
        tx.commit()?;
    }
}
