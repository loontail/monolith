//! The tables, as numbered SQL files. There are no migrations (docs/design/redesign/plan.md
//! R20): the files are only the way the tables are created, in the order of their numbers.
//! Edit them freely, and add a file for new tables.
//!
//! The files together are a layout, and [`layout`] is its stamp: a hash of their text without
//! comments and blank lines, and of [`ROWS`]. A build opens only databases of its own layout:
//! the stamp is in the file's name ([`file_name`]) and, as `PRAGMA user_version`, in the file.
//! So a change of the SQL starts a new database by itself, and the file of the layout before
//! it stays where it is, unread.

use rusqlite::{Connection, TransactionBehavior};

use crate::{Result, StoreError};

/// `PRAGMA application_id` of a Monolith database ("MNLT"), set by `0001_initial.sql`.
pub(crate) const APPLICATION_ID: i64 = 0x4D4E_4C54;

/// Raise it when a struct that is stored as JSON changes so that rows stored before no longer
/// read (a field without a default, another meaning): the SQL does not show that.
const ROWS: u32 = 1;

pub(crate) const TABLES: &[&str] = &[
    include_str!("0001_initial.sql"),
    include_str!("0003_w2-09_attachments.sql"),
    include_str!("0004_w2-11_worktrees.sql"),
    include_str!("0005_git.sql"),
    include_str!("0006_git_profiles.sql"),
    include_str!("0007_browser_profiles.sql"),
    include_str!("0008_parked_hooks.sql"),
];

/// The stamp of the tables that `files` create: FNV-1a over [`ROWS`] and their lines, without
/// comments (`--` to the end of the line), blank lines and the spaces around a line. Never 0,
/// which is the `user_version` of an empty file.
pub(crate) fn layout(files: &[&str]) -> u32 {
    let mut hash: u32 = 0x811c_9dc5;
    let mut add = |byte: u8| hash = (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193);
    ROWS.to_le_bytes().into_iter().for_each(&mut add);
    for line in files.iter().flat_map(|file| file.lines()) {
        let line = line.split("--").next().unwrap_or_default().trim();
        if !line.is_empty() {
            line.bytes().for_each(&mut add);
            add(b'\n');
        }
    }
    // `user_version` is a signed 32-bit number.
    (hash & 0x3fff_ffff) | 0x4000_0000
}

/// The name of this build's database file inside `<MONOLITH_HOME>\db`.
pub(crate) fn file_name() -> String {
    format!("monolith-{:08x}.sqlite", layout(TABLES))
}

pub(crate) fn user_version(conn: &Connection) -> Result<u32> {
    let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    u32::try_from(version).map_err(|_| StoreError::Invalid(format!("negative schema version {version}")))
}

/// Refuses a file that is not a Monolith database or has another layout, before anything is
/// written to it.
pub(crate) fn check(conn: &Connection) -> Result<()> {
    let app_id: i64 = conn.pragma_query_value(None, "application_id", |row| row.get(0))?;
    let found = user_version(conn)?;
    if app_id != 0 && app_id != APPLICATION_ID {
        return Err(StoreError::Invalid(format!("not a Monolith database (application_id {app_id})")));
    }
    if app_id == 0 {
        let objects: i64 = conn.query_row("SELECT count(*) FROM sqlite_schema", [], |row| row.get(0))?;
        if found != 0 || objects != 0 {
            return Err(StoreError::Invalid("not a Monolith database".to_string()));
        }
        return Ok(());
    }
    let expected = layout(TABLES);
    if found != expected {
        return Err(StoreError::OtherLayout { found, expected });
    }
    Ok(())
}

/// Creates the tables in an empty database; one that has them stays as it is.
pub(crate) fn create(conn: &mut Connection) -> Result<()> {
    create_with(conn, TABLES)
}

/// All files and the stamp in one transaction: a failure leaves the database empty.
pub(crate) fn create_with(conn: &mut Connection, files: &[&str]) -> Result<()> {
    let expected = layout(files);
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // Read inside the write lock: another process may have created them meanwhile.
    let found = user_version(&tx)?;
    if found == expected {
        return Ok(());
    }
    if found != 0 {
        return Err(StoreError::OtherLayout { found, expected });
    }
    for sql in files {
        tx.execute_batch(sql)?;
    }
    tx.pragma_update(None, "user_version", i64::from(expected))?;
    tx.commit()?;
    Ok(())
}
