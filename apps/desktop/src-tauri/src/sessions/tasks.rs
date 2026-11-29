//! Background work of a chat: the per-task controls
//! `session_stop_task`, `session_background`, `session_task_output` and
//! `session_cancel_queued`. Each is the user's click in the window (hard constraint 4) and
//! creates its proof here; `session_task_output` with `visible` is the refresh of an output
//! expander the user opened, while it shows, bounded by the
//! adapter's rates. The adapter refuses an unknown or ended task, a call that is not
//! running in the foreground and a message that no longer waits, without writing anything;
//! an error answer from the CLI is `notAvailable`.

use monolith_adapter_claude::structured::{OutputTrigger, UserAction, ViewOpen};

use super::*;

/// What `session_background` moved.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundResult {
    /// The tool use ids of the calls that run in the background now.
    pub backgrounded: Vec<String>,
}

/// A task's latest output (`session_task_output`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TaskOutputView {
    /// The last 8 KiB, from its first whole line when cut: text with its colour sequences (SGR)
    /// and no other terminal sequence; untrusted, never markup.
    pub text: String,
    pub total_bytes: u64,
    /// `text` is only the end of the output.
    pub truncated: bool,
    /// `file` (a passive tail of the CLI's output file) or `cli` (`get_task_output`).
    pub source: String,
    /// The previous read again: the rate does not allow a new one yet.
    pub cached: bool,
}

/// Stops one background task (shell, monitor, agent, workflow) of a running chat: the
/// user's click on its Stop. Refused with `unknownTask` for a task the chat does not know
/// runs, `notRunning` without a process, `notAvailable` when the CLI does not take it.
#[tauri::command]
#[specta::specta]
pub async fn session_stop_task(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    task_id: String,
) -> Result<(), CommandError> {
    let by = UserAction::clicked("session_stop_task");
    let live = rt.sessions.get(&session_id)?;
    live.chat.stop_task(&by, &task_id).await.map_err(CommandError::from_core)
}

/// Moves the foreground Bash and Agent calls of the running turn (or the one named) to the
/// background (Ctrl+B parity): the user's click. Refused with `noTurnRunning`, `unknownTask`
/// for a call that is not running in the foreground, or `notAvailable`.
#[tauri::command]
#[specta::specta]
pub async fn session_background(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    tool_use_id: Option<String>,
) -> Result<BackgroundResult, CommandError> {
    let by = UserAction::clicked("session_background");
    let live = rt.sessions.get(&session_id)?;
    let backgrounded = live.chat.background(&by, tool_use_id.as_deref()).await.map_err(CommandError::from_core)?;
    Ok(BackgroundResult { backgrounded })
}

/// A shell's or monitor's latest output: on the user's click (`visible: false`), or as the
/// refresh of the output expander the user opened while it shows (`visible: true`).
/// The CLI's output file is tailed where it can be (no stdin write); otherwise
/// `get_task_output`, at most every 2 s per task (sooner, the last read comes back
/// `cached`). Refused with `unknownTask`, `notAvailable` (an agent, or the CLI does not
/// answer) or `tooSoon`.
#[tauri::command]
#[specta::specta]
pub async fn session_task_output(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    task_id: String,
    visible: bool,
) -> Result<TaskOutputView, CommandError> {
    let live = rt.sessions.get(&session_id)?;
    let out = if visible {
        let view = ViewOpen::visible("session_task_output");
        live.chat.task_output(OutputTrigger::Visible(&view), &task_id).await
    } else {
        let by = UserAction::clicked("session_task_output");
        live.chat.task_output(OutputTrigger::Click(&by), &task_id).await
    }
    .map_err(CommandError::from_core)?;
    Ok(TaskOutputView {
        text: out.text,
        total_bytes: out.total_bytes,
        truncated: out.truncated,
        source: out.source.to_string(),
        cached: out.cached,
    })
}

/// Drops a message that waits for its turn (`itemId` of its `userPrompt`): the user's
/// click. Refused with `notQueued` for one that does not wait any more, or `notAvailable`.
/// The message is then marked (`messagesCancelled`).
#[tauri::command]
#[specta::specta]
pub async fn session_cancel_queued(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    item_id: String,
) -> Result<(), CommandError> {
    let by = UserAction::clicked("session_cancel_queued");
    let live = rt.sessions.get(&session_id)?;
    live.chat.cancel_queued(&by, &item_id).await.map_err(CommandError::from_core)
}
