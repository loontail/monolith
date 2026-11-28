//! The UI's event channel for a chat: the stored events after a `seq`, then
//! `replayDone`, then live events.

use super::*;

/// The largest replay one attach sends (per phase).
const REPLAY_LIMIT: u32 = 100_000;
/// Tasks whose latest progress a chat keeps for a re-attach at most.
const MAX_KEPT_PROGRESS: usize = 64;

/// The latest `taskProgress` of each task still running, by task id, in memory. Progress is
/// transient and never stored, so a view that attaches again (a reload) gets these with the
/// history instead of waiting for the task's next frame: a workflow's phases with how they
/// stand, an agent's tokens. A task's entry goes with its end, all of them with the process.
#[derive(Default)]
pub(crate) struct KeptProgress {
    by_task: HashMap<String, Event>,
}

impl KeptProgress {
    pub(super) fn note(&mut self, e: &Event) {
        let task = || e.payload["taskId"].as_str().filter(|t| !t.is_empty()).map(str::to_string);
        match &e.kind {
            EventKind::TaskProgress => {
                if let Some(task) = task()
                    && (self.by_task.contains_key(&task) || self.by_task.len() < MAX_KEPT_PROGRESS)
                {
                    self.by_task.insert(task, e.clone());
                }
            }
            EventKind::TaskEnded => {
                if let Some(task) = task() {
                    self.by_task.remove(&task);
                }
            }
            EventKind::ProcessExited => self.by_task.clear(),
            _ => {}
        }
    }

    /// Oldest first.
    pub(super) fn all(&self) -> Vec<Event> {
        let mut all: Vec<Event> = self.by_task.values().cloned().collect();
        all.sort_by_key(|e| e.ts);
        all
    }
}

/// The end of a replay on the timeline channel (`session_attach_events`): what
/// the view applies only once the stored events are in, with the chat's bypass opt-in
/// (never part of the options). Never stored.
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
/// `after_seq`, the latest `taskProgress` of each task still running (`seq` 0), then a
/// `replayDone { lastSeq, running, options }` marker, then live ones (dedupe by `seq`; other
/// transient events are live only and carry `seq` 0). Works for open and closed chats; a
/// chat opened later in this run (its first send) takes this channel.
/// True while the chat's process runs.
///
/// Two phases: the bulk of the history is read and sent without holding up the
/// chat's pipeline; then, under the chat's timeline lock, the catch-up (what was stored
/// meanwhile), the kept progress, `replayDone`, and the switch to this channel. A batch the
/// pipeline stores during the catch-up waits for the lock and follows the replay instead of
/// overtaking it; events the replay already holds come again and the view drops them by `seq`
/// (a progress frame that comes again only repeats the same counts). No live event, transient
/// ones included, reaches this channel before `replayDone`.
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
            // Progress is never stored: the latest of each running task comes with the
            // history, so a workflow shows how its phases stand before its next frame.
            let progress = live.kept_progress();
            if !progress.is_empty() {
                let _ = on_events.send(progress);
            }
            let running = live.chat.is_running();
            let _ = on_events.send(vec![replay_done(&id, last, running, &options, bypass)]);
            *timeline = Some(on_events.clone());
            Ok(running)
        };
        if let Some(live) = rt.sessions.find(&id) {
            return catch_up(&live);
        }
        // Not open in this run: the channel waits for the chat to open (its first send,
        // or a model, mode or effort change). Checked again under the registry's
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

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn event(kind: EventKind, ts: i64, payload: serde_json::Value) -> Event {
        Event::new(SessionId::new("s1"), Timestamp(ts), kind, monolith_core::EventSource::Stream, payload)
    }

    /// A reload during a workflow: the run's latest phases come with the history; an ended task's
    /// and those of an ended process do not.
    #[test]
    fn the_latest_progress_of_each_running_task_is_kept_for_a_reattach() {
        let mut kept = KeptProgress::default();
        let phases = |n: u64| json!({ "phases": [{ "index": 1, "title": "Audit", "agents": { "running": n } }] });
        kept.note(&event(EventKind::TaskProgress, 1, json!({ "taskId": "w1", "workflow": phases(1) })));
        kept.note(&event(EventKind::TaskProgress, 2, json!({ "taskId": "a1", "usage": { "tokens": 5 } })));
        kept.note(&event(EventKind::TaskProgress, 3, json!({ "taskId": "w1", "workflow": phases(3) })));
        kept.note(&event(EventKind::AgentText, 4, json!({ "taskId": "w1" })));
        let all = kept.all();
        let tasks: Vec<Option<&str>> = all.iter().map(|e| e.payload["taskId"].as_str()).collect();
        assert_eq!(tasks, [Some("a1"), Some("w1")]);
        assert_eq!(all[1].payload["workflow"]["phases"][0]["agents"]["running"], 3, "the latest frame");
        assert!(all.iter().all(|e| e.seq == 0), "transient, as live");
        kept.note(&event(EventKind::TaskEnded, 5, json!({ "taskId": "a1", "status": "completed" })));
        assert_eq!(kept.all().len(), 1);
        kept.note(&event(EventKind::ProcessExited, 6, json!({})));
        assert!(kept.all().is_empty());
        // Bounded: a task past the bound is not kept, one already kept still follows.
        for i in 0..MAX_KEPT_PROGRESS + 5 {
            kept.note(&event(EventKind::TaskProgress, 10, json!({ "taskId": format!("t{i}") })));
        }
        assert_eq!(kept.all().len(), MAX_KEPT_PROGRESS);
        kept.note(&event(EventKind::TaskProgress, 11, json!({ "taskId": "t0", "summary": "later" })));
        assert!(kept.all().iter().any(|e| e.payload["summary"] == "later"));
    }
}
