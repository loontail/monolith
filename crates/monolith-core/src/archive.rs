//! Archive operations the user starts in Files and the archive viewer: extracting entries into
//! a project folder, adding files to an archive, and compressing files into a new one. The
//! work is `monolith-workspace`'s (every file through its guard); these are the plain models
//! that cross the IPC boundary.

use serde::{Deserialize, Serialize};

/// What separates an archive's path from an entry's place in [`entry_address`]: a path never
/// holds it (the guard refuses `|` in every component).
pub const ENTRY_MARK: char = '|';

/// The address the preview commands take for an entry of an archive: the archive's path in its
/// root, [`ENTRY_MARK`], the entry's place in the listing.
pub fn entry_address(archive: &str, index: u32) -> String {
    format!("{archive}{ENTRY_MARK}{index}")
}

/// The archive's path and the entry's place, when `rel` is an [`entry_address`].
pub fn split_entry_address(rel: &str) -> Option<(&str, u32)> {
    let (archive, index) = rel.rsplit_once(ENTRY_MARK)?;
    if archive.is_empty()
        || archive.contains(ENTRY_MARK)
        || index.is_empty()
        || !index.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    Some((archive, index.parse().ok()?))
}

/// What happens to a file name that is taken already. Folders are never replaced: what goes into
/// one that is there already goes into it beside what it holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Clash {
    /// Nothing is written while a name is taken or an entry needs a yes: the plan comes back.
    Ask,
    /// The one there goes to the Recycle Bin (a file on disk) or is left out (an archive entry).
    Replace,
}

/// Why an entry or a file was left out.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SkipReason {
    /// Its path leads out of the folder, or names something a file cannot be.
    UnsafePath,
    /// A link or a special file: listed, never written.
    Link,
    /// It needs a password.
    Encrypted,
    /// A compression not read here.
    Unsupported,
    /// A protected name (credential and account files, a Claude project's settings): never
    /// written, never packed.
    Protected,
    /// It unpacks to far more than it takes up, and was not asked for.
    Large,
    /// The file it would replace is open in the window with unsaved edits.
    Unsaved,
    /// Writing it failed.
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    /// The entry's name as the listing shows it, or the file's path in its root.
    pub path: String,
    pub why: SkipReason,
}

/// What an operation would do, before anything is written: what the user is asked about.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ArchivePlan {
    /// Files that would be written.
    pub files: u32,
    /// Their bytes, as declared.
    pub bytes: u64,
    /// Files already there that would be replaced (the first ones), and how many in all.
    pub clashes: Vec<String>,
    pub clash_count: u32,
    /// Files already there that stay as they are (the first ones): open with unsaved edits, or
    /// protected. What would have replaced them is left out.
    pub kept: Vec<String>,
    /// Entries that unpack to far more than they take up: written only when asked for.
    pub large: Vec<String>,
    /// Adding to a compressed archive writes all of it again: its size now. None otherwise.
    pub rewrite: Option<u64>,
}

/// How much of an operation Undo can take back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum UndoKind {
    /// Everything: new files go to the Recycle Bin, replaced ones come back.
    Full,
    /// The new files go; replaced files too large to keep in memory stay in the Recycle Bin.
    Partial,
    None,
}

/// What an operation did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ArchiveDone {
    /// The operation's id: Undo names it.
    pub op: u32,
    pub files: u32,
    /// Files that took the place of others (whose old copies went to the Recycle Bin, or
    /// entries left out of the archive).
    pub replaced: u32,
    /// Files written under the next free name.
    pub renamed: u32,
    /// The first entries or files left out, and how many in all.
    pub skipped: Vec<Skipped>,
    pub skipped_count: u32,
    /// Where the written files are: the top-level paths in the target root (extraction), the
    /// archive's path (adding, compressing).
    pub top: Vec<String>,
    /// Unpacked bytes written.
    pub bytes: u64,
    pub undo: UndoKind,
    /// The archive's end was reached (not a cap, not a broken archive).
    pub complete: bool,
}

/// What [`ArchiveDone`] answers, or the plan to ask about first.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ArchiveRun {
    Ask { plan: ArchivePlan },
    Done { done: ArchiveDone },
}

/// An operation's progress, streamed while it runs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ArchiveEvent {
    /// The id that stops it.
    Started { op: u32 },
    Progress {
        /// Files done of all; bytes done of all (unpacked, as declared).
        done: u32,
        total: u32,
        bytes: u64,
        total_bytes: u64,
        /// The file being written now, as shown.
        name: String,
    },
}

/// The formats a new archive can have.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum CreateFormat {
    Zip,
    TarGz,
    TarZst,
    SevenZ,
}

impl CreateFormat {
    pub fn extension(self) -> &'static str {
        match self {
            CreateFormat::Zip => "zip",
            CreateFormat::TarGz => "tar.gz",
            CreateFormat::TarZst => "tar.zst",
            CreateFormat::SevenZ => "7z",
        }
    }
}

/// One change inside an archive, the user's own (a drag in its tree, Rename, Delete, New Folder).
/// Paths are as the listing shows them, a folder's without its `/`; "" is the archive's top.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ArchiveEdit {
    /// Entries and folders into the folder `into`. A folder merges with one of its name there;
    /// a file takes the place of one of its name (after a yes).
    Move {
        paths: Vec<String>,
        into: String,
    },
    /// An entry or a folder gets the name `name` in its folder.
    Rename {
        path: String,
        name: String,
    },
    /// Entries and folders (with all they hold) leave the archive.
    Delete {
        paths: Vec<String>,
    },
    NewFolder {
        path: String,
    },
}

/// What Undo did.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct UndoDone {
    /// Files and folders sent to the Recycle Bin.
    pub removed: u32,
    /// Files (or the archive) written back as they were.
    pub restored: u32,
    /// Files changed since, left as they are.
    pub kept: u32,
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn the_wire_shapes() {
        assert_eq!(serde_json::to_value(Clash::Replace).unwrap(), serde_json::json!("replace"));
        let run = ArchiveRun::Ask { plan: ArchivePlan { clash_count: 2, ..Default::default() } };
        let v = serde_json::to_value(run).unwrap();
        assert_eq!((v["kind"].as_str(), v["plan"]["clashCount"].as_u64()), (Some("ask"), Some(2)));
        let e = serde_json::to_value(ArchiveEvent::Started { op: 3 }).unwrap();
        assert_eq!(e, serde_json::json!({ "kind": "started", "op": 3 }));
        let p = ArchiveEvent::Progress { done: 1, total: 2, bytes: 3, total_bytes: 4, name: "a".into() };
        assert_eq!(serde_json::to_value(p).unwrap()["totalBytes"], serde_json::json!(4));
        assert_eq!(CreateFormat::TarZst.extension(), "tar.zst");
        assert_eq!(serde_json::to_value(CreateFormat::SevenZ).unwrap(), serde_json::json!("sevenZ"));
    }

    #[test]
    fn entry_addresses() {
        assert_eq!(entry_address("docs/a.zip", 7), "docs/a.zip|7");
        assert_eq!(split_entry_address("docs/a.zip|7"), Some(("docs/a.zip", 7)));
        for no in ["a.zip", "|1", "a.zip|", "a.zip|x", "a|b.zip|1", "a.zip|-1", "a.zip|99999999999"] {
            assert_eq!(split_entry_address(no), None, "{no}");
        }
    }
}
