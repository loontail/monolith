//! Drafts (files-editor.md 2.13, 6.2; ADR 0035): text that no save holds yet, kept on this
//! computer so that neither a quit nor a crash loses it. The editor writes one 500 ms after an
//! edit that has no safe place on disk (an unsaved new file, autosave off, a conflict, a
//! read-only or guarded file, a failed save) and at a quit; it deletes it once the text is
//! saved or discarded, and reads them back at the next start. The text typed into a conflict
//! view and not marked resolved yet is kept the same way (`merge`, git.md 2.10).
//!
//! - **Where.** `<MONOLITH_HOME>\drafts` (`Paths::drafts`): a protected folder (current user
//!   and SYSTEM) under the data root, which the workspace guard refuses to every `fs_*` read,
//!   listing, resolve and file-protocol URL. One JSON file per draft, `<id>.json`, written to
//!   a temp name in the same folder, flushed and renamed over the old one.
//! - **Limits.** 20 MiB of text a draft (`tooLarge`), 200 drafts and 256 MiB in all (`full`),
//!   30 days: an older draft goes at the next list. A file that does not read as a draft is
//!   moved aside (`<name>.bad`), skipped, and goes after 30 days too. Drafts of a project go
//!   when it is removed (`project_remove`), and at the next list when that missed one. Ids are
//!   16 hex digits made here; an unknown one is `notFound`.
//! - **Nothing of a draft is logged**: not its text, its name or its place; failures are codes.

use std::fs::{self, File};
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use monolith_core::ProjectId;
use monolith_core::workspace::{Draft, DraftInfo, DraftOf, DraftPut, FsErrorCode};
use tauri::State;

use super::{blocking, fs_error};
use crate::ipc::AppState;
use crate::runtime::CommandError;

/// The most text one draft holds, in UTF-8 bytes.
pub const DRAFT_MAX: u64 = 20 << 20;
/// The most drafts kept.
pub const DRAFTS_MAX: usize = 200;
/// The most bytes all drafts take on disk.
pub const TOTAL_MAX: u64 = 256 << 20;
/// How long a draft is kept.
pub const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// A name or a place longer than this is not one the editor sends.
const NAME_MAX: usize = 1024;
const PATH_MAX: usize = 32 * 1024;
const ENCODING_MAX: usize = 64;

type Kept<T> = std::result::Result<T, FsErrorCode>;

/// How much the folder takes (the constants above; smaller in tests).
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub draft: u64,
    pub drafts: usize,
    pub total: u64,
}

impl Default for Limits {
    fn default() -> Limits {
        Limits { draft: DRAFT_MAX, drafts: DRAFTS_MAX, total: TOTAL_MAX }
    }
}

/// The drafts folder (app state). One operation at a time, so the limits hold.
pub struct Drafts {
    dir: PathBuf,
    limits: Limits,
    lock: Mutex<()>,
}

/// Milliseconds since 1970, now.
pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// 16 lowercase hex digits.
fn is_id(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn io_code(e: &std::io::Error) -> FsErrorCode {
    match e.kind() {
        std::io::ErrorKind::NotFound => FsErrorCode::NotFound,
        std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded => FsErrorCode::Full,
        _ => FsErrorCode::Unavailable,
    }
}

/// A draft's own fields, as the editor may send them.
fn valid(of: &DraftOf, encoding: &str) -> Kept<()> {
    let text_ok = |s: &str, max: usize| s.len() <= max && !s.chars().any(|c| c == '\0');
    let place = (of.base.as_deref(), of.path.as_deref());
    let placed = match (of.untitled, place) {
        // A conflict view's text is of a file in a checkout, never of an unsaved new file.
        (Some(_), (None, None)) => !of.merge,
        (None, (Some(base), Some(path))) => !base.is_empty() && text_ok(base, PATH_MAX) && text_ok(path, PATH_MAX),
        _ => false,
    };
    if !placed || !text_ok(&of.name, NAME_MAX) || encoding.is_empty() || !text_ok(encoding, ENCODING_MAX) {
        return Err(FsErrorCode::Invalid);
    }
    Ok(())
}

impl Drafts {
    pub fn new(dir: PathBuf) -> Drafts {
        Drafts::with_limits(dir, Limits::default())
    }

    pub fn with_limits(dir: PathBuf, limits: Limits) -> Drafts {
        Drafts { dir, limits, lock: Mutex::new(()) }
    }

    fn file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.json"))
    }

    /// Writes a draft: a new one, or over `put.id`. Returns what was kept.
    pub fn put(&self, put: DraftPut, now: i64) -> Kept<DraftInfo> {
        let _held = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        valid(&put.of, &put.encoding)?;
        let bytes = put.text.len() as u64;
        if bytes > self.limits.draft {
            return Err(FsErrorCode::TooLarge);
        }
        fs::create_dir_all(&self.dir).map_err(|e| io_code(&e))?;
        let id = match put.id {
            Some(id) if !is_id(&id) => return Err(FsErrorCode::Invalid),
            Some(id) if !self.file(&id).is_file() => return Err(FsErrorCode::NotFound),
            Some(id) => id,
            None => self.fresh_id()?,
        };
        // What the others take, without the one this replaces.
        let others: Vec<(String, u64)> = self.on_disk()?.into_iter().filter(|(other, _)| *other != id).collect();
        let draft = Draft {
            info: DraftInfo { id: id.clone(), saved_at: now, of: put.of, bytes },
            encoding: put.encoding,
            bom: put.bom,
            base_version: put.base_version,
            text: put.text,
        };
        let json = serde_json::to_vec(&draft).map_err(|_| FsErrorCode::Invalid)?;
        let total = others.iter().map(|(_, size)| size).sum::<u64>() + json.len() as u64;
        if others.len() >= self.limits.drafts || total > self.limits.total {
            return Err(FsErrorCode::Full);
        }
        self.write(&id, &json)?;
        Ok(draft.info)
    }

    /// A new id that names no draft yet.
    fn fresh_id(&self) -> Kept<String> {
        for _ in 0..8 {
            let id = monolith_workspace::roots::random_hex(8)?;
            if !self.file(&id).exists() {
                return Ok(id);
            }
        }
        Err(FsErrorCode::Unavailable)
    }

    /// Writes `json` to a temp file beside the draft, flushes it, and renames it over.
    fn write(&self, id: &str, json: &[u8]) -> Kept<()> {
        let temp = self.dir.join(format!("{id}.{}.tmp", monolith_workspace::roots::random_hex(4)?));
        let written = File::create_new(&temp).and_then(|mut f| {
            f.write_all(json)?;
            f.sync_all()
        });
        let renamed = written.and_then(|()| fs::rename(&temp, self.file(id)));
        if let Err(e) = renamed {
            let _ = fs::remove_file(&temp);
            return Err(io_code(&e));
        }
        Ok(())
    }

    /// The drafts on disk and their sizes, by id (nothing is read but their names and sizes).
    fn on_disk(&self) -> Kept<Vec<(String, u64)>> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(io_code(&e)),
        };
        Ok(entries
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().into_string().ok()?;
                let id = name.strip_suffix(".json").filter(|id| is_id(id))?.to_string();
                let meta = e.metadata().ok().filter(fs::Metadata::is_file)?;
                Some((id, meta.len()))
            })
            .collect())
    }

    /// Reads one draft file; one that does not read as a draft is moved aside.
    fn load(&self, id: &str) -> Kept<Draft> {
        let path = self.file(id);
        let bytes = fs::read(&path).map_err(|e| io_code(&e))?;
        match serde_json::from_slice::<Draft>(&bytes) {
            Ok(draft) if draft.info.id == id && valid(&draft.info.of, &draft.encoding).is_ok() => Ok(draft),
            _ => {
                let _ = fs::rename(&path, self.dir.join(format!("{id}.json.bad")));
                tracing::warn!("a draft that could not be read was moved aside");
                Err(FsErrorCode::NotFound)
            }
        }
    }

    /// The drafts kept, oldest first. On the way out go drafts older than [`MAX_AGE`], those
    /// `keep` refuses (their project is gone), files left half written, and set-aside files
    /// older than [`MAX_AGE`].
    pub fn list(&self, now: i64, keep: impl Fn(&DraftOf) -> bool) -> Kept<Vec<DraftInfo>> {
        let _held = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        let max_age = i64::try_from(MAX_AGE.as_millis()).unwrap_or(i64::MAX);
        let mut out = Vec::new();
        let mut dropped = 0usize;
        for (id, _) in self.on_disk()? {
            let Ok(draft) = self.load(&id) else { continue };
            if now.saturating_sub(draft.info.saved_at) > max_age || !keep(&draft.info.of) {
                let _ = fs::remove_file(self.file(&id));
                dropped += 1;
                continue;
            }
            out.push(draft.info);
        }
        self.sweep(now, max_age);
        if dropped > 0 {
            tracing::info!(dropped, "old drafts and drafts of removed projects were deleted");
        }
        out.sort_by(|a, b| a.saved_at.cmp(&b.saved_at).then_with(|| a.id.cmp(&b.id)));
        Ok(out)
    }

    /// Temp files a crash left, and set-aside files past their age.
    fn sweep(&self, now: i64, max_age: i64) {
        let Ok(entries) = fs::read_dir(&self.dir) else { return };
        for e in entries.flatten() {
            let Ok(name) = e.file_name().into_string() else { continue };
            let old = || {
                e.metadata()
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .and_then(|d| i64::try_from(d.as_millis()).ok())
                    .is_some_and(|ms| now.saturating_sub(ms) > max_age)
            };
            if name.ends_with(".tmp") || (name.ends_with(".bad") && old()) {
                let _ = fs::remove_file(e.path());
            }
        }
    }

    /// One draft with its text.
    pub fn read(&self, id: &str) -> Kept<Draft> {
        let _held = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        if !is_id(id) {
            return Err(FsErrorCode::Invalid);
        }
        self.load(id)
    }

    /// Deletes drafts; an id that names none is passed over.
    pub fn delete(&self, ids: &[String]) -> Kept<()> {
        let _held = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        if ids.iter().any(|id| !is_id(id)) {
            return Err(FsErrorCode::Invalid);
        }
        ids.iter().try_for_each(|id| self.remove(id))
    }

    /// Deletes every draft of a project that was removed; returns how many went.
    pub fn forget_project(&self, project: &ProjectId) -> Kept<usize> {
        let _held = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        let mut gone = 0;
        for (id, _) in self.on_disk()? {
            let Ok(draft) = self.load(&id) else { continue };
            if draft.info.of.project == *project {
                self.remove(&id)?;
                gone += 1;
            }
        }
        Ok(gone)
    }

    /// Deletes one draft's file; one that is gone already is no error.
    fn remove(&self, id: &str) -> Kept<()> {
        match fs::remove_file(self.file(id)) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(io_code(&e)),
        }
    }

    /// The folder (tests).
    #[cfg(test)]
    fn dir(&self) -> &std::path::Path {
        &self.dir
    }
}

/// Keeps a draft of unsaved text (the editor, 500 ms after an edit, and at a quit).
#[tauri::command]
#[specta::specta]
pub async fn draft_put(drafts: State<'_, Arc<Drafts>>, draft: DraftPut) -> Result<DraftInfo, CommandError> {
    let drafts = Arc::clone(&drafts);
    blocking(move || drafts.put(draft, now_ms()).map_err(fs_error)).await
}

/// The drafts kept, without their text; old ones and those of removed projects go first.
#[tauri::command]
#[specta::specta]
pub async fn draft_list(
    drafts: State<'_, Arc<Drafts>>,
    state: State<'_, AppState>,
) -> Result<Vec<DraftInfo>, CommandError> {
    let (drafts, store) = (Arc::clone(&drafts), Arc::clone(&state.store));
    blocking(move || {
        // A store that cannot say which projects there are removes nothing.
        let projects: Option<Vec<ProjectId>> =
            store.list_projects().ok().map(|list| list.into_iter().map(|p| p.id).collect());
        let keep = |of: &DraftOf| projects.as_ref().is_none_or(|ids| ids.contains(&of.project));
        drafts.list(now_ms(), keep).map_err(fs_error)
    })
    .await
}

/// One draft with its text.
#[tauri::command]
#[specta::specta]
pub async fn draft_read(drafts: State<'_, Arc<Drafts>>, id: String) -> Result<Draft, CommandError> {
    let drafts = Arc::clone(&drafts);
    blocking(move || drafts.read(&id).map_err(fs_error)).await
}

/// Deletes drafts: their text was saved or discarded.
#[tauri::command]
#[specta::specta]
pub async fn draft_delete(drafts: State<'_, Arc<Drafts>>, ids: Vec<String>) -> Result<(), CommandError> {
    let drafts = Arc::clone(&drafts);
    blocking(move || drafts.delete(&ids).map_err(fs_error)).await
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::workspace::FileVersion;

    use super::*;

    const DAY: i64 = 24 * 60 * 60 * 1000;

    fn of(project: &str, path: &str) -> DraftOf {
        DraftOf {
            project: ProjectId::new(project),
            chat: None,
            untitled: None,
            name: path.rsplit('/').next().unwrap_or(path).into(),
            base: Some(r"C:\proj".into()),
            path: Some(path.into()),
            merge: false,
        }
    }

    fn put(text: &str, id: Option<&str>) -> DraftPut {
        DraftPut {
            id: id.map(str::to_string),
            of: of("p1", "src/a.rs"),
            encoding: "UTF-8".into(),
            bom: false,
            base_version: Some(FileVersion { size: 3, mtime_ms: 1, tag: "3-1".into(), sha256: Some("ab".into()) }),
            text: text.into(),
        }
    }

    fn drafts() -> (tempfile::TempDir, Drafts) {
        let tmp = tempfile::tempdir().unwrap();
        let d = Drafts::new(tmp.path().join("drafts"));
        (tmp, d)
    }

    #[test]
    fn a_draft_is_written_replaced_read_and_deleted() {
        let (_tmp, d) = drafts();
        let info = d.put(put("one\r\ntwo", None), 10).unwrap();
        assert!(is_id(&info.id) && info.saved_at == 10 && info.bytes == 8);
        let again = d.put(put("three", Some(&info.id)), 20).unwrap();
        assert_eq!((again.id.as_str(), again.saved_at), (info.id.as_str(), 20));
        let read = d.read(&info.id).unwrap();
        assert_eq!(
            (read.text.as_str(), read.encoding.as_str(), read.info.of.path.as_deref()),
            ("three", "UTF-8", Some("src/a.rs"))
        );
        assert_eq!(read.base_version.unwrap().tag, "3-1");
        assert_eq!(d.list(20, |_| true).unwrap().len(), 1);
        d.delete(std::slice::from_ref(&info.id)).unwrap();
        assert_eq!(d.read(&info.id).map(|_| ()), Err(FsErrorCode::NotFound));
        assert!(d.list(20, |_| true).unwrap().is_empty());
        // No temp file is left behind.
        assert_eq!(fs::read_dir(d.dir()).unwrap().count(), 0);
    }

    #[test]
    fn an_unsaved_new_file_has_a_number_and_no_place() {
        let (_tmp, d) = drafts();
        let mut new = put("notes", None);
        new.of = DraftOf { untitled: Some(2), base: None, path: None, name: "notes.md".into(), ..new.of };
        new.base_version = None;
        let info = d.put(new.clone(), 1).unwrap();
        assert_eq!(info.of.untitled, Some(2));
        // A number and a place, or neither: refused.
        new.of.base = Some(r"C:\proj".into());
        assert_eq!(d.put(new.clone(), 1).map(|_| ()), Err(FsErrorCode::Invalid));
        new.of = DraftOf { untitled: None, base: None, path: None, ..new.of };
        assert_eq!(d.put(new, 1).map(|_| ()), Err(FsErrorCode::Invalid));
    }

    #[test]
    fn a_conflict_views_text_is_of_a_file_in_a_checkout() {
        let (_tmp, d) = drafts();
        let mut merge = put("<<<<<<< ours\nmine\n", None);
        merge.of.merge = true;
        let info = d.put(merge.clone(), 1).unwrap();
        let read = d.read(&info.id).unwrap();
        assert!(read.info.of.merge && read.info.of.untitled.is_none());
        assert_eq!(read.base_version.map(|v| v.tag).as_deref(), Some("3-1"));
        // Never of an unsaved new file.
        merge.of = DraftOf { untitled: Some(1), base: None, path: None, ..merge.of };
        assert_eq!(d.put(merge, 1).map(|_| ()), Err(FsErrorCode::Invalid));
    }

    #[test]
    fn the_drafts_of_a_removed_project_go_with_it() {
        let (_tmp, d) = drafts();
        let first = d.put(put("one", None), 1).unwrap();
        let second = d.put(put("two", None), 1).unwrap();
        let mut other = put("other", None);
        other.of = of("p2", "b.rs");
        let kept = d.put(other, 1).unwrap();
        assert_eq!(d.forget_project(&ProjectId::new("p1")).unwrap(), 2);
        for gone in [&first.id, &second.id] {
            assert_eq!(d.read(gone).map(|_| ()), Err(FsErrorCode::NotFound));
        }
        assert_eq!(d.list(1, |_| true).unwrap().iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), [kept.id.as_str()]);
        // Again, or of a project that has none: nothing goes.
        assert_eq!(d.forget_project(&ProjectId::new("p1")).unwrap(), 0);
    }

    #[test]
    fn unknown_and_malformed_ids() {
        let (_tmp, d) = drafts();
        d.put(put("x", None), 1).unwrap();
        for bad in ["", "..\\..\\x", "0123456789ABCDEF", "0123456789abcde", "0123456789abcdef0", "../0123456789abcd"] {
            assert_eq!(d.read(bad).map(|_| ()), Err(FsErrorCode::Invalid), "{bad}");
            assert_eq!(d.delete(&[bad.to_string()]), Err(FsErrorCode::Invalid), "{bad}");
            assert_eq!(d.put(put("y", Some(bad)), 1).map(|_| ()), Err(FsErrorCode::Invalid), "{bad}");
        }
        let unknown = "0123456789abcdef";
        assert_eq!(d.read(unknown).map(|_| ()), Err(FsErrorCode::NotFound));
        assert_eq!(d.put(put("y", Some(unknown)), 1).map(|_| ()), Err(FsErrorCode::NotFound));
        // Deleting one that is gone already is no error.
        d.delete(&[unknown.to_string()]).unwrap();
    }

    #[test]
    fn the_limits_hold() {
        assert_eq!((DRAFT_MAX, DRAFTS_MAX, TOTAL_MAX), (20 << 20, 200, 256 << 20));
        let tmp = tempfile::tempdir().unwrap();
        // A draft's JSON takes about 300 bytes besides its text here.
        let d = Drafts::with_limits(tmp.path().join("drafts"), Limits { draft: 1000, drafts: 5, total: 3000 });
        assert_eq!(d.put(put(&"x".repeat(1001), None), 1).map(|_| ()), Err(FsErrorCode::TooLarge));
        // Exactly the most a draft holds is kept.
        let most = "y".repeat(1000);
        let first = d.put(put(&most, None), 1).unwrap();
        assert_eq!(first.bytes, 1000);
        // The size in all: the third full draft is one too many; replacing one is not.
        let second = d.put(put(&most, None), 1).unwrap();
        assert_eq!(d.put(put(&most, None), 1).map(|_| ()), Err(FsErrorCode::Full));
        d.put(put(&most, Some(&first.id)), 2).unwrap();
        d.delete(&[first.id, second.id]).unwrap();
        // The number of drafts.
        let ids: Vec<String> = (0..5).map(|_| d.put(put("z", None), 1).unwrap().id).collect();
        assert_eq!(d.put(put("z", None), 1).map(|_| ()), Err(FsErrorCode::Full));
        d.put(put("zz", Some(&ids[4])), 2).unwrap();
        assert_eq!(d.list(2, |_| true).unwrap().len(), 5);
    }

    #[test]
    fn old_drafts_and_those_of_removed_projects_go_at_the_next_list() {
        let (_tmp, d) = drafts();
        let old = d.put(put("old", None), 0).unwrap();
        let fresh = d.put(put("fresh", None), 29 * DAY).unwrap();
        let mut other = put("other", None);
        other.of = of("gone", "b.rs");
        let gone = d.put(other, 29 * DAY).unwrap();
        let now = 31 * DAY;
        let listed = d.list(now, |of| of.project.as_str() == "p1").unwrap();
        assert_eq!(listed.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), [fresh.id.as_str()]);
        assert_eq!(d.read(&old.id).map(|_| ()), Err(FsErrorCode::NotFound));
        assert_eq!(d.read(&gone.id).map(|_| ()), Err(FsErrorCode::NotFound));
    }

    #[test]
    fn a_file_that_is_no_draft_is_moved_aside_and_skipped() {
        let (_tmp, d) = drafts();
        let good = d.put(put("good", None), 5).unwrap();
        let bad = "fedcba9876543210";
        fs::write(d.dir().join(format!("{bad}.json")), b"{ not json").unwrap();
        // A draft whose id inside is another one's is no draft of this name.
        let twin = "aaaaaaaaaaaaaaaa";
        fs::copy(d.file(&good.id), d.file(twin)).unwrap();
        fs::write(d.dir().join("abc.0123.tmp"), b"half").unwrap();
        fs::write(d.dir().join("readme.txt"), b"not ours").unwrap();
        let listed = d.list(5, |_| true).unwrap();
        assert_eq!(listed.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), [good.id.as_str()]);
        assert!(d.dir().join(format!("{bad}.json.bad")).is_file() && !d.file(bad).exists());
        assert!(d.dir().join(format!("{twin}.json.bad")).is_file());
        assert!(!d.dir().join("abc.0123.tmp").exists(), "a half-written file goes");
        assert!(d.dir().join("readme.txt").exists(), "what is not a draft's is left alone");
        assert_eq!(d.read(bad).map(|_| ()), Err(FsErrorCode::NotFound));
    }

    #[test]
    fn invalid_fields_are_refused() {
        let (_tmp, d) = drafts();
        let mut long = put("x", None);
        long.of.name = "n".repeat(NAME_MAX + 1);
        assert_eq!(d.put(long, 1).map(|_| ()), Err(FsErrorCode::Invalid));
        let mut nul = put("x", None);
        nul.of.path = Some("a\0b".into());
        assert_eq!(d.put(nul, 1).map(|_| ()), Err(FsErrorCode::Invalid));
        let mut no_encoding = put("x", None);
        no_encoding.encoding = String::new();
        assert_eq!(d.put(no_encoding, 1).map(|_| ()), Err(FsErrorCode::Invalid));
    }

    /// Hostile: what the UI can name never reaches a draft. The folder is in the data root,
    /// which the workspace guard refuses as a root, below a root, by an absolute path from a
    /// chat, and by the file protocol.
    #[cfg(windows)]
    #[test]
    fn the_drafts_folder_is_out_of_reach_of_every_file_read() {
        use monolith_core::Paths;
        use monolith_core::workspace::RootKind;
        use monolith_workspace::RootSpec;

        const SECRET: &str = "zq-draft-secret-41c9";
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let d = Drafts::new(paths.drafts());
        let info = d.put(put(SECRET, None), 1).unwrap();
        let file = format!("{}.json", info.id);
        let ws = super::super::create(&paths, &[]);
        let root_of = |path: std::path::PathBuf, scope: &str| {
            ws.add_root(RootSpec { kind: RootKind::Project, path, scope: scope.into(), read_only: false })
        };
        // As a root: refused, the folder and the data root above it alike.
        for folder in [paths.drafts(), paths.root.clone()] {
            assert_eq!(root_of(folder, "s").map(|_| ()), Err(FsErrorCode::Denied));
        }
        // Below a root that holds the data root: neither listed nor read nor served.
        let top = root_of(tmp.path().to_path_buf(), "top").unwrap();
        let rel = format!("home/drafts/{file}");
        assert_eq!(ws.read_text(&top.id, &rel, None).map(|_| ()), Err(FsErrorCode::Denied));
        assert_eq!(ws.read_range(&top.id, &rel, 0, 64).map(|_| ()), Err(FsErrorCode::Denied));
        assert!(ws.list(&top.id, "home/drafts").is_err());
        let listed = ws.list(&top.id, "").unwrap();
        assert!(listed.entries.iter().all(|e| !e.name.eq_ignore_ascii_case("home")), "the data root is not listed");
        assert!(ws.stat(&top.id, std::slice::from_ref(&rel)).unwrap()[0].is_err());
        assert!(ws.open_root(&top.id, &rel).is_err(), "the file protocol");
        assert!(ws.capability(&top.id, &rel).is_err());
        // An absolute path in a chat's text resolves to nothing.
        let absolute = paths.drafts().join(&file).to_string_lossy().into_owned();
        assert_eq!(ws.resolve_paths("top", &[absolute]).unwrap(), [None]);
        // Nor does a write land there.
        let enc = monolith_core::workspace::SaveEncoding { encoding: "UTF-8".into(), bom: false };
        assert_eq!(ws.write_text(&top.id, &rel, "x", &enc, None, false).map(|_| ()), Err(FsErrorCode::Denied));
        assert_eq!(
            ws.save_as("top", &paths.drafts().join("new.json"), "x", &enc).map(|_| ()),
            Err(FsErrorCode::Denied)
        );
        assert_eq!(fs::read_to_string(d.file(&info.id)).unwrap().matches(SECRET).count(), 1);
    }
}
