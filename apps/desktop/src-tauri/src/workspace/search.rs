//! Quick open and find in files (W4-05; ide §4.3): the commands over `monolith-workspace`'s
//! file index and search. Each takes a root id the core handed out; every file is read
//! through the guard, and protected files are never indexed, listed or searched.
//!
//! - `ws_quick_open` ranks the root's index (built on first use, kept current by the
//!   watcher); the UI asks again while `complete` is false.
//! - `ws_search` checks the options, then searches on the blocking pool and streams
//!   `SearchEvent`s over the channel (batches at least 16 ms apart, then `done`);
//!   `ws_search_cancel` stops it within milliseconds.
//! - `ws_replace` runs only from the user's click after the confirm: each file is written
//!   through the editor's write path, and only while it is the version the search showed.
//!
//! Nothing here logs a path, a query or contents.

use std::sync::Arc;

use monolith_core::RootId;
use monolith_core::search::{QuickOpenResult, ReplaceFile, ReplaceOutcome, SearchEvent, SearchOptions, SearchSummary};
use monolith_workspace::Workspace;
use tauri::State;
use tauri::ipc::Channel;

use super::{blocking, fs_error};
use crate::runtime::{CommandError, CommandErrorKind};

/// Files one replace takes at most.
const REPLACE_CAP: usize = 5_000;

fn pattern_error() -> CommandError {
    CommandError::new(CommandErrorKind::InvalidValue, Some("invalidPattern"), "the search text or a glob is not valid")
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
/// A bad pattern or glob is `invalidPattern` before anything runs.
#[tauri::command]
#[specta::specta]
pub async fn ws_search(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    options: SearchOptions,
    on_event: Channel<SearchEvent>,
) -> Result<u64, CommandError> {
    monolith_workspace::search::compile(&options).map_err(|_| pattern_error())?;
    if ws.root(&root).is_none_or(|r| r.is_file) {
        return Err(fs_error(monolith_core::workspace::FsErrorCode::Invalid));
    }
    let ws = Arc::clone(&ws);
    let (id, cancel) = ws.begin_search();
    tauri::async_runtime::spawn_blocking(move || {
        let run = ws.search(&root, &options, &cancel, &mut |event| {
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
/// while it is the version the search showed (`conflict` otherwise). Runs on the user's
/// click after the confirm.
#[tauri::command]
#[specta::specta]
pub async fn ws_replace(
    ws: State<'_, Arc<Workspace>>,
    root: RootId,
    options: SearchOptions,
    replacement: String,
    files: Vec<ReplaceFile>,
) -> Result<Vec<ReplaceOutcome>, CommandError> {
    if files.len() > REPLACE_CAP {
        return Err(CommandError::invalid("too many files in one replace"));
    }
    monolith_workspace::search::compile(&options).map_err(|_| pattern_error())?;
    let ws = Arc::clone(&ws);
    blocking(move || ws.replace(&root, &options, &replacement, &files).map_err(fs_error)).await
}
