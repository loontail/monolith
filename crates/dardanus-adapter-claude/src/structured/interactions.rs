//! Cards: `can_use_tool` requests and `Elicitation` hooks become interactions, answered
//! only from the user's click (hard constraints 4, 9 and 11); refusals on expiry, a
//! changed runtime folder or an internal error (docs/design/chat-structured.md §3).

use super::*;

/// How an open card is answered.
#[derive(Clone, Debug)]
pub(super) enum Route {
    /// A `can_use_tool` control request (the stdio permission host).
    Control { control_id: String, input: Value },
    /// An `Elicitation` hook held by the bridge.
    Hook,
}

#[derive(Clone, Debug)]
pub(super) struct Card {
    pub(super) pending: PendingInteraction,
    pub(super) route: Route,
    pub(super) generation: u64,
    pub(super) expires_at: Option<Timestamp>,
}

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
                "message": "Dardanus's files for this chat were changed while it ran. Its requests are now denied; stop the chat to be safe.",
            }),
        )]);
        self.deny_all(proc, "runtimeFilesChanged", "Denied: Dardanus's files for this session changed.").await;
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

    /// The refusal of one card: a deny for a permission request, a cancel for an
    /// elicitation.
    pub(super) async fn refuse_card(&self, proc: &Arc<Proc>, card: &Card, message: &str) {
        match &card.route {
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
                    .map(|h| h.answer(&card.pending.request.id, dardanus_bridge::DecisionResponse::Body(body)));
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
            let _ = self.write(proc, &deny("Denied: this Dardanus session can no longer take decisions.")).await;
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
            bypass_available: false,
            // The user picks where an "allow" rule is saved (docs/design/chat-structured.md §3).
            choose_scope: true,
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
        if let Some(p) = pending.request.payload.as_object_mut() {
            p.insert("route".into(), json!("canUseTool"));
            p.insert("defaultToNo".into(), json!(flag("defaultToNo", "default_to_no")));
            for (key, out) in [
                ("tool_use_id", "toolUseId"),
                ("blocked_path", "blockedPath"),
                ("decision_reason", "decisionReason"),
                ("decision_reason_type", "decisionReasonType"),
                ("title", "displayTitle"),
                ("display_name", "displayName"),
                ("description", "description"),
                ("agent_id", "agentId"),
                ("parent_tool_use_id", "parentToolUseId"),
            ] {
                if let Some(v) = req.get(key).filter(|v| !v.is_null()) {
                    let v = match v {
                        Value::String(s) => Value::String(stream::clean_text(s)),
                        other => other.clone(),
                    };
                    p.insert(out.into(), v);
                }
            }
            if stream::has_hidden(&input) {
                p.insert("hiddenCharacters".into(), json!(true));
            }
            p.insert("deniedWhenUnanswered".into(), json!(true));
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

    pub(super) async fn on_bridge(&self, proc: &Arc<Proc>, msg: BridgeMessage) {
        match msg {
            BridgeMessage::Decision { request, event, body, .. } if event == "Elicitation" => {
                let hub = self.adapter.hub().cloned();
                if self.check_files(proc, true).await || lock(&self.state).faulted {
                    if let Some(h) = hub {
                        let body =
                            json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } });
                        let _ = h.answer(&request, dardanus_bridge::DecisionResponse::Body(body));
                    }
                    return;
                }
                let ts = now();
                let timeout = i64::try_from(self.options.decision_timeout.as_millis()).unwrap_or(i64::MAX);
                let expires_at = Some(Timestamp(ts.0.saturating_add(timeout)));
                let version = lock(&self.cli_version).clone();
                let ctx = DecisionContext {
                    map: MapContext { session: &self.id, ts, cli_version: Some(&version) },
                    request: &request,
                    expires_at,
                    managed_rules_only: self.rules_only(),
                    bypass_available: false,
                    choose_scope: false,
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
                            let _ = h.answer(&request, dardanus_bridge::DecisionResponse::Body(body));
                        }
                    }
                }
            }
            BridgeMessage::Decision { request, .. } => {
                // No other decision hook is registered for chats; never answered here.
                if let Some(h) = self.adapter.hub() {
                    let _ = h.answer(&request, dardanus_bridge::DecisionResponse::HandBack);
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
    pub(super) async fn answer_card(&self, id: RequestId, answer: InteractionAnswer) -> dardanus_core::Result<()> {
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
                hub.answer(&id, dardanus_bridge::DecisionResponse::Body(body))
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
                    Route::Control { .. } => "sessionEnded",
                    Route::Hook => "closed",
                };
                out.push(app_event(&self.id, EventKind::InteractionClosed, json!({ "requestId": id, "reason": reason })));
            }
        }
        let mut st = lock(&self.shared.state);
        st.last_activity = now();
        self.shared.refresh(&mut st, &mut out);
        drop(st);
        self.shared.publish(out);
        result
    }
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
            .unwrap_or("Denied by the user in Dardanus.");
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
        InteractionAnswer { option_id: Some("allow-once".into()), form_values: None, message: None, destination: None }
    }

    #[test]
    fn an_allow_that_saves_a_rule_is_permanent_and_a_session_grant_temporary() {
        let sid = SessionId::new("s1");
        let rid = RequestId::new("r1");
        let ctx = DecisionContext {
            map: MapContext { session: &sid, ts: Timestamp(1), cli_version: None },
            request: &rid,
            expires_at: None,
            managed_rules_only: false,
            bypass_available: false,
            choose_scope: true,
        };
        let input = json!({ "command": "npm test" });
        let classify = |destination: &str| {
            let sugg = json!([{ "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "npm test:*" }], "behavior": "allow", "destination": destination }]);
            let body = json!({ "tool_name": "Bash", "tool_input": input, "permission_suggestions": sugg });
            let p = mapper::map_decision("PermissionRequest", &body, &ctx).unwrap();
            let always = p
                .request
                .options
                .iter()
                .find(|o| o.kind == OptionKind::AllowAlways || o.kind == OptionKind::AllowSession)
                .unwrap()
                .id
                .clone();
            let answer =
                InteractionAnswer { option_id: Some(always), form_values: None, message: None, destination: None };
            structured_decision(&p, &answer, &input).unwrap()["decisionClassification"].clone()
        };
        assert_eq!(classify("localSettings"), "user_permanent");
        assert_eq!(classify("session"), "user_temporary");
    }
}
