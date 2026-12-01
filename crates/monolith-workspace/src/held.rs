//! One file outside the registered roots, held for one replacement: the settings files the
//! adapter edits on the user's click.
//!
//! The folder is the caller's (an account's settings folder, a project): its own place may be
//! reached through links, as a root's may, so the chain starts at its final path. Below it
//! nothing is followed: the folders of `rel` are held without delete sharing while the
//! [`HeldFile`] lives (`write.rs` "The chain"; on Unix each step opens its path again with no
//! link followed instead), and a link or a file with a second name is [`HeldError::Link`]. The file is read once when it is opened; [`HeldFile::replace`] writes a
//! temp file beside it, compares the file on disk with what was read and only then swaps it in,
//! so an edit that came between is a conflict and nothing is written.
//!
//! There are no deny rules here: which files may be opened is the caller's type. Nothing logs a
//! path, a name or contents.

use std::path::Path;

use monolith_core::workspace::FsErrorCode;

/// Why a file could not be held, read or replaced.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HeldError {
    /// A symbolic link, a junction or a hard link, at the file or between the folder and it.
    Link,
    Code(FsErrorCode),
}

impl From<FsErrorCode> for HeldError {
    fn from(code: FsErrorCode) -> HeldError {
        HeldError::Code(code)
    }
}

/// Opens `rel` below `folder` and reads it when it is there, at most `cap` bytes. Folders of
/// `rel` that are missing are made by [`HeldFile::replace`].
pub fn open(folder: &Path, rel: &[&str], cap: u64) -> Result<HeldFile, HeldError> {
    imp::open(folder, rel, cap)
}

pub use imp::HeldFile;

/// Moves `rel` below `folder` (a folder or a file, never a link or a second name of a file) to the
/// Recycle Bin (the Trash on macOS), with its folders held while it goes: a skill's folder, a
/// command's file (Settings, Tools). `Unavailable` where the volume has no Recycle Bin (and on
/// Linux), `InUse` while a program holds it.
pub fn recycle(folder: &Path, rel: &[&str]) -> Result<(), HeldError> {
    imp::recycle(folder, rel)
}

mod imp {
    use std::io::{Read, Write};
    use std::path::Path;

    use monolith_core::workspace::FsErrorCode;

    use super::HeldError;
    use crate::os::{self, Handle, Info};
    use crate::write::{Chain, ChainError, hold_below, retry, write_temp};
    use crate::{guard, os_write as ww, paths};

    impl From<ChainError> for HeldError {
        fn from(e: ChainError) -> HeldError {
            match e {
                ChainError::LinkBelowRoot => HeldError::Link,
                ChainError::Code(code) => HeldError::Code(code),
            }
        }
    }

    /// A file (or its empty place) with its folders held; see the module.
    pub struct HeldFile {
        /// The folder's final path, verbatim.
        folder: String,
        /// The folders of `rel`.
        dirs: Vec<String>,
        name: String,
        /// The deepest folder there is, and how many of `dirs` it took.
        chain: Chain,
        depth: usize,
        was: Option<Vec<u8>>,
        read_only: bool,
        cap: u64,
    }

    fn io(e: &std::io::Error) -> HeldError {
        HeldError::Code(guard::io_code(e))
    }

    /// A plain file name: one component, as the system stores it.
    fn plain(part: &str) -> bool {
        guard::check_relative(part).is_ok_and(|parts| parts == [part])
    }

    pub(super) fn open(folder: &Path, rel: &[&str], cap: u64) -> Result<HeldFile, HeldError> {
        let Some((name, dirs)) = rel.split_last().filter(|_| rel.iter().all(|p| plain(p))) else {
            return Err(HeldError::Code(FsErrorCode::Invalid));
        };
        let given = paths::verbatim(folder).ok_or(FsErrorCode::Invalid)?;
        let handle = os::open_meta(&given, false).map_err(|e| io(&e))?;
        let folder = os::final_path(&handle).map_err(|e| io(&e))?;
        drop(handle);
        // The deepest folder there is.
        let mut depth = dirs.len();
        let chain = loop {
            match hold_below(&folder, &dirs[..depth]) {
                Ok(chain) => break chain,
                Err(ChainError::Code(FsErrorCode::NotFound)) if depth > 0 => depth -= 1,
                Err(e) => return Err(e.into()),
            }
        };
        let mut held = HeldFile {
            folder,
            dirs: dirs.iter().map(ToString::to_string).collect(),
            name: (*name).to_string(),
            chain,
            depth,
            was: None,
            read_only: false,
            cap,
        };
        if let Some((bytes, info)) = held.read()? {
            held.read_only = info.is_read_only();
            held.was = Some(bytes);
        }
        Ok(held)
    }

    pub(super) fn recycle(folder: &Path, rel: &[&str]) -> Result<(), HeldError> {
        let Some((name, dirs)) = rel.split_last().filter(|_| rel.iter().all(|p| plain(p))) else {
            return Err(HeldError::Code(FsErrorCode::Invalid));
        };
        let given = paths::verbatim(folder).ok_or(FsErrorCode::Invalid)?;
        let handle = os::open_meta(&given, false).map_err(|e| io(&e))?;
        let folder = os::final_path(&handle).map_err(|e| io(&e))?;
        drop(handle);
        let chain = hold_below(&folder, dirs)?;
        let target = chain.child(name);
        let handle = os::open_meta(&target, true).map_err(|e| io(&e))?;
        if os::link_target(&handle).map_err(|e| io(&e))?.is_some() {
            return Err(HeldError::Link);
        }
        let info = os::info(&handle).map_err(|e| io(&e))?;
        if !info.is_dir() && info.links > 1 {
            return Err(HeldError::Link);
        }
        let real = os::final_path(&handle).map_err(|e| io(&e))?;
        if paths::comps(&real) != paths::comps(&target) {
            return Err(HeldError::Code(FsErrorCode::Denied));
        }
        drop(handle);
        if !ww::recycle_bin_available(&folder) {
            return Err(HeldError::Code(FsErrorCode::Unavailable));
        }
        ww::recycle(&[paths::display(&target)], 0)
            .map_err(|e| HeldError::Code(if os::in_use(&e) { FsErrorCode::InUse } else { FsErrorCode::Unavailable }))?;
        drop(chain);
        Ok(())
    }

    /// What lies at `path`, not followed; `None` when nothing does.
    fn found(path: &str) -> Result<Option<(Handle, Info)>, HeldError> {
        let handle = match os::open_meta(path, true) {
            Ok(h) => h,
            Err(e) => {
                return match guard::io_code(&e) {
                    FsErrorCode::NotFound => Ok(None),
                    code => Err(code.into()),
                };
            }
        };
        if os::link_target(&handle).map_err(|e| io(&e))?.is_some() {
            return Err(HeldError::Link);
        }
        let info = os::info(&handle).map_err(|e| io(&e))?;
        if info.is_dir() {
            return Err(HeldError::Code(FsErrorCode::Denied));
        }
        // A second name of the file could be any file at all.
        if info.links > 1 {
            return Err(HeldError::Link);
        }
        // The name is the file's own one, not a short-name alias.
        let real = os::final_path(&handle).map_err(|e| io(&e))?;
        if paths::comps(&real) != paths::comps(path) {
            return Err(HeldError::Code(FsErrorCode::Denied));
        }
        Ok(Some((handle, info)))
    }

    impl HeldFile {
        /// The file as it was when it was opened; `None` when there was none.
        pub fn bytes(&self) -> Option<&[u8]> {
            self.was.as_deref()
        }

        pub fn is_read_only(&self) -> bool {
            self.read_only
        }

        /// The file's bytes and what it is, now.
        fn read(&self) -> Result<Option<(Vec<u8>, Info)>, HeldError> {
            if self.depth < self.dirs.len() {
                return Ok(None);
            }
            let Some((handle, info)) = found(&self.chain.child(&self.name))? else { return Ok(None) };
            if info.size > self.cap {
                return Err(HeldError::Code(FsErrorCode::TooLarge));
            }
            let mut file = retry(|| os::reopen_read(&handle))?;
            let mut bytes = Vec::new();
            // It may have grown since.
            Read::by_ref(&mut file).take(self.cap + 1).read_to_end(&mut bytes).map_err(|e| io(&e))?;
            if bytes.len() as u64 > self.cap {
                return Err(HeldError::Code(FsErrorCode::TooLarge));
            }
            Ok(Some((bytes, info)))
        }

        /// The missing folders of `rel`, made and held.
        fn make_folders(&mut self) -> Result<(), HeldError> {
            while self.depth < self.dirs.len() {
                match ww::create_dir(&self.chain.child(&self.dirs[self.depth])) {
                    Ok(()) => {}
                    // It came meanwhile.
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                    Err(e) => return Err(io(&e)),
                }
                let dirs: Vec<&str> = self.dirs[..=self.depth].iter().map(String::as_str).collect();
                self.chain = hold_below(&self.folder, &dirs)?;
                self.depth += 1;
            }
            Ok(())
        }

        /// Puts `bytes` in the file's place, keeping its ACL, attributes and streams, or makes
        /// it. `Conflict` when the file is not what was read any more, `ReadOnly` for a file
        /// marked so; then nothing is written.
        pub fn replace(mut self, bytes: &[u8]) -> Result<(), HeldError> {
            if self.read_only {
                return Err(HeldError::Code(FsErrorCode::ReadOnly));
            }
            self.make_folders()?;
            let target = self.chain.child(&self.name);
            let (file, tmp) = write_temp(&self.chain, &self.name, |f| f.write_all(bytes))?;
            let done = self.swap(file, &tmp, &target);
            if done.is_err() {
                let _ = ww::delete_file(&tmp);
            }
            done
        }

        fn swap(&self, file: std::fs::File, tmp: &str, target: &str) -> Result<(), HeldError> {
            let conflict = HeldError::Code(FsErrorCode::Conflict);
            let now = self.read()?;
            // ReplaceFileW wants the replacement closed.
            drop(file);
            match (&self.was, &now) {
                (Some(was), Some((bytes, info))) if was == bytes => {
                    if info.is_read_only() {
                        return Err(HeldError::Code(FsErrorCode::ReadOnly));
                    }
                    retry(|| ww::replace_file(target, tmp)).map_err(|code| match code {
                        FsErrorCode::NotFound => conflict,
                        code => code.into(),
                    })
                }
                (None, None) => ww::move_new(tmp, target, true).map_err(|e| match e.kind() {
                    // A file came meanwhile.
                    std::io::ErrorKind::AlreadyExists => conflict,
                    _ => io(&e),
                }),
                _ => Err(conflict),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::path::PathBuf;

    use super::*;

    const CAP: u64 = 1 << 20;
    const REL: &[&str] = &[".claude", "settings.json"];

    fn code(r: Result<HeldFile, HeldError>) -> Option<HeldError> {
        r.err()
    }

    fn project() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join(".claude").join("settings.json");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "{}").unwrap();
        (tmp, file)
    }

    /// A link to a folder: a junction on Windows, a symbolic link on Unix.
    fn junction(at: &Path, to: &Path) {
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(at).arg(to).output().unwrap();
            assert!(made.status.success(), "{made:?}");
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(to, at).unwrap();
    }

    fn read_only(file: &Path, on: bool) {
        let mut perms = std::fs::metadata(file).unwrap().permissions();
        perms.set_readonly(on);
        std::fs::set_permissions(file, perms).unwrap();
    }

    /// The names in a folder: no temp file stays behind.
    fn names(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> =
            std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        out.sort();
        out
    }

    #[test]
    fn a_file_is_read_and_replaced() {
        let (tmp, file) = project();
        let held = open(tmp.path(), REL, CAP).unwrap();
        assert_eq!(held.bytes(), Some(b"{}".as_slice()));
        held.replace(b"{ \"a\": 1 }").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"{ \"a\": 1 }");
        assert_eq!(names(file.parent().unwrap()), ["settings.json"]);
    }

    #[test]
    fn a_missing_file_is_made_with_its_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let held = open(tmp.path(), REL, CAP).unwrap();
        assert_eq!(held.bytes(), None);
        assert!(names(tmp.path()).is_empty(), "opening makes nothing");
        held.replace(b"{}").unwrap();
        assert_eq!(std::fs::read(tmp.path().join(".claude").join("settings.json")).unwrap(), b"{}");
        assert_eq!(
            code(open(&tmp.path().join("nothing"), REL, CAP)),
            Some(HeldError::Code(FsErrorCode::NotFound)),
            "the folder itself must be there"
        );
    }

    #[test]
    fn a_change_between_is_a_conflict_and_nothing_is_written() {
        let (tmp, file) = project();
        let held = open(tmp.path(), REL, CAP).unwrap();
        std::fs::write(&file, "{ \"theirs\": 1 }").unwrap();
        assert_eq!(held.replace(b"{ \"ours\": 1 }"), Err(HeldError::Code(FsErrorCode::Conflict)));
        assert_eq!(std::fs::read(&file).unwrap(), b"{ \"theirs\": 1 }");

        // The same length, and the file replaced as the CLI does it.
        let held = open(tmp.path(), REL, CAP).unwrap();
        let other = tmp.path().join("other");
        std::fs::write(&other, "{ \"theirs\": 2 }").unwrap();
        std::fs::rename(&other, &file).unwrap();
        assert_eq!(held.replace(b"{}"), Err(HeldError::Code(FsErrorCode::Conflict)));

        // Gone, and come.
        let held = open(tmp.path(), REL, CAP).unwrap();
        std::fs::remove_file(&file).unwrap();
        assert_eq!(held.replace(b"{}"), Err(HeldError::Code(FsErrorCode::Conflict)));
        let held = open(tmp.path(), REL, CAP).unwrap();
        std::fs::write(&file, "{}").unwrap();
        assert_eq!(held.replace(b"{}"), Err(HeldError::Code(FsErrorCode::Conflict)));
        assert_eq!(names(file.parent().unwrap()), ["settings.json"], "no temp file stays");
    }

    /// Windows holds the folders; Unix cannot, and checks the path again as it writes.
    #[cfg(windows)]
    #[test]
    fn its_folders_cannot_go_while_it_is_held() {
        let (tmp, file) = project();
        let dir = file.parent().unwrap().to_path_buf();
        let held = open(tmp.path(), REL, CAP).unwrap();
        assert!(std::fs::rename(&dir, tmp.path().join("moved")).is_err());
        drop(held);
        std::fs::rename(&dir, tmp.path().join("moved")).unwrap();
    }

    #[test]
    fn links_are_refused_below_the_folder_and_allowed_above_it() {
        let (tmp, file) = project();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("settings.json"), "{}").unwrap();

        // The folder itself may be reached through a link.
        let link = outside.path().join("link");
        junction(&link, tmp.path());
        assert!(open(&link, REL, CAP).is_ok());
        // `.claude` may not be one.
        let other = tempfile::tempdir().unwrap();
        junction(&other.path().join(".claude"), outside.path());
        assert_eq!(code(open(other.path(), REL, CAP)), Some(HeldError::Link));
        // Nor the file have a second name.
        std::fs::hard_link(&file, outside.path().join("second.json")).unwrap();
        assert_eq!(code(open(tmp.path(), REL, CAP)), Some(HeldError::Link));
        std::fs::remove_file(outside.path().join("second.json")).unwrap();
        assert!(open(tmp.path(), REL, CAP).is_ok());
        // Nor be a symbolic link, where this user may make one.
        std::fs::remove_file(&file).unwrap();
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(outside.path().join("settings.json"), &file);
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(outside.path().join("settings.json"), &file);
        if made.is_ok() {
            assert_eq!(code(open(tmp.path(), REL, CAP)), Some(HeldError::Link));
        }
    }

    #[test]
    fn read_only_busy_and_large_files_are_refused() {
        let (tmp, file) = project();
        read_only(&file, true);
        let held = open(tmp.path(), REL, CAP).unwrap();
        assert!(held.is_read_only());
        assert_eq!(held.replace(b"{ }"), Err(HeldError::Code(FsErrorCode::ReadOnly)));
        // Marked so after it was opened.
        read_only(&file, false);
        let held = open(tmp.path(), REL, CAP).unwrap();
        read_only(&file, true);
        assert_eq!(held.replace(b"{ }"), Err(HeldError::Code(FsErrorCode::ReadOnly)));
        read_only(&file, false);

        // Held by another program without sharing (Windows only: Unix has no such hold).
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            let exclusive = std::fs::OpenOptions::new().read(true).write(true).share_mode(0).open(&file).unwrap();
            assert_eq!(code(open(tmp.path(), REL, CAP)), Some(HeldError::Code(FsErrorCode::InUse)));
            drop(exclusive);
        }
        assert_eq!(code(open(tmp.path(), REL, 1)), Some(HeldError::Code(FsErrorCode::TooLarge)));
        assert_eq!(std::fs::read(&file).unwrap(), b"{}");
        // A folder in its place.
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir(&file).unwrap();
        assert_eq!(code(open(tmp.path(), REL, CAP)), Some(HeldError::Code(FsErrorCode::Denied)));
    }

    #[test]
    fn only_plain_names_are_opened() {
        let (tmp, _file) = project();
        let names: [&[&str]; 6] =
            [&[], &[""], &["..", "x"], &[".claude\\settings.json"], &[".claude/settings.json"], &["a:b"]];
        for rel in names {
            assert_eq!(code(open(tmp.path(), rel, CAP)), Some(HeldError::Code(FsErrorCode::Invalid)), "{rel:?}");
        }
        assert!(code(open(Path::new(r"\\.\pipe\x"), &["x"], CAP)).is_some());
    }

    #[cfg(windows)]
    #[test]
    fn a_replaced_file_keeps_its_attributes() {
        use std::os::windows::fs::MetadataExt;

        let (tmp, file) = project();
        assert!(std::process::Command::new("attrib").arg("+H").arg(&file).status().unwrap().success());
        let created = std::fs::metadata(&file).unwrap().creation_time();
        open(tmp.path(), REL, CAP).unwrap().replace(b"{ }").unwrap();
        let meta = std::fs::metadata(&file).unwrap();
        assert_eq!(meta.file_attributes() & 0x2, 0x2, "hidden");
        assert_eq!(meta.creation_time(), created);
    }

    /// A replaced file keeps its permissions, and on macOS the Finder's hidden flag.
    #[cfg(unix)]
    #[test]
    fn a_replaced_file_keeps_its_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let (tmp, file) = project();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o640)).unwrap();
        #[cfg(target_os = "macos")]
        assert!(std::process::Command::new("chflags").arg("hidden").arg(&file).status().unwrap().success());
        open(tmp.path(), REL, CAP).unwrap().replace(b"{ }").unwrap();
        let meta = std::fs::metadata(&file).unwrap();
        assert_eq!(meta.permissions().mode() & 0o777, 0o640);
        assert_eq!(std::fs::read(&file).unwrap(), b"{ }");
        #[cfg(target_os = "macos")]
        {
            use std::os::macos::fs::MetadataExt;
            assert_ne!(meta.st_flags() & 0x8000, 0, "hidden");
        }
    }

    /// Only a plain entry goes to the Recycle Bin: never a link, nor what lies behind one, nor a
    /// name that leaves the folder. (What goes is not tested here: it would land in the user's own
    /// Recycle Bin.)
    #[test]
    fn only_a_plain_entry_is_recycled() {
        let tmp = tempfile::tempdir().unwrap();
        let skill = tmp.path().join("skills").join("real");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(skill.join("SKILL.md"), "# real").unwrap();
        junction(&tmp.path().join("skills").join("linked"), &skill);
        junction(&tmp.path().join("through"), &tmp.path().join("skills"));
        assert_eq!(recycle(tmp.path(), &["skills", "linked"]), Err(HeldError::Link));
        assert_eq!(recycle(tmp.path(), &["through", "real"]), Err(HeldError::Link));
        assert_eq!(recycle(tmp.path(), &["skills", ".."]), Err(HeldError::Code(FsErrorCode::Invalid)));
        assert_eq!(recycle(tmp.path(), &[]), Err(HeldError::Code(FsErrorCode::Invalid)));
        assert_eq!(recycle(tmp.path(), &["skills", "gone"]), Err(HeldError::Code(FsErrorCode::NotFound)));
        assert!(skill.join("SKILL.md").is_file(), "nothing went");
    }
}
