//! Projects: folders Monolith knows. Adding a folder
//! canonicalizes and deduplicates its path; its name starts as the folder name and can be
//! renamed. What Settings keeps about one, and its removal, is project_settings.rs.

use std::ffi::OsString;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::{Arc, Mutex, PoisonError};

use monolith_core::{Project, ProjectId};
use monolith_store::StoreError;
use serde::Serialize;
use tauri::State;

use crate::ipc::{AppState, IpcError, join_error, platform_error};
use crate::store::StoreHandle;
use crate::{paths, platform};

/// The longest project name, in characters.
pub const MAX_NAME_CHARS: usize = 80;

/// One project as the UI sees it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectItem {
    pub id: ProjectId,
    /// The display name; never empty.
    pub name: String,
    /// The canonical folder path.
    pub path: String,
    /// The folder is gone (moved, deleted, or its drive is not mounted).
    pub missing: bool,
}

impl ProjectItem {
    pub fn new(project: &Project) -> ProjectItem {
        ProjectItem {
            id: project.id.clone(),
            name: project.name.clone(),
            path: project.path.to_string_lossy().into_owned(),
            missing: !project.path.is_dir(),
        }
    }
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum FolderError {
    #[error("no folder was given")]
    Empty,
    #[error("the folder path is not absolute")]
    NotAbsolute,
    #[error("the folder does not exist or cannot be opened")]
    NotFound,
    #[error("the path is not a folder")]
    NotAFolder,
    #[error("Monolith's own data folders cannot be projects")]
    Reserved,
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum NewFolderError {
    #[error("the folder name is empty")]
    Empty,
    #[error("the folder name is longer than {MAX_NAME_CHARS} characters")]
    TooLong,
    #[error("a folder name cannot hold \\ / : * ? \" < > | or control characters, or end with a dot or a space")]
    BadCharacters,
    #[error("the system keeps this name for a device")]
    Reserved,
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum NameError {
    #[error("the name is empty")]
    Empty,
    #[error("the name is longer than {MAX_NAME_CHARS} characters")]
    TooLong,
    #[error("the name contains control characters")]
    BadCharacters,
}

/// The folder a project would record for `raw`: absolute, existing, canonical (links
/// resolved, without the `\\?\` prefix where the short form means the same path), and
/// not one of Monolith's own folders. `reserved[0]` is the data root, which is refused
/// itself; every other entry is refused with everything below it.
pub fn canonical_folder(raw: &str, reserved: &[PathBuf]) -> Result<PathBuf, FolderError> {
    if raw.trim().is_empty() {
        return Err(FolderError::Empty);
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err(FolderError::NotAbsolute);
    }
    let canonical = std::fs::canonicalize(path).map_err(|_| FolderError::NotFound)?;
    if !canonical.is_dir() {
        return Err(FolderError::NotAFolder);
    }
    let folder = simplify(canonical);
    if is_reserved(&folder, reserved) {
        return Err(FolderError::Reserved);
    }
    Ok(folder)
}

/// `folder` (canonical) is the data root `reserved[0]`, or in one of the other `reserved` folders.
fn is_reserved(folder: &Path, reserved: &[PathBuf]) -> bool {
    reserved.iter().enumerate().any(|(index, dir)| {
        let dir = std::fs::canonicalize(dir).map(simplify).unwrap_or_else(|_| dir.clone());
        if index == 0 { same_path(folder, &dir) } else { is_within(folder, &dir) }
    })
}

/// A name a new project folder may have: trimmed, one folder of 1..=MAX_NAME_CHARS characters
/// that every file system and the Win32 layer keep as written (no separators, wildcards, control
/// characters, trailing dot or space, `.` or `..`, or device name).
pub fn new_folder_name(raw: &str) -> Result<String, NewFolderError> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(NewFolderError::Empty);
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(NewFolderError::TooLong);
    }
    let odd = |c: char| c.is_control() || matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|');
    if name == "." || name == ".." || name.ends_with('.') || name.chars().any(odd) {
        return Err(NewFolderError::BadCharacters);
    }
    // What is left that Win32 does not keep: a device's name.
    if !win32_safe(name) {
        return Err(NewFolderError::Reserved);
    }
    Ok(name.to_string())
}

/// Makes the folder `name` in `parent` (canonical, not reserved) and adds it as a project. Refused:
/// a folder or file of that name is there already, or the new folder would be one of Monolith's own.
pub fn create(store: &StoreHandle, parent: &Path, name: &str, reserved: &[PathBuf]) -> Result<Project, IpcError> {
    let folder = parent.join(name);
    if is_reserved(&folder, reserved) {
        return Err(IpcError::InvalidValue(FolderError::Reserved.to_string()));
    }
    match std::fs::create_dir(&folder) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err(IpcError::InvalidValue(format!("there is already something named {name} in that folder")));
        }
        Err(e) => return Err(platform_error("cannot make a project folder")(e)),
    }
    let (project, _) = add(store, folder)?;
    Ok(project)
}

/// The folders `create` made in this run. The only folders Monolith ever deletes itself: one of
/// them, still empty, when the user gives up on the project made for it (a clone that failed).
#[derive(Default)]
pub struct MadeFolders(Mutex<Vec<PathBuf>>);

impl MadeFolders {
    pub fn note(&self, folder: &Path) {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).push(folder.to_path_buf());
    }

    /// Deletes `folder` when this run made it and it is a folder (no link), empty: anything in it,
    /// a folder that was there before and everything outside it stay. Whether it is gone.
    pub fn delete_if_empty(&self, folder: &Path) -> bool {
        let made = {
            let mut list = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            let at = list.iter().position(|f| same_path(f, folder));
            at.map(|at| list.remove(at))
        };
        let Some(made) = made else { return false };
        let Ok(meta) = std::fs::symlink_metadata(&made) else { return false };
        if !meta.is_dir() || meta.file_type().is_symlink() {
            return false;
        }
        // Only an empty folder goes: the system refuses one that holds anything.
        match std::fs::remove_dir(&made) {
            Ok(()) => true,
            Err(e) => {
                tracing::info!(error = %e, "a made project folder was left");
                false
            }
        }
    }
}

/// A trimmed project name of 1..=MAX_NAME_CHARS characters without control characters.
pub fn valid_name(raw: &str) -> Result<String, NameError> {
    let name = raw.trim();
    if name.is_empty() {
        return Err(NameError::Empty);
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(NameError::TooLong);
    }
    if name.chars().any(char::is_control) {
        return Err(NameError::BadCharacters);
    }
    Ok(name.to_string())
}

/// The last component of a folder, or the whole path for a drive or share root.
pub fn folder_name(path: &Path) -> String {
    path.file_name().map_or_else(|| path.to_string_lossy().into_owned(), |n| n.to_string_lossy().into_owned())
}

/// Adds `folder` (already canonical), or returns the project that already has it.
/// Returns the project and whether it is new.
pub fn add(store: &StoreHandle, folder: PathBuf) -> Result<(Project, bool), StoreError> {
    if let Some(existing) = store.find_project_by_path(&folder)? {
        return Ok((existing, false));
    }
    let project = Project {
        id: ProjectId::new(uuid::Uuid::new_v4().simple().to_string()),
        name: folder_name(&folder),
        path: folder,
        repo: None,
    };
    store.upsert_project(&project)?;
    Ok((project, true))
}

/// Renames a project (`name` already validated).
pub fn rename(store: &StoreHandle, id: &ProjectId, name: String) -> Result<Project, StoreError> {
    let mut project = store.get_project(id)?.ok_or_else(|| StoreError::NotFound(format!("project {id}")))?;
    project.name = name;
    store.upsert_project(&project)?;
    Ok(project)
}

/// Turns `\\?\C:\x` into `C:\x` and `\\?\UNC\server\share\x` into `\\server\share\x`
/// when the short form names the same file: every component survives Win32 path
/// normalization unchanged and the result stays below MAX_PATH. Anything else is
/// returned as is.
pub fn simplify(path: PathBuf) -> PathBuf {
    let mut components = path.components();
    let Some(Component::Prefix(prefix)) = components.next() else { return path };
    let mut short = match prefix.kind() {
        Prefix::VerbatimDisk(drive) => OsString::from(format!("{}:", char::from(drive))),
        Prefix::VerbatimUNC(server, share) => {
            let mut s = OsString::from(r"\\");
            s.push(server);
            s.push(r"\");
            s.push(share);
            s
        }
        _ => return path,
    };
    let rest: Vec<Component<'_>> = components.collect();
    if !rest.iter().all(|c| match c {
        Component::RootDir => true,
        Component::Normal(name) => win32_safe(&name.to_string_lossy()),
        _ => false,
    }) {
        return path;
    }
    let rest: PathBuf = rest.into_iter().collect();
    short.push(rest.as_os_str());
    // MAX_PATH (260) counts the terminating NUL.
    if short.encode_wide_len() >= 260 {
        return path;
    }
    PathBuf::from(short)
}

/// A file name the Win32 layer keeps as written: no trailing dot or space, no reserved
/// device name (CON, NUL, COM1, ... with or without an extension), no wildcard.
fn win32_safe(name: &str) -> bool {
    const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];
    if name.is_empty() || name.ends_with('.') || name.ends_with(' ') || name.contains(['*', '?', '"', '<', '>', '|']) {
        return false;
    }
    let stem = name.split('.').next().unwrap_or(name).trim_end().to_ascii_uppercase();
    // COM0-9 and LPT0-9, and the superscript digits Windows also treats as device numbers.
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|n| {
            let mut digits = n.chars();
            digits.next().is_some_and(|c| c.is_ascii_digit() || matches!(c, '\u{b9}' | '\u{b2}' | '\u{b3}'))
                && digits.next().is_none()
        })
    };
    !(RESERVED.contains(&stem.as_str()) || numbered("COM") || numbered("LPT"))
}

trait WideLen {
    fn encode_wide_len(&self) -> usize;
}

impl WideLen for OsString {
    #[cfg(windows)]
    fn encode_wide_len(&self) -> usize {
        use std::os::windows::ffi::OsStrExt;
        self.encode_wide().count()
    }
    #[cfg(not(windows))]
    fn encode_wide_len(&self) -> usize {
        self.len()
    }
}

/// Paths compared component by component, ignoring case on Windows.
fn key(path: &Path) -> Vec<String> {
    path.components()
        .filter(|c| !matches!(c, Component::CurDir))
        .map(|c| {
            let text = c.as_os_str().to_string_lossy();
            if cfg!(windows) { text.to_lowercase() } else { text.into_owned() }
        })
        .collect()
}

pub(crate) fn same_path(a: &Path, b: &Path) -> bool {
    key(a) == key(b)
}

pub(crate) fn is_within(path: &Path, dir: &Path) -> bool {
    let (path, dir) = (key(path), key(dir));
    path.len() >= dir.len() && path[..dir.len()] == dir[..]
}

// ---------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------

/// Projects known to Monolith, ordered by folder.
#[tauri::command]
#[specta::specta]
pub async fn projects_list(state: State<'_, AppState>) -> Result<Vec<ProjectItem>, IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        // `ProjectItem::new` checks whether each folder still exists: file-system IO.
        Ok(store.list_projects()?.iter().map(ProjectItem::new).collect())
    })
    .await
    .map_err(join_error)?
}

/// Adds a folder as a project, or returns the project that already has it. The path is
/// canonicalized; Monolith's own data folders are refused.
#[tauri::command]
#[specta::specta]
pub async fn project_add(state: State<'_, AppState>, path: String) -> Result<ProjectItem, IpcError> {
    let store = Arc::clone(&state.store);
    // The data root first (refused itself; its scratch area stays usable), then the
    // folders Monolith keeps its data in (refused with everything below them).
    let reserved = paths::all_dirs(&state.paths);
    tauri::async_runtime::spawn_blocking(move || {
        let folder = canonical_folder(&path, &reserved).map_err(|e| IpcError::InvalidValue(e.to_string()))?;
        let (project, new) = add(&store, folder)?;
        if new {
            tracing::info!(id = %project.id, "project added");
        }
        Ok(ProjectItem::new(&project))
    })
    .await
    .map_err(join_error)?
}

/// Makes a new folder `name` in the folder `parent` and adds it as a project (New folder… in the
/// project switcher). The parent is checked as `project_add` checks a folder; the name is one folder
/// name (`new_folder_name`); an existing folder of that name is refused, never taken.
#[tauri::command]
#[specta::specta]
pub async fn project_create(state: State<'_, AppState>, parent: String, name: String) -> Result<ProjectItem, IpcError> {
    let store = Arc::clone(&state.store);
    let made = Arc::clone(&state.made);
    let reserved = paths::all_dirs(&state.paths);
    tauri::async_runtime::spawn_blocking(move || {
        let name = new_folder_name(&name).map_err(|e| IpcError::InvalidValue(e.to_string()))?;
        let parent = canonical_folder(&parent, &reserved).map_err(|e| IpcError::InvalidValue(e.to_string()))?;
        let project = create(&store, &parent, &name, &reserved)?;
        made.note(&project.path);
        tracing::info!(id = %project.id, "project folder made and added");
        Ok(ProjectItem::new(&project))
    })
    .await
    .map_err(join_error)?
}

/// Renames a project; the name is trimmed and checked.
#[tauri::command]
#[specta::specta]
pub async fn project_rename(state: State<'_, AppState>, id: ProjectId, name: String) -> Result<ProjectItem, IpcError> {
    let name = valid_name(&name).map_err(|e| IpcError::InvalidValue(e.to_string()))?;
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || Ok(ProjectItem::new(&rename(&store, &id, name)?)))
        .await
        .map_err(join_error)?
}

/// Opens Explorer on a project's folder, after checking that it is an existing folder.
#[tauri::command]
#[specta::specta]
pub async fn project_reveal(state: State<'_, AppState>, id: ProjectId) -> Result<(), IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        let project = store.get_project(&id)?.ok_or_else(|| IpcError::NotFound(format!("project {id}")))?;
        platform::open_folder(&project.path).map_err(platform_error("cannot open a project folder"))
    })
    .await
    .map_err(join_error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_trimmed_and_bounded() {
        assert_eq!(valid_name("  web app ").unwrap(), "web app");
        assert_eq!(valid_name("Проект"), Ok("Проект".to_string()));
        assert_eq!(valid_name("   "), Err(NameError::Empty));
        assert_eq!(valid_name(&"x".repeat(MAX_NAME_CHARS)).map(|n| n.len()), Ok(MAX_NAME_CHARS));
        assert_eq!(valid_name(&"x".repeat(MAX_NAME_CHARS + 1)), Err(NameError::TooLong));
        assert_eq!(valid_name("a\u{7}b"), Err(NameError::BadCharacters));
        assert_eq!(valid_name("a\nb"), Err(NameError::BadCharacters));
    }

    #[test]
    fn new_folder_names_are_one_plain_folder() {
        assert_eq!(new_folder_name("  atlas ").unwrap(), "atlas");
        assert_eq!(new_folder_name("my app.v2"), Ok("my app.v2".to_string()));
        assert_eq!(new_folder_name("Проект"), Ok("Проект".to_string()));
        assert_eq!(new_folder_name(" "), Err(NewFolderError::Empty));
        assert_eq!(new_folder_name(&"x".repeat(MAX_NAME_CHARS + 1)), Err(NewFolderError::TooLong));
        for bad in ["a/b", r"a\b", "c:", "..", ".", "a?", "a*", "a|b", "<a>", "a\u{7}", "dot.", "\"a\""] {
            assert_eq!(new_folder_name(bad), Err(NewFolderError::BadCharacters), "{bad}");
        }
        for device in ["con", "NUL.txt", "com1", "LPT9"] {
            assert_eq!(new_folder_name(device), Err(NewFolderError::Reserved), "{device}");
        }
    }

    #[test]
    fn a_new_folder_is_made_once_and_added() {
        let dir = tempfile::tempdir().unwrap();
        let store = StoreHandle::memory(false);
        let parent = canonical_folder(&dir.path().to_string_lossy(), &[]).unwrap();
        let project = create(&store, &parent, "atlas", &[]).unwrap();
        assert!(project.path.is_dir());
        assert_eq!(project.name, "atlas");
        assert_eq!(store.find_project_by_path(&project.path).unwrap().map(|p| p.id), Some(project.id.clone()));
        // A name taken is refused, never taken over.
        assert!(matches!(create(&store, &parent, "atlas", &[]), Err(IpcError::InvalidValue(_))));
        // Nor is a folder made among Monolith's own.
        let own = parent.join("data");
        std::fs::create_dir(&own).unwrap();
        let refused = create(&store, &own, "x", &[parent.join("elsewhere"), own.clone()]);
        assert!(matches!(refused, Err(IpcError::InvalidValue(_))));
        assert!(!own.join("x").exists());
    }

    #[test]
    fn only_an_empty_folder_made_here_is_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let store = StoreHandle::memory(false);
        let parent = canonical_folder(&dir.path().to_string_lossy(), &[]).unwrap();
        let made = MadeFolders::default();
        // A folder that was there before is never one this run made.
        let before = parent.join("before");
        std::fs::create_dir(&before).unwrap();
        assert!(!made.delete_if_empty(&before));
        assert!(before.is_dir());
        // A made folder that holds something stays, with what it holds; it is not asked for again.
        let full = create(&store, &parent, "full", &[]).unwrap().path;
        made.note(&full);
        std::fs::write(full.join("kept.txt"), b"x").unwrap();
        assert!(!made.delete_if_empty(&full));
        assert!(full.join("kept.txt").is_file());
        std::fs::remove_file(full.join("kept.txt")).unwrap();
        assert!(!made.delete_if_empty(&full));
        assert!(full.is_dir());
        // An empty made folder goes, and only it: the parent and its neighbours stay.
        let empty = create(&store, &parent, "empty", &[]).unwrap().path;
        made.note(&empty);
        assert!(made.delete_if_empty(&empty));
        assert!(!empty.exists());
        assert!(parent.is_dir() && before.is_dir() && full.is_dir());
        // Gone already: nothing to do.
        assert!(!made.delete_if_empty(&empty));
    }

    #[test]
    fn folder_names() {
        assert_eq!(folder_name(Path::new(r"C:\src\monolith")), "monolith");
        assert_eq!(folder_name(Path::new(r"C:\")), r"C:\");
    }

    #[cfg(windows)]
    #[test]
    fn simplifies_verbatim_paths_only_when_safe() {
        let s = |p: &str| simplify(PathBuf::from(p)).to_string_lossy().into_owned();
        assert_eq!(s(r"\\?\C:\src\app"), r"C:\src\app");
        assert_eq!(s(r"\\?\C:\"), r"C:\");
        assert_eq!(s(r"\\?\UNC\server\share\app"), r"\\server\share\app");
        assert_eq!(s(r"C:\src\app"), r"C:\src\app");
        // The short form would name something else, or is too long: keep the long form.
        assert_eq!(s(r"\\?\C:\src\trailing."), r"\\?\C:\src\trailing.");
        assert_eq!(s(r"\\?\C:\src\space "), r"\\?\C:\src\space ");
        assert_eq!(s(r"\\?\C:\src\con"), r"\\?\C:\src\con");
        assert_eq!(s(r"\\?\C:\src\nul.txt"), r"\\?\C:\src\nul.txt");
        assert_eq!(s(r"\\?\C:\src\COM1"), r"\\?\C:\src\COM1");
        assert_eq!(s(r"\\?\C:\src\console"), r"C:\src\console");
        let long = format!(r"\\?\C:\{}", "a".repeat(300));
        assert_eq!(s(&long), long);
        assert_eq!(s(r"\\?\GLOBALROOT\Device\x"), r"\\?\GLOBALROOT\Device\x");
    }

    #[test]
    fn canonical_folders_are_checked() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("home");
        let logs = root.join("logs");
        let project = root.join("scratch").join("app");
        std::fs::create_dir_all(&logs).unwrap();
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("file.txt"), b"x").unwrap();
        let reserved = vec![root.clone(), logs.clone()];

        let canonical = canonical_folder(&project.to_string_lossy(), &reserved).unwrap();
        assert!(canonical.is_absolute());
        assert!(same_path(&canonical, &simplify(std::fs::canonicalize(&project).unwrap())));
        assert!(!canonical.to_string_lossy().starts_with(r"\\?\"), "{}", canonical.display());

        let check = |p: &Path| canonical_folder(&p.to_string_lossy(), &reserved);
        assert_eq!(canonical_folder("", &reserved), Err(FolderError::Empty));
        assert_eq!(canonical_folder("relative\\path", &reserved), Err(FolderError::NotAbsolute));
        assert_eq!(check(&project.join("missing")), Err(FolderError::NotFound));
        assert_eq!(check(&project.join("file.txt")), Err(FolderError::NotAFolder));
        assert_eq!(check(&root), Err(FolderError::Reserved));
        assert_eq!(check(&logs), Err(FolderError::Reserved));
        std::fs::create_dir(logs.join("inner")).unwrap();
        assert_eq!(check(&logs.join("inner")), Err(FolderError::Reserved));
        // Folders next to the reserved ones (the dev scratch area) are fine.
        assert!(check(&root.join("scratch")).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn paths_compare_without_case() {
        assert!(same_path(Path::new(r"C:\Src\App"), Path::new(r"c:\src\app")));
        assert!(is_within(Path::new(r"C:\Data\Logs\x"), Path::new(r"c:\data\logs")));
        assert!(!is_within(Path::new(r"C:\Data\Logsx"), Path::new(r"c:\data\logs")));
    }

    #[test]
    fn add_dedupes_and_rename_and_remove_work() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = simplify(std::fs::canonicalize(tmp.path()).unwrap());
        for store in [StoreHandle::memory(false), StoreHandle::sqlite_in_memory().unwrap()] {
            let (first, new) = add(&store, folder.clone()).unwrap();
            assert!(new);
            assert_eq!(first.name, folder_name(&folder));
            assert_eq!(first.path, folder);
            let (again, new) = add(&store, folder.clone()).unwrap();
            assert!(!new);
            assert_eq!(again.id, first.id);
            assert_eq!(store.list_projects().unwrap().len(), 1);

            let renamed = rename(&store, &first.id, "Renamed".to_string()).unwrap();
            assert_eq!(renamed.name, "Renamed");
            assert_eq!(store.get_project(&first.id).unwrap().unwrap().name, "Renamed");
            let item = ProjectItem::new(&renamed);
            assert_eq!(item.name, "Renamed");
            assert!(!item.missing);
            assert!(matches!(rename(&store, &ProjectId::new("nope"), "x".into()), Err(StoreError::NotFound(_))));

            store.delete_project(&first.id).unwrap();
            assert!(store.list_projects().unwrap().is_empty());
            assert!(folder.is_dir(), "the folder itself stays");
        }
    }

    #[test]
    fn items_flag_missing_folders() {
        let project = Project {
            id: ProjectId::new("p"),
            name: "app".into(),
            path: PathBuf::from(r"Z:\definitely\not\here\app"),
            repo: None,
        };
        let item = ProjectItem::new(&project);
        assert_eq!(item.name, "app");
        assert!(item.missing);
    }
}
