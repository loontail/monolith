//! The composer's `@` file picker (roadmap W3-06b; decision D1 (a), ADR 0009):
//! `session_file_suggestions` is the refresh of the picker the user opened by typing `@`,
//! while it shows, and asks the chat's running CLI for its matches (`file_suggestions`).
//! The UI debounces it (150 ms); the adapter refuses one sooner than 100 ms after the last
//! (`tooSoon`), a query it cannot send (`invalidQuery`) and a chat without a ready process
//! (`notRunning`: the picker then lists the folder through the workspace instead). Nothing
//! here starts a chat, and nothing is inserted: the picked path goes into the draft only.

use dardanus_adapter_claude::structured::ViewOpen;

use super::*;

/// One match of the `@` picker.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileSuggestionView {
    /// As the CLI wrote it (relative to the chat's folder).
    pub path: String,
    pub is_dir: bool,
}

/// The CLI's `@` matches for `query`, while the picker shows.
#[tauri::command]
#[specta::specta]
pub async fn session_file_suggestions(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    query: String,
) -> Result<Vec<FileSuggestionView>, CommandError> {
    let view = ViewOpen::visible("session_file_suggestions");
    let live = rt.sessions.get(&session_id)?;
    let list = live.chat.file_suggestions(&view, &query).await.map_err(CommandError::from_core)?;
    Ok(list.into_iter().map(|s| FileSuggestionView { path: s.path, is_dir: s.is_dir }).collect())
}
