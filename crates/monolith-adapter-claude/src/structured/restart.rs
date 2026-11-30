//! The restart at the next message: a process that was launched with another bypass opt-in, with
//! other extension choices, or before the account's servers and plugins changed, ends when the
//! user sends a message and nothing in it may be lost; the send then launches a new one with
//! `--resume`. A busy process takes the message as it is.
//!
//! Bypass does not wait for the message where it need not: the user's "Turn on" of the opt-in, or
//! a pick of Bypass in an opted-in chat, restarts a process launched without the opt-in's flag on
//! that click while nothing in it may be lost ([`ChatShared::restart_for_bypass`]), so the mode
//! applies at once. Nothing restarts without one of these clicks or the user's message.

use super::*;

/// Every restart or close of a chat's process that Monolith performs says this.
pub(super) const APPROVALS_ASKED_AGAIN: &str = "Approvals you gave in this chat will be asked again.";

impl ChatShared {
    /// Bypass now (module docs): a running process launched without the chat's opt-in, which may
    /// close (no turn, card, control request, background task or schedule), ends, and a new one
    /// resumes the conversation with the opt-in's flag and the chat's mode, on the user's click.
    /// The caller holds `launch_lock`. False when there is no such process or it may not close
    /// now: it restarts at the next message then. A relaunch the CLI refuses is the chat's error,
    /// as at a send; the next message launches again.
    pub(super) async fn restart_for_bypass(self: &Arc<Self>, by: &UserAction) -> bool {
        let Some(proc) = self.current() else { return false };
        let due = {
            let st = lock(&self.state);
            st.bypass_opt_in && !proc.bypass.opted_in && self.close_facts(&st, &proc).may_close()
        };
        if !due {
            return false;
        }
        proc.stop_requested.store(true, Ordering::Release);
        tracing::info!(session = %self.id, by = by.command(), "restarting the chat on the user's click for Bypass");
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
