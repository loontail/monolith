//! The chat actions of W3-08 that reach a running CLI (docs/design/chat-structured.md §15):
//! the user's rename as the CLI's own title (`rename_session {title, source: "host"}`) and
//! Send now on a queued message (take it back, then the same message again with
//! `priority: "now"`, one click). Take back itself is W2-10's [`ChatSession::cancel_queued`]:
//! both go through the one `cancel_async_message` path, [`ChatShared::withdraw_queued`]
//! (tasks.rs), and the one record of queued messages, [`ChatState`] `queued`. Each request
//! is a [`UserRequest`] sent with the [`UserAction`] of the click (hard constraint 4).
//!
//! Events (stored): `chatRenamed {title, source, cli}` for every rename of an open chat
//! (`cli`: the running CLI took it), so the sidebar and the header follow without a reload;
//! `messagesCancelled {itemIds, reason}` once the CLI's receipt says it withdrew a message
//! (`reason: "takenBack"` or `"sendNow"`; the bubble goes, a replay drops it too; Stop's
//! receipt has no `reason`). A Send now's message is a new `userPrompt` (`queued: false`,
//! `priority: "now"`) with a new item id.

use super::*;

/// Queued messages whose content is kept for Send now (the newest; older ones can still be
/// taken back).
const MAX_KEPT: usize = 20;

/// A message written while a turn ran or a card was open, until a turn answers it, the
/// user takes it back or the process ends; its content as Send now writes it again.
#[derive(Clone, Debug)]
pub(super) struct QueuedMessage {
    /// Its uuid (the `userPrompt` item id).
    pub(super) uuid: String,
    pub(super) text: String,
    /// The content blocks; `None` once [`MAX_KEPT`] newer ones are kept.
    pub(super) blocks: Option<Vec<Value>>,
    pub(super) listed: Vec<Value>,
}

impl QueuedMessage {
    /// A queued message as `send_message` wrote it; `queued` keeps at most 64 and the
    /// content of the newest [`MAX_KEPT`].
    pub(super) fn keep(queued: &mut Vec<QueuedMessage>, message: QueuedMessage) {
        queued.push(message);
        if queued.len() > 64 {
            queued.remove(0);
        }
        let n = queued.len();
        for old in queued.iter_mut().take(n.saturating_sub(MAX_KEPT)) {
            old.blocks = None;
        }
    }
}

/// What the chat knows about its queue between results ([`ChatState`] `queue`).
#[derive(Debug, Default)]
pub(super) struct QueueState {
    /// Messages the last result said wait for turns of their own (`queued_turn_count`),
    /// until a turn shows activity again. Taking back the last one ends the work.
    pub(super) waiting: u64,
    /// The uuid of a Send now message written during the running turn that the CLI has not
    /// read in it: if that turn then ends aborted, the CLI interrupted it to read the message.
    pub(super) sent_now: Option<String>,
}

impl QueueState {
    /// `command_lifecycle started` for `uuid`: a Send now message the CLI reads within the
    /// running turn (it moved that turn's work to the background) stopped nothing.
    pub(super) fn started(&mut self, uuid: &str) {
        if self.sent_now.as_deref() == Some(uuid) {
            self.sent_now = None;
        }
    }

    /// A turn's result: `waiting` is what the CLI still holds. Returns whether it was the
    /// CLI's interrupt for a Send now: that message was written during the turn and neither
    /// started in it nor answered by it (`answered`, the result's message uuids).
    pub(super) fn on_result(&mut self, queued: u64, answered: &[String]) -> bool {
        self.waiting = queued;
        self.sent_now.take().is_some_and(|uuid| !answered.contains(&uuid))
    }
}

/// The `turnFailed` of a turn the CLI stopped to read a Send now message gets `sendNow`.
/// Only an abort (`interrupted`, from the result's `terminal_reason`) is that interrupt: a
/// turn that failed of something else (a limit, an API error) keeps its cause and limit.
pub(super) fn mark_send_now(events: &mut [Event]) {
    for e in events.iter_mut().filter(|e| e.kind == EventKind::TurnFailed) {
        if e.payload["interrupted"] == true {
            e.payload["sendNow"] = Value::Bool(true);
        }
    }
}

/// The `messagesCancelled` event of a withdrawn message (W2-04's event, with a reason).
pub(super) fn withdrawn(session: &SessionId, uuid: &str, reason: &str) -> Event {
    app_event(session, EventKind::Other("messagesCancelled".into()), json!({ "itemIds": [uuid], "reason": reason }))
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
    /// A withdrawn message no longer waits: when the last result counted it among the
    /// messages waiting for turns of their own and nothing has run since, the chat is
    /// idle once none is left.
    pub(super) fn one_less_waiting(&self, st: &mut ChatState, out: &mut Vec<Event>) {
        if st.queue.waiting == 0 {
            return;
        }
        st.queue.waiting -= 1;
        if st.queue.waiting == 0 && st.turn_running {
            st.turn_running = false;
            self.refresh(st, out);
        }
    }
}

impl ChatSession {
    /// The user renamed the chat (`chat_rename`; the desktop stores the title): the running
    /// CLI gets it as its own title, so `/resume` and `claude --resume <title>` find it
    /// (`rename_session {title, source: "host"}`; a launch under way is waited for, as a
    /// model change is). Without a process, or when the CLI refuses, only Monolith's title
    /// changes. Publishes the stored `chatRenamed {title, source, cli}`; returns `cli`.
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

    /// "Send now" on a queued message (one click): the message is taken back through the
    /// same path as Take back ([`ChatShared::withdraw_queued`]), then written again with
    /// `priority: "now"` (with `origin: human`, the CLI moves what can run in the background
    /// there and reads it in the same turn, or interrupts the turn and reads it next). The
    /// new message has a new item id; nothing is written again when the take back fails
    /// (`notQueued`: it no longer waits, or Claude Code has read it already).
    pub async fn send_now(&self, item_id: &str) -> Result<SentMessage, CoreError> {
        let by = UserAction::clicked("session_send_now");
        // In order with the user's other sends.
        let _one = self.shared.launch_lock.lock().await;
        let proc = self.shared.live_proc()?;
        let kept = lock(&self.shared.state).queued.iter().any(|q| q.uuid == item_id && q.blocks.is_some());
        if !kept {
            return Err(policy("notQueued", "that message is not waiting any more"));
        }
        let message = self.shared.withdraw_queued(&proc, &by, item_id).await?;
        let Some(blocks) = message.blocks else {
            return Err(policy("notQueued", "that message is not waiting any more"));
        };
        let now_uuid = uuid::Uuid::new_v4().to_string();
        let mut prompt = app_event(
            &self.id,
            EventKind::UserPrompt,
            json!({ "text": message.text, "attachments": message.listed, "queued": false, "priority": "now" }),
        );
        prompt.item_id = Some(monolith_core::ItemId::new(now_uuid.clone()));
        let mut out = vec![withdrawn(&self.id, item_id, "sendNow"), prompt];
        {
            let mut st = lock(&self.shared.state);
            st.queue.waiting = st.queue.waiting.saturating_sub(1);
            st.queue.sent_now = Some(now_uuid.clone());
            st.turn_running = true;
            self.shared.refresh(&mut st, &mut out);
        }
        self.shared.publish(out);
        let line = stream::user_message_with(&now_uuid, blocks, stream::Priority::Now);
        if let Err(e) = self.shared.write(&proc, &line).await {
            let mut out = vec![app_event(
                &self.id,
                EventKind::Warning,
                json!({ "code": "inputNotSent", "itemId": now_uuid, "message": "The message could not be sent: the process ended." }),
            )];
            let mut st = lock(&self.shared.state);
            st.queue.sent_now = None;
            self.shared.refresh(&mut st, &mut out);
            drop(st);
            self.shared.publish(out);
            return Err(e);
        }
        Ok(SentMessage { outcome: SendOutcome::Sent, item_id: Some(monolith_core::ItemId::new(now_uuid)) })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn message(i: usize) -> QueuedMessage {
        QueuedMessage {
            uuid: format!("u{i}"),
            text: format!("m{i}"),
            blocks: Some(vec![json!({ "type": "text", "text": format!("m{i}") })]),
            listed: vec![],
        }
    }

    #[test]
    fn the_queue_keeps_64_messages_and_the_content_of_the_newest_20() {
        let mut q = Vec::new();
        for i in 0..70 {
            QueuedMessage::keep(&mut q, message(i));
        }
        assert_eq!(q.len(), 64);
        assert_eq!(q[0].uuid, "u6", "the oldest go first");
        assert_eq!(q.iter().filter(|m| m.blocks.is_some()).count(), MAX_KEPT);
        assert!(q.last().unwrap().blocks.is_some(), "the newest keep theirs");
        assert!(q[0].blocks.is_none(), "an old one can be taken back, not sent again");
    }

    #[test]
    fn only_printable_titles_pass() {
        assert_eq!(checked_title("  Fix the build ").unwrap(), "Fix the build");
        // Bidi controls are dropped before the CLI sees the title (the shared clean set).
        assert_eq!(checked_title("a\u{202e}b").unwrap(), "ab");
        assert!(checked_title("   ").is_err());
        assert!(checked_title("a\u{7}b").is_err());
        assert!(checked_title(&"x".repeat(201)).is_err());
        assert!(checked_title(&"x".repeat(200)).is_ok());
    }

    fn failed(payload: Value) -> Event {
        app_event(&SessionId::new("s1"), EventKind::TurnFailed, payload)
    }

    #[test]
    fn only_the_abort_of_a_turn_whose_send_now_waited_is_its_interrupt() {
        let sent = || QueueState { waiting: 0, sent_now: Some("n1".into()) };
        // Written during the turn, unread: the turn's end is the CLI's interrupt for it.
        let mut q = sent();
        assert!(q.on_result(0, &["u1".into()]));
        assert_eq!(q.sent_now, None, "one result takes it");
        assert!(!q.on_result(0, &[]), "the next turn is the message's own");
        // Read within the running turn (its `started`, or the result answers it): nothing stopped.
        let mut q = sent();
        q.started("other");
        assert_eq!(q.sent_now.as_deref(), Some("n1"), "another message's start says nothing");
        q.started("n1");
        assert!(!q.on_result(0, &["u1".into()]));
        assert!(!sent().on_result(0, &["u1".into(), "n1".into()]));
        let mut idle = QueueState { waiting: 3, sent_now: None };
        assert!(!idle.on_result(1, &[]));
        assert_eq!(idle.waiting, 1, "what the CLI still holds");
    }

    #[test]
    fn send_now_marks_an_abort_and_keeps_a_failure_as_it_is() {
        let limit = json!({ "kind": "session", "resetsAt": 1 });
        let mut events = vec![
            failed(json!({ "subtype": "error_during_execution", "interrupted": true })),
            failed(json!({ "subtype": "api_error", "cause": "limit", "limit": limit })),
        ];
        mark_send_now(&mut events);
        assert_eq!(events[0].payload["sendNow"], true);
        assert_eq!(
            events[1].payload,
            json!({ "subtype": "api_error", "cause": "limit", "limit": limit }),
            "a limit stays a limit: no sendNow, its cause and limit kept"
        );
    }

    #[test]
    fn a_withdrawn_message_is_cancelled_with_its_reason() {
        let e = withdrawn(&SessionId::new("s1"), "u-1", "takenBack");
        assert_eq!(e.kind, EventKind::Other("messagesCancelled".into()));
        assert_eq!(e.payload, json!({ "itemIds": ["u-1"], "reason": "takenBack" }));
        assert!(!e.kind.is_transient(), "stored: a replay drops the bubble too");
    }
}
