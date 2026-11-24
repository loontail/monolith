//! The chat actions of W3-08 that reach a running CLI (docs/design/chat-structured.md §15):
//! the user's rename as the CLI's own title (`rename_session {title, source: "host"}`), and
//! the queue controls of a message sent while a turn runs: Take back
//! (`cancel_async_message`) and Send now (take back, then the same message again with
//! `priority: "now"`, one click). Each is a [`UserRequest`] sent with the [`UserAction`] of
//! the click that asks for it (hard constraint 4); nothing here runs on its own.
//!
//! Events (stored): `chatRenamed {title, cli}` for every rename of an open chat (`cli`:
//! the running CLI took it), so the sidebar and the header follow without a reload, and
//! `messageTakenBack {itemId, sendNow}` once the CLI's receipt says it withdrew the message
//! (the bubble goes; a replay drops it too). A Send now's message is a new `userPrompt`
//! (`queued: false`, `priority: "now"`) with a new item id.

use std::collections::VecDeque;

use super::*;

/// Messages one process keeps for Send now (their content, until their turn names them).
const MAX_KEPT: usize = 20;

/// A message written while a turn ran or a card was open, as Send now writes it again.
#[derive(Clone, Debug)]
pub(super) struct QueuedMessage {
    pub(super) text: String,
    pub(super) blocks: Vec<Value>,
    pub(super) listed: Vec<Value>,
}

/// The queued messages of one process, oldest first, by their uuid (the `userPrompt` item
/// id). A turn's result forgets the ones it answered; the process takes the rest with it.
#[derive(Debug, Default)]
pub(super) struct Queued(VecDeque<(String, QueuedMessage)>);

impl Queued {
    pub(super) fn keep(&mut self, uuid: &str, message: QueuedMessage) {
        if self.0.len() >= MAX_KEPT {
            self.0.pop_front();
        }
        self.0.push_back((uuid.to_string(), message));
    }

    fn get(&self, uuid: &str) -> Option<&QueuedMessage> {
        self.0.iter().find(|(u, _)| u == uuid).map(|(_, m)| m)
    }

    pub(super) fn forget(&mut self, uuid: &str) {
        self.0.retain(|(u, _)| u != uuid);
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.0.len()
    }
}

/// What the chat knows about its queue between results ([`ChatState`]).
#[derive(Debug, Default)]
pub(super) struct QueueState {
    /// Messages the last result said wait for turns of their own (`queued_turn_count`),
    /// until a turn shows activity again. A Take back of the last one ends the work.
    pub(super) waiting: u64,
    /// A Send now went out during the running turn: if that turn then fails, the CLI
    /// interrupted it to read the message.
    pub(super) sent_now: bool,
}

/// The `messageTakenBack` event.
fn taken_back(session: &SessionId, uuid: &str, send_now: bool) -> Event {
    app_event(session, EventKind::Other("messageTakenBack".into()), json!({ "itemId": uuid, "sendNow": send_now }))
}

/// A message id as the UI names it: the uuid Dardanus gave the message.
fn message_uuid(item_id: &str) -> Result<String, CoreError> {
    let id = item_id.trim();
    match uuid::Uuid::parse_str(id) {
        Ok(_) if id.len() <= 64 => Ok(id.to_string()),
        _ => Err(invalid(format!("{:?} is not a message of this chat", stream::truncate(id, 80).0))),
    }
}

/// A title as the CLI gets it: 1-200 characters, no controls (the desktop checks the same).
fn checked_title(title: &str) -> Result<String, CoreError> {
    let refused = || invalid("the title must be 1-200 printable characters");
    let raw = title.trim();
    if raw.chars().any(char::is_control) {
        return Err(refused());
    }
    // Bidirectional controls go (the shared clean set).
    let t = stream::clean_text(raw);
    if t.is_empty() || t.chars().count() > 200 {
        return Err(refused());
    }
    Ok(t)
}

impl ChatShared {
    /// The process a queue control goes to: one that runs and is ready.
    fn queue_proc(&self) -> Result<Arc<Proc>, CoreError> {
        self.current()
            .filter(|p| *p.ready.borrow() && !*p.exited.borrow() && !p.refused.load(Ordering::Acquire))
            .ok_or_else(|| policy("notRunning", "Claude Code is not running: no message waits"))
    }

    /// `cancel_async_message` for one message, on the user's click: `Ok` when the receipt
    /// says the CLI withdrew it, `notQueued` when it had read it already.
    async fn withdraw(&self, proc: &Arc<Proc>, by: &UserAction, uuid: &str) -> Result<(), CoreError> {
        let request = UserRequest::CancelAsyncMessage { message_uuid: uuid.to_string() };
        let receipt = self
            .client(proc)
            .user(by, request, self.options.chat_control_timeout)
            .await
            .map_err(|e| policy("takeBackFailed", stream::clean_text(stream::truncate(&e.to_string(), 500).0)))?;
        if receipt.get("cancelled").and_then(Value::as_bool) != Some(true) {
            return Err(policy("notQueued", "Claude Code has already read this message"));
        }
        lock(&proc.queued).forget(uuid);
        Ok(())
    }

    /// A withdrawn message no longer waits: when the last result counted it among the
    /// messages waiting for turns of their own and nothing has run since, the chat is
    /// idle once none is left.
    fn one_less_waiting(&self, st: &mut ChatState, out: &mut Vec<Event>) {
        if st.queue.waiting == 0 {
            return;
        }
        st.queue.waiting -= 1;
        if st.queue.waiting == 0 && st.turn_running {
            st.turn_running = false;
            self.refresh(st, out);
        }
    }

    /// A turn's result (lifecycle `on_line`): the messages it answered are no longer
    /// queued, `waiting` is what the CLI still holds, and a failed turn after a Send now
    /// was the CLI's interrupt for it.
    pub(super) fn queue_on_result(
        &self,
        proc: &Proc,
        st: &mut ChatState,
        failed: bool,
        queued: u64,
        events: &mut [Event],
    ) {
        st.queue.waiting = queued;
        let sent_now = std::mem::take(&mut st.queue.sent_now);
        let mut kept = lock(&proc.queued);
        for e in events.iter_mut().filter(|e| matches!(e.kind, EventKind::TurnCompleted | EventKind::TurnFailed)) {
            for id in e.payload["userMessageIds"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                kept.forget(id);
            }
            if failed && sent_now && e.kind == EventKind::TurnFailed {
                e.payload["interrupted"] = Value::Bool(true);
                e.payload["sendNow"] = Value::Bool(true);
            }
        }
    }
}

impl ChatSession {
    /// The user renamed the chat (`chat_rename`; the desktop stores the title): the running
    /// CLI gets it as its own title, so `/resume` and `claude --resume <title>` find it
    /// (`rename_session {title, source: "host"}`; a launch under way is waited for, as a
    /// model change is). Without a process, or when the CLI refuses, only Dardanus's title
    /// changes. Publishes the stored `chatRenamed {title, cli}`; returns `cli`.
    pub async fn rename(&self, title: &str) -> Result<bool, CoreError> {
        let by = UserAction::clicked("chat_rename");
        let title = checked_title(title)?;
        let cli = match self.shared.settled().await {
            Some(p) => {
                let request = UserRequest::RenameSession { title: title.clone() };
                let r = self.shared.client(&p).user(&by, request, self.shared.options.chat_control_timeout).await;
                if let Err(e) = &r {
                    tracing::info!(session = %self.id, error = %e, "the CLI did not take the rename");
                }
                r.is_ok()
            }
            None => false,
        };
        self.shared.publish(vec![app_event(
            &self.id,
            EventKind::Other("chatRenamed".into()),
            json!({ "title": title, "source": "user", "cli": cli }),
        )]);
        Ok(cli)
    }

    /// "Take back" on a queued message (the user's click): `cancel_async_message`; once the
    /// receipt says the CLI withdrew it, `messageTakenBack` removes the bubble. `notQueued`
    /// when Claude Code has read it already, `notRunning` without a process.
    pub async fn take_back(&self, item_id: &str) -> Result<(), CoreError> {
        let by = UserAction::clicked("session_take_back");
        let uuid = message_uuid(item_id)?;
        let proc = self.shared.queue_proc()?;
        self.shared.withdraw(&proc, &by, &uuid).await?;
        let mut out = vec![taken_back(&self.id, &uuid, false)];
        {
            let mut st = lock(&self.shared.state);
            self.shared.one_less_waiting(&mut st, &mut out);
        }
        self.shared.publish(out);
        Ok(())
    }

    /// "Send now" on a queued message (one click): the message is taken back as above,
    /// then written again with `priority: "now"` (with `origin: human`, the CLI moves what
    /// can run in the background there and reads it in the same turn, or interrupts the
    /// turn and reads it next). The new message has a new item id; nothing is resent when
    /// the take back fails (`notQueued`: Claude Code has read it already).
    pub async fn send_now(&self, item_id: &str) -> Result<SentMessage, CoreError> {
        let by = UserAction::clicked("session_send_now");
        let uuid = message_uuid(item_id)?;
        // In order with the user's other sends.
        let _one = self.shared.launch_lock.lock().await;
        let proc = self.shared.queue_proc()?;
        let message = lock(&proc.queued)
            .get(&uuid)
            .cloned()
            .ok_or_else(|| policy("notQueued", "Claude Code has already read this message"))?;
        self.shared.withdraw(&proc, &by, &uuid).await?;
        let now_uuid = uuid::Uuid::new_v4().to_string();
        let mut prompt = app_event(
            &self.id,
            EventKind::UserPrompt,
            json!({ "text": message.text, "attachments": message.listed, "queued": false, "priority": "now" }),
        );
        prompt.item_id = Some(dardanus_core::ItemId::new(now_uuid.clone()));
        let mut out = vec![taken_back(&self.id, &uuid, true), prompt];
        {
            let mut st = lock(&self.shared.state);
            st.queue.waiting = st.queue.waiting.saturating_sub(1);
            st.queue.sent_now = true;
            st.turn_running = true;
            self.shared.refresh(&mut st, &mut out);
        }
        self.shared.publish(out);
        let line = stream::user_message_with(&now_uuid, message.blocks, stream::Priority::Now);
        if let Err(e) = self.shared.write(&proc, &line).await {
            let mut out = vec![app_event(
                &self.id,
                EventKind::Warning,
                json!({ "code": "inputNotSent", "itemId": now_uuid, "message": "The message could not be sent: the process ended." }),
            )];
            let mut st = lock(&self.shared.state);
            st.queue.sent_now = false;
            self.shared.refresh(&mut st, &mut out);
            drop(st);
            self.shared.publish(out);
            return Err(e);
        }
        Ok(SentMessage { outcome: SendOutcome::Sent, item_id: Some(dardanus_core::ItemId::new(now_uuid)) })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn message(text: &str) -> QueuedMessage {
        QueuedMessage { text: text.into(), blocks: vec![json!({ "type": "text", "text": text })], listed: vec![] }
    }

    #[test]
    fn a_process_keeps_at_most_twenty_queued_messages_and_forgets_answered_ones() {
        let mut q = Queued::default();
        for i in 0..25 {
            q.keep(&format!("u{i}"), message(&format!("m{i}")));
        }
        assert_eq!(q.len(), MAX_KEPT);
        assert!(q.get("u0").is_none(), "the oldest go first");
        assert_eq!(q.get("u24").unwrap().text, "m24");
        q.forget("u24");
        assert!(q.get("u24").is_none());
        assert_eq!(q.len(), MAX_KEPT - 1);
    }

    #[test]
    fn only_dardanus_message_ids_and_printable_titles_pass() {
        let id = uuid::Uuid::new_v4().to_string();
        assert_eq!(message_uuid(&format!(" {id} ")).unwrap(), id);
        for bad in ["", "u-1", "../x", &"a".repeat(100)] {
            assert!(message_uuid(bad).is_err(), "{bad}");
        }
        assert_eq!(checked_title("  Fix the build ").unwrap(), "Fix the build");
        // Bidi controls are dropped before the CLI sees the title (the shared clean set).
        assert_eq!(checked_title("a\u{202e}b").unwrap(), "ab");
        assert!(checked_title("   ").is_err());
        assert!(checked_title("a\u{7}b").is_err());
        assert!(checked_title(&"x".repeat(201)).is_err());
        assert!(checked_title(&"x".repeat(200)).is_ok());
    }

    #[test]
    fn the_take_back_event_names_the_message() {
        let e = taken_back(&SessionId::new("s1"), "u-1", true);
        assert_eq!(e.kind, EventKind::Other("messageTakenBack".into()));
        assert_eq!(e.payload, json!({ "itemId": "u-1", "sendNow": true }));
        assert!(!e.kind.is_transient(), "stored: a replay drops the bubble too");
    }
}
