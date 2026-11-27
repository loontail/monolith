//! Quick open and find in files (roadmap W4-05; ide §4.3; files-editor.md 2.2, 6.1): what the
//! file index answers, what a search streams, and what a replace asks for, reports and undoes.
//! The service is in `monolith-workspace` (`index.rs`, `search.rs`); no IO here.
//!
//! Paths are relative to their root, with `/`. Columns are UTF-16 code units (what the
//! webview's strings and the editor count); lines are 1-based.

use serde::{Deserialize, Serialize};

use crate::workspace::{FileVersion, FsErrorCode};

/// One match of a quick-open query.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct QuickOpenItem {
    pub path: String,
    pub is_dir: bool,
    /// The matched characters of `path` (UTF-16 offsets, ascending), for highlighting.
    pub positions: Vec<u32>,
}

/// A quick-open answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct QuickOpenResult {
    /// Best first.
    pub items: Vec<QuickOpenItem>,
    /// Entries the root's index holds now (files and folders).
    pub indexed: u32,
    /// The first walk of the root is done; until then the answer covers what was found so
    /// far, and the UI asks again.
    pub complete: bool,
    /// The index stopped at its cap: some files are left out.
    pub truncated: bool,
}

/// What to find, and where.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    pub pattern: String,
    /// A regular expression (Rust syntax); otherwise the text itself.
    pub regex: bool,
    pub case_sensitive: bool,
    pub whole_word: bool,
    /// Globs a file must match (any of them); empty: every file. A glob without `/` matches
    /// a name at any depth (`*.rs`, `tests`); one with `/` is relative to the root.
    pub include: Vec<String>,
    /// Globs that leave files and folders out.
    pub exclude: Vec<String>,
    /// Also files that `.gitignore` leaves out, and generated folders (`node_modules`, the
    /// top-level `target`). Protected files are never searched.
    pub include_ignored: bool,
    /// Lines before and after every match line, at most [`CONTEXT_MAX`].
    #[serde(default)]
    pub context: u8,
    /// Searches just these files (relative to the root, at most [`ONLY_CAP`]) in place of the
    /// whole root: what changed under the results on screen. They still obey the globs,
    /// `.gitignore` and the guard.
    #[serde(default)]
    pub only: Option<Vec<String>>,
    /// Lines with matches the search reports at most: [`SEARCH_LINE_CAP`] when absent, never
    /// more than [`SEARCH_LINE_MAX`].
    #[serde(default)]
    pub max_lines: Option<u32>,
}

/// The text of an editor with unsaved edits, searched in place of its file's disk text. The
/// file itself still goes through the guard; an overlay of a file the search does not list is
/// not searched.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SearchOverlay {
    /// Relative to the root, with `/`.
    pub path: String,
    pub text: String,
}

/// A match inside a line: `[start, end)` in UTF-16 columns of the line.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct MatchRange {
    pub start: u32,
    pub end: u32,
}

/// A line with matches.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SearchLine {
    pub line: u32,
    /// The line around its first match, at most [`PREVIEW_UNITS`] long, leading blanks off.
    pub preview: String,
    /// The column in the line where `preview` starts.
    pub preview_start: u32,
    /// Text before the preview was left out (not only the line's indentation).
    pub cut_before: bool,
    /// The matches in the line (the first [`LINE_MATCH_CAP`]), in columns of the line.
    pub matches: Vec<MatchRange>,
}

/// A line around a match line, as text: leading blanks off, cut to [`PREVIEW_UNITS`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ContextLine {
    pub line: u32,
    pub text: String,
}

/// A file with matches.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SearchFile {
    pub path: String,
    /// The bytes that were searched (size and SHA-256): a replace writes only over them.
    /// `None` for an overlay: its editor replaces it.
    pub version: Option<FileVersion>,
    pub lines: Vec<SearchLine>,
    /// The lines around the match lines that are not match lines themselves, in order.
    pub context: Vec<ContextLine>,
    /// An editor's unsaved text was searched, not the disk's.
    pub overlay: bool,
    /// Agents' configuration or managed settings (`.mcp.json`, `.claude/settings.json`,
    /// managed settings): never replaced in files.
    pub guarded: bool,
    /// The text decoded with errors: a replace would change bytes it did not show.
    pub lossy: bool,
}

/// How a search ended.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SearchSummary {
    pub files: u32,
    pub lines: u32,
    pub matches: u32,
    /// Files whose text was searched.
    pub searched: u32,
    /// Files over [`SEARCH_FILE_CAP`], not searched.
    pub skipped_large: u32,
    /// Cloud placeholders whose data is not on this computer, not searched (reading them would
    /// download them).
    pub skipped_remote: u32,
    /// The result cap (`max_lines`) was reached: the search stopped there.
    pub limit_hit: bool,
    pub cancelled: bool,
    pub elapsed_ms: u32,
    /// When the first file with matches went out, if one did.
    pub first_ms: Option<u32>,
    /// The search could not run to its end (the root went away).
    pub error: Option<FsErrorCode>,
}

/// What a search sends while it runs: batches of files at least 16 ms apart, then the
/// summary once.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SearchEvent {
    Files { files: Vec<SearchFile> },
    Done { summary: SearchSummary },
}

/// One file of a replace: the version the search showed and the lines the user kept.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReplaceFile {
    pub path: String,
    pub version: FileVersion,
    /// Every match on these lines is replaced; other lines stay as they are.
    pub lines: Vec<u32>,
}

/// What a replace did to one file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReplaceOutcome {
    pub path: String,
    /// Matches replaced (0 with an error).
    pub replaced: u32,
    /// Why nothing was written: `conflict` when the file is no longer the version the search
    /// showed (for an undo: the version the replace left), `lossy`, `readOnly`, `denied`
    /// (guarded), …
    pub error: Option<FsErrorCode>,
    /// The version now on disk, after a write.
    pub version: Option<FileVersion>,
}

/// What a replace did: each file's outcome, and the undo of the files it wrote (`None` when
/// it wrote nothing, or their old bytes are over [`UNDO_ENTRY_CAP`]).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReplaceResult {
    pub outcomes: Vec<ReplaceOutcome>,
    pub undo: Option<u64>,
}

/// A text with the matches on its kept lines replaced (an editor's text, or a line the replace
/// dialog shows), and how many were.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReplacedText {
    pub text: String,
    pub replaced: u32,
}

/// The longest preview of a line, in UTF-16 units.
pub const PREVIEW_UNITS: usize = 240;
/// Characters of a line shown before its first match, so the match shows in a narrow panel.
pub const PREVIEW_BEFORE: usize = 26;
/// Matches one line reports at most (a replace still replaces all of them).
pub const LINE_MATCH_CAP: usize = 200;
/// Lines with matches one search reports at most by default (as VS Code's `search.maxResults`).
pub const SEARCH_LINE_CAP: usize = 20_000;
/// The most a search may be asked for ("Show more").
pub const SEARCH_LINE_MAX: usize = 100_000;
/// Larger files are not searched.
pub const SEARCH_FILE_CAP: u64 = 16 << 20;
/// Context lines before and after a match line at most.
pub const CONTEXT_MAX: u8 = 5;
/// Files one `only` search names at most.
pub const ONLY_CAP: usize = 512;
/// Overlays one search takes at most, and their texts' bytes in all.
pub const OVERLAY_CAP: usize = 64;
pub const OVERLAY_BYTES: usize = 8 << 20;
/// Old bytes one replace keeps for its undo at most; with more it has none.
pub const UNDO_ENTRY_CAP: usize = 64 << 20;
/// Undo entries kept at most, and their bytes in all; the oldest go first.
pub const UNDO_ENTRIES: usize = 10;
pub const UNDO_TOTAL: usize = 64 << 20;
/// The longest text `ws_replace_text` takes.
pub const REPLACE_TEXT_CAP: usize = 20 << 20;

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn events_are_tagged_and_camel_case() {
        let e = SearchEvent::Done { summary: SearchSummary { skipped_large: 2, ..Default::default() } };
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["kind"], "done");
        assert_eq!(v["summary"]["skippedLarge"], 2);
        let o = SearchOptions { include_ignored: true, max_lines: Some(9), ..Default::default() };
        let v = serde_json::to_value(&o).unwrap();
        assert_eq!((v["includeIgnored"].clone(), v["maxLines"].clone()), (true.into(), 9.into()));
        // Options without the later fields read with their defaults.
        let read: SearchOptions = serde_json::from_value(serde_json::json!({
            "pattern": "x", "regex": false, "caseSensitive": false, "wholeWord": false,
            "include": [], "exclude": [], "includeIgnored": false
        }))
        .unwrap();
        assert_eq!((read.context, read.only, read.max_lines), (0, None, None));
    }
}
