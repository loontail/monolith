//! The UI's event channel for a chat: the stored events after a `seq`, then
//! `replayDone`, then live events (docs/design/chat-structured.md §4).

use super::*;

/// The largest replay one attach sends (per phase).
const REPLAY_LIMIT: u32 = 100_000;

/// The end of a replay on the timeline channel (spec §4 `session_attach_events`): what
/// the view applies only once the stored events are in, with the chat's bypass opt-in
/// (W3-03; never part of the options). Never stored.
pub(super) fn replay_done(
    id: &SessionId,
    last_seq: u64,
    running: bool,
    options: &ChatOptions,
    bypass_opt_in: bool,
) -> Event {
    Event::new(
        id.clone(),
        now(),
        EventKind::Other("replayDone".into()),
        monolith_core::EventSource::App,
        serde_json::json!({ "lastSeq": last_seq, "running": running, "options": options, "bypassOptIn": bypass_opt_in }),
    )
}

/// Sends stored events in chunks; returns the last `seq` sent (or `after`).
fn send_stored(on_events: &Channel<Vec<Event>>, events: &[Event], after: u64) -> u64 {
    for chunk in events.chunks(500) {
        let _ = on_events.send(chunk.to_vec());
    }
    events.last().map_or(after, |e| e.seq)
}

/// Re-attaches the timeline after a UI reload or an app restart: stored events after
/// `after_seq`, then a `replayDone { lastSeq, running, options }` marker, then live ones
/// (dedupe by `seq`; transient events are live only and carry `seq` 0). Works for open
/// and closed chats; a chat opened later in this run (its first send) takes this channel.
/// True while the chat's process runs.
///
/// Two phases (BT-03): the bulk of the history is read and sent without holding up the
/// chat's pipeline; then, under the chat's timeline lock, the catch-up (what was stored
/// meanwhile), `replayDone`, and the switch to this channel. A batch the pipeline stores
/// during the catch-up waits for the lock and follows the replay instead of overtaking it;
/// events the replay already holds come again and the view drops them by `seq`. No live
/// event, transient ones included, reaches this channel before `replayDone`.
#[tauri::command]
#[specta::specta]
pub async fn session_attach_events(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    after_seq: u64,
    on_events: Channel<Vec<Event>>,
) -> Result<bool, CommandError> {
    let rt = Arc::clone(&rt);
    let id = session_id.clone();
    let running = tauri::async_runtime::spawn_blocking(move || -> Result<bool, CommandError> {
        let options = load_options(&rt, &id);
        let bypass = super::bypass::load_bypass(&rt.store, &id);
        // Phase 1: the history so far, outside the lock.
        let bulk = rt.db()?.events_after(&id, after_seq, REPLAY_LIMIT)?;
        let last = send_stored(&on_events, &bulk, after_seq);
        drop(bulk);
        // Phase 2: the catch-up and the switch, atomic with the pipeline's sends.
        let catch_up = |live: &LiveSession| -> Result<bool, CommandError> {
            let mut timeline = lock(&live.timeline);
            let rest = rt.db()?.events_after(&id, last, REPLAY_LIMIT)?;
            let last = send_stored(&on_events, &rest, last);
            let running = live.chat.is_running();
            let _ = on_events.send(vec![replay_done(&id, last, running, &options, bypass)]);
            *timeline = Some(on_events.clone());
            Ok(running)
        };
        if let Some(live) = rt.sessions.find(&id) {
            return catch_up(&live);
        }
        // Not open in this run: the channel waits for the chat to open (its first send,
        // or a model, mode or effort change; BT-01). Checked again under the registry's
        // lock, so a chat that opened meanwhile is attached here instead.
        let mut waiting = lock(&rt.sessions.waiting);
        if let Some(live) = rt.sessions.find(&id) {
            drop(waiting);
            return catch_up(&live);
        }
        let _ = on_events.send(vec![replay_done(&id, last, false, &options, bypass)]);
        waiting.insert(id.clone(), on_events.clone());
        Ok(false)
    })
    .await
    .map_err(CommandError::join)??;
    Ok(running)
}
