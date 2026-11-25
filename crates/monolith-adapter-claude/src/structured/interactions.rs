//! Cards: `can_use_tool` requests, `elicitation` requests and `Elicitation` hooks become
//! interactions, answered only from the user's click (hard constraints 4, 9 and 11);
//! refusals on expiry, a changed runtime folder or an internal error
//! (docs/design/chat-structured.md §3; ADR "Elicitation route", W3-07).
//!
//! An MCP elicitation comes on the chat's own stdin and stdout (the `elicitation` control
//! request) when no hook settled it: always where the structured plugin registers no
//! `Elicitation` hook (`AdapterConfig::elicitation_hook` off, or the managed policy's
//! `noHookRoute`), and otherwise whenever the bridge's hook did not answer. It is answered
//! `{action, content?}` on a click; expiry, a changed runtime folder and an internal error
//! decline it; `elicitation_complete` closes an open URL card without an answer.

use super::*;

/// How an open card is answered.
#[derive(Clone, Debug)]
pub(super) enum Route {
    /// A `can_use_tool` control request (the stdio permission host).
    Control { control_id: String, input: Value },
    /// An `elicitation` control request (W3-07), answered `{action, content?}` on stdin.
    Elicitation { control_id: String, server: String, elicitation_id: Option<String> },
    /// An `Elicitation` hook held by the bridge.
    Hook,
}

impl Route {
    /// The control request a card answers, if it came on the control protocol.
    pub(super) fn control_id(&self) -> Option<&str> {
        match self {
            Route::Control { control_id, .. } | Route::Elicitation { control_id, .. } => Some(control_id),
            Route::Hook => None,
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct Card {
    pub(super) pending: PendingInteraction,
    pub(super) route: Route,
    pub(super) generation: u64,
    pub(super) expires_at: Option<Timestamp>,
}

/// How often a card's traffic re-checks the generated runtime files (ADR 0003 T2).
const FILES_CHECK_MS: i64 = 2_000;

impl ChatShared {
    /// Re-checks the generated runtime files (rate-limited, or at once with `force`). On a
    /// change: every open card is denied, later requests are denied at once, a
    /// `runtimeFilesChanged` warning offers Stop (ADR 0003 T2).
    pub(super) async fn check_files(&self, proc: &Arc<Proc>, force: bool) -> bool {
        if proc.tampered.load(Ordering::Acquire) {
            return true;
        }
        let ts = now();
        {
            let mut at = lock(&proc.files_checked_at);
            if !force && ts.0 - at.0 < FILES_CHECK_MS {
                return false;
            }
            *at = ts;
        }
        let changed = proc.runtime_files.changed_files();
        if changed.is_empty() {
            return false;
        }
        proc.tampered.store(true, Ordering::Release);
        let names: Vec<String> = changed
            .iter()
            .map(|p| p.strip_prefix(&proc.runtime_files.runtime_dir).unwrap_or(p).display().to_string())
            .collect();
        tracing::warn!(session = %self.id, files = ?names, "generated runtime files changed; requests are denied");
        self.publish(vec![app_event(
            &self.id,
            EventKind::Warning,
            json!({
                "code": "runtimeFilesChanged",
                "files": names,
                "message": "Monolith's files for this chat were changed while it ran. Its requests are now denied; stop the chat to be safe.",
            }),
        )]);
        self.deny_all(proc, "runtimeFilesChanged", "Denied: Monolith's files for this session changed.").await;
        // In bypass almost nothing reaches a card: the job ends such a chat (ADR 0011).
        if proc.bypass.flag {
            self.end_bypass_chat(proc);
        }
        true
    }

    /// Denies every open card of `proc` (a refusal, never an approval) and closes them.
    pub(super) async fn deny_all(&self, proc: &Arc<Proc>, reason: &str, message: &str) {
        let cards: Vec<(RequestId, Card)> = {
            let mut st = lock(&self.state);
            let ids: Vec<RequestId> =
                st.pending.iter().filter(|(_, c)| c.generation == proc.generation).map(|(k, _)| k.clone()).collect();
            ids.into_iter().filter_map(|k| st.pending.remove(&k).map(|c| (k, c))).collect()
        };
        let mut out = Vec::new();
        for (id, card) in cards {
            self.refuse_card(proc, &card, message).await;
            out.push(app_event(&self.id, EventKind::InteractionClosed, json!({ "requestId": id, "reason": reason })));
        }
        let mut st = lock(&self.state);
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }

    /// The refusal of one card: a deny for a permission request, a decline for an
    /// `elicitation` request, a cancel for an elicitation hook.
    pub(super) async fn refuse_card(&self, proc: &Arc<Proc>, card: &Card, message: &str) {
        match &card.route {
            Route::Elicitation { control_id, .. } => {
                let decline = stream::control_success(control_id, json!({ "action": "decline" }));
                if let Err(e) = self.write(proc, &decline).await {
                    tracing::debug!(error = %e, "declining an elicitation failed (the process is gone)");
                }
            }
            Route::Control { control_id, .. } => {
                let mut deny = json!({ "behavior": "deny", "message": message, "interrupt": false });
                if let Some(id) = card.pending.request.payload.get("toolUseId").filter(|v| v.is_string()) {
                    deny["toolUseID"] = id.clone();
                }
                if let Err(e) = self.write(proc, &stream::control_success(control_id, deny)).await {
                    tracing::debug!(error = %e, "denying a card failed (the process is gone)");
                }
            }
            Route::Hook => {
                let body = json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } });
                let _ = self
                    .adapter
                    .hub()
                    .map(|h| h.answer(&card.pending.request.id, monolith_bridge::DecisionResponse::Body(body)));
            }
        }
    }

    /// A `can_use_tool` request becomes a card (spec §3); one that cannot be shown in full
    /// is denied.
    pub(super) async fn on_permission(&self, proc: &Arc<Proc>, control_id: &str, req: &Value) {
        let ts = now();
        let tool_use_id = req.get("tool_use_id").filter(|v| v.is_string()).cloned().unwrap_or(Value::Null);
        let deny = |msg: &str| {
            let mut d = json!({ "behavior": "deny", "message": msg, "interrupt": false });
            if !tool_use_id.is_null() {
                d["toolUseID"] = tool_use_id.clone();
            }
            stream::control_success(control_id, d)
        };
        if self.check_files(proc, true).await || lock(&self.state).faulted {
            let _ = self.write(proc, &deny("Denied: this Monolith session can no longer take decisions.")).await;
            return;
        }
        let tool = req.get("tool_name").and_then(Value::as_str).unwrap_or("");
        let input = req.get("input").cloned().unwrap_or_else(|| json!({}));
        let body = json!({
            "hook_event_name": "PermissionRequest",
            "tool_name": tool,
            "tool_input": input,
            "permission_suggestions": req.get("permission_suggestions").cloned().unwrap_or_else(|| json!([])),
            "mcp_server": req.get("mcp_server").cloned().unwrap_or(Value::Null),
        });
        // Unique across app runs: the store keeps cards by id.
        let request = RequestId::new(format!("card-{}", uuid::Uuid::new_v4()));
        let timeout = i64::try_from(self.options.chat_decision_timeout.as_millis()).unwrap_or(i64::MAX);
        let expires_at = Some(Timestamp(ts.0.saturating_add(timeout)));
        let version = lock(&self.cli_version).clone();
        let ctx = DecisionContext {
            map: MapContext { session: &self.id, ts, cli_version: Some(&version) },
            request: &request,
            expires_at,
            managed_rules_only: self.rules_only(),
            bypass_available: self.bypass_live(proc),
            // The user picks where an "allow" rule is saved (docs/design/chat-structured.md §3).
            choose_scope: true,
            question_free_text: true,
        };
        let Some(mut pending) = mapper::map_decision("PermissionRequest", &body, &ctx) else {
            let _ = self.write(proc, &deny("Denied: the request could not be shown in full.")).await;
            self.publish(vec![warning(
                &self.id,
                "decisionDenied",
                "A request could not be shown in full; it was denied.",
            )]);
            return;
        };
        let flag = |a: &str, b: &str| req.get(a).or_else(|| req.get(b)).and_then(Value::as_bool).unwrap_or(false);
        let suppress_always = flag("suppressAlwaysAllowRule", "suppress_always_allow_rule");
        if suppress_always {
            pending.request.options.retain(|o| o.kind != OptionKind::AllowAlways);
        }
        let fields = card_fields(req, &input);
        // The card is the interaction surface (protocol.md §1.7): no "for this chat" or
        // "always" option on a permission, so nothing answers the next one for the user.
        if fields.get("requiresUserInteraction") == Some(&Value::Bool(true))
            && pending.request.kind == InteractionKind::Permission
        {
            pending.request.options.retain(|o| !matches!(o.kind, OptionKind::AllowSession | OptionKind::AllowAlways));
        }
        if let Some(p) = pending.request.payload.as_object_mut() {
            p.extend(fields);
        }
        let opened = pending.opened_event(&MapContext { session: &self.id, ts, cli_version: Some(&version) });
        let mut out = vec![opened];
        let mut st = lock(&self.state);
        st.pending.insert(
            request,
            Card {
                pending,
                route: Route::Control { control_id: control_id.to_string(), input },
                generation: proc.generation,
                expires_at,
            },
        );
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }

    /// An `elicitation` control request (W3-07) becomes a card answered only on a click; one
    /// that cannot be shown in full is declined. The CLI sends it when no Elicitation hook
    /// settled the MCP server's request (protocol.md §1.5).
    pub(super) async fn on_elicitation(&self, proc: &Arc<Proc>, control_id: &str, req: &Value) {
        let decline = |why: &str| {
            tracing::debug!(session = %self.id, why, "elicitation declined");
            stream::control_success(control_id, json!({ "action": "decline" }))
        };
        if self.check_files(proc, true).await || lock(&self.state).faulted {
            let _ = self.write(proc, &decline("this chat can no longer take decisions")).await;
            return;
        }
        let Some(body) = elicitation_body(req) else {
            let _ = self.write(proc, &decline("the request cannot be shown in full")).await;
            self.publish(vec![warning(
                &self.id,
                "elicitationDeclined",
                "An MCP server's request could not be shown in full; it was declined.",
            )]);
            return;
        };
        let ts = now();
        let request = RequestId::new(format!("card-{}", uuid::Uuid::new_v4()));
        let timeout = i64::try_from(self.options.chat_decision_timeout.as_millis()).unwrap_or(i64::MAX);
        let expires_at = Some(Timestamp(ts.0.saturating_add(timeout)));
        let version = lock(&self.cli_version).clone();
        let ctx = DecisionContext {
            map: MapContext { session: &self.id, ts, cli_version: Some(&version) },
            request: &request,
            expires_at,
            managed_rules_only: self.rules_only(),
            bypass_available: self.bypass_live(proc),
            choose_scope: false,
            question_free_text: false,
        };
        let Some(mut pending) = mapper::map_decision("Elicitation", &body, &ctx) else {
            let _ = self.write(proc, &decline("the request cannot be shown")).await;
            return;
        };
        if let Some(p) = pending.request.payload.as_object_mut() {
            p.extend(elicitation_fields(req, &body));
        }
        let server = body.get("mcp_server_name").and_then(Value::as_str).unwrap_or("").to_string();
        let elicitation_id = body.get("elicitation_id").and_then(Value::as_str).map(str::to_string);
        let mut out = vec![pending.opened_event(&ctx.map)];
        let mut st = lock(&self.state);
        st.pending.insert(
            request,
            Card {
                pending,
                route: Route::Elicitation { control_id: control_id.to_string(), server, elicitation_id },
                generation: proc.generation,
                expires_at,
            },
        );
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }

    /// `system/elicitation_complete`: the MCP server confirmed a URL-mode elicitation. An open
    /// card for it closes (`completed`) without an answer: the user finished in the browser,
    /// and no app-chosen action goes back (hard constraint 4).
    // shape: whether the CLI settles its open request on completion (the TS SDK lets a handler
    // send no response, sdk.mjs `suppressControlResponse`) is a V2 item (Q17).
    pub(super) fn on_elicitation_complete(
        &self,
        proc: &Proc,
        server: &str,
        elicitation_id: &str,
        out: &mut Vec<Event>,
    ) {
        let mut st = lock(&self.state);
        let ids: Vec<RequestId> = st
            .pending
            .iter()
            .filter(|(_, c)| {
                c.generation == proc.generation
                    && matches!(&c.route, Route::Elicitation { server: s, elicitation_id: Some(e), .. }
                        if s == server && e == elicitation_id)
            })
            .map(|(k, _)| k.clone())
            .collect();
        for id in ids {
            st.pending.remove(&id);
            out.push(app_event(
                &self.id,
                EventKind::InteractionClosed,
                json!({ "requestId": id, "reason": "completed" }),
            ));
        }
        self.refresh(&mut st, out);
    }

    pub(super) async fn on_bridge(&self, proc: &Arc<Proc>, msg: BridgeMessage) {
        match msg {
            // Without the hook route (W3-07) nothing on the bridge becomes a card.
            BridgeMessage::Decision { request, event, .. } if event == "Elicitation" && !proc.hook_route => {
                tracing::warn!(session = %self.id, "an Elicitation hook call for a chat that registered none; cancelled");
                if let Some(h) = self.adapter.hub() {
                    let body = json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } });
                    let _ = h.answer(&request, monolith_bridge::DecisionResponse::Body(body));
                }
            }
            BridgeMessage::Decision { request, event, body, .. } if event == "Elicitation" => {
                let hub = self.adapter.hub().cloned();
                if self.check_files(proc, true).await || lock(&self.state).faulted {
                    if let Some(h) = hub {
                        let body =
                            json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } });
                        let _ = h.answer(&request, monolith_bridge::DecisionResponse::Body(body));
                    }
                    return;
                }
                let ts = now();
                let timeout = i64::try_from(self.adapter.config().hook_hold.as_millis()).unwrap_or(i64::MAX);
                let expires_at = Some(Timestamp(ts.0.saturating_add(timeout)));
                let version = lock(&self.cli_version).clone();
                let ctx = DecisionContext {
                    map: MapContext { session: &self.id, ts, cli_version: Some(&version) },
                    request: &request,
                    expires_at,
                    managed_rules_only: self.rules_only(),
                    bypass_available: self.bypass_live(proc),
                    choose_scope: false,
                    question_free_text: false,
                };
                match mapper::map_decision("Elicitation", &body, &ctx) {
                    Some(pending) => {
                        let mut out = vec![pending.opened_event(&ctx.map)];
                        let mut st = lock(&self.state);
                        st.pending.insert(
                            request,
                            Card { pending, route: Route::Hook, generation: proc.generation, expires_at },
                        );
                        self.refresh(&mut st, &mut out);
                        drop(st);
                        self.publish(out);
                    }
                    None => {
                        if let Some(h) = hub {
                            let body =
                                json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } });
                            let _ = h.answer(&request, monolith_bridge::DecisionResponse::Body(body));
                        }
                    }
                }
            }
            BridgeMessage::Decision { request, .. } => {
                // No other decision hook is registered for chats; never answered here.
                if let Some(h) = self.adapter.hub() {
                    let _ = h.answer(&request, monolith_bridge::DecisionResponse::HandBack);
                }
            }
            BridgeMessage::DecisionClosed { request, .. } => {
                let mut out = Vec::new();
                let mut st = lock(&self.state);
                if st.pending.remove(&request).is_some() {
                    out.push(app_event(
                        &self.id,
                        EventKind::InteractionClosed,
                        json!({ "requestId": request, "reason": "closed" }),
                    ));
                }
                self.refresh(&mut st, &mut out);
                drop(st);
                self.publish(out);
            }
            // The stream carries the rest; hook observations are not mapped for chats.
            _ => {}
        }
    }
}

impl ChatSession {
    /// The user's answer on a card: a `control_response` for a permission, question or
    /// plan card, the hook response for an elicitation. `optionId: null` denies (spec §4).
    /// Every "no open interaction" path is `notOpen`; a card whose process is gone, or
    /// whose answer could not be written, closes with `sessionEnded` (BT-16).
    pub(super) async fn answer_card(&self, id: RequestId, answer: InteractionAnswer) -> monolith_core::Result<()> {
        let card = lock(&self.shared.state)
            .pending
            .get(&id)
            .cloned()
            .ok_or_else(|| not_open(format!("no open interaction {id}")))?;
        let proc = self.shared.current().filter(|p| p.generation == card.generation && !*p.exited.borrow());
        let Some(proc) = proc else {
            // The exit cleanup has not closed it yet: closed here, once.
            let mut out = Vec::new();
            let mut st = lock(&self.shared.state);
            if st.pending.remove(&id).is_some() {
                out.push(app_event(
                    &self.id,
                    EventKind::InteractionClosed,
                    json!({ "requestId": id, "reason": "sessionEnded" }),
                ));
            }
            self.shared.refresh(&mut st, &mut out);
            drop(st);
            self.shared.publish(out);
            return Err(not_open("the request is no longer open: the chat's process ended"));
        };
        if self.shared.check_files(&proc, true).await {
            return Err(policy("runtimeFilesChanged", "this chat's files changed; its requests are denied"));
        }
        if lock(&self.shared.state).faulted {
            return Err(policy("internalError", "this chat hit an internal error"));
        }
        if answer.interrupt && !matches!(card.route, Route::Control { .. }) {
            return Err(policy("invalidAnswer", "Deny and stop is only for Claude Code's own requests"));
        }
        let result = match &card.route {
            Route::Control { control_id, input } => {
                let decision = structured_decision(&card.pending, &answer, input)?;
                // Claimed before the write so a second click cannot answer twice.
                if lock(&self.shared.state).pending.remove(&id).is_none() {
                    return Err(not_open(format!("no open interaction {id}")));
                }
                // An approved call runs from now: its duration starts at the answer (P28).
                if decision["behavior"] == "allow"
                    && let Some(tool) = decision["toolUseID"].as_str()
                {
                    lock(&self.shared.mapper).restart_tool_clock(tool, now());
                }
                self.shared
                    .write(&proc, &stream::control_success(control_id, decision))
                    .await
                    .map_err(|_| not_open("the answer could not be sent: the chat's process ended"))
            }
            Route::Elicitation { control_id, .. } => {
                let response = elicitation_response(&card.pending, &answer)?;
                if lock(&self.shared.state).pending.remove(&id).is_none() {
                    return Err(not_open(format!("no open interaction {id}")));
                }
                self.shared
                    .write(&proc, &stream::control_success(control_id, response))
                    .await
                    .map_err(|_| not_open("the answer could not be sent: the chat's process ended"))
            }
            Route::Hook => {
                let body = if answer.is_hand_back() {
                    json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } })
                } else {
                    mapper::answer_body(&card.pending, &answer)
                        .map_err(invalid)?
                        .ok_or_else(|| invalid("no decision"))?
                };
                let problems = mapper::check_response_body(&body);
                if !problems.is_empty() {
                    return Err(policy("invalidAnswer", problems.join("; ")));
                }
                if lock(&self.shared.state).pending.remove(&id).is_none() {
                    return Err(not_open(format!("no open interaction {id}")));
                }
                let hub = self.shared.adapter.hub().cloned().ok_or_else(|| policy("bridgeUnavailable", "no bridge"))?;
                hub.answer(&id, monolith_bridge::DecisionResponse::Body(body))
                    .map_err(|e| not_open(format!("the request is no longer open: {e}")))
            }
        };
        let mut out = Vec::new();
        match &result {
            Ok(()) => out.push(app_event(
                &self.id,
                EventKind::InteractionAnswered,
                json!({ "requestId": id, "optionId": answer.option_id, "handedBack": false, "denied": answer.is_hand_back() }),
            )),
            Err(_) => {
                // A failed write means the process ended (BT-16, not `expired`); an
                // elicitation the bridge no longer holds was closed there.
                let reason = match card.route {
                    Route::Control { .. } | Route::Elicitation { .. } => "sessionEnded",
                    Route::Hook => "closed",
                };
                out.push(app_event(&self.id, EventKind::InteractionClosed, json!({ "requestId": id, "reason": reason })));
            }
        }
        let mut st = lock(&self.shared.state);
        st.last_activity = now();
        if result.is_ok() {
            self.shared.answered(&mut st, &card.pending, &answer, &mut out);
        }
        self.shared.refresh(&mut st, &mut out);
        drop(st);
        self.shared.publish(out);
        result
    }
}

impl ChatShared {
    /// What a written answer changes in the chat: "Deny and stop" ends the turn as an
    /// interrupt does (its `turnFailed` says `interrupted`), and an `addDirectories` option
    /// adds its folders to the chat's Folders list, passed as `--add-dir` from the next
    /// launch on (a `foldersChanged` event; the user's click is the only way in).
    fn answered(
        &self,
        st: &mut ChatState,
        pending: &PendingInteraction,
        answer: &InteractionAnswer,
        out: &mut Vec<Event>,
    ) {
        if answer.interrupt {
            st.interrupt_sent = true;
        }
        let added = added_folders(pending, answer);
        if !added.is_empty() {
            let folders = merge_folders(&st.add_dirs, &added);
            if folders != st.add_dirs {
                st.add_dirs.clone_from(&folders);
                out.push(folders_changed(&self.id, &folders));
            }
        }
    }
}

/// The folders an answer adds: the `directories` of the chosen option's `addDirectories`
/// suggestion (any destination; the CLI applies the destination itself).
pub(super) fn added_folders(pending: &PendingInteraction, answer: &InteractionAnswer) -> Vec<String> {
    let Some(id) = answer.option_id.as_deref() else { return Vec::new() };
    let Some(detail) = pending.request.options.iter().find(|o| o.id == id).and_then(|o| o.detail.as_deref()) else {
        return Vec::new();
    };
    let Ok(sugg) = serde_json::from_str::<Value>(detail) else { return Vec::new() };
    if sugg.get("type").and_then(Value::as_str) != Some("addDirectories") {
        return Vec::new();
    }
    sugg.get("directories")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

/// Caps (bytes, cut at a character boundary) of the CLI's strings copied into a card.
const CAP_TITLE: usize = 300;
const CAP_TEXT: usize = 2000;
const CAP_PATH: usize = 4096;
const CAP_RULE: usize = 1000;
const CAP_SOURCE: usize = 200;
const CAP_ID: usize = 200;

/// Removes ANSI escape sequences (`decision_reason` may carry them, protocol.md §1.7):
/// CSI (`ESC [ ... final`), OSC (`ESC ] ... BEL` or `ESC \`) and two-character escapes.
fn strip_ansi(s: &str) -> String {
    if !s.contains('\u{1b}') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('[') => {
                for c in chars.by_ref() {
                    if ('\u{40}'..='\u{7e}').contains(&c) {
                        break;
                    }
                }
            }
            Some(']') => {
                while let Some(c) = chars.next() {
                    if c == '\u{7}' || (c == '\u{1b}' && chars.next_if_eq(&'\\').is_some()) {
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// A string of the CLI's, cleaned (ANSI, controls) and capped for a card.
fn text(v: Option<&Value>, max: usize) -> Option<Value> {
    let s = v?.as_str()?;
    let cleaned = stream::clean_text(&strip_ansi(s));
    Some(Value::String(stream::truncate(cleaned.trim(), max).0.to_string()))
}

/// The card payload fields a `can_use_tool` request adds (spec §3, protocol.md §1.7): the
/// CLI's own wording and reason, cleaned and capped; the tool name and the full input stay
/// the card's primary content (mapper). `defaultToNo` also holds for an input with hidden
/// characters (BT-06).
pub(super) fn card_fields(req: &Value, input: &Value) -> serde_json::Map<String, Value> {
    let mut p = serde_json::Map::new();
    let flag = |a: &str, b: &str| req.get(a).or_else(|| req.get(b)).and_then(Value::as_bool);
    p.insert("route".into(), json!("canUseTool"));
    for (key, out, max) in [
        ("tool_use_id", "toolUseId", CAP_ID),
        ("blocked_path", "blockedPath", CAP_PATH),
        ("decision_reason", "decisionReason", CAP_TEXT),
        ("decision_reason_type", "decisionReasonType", CAP_SOURCE),
        ("title", "displayTitle", CAP_TITLE),
        ("display_name", "displayName", CAP_TITLE),
        ("description", "description", CAP_TEXT),
        ("agent_id", "agentId", CAP_ID),
        ("parent_tool_use_id", "parentToolUseId", CAP_ID),
    ] {
        if let Some(v) = text(req.get(key), max) {
            p.insert(out.into(), v);
        }
    }
    if let Some(rule) = req.get("matched_ask_rule").filter(|v| v.is_object()) {
        let mut m = serde_json::Map::new();
        for (key, out, max) in [
            ("source", "source", CAP_SOURCE),
            ("tool_name", "toolName", CAP_RULE),
            ("rule_content", "ruleContent", CAP_RULE),
        ] {
            if let Some(v) = text(rule.get(key), max) {
                m.insert(out.into(), v);
            }
        }
        p.insert("matchedAskRule".into(), Value::Object(m));
    }
    if let Some(server) = req.get("mcp_server").filter(|v| v.is_object()) {
        let mut m = serde_json::Map::new();
        for (key, max) in [("name", CAP_SOURCE), ("source", CAP_SOURCE)] {
            if let Some(v) = text(server.get(key), max) {
                m.insert(key.into(), v);
            }
        }
        p.insert("mcpServer".into(), Value::Object(m));
    }
    if let Some(b) = req.get("classifier_approvable").and_then(Value::as_bool) {
        p.insert("classifierApprovable".into(), json!(b));
    }
    p.insert(
        "requiresUserInteraction".into(),
        json!(flag("requiresUserInteraction", "requires_user_interaction").unwrap_or(false)),
    );
    let hidden = stream::has_hidden(input);
    if hidden {
        p.insert("hiddenCharacters".into(), json!(true));
    }
    p.insert("defaultToNo".into(), json!(flag("defaultToNo", "default_to_no").unwrap_or(false) || hidden));
    p.insert("deniedWhenUnanswered".into(), json!(true));
    p
}

/// Caps of an `elicitation` request (W3-07): its message, the form's schema (serialized),
/// its properties, the URL.
const CAP_MESSAGE: usize = 4000;
const CAP_SCHEMA: usize = 64 << 10;
const MAX_PROPERTIES: usize = 100;
const CAP_URL: usize = 2048;
/// Caps of an accepted form's `content`: one text value, one list, the whole answer.
const CAP_VALUE: usize = 10_000;
const MAX_LIST: usize = 100;
const CAP_CONTENT: usize = 64 << 10;

/// An `http(s)` address with no space or control character, at most [`CAP_URL`] bytes; the
/// card opens it only through the link dialog after the user's click.
fn web_url(url: &str) -> Option<&str> {
    let lower = url.get(..8).unwrap_or(url).to_ascii_lowercase();
    let web = lower.starts_with("https://") || lower.starts_with("http://");
    (web && url.len() <= CAP_URL && !url.chars().any(|c| c.is_whitespace() || c.is_control())).then_some(url)
}

/// The body of an `elicitation` request for the card mapper (the hook's fields): the
/// message cleaned and capped, the URL only when it is a web address, the schema only when
/// it fits. `None` for a request that cannot be shown in full (no server, a schema too
/// large or with too many properties).
// shape: sdk.d.ts:4217-4243 (`SDKControlElicitationRequest`); V2 Q17 confirms the CLI sends it.
pub(super) fn elicitation_body(req: &Value) -> Option<Value> {
    let server = text(req.get("mcp_server_name"), CAP_SOURCE)?.as_str().filter(|s| !s.is_empty())?.to_string();
    let mode = if req.get("mode").and_then(Value::as_str) == Some("url") { "url" } else { "form" };
    let mut body = json!({ "mcp_server_name": server, "mode": mode });
    if let Some(m) = text(req.get("message"), CAP_MESSAGE) {
        body["message"] = m;
    }
    if let Some(id) = text(req.get("elicitation_id"), CAP_ID) {
        body["elicitation_id"] = id;
    }
    if mode == "url" {
        if let Some(url) = req.get("url").and_then(Value::as_str).and_then(web_url) {
            body["url"] = json!(url);
        }
    } else if let Some(schema) = req.get("requested_schema").filter(|v| v.is_object()) {
        let size = serde_json::to_vec(schema).map(|b| b.len()).unwrap_or(usize::MAX);
        let props = schema.get("properties").and_then(Value::as_object).map_or(0, serde_json::Map::len);
        if size > CAP_SCHEMA || props > MAX_PROPERTIES {
            return None;
        }
        body["requested_schema"] = schema.clone();
    }
    Some(body)
}

/// The card payload fields an `elicitation` request adds: the route, the server's
/// permission-display copy (`title`, `display_name`, `description`, cleaned and capped), the
/// form's field order (`property_order`, only the schema's own names), whether its URL was
/// refused, and hidden characters in what the card shows.
pub(super) fn elicitation_fields(req: &Value, body: &Value) -> serde_json::Map<String, Value> {
    let mut p = serde_json::Map::new();
    p.insert("route".into(), json!("elicitation"));
    for (key, out, max) in [
        ("title", "displayTitle", CAP_TITLE),
        ("display_name", "displayName", CAP_TITLE),
        ("description", "description", CAP_TEXT),
    ] {
        if let Some(v) = text(req.get(key), max).filter(|v| v.as_str().is_some_and(|s| !s.is_empty())) {
            p.insert(out.into(), v);
        }
    }
    let props = body.get("requested_schema").and_then(|s| s.get("properties")).and_then(Value::as_object);
    if let Some(props) = props {
        let order: Vec<Value> = req
            .get("property_order")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|k| props.contains_key(*k))
            .take(MAX_PROPERTIES)
            .map(|k| json!(k))
            .collect();
        if !order.is_empty() {
            p.insert("propertyOrder".into(), Value::Array(order));
        }
    }
    if body.get("mode").and_then(Value::as_str) == Some("url") && body.get("url").is_none() {
        p.insert("urlRefused".into(), json!(true));
    }
    // What the server sent, its terminal colours aside (they are dropped, not shown).
    let message = req.get("message").and_then(Value::as_str).map(strip_ansi);
    let raw = json!([message, req.get("url"), body.get("requested_schema")]);
    if stream::has_hidden(&raw) {
        p.insert("hiddenCharacters".into(), json!(true));
    }
    p.insert("declinedWhenUnanswered".into(), json!(true));
    p
}

/// The `content` of an accepted form (MCP's flat schema): strings of at most [`CAP_VALUE`]
/// bytes, numbers, booleans, lists of at most [`MAX_LIST`] strings; at most [`CAP_CONTENT`]
/// bytes in all.
fn check_content(content: &serde_json::Map<String, Value>) -> Result<(), CoreError> {
    for (k, v) in content {
        let ok = match v {
            Value::String(s) => s.len() <= CAP_VALUE,
            Value::Number(_) | Value::Bool(_) => true,
            Value::Array(a) => {
                a.len() <= MAX_LIST && a.iter().all(|x| x.as_str().is_some_and(|s| s.len() <= CAP_VALUE))
            }
            _ => false,
        };
        if !ok {
            return Err(policy("invalidAnswer", format!("{k:?} is not a value the form takes")));
        }
    }
    let size = serde_json::to_vec(content).map(|b| b.len()).unwrap_or(usize::MAX);
    if size > CAP_CONTENT {
        return Err(policy("invalidAnswer", "the answer is too large"));
    }
    Ok(())
}

/// The `{action, content?}` for the user's answer on an `elicitation` card: the card's
/// option (Submit with the form's values, Open in browser, Decline, Cancel); `optionId: null`
/// cancels, as on the hook route. Only the schema's own fields go back.
fn elicitation_response(pending: &PendingInteraction, answer: &InteractionAnswer) -> Result<Value, CoreError> {
    let body = if answer.is_hand_back() {
        json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } })
    } else {
        mapper::answer_body(pending, answer).map_err(invalid)?.ok_or_else(|| invalid("no decision"))?
    };
    let problems = mapper::check_response_body(&body);
    if !problems.is_empty() {
        return Err(policy("invalidAnswer", problems.join("; ")));
    }
    let out = &body["hookSpecificOutput"];
    let action = out.get("action").and_then(Value::as_str).unwrap_or("cancel");
    let mut response = json!({ "action": action });
    if action == "accept"
        && let Some(content) = out.get("content").and_then(Value::as_object)
    {
        check_content(content)?;
        response["content"] = Value::Object(content.clone());
    }
    Ok(response)
}

/// `notOpen`: the card is not open any more (answered, closed, or its process ended).
fn not_open(message: impl std::fmt::Display) -> CoreError {
    policy("notOpen", message)
}

/// The control-protocol decision for the user's answer on a card (spec §3): the mapper's
/// hook decision, or a deny for `optionId: null`; an allow always carries `updatedInput`
/// (the original input unless the answer changes it). Like the TS SDK's, every answer names
/// its call (`toolUseID`) and says how the user decided (`decisionClassification`:
/// `user_reject` for a deny, `user_permanent` for an allow that saves a rule outside the
/// session, else `user_temporary`; P24).
fn structured_decision(
    pending: &PendingInteraction,
    answer: &InteractionAnswer,
    input: &Value,
) -> Result<Value, CoreError> {
    let body = if answer.is_hand_back() {
        let message = answer
            .message
            .as_deref()
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .unwrap_or("Denied by the user in Monolith.");
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "deny", "message": message, "interrupt": false } } })
    } else {
        mapper::answer_body(pending, answer).map_err(invalid)?.ok_or_else(|| invalid("no decision"))?
    };
    let problems = mapper::check_response_body(&body);
    if !problems.is_empty() {
        return Err(policy("invalidAnswer", problems.join("; ")));
    }
    let mut decision = body["hookSpecificOutput"]["decision"].clone();
    let allow = decision.get("behavior").and_then(Value::as_str) == Some("allow");
    if answer.interrupt {
        // "Deny and stop": the deny also ends the turn (protocol.md §1.7). Set after the
        // body check, which keeps every hook answer at `interrupt: false`.
        if decision.get("behavior").and_then(Value::as_str) != Some("deny") {
            return Err(policy("invalidAnswer", "Deny and stop goes only with a deny"));
        }
        decision["interrupt"] = Value::Bool(true);
    }
    if allow && decision.get("updatedInput").is_none() {
        decision["updatedInput"] = input.clone();
    }
    if let Some(id) = pending.request.payload.get("toolUseId").filter(|v| v.is_string()) {
        decision["toolUseID"] = id.clone();
    }
    let saved = decision
        .get("updatedPermissions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .any(|u| u.get("destination").and_then(Value::as_str).is_some_and(|d| d != "session"));
    decision["decisionClassification"] = json!(match (allow, saved) {
        (false, _) => "user_reject",
        (true, true) => "user_permanent",
        (true, false) => "user_temporary",
    });
    Ok(decision)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::super::*;
    use super::*;

    #[test]
    fn hand_back_on_a_structured_card_denies_and_allows_carry_the_input() {
        let sid = SessionId::new("s1");
        let rid = RequestId::new("r1");
        let ctx = DecisionContext {
            map: MapContext { session: &sid, ts: Timestamp(1), cli_version: None },
            request: &rid,
            expires_at: None,
            managed_rules_only: false,
            bypass_available: false,
            choose_scope: true,
            question_free_text: true,
        };
        let input = json!({ "command": "ls" });
        let p = mapper::map_decision("PermissionRequest", &json!({ "tool_name": "Bash", "tool_input": input }), &ctx)
            .unwrap();
        let deny = structured_decision(&p, &InteractionAnswer::hand_back(), &input).unwrap();
        assert_eq!(deny["behavior"], "deny");
        assert_eq!(deny["decisionClassification"], "user_reject");
        let allow = structured_decision(
            &p,
            &InteractionAnswer {
                option_id: Some("allow-once".into()),
                form_values: None,
                message: None,
                destination: None,
                interrupt: false,
            },
            &input,
        )
        .unwrap();
        assert_eq!(
            allow,
            json!({ "behavior": "allow", "updatedInput": { "command": "ls" }, "decisionClassification": "user_temporary" })
        );
        // The card's call is named on the answer (P24).
        let mut q = p.clone();
        q.request.payload["toolUseId"] = json!("toolu_1");
        let allow = structured_decision(&q, &pick_once(), &input).unwrap();
        assert_eq!(allow["toolUseID"], "toolu_1");
        assert!(
            structured_decision(
                &p,
                &InteractionAnswer { option_id: Some("nope".into()), ..Default::default() },
                &input
            )
            .is_err()
        );
    }

    fn pick_once() -> InteractionAnswer {
        InteractionAnswer { option_id: Some("allow-once".into()), ..Default::default() }
    }

    fn chat_card(body: Value) -> PendingInteraction {
        let sid = SessionId::new("s1");
        let rid = RequestId::new("r1");
        let ctx = DecisionContext {
            map: MapContext { session: &sid, ts: Timestamp(1), cli_version: None },
            request: &rid,
            expires_at: None,
            managed_rules_only: false,
            bypass_available: false,
            choose_scope: true,
            question_free_text: true,
        };
        mapper::map_decision("PermissionRequest", &body, &ctx).unwrap()
    }

    #[test]
    fn an_allow_that_saves_a_rule_is_permanent_and_a_session_grant_temporary() {
        let input = json!({ "command": "npm test" });
        let classify = |destination: &str| {
            let sugg = json!([{ "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "npm test:*" }], "behavior": "allow", "destination": destination }]);
            let body = json!({ "tool_name": "Bash", "tool_input": input, "permission_suggestions": sugg });
            let p = chat_card(body);
            let always = p
                .request
                .options
                .iter()
                .find(|o| o.kind == OptionKind::AllowAlways || o.kind == OptionKind::AllowSession)
                .unwrap()
                .id
                .clone();
            let answer = InteractionAnswer { option_id: Some(always), ..Default::default() };
            structured_decision(&p, &answer, &input).unwrap()["decisionClassification"].clone()
        };
        assert_eq!(classify("localSettings"), "user_permanent");
        assert_eq!(classify("session"), "user_temporary");
    }

    #[test]
    fn deny_and_stop_goes_only_with_a_deny() {
        let input = json!({ "command": "ls" });
        let p = chat_card(json!({ "tool_name": "Bash", "tool_input": input }));
        let stop = |id: Option<&str>| InteractionAnswer {
            option_id: id.map(str::to_string),
            message: Some("not now".into()),
            interrupt: true,
            ..Default::default()
        };
        let deny = structured_decision(&p, &stop(Some("deny")), &input).unwrap();
        assert_eq!(
            deny,
            json!({ "behavior": "deny", "message": "not now", "interrupt": true, "decisionClassification": "user_reject" })
        );
        let back = structured_decision(&p, &stop(None), &input).unwrap();
        assert_eq!(back["interrupt"], true, "a deny without an option stops too");
        let plain = structured_decision(
            &p,
            &InteractionAnswer { option_id: Some("deny".into()), ..Default::default() },
            &input,
        );
        assert_eq!(plain.unwrap()["interrupt"], false);
        let err = structured_decision(&p, &stop(Some("allow-once")), &input).unwrap_err().to_string();
        assert!(err.contains("invalidAnswer"), "{err}");
    }

    #[test]
    fn card_fields_are_cleaned_capped_and_flag_hidden_input() {
        let long = "x".repeat(5000);
        let req = json!({
            "tool_use_id": "toolu_1",
            "decision_reason": "\u{1b}[31mRule\u{1b}[0m 'Bash(rm:*)' asks\u{202e}",
            "decision_reason_type": "rule",
            "title": long,
            "display_name": "Bash command",
            "description": "  Print a line  ",
            "blocked_path": "C:\\outside\\a.txt",
            "agent_id": "a1",
            "matched_ask_rule": { "source": "projectSettings", "tool_name": "Bash", "rule_content": "rm:*", "extra": 1 },
            "mcp_server": { "name": "tracker\u{7}", "source": "plugin", "command": "secret" },
            "classifier_approvable": false,
            "requires_user_interaction": true,
            "default_to_no": false,
        });
        let f = card_fields(&req, &json!({ "command": "ls" }));
        assert_eq!(f["route"], "canUseTool");
        assert_eq!(f["decisionReason"], "Rule 'Bash(rm:*)' asks");
        assert_eq!(f["displayTitle"].as_str().unwrap().len(), CAP_TITLE);
        assert_eq!(f["description"], "Print a line");
        assert_eq!(f["blockedPath"], "C:\\outside\\a.txt");
        assert_eq!(f["agentId"], "a1");
        assert_eq!(
            f["matchedAskRule"],
            json!({ "source": "projectSettings", "toolName": "Bash", "ruleContent": "rm:*" })
        );
        assert_eq!(f["mcpServer"], json!({ "name": "tracker", "source": "plugin" }), "only name and source");
        assert_eq!(f["classifierApprovable"], false);
        assert_eq!(f["requiresUserInteraction"], true);
        assert_eq!(f["defaultToNo"], false);
        assert!(f.get("hiddenCharacters").is_none());
        assert!(f.get("parentToolUseId").is_none(), "absent stays absent");

        let bare = card_fields(&json!({}), &json!({ "command": "echo a\u{202e}b" }));
        assert_eq!(bare["hiddenCharacters"], true);
        assert_eq!(bare["defaultToNo"], true, "hidden characters open the card on Deny (BT-06)");
        assert_eq!(bare["requiresUserInteraction"], false);
        assert!(bare.get("matchedAskRule").is_none() && bare.get("mcpServer").is_none());
        assert_eq!(strip_ansi("a\u{1b}]0;title\u{7}b\u{1b}]8;;x\u{1b}\\c\u{1b}Md"), "abcd");
    }

    fn elicitation_card(req: &Value) -> PendingInteraction {
        let sid = SessionId::new("s1");
        let rid = RequestId::new("r1");
        let ctx = DecisionContext {
            map: MapContext { session: &sid, ts: Timestamp(1), cli_version: None },
            request: &rid,
            expires_at: None,
            managed_rules_only: false,
            bypass_available: false,
            choose_scope: false,
            question_free_text: false,
        };
        let body = elicitation_body(req).unwrap();
        let mut p = mapper::map_decision("Elicitation", &body, &ctx).unwrap();
        p.request.payload.as_object_mut().unwrap().extend(elicitation_fields(req, &body));
        p
    }

    fn form_request() -> Value {
        json!({
            "subtype": "elicitation",
            "mcp_server_name": "tracker",
            "message": "\u{1b}[1mPick\u{1b}[0m a color",
            "mode": "form",
            "requested_schema": { "type": "object", "properties": {
                "color": { "type": "string" }, "shade": { "type": "string", "enum": ["light", "dark"] },
                "tags": { "type": "array", "items": { "type": "string" } }, "count": { "type": "number" }
            } },
            "property_order": ["shade", "unknown", "color", "tags", "count"],
            "title": "Pick a color",
            "display_name": "Tracker\u{7}",
        })
    }

    /// W3-07: an `elicitation` request's card and its `{action, content?}` answers.
    #[test]
    fn an_elicitation_request_becomes_a_card_and_answers_with_its_action() {
        let p = elicitation_card(&form_request());
        let payload = &p.request.payload;
        assert_eq!(payload["route"], "elicitation");
        assert_eq!(payload["message"], "Pick a color", "the escapes are removed");
        assert_eq!(payload["displayTitle"], "Pick a color");
        assert_eq!(payload["displayName"], "Tracker");
        assert_eq!(payload["propertyOrder"], json!(["shade", "color", "tags", "count"]), "only the schema's names");
        assert_eq!(payload["declinedWhenUnanswered"], true);
        assert!(payload.get("urlRefused").is_none() && payload.get("hiddenCharacters").is_none());
        let ids: Vec<&str> = p.request.options.iter().map(|o| o.id.as_str()).collect();
        assert_eq!(ids, ["accept", "decline", "cancel"]);

        let accept = |values: Value| {
            elicitation_response(
                &p,
                &InteractionAnswer {
                    option_id: Some("accept".into()),
                    form_values: Some(values),
                    ..Default::default()
                },
            )
        };
        assert_eq!(
            accept(json!({ "color": "teal", "tags": ["a", "b"], "count": 3, "extra": "x" })).unwrap(),
            json!({ "action": "accept", "content": { "color": "teal", "tags": ["a", "b"], "count": 3 } })
        );
        for bad in
            [json!({ "color": { "nested": 1 } }), json!({ "color": "x".repeat(CAP_VALUE + 1) }), json!({ "tags": [1] })]
        {
            let e = accept(bad).unwrap_err();
            assert_eq!(crate::adapter::error_code(&e), Some("invalidAnswer"), "{e}");
        }
        let pick = |id: &str| {
            elicitation_response(&p, &InteractionAnswer { option_id: Some(id.into()), ..Default::default() })
        };
        assert_eq!(pick("decline").unwrap(), json!({ "action": "decline" }));
        assert_eq!(pick("cancel").unwrap(), json!({ "action": "cancel" }));
        assert!(pick("open-url").is_err(), "a form card has no URL option");
        assert_eq!(elicitation_response(&p, &InteractionAnswer::hand_back()).unwrap(), json!({ "action": "cancel" }));
    }

    #[test]
    fn a_url_elicitation_offers_only_web_addresses_and_odd_requests_are_refused() {
        let url = |u: &str| json!({ "mcp_server_name": "tracker", "message": "Connect", "mode": "url", "url": u, "elicitation_id": "e1" });
        let p = elicitation_card(&url("https://tracker.example.com/connect?state=s"));
        assert_eq!(p.url_to_open(), Some("https://tracker.example.com/connect?state=s"));
        assert_eq!(p.request.payload["elicitationId"], "e1");
        let ids: Vec<&str> = p.request.options.iter().map(|o| o.id.as_str()).collect();
        assert_eq!(ids, ["open-url", "decline", "cancel"]);
        assert_eq!(
            elicitation_response(&p, &InteractionAnswer { option_id: Some("open-url".into()), ..Default::default() })
                .unwrap(),
            json!({ "action": "accept" })
        );
        for bad in ["javascript:alert(1)", "file:///C:/x", "https://a b", "https://a\u{7}b", "ftp://x"] {
            let p = elicitation_card(&url(bad));
            assert_eq!(p.url_to_open(), None, "{bad}");
            assert_eq!(p.request.payload["urlRefused"], true, "{bad}");
            assert!(p.request.options.iter().all(|o| o.id != "open-url"), "{bad}");
        }
        assert!(web_url(&format!("https://x/{}", "a".repeat(CAP_URL))).is_none());
        // A bidi control in the message is flagged; the card shows it as a token.
        let p = elicitation_card(&json!({ "mcp_server_name": "t", "message": "a\u{202e}b", "mode": "form" }));
        assert_eq!(p.request.payload["hiddenCharacters"], true);
        // Not shown in full: no server, a schema too large or with too many fields.
        assert!(elicitation_body(&json!({ "message": "x", "mode": "form" })).is_none());
        let many: serde_json::Map<String, Value> =
            (0..=MAX_PROPERTIES).map(|i| (format!("f{i}"), json!({ "type": "string" }))).collect();
        assert!(
            elicitation_body(&json!({ "mcp_server_name": "t", "requested_schema": { "properties": many } })).is_none()
        );
        let big = json!({ "mcp_server_name": "t", "requested_schema": { "properties": { "a": { "description": "x".repeat(CAP_SCHEMA) } } } });
        assert!(elicitation_body(&big).is_none());
    }

    #[test]
    fn an_add_directories_option_adds_its_folders() {
        let p = chat_card(json!({ "tool_name": "Read", "tool_input": { "file_path": "C:\\notes\\a.md" },
            "permission_suggestions": [
                { "type": "addRules", "rules": [{ "toolName": "Read", "ruleContent": "//c/notes/**" }], "behavior": "allow", "destination": "session" },
                { "type": "addDirectories", "directories": ["C:\\notes"], "destination": "session" }
            ] }));
        let pick = |id: &str| InteractionAnswer { option_id: Some(id.into()), ..Default::default() };
        assert_eq!(added_folders(&p, &pick("always-1")), vec!["C:\\notes"]);
        assert!(added_folders(&p, &pick("always-0")).is_empty());
        assert!(added_folders(&p, &pick("allow-once")).is_empty());
        assert!(added_folders(&p, &InteractionAnswer::hand_back()).is_empty());
        assert_eq!(
            merge_folders(&["C:\\notes".into()], &["c:\\NOTES".into(), " C:\\b ".into(), "".into(), "a\u{7}".into()]),
            vec!["C:\\notes", "C:\\b"]
        );
        let many: Vec<String> = (0..40).map(|i| format!("C:\\d{i}")).collect();
        assert_eq!(merge_folders(&[], &many).len(), MAX_FOLDERS);
    }
}
