//! SQLite databases, read-only. The file is read through the caller's checked handle into
//! memory and attached with `sqlite3_deserialize(READONLY)`: SQLite opens no path, so no
//! journal, WAL or lock file is made or read and the user's database is never touched. Only
//! the fixed queries below run; an authorizer refuses everything but reads, and a progress
//! handler stops a query that takes too long (a hostile view).

use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use dardanus_core::preview::{
    DataColumn, DataFormat, DataPage, DataTable, DataTableKind, DataTables, PreviewNote, PreviewNoteCode,
};
use dardanus_core::workspace::FsErrorCode;
use rusqlite::config::DbConfig;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::limits::Limit;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};

use crate::sheet::{COLUMN_CAP, PAGE_CAP, VALUE_CAP};
use crate::{Result, text};

/// The largest database read (it is held in memory while its tab is open).
pub const FILE_CAP: u64 = 256 << 20;
/// Tables and views listed.
pub const TABLE_CAP: usize = 1000;
/// How long one query runs at most.
const QUERY_TIME: Duration = Duration::from_secs(3);

const MAGIC: &[u8; 16] = b"SQLite format 3\0";

/// Functions a view may call: pure ones without side effects or file access.
const FUNCTIONS: &[&str] = &[
    "abs",
    "avg",
    "char",
    "coalesce",
    "count",
    "date",
    "datetime",
    "format",
    "group_concat",
    "hex",
    "ifnull",
    "iif",
    "instr",
    "json",
    "json_extract",
    "julianday",
    "length",
    "like",
    "lower",
    "ltrim",
    "max",
    "min",
    "nullif",
    "printf",
    "quote",
    "replace",
    "round",
    "row_number",
    "rtrim",
    "sign",
    "strftime",
    "substr",
    "substring",
    "sum",
    "time",
    "total",
    "trim",
    "typeof",
    "unicode",
    "unixepoch",
    "upper",
];

struct Deadline {
    base: Instant,
    /// Milliseconds after `base`.
    at: AtomicU64,
}

pub struct Database {
    conn: Mutex<Connection>,
    deadline: Arc<Deadline>,
    tables: Vec<DataTable>,
    wal: bool,
    truncated: bool,
}

fn sql(e: &rusqlite::Error) -> FsErrorCode {
    match e.sqlite_error_code() {
        Some(rusqlite::ErrorCode::OperationInterrupted) => FsErrorCode::TooLarge,
        Some(rusqlite::ErrorCode::TooBig | rusqlite::ErrorCode::OutOfMemory) => FsErrorCode::TooLarge,
        _ => FsErrorCode::Damaged,
    }
}

fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn allow(ctx: &AuthContext<'_>) -> Authorization {
    match ctx.action {
        AuthAction::Select | AuthAction::Read { .. } | AuthAction::Recursive => Authorization::Allow,
        AuthAction::Function { function_name } if FUNCTIONS.iter().any(|f| f.eq_ignore_ascii_case(function_name)) => {
            Authorization::Allow
        }
        _ => Authorization::Deny,
    }
}

impl Database {
    /// Reads `size` bytes into memory and lists the tables.
    pub fn open(r: &mut dyn Read, size: u64) -> Result<Database> {
        if size > FILE_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let mut head = [0u8; 100];
        if size < 512 || r.read_exact(&mut head).is_err() || !head.starts_with(MAGIC) {
            return Err(FsErrorCode::Damaged);
        }
        // A database in WAL mode cannot be opened from memory: the copy says rollback journal.
        // What is still in the -wal file is not part of this file.
        let wal = head[18] == 2 || head[19] == 2;
        if wal {
            head[18] = 1;
            head[19] = 1;
        }
        let mut conn = Connection::open_in_memory_with_flags(
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|e| sql(&e))?;
        let len = usize::try_from(size).map_err(|_| FsErrorCode::TooLarge)?;
        conn.deserialize_read_exact("main", head.as_slice().chain(r), len, true).map_err(|e| sql(&e))?;
        for (config, on) in [
            (DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true),
            (DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false),
            (DbConfig::SQLITE_DBCONFIG_ENABLE_TRIGGER, false),
        ] {
            conn.set_db_config(config, on).map_err(|e| sql(&e))?;
        }
        for (limit, n) in [
            (Limit::SQLITE_LIMIT_LENGTH, 64 << 20),
            (Limit::SQLITE_LIMIT_SQL_LENGTH, 256 << 10),
            (Limit::SQLITE_LIMIT_EXPR_DEPTH, 100),
            (Limit::SQLITE_LIMIT_COMPOUND_SELECT, 20),
            (Limit::SQLITE_LIMIT_ATTACHED, 0),
            (Limit::SQLITE_LIMIT_TRIGGER_DEPTH, 1),
            (Limit::SQLITE_LIMIT_WORKER_THREADS, 0),
        ] {
            conn.set_limit(limit, n).map_err(|e| sql(&e))?;
        }
        for p in ["PRAGMA cell_size_check=ON", "PRAGMA mmap_size=0", "PRAGMA query_only=ON"] {
            conn.execute_batch(p).map_err(|e| sql(&e))?;
        }
        let deadline = Arc::new(Deadline { base: Instant::now(), at: AtomicU64::new(0) });
        let d = Arc::clone(&deadline);
        conn.progress_handler(1000, Some(move || d.base.elapsed().as_millis() as u64 > d.at.load(Ordering::Relaxed)))
            .map_err(|e| sql(&e))?;
        let mut db = Database { conn: Mutex::new(conn), deadline, tables: Vec::new(), wal, truncated: false };
        db.arm();
        db.list()?;
        let conn = db.conn.get_mut().unwrap_or_else(PoisonError::into_inner);
        conn.authorizer(Some(|ctx: AuthContext<'_>| allow(&ctx))).map_err(|e| sql(&e))?;
        Ok(db)
    }

    /// Gives the next query its time.
    fn arm(&self) {
        let at = self.deadline.base.elapsed() + QUERY_TIME;
        self.deadline.at.store(at.as_millis() as u64, Ordering::Relaxed);
    }

    fn late(&self) -> bool {
        self.deadline.base.elapsed().as_millis() as u64 > self.deadline.at.load(Ordering::Relaxed)
    }

    fn list(&mut self) -> Result<()> {
        let conn = self.conn.get_mut().unwrap_or_else(PoisonError::into_inner);
        let mut names: Vec<(String, DataTableKind)> = Vec::new();
        {
            let mut st = conn
                .prepare("SELECT name, type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name")
                .map_err(|e| sql(&e))?;
            let mut rows = st.query([]).map_err(|e| sql(&e))?;
            while let Some(row) = rows.next().map_err(|e| sql(&e))? {
                let (Ok(ValueRef::Text(name)), Ok(ValueRef::Text(kind))) = (row.get_ref(0), row.get_ref(1)) else {
                    continue;
                };
                if names.len() >= TABLE_CAP {
                    self.truncated = true;
                    break;
                }
                // A name that is not UTF-8 cannot be asked for.
                if let Ok(name) = std::str::from_utf8(name) {
                    let kind = if kind == b"view" { DataTableKind::View } else { DataTableKind::Table };
                    names.push((name.to_string(), kind));
                }
            }
        }
        for (name, kind) in names {
            let columns = columns(conn, &name).unwrap_or_default();
            // Counting a view runs it: only tables, and only while there is time.
            let rows = match kind {
                DataTableKind::View => None,
                _ => conn
                    .query_row(&format!("SELECT count(*) FROM {}", quote(&name)), [], |r| r.get::<_, i64>(0))
                    .ok()
                    .and_then(|n| u64::try_from(n).ok()),
            };
            self.tables.push(DataTable { name, kind, hidden: false, rows, columns });
        }
        Ok(())
    }

    pub fn tables(&self) -> DataTables {
        let mut notes = Vec::new();
        if self.wal {
            notes.push(PreviewNote::new(PreviewNoteCode::WalNotRead, 0));
        }
        if self.truncated {
            notes.push(PreviewNote::new(PreviewNoteCode::Truncated, 0));
        }
        DataTables { format: DataFormat::Sqlite, tables: self.tables.clone(), notes, created_by: None }
    }

    /// Rows of a table, in the database's own order.
    pub fn page(&self, index: usize, start: u64, count: u64) -> Result<DataPage> {
        let t = self.tables.get(index).ok_or(FsErrorCode::NotFound)?;
        let start = i64::try_from(start).map_err(|_| FsErrorCode::Invalid)?;
        let count = count.min(PAGE_CAP) as i64;
        let conn = self.conn.lock().unwrap_or_else(PoisonError::into_inner);
        self.arm();
        let mut st =
            conn.prepare(&format!("SELECT * FROM {} LIMIT ?1 OFFSET ?2", quote(&t.name))).map_err(|e| sql(&e))?;
        // The one statement kind that runs.
        if !st.readonly() {
            return Err(FsErrorCode::Denied);
        }
        let width = st.column_count();
        let mut columns: Vec<DataColumn> = st
            .column_names()
            .take(COLUMN_CAP)
            .map(|n| {
                t.columns.iter().find(|c| c.name == n).cloned().unwrap_or_else(|| DataColumn {
                    name: n.to_string(),
                    type_name: String::new(),
                    numeric: false,
                })
            })
            .collect();
        let mut cut = width > COLUMN_CAP;
        let mut numeric = vec![(0u32, 0u32); columns.len()];
        let mut rows = Vec::new();
        {
            let mut q = st.query([count, start]).map_err(|e| sql(&e))?;
            while let Some(row) = q.next().map_err(|e| sql(&e))? {
                // One step of a hostile view may build a large value without many operations.
                if self.late() {
                    return Err(FsErrorCode::TooLarge);
                }
                let mut cells = Vec::with_capacity(columns.len());
                for (i, n) in numeric.iter_mut().enumerate() {
                    let v = row.get_ref(i).map_err(|e| sql(&e))?;
                    if !matches!(v, ValueRef::Null) {
                        n.0 += 1;
                        n.1 += u32::from(matches!(v, ValueRef::Integer(_) | ValueRef::Real(_)));
                    }
                    cells.push(cell(v, &mut cut));
                }
                rows.push(cells);
            }
        }
        for (c, (all, num)) in columns.iter_mut().zip(numeric) {
            c.numeric = all > 0 && num == all;
        }
        let got = rows.len() as u64;
        let end = start as u64 + got;
        // A view's length shows as far as it was read.
        let total_rows = t.rows.unwrap_or(if got < count as u64 { end } else { end + 1 });
        let notes = if cut { vec![PreviewNote::new(PreviewNoteCode::Truncated, 0)] } else { Vec::new() };
        Ok(DataPage { columns, start: start as u64, rows, total_rows, notes })
    }
}

fn cell(v: ValueRef<'_>, cut: &mut bool) -> Option<String> {
    Some(match v {
        ValueRef::Null => return None,
        ValueRef::Integer(i) => i.to_string(),
        ValueRef::Real(f) => text::number(f),
        ValueRef::Text(b) => {
            // At most four bytes a character.
            let part = &b[..b.len().min(VALUE_CAP * 4)];
            let mut s = String::from_utf8_lossy(part).into_owned();
            *cut |= crate::cut(&mut s, VALUE_CAP) || part.len() < b.len();
            s
        }
        ValueRef::Blob(b) => format!("‹blob, {} B›", b.len()),
    })
}

fn columns(conn: &Connection, table: &str) -> Result<Vec<DataColumn>> {
    let mut st = conn.prepare(&format!("PRAGMA table_xinfo({})", quote(table))).map_err(|e| sql(&e))?;
    let mut rows = st.query([]).map_err(|e| sql(&e))?;
    let mut out = Vec::new();
    while let Some(r) = rows.next().map_err(|e| sql(&e))? {
        if out.len() >= COLUMN_CAP {
            break;
        }
        let text = |i: usize| match r.get_ref(i) {
            Ok(ValueRef::Text(b)) => {
                let mut s = String::from_utf8_lossy(b).into_owned();
                crate::cut(&mut s, 200);
                s
            }
            _ => String::new(),
        };
        out.push(DataColumn { name: text(1), type_name: text(2), numeric: false });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn build(setup: &str) -> Vec<u8> {
        let mut c = Connection::open_in_memory().unwrap();
        c.execute_batch(setup).unwrap();
        c.serialize("main").unwrap().to_vec()
    }

    fn open(bytes: &[u8]) -> Result<Database> {
        Database::open(&mut &bytes[..], bytes.len() as u64)
    }

    const SETUP: &str = "CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT, score REAL, photo BLOB);
        INSERT INTO people VALUES (1,'Анна',1.5,x'0102'),(2,'=1+1',NULL,NULL),(3,'x',3,NULL);
        CREATE TABLE \"odd \"\"name\"(a);
        CREATE INDEX by_name ON people(name);
        CREATE VIEW names AS SELECT upper(name) AS n FROM people;
        CREATE TRIGGER t AFTER INSERT ON people BEGIN DELETE FROM people; END;";

    #[test]
    fn lists_tables_and_pages_rows() {
        let db = open(&build(SETUP)).unwrap();
        let t = db.tables();
        assert_eq!(
            t.tables.iter().map(|t| (t.name.as_str(), t.kind, t.rows)).collect::<Vec<_>>(),
            [
                ("odd \"name", DataTableKind::Table, Some(0)),
                ("people", DataTableKind::Table, Some(3)),
                ("names", DataTableKind::View, None),
            ]
        );
        assert_eq!(t.tables[1].columns[0].type_name, "INTEGER");
        let p = db.page(1, 1, 10).unwrap();
        assert_eq!((p.start, p.total_rows), (1, 3));
        assert_eq!(p.rows[0], [Some("2".into()), Some("=1+1".into()), None, None]);
        assert_eq!(db.page(1, 0, 1).unwrap().rows[0][3].as_deref(), Some("‹blob, 2 B›"));
        assert!(p.columns[0].numeric && !p.columns[1].numeric);
        // SQLite upper-cases ASCII only.
        assert!(db.page(2, 0, 10).unwrap().rows.contains(&vec![Some("X".to_string())]));
        assert_eq!(db.page(0, 0, 10).unwrap().rows.len(), 0);
        assert_eq!(db.page(9, 0, 10).err(), Some(FsErrorCode::NotFound));
    }

    #[test]
    fn select_is_the_only_statement_kind_that_runs() {
        let db = open(&build(SETUP)).unwrap();
        let conn = db.conn.lock().unwrap();
        db.arm();
        for bad in [
            "DELETE FROM people",
            "INSERT INTO people(name) VALUES ('x')",
            "UPDATE people SET name='x'",
            "DROP TABLE people",
            "CREATE TABLE z(a)",
            "CREATE TEMP TABLE z(a)",
            "ATTACH ':memory:' AS m",
            "ATTACH 'C:\\Windows\\win.ini' AS m",
            "PRAGMA writable_schema=ON",
            "PRAGMA journal_mode=WAL",
            "VACUUM INTO 'x.db'",
            "REINDEX",
            "BEGIN",
            "SELECT load_extension('x')",
            "SELECT readfile('x')",
            "SELECT fts3_tokenizer('a')",
            "SELECT randomblob(1000000000)",
        ] {
            assert!(conn.prepare(bad).and_then(|mut s| s.raw_execute()).is_err(), "{bad} ran");
        }
        assert!(conn.prepare("SELECT name FROM people").is_ok());
        assert_eq!(conn.query_row("SELECT count(*) FROM people", [], |r| r.get::<_, i64>(0)).unwrap(), 3);
    }

    #[test]
    fn a_hostile_view_stops_at_the_deadline() {
        let db = open(&build(
            "CREATE VIEW bomb AS WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT count(*) FROM c;",
        ))
        .unwrap();
        let t0 = Instant::now();
        assert_eq!(db.page(0, 0, 10).err(), Some(FsErrorCode::TooLarge));
        assert!(t0.elapsed() < Duration::from_secs(10));
        // Large values built in single steps stop too.
        let db = open(&build(
            "CREATE TABLE t(a); INSERT INTO t WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x < 900) SELECT x FROM c;
             CREATE VIEW wide AS SELECT printf('%.*c', 60000000 + a, 'x') AS b FROM t;",
        ))
        .unwrap();
        let t0 = Instant::now();
        assert_eq!(db.page(1, 0, 1000).err(), Some(FsErrorCode::TooLarge));
        assert!(t0.elapsed() < Duration::from_secs(12), "{:?}", t0.elapsed());
        // A view that calls a function outside the list does not run.
        let db = open(&build("CREATE VIEW f AS SELECT randomblob(100000000) AS b;")).unwrap();
        assert!(db.page(0, 0, 10).is_err());
    }

    #[test]
    fn a_wal_database_opens_and_says_what_it_does_not_read() {
        let mut b = build("CREATE TABLE t(a); INSERT INTO t VALUES (1);");
        b[18] = 2;
        b[19] = 2;
        let db = open(&b).unwrap();
        assert_eq!(db.page(0, 0, 10).unwrap().rows.len(), 1);
        assert!(db.tables().notes.iter().any(|n| n.code == PreviewNoteCode::WalNotRead));
    }

    #[test]
    fn long_text_is_cut() {
        let db = open(&build("CREATE TABLE t(a); INSERT INTO t VALUES (printf('%.*c', 100000, 'x'));")).unwrap();
        let p = db.page(0, 0, 10).unwrap();
        assert_eq!(p.rows[0][0].as_ref().unwrap().len(), VALUE_CAP);
        assert!(p.notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
    }

    #[test]
    fn broken_databases_are_errors() {
        assert_eq!(open(b"").err(), Some(FsErrorCode::Damaged));
        assert_eq!(open(&[0u8; 4096]).err(), Some(FsErrorCode::Damaged));
        let mut junk = MAGIC.to_vec();
        junk.resize(8192, 0xA5);
        assert!(open(&junk).is_err());
        let b = build(SETUP);
        for i in (16..b.len()).step_by(41) {
            let mut bad = b.clone();
            bad[i] ^= 0xFF;
            if let Ok(db) = open(&bad) {
                for t in 0..db.tables.len() {
                    let _ = db.page(t, 0, 100);
                }
            }
        }
        // A size the file does not have.
        assert!(Database::open(&mut &b[..], b.len() as u64 + 4096).is_err());
        assert_eq!(Database::open(&mut &b[..], FILE_CAP + 1).err(), Some(FsErrorCode::TooLarge));
    }
}
