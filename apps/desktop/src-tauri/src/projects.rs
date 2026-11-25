//! Projects (docs/design/ui-v2.md 2.3): folders Monolith knows. Adding a folder
//! canonicalizes and deduplicates its path; its name starts as the folder name and can be
//! renamed; removing a project forgets only Monolith's record, never the folder.

use std::ffi::OsString;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::Arc;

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
    /// The display name; never empty (an unnamed project shows its folder name).
    pub name: String,
    /// The canonical folder path.
    pub path: String,
    /// The folder is gone (moved, deleted, or its drive is not mounted).
    pub missing: bool,
}

impl ProjectItem {
    pub fn new(project: &Project) -> ProjectItem {
        let name = if project.name.trim().is_empty() { folder_name(&project.path) } else { project.name.clone() };
        ProjectItem {
            id: project.id.clone(),
            name,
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
    for (index, dir) in reserved.iter().enumerate() {
        let dir = std::fs::canonicalize(dir).map(simplify).unwrap_or_else(|_| dir.clone());
        let hit = if index == 0 { same_path(&folder, &dir) } else { is_within(&folder, &dir) };
        if hit {
            return Err(FolderError::Reserved);
        }
    }
    Ok(folder)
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

fn same_path(a: &Path, b: &Path) -> bool {
    key(a) == key(b)
}

fn is_within(path: &Path, dir: &Path) -> bool {
    let (path, dir) = (key(path), key(dir));
    path.len() >= dir.len() && path[..dir.len()] == dir[..]
}

// ---------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------

/// Projects known to Monolith (docs/design/ui-v2.md 2.3), ordered by folder.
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

/// Forgets a project; the folder itself is never touched. Refused (`inUse`) while chats,
/// archived ones included, belong to it.
#[tauri::command]
#[specta::specta]
pub async fn project_remove(
    state: State<'_, AppState>,
    git: State<'_, Arc<crate::git::GitView>>,
    rt: State<'_, Arc<crate::runtime::Runtime>>,
    id: ProjectId,
) -> Result<(), IpcError> {
    let (store, git, rt) = (Arc::clone(&state.store), Arc::clone(&git), Arc::clone(&rt));
    tauri::async_runtime::spawn_blocking(move || {
        let folder = store.get_project(&id)?.map(|p| p.path);
        store.delete_project(&id)?;
        git.forget_project(&id);
        if let Some(folder) = folder {
            rt.git_identities.forget_seen(&folder);
        }
        tracing::info!(%id, "project removed");
        Ok(())
    })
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
    fn items_fall_back_to_the_folder_name_and_flag_missing_folders() {
        let project = Project {
            id: ProjectId::new("p"),
            name: String::new(),
            path: PathBuf::from(r"Z:\definitely\not\here\app"),
            repo: None,
        };
        let item = ProjectItem::new(&project);
        assert_eq!(item.name, "app");
        assert!(item.missing);
    }
}
