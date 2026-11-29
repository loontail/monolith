//! Workspace types: the roots Monolith may serve and watch,
//! what listing, stat and reads return, file kinds, change batches and the error codes the
//! UI tells apart. The service itself is `monolith-workspace`; no IO here.
//!
//! Paths inside a root are relative, with `/` separators, and never empty components;
//! the empty string is the root itself.

use serde::{Deserialize, Serialize};

use crate::ids::{ProjectId, RootId, SessionId};

/// Where a root comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RootKind {
    /// A stored project's folder.
    Project,
    /// A Monolith worktree's folder.
    Worktree,
    /// A chat's working folder when it differs from its project or worktree root.
    ChatCwd,
    /// A folder the chat was given with `--add-dir`.
    AddedDir,
    /// One chat's stored attachments (read-only).
    Attachments,
    /// One file the user chose in the open dialog (read-only).
    Pick,
    /// A folder of an AI account's own text (a skill, a command, an agent, a rule) in its settings
    /// folder, which Settings, Tools opens in the editor.
    Account,
}

/// A root as the UI sees it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RootInfo {
    pub id: RootId,
    pub kind: RootKind,
    /// The folder (or file) name, for tabs and switchers.
    pub name: String,
    /// The absolute path as Windows shows it (no `\\?\` prefix), for display and copying.
    pub path: String,
    pub read_only: bool,
    /// A `Pick` root is one file: its only path is "".
    pub is_file: bool,
    /// `http://monolith-fs.localhost/r/<token>/`: append a percent-encoded relative path
    /// for the file protocol. The token is random per root and per app run.
    pub file_base: String,
    /// `http://monolith-fs.localhost/t/<token>/`, the thumbnail route (`?w=` sets the width).
    pub thumb_base: String,
}

/// Why a folder is not a root (what the UI says in place of its files).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum RootRefusal {
    /// The folder is in Monolith's data folder (worktrees and attachments aside).
    DataRoot,
    /// Refused otherwise: a protected place, a device path, or a folder Windows does not let
    /// this user open.
    Denied,
    /// The folder is gone, is not a folder, or could not be read.
    Unavailable,
}

/// A folder of a scope that is not a root, and why. No path: the UI has the project's own.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RefusedRoot {
    pub kind: RootKind,
    pub reason: RootRefusal,
}

/// A path inside a root (what `fs_resolve` maps an absolute or cwd-relative path to).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RootPath {
    pub root: RootId,
    /// Relative, with `/`; "" is the root itself.
    pub path: String,
    pub is_dir: bool,
}

/// What a file looks like to the viewers. Decided from the name; `fs_stat` sniffs
/// the first bytes of names it does not know.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FileKind {
    Code,
    Text,
    Image,
    Video,
    Audio,
    Pdf,
    Markdown,
    Table,
    Notebook,
    Archive,
    Font,
    Model3d,
    Document,
    Binary,
}

/// A link entry in a listing. Links are shown with a badge and never followed by walks.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum LinkKind {
    Junction,
    Symlink,
}

/// One entry of a folder listing.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FsEntry {
    pub name: String,
    pub is_dir: bool,
    /// Bytes (0 for folders).
    pub size: u64,
    /// Last write, ms since 1970.
    pub mtime_ms: i64,
    pub kind: FileKind,
    pub link: Option<LinkKind>,
    /// Matched by a `.gitignore` of the root (or `.git/info/exclude`), or the `.git` folder.
    pub ignored: bool,
    /// The hidden attribute is set.
    pub hidden: bool,
}

/// A folder listing.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FsListing {
    /// Folders first, then files, each by name (case-insensitive).
    pub entries: Vec<FsEntry>,
    /// More entries than the cap: the rest were left out.
    pub truncated: bool,
}

/// The version of a file a read saw; a later write compares it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FileVersion {
    pub size: u64,
    /// Last write, ms since 1970 (for display; `tag` is exact).
    pub mtime_ms: i64,
    /// Size and the exact last-write time; also the protocol's ETag (without quotes).
    pub tag: String,
    /// SHA-256 of the bytes read (hex), when the call read the whole file.
    pub sha256: Option<String>,
}

/// One stat result.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FsStat {
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub mtime_ms: i64,
    pub kind: FileKind,
    /// The `Content-Type` the file protocol serves it with ("" for folders).
    pub mime: String,
    /// The path itself is a junction or a symbolic link (the stat describes its target).
    pub link: Option<LinkKind>,
    /// The read-only attribute is set.
    pub read_only: bool,
    pub version: FileVersion,
}

/// The majority line ending of a text.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Eol {
    Lf,
    Crlf,
    Cr,
    /// No line break at all.
    None,
}

/// How the encoding was found.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum EncodingSource {
    /// A byte order mark.
    Bom,
    /// The bytes are valid UTF-8 (ASCII included).
    Utf8,
    /// A guess from the bytes (chardetng): show it, offer "Reopen with encoding".
    Guess,
    /// The caller named it ("Reopen with encoding").
    Requested,
}

/// How a text file is encoded; a save writes it back the same way.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TextMeta {
    /// The WHATWG name ("UTF-8", "UTF-16LE", "windows-1251", "IBM866", …).
    pub encoding: String,
    pub source: EncodingSource,
    pub bom: bool,
    pub eol: Eol,
    pub final_newline: bool,
    /// Some bytes did not decode and became U+FFFD: a save would not round-trip.
    pub lossy: bool,
}

/// How a save encodes the text: the encoding and BOM a read reported in its
/// [`TextMeta`]. Line breaks are not part of it: a save writes them exactly as the text
/// carries them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SaveEncoding {
    /// A WHATWG name or label ("UTF-8", "UTF-16LE", "windows-1251", "IBM866", …).
    pub encoding: String,
    pub bom: bool,
}

/// Whether the editor may save a file, as the write path would decide it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FileAccess {
    /// Saves go through.
    Writable,
    /// The read-only attribute is set: a save asks first.
    ReadOnlyAttribute,
    /// The root is read-only (attachments, a picked file).
    ReadOnlyRoot,
    /// The machine's managed settings (by name, or in the managed-settings folder): never
    /// written here.
    ViewOnly,
    /// Agents read the file as they start (`.mcp.json`, `.claude/settings.json`,
    /// `.claude/settings.local.json`): only the user's own save writes it, never autosave,
    /// replace in files, a language server or a file operation.
    Guarded,
    /// The file is reached through a symbolic link or a junction. Writes never pass through
    /// links, so it opens read-only.
    Linked,
}

/// A text file, decoded.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    pub text: String,
    pub meta: TextMeta,
    pub version: FileVersion,
}

/// What a large-text index found (the log viewer reads lines by number afterwards).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LineIndexInfo {
    /// Lines, counting a last line without a line break.
    pub lines: u64,
    pub bytes: u64,
    /// The longest line in bytes (the editor turns highlighting off above 128 KiB).
    pub longest_line: u64,
    pub encoding: String,
    pub version: FileVersion,
}

/// Lines of an indexed text.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TextLines {
    /// The first line's number (0-based).
    pub start: u64,
    /// Without their line breaks; a line longer than the per-line cap is cut.
    pub lines: Vec<String>,
    /// Lines the file has now (it may have grown since the index).
    pub total: u64,
}

/// One page of a CSV or TSV file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TablePage {
    /// "," ";" "\t" or "|".
    pub delimiter: String,
    /// The first record looks like a header; it is returned as `header`, not as a row.
    pub header: Option<Vec<String>>,
    /// The first data row's number (0-based, after the header).
    pub start: u64,
    pub rows: Vec<Vec<String>>,
    /// Data rows in the file (without the header).
    pub total_rows: u64,
    /// Some cells or rows were cut at the caps.
    pub truncated: bool,
    pub encoding: String,
}

/// What changed in a watched root, sent at most every 100 ms.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FsChangeBatch {
    pub root: RootId,
    pub changes: Vec<FsChange>,
    /// Over the cap of 256 paths: the top-level folders that changed ("" is the root
    /// itself) instead of `changes`. The tree re-lists them.
    pub folders: Vec<String>,
    /// Events were lost (the change buffer overflowed): re-list the expanded folders and
    /// re-check open files.
    pub rescan: bool,
    /// `.git/HEAD`, `.git/index` or a ref changed: refresh the git status.
    pub git: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FsChange {
    pub path: String,
    pub kind: FsChangeKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FsChangeKind {
    Created,
    Removed,
    Changed,
}

/// Why a file operation failed; the UI words the message from it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum FsErrorCode {
    /// Outside the roots, protected (the files of hard constraint 2, Monolith's own data) or not a valid path.
    /// The UI does not say which.
    Denied,
    NotFound,
    /// The file changed since the version the caller holds (the version-checked write).
    Conflict,
    TooLarge,
    /// Not text.
    Binary,
    /// Another program holds the file without sharing it.
    InUse,
    /// The read-only attribute is set: a save asks first, then passes `overwriteReadOnly`.
    ReadOnly,
    /// The text has characters the file's encoding cannot store; nothing was written.
    Lossy,
    /// The target of a create, rename or copy exists already.
    Exists,
    /// A preview found the file broken, cut off or not what its name says.
    Damaged,
    /// The file needs a password (an encrypted document or archive entry).
    Encrypted,
    /// A variant of the format that is not read here.
    Unsupported,
    /// The request itself is malformed (an unknown root, a bad range, an unknown encoding).
    Invalid,
    /// The system call failed for another reason.
    Unavailable,
    /// A place a file is saved to lies outside the writable folders of its project.
    Outside,
    /// A store of its own is full (drafts: their number or their size in all).
    Full,
    /// The user stopped the operation before it was done; what it had written so far is gone.
    Stopped,
}

impl FsErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            FsErrorCode::Denied => "denied",
            FsErrorCode::NotFound => "notFound",
            FsErrorCode::Conflict => "conflict",
            FsErrorCode::TooLarge => "tooLarge",
            FsErrorCode::Binary => "binary",
            FsErrorCode::InUse => "inUse",
            FsErrorCode::ReadOnly => "readOnly",
            FsErrorCode::Lossy => "lossy",
            FsErrorCode::Exists => "exists",
            FsErrorCode::Damaged => "damaged",
            FsErrorCode::Encrypted => "encrypted",
            FsErrorCode::Unsupported => "unsupported",
            FsErrorCode::Invalid => "invalid",
            FsErrorCode::Unavailable => "unavailable",
            FsErrorCode::Outside => "outside",
            FsErrorCode::Full => "full",
            FsErrorCode::Stopped => "stopped",
        }
    }
}

impl std::fmt::Display for FsErrorCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Where an unsaved new file was saved (`ws_save_as`): the root it lies in now, and its path
/// there.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SavedAs {
    pub root: RootInfo,
    /// Relative to the root, with `/`.
    pub path: String,
    pub version: FileVersion,
}

/// Text a save does not hold yet, kept on this computer until it is saved or discarded:
/// what `draft_put` writes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DraftPut {
    /// The draft this one replaces; none: a new one.
    pub id: Option<String>,
    pub of: DraftOf,
    pub encoding: String,
    pub bom: bool,
    /// The version of the file the edits were made on (none for an unsaved new file, or a file
    /// that was not on disk).
    pub base_version: Option<FileVersion>,
    pub text: String,
}

/// Whose text a draft is.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DraftOf {
    pub project: ProjectId,
    /// The chat whose folders the file was opened from; none: the project's.
    pub chat: Option<SessionId>,
    /// An unsaved new file's number (`file:untitled:<n>`); none: a file of a root.
    pub untitled: Option<u32>,
    /// The tab's name: a file's name, or the name an unsaved new file is suggested to get.
    pub name: String,
    /// The root's folder and the path in it, with `/` (none for an unsaved new file). For the
    /// text of a conflict view, the checkout's folder and the file's path in the repository.
    pub base: Option<String>,
    pub path: Option<String>,
    /// The text typed into the file's conflict view and not marked resolved yet: it
    /// opens no tab, and comes back when that view opens again over the same version.
    pub merge: bool,
}

/// One kept draft, without its text.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DraftInfo {
    /// 16 hex digits, made by the core.
    pub id: String,
    /// When it was written, ms since 1970.
    pub saved_at: i64,
    pub of: DraftOf,
    /// The text's length in UTF-8 bytes.
    pub bytes: u64,
}

/// A kept draft with its text (`draft_read`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub info: DraftInfo,
    pub encoding: String,
    pub bom: bool,
    pub base_version: Option<FileVersion>,
    pub text: String,
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn error_codes_serialize_as_their_names() {
        for code in [
            FsErrorCode::Denied,
            FsErrorCode::NotFound,
            FsErrorCode::Conflict,
            FsErrorCode::TooLarge,
            FsErrorCode::Binary,
            FsErrorCode::InUse,
            FsErrorCode::ReadOnly,
            FsErrorCode::Lossy,
            FsErrorCode::Exists,
            FsErrorCode::Damaged,
            FsErrorCode::Encrypted,
            FsErrorCode::Unsupported,
            FsErrorCode::Invalid,
            FsErrorCode::Unavailable,
            FsErrorCode::Outside,
            FsErrorCode::Full,
            FsErrorCode::Stopped,
        ] {
            assert_eq!(serde_json::to_value(code).unwrap(), serde_json::json!(code.as_str()));
        }
    }

    #[test]
    fn access_and_save_encoding_are_camel_case() {
        assert_eq!(
            serde_json::to_value(FileAccess::ReadOnlyAttribute).unwrap(),
            serde_json::json!("readOnlyAttribute")
        );
        assert_eq!(serde_json::to_value(FileAccess::ViewOnly).unwrap(), serde_json::json!("viewOnly"));
        assert_eq!(serde_json::to_value(FileAccess::Guarded).unwrap(), serde_json::json!("guarded"));
        let enc = SaveEncoding { encoding: "UTF-8".into(), bom: true };
        assert_eq!(serde_json::to_value(&enc).unwrap(), serde_json::json!({"encoding": "UTF-8", "bom": true}));
    }

    #[test]
    fn kinds_are_camel_case() {
        assert_eq!(serde_json::to_value(RootKind::ChatCwd).unwrap(), serde_json::json!("chatCwd"));
        assert_eq!(serde_json::to_value(FileKind::Model3d).unwrap(), serde_json::json!("model3d"));
    }
}
