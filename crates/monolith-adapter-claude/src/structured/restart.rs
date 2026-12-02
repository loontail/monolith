//! The restart at the next message: a process that was launched with another bypass opt-in, with
//! other extension choices, or before the account's servers and plugins changed, ends when the
//! user sends a message and nothing in it may be lost; the send then launches a new one with
//! `--resume`. A busy process takes the message as it is.
//!
//! Bypass does not wait for the message (hard constraint 7: per chat, after the opt-in in
//! Monolith's own UI): the user's "Turn on" of the opt-in, or a pick of Bypass in an opted-in chat,
//! restarts a process launched without the opt-in's flag on that click while nothing in it may be
//! lost ([`ChatShared::restart_for_bypass`]), so the mode applies at once. A process at work (a
//! turn, a card, a task) is not cut short: the restart waits for its work to end and then runs by
//! itself, once ([`ChatShared::bypass_restart_due`]), as that click's own consequence. It writes
//! nothing to the CLI (stdin closes; the new process resumes the conversation). Nothing else
//! restarts without the user's message.

use super::*;

/// Every restart or close of a chat's process that Monolith performs says this.
pub(super) const APPROVALS_ASKED_AGAIN: &str = "Approvals you gave in this chat will be asked again.";

impl ChatShared {
    /// Bypass now (module docs): a running process launched without the chat's opt-in, which may
    /// close (no turn, card, control request, background task or schedule), ends, and a new one
    /// resumes the conversation with the opt-in's flag and the chat's mode, on the user's click.
    /// The caller holds `launch_lock`. False when there is no such process or it may not close
    /// now: the restart waits for its work to end then. A relaunch the CLI refuses is the chat's
    /// error, as at a send; the next message launches again.
    pub(super) async fn restart_for_bypass(self: &Arc<Self>, by: &UserAction) -> bool {
        self.restart_with_flag(by.command()).await
    }

    /// The restart that waited for the process's work, now that it may close: taken once by the
    /// process's reader loop, which runs it on a task of its own ([`ChatShared::restart_waiting`]).
    pub(super) fn bypass_restart_due(&self, proc: &Proc) -> bool {
        let mut st = lock(&self.state);
        let due = st.bypass_restart == BypassRestart::Waiting
            && st.bypass_opt_in
            && !proc.bypass.opted_in
            && self.close_facts(&st, proc).may_close();
        if due {
            st.bypass_restart = BypassRestart::Running;
        }
        due
    }

    /// The waiting restart ([`ChatShared::bypass_restart_due`]); a send meanwhile may have
    /// restarted the process already, and then nothing happens. Boxed: the reader loop of the
    /// process it ends spawns it, and the relaunch spawns the next loop.
    pub(super) fn restart_waiting(self: Arc<Self>) -> std::pin::Pin<Box<dyn Future<Output = ()> + Send>> {
        Box::pin(async move {
            let _one = self.launch_lock.lock().await;
            if !self.restart_with_flag("after its work").await {
                let mut st = lock(&self.state);
                if st.bypass_restart == BypassRestart::Running {
                    st.bypass_restart = BypassRestart::None;
                }
            }
        })
    }

    async fn restart_with_flag(self: &Arc<Self>, by: &'static str) -> bool {
        let Some(proc) = self.current() else { return false };
        let due = {
            let mut st = lock(&self.state);
            if !st.bypass_opt_in || proc.bypass.opted_in {
                false
            } else if self.close_facts(&st, &proc).may_close() {
                st.bypass_restart = BypassRestart::Running;
                true
            } else {
                // At work: the restart waits for its work to end.
                st.bypass_restart = BypassRestart::Waiting;
                false
            }
        };
        if !due {
            return false;
        }
        proc.stop_requested.store(true, Ordering::Release);
        tracing::info!(session = %self.id, by, "restarting the chat for Bypass");
        self.publish(vec![app_event(
            &self.id,
            EventKind::Notification,
            json!({
                "message": format!("Restarting this chat: Bypass permissions was turned on. {APPROVALS_ASKED_AGAIN}"),
                "level": "notice",
                "source": "monolith",
                "code": "bypassRestart",
            }),
        )]);
        self.close_input(&proc, self.options.stop_grace);
        let mut rx = proc.exited.clone();
        let _ = tokio::time::timeout(self.options.close_wait(), async {
            while !*rx.borrow() {
                if rx.changed().await.is_err() {
                    break;
                }
            }
        })
        .await;
        if let Err(e) = self.ensure_running().await {
            tracing::info!(session = %self.id, error = %e, "the relaunch for Bypass was refused");
            // The next message launches again, with the flag.
            lock(&self.state).bypass_restart = BypassRestart::None;
        }
        true
    }

    /// The restart at the next message (module docs); the caller is the user's send and holds
    /// `launch_lock`. Stdin closes (an end of input; nothing is written) and the job ends the
    /// process after `stop_grace`. One notice says why.
    pub(super) async fn restart_if_needed(&self) {
        let Some(proc) = self.current() else { return };
        let (bypass, tools, may_close) = {
            let st = lock(&self.state);
            let bypass = (proc.bypass.opted_in != st.bypass_opt_in).then_some(st.bypass_opt_in);
            let epoch = self.adapter.tools_epoch(&st.start.profile.id);
            let tools = st.extensions != *lock(&proc.choices) || proc.tools_epoch != epoch;
            (bypass, tools, self.close_facts(&st, &proc).may_close())
        };
        if !may_close || (bypass.is_none() && !tools) {
            return;
        }
        proc.stop_requested.store(true, Ordering::Release);
        let (code, message) = match bypass {
            Some(on) => {
                let state = if on { "on" } else { "off" };
                ("bypassRestart", format!("Restarting this chat: Bypass permissions was turned {state}."))
            }
            None => ("toolsRestart", "Claude Code restarts with the changed tools.".to_string()),
        };
        tracing::info!(session = %self.id, code, "restarting the chat at the user's message");
        self.publish(vec![app_event(
            &self.id,
            EventKind::Notification,
            json!({
                "message": format!("{message} {APPROVALS_ASKED_AGAIN}"),
                "level": "notice",
                "source": "monolith",
                "code": code,
            }),
        )]);
        self.close_input(&proc, self.options.stop_grace);
        let mut rx = proc.exited.clone();
        let _ = tokio::time::timeout(self.options.close_wait(), async {
            while !*rx.borrow() {
                if rx.changed().await.is_err() {
                    break;
                }
            }
        })
        .await;
    }
}
