//! Quick open and find in files (W4-05; files-editor.md 6.1): the commands over
//! `monolith-workspace`'s file index and search. Each takes a root id the core handed out;
//! every file is read through the guard, and protected files are never indexed, listed or
//! searched.
//!
//! - `ws_quick_open` ranks the root's index (built on first use, kept current by the
//!   watcher); the UI asks again while `complete` is false.
//! - `ws_search` checks the options, then searches on the blocking pool and streams
//!   `SearchEvent`s over the channel (batches at least 16 ms apart, then `done`), with the
//!   unsaved text of open editors in place of their files; `ws_search_cancel` stops it within
//!   milliseconds.
//! - `ws_replace` runs only from the user's click: each file is written through the editor's
//!   write path, and only while it is the version the search showed; what it wrote can be put
//!   back once by `ws_replace_undo`, over exactly the versions it left. `ws_replace_text` does
//!   the same replace on a text the UI holds (an editor's), without a file.
//!
//! Nothing here logs a path, a query, a replacement or contents.

use std::sync::Arc;

use monolith_core::RootId;
use monolith_core::search::{
    OVERLAY_BYTES, OVERLAY_CAP, QuickOpenResult, ReplaceFile, ReplaceOutcome, ReplaceResult, ReplacedText,
    SEARCH_LINE_MAX, SearchEvent, SearchOptions, SearchOverlay, SearchSummary,
};
use monolith_workspace::Workspace;
use monolith_workspace::search::Problem;
use tauri::State;
use tauri::ipc::Channel;

use super::{blocking, fs_error};
use crate::runtime::{CommandError, CommandErrorKind};

/// Files one replace takes at most: as many as a search shows lines (each file has one at least),
/// so "Replace all" of what a search shows is one replace with one undo.
const REPLACE_CAP: usize = SEARCH_LINE_MAX;

/// A search that cannot run: its code (`invalidPattern`, `multiline`, `invalidInclude`,
/// `invalidExclude`) and, for a pattern, the regex engine's reason (never the pattern).
fn problem(p: &Problem) -> CommandError {
    CommandError::new(CommandErrorKind::InvalidValue, Some(p.code()), p.reason())
}

fn check(options: &SearchOptions) -> Result<(), CommandError> {
    monolith_workspace::search::compile(options).map(|_| ()).map_err(|p| problem(&p))
}

/// The best `limit` (at most 200) paths of the root's index for `query`; `dirs` adds folders
/// (the composer's `@` picker). An empty query lists the root's own entries.
#[tauri::command]
#[specta::specta]
pub async fn ws_quick_open(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    query: String,
    limit: u32,
    dirs: bool,
) -> Result<QuickOpenResult, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.quick_open(&root, &query, limit as usize, dirs).map_err(fs_error)).await
}

/// Starts a search and returns its id; results arrive on `on_event`, ending with `done`.
/// `overlays` (at most 64, 8 MiB in all) are searched in place of their files. A bad pattern,
/// a line break in it or a bad glob is refused before anything runs.
#[tauri::command]
#[specta::specta]
pub async fn ws_search(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    options: SearchOptions,
    overlays: Vec<SearchOverlay>,
    on_event: Channel<SearchEvent>,
) -> Result<u64, CommandError> {
    check(&options)?;
    if overlays.len() > OVERLAY_CAP || overlays.iter().map(|o| o.text.len()).sum::<usize>() > OVERLAY_BYTES {
        return Err(fs_error(monolith_core::workspace::FsErrorCode::TooLarge));
    }
    if ws.root(&root).is_none_or(|r| r.is_file) {
        return Err(fs_error(monolith_core::workspace::FsErrorCode::Invalid));
    }
    let ws = Arc::clone(&ws);
    let (id, cancel) = ws.begin_search();
    tauri::async_runtime::spawn_blocking(move || {
        let run = ws.search(&root, &options, &overlays, &cancel, &mut |event| {
            let _ = on_event.send(event);
        });
        if let Err(code) = run {
            let summary = SearchSummary { error: Some(code), ..SearchSummary::default() };
            let _ = on_event.send(SearchEvent::Done { summary });
        }
        ws.end_search(id);
    });
    Ok(id)
}

/// Stops a running search; its `done` still arrives, marked cancelled.
#[tauri::command]
#[specta::specta]
pub async fn ws_search_cancel(ws: State<'_, Arc<Workspace>>, search: u64) -> Result<(), CommandError> {
    ws.cancel_search(search);
    Ok(())
}

/// Replaces the matches of `options` on the lines the user kept, file by file, each only
/// while it is the version the search showed (`conflict` otherwise), in the case of what it
/// replaces with `preserve_case`. Runs on the user's click. The result names the undo of what
/// was written.
#[tauri::command]
#[specta::specta]
pub async fn ws_replace(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    options: SearchOptions,
    replacement: String,
    preserve_case: bool,
    files: Vec<ReplaceFile>,
) -> Result<ReplaceResult, CommandError> {
    if files.len() > REPLACE_CAP {
        return Err(CommandError::invalid("too many files in one replace"));
    }
    check(&options)?;
    let ws = Arc::clone(&ws);
    blocking(move || ws.replace(&root, &options, &replacement, preserve_case, &files).map_err(fs_error)).await
}

/// Puts back what a replace wrote, each file only while it is the version the replace left
/// (`conflict` otherwise). The undo is used up; an unknown one is `notFound`.
#[tauri::command]
#[specta::specta]
pub async fn ws_replace_undo(ws: State<'_, Arc<Workspace>>, undo: u64) -> Result<Vec<ReplaceOutcome>, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.replace_undo(undo).map_err(fs_error)).await
}

/// The replace of `ws_replace` on a text (at most 20 MiB): an open editor's, or a line of the
/// replace dialog. `conflict` when a kept line has no match any more.
#[tauri::command]
#[specta::specta]
pub async fn ws_replace_text(
    options: SearchOptions,
    replacement: String,
    preserve_case: bool,
    text: String,
    lines: Vec<u32>,
) -> Result<ReplacedText, CommandError> {
    check(&options)?;
    blocking(move || {
        monolith_workspace::search::replace_in_text(&options, &replacement, preserve_case, &text, &lines)
            .map_err(fs_error)
    })
    .await
}
