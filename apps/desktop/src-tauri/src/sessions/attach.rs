//! The UI's event channel for a chat: the stored events after a `seq`, then
//! `replayDone`, then live events (docs/design/chat-structured.md §4).

use super::*;

/// The end of a replay on the timeline channel (spec §4 `session_attach_events`): what
/// the view applies only once the stored events are in. Never stored.
pub(super) fn replay_done(id: &SessionId, last_seq: u64, running: bool, options: &ChatOptions) -> Event {
    Event::new(
        id.clone(),
        now(),
        EventKind::Other("replayDone".into()),
        dardanus_core::EventSource::App,
        serde_json::json!({ "lastSeq": last_seq, "running": running, "options": options }),
    )
}

/// Re-attaches the timeline after a UI reload or an app restart: stored events after
/// `after_seq`, then a `replayDone { lastSeq, running, options }` marker, then live ones
/// (dedupe by `seq`; transient events are live only and carry `seq` 0). Works for open
/// and closed chats; a chat opened later in this run (its first send) takes this channel.
/// True while the chat's process runs.
#[tauri::command]
#[specta::specta]
pub async fn session_attach_events(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    after_seq: u64,
    on_events: Channel<Vec<Event>>,
) -> Result<bool, CommandError> {
    let rt = Arc::clone(&rt);
    let rt2 = Arc::clone(&rt);
    let id = session_id.clone();
    // The replay and the switch to the new channel happen under the chat's timeline lock:
    // a batch the pipeline stores meanwhile follows the replay instead of overtaking it
    // (BT-03); events the replay already holds come again and are dropped by `seq`.
    let running = tauri::async_runtime::spawn_blocking(move || -> Result<bool, CommandError> {
        let options = load_options(&rt2, &id);
        let replay = |events: &[Event], running: bool| {
            for chunk in events.chunks(500) {
                let _ = on_events.send(chunk.to_vec());
            }
            let last = events.last().map_or(after_seq, |e| e.seq);
            let _ = on_events.send(vec![replay_done(&id, last, running, &options)]);
        };
        match rt2.sessions.find(&id) {
            Some(live) => {
                let mut timeline = lock(&live.timeline);
                let stored = rt2.db()?.events_after(&id, after_seq, 100_000)?;
                let running = live.chat.is_running();
                replay(&stored, running);
                *timeline = Some(on_events.clone());
                Ok(running)
            }
            None => {
                let stored = rt2.db()?.events_after(&id, after_seq, 100_000)?;
                replay(&stored, false);
                lock(&rt2.sessions.waiting).insert(id.clone(), on_events.clone());
                Ok(false)
            }
        }
    })
    .await
    .map_err(CommandError::join)??;
    Ok(running)
}
