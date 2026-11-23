//! Host-to-CLI control requests (`control_request`) and their responses, and the
//! refusal of CLI requests Dardanus does not serve (docs/design/chat-structured.md §4).

use super::*;

impl ChatShared {
    /// Sends a control request and waits for its response.
    pub(super) async fn control(&self, proc: &Arc<Proc>, request: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next_id("req");
        let (tx, rx) = oneshot::channel();
        lock(&proc.outgoing).insert(id.clone(), tx);
        if let Err(e) = self.write(proc, &stream::control_request(&id, request)).await {
            lock(&proc.outgoing).remove(&id);
            return Err(e.to_string());
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(r)) => r,
            Ok(Err(_)) => Err("the process ended".into()),
            Err(_) => {
                lock(&proc.outgoing).remove(&id);
                Err("no response".into())
            }
        }
    }

    pub(super) async fn on_control(self: &Arc<Self>, proc: &Arc<Proc>, control: ControlIn) {
        match control {
            ControlIn::Response { request_id, result } => {
                if request_id == proc.initialize_id {
                    self.on_initialized(proc, result).await;
                    return;
                }
                if let Some(tx) = lock(&proc.outgoing).remove(&request_id) {
                    let _ = tx.send(result);
                }
            }
            ControlIn::Cancel { request_id } => {
                let mut out = Vec::new();
                let mut st = lock(&self.state);
                let id = st
                    .pending
                    .iter()
                    .find(|(_, c)| matches!(&c.route, Route::Control { control_id, .. } if *control_id == request_id))
                    .map(|(k, _)| k.clone());
                if let Some(id) = id {
                    st.pending.remove(&id);
                    out.push(app_event(
                        &self.id,
                        EventKind::InteractionClosed,
                        json!({ "requestId": id, "reason": "cancelled" }),
                    ));
                }
                self.refresh(&mut st, &mut out);
                drop(st);
                self.publish(out);
            }
            ControlIn::Request { request_id, subtype, request } => {
                if subtype == "can_use_tool" {
                    self.on_permission(proc, &request_id, &request).await;
                } else {
                    let msg = format!("Dardanus does not serve {subtype:?} requests");
                    let _ = self.write(proc, &stream::control_error(&request_id, &msg)).await;
                    self.publish(vec![app_event(
                        &self.id,
                        EventKind::Other("controlRequestRefused".into()),
                        json!({ "subtype": stream::clean_text(&subtype) }),
                    )]);
                }
            }
        }
    }

    /// `get_settings` (read-only): the effort and Ultracode the CLI applies now.
    pub(super) async fn read_settings(&self, proc: &Arc<Proc>) -> Option<EffectiveSettings> {
        let id = self.next_id("req");
        if let Some(c) = &proc.capture {
            c.settings_request(&id);
        }
        let (tx, rx) = oneshot::channel();
        lock(&proc.outgoing).insert(id.clone(), tx);
        let request = stream::control_request(&id, json!({ "subtype": "get_settings" }));
        if self.write(proc, &request).await.is_err() {
            lock(&proc.outgoing).remove(&id);
            return None;
        }
        match tokio::time::timeout(self.options.chat_control_timeout, rx).await {
            Ok(Ok(Ok(response))) => Some(effective_settings(&response)),
            Ok(_) => None,
            Err(_) => {
                lock(&proc.outgoing).remove(&id);
                None
            }
        }
    }
}

impl ChatSession {
    /// The model for this chat: a control request while a process runs, otherwise (or when
    /// the CLI refuses it) from the next launch on.
    pub async fn set_model(&self, model: Option<String>) -> Result<Applied, CoreError> {
        {
            let mut st = lock(&self.shared.state);
            let mut probe = st.start.clone();
            probe.model = model.clone();
            check_launch_options(&probe).map_err(AdapterError::into_core)?;
            st.start.model = model.clone();
        }
        let applied = match (self.shared.current(), &model) {
            (Some(p), Some(m)) if *p.ready.borrow() && !*p.exited.borrow() => {
                let r = self
                    .shared
                    .control(
                        &p,
                        json!({ "subtype": "set_model", "model": m }),
                        self.shared.options.chat_control_timeout,
                    )
                    .await;
                if r.is_ok() { Applied::Now } else { Applied::NextStart }
            }
            _ => Applied::NextStart,
        };
        self.shared.publish(vec![app_event(
            &self.id,
            EventKind::Other("modelChanged".into()),
            json!({ "model": model, "applied": applied.as_str() }),
        )]);
        Ok(applied)
    }

    /// The permission mode (`default`, `acceptEdits`, `plan` or `auto`): a control request
    /// while a process runs, otherwise from the next launch on. A mode the running CLI
    /// refuses (`auto` on a model without it) is not kept: the error says why.
    pub async fn set_permission_mode(&self, mode: &str) -> Result<Applied, CoreError> {
        if !LAUNCH_PERMISSION_MODES.contains(&mode) {
            return Err(invalid(format!("permission mode {mode:?} is not offered")));
        }
        let before = std::mem::replace(&mut lock(&self.shared.state).mode, mode.to_string());
        let applied = match self.shared.current() {
            Some(p) if *p.ready.borrow() && !*p.exited.borrow() => {
                let r = self
                    .shared
                    .control(
                        &p,
                        json!({ "subtype": "set_permission_mode", "mode": mode }),
                        self.shared.options.chat_control_timeout,
                    )
                    .await;
                match r {
                    Ok(_) => Applied::Now,
                    Err(e) if e == "no response" || e == "the process ended" => Applied::NextStart,
                    Err(e) => {
                        lock(&self.shared.state).mode = before;
                        let message = stream::clean_text(stream::truncate(&e, 500).0);
                        return Err(policy("modeRefused", message));
                    }
                }
            }
            _ => Applied::NextStart,
        };
        self.shared.publish(vec![app_event(
            &self.id,
            EventKind::Other("permissionModeChanged".into()),
            json!({ "permissionMode": mode, "applied": applied.as_str(), "requested": true }),
        )]);
        Ok(applied)
    }

    /// The effort level (`low` … `max`, `None` for the model's default) and the Ultracode
    /// switch, always both (the CLI turns Ultracode off on an effort change that omits it):
    /// an `apply_flag_settings` control request while a process runs, then `get_settings`
    /// for what the CLI applies; otherwise, or when the process cannot take it now, from the
    /// next launch on (`--effort`). A change the running CLI refuses is not kept.
    pub async fn apply_settings(&self, effort: Option<String>, ultracode: bool) -> Result<SettingsApplied, CoreError> {
        if let Some(level) = &effort
            && !stream::EFFORT_LEVELS.contains(&level.as_str())
        {
            return Err(invalid(format!("effort level {level:?} is not offered")));
        }
        let before = {
            let mut st = lock(&self.shared.state);
            let before = (st.start.effort.clone(), st.ultracode);
            st.start.effort = effort.clone();
            st.ultracode = ultracode;
            before
        };
        let mut effective = None;
        let applied = match self.shared.current() {
            Some(p) if *p.ready.borrow() && !*p.exited.borrow() => {
                // Only these two keys: `permissions` or `env` would replace the generated
                // settings' own (cli-features.md §3.2).
                let settings = json!({
                    "effortLevel": effort,
                    "ultracode": if ultracode { Value::Bool(true) } else { Value::Null },
                });
                let r = self
                    .shared
                    .control(
                        &p,
                        json!({ "subtype": "apply_flag_settings", "settings": settings }),
                        self.shared.options.chat_control_timeout,
                    )
                    .await;
                match r {
                    Ok(_) => {
                        effective = self.shared.read_settings(&p).await;
                        Applied::Now
                    }
                    Err(e) if e == "no response" || e == "the process ended" => Applied::NextStart,
                    Err(e) => {
                        let mut st = lock(&self.shared.state);
                        (st.start.effort, st.ultracode) = before;
                        drop(st);
                        let message = stream::clean_text(stream::truncate(&e, 500).0);
                        return Err(policy("settingsRefused", message));
                    }
                }
            }
            _ => Applied::NextStart,
        };
        let mut payload = json!({ "effort": effort, "ultracode": ultracode, "applied": applied.as_str() });
        if let Some(e) = &effective {
            payload["effective"] = json!({ "effort": e.effort, "ultracode": e.ultracode });
        }
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("effortChanged".into()), payload)]);
        Ok(SettingsApplied { applied, effective })
    }

    /// The control-protocol interrupt, only while a turn runs, once per turn (spec §4).
    pub(super) async fn interrupt_turn(&self) -> dardanus_core::Result<()> {
        let proc = self.shared.current().ok_or_else(|| policy("notRunning", "no process runs"))?;
        {
            let mut st = lock(&self.shared.state);
            if !st.turn_running {
                return Err(policy("noTurnRunning", "nothing to interrupt"));
            }
            if st.interrupt_sent {
                return Err(policy("interruptSent", "Interrupt was already sent for this turn"));
            }
            st.interrupt_sent = true;
        }
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("interruptSent".into()), json!({}))]);
        self.shared
            .control(&proc, json!({ "subtype": "interrupt" }), self.shared.options.chat_control_timeout)
            .await
            .map(|_| ())
            .map_err(|e| policy("interruptFailed", e))
    }
}
