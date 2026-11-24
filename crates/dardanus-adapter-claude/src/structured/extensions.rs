//! What a chat loaded (W3-02a; docs/design/extensions.md): the MCP servers' status for an
//! open Extensions view (decision D1 (a), ADR 0009) and the MCP actions of a click.
//!
//! - An Extensions view (the panel's tab, the Session popover) reads `mcp_status` when it
//!   opens, and while it stays open and a server is pending at 2, 5 and 15 s after that,
//!   then never ([`MCP_WATCH_STEPS`], [`MCP_WATCH_WINDOW`]). The UI calls on that schedule
//!   ([`ChatSession::mcp_view`]); the process's [`McpWatch`] refuses every other call
//!   without a write, and the subtype's 2 s floor bounds the opens.
//! - Turn off or on (`mcp_toggle`) and Reconnect (`mcp_reconnect`) are the user's clicks
//!   ([`UserAction`]); each is followed by one `mcp_status` with the click's grant, and the
//!   view's schedule restarts from the click.
//! - The answer becomes `mcpStatusChanged` (only when the servers differ from the chat's
//!   last one), with `config` reduced to names ([`stream::extensions::mcp_status`]), and
//!   teaches the mapper which server each tool belongs to.

use super::*;

/// When an open Extensions view reads `mcp_status` again, after it opened, while a server
/// is pending (D1: 2, 5 and 15 s).
pub const MCP_WATCH_STEPS: [Duration; 3] = [Duration::from_secs(2), Duration::from_secs(5), Duration::from_secs(15)];
/// After this long from the open, an open view reads nothing more.
pub const MCP_WATCH_WINDOW: Duration = Duration::from_secs(20);

fn ms(d: Duration) -> i64 {
    i64::try_from(d.as_millis()).unwrap_or(i64::MAX)
}

/// One process's `mcp_status` schedule for an open Extensions view (D1).
#[derive(Debug, Default)]
pub(super) struct McpWatch {
    /// When the view opened (or the last MCP click), if it did.
    opened: Option<Timestamp>,
    /// The next step of [`MCP_WATCH_STEPS`].
    next: usize,
    /// The last answer had a pending server.
    pending: bool,
}

impl McpWatch {
    /// A view opened (or a click read the status) at `at`: the schedule starts over.
    pub(super) fn open(&mut self, at: Timestamp) {
        self.opened = Some(at);
        self.next = 0;
    }

    /// Whether a follow-up read may go out at `at`: a server was pending, the window is
    /// open and a step's time has come (the steps whose time passed are used up).
    fn due(&mut self, at: Timestamp) -> bool {
        let Some(opened) = self.opened else { return false };
        let elapsed = at.0.saturating_sub(opened.0);
        if !self.pending || elapsed >= ms(MCP_WATCH_WINDOW) {
            return false;
        }
        let mut due = false;
        while self.next < MCP_WATCH_STEPS.len() && elapsed >= ms(MCP_WATCH_STEPS[self.next]) {
            self.next += 1;
            due = true;
        }
        due
    }

    /// How long until the next follow-up may go out, if one may.
    fn next_in(&self, at: Timestamp) -> Option<u64> {
        let opened = self.opened?;
        if !self.pending || self.next >= MCP_WATCH_STEPS.len() {
            return None;
        }
        let elapsed = at.0.saturating_sub(opened.0);
        let wait = ms(MCP_WATCH_STEPS[self.next]).saturating_sub(elapsed).max(0);
        u64::try_from(wait).ok()
    }

    /// An answer came: whether a server is still pending.
    fn answered(&mut self, pending: bool) {
        self.pending = pending;
    }
}

/// What an Extensions view's call did ([`ChatSession::mcp_view`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct McpViewRead {
    /// `mcp_status` was written now.
    pub asked: bool,
    /// When the view may call again (a server is pending and a step is left), else `None`.
    pub next_in_ms: Option<u64>,
}

impl ChatShared {
    /// An `mcp_status` answer: the mapper learns the tool lists, the watch whether a server
    /// is pending, and `mcpStatusChanged` goes out when the servers changed.
    pub(super) fn mcp_answered(&self, proc: &Proc, reply: &Value, trigger: &str) {
        let servers = stream::extensions::mcp_status(reply);
        lock(&self.mapper).learn_mcp_status(&servers);
        lock(&proc.mcp_watch).answered(stream::extensions::any_pending(&servers));
        let changed = {
            let mut last = lock(&self.mcp_last);
            let changed = last.as_ref() != Some(&servers);
            if changed {
                *last = Some(servers.clone());
            }
            changed
        };
        tracing::debug!(session = %self.id, servers = servers.len(), changed, trigger, "mcp status");
        if changed {
            self.publish(vec![app_event(
                &self.id,
                EventKind::McpStatusChanged,
                json!({ "servers": servers, "trigger": trigger }),
            )]);
        }
    }

    /// A server the chat's CLI reported and that Dardanus may act on: `unknownServer` for
    /// any other name, `policyLocked` where the managed policy owns it (C8): with
    /// `mcpRestricted`, servers of the `managed` or `enterprise` source; with
    /// `extensionsReadOnly`, plugin servers.
    fn actionable_server(&self, server: &str) -> Result<(), CoreError> {
        let source = {
            let m = lock(&self.mapper);
            if server.is_empty() || server.len() > 200 || !m.mcp_tools().knows(server) {
                return Err(policy("unknownServer", "this chat's Claude Code reported no MCP server of that name"));
            }
            m.mcp_tools().source_of(server).map(str::to_string)
        };
        let view = lock(&self.policy).clone();
        let locked = view.is_some_and(|p| match source.as_deref() {
            Some("managed" | "enterprise") => p.has(PolicyEffect::McpRestricted),
            Some("plugin") => p.has(PolicyEffect::ExtensionsReadOnly),
            _ => false,
        });
        if locked {
            return Err(policy("policyLocked", "your organization's policy manages this MCP server"));
        }
        Ok(())
    }
}

impl ChatSession {
    /// The read of an Extensions view the user opened and that is on screen (D1 (a)):
    /// `opened` when it opens (one `mcp_status`), then the follow-ups the answer's
    /// `next_in_ms` asks for, at 2, 5 and 15 s after the open while a server is pending.
    /// Anything else writes nothing. Nothing goes out while no process is ready.
    pub async fn mcp_view(&self, by: &ViewOpen, opened: bool) -> McpViewRead {
        let Some(proc) = self.ready_proc() else { return McpViewRead::default() };
        let go = {
            let mut watch = lock(&proc.mcp_watch);
            if opened {
                watch.open(now());
                true
            } else {
                watch.due(now())
            }
        };
        let mut asked = false;
        if go {
            tracing::debug!(session = %self.id, view = by.view(), opened, "mcp status for a view");
            let timeout = self.shared.options.chat_control_timeout;
            match self.shared.client(&proc).read(ReadGrant::from(by), ReadRequest::McpStatus, timeout).await {
                Ok(reply) => {
                    asked = true;
                    self.shared.mcp_answered(&proc, &reply, "view");
                }
                // Refused before a write (the floor, or a CLI that does not offer it).
                Err(ControlError::TooSoon | ControlError::NotOffered(_)) => {}
                Err(e) => {
                    asked = true;
                    let e = self.refusal(ControlSubtype::McpStatus, e);
                    tracing::debug!(session = %self.id, error = %e, "mcp status failed");
                }
            }
        }
        McpViewRead { asked, next_in_ms: lock(&proc.mcp_watch).next_in(now()) }
    }

    /// Turns an MCP server off or on in the running CLI (`mcp_toggle`), on the user's
    /// click; then one `mcp_status` as part of the same click. Refused without a write:
    /// `notRunning`, `unknownServer`, `policyLocked`.
    // V2 (extensions.md §8 item 3): whether the CLI remembers this for the project.
    pub async fn mcp_toggle(&self, by: &UserAction, server: &str, enabled: bool) -> Result<McpViewRead, CoreError> {
        let request = UserRequest::McpToggle { server: server.to_string(), enabled };
        self.mcp_action(by, server, request).await
    }

    /// Connects an MCP server again (`mcp_reconnect`), on the user's click (Reconnect, or
    /// the end of its sign-in); then one `mcp_status` as part of the same click.
    pub async fn mcp_reconnect(&self, by: &UserAction, server: &str) -> Result<McpViewRead, CoreError> {
        let request = UserRequest::McpReconnect { server: server.to_string() };
        self.mcp_action(by, server, request).await
    }

    async fn mcp_action(&self, by: &UserAction, server: &str, request: UserRequest) -> Result<McpViewRead, CoreError> {
        let proc = self.shared.live_proc()?;
        self.shared.actionable_server(server)?;
        let subtype = request.subtype();
        tracing::info!(session = %self.id, by = by.command(), subtype = subtype.wire(), "mcp action");
        let timeout = self.shared.options.chat_control_timeout;
        let client = self.shared.client(&proc);
        client.user(by, request, timeout).await.map_err(|e| self.refusal(subtype, e))?;
        // The same click: what the servers report now, and an open view's schedule starts
        // over (a reconnect is pending for a while).
        lock(&proc.mcp_watch).open(now());
        match client.read(ReadGrant::from(by), ReadRequest::McpStatus, timeout).await {
            Ok(reply) => self.shared.mcp_answered(&proc, &reply, "action"),
            Err(ControlError::NotOffered(_)) => {}
            Err(e) => {
                let e = self.refusal(ControlSubtype::McpStatus, e);
                tracing::debug!(session = %self.id, error = %e, "mcp status after the action failed");
            }
        }
        Ok(McpViewRead { asked: true, next_in_ms: lock(&proc.mcp_watch).next_in(now()) })
    }

    /// The MCP server names and sources this chat's CLI reported, for the desktop's checks
    /// (the sign-in's folder): `(name, source)` of a known server, else `None`.
    pub fn mcp_server(&self, server: &str) -> Option<(String, Option<String>)> {
        let m = lock(&self.shared.mapper);
        m.mcp_tools().knows(server).then(|| (server.to_string(), m.mcp_tools().source_of(server).map(str::to_string)))
    }

    /// The latest `mcp_status` rows of this chat (`McpServerView`), if any was read.
    pub fn mcp_servers(&self) -> Option<Vec<Value>> {
        lock(&self.shared.mcp_last).clone()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const S: i64 = 1_000;

    /// D1: on open, then at 2, 5 and 15 s while a server is pending, never after 20 s.
    #[test]
    fn an_open_view_follows_the_schedule_while_a_server_is_pending() {
        let mut w = McpWatch::default();
        assert!(!w.due(Timestamp(0)), "nothing before the view opened");
        assert_eq!(w.next_in(Timestamp(0)), None);
        w.open(Timestamp(0));
        w.answered(true);
        assert_eq!(w.next_in(Timestamp(0)), Some(2_000));
        assert!(!w.due(Timestamp(S)), "too early");
        assert_eq!(w.next_in(Timestamp(S + 500)), Some(500));
        assert!(w.due(Timestamp(2 * S)), "2 s");
        assert!(!w.due(Timestamp(2 * S + 1)), "used up");
        assert_eq!(w.next_in(Timestamp(2 * S)), Some(3_000));
        assert!(w.due(Timestamp(5 * S)), "5 s");
        assert!(!w.due(Timestamp(9 * S)));
        assert!(w.due(Timestamp(15 * S)), "15 s");
        assert_eq!(w.next_in(Timestamp(15 * S)), None, "no step left");
        assert!(!w.due(Timestamp(19 * S)));
        assert!(!w.due(Timestamp(25 * S)), "the window closed");
        // Late calls use up the missed steps at once: one read, not three.
        let mut w = McpWatch::default();
        w.open(Timestamp(0));
        w.answered(true);
        assert!(w.due(Timestamp(16 * S)));
        assert!(!w.due(Timestamp(17 * S)));
        assert!(!w.due(Timestamp(21 * S)));
    }

    #[test]
    fn nothing_is_due_once_no_server_is_pending_or_the_window_closed() {
        let mut w = McpWatch::default();
        w.open(Timestamp(0));
        w.answered(false);
        assert!(!w.due(Timestamp(2 * S)));
        assert_eq!(w.next_in(Timestamp(0)), None);
        // A pending server after a click: the schedule restarts from the click.
        w.open(Timestamp(30 * S));
        w.answered(true);
        assert_eq!(w.next_in(Timestamp(30 * S)), Some(2_000));
        assert!(w.due(Timestamp(32 * S)));
        w.answered(false);
        assert!(!w.due(Timestamp(35 * S)), "connected: stop");
        // The window is 20 s even with steps left.
        let mut w = McpWatch::default();
        w.open(Timestamp(0));
        w.answered(true);
        assert!(!w.due(Timestamp(20 * S)));
        const { assert!(MCP_WATCH_WINDOW.as_secs() == 20) };
        assert_eq!(MCP_WATCH_STEPS.map(|d| d.as_secs()), [2, 5, 15]);
        // The steps keep to the subtype's floor (2 s).
        let floor = ControlSubtype::McpStatus.min_interval().unwrap();
        assert!(MCP_WATCH_STEPS[0] >= floor);
        assert!(MCP_WATCH_STEPS.windows(2).all(|p| p[1] - p[0] >= floor));
    }
}
