//! Bypass permissions in a chat: the per-chat opt-in, the pick
//! check, what a launch does with the chat's last pick, and the end of a bypass chat whose runtime
//! files changed. The place, policy and flag rules are [`crate::bypass`]'s; the restart after the
//! opt-in changed is [`super::restart`]'s.

use super::restart::APPROVALS_ASKED_AGAIN;
use super::*;
use crate::bypass::{BYPASS_MODE, Block, BypassLaunch};

/// What turning the opt-in on or off did ([`ChatSession::set_bypass_opt_in`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BypassOptIn {
    /// The chat's opt-in now.
    pub opt_in: bool,
    /// A process runs that was launched with the other setting and a restart waits for it:
    /// turned on, once its work is done (one that may close now restarts on the click: then this
    /// is false); turned off, at the next message.
    pub restart_at_next_message: bool,
    /// The chat's permission mode now (turning the opt-in off leaves Bypass for Manual).
    pub permission_mode: String,
}

/// A notice of Monolith's own on the chat's timeline (`notification`, `source: "monolith"`).
fn notice(session: &SessionId, code: &str, level: &str, message: String) -> Event {
    app_event(
        session,
        EventKind::Notification,
        json!({ "message": message, "level": level, "source": "monolith", "code": code }),
    )
}

fn refused(b: Block) -> CoreError {
    policy("bypassUnavailable", b.message())
}

impl ChatShared {
    /// Whether the user's pick of Bypass may be taken now: the chat is opted in, it is not a
    /// removed worktree's, and the policy of its latest launch does not turn bypass off.
    /// Nothing is written either way.
    pub(super) fn bypass_pick_allowed(&self) -> Result<(), CoreError> {
        let start = {
            let st = lock(&self.state);
            if !st.bypass_opt_in {
                return Err(policy(
                    "bypassNotOptedIn",
                    "turn on Bypass permissions for this chat first (its confirmation dialog)",
                ));
            }
            st.start.clone()
        };
        let policy = lock(&self.policy).clone();
        match crate::bypass::block(&start, policy.as_ref()) {
            Some(b) => Err(refused(b)),
            None => Ok(()),
        }
    }

    /// The launch's mode after the bypass rules: the chat's last pick of Bypass goes as
    /// `--permission-mode bypassPermissions` only with the opt-in's flag; otherwise the chat
    /// runs in Manual, with a `permissionModeChanged` (reason `bypassUnavailable`) and a
    /// notice that names why.
    pub(super) fn launch_bypass(&self, bypass: &BypassLaunch, mode: &str) -> (String, Vec<Event>) {
        let (launch, downgraded) = bypass.launch_mode(mode);
        let mut events = Vec::new();
        if let (true, Some(b)) = (bypass.opted_in, bypass.blocked) {
            let runs = if downgraded { " The chat runs in Manual." } else { "" };
            events.push(notice(
                &self.id,
                "bypassUnavailable",
                "warning",
                format!(
                    "Bypass permissions is on for this chat, but this launch cannot use it: {}.{runs}",
                    b.message()
                ),
            ));
        } else if downgraded {
            events.push(notice(
                &self.id,
                "bypassOff",
                "notice",
                "Bypass permissions is off for this chat; it runs in Manual.".into(),
            ));
        }
        if downgraded {
            events.push(app_event(
                &self.id,
                EventKind::Other("permissionModeChanged".into()),
                json!({ "permissionMode": launch, "applied": "now", "reason": "bypassUnavailable" }),
            ));
        }
        (launch, events)
    }

    /// Cards may offer a switch to Bypass (a `setMode` suggestion, ExitPlanMode's bypass
    /// option) only while the process has the opt-in's flag and the chat is still opted in.
    pub(super) fn bypass_live(&self, proc: &Proc) -> bool {
        proc.bypass.flag && lock(&self.state).bypass_opt_in
    }

    /// The runtime files of a process launched with the opt-in's flag changed: almost
    /// nothing reaches a card in bypass, so denying cards protects little. The job ends the
    /// process (nothing is written) and the chat says why; the next message starts a new
    /// process with new files.
    pub(super) fn end_bypass_chat(&self, proc: &Arc<Proc>) {
        if proc.refused.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = proc.refused_by.set("runtimeFilesChanged");
        tracing::warn!(session = %self.id, "runtime files changed in a bypass chat; ending it through the job");
        let mut out = vec![notice(
            &self.id,
            "bypassEnded",
            "warning",
            format!(
                "Monolith ended this chat: its runtime files changed while Bypass permissions was available, and in Bypass almost nothing reaches a card. Send a message to start it again with new files. {APPROVALS_ASKED_AGAIN}"
            ),
        )];
        {
            let mut st = lock(&self.state);
            self.set_error(&mut st, "runtimeFilesChanged", &mut out);
        }
        self.publish(out);
        proc.stop_requested.store(true, Ordering::Release);
        proc.child.terminate();
        proc.ready.send_replace(true);
    }
}

impl ChatSession {
    /// The chat's bypass opt-in.
    pub fn bypass_opt_in(&self) -> bool {
        lock(&self.shared.state).bypass_opt_in
    }

    /// The user turned the chat's bypass opt-in on (after Monolith's dialog) or off, on a
    /// click, in any folder (the user's decision of 2026-11-24). On: refused
    /// (`bypassUnavailable`) where the policy read now for the chat's folder turns bypass off,
    /// and for a removed worktree's chat; a running process launched without it restarts on this
    /// click while nothing in it may be lost (`restart_for_bypass`), else once its work is done
    /// (`restartAtNextMessage`, restart.rs). Off: a chat in Bypass leaves it for Manual on the same click (a
    /// `set_permission_mode` while its process runs); a process launched with the opt-in
    /// restarts at the next message. A `bypassChanged` event and a notice follow.
    pub async fn set_bypass_opt_in(&self, on: bool) -> Result<BypassOptIn, CoreError> {
        let by = UserAction::clicked("session_set_bypass_opt_in");
        if on {
            let start = lock(&self.shared.state).start.clone();
            if let Some(b) = crate::bypass::place_block(&start) {
                return Err(refused(b));
            }
            let adapter = Arc::clone(&self.shared.adapter);
            let view = tokio::task::spawn_blocking(move || {
                let folder = start
                    .worktree
                    .as_ref()
                    .map_or_else(|| start.project.path.clone(), monolith_core::Worktree::chat_dir);
                adapter.policy_view_blocking(&start.profile, Some((&start.project.id, &folder)), None)
            })
            .await
            .map_err(|e| CoreError::Io(e.to_string()))?;
            if let Some(b) = crate::bypass::policy_block(&view) {
                return Err(refused(b));
            }
        }
        // On: one send or launch at a time, so the restart on this click sees the process as it is.
        let _one = if on { Some(self.shared.launch_lock.lock().await) } else { None };
        let (restart, now, leave_bypass) = {
            let mut st = lock(&self.shared.state);
            st.bypass_opt_in = on;
            let proc = st.proc.clone().filter(|p| !*p.exited.borrow() && p.bypass.opted_in != on);
            let now = on && proc.as_ref().is_some_and(|p| self.shared.close_facts(&st, p).may_close());
            // On, at work: the restart waits for its work to end (restart.rs). Off: none waits; a
            // process launched with the opt-in restarts at the next message.
            st.bypass_restart = if on && proc.is_some() && !now { BypassRestart::Waiting } else { BypassRestart::None };
            (proc.is_some(), now, !on && st.mode == BYPASS_MODE)
        };
        tracing::info!(session = %self.id, on, restart, now, "bypass opt-in changed");
        let message = match (on, restart, now) {
            // The restart's own notice says the rest.
            (true, true, true) => "Bypass permissions is on for this chat.".to_string(),
            (true, true, false) => format!(
                "Bypass permissions is on for this chat. The chat restarts once its work is done. {APPROVALS_ASKED_AGAIN}"
            ),
            (false, true, _) => format!(
                "Bypass permissions is off for this chat. The chat restarts at your next message. {APPROVALS_ASKED_AGAIN}"
            ),
            (true, false, _) => "Bypass permissions is on for this chat from its next launch.".to_string(),
            (false, false, _) => "Bypass permissions is off for this chat.".to_string(),
        };
        self.shared.publish(vec![
            app_event(
                &self.id,
                EventKind::Other("bypassChanged".into()),
                json!({ "optIn": on, "restartAtNextMessage": restart && !now }),
            ),
            notice(&self.id, if on { "bypassOn" } else { "bypassOff" }, "notice", message),
        ]);
        let restarted = now && self.shared.restart_for_bypass(&by).await;
        if leave_bypass && let Err(e) = self.change_mode(&by, "default").await {
            // The restart at the next message drops the flag anyway.
            tracing::info!(session = %self.id, error = %e, "leaving Bypass for Manual was refused");
        }
        Ok(BypassOptIn {
            opt_in: on,
            restart_at_next_message: restart && !restarted,
            permission_mode: self.permission_mode(),
        })
    }
}
