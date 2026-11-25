//! What a launch reads of its process after `initialize` (ADR 0009, the launch's grant): what the
//! CLI applies (`get_settings`), what its context holds (`get_context_usage`, `summary`), and how
//! its MCP servers come up (`mcp_status`).
//!
//! The servers are watched from the launch on, because only the first answers tell when a server
//! connected: while one is pending, every 500 ms until 3 s after the process started, every second
//! until 10 s, every 2 s until 30 s. The watch ends with the first answer without a pending server,
//! at the end of the process or on a stop. Everything here only reads, is bounded by the process's
//! [`LaunchReads`], and is no activity of the chat: it neither starts the idle ceiling again nor
//! keeps the chat from being closed.

use super::*;

/// How many requests of each kind a launch may send.
#[derive(Debug)]
pub(super) struct LaunchReads {
    settings: u8,
    usage: u8,
    mcp: u8,
}

/// The `mcp_status` requests of one launch, at most.
pub const LAUNCH_MCP_READS: u8 = 24;
/// The launch watch ends this long after the process started.
pub const LAUNCH_WATCH: Duration = Duration::from_secs(30);

impl Default for LaunchReads {
    fn default() -> LaunchReads {
        LaunchReads { settings: 1, usage: 1, mcp: LAUNCH_MCP_READS }
    }
}

impl LaunchReads {
    /// Whether the launch may send one more request of `subtype`; counts it when it may.
    pub(super) fn take(&mut self, subtype: ControlSubtype) -> bool {
        let left = match subtype {
            ControlSubtype::GetSettings => &mut self.settings,
            ControlSubtype::GetContextUsage => &mut self.usage,
            ControlSubtype::McpStatus => &mut self.mcp,
            _ => return false,
        };
        let may = *left > 0;
        *left = left.saturating_sub(1);
        may
    }
}

/// How long the watch waits for its next read, `elapsed` after the process started; `None`: it is
/// over.
fn next_read(elapsed: Duration) -> Option<Duration> {
    let step = match elapsed.as_millis() {
        0..3_000 => Duration::from_millis(500),
        3_000..10_000 => Duration::from_secs(1),
        10_000..30_000 => Duration::from_secs(2),
        _ => return None,
    };
    (elapsed + step <= LAUNCH_WATCH).then_some(step)
}

impl ChatShared {
    /// The launch's reads (module docs). A probe has its own `mcp_status` reads and needs no
    /// usage ([`crate::extprobe`]).
    pub(super) async fn launch_reads(&self, proc: &Arc<Proc>) {
        let settings = async {
            let Some(grant) = ReadGrant::launch(proc, ControlSubtype::GetSettings) else { return };
            if let Some(effective) = self.read_settings(proc, grant).await {
                self.publish(vec![app_event(
                    &self.id,
                    EventKind::Other("settingsReported".into()),
                    effective.payload(),
                )]);
            }
        };
        if self.probe {
            return settings.await;
        }
        tokio::join!(settings, self.launch_usage(proc), self.launch_watch(proc));
    }

    async fn launch_usage(&self, proc: &Arc<Proc>) {
        let Some(grant) = ReadGrant::launch(proc, ControlSubtype::GetContextUsage) else { return };
        let timeout = self.options.chat_control_timeout;
        match self.client(proc).read(grant, ReadRequest::GetContextUsage, timeout).await {
            Ok(reply) => self.publish(vec![app_event(
                &self.id,
                EventKind::ContextUsageReported,
                stream::usage::context_usage(&reply),
            )]),
            Err(e) => tracing::debug!(session = %self.id, error = %e, "the launch's context usage failed"),
        }
    }

    async fn launch_watch(&self, proc: &Arc<Proc>) {
        let timeout = self.options.chat_control_timeout;
        while !proc.is_ending() {
            let Some(grant) = ReadGrant::launch(proc, ControlSubtype::McpStatus) else { return };
            match self.client(proc).read(grant, ReadRequest::McpStatus, timeout).await {
                Ok(reply) => {
                    if !self.mcp_answered(proc, &reply, "launch") {
                        return;
                    }
                }
                Err(e) => {
                    tracing::debug!(session = %self.id, error = %e, "the launch watch ended");
                    return;
                }
            }
            let elapsed = now().0.saturating_sub(proc.started_at.0);
            let Some(wait) = next_read(Duration::from_millis(u64::try_from(elapsed).unwrap_or(0))) else { return };
            let mut exited = proc.exited.clone();
            tokio::select! {
                () = tokio::time::sleep(wait) => {}
                _ = exited.wait_for(|ended| *ended) => return,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 500 ms to 3 s, 1 s to 10 s, 2 s to 30 s, and never after that; with the first read at most
    /// [`LAUNCH_MCP_READS`].
    #[test]
    fn the_watch_slows_down_and_ends() {
        for first in [0, 20, 480, 2_700, 2_999, 9_500, 29_000, 30_000, 45_000] {
            let mut elapsed = Duration::from_millis(first);
            let mut reads = 1;
            while let Some(wait) = next_read(elapsed) {
                let at = elapsed.as_millis();
                let want = if at < 3_000 {
                    500
                } else if at < 10_000 {
                    1_000
                } else {
                    2_000
                };
                assert_eq!(wait.as_millis(), want, "{at} ms");
                elapsed += wait;
                reads += 1;
            }
            assert!(elapsed <= LAUNCH_WATCH.max(Duration::from_millis(first)), "{first}: {elapsed:?}");
            assert!(reads <= LAUNCH_MCP_READS, "{first}: {reads}");
        }
    }

    #[test]
    fn a_launch_has_one_budget_per_kind() {
        let mut left = LaunchReads::default();
        assert!(left.take(ControlSubtype::GetSettings) && !left.take(ControlSubtype::GetSettings));
        assert!(left.take(ControlSubtype::GetContextUsage) && !left.take(ControlSubtype::GetContextUsage));
        let reads = (0..100).filter(|_| left.take(ControlSubtype::McpStatus)).count();
        assert_eq!(reads, usize::from(LAUNCH_MCP_READS));
        for other in ControlSubtype::ALL {
            assert!(!left.take(*other), "{other:?}");
        }
    }
}
