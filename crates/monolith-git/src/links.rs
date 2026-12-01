//! Links inside a worktree, removed as links before the worktree goes (a planted junction is a
//! data-destruction vector on removal).
//!
//! [`remove_links`] walks the worktree without ever entering a link: every symbolic link
//! and junction (a name-surrogate reparse point) is deleted itself, so its target is never
//! touched. Other reparse points (cloud placeholders, deduplicated files) are ordinary
//! entries: not entered, not deleted here. Whether `git worktree remove` would follow a
//! junction on Windows does not matter, because none is left when it runs. On Unix every link is
//! a symbolic link, unlinked itself whatever it points to.

use std::path::{Path, PathBuf};

/// Entries one walk visits at most (a huge `node_modules` stays below it).
pub const MAX_ENTRIES: usize = 2_000_000;

#[cfg(windows)]
const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

/// What an entry is, without following it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EntryKind {
    /// A plain folder: walked into.
    Dir,
    /// A symbolic link or junction to a folder: removed as a link.
    DirLink,
    /// A symbolic link to a file: removed as a link.
    FileLink,
    /// A file, or a reparse point that is not a link: left alone.
    Other,
}

pub fn kind_of(path: &Path) -> std::io::Result<EntryKind> {
    let meta = std::fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        let attrs = meta.file_attributes();
        let dir = attrs & FILE_ATTRIBUTE_DIRECTORY != 0;
        let reparse = attrs & FILE_ATTRIBUTE_REPARSE_POINT != 0;
        // std reports symbolic links and junctions (mount points) as symlinks.
        Ok(match (meta.file_type().is_symlink(), dir, reparse) {
            (true, true, _) => EntryKind::DirLink,
            (true, false, _) => EntryKind::FileLink,
            (false, true, false) => EntryKind::Dir,
            _ => EntryKind::Other,
        })
    }
    #[cfg(unix)]
    {
        // A link to a folder goes by unlink too, so it is removed as a file link.
        Ok(if meta.file_type().is_symlink() {
            EntryKind::FileLink
        } else if meta.is_dir() {
            EntryKind::Dir
        } else {
            EntryKind::Other
        })
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = meta;
        Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "links are not told apart on this system"))
    }
}

/// Removes one link itself (never its target).
pub fn remove_link(path: &Path, kind: EntryKind) -> std::io::Result<()> {
    match kind {
        // RemoveDirectoryW deletes a junction or directory symlink, not what it points to (Unix
        // reports every link as a file link).
        EntryKind::DirLink => std::fs::remove_dir(path),
        EntryKind::FileLink => std::fs::remove_file(path),
        _ => Ok(()),
    }
}

/// Deletes every link below `root` as a link (module docs). Returns the removed links.
/// `root` itself must be a plain folder.
pub fn remove_links(root: &Path) -> std::io::Result<Vec<PathBuf>> {
    if kind_of(root)? != EntryKind::Dir {
        return Err(std::io::Error::other(format!("{} is not a plain folder", root.display())));
    }
    let mut removed = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    let mut visited = 0usize;
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir)? {
            visited += 1;
            if visited > MAX_ENTRIES {
                return Err(std::io::Error::other("the worktree has too many entries to check for links"));
            }
            let path = entry?.path();
            match kind_of(&path)? {
                EntryKind::Dir => stack.push(path),
                k @ (EntryKind::DirLink | EntryKind::FileLink) => {
                    remove_link(&path, k)?;
                    removed.push(path);
                }
                EntryKind::Other => {}
            }
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[cfg(windows)]
    #[test]
    fn junctions_are_removed_as_links_and_their_targets_stay() {
        let tmp = crate::testing::tempdir();
        let target = tmp.path().join("precious");
        std::fs::create_dir_all(target.join("deep")).unwrap();
        std::fs::write(target.join("deep").join("keep.txt"), "keep").unwrap();
        let root = tmp.path().join("wt");
        std::fs::create_dir_all(root.join("a").join("b")).unwrap();
        std::fs::write(root.join("a").join("file.txt"), "x").unwrap();
        crate::testing::junction(&root.join("a").join("b").join("link"), &target);
        crate::testing::junction(&root.join("top"), &target);
        assert_eq!(kind_of(&root.join("top")).unwrap(), EntryKind::DirLink);
        let mut removed = remove_links(&root).unwrap();
        removed.sort();
        assert_eq!(removed, vec![root.join("a").join("b").join("link"), root.join("top")]);
        assert!(target.join("deep").join("keep.txt").is_file(), "the target is untouched");
        assert!(root.join("a").join("file.txt").is_file(), "plain files stay for git");
        assert!(!root.join("top").exists());
        assert!(remove_links(&target.join("deep").join("keep.txt")).is_err(), "a file is not a root");
    }

    #[cfg(unix)]
    #[test]
    fn symbolic_links_are_removed_as_links_and_their_targets_stay() {
        use std::os::unix::fs::symlink;
        let tmp = crate::testing::tempdir();
        let target = tmp.path().join("precious");
        std::fs::create_dir_all(target.join("deep")).unwrap();
        std::fs::write(target.join("deep").join("keep.txt"), "keep").unwrap();
        let root = tmp.path().join("wt");
        std::fs::create_dir_all(root.join("a").join("b")).unwrap();
        std::fs::write(root.join("a").join("file.txt"), "x").unwrap();
        symlink(&target, root.join("a").join("b").join("folder")).unwrap();
        symlink(target.join("deep").join("keep.txt"), root.join("file")).unwrap();
        symlink(tmp.path().join("nowhere"), root.join("dangling")).unwrap();
        assert_eq!(kind_of(&root.join("a").join("b").join("folder")).unwrap(), EntryKind::FileLink);
        let mut removed = remove_links(&root).unwrap();
        removed.sort();
        assert_eq!(removed, vec![root.join("a").join("b").join("folder"), root.join("dangling"), root.join("file")]);
        assert!(target.join("deep").join("keep.txt").is_file(), "the target is untouched");
        assert!(root.join("a").join("file.txt").is_file(), "plain files stay for git");
        assert!(remove_links(&root.join("a").join("file.txt")).is_err(), "a file is not a root");
        // A link is no root either: it is never walked into.
        symlink(&target, tmp.path().join("linked")).unwrap();
        assert!(remove_links(&tmp.path().join("linked")).is_err());
    }
}
