//! Interaction cards: the open ones and the user's answer (hard constraints 4 and 11).

use super::*;

/// Open interaction cards of one chat, or of all chats (the Inbox).
#[tauri::command]
#[specta::specta]
pub async fn interactions_open(
    rt: State<'_, Arc<Runtime>>,
    session_id: Option<SessionId>,
) -> Result<Vec<InteractionRequest>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || Ok(rt.db()?.open_interactions(session_id.as_ref())?))
        .await
        .map_err(CommandError::join)?
}

/// The user's answer on a full card (spec §3). `optionId: null` denies, with `message`
/// as the reason Claude sees.
#[tauri::command]
#[specta::specta]
pub async fn interaction_answer(
    rt: State<'_, Arc<Runtime>>,
    request_id: RequestId,
    answer: InteractionAnswer,
) -> Result<(), CommandError> {
    let live = rt
        .sessions
        .owner_of(&request_id)
        .ok_or_else(|| CommandError::refused("notOpen", "the request is no longer open"))?;
    live.handle.answer(request_id, answer).await.map_err(CommandError::from_core)
}
