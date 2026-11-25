//! The restart at the next message: a process that was launched with another bypass opt-in, with
//! other extension choices, or before the account's servers and plugins changed, ends when the
//! user sends a message and nothing in it may be lost; the send then launches a new one with
//! `--resume`. Nothing restarts without the user's message, and a busy process takes it as it is.

use super::*;

/// Every restart or close of a chat's process that Monolith performs says this (L21).
pub(super) const APPROVALS_ASKED_AGAIN: &str = "Approvals you gave in this chat will be asked again.";

impl ChatShared {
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
