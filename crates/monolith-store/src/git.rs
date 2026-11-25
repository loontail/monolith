//! What Monolith keeps about git folders (docs/design/redesign/git.md 6.16;
//! `migrations/0005_git.sql`): the user's choices per repository, what Undo and Redo need, and the
//! repositories a project's last folder walk found. No token, no address with a secret, no commit
//! message.

use std::collections::BTreeMap;
use std::path::PathBuf;

use monolith_core::{ProjectId, Timestamp};
use rusqlite::{OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};

use crate::codec::{path_key, path_text};
use crate::{Result, Store, StoreError};

/// How the graph of a repository is read.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CommitOrder {
    /// Every parent after all its children.
    Date,
    /// As git finds them: ordering this history takes too long.
    Plain,
}

/// A repository's options.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GitFolderOptions {
    /// Paths over the Windows limit are allowed here.
    pub long_paths: bool,
    pub order: Option<CommitOrder>,
    /// Where a branch is pushed when its upstream has another name: branch -> `remote/branch`.
    pub push_to: BTreeMap<String, String>,
    /// Hosts the user confirmed for pushing.
    pub push_hosts: Vec<String>,
}

/// The user's choices for one repository (or for a folder git refuses).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GitFolder {
    pub key: String,
    pub path: PathBuf,
    /// Git's own suggestion for `safe.directory`: the user trusted the folder.
    pub safe: Option<String>,
    /// Programs of the repository the user accepted: name -> SHA-256.
    pub programs: Option<BTreeMap<String, String>>,
    pub options: GitFolderOptions,
    pub fetched_at: Option<Timestamp>,
    pub seen_at: Timestamp,
}

impl GitFolder {
    /// A folder nothing was chosen for yet.
    pub fn new(key: String, path: PathBuf, seen_at: Timestamp) -> GitFolder {
        GitFolder {
            key,
            path,
            safe: None,
            programs: None,
            options: GitFolderOptions::default(),
            fetched_at: None,
            seen_at,
        }
    }
}

/// A repository of a project, as the last folder walk found it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectRepo {
    pub path: PathBuf,
    /// `root`, `nested`, `submodule` or `worktree`.
    pub kind: String,
}

/// An operation that can be taken back, or done again.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JournalRow {
    /// The later it was done or taken back, the higher.
    pub id: i64,
    pub kind: String,
    pub at: Timestamp,
    /// Done; taken back otherwise.
    pub done: bool,
    /// JSON.
    pub data: String,
}

const COLUMNS: &str = "key, path, safe, programs, options, fetched_at, seen_at";

type Raw = (String, String, Option<String>, Option<String>, String, Option<i64>, i64);

fn raw(row: &Row<'_>) -> rusqlite::Result<Raw> {
    Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?))
}

fn folder((key, path, safe, programs, options, fetched_at, seen_at): Raw) -> GitFolder {
    GitFolder {
        key,
        path: PathBuf::from(path),
        safe,
        // A list that cannot be read accepts nothing.
        programs: programs.map(|p| serde_json::from_str(&p).unwrap_or_default()),
        options: serde_json::from_str(&options).unwrap_or_default(),
        fetched_at: fetched_at.map(Timestamp),
        seen_at: Timestamp(seen_at),
    }
}

fn state(done: bool) -> &'static str {
    if done { "done" } else { "undone" }
}

impl Store {
    /// Every folder something is kept for, by key.
    pub fn git_folders(&self) -> Result<Vec<GitFolder>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached(&format!("SELECT {COLUMNS} FROM git_folders ORDER BY key"))?;
        let rows = stmt.query_map([], raw)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows.into_iter().map(folder).collect())
    }

    pub fn git_folder(&self, key: &str) -> Result<Option<GitFolder>> {
        let conn = self.lock();
        let row =
            conn.query_row(&format!("SELECT {COLUMNS} FROM git_folders WHERE key = ?1"), [key], raw).optional()?;
        Ok(row.map(folder))
    }

    /// Inserts or replaces what is kept for a folder.
    pub fn put_git_folder(&self, f: &GitFolder) -> Result<()> {
        if f.key.is_empty() {
            return Err(StoreError::Invalid("empty git folder key".into()));
        }
        let programs = f.programs.as_ref().map(serde_json::to_string).transpose()?;
        let options = serde_json::to_string(&f.options)?;
        self.lock().execute(
            "INSERT INTO git_folders (key, path, safe, programs, options, fetched_at, seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT (key) DO UPDATE SET path = excluded.path, safe = excluded.safe,
                 programs = excluded.programs, options = excluded.options,
                 fetched_at = excluded.fetched_at, seen_at = excluded.seen_at",
            params![f.key, path_text(&f.path)?, f.safe, programs, options, f.fetched_at.map(|t| t.0), f.seen_at.0],
        )?;
        Ok(())
    }

    /// Forgets a folder (idempotent).
    pub fn delete_git_folder(&self, key: &str) -> Result<()> {
        self.lock().execute("DELETE FROM git_folders WHERE key = ?1", [key])?;
        Ok(())
    }

    /// Adds a done (or taken back) operation of a checkout; its id.
    pub fn add_git_journal(&self, checkout: &str, kind: &str, at: Timestamp, done: bool, data: &str) -> Result<i64> {
        if checkout.is_empty() {
            return Err(StoreError::Invalid("empty git checkout key".into()));
        }
        let conn = self.lock();
        conn.execute(
            "INSERT INTO git_journal (checkout, kind, at, state, data) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![checkout, kind, at.0, state(done), data],
        )?;
        Ok(conn.last_insert_rowid())
    }

    /// The operation of a checkout that was done last, or the one that was taken back last.
    pub fn git_journal_top(&self, checkout: &str, done: bool) -> Result<Option<JournalRow>> {
        let conn = self.lock();
        let row = conn
            .query_row(
                "SELECT id, kind, at, data FROM git_journal WHERE checkout = ?1 AND state = ?2
                 ORDER BY id DESC LIMIT 1",
                params![checkout, state(done)],
                |row| {
                    let (id, kind, at, data) = (row.get(0)?, row.get(1)?, Timestamp(row.get(2)?), row.get(3)?);
                    Ok(JournalRow { id, kind, at, done, data })
                },
            )
            .optional()?;
        Ok(row)
    }

    /// An operation was taken back, or done again: it is the last one now. With other data when
    /// that changed.
    pub fn move_git_journal(&self, id: i64, done: bool, data: Option<&str>) -> Result<()> {
        self.lock().execute(
            "UPDATE git_journal
             SET id = (SELECT max(id) + 1 FROM git_journal), state = ?2, data = coalesce(?3, data)
             WHERE id = ?1",
            params![id, state(done), data],
        )?;
        Ok(())
    }

    /// Forgets an operation (idempotent).
    pub fn delete_git_journal(&self, id: i64) -> Result<()> {
        self.lock().execute("DELETE FROM git_journal WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Forgets what was taken back in a checkout.
    pub fn forget_undone(&self, checkout: &str) -> Result<()> {
        self.lock()
            .execute("DELETE FROM git_journal WHERE checkout = ?1 AND state = ?2", params![checkout, state(false)])?;
        Ok(())
    }

    /// Forgets operations of a checkout past the newest `keep`, and everything older than `before`.
    pub fn trim_git_journal(&self, checkout: &str, keep: u32, before: Timestamp) -> Result<()> {
        self.lock().execute(
            "DELETE FROM git_journal WHERE at < ?3 OR checkout = ?1 AND id NOT IN
                 (SELECT id FROM git_journal WHERE checkout = ?1 ORDER BY id DESC LIMIT ?2)",
            params![checkout, keep, before.0],
        )?;
        Ok(())
    }

    /// The repositories the last walk of a project found, in its order.
    pub fn project_repos(&self, project: &ProjectId) -> Result<Vec<ProjectRepo>> {
        let conn = self.lock();
        let mut stmt =
            conn.prepare_cached("SELECT path, kind FROM git_project_repos WHERE project_id = ?1 ORDER BY rowid")?;
        let rows = stmt
            .query_map([project.as_str()], |row| {
                Ok(ProjectRepo { path: PathBuf::from(row.get::<_, String>(0)?), kind: row.get(1)? })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Replaces the repositories of a project, in the order given. The project must exist.
    pub fn set_project_repos(&self, project: &ProjectId, repos: &[ProjectRepo]) -> Result<()> {
        self.write(|conn| {
            let known: Option<i64> = conn
                .query_row("SELECT 1 FROM projects WHERE id = ?1", [project.as_str()], |row| row.get(0))
                .optional()?;
            if known.is_none() {
                return Err(StoreError::NotFound(format!("project {project}")));
            }
            conn.execute("DELETE FROM git_project_repos WHERE project_id = ?1", [project.as_str()])?;
            let mut insert = conn.prepare_cached(
                "INSERT OR IGNORE INTO git_project_repos (project_id, path_key, path, kind) VALUES (?1, ?2, ?3, ?4)",
            )?;
            for r in repos {
                insert.execute(params![project.as_str(), path_key(&r.path), path_text(&r.path)?, r.kind])?;
            }
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::Project;

    type TestResultOf<T> = std::result::Result<T, Box<dyn std::error::Error>>;
    type TestResult = TestResultOf<()>;

    fn project(id: &str, path: &str) -> Project {
        Project { id: ProjectId::new(id), name: id.into(), path: PathBuf::from(path), repo: None }
    }

    #[test]
    fn folders_keep_the_users_choices() -> TestResult {
        let store = Store::open_in_memory()?;
        assert!(store.git_folders()?.is_empty() && store.git_folder("x")?.is_none());
        let mut f = GitFolder::new(r"c:\src\atlas".into(), PathBuf::from(r"C:\src\atlas"), Timestamp(5));
        store.put_git_folder(&f)?;
        assert_eq!(store.git_folder(&f.key)?, Some(f.clone()));
        f.safe = Some("C:/src/atlas".into());
        f.programs = Some(BTreeMap::from([("pre-commit".to_string(), "ab".repeat(32))]));
        f.options = GitFolderOptions {
            long_paths: true,
            order: Some(CommitOrder::Plain),
            push_to: BTreeMap::from([("main".to_string(), "origin/trunk".to_string())]),
            push_hosts: vec!["git.example".into()],
        };
        f.fetched_at = Some(Timestamp(7));
        store.put_git_folder(&f)?;
        assert_eq!(store.git_folders()?, vec![f.clone()]);
        assert!(matches!(
            store.put_git_folder(&GitFolder::new(String::new(), PathBuf::new(), Timestamp(0))),
            Err(StoreError::Invalid(_))
        ));
        // What is missing or unreadable counts as not chosen; an unreadable list accepts nothing.
        store.lock().execute("UPDATE git_folders SET options = '{\"longPaths\":true}'", [])?;
        assert!(store.git_folder(&f.key)?.is_some_and(|g| g.options.long_paths && g.options.order.is_none()));
        store.lock().execute("UPDATE git_folders SET options = '{\"order\":\"x\"}', programs = 'x'", [])?;
        let read = store.git_folders()?;
        assert_eq!(read[0].options, GitFolderOptions::default());
        assert_eq!((&read[0].programs, &read[0].safe), (&Some(BTreeMap::new()), &f.safe));
        store.delete_git_folder(&f.key)?;
        store.delete_git_folder(&f.key)?;
        assert!(store.git_folders()?.is_empty());
        Ok(())
    }

    #[test]
    fn the_journal_keeps_the_order_in_which_operations_were_done_and_taken_back() -> TestResult {
        let store = Store::open_in_memory()?;
        let add =
            |checkout: &str, kind: &str, at: i64| store.add_git_journal(checkout, kind, Timestamp(at), true, "{}");
        let top = |checkout: &str, done: bool| -> TestResultOf<Option<String>> {
            Ok(store.git_journal_top(checkout, done)?.map(|r| r.kind))
        };
        assert!(store.git_journal_top("a", true)?.is_none());
        assert!(matches!(store.add_git_journal("", "x", Timestamp(0), true, "{}"), Err(StoreError::Invalid(_))));
        add("a", "commit", 10)?;
        add("b", "other", 10)?;
        add("a", "switch", 20)?;
        assert_eq!(top("a", true)?.as_deref(), Some("switch"));
        // Taken back one after the other; the last one comes back first.
        for _ in 0..2 {
            let row = store.git_journal_top("a", true)?.ok_or("no row")?;
            store.move_git_journal(row.id, false, Some("[1]"))?;
        }
        assert_eq!((top("a", true)?, top("a", false)?.as_deref()), (None, Some("commit")));
        let row = store.git_journal_top("a", false)?.ok_or("no row")?;
        assert_eq!((row.data.as_str(), row.at, row.done), ("[1]", Timestamp(10), false));
        store.move_git_journal(row.id, true, None)?;
        assert_eq!((top("a", true)?.as_deref(), top("a", false)?.as_deref()), (Some("commit"), Some("switch")));
        let row = store.git_journal_top("a", true)?.ok_or("no row")?;
        assert_eq!(row.data, "[1]", "the data stays");
        // A new operation forgets what was taken back, in its checkout only.
        store.forget_undone("a")?;
        assert_eq!(top("a", false)?, None);
        assert_eq!(top("b", true)?.as_deref(), Some("other"));
        for n in 0..5 {
            add("a", &format!("n{n}"), 100 + n)?;
        }
        store.trim_git_journal("a", 2, Timestamp(50))?;
        let mut left = Vec::new();
        while let Some(row) = store.git_journal_top("a", true)? {
            left.push(row.kind);
            store.delete_git_journal(row.id)?;
            store.delete_git_journal(row.id)?;
        }
        assert_eq!(left, ["n4", "n3"]);
        assert_eq!(top("b", true)?, None, "too old");
        Ok(())
    }

    #[test]
    fn a_projects_repositories_are_replaced_as_a_whole_and_go_with_it() -> TestResult {
        let store = Store::open_in_memory()?;
        let p = project("p1", r"C:\src\atlas");
        store.upsert_project(&p)?;
        let repo = |path: &str, kind: &str| ProjectRepo { path: PathBuf::from(path), kind: kind.into() };
        let found =
            [repo(r"C:\src\atlas", "root"), repo(r"C:\src\atlas\libs\a", "nested"), repo(r"D:\wt\x", "worktree")];
        store.set_project_repos(&p.id, &found)?;
        assert_eq!(store.project_repos(&p.id)?, found);
        // The same folder in another spelling is one row.
        store.set_project_repos(&p.id, &[found[1].clone(), repo(r"c:\SRC\atlas\libs\a\", "nested")])?;
        assert_eq!(store.project_repos(&p.id)?.len(), if cfg!(windows) { 1 } else { 2 });
        assert!(matches!(store.set_project_repos(&ProjectId::new("nope"), &found), Err(StoreError::NotFound(_))));
        store.delete_project(&p.id)?;
        assert!(store.project_repos(&p.id)?.is_empty());
        Ok(())
    }
}
