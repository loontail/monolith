//! `system` messages other than `init` and the task frames: status and compaction, API
//! requests, permission denials, API retries, notifications, refusal fallbacks, lost
//! transcript writes, slash-command changes, thinking progress.

use monolith_core::{Event, EventKind, EventSource, Timestamp};
use serde_json::{Value, json};

use super::{KNOWN_QUIET, Mapped, Signal, StreamMapper, clean_text, commands, hidden, s, truncate, u};

/// Longest notice text kept (notifications, refusal notices).
const MAX_NOTICE_BYTES: usize = 2000;
/// Longest denial text kept (`decision_reason` and `message` of `permission_denied`).
const MAX_DENIAL_BYTES: usize = 1000;

/// A short cleaned string field (a model name, a code), at most `max` bytes.
fn short(v: &Value, key: &str, max: usize) -> Option<String> {
    s(v, key).map(|t| clean_text(truncate(t, max).0)).filter(|t| !t.is_empty())
}

/// Drops ANSI escape sequences (CSI `ESC [ … final`, OSC `ESC ] … BEL | ESC \`, and two-byte
/// `ESC x`): the CLI's reasons may carry its terminal colours.
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
            continue;
        }
        match chars.peek().copied() {
            Some('[') => {
                chars.next();
                // Parameters and intermediates, then one final byte in @..~.
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            Some(']') => {
                chars.next();
                while let Some(c) = chars.next() {
                    if c == '\u{7}' {
                        break;
                    }
                    if c == '\u{1b}' && chars.peek() == Some(&'\\') {
                        chars.next();
                        break;
                    }
                }
            }
            Some(_) => {
                chars.next();
            }
            None => {}
        }
    }
    out
}

/// Hidden characters (the [`clean_text`] set) shown as `⟨U+202E⟩` instead of removed, so the
/// reason the user reads is the reason the CLI gave (the UI's `visibleText`
/// uses the same set). The flag says whether any was there.
fn shown_text(text: &str) -> (String, bool) {
    let mut found = false;
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if hidden(c) {
            found = true;
            out.push_str(&format!("⟨U+{:04X}⟩", u32::from(c)));
        } else {
            out.push(c);
        }
    }
    (out, found)
}

/// A denial text as kept: escapes dropped, cut at `max` bytes, hidden characters shown.
fn denial_text(v: &Value, key: &str, max: usize) -> (Option<String>, bool) {
    let Some(raw) = s(v, key) else { return (None, false) };
    let plain = strip_ansi(raw);
    let (kept, _) = truncate(&plain, max);
    let (text, found) = shown_text(kept.trim());
    (Some(text).filter(|t| !t.is_empty()), found)
}

/// Auto mode's classifier-charges notice (`docs:auto-mode-classifier-billing`): "We're
/// changing auto mode to no longer charge for classifier requests in Claude Code. However,
/// this session isn't eligible." In stream-json it is a `system` warning; told apart by its
/// tag, or by its words while no tag is documented.
fn is_classifier_notice(text: &str, tag: Option<&str>) -> bool {
    if tag.is_some_and(|t| t.contains("classifier")) {
        return true;
    }
    let lower = text.to_lowercase();
    lower.contains("auto mode") && lower.contains("classifier request")
}

/// The level a `system/notification` priority shows as (DTS:6053-6063: `low` … `immediate`).
fn priority_level(priority: Option<&str>) -> &'static str {
    match priority {
        Some("high" | "immediate") => "warning",
        Some("medium") => "notice",
        _ => "info",
    }
}

impl StreamMapper {
    pub(super) fn system(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let sub = s(v, "subtype").unwrap_or("");
        match sub {
            "init" => self.init(v, ts, out),
            "status" => self.status(v, ts, out),
            "compact_boundary" => {
                let meta = v.get("compact_metadata").cloned().unwrap_or(Value::Null);
                if !self.compacting {
                    out.events.push(self.event(
                        ts,
                        EventKind::CompactionStarted,
                        json!({ "trigger": s(&meta, "trigger") }),
                    ));
                }
                self.compacting = false;
                self.context_tokens = None;
                out.events.push(self.event(
                    ts,
                    EventKind::CompactionFinished,
                    json!({ "trigger": s(&meta, "trigger"), "preTokens": meta.get("pre_tokens") }),
                ));
            }
            "permission_denied" => self.permission_denied(v, ts, out),
            "api_retry" => {
                out.events.push(self.event(
                    ts,
                    EventKind::Other("apiRetry".into()),
                    json!({
                        "attempt": v.get("attempt"),
                        "maxRetries": v.get("max_retries"),
                        "retryDelayMs": v.get("retry_delay_ms"),
                        "errorStatus": v.get("error_status"),
                        "error": s(v, "error"),
                    }),
                ));
            }
            "informational" => self.informational(v, ts, out),
            "notification" => self.notification(v, ts, out),
            "model_refusal_fallback" | "model_refusal_no_fallback" => self.refusal(v, sub, ts, out),
            "session_writes_lost" => {
                // The disk is full (or over quota): transcript lines are lost, so a later
                // resume misses part of the conversation.
                let code = short(v, "error_code", 32);
                let lost = v.get("lost").and_then(Value::as_array).map_or(0, Vec::len);
                let message = format!(
                    "Claude Code could not save part of this conversation{}: {lost} entr{} will be missing when it resumes. Free some disk space.",
                    code.as_deref().map(|c| format!(" ({c})")).unwrap_or_default(),
                    if lost == 1 { "y" } else { "ies" },
                );
                out.events.push(Event::new(
                    self.session.clone(),
                    ts,
                    EventKind::Warning,
                    EventSource::Stream,
                    json!({ "code": "sessionWritesLost", "errorCode": code, "lost": lost, "message": message }),
                ));
            }
            "commands_changed" => {
                out.events.push(self.event(
                    ts,
                    EventKind::Other("commandsChanged".into()),
                    json!({ "commands": commands(v.get("commands")) }),
                ));
            }
            "thinking_tokens" => {
                // The CLI's running estimate for the thinking block that streams now (also
                // when its text is omitted or redacted); main conversation only.
                let mut p = json!({ "estimatedTokens": u(v, "estimated_tokens") });
                if let Some(id) = &self.stream_message {
                    p["messageId"] = Value::String(id.clone());
                }
                if let Some(index) = self.open_thinking {
                    p["blockIndex"] = json!(index);
                    // The block's final `agentThinking` keeps the last one (assistant.rs).
                    if let Some(tokens) = v.get("estimated_tokens").and_then(Value::as_u64) {
                        self.thinking_estimate = Some(tokens);
                    }
                }
                out.events.push(self.event(ts, EventKind::AgentThinkingProgress, p));
            }
            "background_tasks_changed" => self.background_tasks(v, ts, out),
            "task_notification" => self.task_notification(v, ts, out),
            "task_started" => self.task_started(v, ts, out),
            "task_progress" => self.task_progress(v, ts, out),
            "task_updated" => self.task_updated(v, ts, out),
            "session_state_changed" => self.session_state(v, ts, out),
            "elicitation_complete" => self.elicitation_complete(v, ts, out),
            "hook_started" => self.hook_started(v, ts),
            "hook_response" => self.hook_response(v, ts, out),
            other => {
                let key = format!("system/{}", other.chars().take(64).collect::<String>());
                if !KNOWN_QUIET.contains(&key.as_str()) {
                    self.warn_once(&key, ts, out);
                }
            }
        }
    }

    /// `system/elicitation_complete {mcp_server_name, elicitation_id}` (sdk.d.ts:5706):
    /// the server confirmed a URL-mode elicitation. A stored `elicitationCompleted` (an
    /// answered card shows it as confirmed) and the signal that closes an open card.
    fn elicitation_complete(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let (Some(server), Some(id)) = (short(v, "mcp_server_name", 200), short(v, "elicitation_id", 200)) else {
            return;
        };
        out.events.push(self.event(
            ts,
            EventKind::Other("elicitationCompleted".into()),
            json!({ "mcpServerName": server, "elicitationId": id }),
        ));
        out.signals.push(Signal::ElicitationComplete { server, elicitation_id: id });
    }

    /// `system/status`: compaction (and its failure), an API request in flight
    /// (`requesting`, a transient that keeps the chat working), and the reported mode (a
    /// stored `permissionModeChanged` only when it changed).
    fn status(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let status = s(v, "status");
        let compacting = status == Some("compacting");
        let failed = s(v, "compact_result") == Some("failed");
        let cleared = v.get("status").is_some_and(Value::is_null);
        if compacting && !self.compacting {
            self.compacting = true;
            out.events.push(self.event(ts, EventKind::CompactionStarted, json!({})));
        } else if !compacting && ((self.compacting && cleared) || (failed && status.is_none())) {
            self.compacting = false;
            let mut p = json!({});
            if failed {
                p["failed"] = Value::Bool(true);
                p["error"] = json!(short(v, "compact_error", MAX_NOTICE_BYTES));
            } else {
                self.context_tokens = None;
            }
            out.events.push(self.event(ts, EventKind::CompactionFinished, p));
        }
        if status == Some("requesting") {
            out.signals.push(Signal::Activity);
            out.events.push(self.event(ts, EventKind::Requesting, json!({})));
        }
        if let Some(mode) = s(v, "permissionMode") {
            if self.reported_mode.as_deref() != Some(mode) {
                self.reported_mode = Some(mode.to_string());
                out.events.push(self.event(
                    ts,
                    EventKind::Other("permissionModeChanged".into()),
                    json!({ "permissionMode": mode }),
                ));
            }
            out.signals.push(Signal::PermissionMode(mode.to_string()));
        }
    }

    /// `system/permission_denied` (`tool_name`, `tool_use_id`, `agent_id`,
    /// `decision_reason_type`, `decision_reason`, `message`; TS:2297-2317): a call the CLI
    /// denied without asking (auto mode's classifier, a rule, the mode, a hook). Its own
    /// event kind (before: `other` `permissionDenied`, whose `reason` held the
    /// type); the texts are cut and their hidden characters shown, the type is a short code.
    fn permission_denied(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let (reason, hidden_reason) = denial_text(v, "decision_reason", MAX_DENIAL_BYTES);
        let (message, hidden_message) = denial_text(v, "message", MAX_DENIAL_BYTES);
        let id = s(v, "tool_use_id").filter(|id| !id.is_empty());
        let mut p = json!({
            "toolUseId": id,
            "toolName": short(v, "tool_name", 200),
            "reasonType": short(v, "decision_reason_type", 32),
            "reason": reason,
            "message": message,
        });
        if let Some(agent) = short(v, "agent_id", 64) {
            p["agentId"] = Value::String(agent);
        }
        if hidden_reason || hidden_message {
            p["hiddenCharacters"] = Value::Bool(true);
        }
        let mut e = self.event(ts, EventKind::PermissionDenied, p);
        e.item_id = id.map(|id| monolith_core::ItemId::new(id.to_string()));
        out.events.push(e);
    }

    /// `system/informational` (`content`, `level`, `tag`, `tool_use_id`,
    /// `prevent_continuation`). `settings_not_in_effect` also signals the session;
    /// auto mode's classifier-charges notice gets `code: "classifierCharges"`, so the chat
    /// shows it once.
    fn informational(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let text = s(v, "content").or_else(|| s(v, "message")).map(|t| clean_text(truncate(t, MAX_NOTICE_BYTES).0));
        let tag = short(v, "tag", 64);
        let mut p = json!({ "message": text, "level": s(v, "level"), "source": "informational" });
        if let Some(tag) = &tag {
            p["tag"] = Value::String(tag.clone());
        }
        if is_classifier_notice(text.as_deref().unwrap_or(""), tag.as_deref()) {
            p["code"] = Value::String("classifierCharges".into());
        }
        if let Some(id) = s(v, "tool_use_id") {
            p["toolUseId"] = Value::String(id.to_string());
        }
        if v.get("prevent_continuation").and_then(Value::as_bool) == Some(true) {
            p["preventContinuation"] = Value::Bool(true);
        }
        out.events.push(self.event(ts, EventKind::Notification, p));
        if tag.as_deref() == Some("settings_not_in_effect") {
            out.signals.push(Signal::SettingsNotInEffect(text.unwrap_or_default()));
        }
    }

    /// `system/notification` (`key`, `text`, `priority`, `color`, `timeout_ms`): the
    /// text, its priority as a level, and the key; the same text again under its key is not
    /// stored twice in one process.
    fn notification(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let text = s(v, "text")
            .or_else(|| s(v, "content"))
            .or_else(|| s(v, "message"))
            .map(|t| clean_text(truncate(t, MAX_NOTICE_BYTES).0))
            .filter(|t| !t.trim().is_empty());
        let Some(text) = text else { return };
        let key = short(v, "key", 200);
        if let Some(k) = &key {
            if self.notified.get(k) == Some(&text) {
                return;
            }
            if self.notified.len() < 256 || self.notified.contains_key(k) {
                self.notified.insert(k.clone(), text.clone());
            }
        }
        let priority = short(v, "priority", 16);
        let level = s(v, "level").map_or_else(
            || priority_level(priority.as_deref()),
            |l| match l {
                "warning" | "error" => "warning",
                "notice" | "suggestion" => "notice",
                _ => "info",
            },
        );
        let mut p =
            json!({ "message": text, "level": level, "source": "notification", "key": key, "priority": priority });
        if is_classifier_notice(&text, key.as_deref()) {
            p["code"] = Value::String("classifierCharges".into());
        }
        out.events.push(self.event(ts, EventKind::Notification, p));
    }

    /// `system/model_refusal_fallback` (the model refused; the CLI retried on a fallback
    /// model and withdrew the refused output) and `system/model_refusal_no_fallback`:
    /// a `modelRefusal` notice, and `messagesRetracted` for the withdrawn items.
    fn refusal(&mut self, v: &Value, sub: &str, ts: Timestamp, out: &mut Mapped) {
        let fallback = sub == "model_refusal_fallback";
        let message = s(v, "content").map(|t| clean_text(truncate(t, MAX_NOTICE_BYTES).0));
        let mut p = json!({
            "fallback": fallback,
            "originalModel": short(v, "original_model", 100),
            "message": message,
        });
        if fallback {
            p["fallbackModel"] = json!(short(v, "fallback_model", 100));
            p["scope"] = json!(short(v, "scope", 32));
        }
        // The refused prompt is the user message Monolith sent with that uuid (its item id).
        if let Some(refused) = short(v, "refused_user_message_uuid", 64) {
            p["refusedItemId"] = Value::String(refused);
        }
        out.events.push(self.event(ts, EventKind::Other("modelRefusal".into()), p));
        let retracted = self.retract(v.get("retracted_message_uuids"));
        self.retracted_event(ts, retracted, "refusalFallback", out);
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    /// A confirmed URL-mode elicitation is stored and signalled; a frame without its
    /// ids is dropped.
    #[test]
    fn elicitation_complete_is_stored_and_signalled() {
        let mut m = mapper();
        let v = json!({ "type": "system", "subtype": "elicitation_complete", "mcp_server_name": "tracker\u{7}",
            "elicitation_id": "e1", "uuid": "u", "session_id": "s" });
        let out = m.map(&v, Timestamp(1));
        assert_eq!(kinds(&out), vec![EventKind::Other("elicitationCompleted".into())]);
        assert_eq!(out.events[0].payload, json!({ "mcpServerName": "tracker", "elicitationId": "e1" }));
        assert!(matches!(&out.signals[..], [Signal::ElicitationComplete { server, elicitation_id }]
            if server == "tracker" && elicitation_id == "e1"));
        let bare = m.map(&json!({ "type": "system", "subtype": "elicitation_complete" }), Timestamp(2));
        assert!(bare.events.is_empty() && bare.signals.is_empty());
    }

    #[test]
    fn compaction_mode_reset_and_abandoned_tools() {
        let mut m = mapper();
        assert_eq!(
            kinds(&m.map(&json!({ "type": "system", "subtype": "status", "status": "compacting" }), Timestamp(1))),
            vec![EventKind::CompactionStarted]
        );
        assert_eq!(kinds(&m.map(&json!({ "type": "system", "subtype": "compact_boundary", "compact_metadata": { "trigger": "auto", "pre_tokens": 9 } }), Timestamp(2))), vec![EventKind::CompactionFinished]);
        assert!(
            m.map(&json!({ "type": "system", "subtype": "status", "status": null }), Timestamp(3)).events.is_empty()
        );
        let mode = m.map(
            &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": "acceptEdits" }),
            Timestamp(3),
        );
        assert_eq!(mode.signals, vec![Signal::PermissionMode("acceptEdits".into())]);
        let reset = m.map(
            &json!({ "type": "conversation_reset", "new_conversation_id": "1e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10" }),
            Timestamp(4),
        );
        assert_eq!(reset.events[0].payload["source"], "reset");
        m.map(&json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "a1", "name": "Agent", "input": {} }] } }), Timestamp(5));
        let gone = m.abandon(Timestamp(6), "processExited");
        let k: Vec<EventKind> = gone.iter().map(|e| e.kind.clone()).collect();
        assert_eq!(k, vec![EventKind::SubagentStopped, EventKind::ToolCallFailed]);
        assert!(m.abandon(Timestamp(7), "x").is_empty());
    }

    /// A compaction and `/clear` leave the context's figure unknown: the turn that did it gives
    /// none, the next response gives the new one. A failed compaction keeps it.
    #[test]
    fn a_compaction_and_a_reset_forget_the_contexts_figure() {
        let said = |id: &str| json!({ "type": "assistant", "message": { "id": id, "content": [], "usage": { "input_tokens": 100, "output_tokens": 10 } } });
        let end = |m: &mut StreamMapper, at: i64| {
            m.map(&json!({ "type": "result", "subtype": "success", "result": "x" }), Timestamp(at)).events[0]
                .payload
                .get("contextTokens")
                .cloned()
        };
        let mut m = mapper();
        m.map(&said("m1"), Timestamp(1));
        m.map(&json!({ "type": "system", "subtype": "status", "status": "compacting" }), Timestamp(2));
        m.map(
            &json!({ "type": "system", "subtype": "status", "status": null, "compact_result": "failed" }),
            Timestamp(3),
        );
        assert_eq!(end(&mut m, 4), Some(json!(110)), "a failed compaction");
        m.map(
            &json!({ "type": "system", "subtype": "compact_boundary", "compact_metadata": { "trigger": "manual" } }),
            Timestamp(5),
        );
        assert_eq!(end(&mut m, 6), None, "compacted");
        m.map(&said("m2"), Timestamp(7));
        assert_eq!(end(&mut m, 8), Some(json!(110)), "the next response");
        m.map(&json!({ "type": "conversation_reset", "new_conversation_id": "c2" }), Timestamp(9));
        assert_eq!(end(&mut m, 10), None, "cleared");
    }

    /// `system/notification {key, text, priority, color, timeout_ms}` (DTS:6053-6063).
    #[test]
    fn notifications_carry_their_text_priority_and_key() {
        let mut m = mapper();
        let frame = json!({ "type": "system", "subtype": "notification", "key": "update-available", "text": "Update available", "priority": "high", "color": "warning", "timeout_ms": 5000 });
        let n = m.map(&frame, Timestamp(1));
        assert_eq!(kinds(&n), vec![EventKind::Notification]);
        assert_eq!(
            n.events[0].payload,
            json!({ "message": "Update available", "level": "warning", "source": "notification", "key": "update-available", "priority": "high" })
        );
        assert!(m.map(&frame, Timestamp(2)).events.is_empty(), "the same text under its key once");
        let changed = m.map(&json!({ "type": "system", "subtype": "notification", "key": "update-available", "text": "Restart to update", "priority": "low" }), Timestamp(3));
        assert_eq!(changed.events[0].payload["level"], "info");
        assert!(
            m.map(&json!({ "type": "system", "subtype": "notification", "key": "k", "text": " " }), Timestamp(4))
                .events
                .is_empty()
        );
        // `system/informational {content, level, tag}`.
        let i = m.map(&json!({ "type": "system", "subtype": "informational", "content": "Hook said\u{202e} hi", "level": "notice", "tool_use_id": "t1" }), Timestamp(5));
        assert_eq!(
            i.events[0].payload,
            json!({ "message": "Hook said hi", "level": "notice", "source": "informational", "toolUseId": "t1" })
        );
        assert!(i.signals.is_empty());
    }

    /// `system/informational` with `tag: settings_not_in_effect`.
    #[test]
    fn settings_not_in_effect_signals_the_session() {
        let mut m = mapper();
        let out = m.map(&json!({ "type": "system", "subtype": "informational", "level": "warning", "tag": "settings_not_in_effect", "content": "Settings from --settings C:\\x\\settings.json were not applied: invalid" }), Timestamp(1));
        assert_eq!(out.events[0].payload["tag"], "settings_not_in_effect");
        assert_eq!(
            out.signals,
            vec![Signal::SettingsNotInEffect(
                "Settings from --settings C:\\x\\settings.json were not applied: invalid".into()
            )]
        );
    }

    /// `model_refusal_fallback {original_model, fallback_model, scope,
    /// retracted_message_uuids, refused_user_message_uuid, content}`, `model_refusal_no_fallback`
    /// and `session_writes_lost {error_code, lost, transcript_session_ids}`.
    #[test]
    fn refusal_fallbacks_and_lost_writes_are_mapped() {
        let mut m = mapper();
        m.map(&json!({ "type": "assistant", "uuid": "a-1", "message": { "id": "m1", "content": [{ "type": "text", "text": "I can't" }] } }), Timestamp(1));
        let f = m.map(&json!({
            "type": "system", "subtype": "model_refusal_fallback", "original_model": "claude-opus-5-5", "fallback_model": "claude-sonnet-5-5",
            "scope": "turn", "retracted_message_uuids": ["a-1"], "refused_user_message_uuid": "u-1", "content": "Opus 5.5 declined; Sonnet 5.5 answers instead."
        }), Timestamp(2));
        assert_eq!(
            kinds(&f),
            vec![EventKind::Other("modelRefusal".into()), EventKind::Other("messagesRetracted".into())]
        );
        assert_eq!(
            f.events[0].payload,
            json!({ "fallback": true, "originalModel": "claude-opus-5-5", "fallbackModel": "claude-sonnet-5-5", "scope": "turn",
                "refusedItemId": "u-1", "message": "Opus 5.5 declined; Sonnet 5.5 answers instead." })
        );
        assert_eq!(f.events[1].payload, json!({ "itemIds": ["m1:0"], "reason": "refusalFallback" }));
        let none = m.map(&json!({ "type": "system", "subtype": "model_refusal_no_fallback", "original_model": "claude-opus-5-5", "content": "The model declined." }), Timestamp(3));
        assert_eq!(kinds(&none), vec![EventKind::Other("modelRefusal".into())]);
        assert_eq!(none.events[0].payload["fallback"], false);
        let lost = m.map(&json!({ "type": "system", "subtype": "session_writes_lost", "error_code": "ENOSPC", "lost": [{}, {}], "transcript_session_ids": ["s"] }), Timestamp(4));
        assert_eq!(kinds(&lost), vec![EventKind::Warning]);
        assert_eq!(lost.events[0].payload["code"], "sessionWritesLost");
        assert_eq!(lost.events[0].payload["errorCode"], "ENOSPC");
        assert_eq!(lost.events[0].payload["lost"], 2);
        assert!(lost.events[0].payload["message"].as_str().unwrap().contains("2 entries"));
    }

    /// `system/permission_denied {tool_name, tool_use_id, agent_id?,
    /// decision_reason_type?, decision_reason?, message}` (TS:2297-2317).
    #[test]
    fn denials_without_a_card_get_their_own_event() {
        let mut m = mapper();
        let d = m.map(
            &json!({
                "type": "system", "subtype": "permission_denied", "tool_name": "Bash", "tool_use_id": "toolu_1",
                "decision_reason_type": "classifier", "decision_reason": "Deletes files outside the project",
                "message": "Permission to use Bash has been denied.", "uuid": "u", "session_id": "s"
            }),
            Timestamp(1),
        );
        assert_eq!(kinds(&d), vec![EventKind::PermissionDenied]);
        assert!(!d.events[0].kind.is_transient(), "stored: the row survives a reload");
        assert_eq!(d.events[0].item_id.as_ref().map(|i| i.as_str()), Some("toolu_1"));
        assert_eq!(
            d.events[0].payload,
            json!({ "toolUseId": "toolu_1", "toolName": "Bash", "reasonType": "classifier",
                "reason": "Deletes files outside the project", "message": "Permission to use Bash has been denied." })
        );
        // From a subagent, with the CLI's colours and a hidden character: escapes dropped,
        // the hidden character shown, the text capped.
        let long = "x".repeat(3000);
        let r = m.map(&json!({
            "type": "system", "subtype": "permission_denied", "tool_name": "Read", "tool_use_id": "toolu_2", "agent_id": "a1",
            "decision_reason_type": "rule", "decision_reason": "\u{1b}[31mRead(./.env)\u{1b}[0m is denied\u{202e} here",
            "message": long
        }), Timestamp(2));
        let p = &r.events[0].payload;
        assert_eq!(p["reasonType"], "rule");
        assert_eq!(p["agentId"], "a1");
        assert_eq!(p["reason"], "Read(./.env) is denied⟨U+202E⟩ here");
        assert_eq!(p["hiddenCharacters"], true);
        assert_eq!(p["message"].as_str().unwrap().len(), 1000);
        // Tolerant: a frame without the optional fields.
        let bare =
            m.map(&json!({ "type": "system", "subtype": "permission_denied", "tool_name": "Write" }), Timestamp(3));
        assert_eq!(
            bare.events[0].payload,
            json!({ "toolUseId": null, "toolName": "Write", "reasonType": null, "reason": null, "message": null })
        );
        assert!(bare.events[0].item_id.is_none());
    }

    /// Auto mode's classifier-charges notice, a `system` warning in
    /// stream-json (`docs:auto-mode-classifier-billing`).
    #[test]
    fn the_classifier_charges_notice_has_its_code() {
        let mut m = mapper();
        let text = "We're changing auto mode to no longer charge for classifier requests in Claude Code. However, this session isn't eligible.";
        let n = m.map(
            &json!({ "type": "system", "subtype": "informational", "level": "warning", "content": text }),
            Timestamp(1),
        );
        assert_eq!(kinds(&n), vec![EventKind::Notification]);
        assert_eq!(n.events[0].payload["code"], "classifierCharges");
        assert_eq!(n.events[0].payload["message"], text);
        let tagged = m.map(&json!({ "type": "system", "subtype": "informational", "level": "warning", "tag": "auto_mode_classifier_charges", "content": "Not eligible" }), Timestamp(2));
        assert_eq!(tagged.events[0].payload["code"], "classifierCharges");
        let other = m.map(
            &json!({ "type": "system", "subtype": "informational", "level": "warning", "content": "Hook said hi" }),
            Timestamp(3),
        );
        assert!(other.events[0].payload.get("code").is_none());
        assert_eq!(super::strip_ansi("a\u{1b}]0;title\u{7}b\u{1b}=c\u{1b}]8;;x\u{1b}\\d\u{1b}"), "abcd");
    }

    /// `system/status {status: "requesting" | "compacting" | null, compact_result,
    /// compact_error, permissionMode}`.
    #[test]
    fn requests_failed_compactions_and_mode_changes() {
        let mut m = mapper();
        let r = m.map(&json!({ "type": "system", "subtype": "status", "status": "requesting" }), Timestamp(1));
        assert_eq!(kinds(&r), vec![EventKind::Requesting]);
        assert!(r.events[0].kind.is_transient());
        assert_eq!(r.signals, vec![Signal::Activity], "a request keeps the chat working");
        m.map(&json!({ "type": "system", "subtype": "status", "status": "compacting" }), Timestamp(2));
        let failed = m.map(&json!({ "type": "system", "subtype": "status", "status": null, "compact_result": "failed", "compact_error": "Not enough messages" }), Timestamp(3));
        assert_eq!(kinds(&failed), vec![EventKind::CompactionFinished]);
        assert_eq!(failed.events[0].payload, json!({ "failed": true, "error": "Not enough messages" }));
        // The reported mode is stored when it changes; every report still signals.
        let a = m.map(
            &json!({ "type": "system", "subtype": "status", "status": null, "permissionMode": "plan" }),
            Timestamp(4),
        );
        assert_eq!(kinds(&a), vec![EventKind::Other("permissionModeChanged".into())]);
        let same = m.map(
            &json!({ "type": "system", "subtype": "status", "status": "requesting", "permissionMode": "plan" }),
            Timestamp(5),
        );
        assert_eq!(kinds(&same), vec![EventKind::Requesting]);
        assert!(same.signals.contains(&Signal::PermissionMode("plan".into())));
    }
}
