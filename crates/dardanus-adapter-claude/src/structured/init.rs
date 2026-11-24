//! What the CLI reports about itself: the `initialize` response (slash commands, the
//! model catalog, the account's plan, the launch's settings readback), the conversation id of `system/init`
//! and `conversation_reset`, the capabilities and version of each init (the profile's
//! record and the CLI-version notice, [`crate::reports`]), and the two refusals: the
//! `apiKeySource` one and a `settings_not_in_effect` that names Dardanus's own `--settings`
//! file (extensions.md G13).

use super::*;

/// How long a process refused at `initialize` may take to end after its stdin closed,
/// before the job ends it (BT-15).
pub(super) const REFUSAL_GRACE: Duration = Duration::from_secs(2);

impl ChatShared {
    /// A conversation id from init or a reset: checked (a UUID), recorded for the next
    /// resume, and the event payload replaced with the checked value.
    pub(super) fn adopt_vendor(&self, st: &mut ChatState, raw: Option<&str>, events: &mut [Event], ts: Timestamp) {
        let id = raw.and_then(vendor::session_id);
        let init = |k: &EventKind| matches!(k, EventKind::VendorSessionStarted | EventKind::SessionInfo);
        for e in events.iter_mut().filter(|e| init(&e.kind)) {
            match &id {
                Some(id) => e.payload["vendorSessionId"] = Value::String(id.clone()),
                None => {
                    if let Some(p) = e.payload.as_object_mut() {
                        p.remove("vendorSessionId");
                    }
                }
            }
            let assigned = id.is_some()
                && st.start.session.vendor_sessions.first().and_then(|v| vendor::session_id(&v.vendor_session_id))
                    == id;
            e.payload["assigned"] = Value::Bool(assigned);
        }
        let Some(id) = id else { return };
        if st.vendor.as_deref() != Some(id.as_str()) {
            st.vendor = Some(id.clone());
        }
        if st.start.session.current_vendor_session().and_then(|v| vendor::session_id(&v.vendor_session_id)).as_deref()
            != Some(id.as_str())
        {
            st.start.session.vendor_sessions.push(VendorSessionRef {
                vendor_session_id: id,
                transcript_path: None,
                started_at: ts,
            });
        }
    }

    /// One init's capabilities and version: the control client gates on them from now on,
    /// the profile's record takes them, and a version the profile has not reported before
    /// (or, without a record, one other than [`crate::reports::VERIFIED_CLI_VERSION`]) gives
    /// one notice and a `cliVersionChanged` event (brief §8.2; once per profile and version).
    pub(super) fn note_init(
        &self,
        proc: &Proc,
        st: &ChatState,
        version: Option<&str>,
        capabilities: &[String],
        out: &mut Vec<Event>,
    ) {
        *lock(&proc.capabilities) = Some(capabilities.to_vec());
        let Some(report) = version.and_then(|v| crate::reports::CliReport::new(v, capabilities)) else { return };
        let profile = &st.start.profile.id;
        let previous = self.adapter.cli_reports.update(profile, report.clone());
        if !crate::reports::version_changed(previous.as_ref(), &report.cli_version) {
            return;
        }
        let version = report.cli_version;
        tracing::info!(session = %self.id, %profile, version, "Claude Code reports another version");
        out.push(app_event(
            &self.id,
            EventKind::Notification,
            json!({
                "message": crate::reports::version_notice(&version),
                "level": "notice",
                "source": "dardanus",
                "code": "cliVersionChanged",
            }),
        ));
        out.push(app_event(
            &self.id,
            EventKind::CliVersionChanged,
            json!({
                "profileId": profile,
                "version": version,
                "previous": previous.map(|p| p.cli_version),
                "verifiedVersion": crate::reports::VERIFIED_CLI_VERSION,
            }),
        ));
    }

    /// Whether a `settings_not_in_effect` text names this process's generated `--settings`
    /// file: its path (or the chat's runtime folder), `--settings`, or the flag layer
    /// (`flagSettings`), which only Dardanus's file fills. Not its bare file name: the
    /// user's own settings file has the same one.
    // shape: the text is undocumented (extensions.md §8 item 12 asks V2 for it); these are
    // the names it can use for the file.
    pub(super) fn names_own_settings(&self, proc: &Proc, text: &str) -> bool {
        let fold = |s: &str| s.replace('/', "\\").to_lowercase();
        let text = fold(text);
        let file = fold(&proc.runtime_files.settings_file.display().to_string());
        let dir = fold(&proc.runtime_files.runtime_dir.display().to_string());
        (!file.is_empty() && text.contains(&file))
            || (!dir.is_empty() && text.contains(&dir))
            || text.contains("--settings")
            || text.contains("flagsettings")
            || text.contains("flag settings")
    }

    /// The CLI says Dardanus's `--settings` file is not in effect: the retention pin and
    /// the deny rules it carries may not apply, so the chat is stopped with a warning,
    /// writing nothing (the job ends the process; G13).
    pub(super) async fn refuse_settings(&self, proc: &Arc<Proc>, text: &str) {
        if proc.refused.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = proc.refused_by.set("settingsNotInEffect");
        tracing::warn!(session = %self.id, "Dardanus's settings are not in effect; stopping the chat");
        let mut out = vec![app_event(
            &self.id,
            EventKind::Warning,
            json!({
                "code": "settingsNotInEffect",
                "detail": stream::truncate(text, 500).0,
                "message": "Claude Code did not apply Dardanus's settings for this chat (its safety rules among them); the chat was stopped.",
            }),
        )];
        {
            let mut st = lock(&self.state);
            self.set_error(&mut st, "settingsNotInEffect", &mut out);
        }
        self.publish(out);
        proc.stop_requested.store(true, Ordering::Release);
        proc.child.terminate();
        proc.ready.send_replace(true);
    }

    /// `apiKeySource` is not `none`: the session is stopped, writing nothing (an API-key or
    /// helper login must not run a subscription chat, B2 SDK-70/71). `graceful` (the
    /// `initialize` response, before any message): stdin closes first and the job ends the
    /// process only if it is still there after [`REFUSAL_GRACE`], since a kill mid-save can
    /// empty `.claude.json` (BT-15, amendments CLN-102). From a `system/init`, a turn under
    /// that key has started: the job ends it at once.
    pub(super) async fn refuse_api_key(&self, proc: &Arc<Proc>, source: &str, graceful: bool) {
        if proc.refused.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = proc.refused_by.set("apiKeySource");
        tracing::warn!(session = %self.id, source, "apiKeySource is not none; stopping the chat");
        let mut out = vec![app_event(
            &self.id,
            EventKind::Warning,
            json!({
                "code": "apiKeySource",
                "apiKeySource": source,
                "message": format!("Claude Code reported the API key source \"{source}\" instead of the subscription login; the chat was stopped."),
            }),
        )];
        out.push(app_event(
            &self.id,
            EventKind::TurnFailed,
            json!({ "subtype": "apiKeySource", "message": "The chat was stopped: an API key would be used instead of the subscription." }),
        ));
        {
            let mut st = lock(&self.state);
            self.set_error(&mut st, "apiKeySource", &mut out);
        }
        self.publish(out);
        proc.stop_requested.store(true, Ordering::Release);
        if graceful {
            drop(lock(&proc.stdin).take());
            let child = Arc::clone(&proc.child);
            tokio::task::spawn_blocking(move || {
                if child.wait(Some(REFUSAL_GRACE)).is_none() {
                    child.terminate();
                }
            });
        } else {
            proc.child.terminate();
        }
        // Wakes a send that waits for the process; it finds the refusal.
        proc.ready.send_replace(true);
    }

    pub(super) async fn on_initialized(self: &Arc<Self>, proc: &Arc<Proc>, result: Result<Value, String>) {
        let mut out = Vec::new();
        match &result {
            Ok(r) => {
                // `account` may carry the e-mail and the organization's name: only
                // `apiKeySource` and the checked `subscriptionType` are read, nothing else is
                // kept, logged or sent on (profiles.md T12, C2).
                let source = r.get("account").and_then(|a| a.get("apiKeySource")).and_then(Value::as_str);
                if let Some(source) = source
                    && source != "none"
                {
                    let source = source.to_string();
                    self.refuse_api_key(proc, &source, true).await;
                    return;
                }
                proc.ready.send_replace(true);
                // The account's plan, a hint for the kind the user confirms (W3-04): the
                // desktop keeps it per profile.
                if let Some(plan) = stream::account_plan(r.get("account")) {
                    out.push(Event::new(
                        self.id.clone(),
                        now(),
                        EventKind::Other("accountPlan".into()),
                        EventSource::Stream,
                        json!({ "plan": plan }),
                    ));
                }
                let commands = stream::commands(r.get("commands"));
                if !commands.is_empty() {
                    out.push(Event::new(
                        self.id.clone(),
                        now(),
                        EventKind::Other("commandsChanged".into()),
                        EventSource::Stream,
                        json!({ "commands": commands }),
                    ));
                }
                // What the chat can use beside its commands: agents and output styles
                // (W3-02a, docs/design/extensions.md; bugs-reported E9).
                out.push(Event::new(
                    self.id.clone(),
                    now(),
                    EventKind::SessionCatalogChanged,
                    EventSource::Stream,
                    stream::extensions::catalog(r),
                ));
                // The model catalog of this CLI and account (Fable, effort levels, Auto).
                let models = stream::models(r.get("models"));
                if !models.is_empty() {
                    let mut p = json!({ "models": models });
                    if let Some(state) = r.get("fast_mode_state").and_then(Value::as_str) {
                        p["fastModeState"] = Value::String(stream::clean_text(state));
                    }
                    out.push(Event::new(
                        self.id.clone(),
                        now(),
                        EventKind::Other("modelsChanged".into()),
                        EventSource::Stream,
                        p,
                    ));
                }
                // Part of the launch the user started: which effort the CLI applies (`-p`
                // init does not say). Read-only; its own task, since this one reads stdout.
                let shared = Arc::clone(self);
                let proc = Arc::clone(proc);
                tokio::spawn(async move {
                    let Some(grant) = ReadGrant::launch(&proc) else { return };
                    if let Some(effective) = shared.read_settings(&proc, grant).await {
                        shared.publish(vec![app_event(
                            &shared.id,
                            EventKind::Other("settingsReported".into()),
                            json!({ "effort": effective.effort, "ultracode": effective.ultracode }),
                        )]);
                    }
                });
            }
            Err(e) => {
                proc.ready.send_replace(true);
                tracing::debug!(session = %self.id, error = %e, "initialize was refused; continuing without it");
            }
        }
        let mut st = lock(&self.state);
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }
}
