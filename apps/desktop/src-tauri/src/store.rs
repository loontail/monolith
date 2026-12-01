//! `StoreHandle`: the shell's only door to persistent state.
//!
//! STORE SWITCH. `SQLITE_STORE_ENABLED` opens the monolith-store database; setting it to
//! `false` runs the shell on `Memory` (settings last for this run, lists stay empty).
//! Every caller goes through the methods of `StoreHandle`, so nothing else changes.

use std::collections::BTreeMap;
use std::sync::Mutex;

use std::path::Path;

use monolith_core::{Paths, Profile, Project, ProjectId, Timestamp};
use monolith_store::{
    ChatHit, GitFolder, JournalRow, ProjectRepo, SessionFilter, SessionRow, Store, StoreError, path_key,
};
use serde_json::Value;

/// The switch: `true` opens the database in `<MONOLITH_HOME>\db` through monolith-store.
pub const SQLITE_STORE_ENABLED: bool = true;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StoreMode {
    Sqlite,
    /// In-memory fallback: settings last until the app exits.
    Memory,
    /// The database could not be opened; running on the in-memory fallback.
    MemoryAfterError,
}

pub enum StoreHandle {
    Sqlite(Store),
    Memory {
        settings: Mutex<BTreeMap<String, Value>>,
        projects: Mutex<Vec<Project>>,
        git: GitMemory,
        after_error: bool,
    },
}

/// What the fallback keeps about git folders.
#[derive(Default)]
pub struct GitMemory {
    folders: Mutex<BTreeMap<String, GitFolder>>,
    repos: Mutex<BTreeMap<ProjectId, Vec<ProjectRepo>>>,
    /// Undo and Redo, by checkout.
    journal: Mutex<Vec<(String, JournalRow)>>,
}

impl GitMemory {
    fn next_id(journal: &[(String, JournalRow)]) -> i64 {
        journal.iter().map(|(_, r)| r.id).max().unwrap_or(0) + 1
    }
}

impl StoreHandle {
    pub fn open(paths: &Paths) -> StoreHandle {
        if SQLITE_STORE_ENABLED {
            match Store::open_in(&paths.db()) {
                Ok(store) => return StoreHandle::Sqlite(store),
                Err(e) => {
                    tracing::error!(error = %e, "cannot open the database; using the in-memory fallback");
                    return StoreHandle::memory(true);
                }
            }
        }
        StoreHandle::memory(false)
    }

    pub fn memory(after_error: bool) -> StoreHandle {
        StoreHandle::Memory {
            settings: Mutex::new(BTreeMap::new()),
            projects: Mutex::new(Vec::new()),
            git: GitMemory::default(),
            after_error,
        }
    }

    /// An in-memory SQLite store with the full schema (tests).
    #[cfg(test)]
    pub fn sqlite_in_memory() -> Result<StoreHandle, StoreError> {
        Ok(StoreHandle::Sqlite(Store::open_in_memory()?))
    }

    /// Whether the database can be written (tests: a full disk).
    #[cfg(test)]
    pub fn set_writable(&self, writable: bool) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.set_writable(writable),
            StoreHandle::Memory { .. } => Ok(()),
        }
    }

    pub fn mode(&self) -> StoreMode {
        match self {
            StoreHandle::Sqlite(_) => StoreMode::Sqlite,
            StoreHandle::Memory { after_error: false, .. } => StoreMode::Memory,
            StoreHandle::Memory { after_error: true, .. } => StoreMode::MemoryAfterError,
        }
    }

    /// The database. What is kept in it alone (Git profiles) is not there without it.
    pub fn database(&self) -> Result<&Store, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => Ok(store),
            StoreHandle::Memory { .. } => Err(StoreError::Invalid("the database is not open".to_string())),
        }
    }

    pub fn setting_get(&self, key: &str) -> Result<Option<Value>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.setting_get(key),
            StoreHandle::Memory { settings, .. } => Ok(lock(settings).get(key).cloned()),
        }
    }

    pub fn setting_set(&self, key: &str, value: &Value) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.setting_set(key, value),
            StoreHandle::Memory { settings, .. } => {
                lock(settings).insert(key.to_string(), value.clone());
                Ok(())
            }
        }
    }

    /// Removes a setting (idempotent).
    pub fn setting_delete(&self, key: &str) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.setting_delete(key),
            StoreHandle::Memory { settings, .. } => {
                lock(settings).remove(key);
                Ok(())
            }
        }
    }

    /// The keys that start with `prefix`.
    pub fn setting_keys(&self, prefix: &str) -> Result<Vec<String>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.setting_keys(prefix),
            StoreHandle::Memory { settings, .. } => {
                Ok(lock(settings).keys().filter(|key| key.starts_with(prefix)).cloned().collect())
            }
        }
    }

    pub fn list_profiles(&self) -> Result<Vec<Profile>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.list_profiles(),
            StoreHandle::Memory { .. } => Ok(Vec::new()),
        }
    }

    pub fn list_sessions(&self, filter: &SessionFilter) -> Result<Vec<SessionRow>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.list_sessions(filter),
            StoreHandle::Memory { .. } => Ok(Vec::new()),
        }
    }

    /// The chats whose texts match, each with its best one.
    pub fn search_chats(&self, query: &str, limit: u32) -> Result<Vec<ChatHit>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.search_chats(query, limit),
            StoreHandle::Memory { .. } => Ok(Vec::new()),
        }
    }

    pub fn list_projects(&self) -> Result<Vec<Project>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.list_projects(),
            StoreHandle::Memory { projects, .. } => Ok(lock(projects).clone()),
        }
    }

    pub fn get_project(&self, id: &ProjectId) -> Result<Option<Project>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.get_project(id),
            StoreHandle::Memory { projects, .. } => Ok(lock(projects).iter().find(|p| &p.id == id).cloned()),
        }
    }

    pub fn find_project_by_path(&self, path: &Path) -> Result<Option<Project>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.find_project_by_path(path),
            StoreHandle::Memory { projects, .. } => {
                Ok(lock(projects).iter().find(|p| path_key(&p.path) == path_key(path)).cloned())
            }
        }
    }

    pub fn upsert_project(&self, project: &Project) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.upsert_project(project),
            StoreHandle::Memory { projects, .. } => {
                let mut projects = lock(projects);
                let key = path_key(&project.path);
                if projects.iter().any(|p| p.id != project.id && path_key(&p.path) == key) {
                    return Err(StoreError::Invalid(format!("folder {} already belongs to a project", key)));
                }
                projects.retain(|p| p.id != project.id);
                projects.push(project.clone());
                projects.sort_by_key(|p| path_key(&p.path));
                Ok(())
            }
        }
    }

    /// Forgets a project (never its folder); refused while sessions belong to it.
    pub fn delete_project(&self, id: &ProjectId) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.delete_project(id),
            // The fallback has no sessions, so nothing can refer to a project.
            StoreHandle::Memory { projects, git, .. } => {
                lock(projects).retain(|p| &p.id != id);
                lock(&git.repos).remove(id);
                Ok(())
            }
        }
    }

    /// Every git folder something is kept for.
    pub fn git_folders(&self) -> Result<Vec<GitFolder>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.git_folders(),
            StoreHandle::Memory { git, .. } => Ok(lock(&git.folders).values().cloned().collect()),
        }
    }

    pub fn git_folder(&self, key: &str) -> Result<Option<GitFolder>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.git_folder(key),
            StoreHandle::Memory { git, .. } => Ok(lock(&git.folders).get(key).cloned()),
        }
    }

    pub fn put_git_folder(&self, folder: &GitFolder) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.put_git_folder(folder),
            StoreHandle::Memory { git, .. } => {
                lock(&git.folders).insert(folder.key.clone(), folder.clone());
                Ok(())
            }
        }
    }

    pub fn delete_git_folder(&self, key: &str) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.delete_git_folder(key),
            StoreHandle::Memory { git, .. } => {
                lock(&git.folders).remove(key);
                Ok(())
            }
        }
    }

    /// Adds an operation that can be taken back (or done again) in a checkout.
    pub fn add_git_journal(
        &self,
        checkout: &str,
        kind: &str,
        at: Timestamp,
        done: bool,
        data: &str,
    ) -> Result<i64, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.add_git_journal(checkout, kind, at, done, data),
            StoreHandle::Memory { git, .. } => {
                let mut journal = lock(&git.journal);
                let id = GitMemory::next_id(&journal);
                let row = JournalRow { id, kind: kind.to_string(), at, done, data: data.to_string() };
                journal.push((checkout.to_string(), row));
                Ok(id)
            }
        }
    }

    /// The operation of a checkout that was done last, or the one that was taken back last.
    pub fn git_journal_top(&self, checkout: &str, done: bool) -> Result<Option<JournalRow>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.git_journal_top(checkout, done),
            StoreHandle::Memory { git, .. } => {
                let journal = lock(&git.journal);
                let of = journal.iter().filter(|(c, r)| c == checkout && r.done == done).map(|(_, r)| r);
                Ok(of.max_by_key(|r| r.id).cloned())
            }
        }
    }

    /// An operation was taken back, or done again.
    pub fn move_git_journal(&self, id: i64, done: bool, data: Option<&str>) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.move_git_journal(id, done, data),
            StoreHandle::Memory { git, .. } => {
                let mut journal = lock(&git.journal);
                let next = GitMemory::next_id(&journal);
                if let Some((_, row)) = journal.iter_mut().find(|(_, r)| r.id == id) {
                    (row.id, row.done) = (next, done);
                    if let Some(data) = data {
                        row.data = data.to_string();
                    }
                }
                Ok(())
            }
        }
    }

    /// Forgets an operation.
    pub fn delete_git_journal(&self, id: i64) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.delete_git_journal(id),
            StoreHandle::Memory { git, .. } => {
                lock(&git.journal).retain(|(_, r)| r.id != id);
                Ok(())
            }
        }
    }

    /// Forgets what was taken back in a checkout.
    pub fn forget_undone(&self, checkout: &str) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.forget_undone(checkout),
            StoreHandle::Memory { git, .. } => {
                lock(&git.journal).retain(|(c, r)| c != checkout || r.done);
                Ok(())
            }
        }
    }

    /// Forgets operations of a checkout past the newest `keep`, and everything older than `before`.
    pub fn trim_git_journal(&self, checkout: &str, keep: u32, before: Timestamp) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.trim_git_journal(checkout, keep, before),
            StoreHandle::Memory { git, .. } => {
                let mut journal = lock(&git.journal);
                let mut ids: Vec<i64> = journal.iter().filter(|(c, _)| c == checkout).map(|(_, r)| r.id).collect();
                ids.sort_unstable_by(|a, b| b.cmp(a));
                let old: Vec<i64> = ids.into_iter().skip(keep as usize).collect();
                journal.retain(|(_, r)| r.at >= before && !old.contains(&r.id));
                Ok(())
            }
        }
    }

    /// The repositories the last walk of a project found.
    pub fn project_repos(&self, project: &ProjectId) -> Result<Vec<ProjectRepo>, StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.project_repos(project),
            StoreHandle::Memory { git, .. } => Ok(lock(&git.repos).get(project).cloned().unwrap_or_default()),
        }
    }

    pub fn set_project_repos(&self, project: &ProjectId, repos: &[ProjectRepo]) -> Result<(), StoreError> {
        match self {
            StoreHandle::Sqlite(store) => store.set_project_repos(project, repos),
            StoreHandle::Memory { git, .. } => {
                lock(&git.repos).insert(project.clone(), repos.to_vec());
                Ok(())
            }
        }
    }
}

/// A poisoned lock only means another thread panicked mid-insert of a plain map entry;
/// the map itself stays consistent, so keep using it.
fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_fallback_keeps_settings_and_lists_nothing() {
        let store = StoreHandle::memory(false);
        assert_eq!(store.mode(), StoreMode::Memory);
        assert_eq!(store.setting_get("ui.theme").unwrap(), None);
        store.setting_set("ui.theme", &Value::from("light")).unwrap();
        assert_eq!(store.setting_get("ui.theme").unwrap(), Some(Value::from("light")));
        assert!(store.list_profiles().unwrap().is_empty());
        assert!(store.list_sessions(&SessionFilter::default()).unwrap().is_empty());
        assert!(store.search_chats("settings", 10).unwrap().is_empty());
    }

    #[test]
    fn keys_are_found_by_their_start() {
        for store in [StoreHandle::memory(false), StoreHandle::sqlite_in_memory().unwrap()] {
            for key in ["project.trust.p1", "project.trust.p2", "Project.x", "projectx", "chat.options.p1", "project%"]
            {
                store.setting_set(key, &Value::from(1)).unwrap();
            }
            assert_eq!(store.setting_keys("project.").unwrap(), ["project.trust.p1", "project.trust.p2"]);
            assert_eq!(store.setting_keys("project%").unwrap(), ["project%"], "a prefix is no pattern");
            assert!(store.setting_keys("nothing.").unwrap().is_empty());
        }
    }

    #[test]
    fn memory_fallback_keeps_projects_without_duplicates() {
        let store = StoreHandle::memory(true);
        let project = |id: &str, path: &str| Project {
            id: ProjectId::new(id),
            name: String::new(),
            path: std::path::PathBuf::from(path),
            repo: None,
        };
        // The same folder with a trailing separator, on Windows with `/` for `\`.
        let (b, a, b_again) = if cfg!(windows) { (r"D:\b", r"C:\a", "D:/b/") } else { ("/d/b", "/c/a", "/d/b/") };
        store.upsert_project(&project("b", b)).unwrap();
        store.upsert_project(&project("a", a)).unwrap();
        assert_eq!(store.list_projects().unwrap().iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert!(matches!(store.upsert_project(&project("c", b_again)), Err(StoreError::Invalid(_))));
        assert_eq!(store.find_project_by_path(Path::new(b_again)).unwrap().map(|p| p.id), Some(ProjectId::new("b")));
        store.delete_project(&ProjectId::new("b")).unwrap();
        assert_eq!(store.get_project(&ProjectId::new("b")).unwrap(), None);
        assert_eq!(store.get_project(&ProjectId::new("a")).unwrap().map(|p| p.id), Some(ProjectId::new("a")));
    }

    #[test]
    fn memory_fallback_keeps_git_folders_and_repositories_for_the_run() {
        let store = StoreHandle::memory(true);
        let f = GitFolder::new("k".into(), r"C:\a".into(), monolith_core::Timestamp(1));
        store.put_git_folder(&f).unwrap();
        assert_eq!(store.git_folder("k").unwrap(), Some(f.clone()));
        assert_eq!(store.git_folders().unwrap(), vec![f]);
        store.delete_git_folder("k").unwrap();
        assert!(store.git_folders().unwrap().is_empty());
        let id = ProjectId::new("p");
        let repos = vec![ProjectRepo { path: r"C:\a".into(), kind: "root".into() }];
        store.set_project_repos(&id, &repos).unwrap();
        assert_eq!(store.project_repos(&id).unwrap(), repos);
        store.delete_project(&id).unwrap();
        assert!(store.project_repos(&id).unwrap().is_empty());
    }

    #[test]
    fn memory_fallback_keeps_the_git_journal_for_the_run() {
        for store in [StoreHandle::memory(true), StoreHandle::sqlite_in_memory().unwrap()] {
            let add = |kind: &str, at: i64| store.add_git_journal("a", kind, Timestamp(at), true, "{}").unwrap();
            let top = |done: bool| store.git_journal_top("a", done).unwrap().map(|r| (r.kind, r.data));
            let named = |kind: &str, data: &str| Some((kind.to_string(), data.to_string()));
            let first = add("commit", 10);
            let second = add("switch", 20);
            store.move_git_journal(second, false, Some("[1]")).unwrap();
            assert_eq!((top(true), top(false)), (named("commit", "{}"), named("switch", "[1]")));
            store.move_git_journal(first, false, None).unwrap();
            assert_eq!((top(true), top(false)), (None, named("commit", "{}")));
            assert_eq!(store.git_journal_top("b", false).unwrap(), None);
            store.forget_undone("a").unwrap();
            assert_eq!(top(false), None);
            let ids: Vec<i64> = (0..4).map(|n| add(&format!("n{n}"), 100 + n)).collect();
            store.trim_git_journal("a", 3, Timestamp(102)).unwrap();
            store.delete_git_journal(ids[3]).unwrap();
            assert_eq!(top(true), named("n2", "{}"));
            store.delete_git_journal(ids[2]).unwrap();
            assert_eq!(top(true), None);
        }
    }

    #[test]
    fn the_switch_selects_the_store_mode() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().to_path_buf() };
        std::fs::create_dir_all(paths.db()).unwrap();
        let store = StoreHandle::open(&paths);
        let expected = if SQLITE_STORE_ENABLED { StoreMode::Sqlite } else { StoreMode::Memory };
        assert_eq!(store.mode(), expected);
        store.setting_set("ui.theme", &Value::from("light")).unwrap();
        assert_eq!(store.setting_get("ui.theme").unwrap(), Some(Value::from("light")));
    }

    /// A data root that another build ran on: whatever its database is, this one works.
    #[test]
    fn a_database_of_another_build_does_not_stop_this_one() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().to_path_buf() };
        std::fs::create_dir_all(paths.db()).unwrap();
        let other = paths.db().join("monolith.sqlite");
        std::fs::write(&other, b"another layout").unwrap();
        let store = StoreHandle::open(&paths);
        assert_eq!(store.mode(), StoreMode::Sqlite);
        assert!(store.list_sessions(&SessionFilter::default()).unwrap().is_empty());
        assert!(store.search_chats("settings", 10).unwrap().is_empty());
        assert_eq!(std::fs::read(&other).unwrap(), b"another layout");
    }
}
