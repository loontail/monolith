//! The Unix calls of the write path, behind the same interface as `win_write.rs`: chain folders,
//! new files, replacing a file, moves without replacing, folders (made, and removed when
//! empty), the read-only flag, the folder scan's listing handle and the Trash. Errors are plain
//! `io::Error`s with the OS code; callers map them to codes and never log them with a path.
//!
//! **No link is followed, by construction.** Every call opens the folder of its path with no
//! link followed on any component (see `unix.rs`) and acts on the name in it with an `*at`
//! call that does not follow the last component either (`openat` with `O_NOFOLLOW` or
//! `O_EXCL`, `renameat`, `unlinkat`, `mkdirat`). Unix cannot hold a folder against being
//! renamed as Windows does (no share modes), so where Windows holds the chain for the whole
//! write, here each call checks the whole path again as it acts: a folder swapped for a link
//! since the chain was checked fails the call (`ELOOP`), and a write lands only in a folder
//! that stands at the checked path with no link on the way.

use std::fs::File;
use std::io;
use std::os::fd::OwnedFd;

use rustix::fs::{self as rfs, AtFlags, FileType, Mode, OFlags};

use crate::unix::{self, BASE, Handle, Info, parent_of, refused};

/// Opens one folder of a write's chain: no link followed on the way, and a link at the last
/// component named, not followed, so the chain sees it.
pub fn open_hold(path: &str) -> io::Result<Handle> {
    unix::open_meta(path, true)
}

/// Permission bits as a `Mode` (`mode_t` is 16 bits on macOS, 32 on Linux).
fn mode_bits(bits: u32) -> Mode {
    Mode::from_raw_mode(narrow(bits & 0o7777))
}

/// `bits` in the system's `mode_t`, whatever its width (they fit: twelve bits at most).
fn narrow<T: TryFrom<u32> + Default>(bits: u32) -> T {
    T::try_from(bits).unwrap_or_default()
}

/// The folder of `path` and its last name, which must be a plain one.
fn place(path: &str) -> io::Result<(OwnedFd, &str)> {
    let (dir, name) = parent_of(path)?;
    if name.is_empty() {
        return Err(refused());
    }
    Ok((dir, name))
}

/// Creates a new file (it must not exist, and a link in its place is not followed) for writing.
pub fn create_new(path: &str) -> io::Result<File> {
    let (dir, name) = place(path)?;
    let flags = OFlags::RDWR | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    Ok(File::from(rfs::openat(&dir, name, flags, Mode::from_raw_mode(0o666))?))
}

/// `fstat` for an open file.
pub fn file_info(f: &File) -> io::Result<Info> {
    Ok(unix::info_of(&rfs::fstat(f)?))
}

/// `replacement` (a closed temp file beside it) takes `target`'s place, as `ReplaceFileW` does:
/// `target` must be a file there now (`NotFound` otherwise), its permissions, and on macOS its
/// ACL, extended attributes and the Finder's hidden flag, go over first, then a rename swaps
/// the new file in. A rename moves a name, so a link in `target`'s place would be replaced,
/// never written through. What Unix cannot keep: another user's ownership (only an
/// administrator can give a file away) and the creation time, which are the new file's.
pub fn replace_file(target: &str, replacement: &str) -> io::Result<()> {
    let (dir, name) = place(target)?;
    let (rdir, rname) = place(replacement)?;
    let st = rfs::statat(&dir, name, AtFlags::SYMLINK_NOFOLLOW)?;
    if FileType::from_raw_mode(st.st_mode) != FileType::RegularFile {
        return Err(refused());
    }
    let new = rfs::openat(&rdir, rname, BASE | OFlags::NOFOLLOW, Mode::empty())?;
    let mode = unix::mode_of(&st) & 0o7777;
    rfs::fchmod(&new, mode_bits(mode))?;
    #[cfg(target_os = "macos")]
    keep_macos_metadata(&dir, name, &st, &new)?;
    drop(new);
    rfs::renameat(&rdir, rname, &dir, name)?;
    // The rename itself on disk, as the temp file's data already is.
    let _ = rfs::fsync(&dir);
    Ok(())
}

/// The ACL, the extended attributes (the Finder's tags and comments, the quarantine flag: what
/// Windows keeps as streams) and the hidden flag of the old file go to the new one. The locked
/// flag does not: a locked file cannot be renamed, and the user agreed to write it.
#[cfg(target_os = "macos")]
fn keep_macos_metadata(dir: &OwnedFd, name: &str, st: &rfs::Stat, new: &OwnedFd) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    // A file the user may not read keeps only its permissions.
    if let Ok(old) = rfs::openat(dir, name, BASE | OFlags::NOFOLLOW, Mode::empty()) {
        let now = rfs::fstat(&old)?;
        if (now.st_dev, now.st_ino) == (st.st_dev, st.st_ino) {
            let state = rfs::copyfile_state_alloc()?;
            // SAFETY: `state` was allocated just above and is freed once, below.
            let copied =
                unsafe { rfs::fcopyfile(&old, new, state, rfs::CopyfileFlags::ACL | rfs::CopyfileFlags::XATTR) };
            // SAFETY: as above.
            let _ = unsafe { rfs::copyfile_state_free(state) };
            copied?;
        }
    }
    if st.st_flags & libc::UF_HIDDEN != 0 {
        // SAFETY: a valid open descriptor and a flag word.
        if unsafe { libc::fchflags(new.as_raw_fd(), libc::UF_HIDDEN) } != 0 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

/// Moves `from` to `to` without replacing anything there (`RENAME_EXCL` on macOS,
/// `RENAME_NOREPLACE` on Linux) and never across volumes.
#[cfg(any(target_os = "macos", target_os = "linux", target_os = "android"))]
pub fn move_new(from: &str, to: &str, write_through: bool) -> io::Result<()> {
    let (fdir, fname) = place(from)?;
    let (tdir, tname) = place(to)?;
    rfs::renameat_with(&fdir, fname, &tdir, tname, rfs::RenameFlags::NOREPLACE)?;
    if write_through {
        let _ = rfs::fsync(&tdir);
    }
    Ok(())
}

/// No rename that refuses to replace here: nothing is moved.
#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "android")))]
pub fn move_new(_from: &str, _to: &str, _write_through: bool) -> io::Result<()> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "a rename that never replaces is not available here"))
}

pub fn create_dir(path: &str) -> io::Result<()> {
    let (dir, name) = place(path)?;
    Ok(rfs::mkdirat(&dir, name, Mode::from_raw_mode(0o777))?)
}

/// Removes an empty folder (one that holds anything stays: `ENOTEMPTY`; a link is not a folder).
pub fn remove_dir(path: &str) -> io::Result<()> {
    let (dir, name) = place(path)?;
    Ok(rfs::unlinkat(&dir, name, AtFlags::REMOVEDIR)?)
}

/// Removes a name (a link itself, never what it points to).
pub fn delete_file(path: &str) -> io::Result<()> {
    let (dir, name) = place(path)?;
    Ok(rfs::unlinkat(&dir, name, AtFlags::empty())?)
}

/// Makes the file writable again (the user agreed to overwrite it): the owner's write
/// permission, and on macOS the Finder's "Locked" flag cleared. A flag only an administrator
/// may clear stays, and the write is refused.
pub fn clear_read_only(path: &str, info: &Info) -> io::Result<()> {
    let (dir, name) = place(path)?;
    let fd = rfs::openat(&dir, name, BASE | OFlags::NOFOLLOW, Mode::empty())?;
    let st = rfs::fstat(&fd)?;
    if unix::info_of(&st).file_id() != info.file_id() {
        return Err(refused());
    }
    let mode = unix::mode_of(&st) & 0o7777;
    rfs::fchmod(&fd, mode_bits(mode | 0o200))?;
    #[cfg(target_os = "macos")]
    if st.st_flags & libc::UF_IMMUTABLE != 0 {
        use std::os::fd::AsRawFd;
        // SAFETY: a valid open descriptor and a flag word.
        if unsafe { libc::fchflags(fd.as_raw_fd(), st.st_flags & !libc::UF_IMMUTABLE) } != 0 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

/// Opens a folder for listing with no link followed (the folder scan before a move or a trash:
/// nothing is read but names).
pub fn open_list(path: &str) -> io::Result<File> {
    unix::open_dir_nofollow(path)
}

/// The volume `path` lies on takes things to the Trash: a local one (the Finder puts a network
/// volume's items nowhere it could bring them back from).
#[cfg(target_os = "macos")]
pub fn recycle_bin_available(path: &str) -> bool {
    unix::may_look_in(path)
}

/// No Trash here yet: Delete is unavailable, and nothing is ever deleted for good instead.
#[cfg(not(target_os = "macos"))]
pub fn recycle_bin_available(_path: &str) -> bool {
    false
}

/// Moves `paths` to the Trash (`NSFileManager trashItemAtURL`), one after another, so the
/// Finder's Put Back brings each one back. Each is checked again just before it goes: no link
/// on the way and none in its place, so a folder swapped for a link since the checks cannot send
/// something else to the Trash. (A program of the user's own racing that last check could move
/// the files itself.) `owner` is a Windows window; the Trash asks nothing.
#[cfg(target_os = "macos")]
pub fn recycle(paths: &[String], _owner: isize) -> io::Result<()> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    objc2::rc::autoreleasepool(|_| {
        let manager = NSFileManager::defaultManager();
        for path in paths {
            let h = unix::open_meta(path, true)?;
            if unix::is_link(&h) {
                return Err(refused());
            }
            drop(h);
            let url = NSURL::fileURLWithPath(&NSString::from_str(path));
            manager
                .trashItemAtURL_resultingItemURL_error(&url, None)
                .map_err(|_| io::Error::other("the item did not go to the Trash"))?;
        }
        Ok(())
    })
}

/// No Trash here yet ([`recycle_bin_available`] says so first).
#[cfg(not(target_os = "macos"))]
pub fn recycle(_paths: &[String], _owner: isize) -> io::Result<()> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "there is no Trash here"))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn real(p: &std::path::Path) -> String {
        std::fs::canonicalize(p).unwrap().to_str().unwrap().to_string()
    }

    #[test]
    fn nothing_is_written_through_a_link() {
        let tmp = tempfile::tempdir().unwrap();
        let base = real(tmp.path());
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("victim"), "keep").unwrap();
        std::os::unix::fs::symlink(outside.path(), tmp.path().join("dir")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("victim"), tmp.path().join("file")).unwrap();

        // Through a linked folder: refused everywhere.
        for r in [
            create_new(&format!("{base}/dir/new")).map(drop),
            create_dir(&format!("{base}/dir/newdir")),
            delete_file(&format!("{base}/dir/victim")),
            move_new(&format!("{base}/dir/victim"), &format!("{base}/stolen"), false),
        ] {
            assert_eq!(r.err().and_then(|e| unix::error_code(&e)), Some(monolith_core::workspace::FsErrorCode::Denied));
        }
        // A link in the target's place is never opened for writing, and deleting it removes the link.
        assert!(create_new(&format!("{base}/file")).is_err());
        delete_file(&format!("{base}/file")).unwrap();
        assert_eq!(std::fs::read_to_string(outside.path().join("victim")).unwrap(), "keep");
        assert!(!outside.path().join("new").exists() && !outside.path().join("newdir").exists());
    }

    #[test]
    fn replace_keeps_the_mode_and_moves_never_replace() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let base = real(tmp.path());
        let target = tmp.path().join("t.txt");
        std::fs::write(&target, "old").unwrap();
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o640)).unwrap();
        std::fs::write(tmp.path().join("tmp"), "new").unwrap();
        replace_file(&format!("{base}/t.txt"), &format!("{base}/tmp")).unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "new");
        assert_eq!(std::fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o640);
        assert!(!tmp.path().join("tmp").exists());
        // Gone meanwhile: not found, as ReplaceFileW answers.
        std::fs::write(tmp.path().join("tmp2"), "x").unwrap();
        let gone = replace_file(&format!("{base}/none"), &format!("{base}/tmp2")).err().unwrap();
        assert_eq!(gone.kind(), io::ErrorKind::NotFound);

        std::fs::write(tmp.path().join("a"), "a").unwrap();
        let taken = move_new(&format!("{base}/a"), &format!("{base}/t.txt"), true).err().unwrap();
        assert_eq!(taken.kind(), io::ErrorKind::AlreadyExists);
        move_new(&format!("{base}/a"), &format!("{base}/b"), true).unwrap();
        assert_eq!(std::fs::read_to_string(tmp.path().join("b")).unwrap(), "a");
    }

    #[test]
    fn read_only_files_are_made_writable_on_request() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let base = real(tmp.path());
        let f = tmp.path().join("ro.txt");
        std::fs::write(&f, "x").unwrap();
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o444)).unwrap();
        let h = unix::open_meta(&format!("{base}/ro.txt"), true).unwrap();
        let info = unix::info(&h).unwrap();
        assert!(info.is_read_only());
        clear_read_only(&format!("{base}/ro.txt"), &info).unwrap();
        assert!(!unix::info(&h).unwrap().is_read_only());
        std::fs::create_dir(tmp.path().join("full")).unwrap();
        std::fs::write(tmp.path().join("full").join("x"), "x").unwrap();
        let err = remove_dir(&format!("{base}/full")).err().unwrap();
        assert_eq!(err.kind(), io::ErrorKind::DirectoryNotEmpty, "a folder that holds anything stays");
        std::fs::remove_file(tmp.path().join("full").join("x")).unwrap();
        remove_dir(&format!("{base}/full")).unwrap();
        assert!(!tmp.path().join("full").exists());
    }
}
