//! Quick open and find in files (roadmap W4-05; ide §4.3): what the file index answers, what
//! a search streams, and what a replace asks for and reports. The service is in
//! `dardanus-workspace` (`index.rs`, `search.rs`); no IO here.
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

/// A file with matches.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SearchFile {
    pub path: String,
    /// The bytes that were searched (size and SHA-256): a replace writes only over them.
    pub version: FileVersion,
    pub lines: Vec<SearchLine>,
    /// Dardanus never writes this file (`.mcp.json`, `.claude/settings.json`, managed
    /// settings): no replace.
    pub view_only: bool,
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
    /// The result cap ([`SEARCH_LINE_CAP`] lines) was reached: the search stopped there.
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
    /// showed, `lossy`, `readOnly`, `denied` (view-only), …
    pub error: Option<FsErrorCode>,
    /// The version now on disk, after a write.
    pub version: Option<FileVersion>,
}

/// The longest preview of a line, in UTF-16 units.
pub const PREVIEW_UNITS: usize = 240;
/// Characters of a line shown before its first match, so the match shows in a narrow panel.
pub const PREVIEW_BEFORE: usize = 26;
/// Matches one line reports at most (a replace still replaces all of them).
pub const LINE_MATCH_CAP: usize = 200;
/// Lines with matches one search reports at most (as VS Code's `search.maxResults`).
pub const SEARCH_LINE_CAP: usize = 20_000;
/// Larger files are not searched.
pub const SEARCH_FILE_CAP: u64 = 16 << 20;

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
        let o = SearchOptions { include_ignored: true, ..Default::default() };
        assert_eq!(serde_json::to_value(&o).unwrap()["includeIgnored"], true);
    }
}
