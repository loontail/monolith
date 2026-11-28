//! What the CLI reports about itself: the `initialize` response (slash commands, the
//! model catalog, the account's plan, then the launch's reads), the conversation id of `system/init`
//! and `conversation_reset`, the capabilities and version of each init (the profile's
//! record and the CLI-version notice, [`crate::reports`]), and the two refusals: the
//! `apiKeySource` one and a `settings_not_in_effect` that names Monolith's own `--settings`
//! file.

use super::*;

/// How long a process refused at `initialize` may take to end after its stdin closed,
/// before the job ends it.
pub(super) const REFUSAL_GRACE: Duration = Duration::from_secs(2);

/// What a fork launch's first init says about its conversation (the init guard).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ForkVerdict {
    /// The id Monolith assigned with `--session-id`: the fork is the chat's own conversation.
    Assigned,
    /// Another new id (the CLI did not take `--session-id`): adopted as the chat's own.
    Adopted,
    /// The parent's id: the CLI did not fork. The process is stopped through the job before
    /// it goes on in the parent's conversation.
    KeptSource,
    /// The init names no conversation: no verdict yet.
    Unknown,
}

/// The init guard's verdict on one init's conversation id.
pub(crate) fn fork_verdict(init: Option<&str>, fork: &ForkLaunch) -> ForkVerdict {
    match init.and_then(vendor::session_id) {
        None => ForkVerdict::Unknown,
        Some(id) if vendor::session_id(&fork.own).as_deref() == Some(id.as_str()) => ForkVerdict::Assigned,
        Some(id) if vendor::session_id(&fork.source).as_deref() == Some(id.as_str()) => ForkVerdict::KeptSource,
        Some(_) => ForkVerdict::Adopted,
    }
}

impl ChatShared {
    /// The init guard: the first init (or reset) of a fork
    /// launch that names a conversation. True when the CLI kept the source's id: nothing of that
    /// init is adopted (its events lose their `vendorSessionId`, so no store records the source's
    /// id for this chat), the branch's fork or the chat's move is marked failed, and the caller
    /// stops the process. A move the CLI took is done from here on.
    pub(super) fn fork_kept_source(
        &self,
        proc: &Proc,
        st: &mut ChatState,
        raw: Option<&str>,
        events: &mut [Event],
    ) -> bool {
        let Some(fork) = &proc.fork else { return false };
        if proc.fork_checked.load(Ordering::Acquire) {
            return false;
        }
        let verdict = fork_verdict(raw, fork);
        if verdict == ForkVerdict::Unknown {
            return false;
        }
        proc.fork_checked.store(true, Ordering::Release);
        tracing::info!(session = %self.id, ?verdict, moved = fork.moved, "fork launch: the init guard");
        let failed = verdict == ForkVerdict::KeptSource;
        if fork.moved
            && let Some(m) = st.start.session.moves.last_mut().filter(|m| m.state == MoveState::Pending)
        {
            m.state = if failed { MoveState::Failed } else { MoveState::Done };
        }
        if !failed {
            return false;
        }
        let init = |k: &EventKind| matches!(k, EventKind::VendorSessionStarted | EventKind::SessionInfo);
        for e in events.iter_mut().filter(|e| init(&e.kind)) {
            if let Some(p) = e.payload.as_object_mut() {
                p.remove("vendorSessionId");
                p.insert("forkFailed".into(), Value::Bool(true));
            }
        }
        if !fork.moved
            && let Some(f) = st.start.session.fork.as_mut()
        {
            f.failed = true;
        }
        true
    }

    /// The CLI did not fork: the process is stopped through
    /// the job at once (its init kept the source's conversation), with `turnFailed` `forkFailed`
    /// for a branch and `continueFailed` for a moved chat; nothing more is written. The chat
    /// stays readable; its launches are refused from now on (a moved chat's until its move is
    /// undone).
    // shape: with 2.1.330 the init comes after the first user message,
    // so that message may already be in the source's transcript copy; not yet checked: whether
    // anything before it names the conversation.
    pub(super) async fn refuse_fork(&self, proc: &Arc<Proc>) {
        if proc.refused.swap(true, Ordering::AcqRel) {
            return;
        }
        let moved = proc.fork.as_ref().is_some_and(|f| f.moved);
        let (code, message) = if moved {
            (
                "continueFailed",
                "Claude Code did not take this chat's conversation in this account; Monolith stopped it before it went on and took the move back, so the chat goes on where it was.",
            )
        } else {
            (
                "forkFailed",
                "Claude Code did not start a new conversation for this branch; Monolith stopped it so the original's conversation does not go on here.",
            )
        };
        let _ = proc.refused_by.set(code);
        tracing::warn!(session = %self.id, code, "the CLI did not fork the conversation; stopping the chat");
        let mut failed = json!({ "subtype": code, "cause": "start", "message": message });
        if moved {
            // The account the move went to: the line names it, and its summary is offered there.
            let st = lock(&self.state);
            failed["account"] = json!({ "id": st.start.profile.id, "name": st.start.profile.label });
        }
        let mut out = vec![
            app_event(&self.id, EventKind::Warning, json!({ "code": code, "message": message })),
            app_event(&self.id, EventKind::TurnFailed, failed),
        ];
        {
            let mut st = lock(&self.state);
            self.set_error(&mut st, code, &mut out);
        }
        self.publish(out);
        proc.stop_requested.store(true, Ordering::Release);
        proc.child.terminate();
        proc.ready.send_replace(true);
    }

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
            let assigned = id.is_some() && st.start.session.assigned_vendor().and_then(vendor::session_id) == id;
            e.payload["assigned"] = Value::Bool(assigned);
        }
        let Some(id) = id else { return };
        if st.vendor.as_deref() != Some(id.as_str()) {
            st.vendor = Some(id.clone());
        }
        if st.start.session.current_vendor_session().and_then(|v| vendor::session_id(&v.vendor_session_id)).as_deref()
            != Some(id.as_str())
        {
            let profile = st.start.profile.id.clone();
            st.start.session.vendor_sessions.push(VendorSessionRef {
                vendor_session_id: id,
                transcript_path: None,
                started_at: ts,
                profile_id: Some(profile),
            });
        }
    }

    /// One init's capabilities and version: the control client gates on them from now on,
    /// the profile's record takes them, and a version the profile has not reported before
    /// (or, without a record, one newer than [`crate::reports::VERIFIED_CLI_VERSION`]) gives
    /// a `cliVersionChanged` event, with one notice while it is newer than the verified one
    /// (once per profile and version).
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
        if crate::reports::newer_than_verified(&version) {
            out.push(app_event(
                &self.id,
                EventKind::Notification,
                json!({
                    "message": crate::reports::version_notice(&version),
                    "level": "notice",
                    "source": "monolith",
                    "code": "cliVersionChanged",
                }),
            ));
        }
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
    /// (`flagSettings`), which only Monolith's file fills. Not its bare file name: the
    /// user's own settings file has the same one.
    // shape: the text is undocumented; these are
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

    /// The CLI says Monolith's `--settings` file is not in effect: the retention pin and
    /// the deny rules it carries may not apply, so the chat is stopped with a warning,
    /// writing nothing (the job ends the process).
    pub(super) async fn refuse_settings(&self, proc: &Arc<Proc>, text: &str) {
        if proc.refused.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = proc.refused_by.set("settingsNotInEffect");
        tracing::warn!(session = %self.id, "Monolith's settings are not in effect; stopping the chat");
        let mut out = vec![app_event(
            &self.id,
            EventKind::Warning,
            json!({
                "code": "settingsNotInEffect",
                "detail": stream::truncate(text, 500).0,
                "message": "Claude Code did not apply Monolith's settings for this chat (its safety rules among them); the chat was stopped.",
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
    /// helper login must not run a subscription chat). `graceful` (the
    /// `initialize` response, before any message): stdin closes first and the job ends the
    /// process only if it is still there after [`REFUSAL_GRACE`], since a kill mid-save can
    /// empty `.claude.json`. From a `system/init`, a turn under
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
            json!({ "subtype": "apiKeySource", "cause": "start", "message": "The chat was stopped: an API key would be used instead of the subscription." }),
        ));
        {
            let mut st = lock(&self.state);
            self.set_error(&mut st, "apiKeySource", &mut out);
        }
        self.publish(out);
        proc.stop_requested.store(true, Ordering::Release);
        if graceful {
            self.close_input(proc, REFUSAL_GRACE);
        } else {
            proc.child.terminate();
        }
        // Wakes a send that waits for the process; it finds the refusal.
        proc.ready.send_replace(true);
    }

    /// The e-mail and the organization's name the `initialize` response's `account` names: the
    /// chat's account's facts from now on ([`crate::facts`]), so its page has them as soon as a
    /// chat of it starts. The launch checked this account against the pin moments ago; an e-mail
    /// that is not the pinned one's (the CLI signed in elsewhere meanwhile) is not taken. Nothing
    /// of it is logged or published.
    pub(super) fn note_account(&self, account: &Value) {
        let facts = crate::facts::AccountFacts::of_account(account);
        if facts.is_empty() {
            return;
        }
        let profile = lock(&self.state).start.profile.clone();
        let pinned = profile.identity_pin.as_ref().and_then(|p| p.email_hash.as_deref());
        if let (Some(email), Some(pinned)) = (facts.email.as_deref(), pinned) {
            let same = match &self.adapter.config.identity_salt {
                Ok(salt) => crate::identity::email_hash(salt, email) == pinned,
                Err(_) => false,
            };
            if !same {
                tracing::warn!(session = %self.id, "the account the CLI names is not the pinned one; nothing of it is shown");
                return;
            }
        }
        self.adapter.account_facts().record(&profile.id, facts);
    }

    pub(super) async fn on_initialized(self: &Arc<Self>, proc: &Arc<Proc>, result: Result<Value, stream::Refusal>) {
        let mut out = Vec::new();
        match &result {
            Ok(r) => {
                // `account` may carry the e-mail and the organization's name: they go only to
                // the account's facts in memory ([`Self::note_account`]), never into an event or
                // a log line; of the rest only `apiKeySource` and the checked `subscriptionType`
                // are read (hard constraint 2).
                let source = r.get("account").and_then(|a| a.get("apiKeySource")).and_then(Value::as_str);
                if let Some(source) = source
                    && source != "none"
                {
                    let source = source.to_string();
                    self.refuse_api_key(proc, &source, true).await;
                    return;
                }
                proc.ready.send_replace(true);
                if let Some(account) = r.get("account") {
                    self.note_account(account);
                }
                // The account's plan, a hint for the kind the user confirms: the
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
                // What the chat can use beside its commands: agents and output styles.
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
                // Part of the launch the user started: what the CLI applies and loads (`-p` init
                // does not say). Read-only; its own task, since this one reads stdout.
                let shared = Arc::clone(self);
                let proc = Arc::clone(proc);
                tokio::spawn(async move { shared.launch_reads(&proc).await });
            }
            Err(e) => {
                proc.ready.send_replace(true);
                tracing::debug!(session = %self.id, error = %e.message, "initialize was refused; continuing without it");
            }
        }
        let mut st = lock(&self.state);
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The init guard's three cases (and an init without an id, which decides nothing).
    #[test]
    fn the_init_guard_tells_the_forks_conversation_from_the_parents() {
        let fork = ForkLaunch {
            source: "0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e".into(),
            own: "9e8d7c6b-5a49-4382-a716-1504f3e2d1c0".into(),
            moved: false,
        };
        assert_eq!(fork_verdict(Some("9e8d7c6b-5a49-4382-a716-1504f3e2d1c0"), &fork), ForkVerdict::Assigned);
        assert_eq!(fork_verdict(Some("9E8D7C6B-5A49-4382-A716-1504F3E2D1C0"), &fork), ForkVerdict::Assigned);
        assert_eq!(fork_verdict(Some("0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e"), &fork), ForkVerdict::KeptSource);
        assert_eq!(fork_verdict(Some("11111111-2222-4333-8444-555555555555"), &fork), ForkVerdict::Adopted);
        assert_eq!(fork_verdict(None, &fork), ForkVerdict::Unknown);
        assert_eq!(fork_verdict(Some("not a uuid"), &fork), ForkVerdict::Unknown);
    }
}
