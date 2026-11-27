//! What a chat loaded (docs/design/extensions.md): the MCP servers' status for an open Context
//! view (decision D1 (a), ADR 0009) and the MCP actions of a click.
//!
//! - A Context view reads `mcp_status` when it opens, when its window comes back and after each
//!   finished turn, and every 5 s while it stays open and a server is pending, for 60 s at most
//!   ([`MCP_VIEW_EVERY`], [`MCP_VIEW_WINDOW`]). The UI calls on that schedule
//!   ([`ChatSession::mcp_view`]); the process's [`McpWatch`] refuses every other call without a
//!   write, and the subtype's 2 s floor bounds the opens. The launch's own reads are
//!   [`super::launch_reads`].
//! - Reconnect (`mcp_reconnect`) and Turn on (`mcp_toggle`, only enabling, and only for a server
//!   the CLI itself reports as off) are the user's clicks ([`UserAction`]); each is followed by
//!   one `mcp_status` with the click's grant, and the view's schedule restarts from the click.
//!   Turning a server off is a choice of the chat ([`super::choices`]): the CLI records a toggle
//!   for the whole project in its own state file, so it is never sent to turn one off.
//! - The answer becomes `mcpStatusChanged` (only when the servers differ from the chat's last
//!   one), with `config` reduced to names ([`stream::extensions::mcp_status`]) and with when
//!   each server connected ([`ServerBook`]), and teaches the mapper which server each tool
//!   belongs to.

use std::collections::HashSet;

use super::*;

/// While a server is pending, an open view reads `mcp_status` this often.
pub const MCP_VIEW_EVERY: Duration = Duration::from_secs(5);
/// After this long from the open (or the last click), an open view reads nothing more.
pub const MCP_VIEW_WINDOW: Duration = Duration::from_secs(60);

fn ms(d: Duration) -> i64 {
    i64::try_from(d.as_millis()).unwrap_or(i64::MAX)
}

/// One process's `mcp_status` schedule for an open Context view (D1).
#[derive(Debug, Default)]
pub(super) struct McpWatch {
    /// When the view opened (or the last MCP click), if it did.
    opened: Option<Timestamp>,
    /// When the view (or the click) last read.
    read: Option<Timestamp>,
    /// The last answer had a pending server.
    pending: bool,
}

impl McpWatch {
    /// A view opened (or a click read the status) at `at`: the schedule starts over.
    pub(super) fn open(&mut self, at: Timestamp) {
        self.opened = Some(at);
        self.read = Some(at);
    }

    /// When the next follow-up may go out: a server was pending and the window is still open then.
    fn next(&self) -> Option<Timestamp> {
        let (opened, read) = (self.opened?, self.read?);
        let next = read.0.saturating_add(ms(MCP_VIEW_EVERY));
        (self.pending && next < opened.0.saturating_add(ms(MCP_VIEW_WINDOW))).then_some(Timestamp(next))
    }

    /// Whether a follow-up read may go out at `at`; counts it when it may.
    fn due(&mut self, at: Timestamp) -> bool {
        let window = self.opened.is_some_and(|o| at.0 < o.0.saturating_add(ms(MCP_VIEW_WINDOW)));
        let due = window && self.next().is_some_and(|next| next <= at);
        if due {
            self.read = Some(at);
        }
        due
    }

    /// How long until the next follow-up may go out, if one may.
    fn next_in(&self, at: Timestamp) -> Option<u64> {
        u64::try_from(self.next()?.0.saturating_sub(at.0).max(0)).ok()
    }

    /// An answer came: whether a server is still pending.
    fn answered(&mut self, pending: bool) {
        self.pending = pending;
    }
}

/// When a server connected, and how long it took where that was seen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Connection {
    at: Timestamp,
    started_in: Option<i64>,
}

/// What the chat's CLI said about its MCP servers: the rows of the last `mcpStatusChanged`, and of
/// the current process which servers are connected since when.
#[derive(Debug, Default)]
pub(super) struct ServerBook {
    last: Option<Vec<Value>>,
    /// The process the facts below are about.
    generation: u64,
    connected: HashMap<String, Connection>,
    /// The servers this process reported as pending.
    pending: HashSet<String>,
    /// The last click on a server (Reconnect, Turn on): its next connection counts from there.
    clicked: HashMap<String, Timestamp>,
}

impl ServerBook {
    fn of(&mut self, generation: u64) -> &mut ServerBook {
        if self.generation != generation {
            let last = self.last.take();
            *self = ServerBook { last, generation, ..ServerBook::default() };
        }
        self
    }

    fn connect(&mut self, name: &str, process_start: Timestamp, at: Timestamp) -> Connection {
        let since = self.clicked.get(name).copied().unwrap_or(process_start);
        let started_in = self.pending.contains(name).then(|| (at.0 - since.0).max(0));
        *self.connected.entry(name.to_string()).or_insert(Connection { at, started_in })
    }

    fn pends(&mut self, name: &str) {
        if self.pending.len() < stream::extensions::MAX_SERVERS * 2 {
            self.pending.insert(name.to_string());
        }
    }

    /// A process's `mcp_status` answer: the rows get since when their servers are connected.
    /// Whether they differ from the last ones.
    fn answered(&mut self, generation: u64, process_start: Timestamp, rows: &mut [Value], at: Timestamp) -> bool {
        let book = self.of(generation);
        for row in rows.iter_mut() {
            let word = |key: &str| row.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
            let (name, status) = (word("name"), word("status"));
            if status != "connected" {
                book.connected.remove(&name);
                if status == "pending" {
                    book.pends(&name);
                }
                continue;
            }
            let c = book.connect(&name, process_start, at);
            row["connectedAt"] = json!(c.at.0);
            if let Some(ms) = c.started_in {
                row["startedInMs"] = json!(ms);
            }
        }
        let changed = book.last.as_deref() != Some(&*rows);
        if changed {
            book.last = Some(rows.to_vec());
        }
        changed
    }

    /// An init's servers: one that is connected already is so since the init.
    fn init(&mut self, generation: u64, process_start: Timestamp, servers: &[Value], at: Timestamp) {
        let book = self.of(generation);
        for server in servers {
            let word = |key: &str| server.get(key).and_then(Value::as_str);
            match (word("name"), word("status")) {
                (Some(name), Some("connected")) => {
                    book.connect(name, process_start, at);
                }
                (Some(name), Some("pending")) => book.pends(name),
                _ => {}
            }
        }
    }

    /// A click on a server: what connects next is a new connection.
    fn click(&mut self, generation: u64, server: &str, at: Timestamp) {
        let book = self.of(generation);
        book.connected.remove(server);
        book.clicked.insert(server.to_string(), at);
    }

    fn status(&self, server: &str) -> Option<&str> {
        self.last.as_ref()?.iter().find(|r| r["name"] == server)?.get("status")?.as_str()
    }
}

/// What a Context view's call did ([`ChatSession::mcp_view`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct McpViewRead {
    /// `mcp_status` was written now.
    pub asked: bool,
    /// When the view may call again (a server is pending and the window is open), else `None`.
    pub next_in_ms: Option<u64>,
}

impl ChatShared {
    /// An `mcp_status` answer: the mapper learns the tool lists, the watch whether a server
    /// is pending, and `mcpStatusChanged` goes out when the servers changed. Whether a server
    /// is pending.
    pub(super) fn mcp_answered(&self, proc: &Proc, reply: &Value, trigger: &str) -> bool {
        let mut servers = stream::extensions::mcp_status(reply);
        let pending = stream::extensions::any_pending(&servers);
        lock(&self.mapper).learn_mcp_status(&servers);
        lock(&proc.mcp_watch).answered(pending);
        let changed = lock(&self.servers).answered(proc.generation, proc.started_at, &mut servers, now());
        tracing::debug!(session = %self.id, servers = servers.len(), changed, trigger, "mcp status");
        if changed {
            self.publish(vec![app_event(
                &self.id,
                EventKind::McpStatusChanged,
                json!({ "servers": servers, "trigger": trigger }),
            )]);
        }
        pending
    }

    /// An init among the process's events: its servers' states.
    pub(super) fn note_init_servers(&self, proc: &Proc, events: &[Event]) {
        let Some(init) = stream::init_event(events) else { return };
        if let Some(servers) = init.payload["mcpServers"].as_array() {
            lock(&self.servers).init(proc.generation, proc.started_at, servers, init.ts);
        }
    }

    /// A server the chat's CLI reported and that Monolith may act on: `unknownServer` for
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
    /// The read of a Context view the user opened and that is on screen (D1 (a)): `opened` when
    /// it opens, its window comes back, a turn ended or the user's Try again (one `mcp_status`),
    /// else a follow-up the answer's `next_in_ms` asked for. Anything else writes nothing. Nothing
    /// goes out while no process is ready. An error: Claude Code did not answer the request it
    /// was written (refused, timed out) or does not offer it; nothing follows up on it.
    pub async fn mcp_view(&self, by: &ViewOpen, opened: bool) -> Result<McpViewRead, CoreError> {
        let Some(proc) = self.ready_proc() else { return Ok(McpViewRead::default()) };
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
                // Refused by the floor before a write: what the last answer said still holds.
                Err(ControlError::TooSoon) => {}
                Err(e) => {
                    let e = self.refusal(ControlSubtype::McpStatus, e);
                    tracing::debug!(session = %self.id, error = %e, "mcp status failed");
                    return Err(e);
                }
            }
        }
        Ok(McpViewRead { asked, next_in_ms: lock(&proc.mcp_watch).next_in(now()) })
    }

    /// Turns on an MCP server that Claude Code itself keeps off for the project (its own list,
    /// `status: disabled`), on the user's click; then one `mcp_status` as part of the same
    /// click. Refused without a write: `notRunning`, `unknownServer` (no server of that name is
    /// off), `policyLocked`.
    pub async fn mcp_enable(&self, by: &UserAction, server: &str) -> Result<McpViewRead, CoreError> {
        self.shared.live_proc()?;
        if lock(&self.shared.servers).status(server) != Some("disabled") {
            return Err(policy("unknownServer", "this chat's Claude Code reported no MCP server of that name as off"));
        }
        self.mcp_action(by, server, UserRequest::McpEnable { server: server.to_string() }).await
    }

    /// Connects an MCP server again (`mcp_reconnect`), on the user's click (Reconnect, Restart,
    /// or the end of its sign-in); then one `mcp_status` as part of the same click.
    pub async fn mcp_reconnect(&self, by: &UserAction, server: &str) -> Result<McpViewRead, CoreError> {
        self.mcp_action(by, server, UserRequest::McpReconnect { server: server.to_string() }).await
    }

    async fn mcp_action(&self, by: &UserAction, server: &str, request: UserRequest) -> Result<McpViewRead, CoreError> {
        let proc = self.shared.live_proc()?;
        self.shared.actionable_server(server)?;
        let subtype = request.subtype();
        tracing::info!(session = %self.id, by = by.command(), subtype = subtype.wire(), "mcp action");
        lock(&self.shared.servers).click(proc.generation, server, now());
        let timeout = self.shared.options.chat_control_timeout;
        self.shared.client(&proc).user(by, request, timeout).await.map_err(|e| self.refusal(subtype, e))?;
        self.status_after(by, &proc).await;
        Ok(McpViewRead { asked: true, next_in_ms: lock(&proc.mcp_watch).next_in(now()) })
    }

    /// Part of a click that changes servers: what they report now; an open view's schedule
    /// starts over (a reconnect is pending for a while).
    pub(super) async fn status_after(&self, by: &UserAction, proc: &Arc<Proc>) {
        lock(&proc.mcp_watch).open(now());
        let timeout = self.shared.options.chat_control_timeout;
        match self.shared.client(proc).read(ReadGrant::from(by), ReadRequest::McpStatus, timeout).await {
            Ok(reply) => {
                self.shared.mcp_answered(proc, &reply, "action");
            }
            Err(ControlError::NotOffered(_)) => {}
            Err(e) => {
                let e = self.refusal(ControlSubtype::McpStatus, e);
                tracing::debug!(session = %self.id, error = %e, "mcp status after the click failed");
            }
        }
    }

    /// The MCP server names and sources this chat's CLI reported, for the desktop's checks
    /// (the sign-in's folder): `(name, source)` of a known server, else `None`.
    pub fn mcp_server(&self, server: &str) -> Option<(String, Option<String>)> {
        let m = lock(&self.shared.mapper);
        m.mcp_tools().knows(server).then(|| (server.to_string(), m.mcp_tools().source_of(server).map(str::to_string)))
    }

    /// The latest `mcp_status` rows of this chat (`McpServerView`), if any was read.
    pub fn mcp_servers(&self) -> Option<Vec<Value>> {
        lock(&self.shared.servers).last.clone()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const S: i64 = 1_000;

    /// D1: on open, then every 5 s while a server is pending, never after 60 s.
    #[test]
    fn an_open_view_follows_the_schedule_while_a_server_is_pending() {
        let mut w = McpWatch::default();
        assert!(!w.due(Timestamp(0)), "nothing before the view opened");
        assert_eq!(w.next_in(Timestamp(0)), None);
        w.open(Timestamp(0));
        w.answered(true);
        assert_eq!(w.next_in(Timestamp(0)), Some(5_000));
        assert!(!w.due(Timestamp(4 * S)), "too early");
        assert_eq!(w.next_in(Timestamp(4_500)), Some(500));
        let mut reads = Vec::new();
        for at in 0..200 {
            if w.due(Timestamp(at * S)) {
                reads.push(at);
            }
        }
        assert_eq!(reads, (1..12).map(|n| n * 5).collect::<Vec<_>>(), "every 5 s, the last before 60 s");
        assert_eq!(w.next_in(Timestamp(55 * S)), None, "the window closes first");
        // A late call reads once and the next one counts from it.
        let mut w = McpWatch::default();
        w.open(Timestamp(0));
        w.answered(true);
        assert!(w.due(Timestamp(17 * S)));
        assert!(!w.due(Timestamp(18 * S)));
        assert_eq!(w.next_in(Timestamp(18 * S)), Some(4_000));
        assert!(!w.due(Timestamp(61 * S)), "the window closed");
    }

    #[test]
    fn nothing_is_due_once_no_server_is_pending_or_the_window_closed() {
        let mut w = McpWatch::default();
        w.open(Timestamp(0));
        w.answered(false);
        assert!(!w.due(Timestamp(5 * S)));
        assert_eq!(w.next_in(Timestamp(0)), None);
        // A pending server after a click: the schedule restarts from the click.
        w.open(Timestamp(90 * S));
        w.answered(true);
        assert_eq!(w.next_in(Timestamp(90 * S)), Some(5_000));
        assert!(w.due(Timestamp(95 * S)));
        w.answered(false);
        assert!(!w.due(Timestamp(100 * S)), "connected: stop");
        // The follow-ups keep to the subtype's floor (2 s).
        assert!(MCP_VIEW_EVERY >= ControlSubtype::McpStatus.min_interval().unwrap());
    }

    fn row(name: &str, status: &str) -> Value {
        json!({ "name": name, "status": status })
    }

    /// Of one server: when it connected and how long that took.
    fn facts(row: &Value) -> (Option<i64>, Option<i64>) {
        (row["connectedAt"].as_i64(), row["startedInMs"].as_i64())
    }

    #[test]
    fn a_server_is_connected_since_it_was_first_seen_so() {
        let mut book = ServerBook::default();
        let start = Timestamp(1_000);
        let mut first = vec![row("a", "pending"), row("b", "connected"), row("c", "failed")];
        assert!(book.answered(1, start, &mut first, Timestamp(1_200)));
        assert_eq!(facts(&first[0]), (None, None));
        assert_eq!(facts(&first[1]), (Some(1_200), None), "its start was not seen");
        assert_eq!(facts(&first[2]), (None, None));
        // The same answer is no change; a connected one keeps its values.
        let mut same = vec![row("a", "pending"), row("b", "connected"), row("c", "failed")];
        assert!(!book.answered(1, start, &mut same, Timestamp(1_700)));
        let mut later = vec![row("a", "connected"), row("b", "connected"), row("c", "failed")];
        assert!(book.answered(1, start, &mut later, Timestamp(3_000)));
        assert_eq!(facts(&later[0]), (Some(3_000), Some(2_000)), "from the process's start");
        assert_eq!(facts(&later[1]), (Some(1_200), None));
        assert!(!book.answered(1, start, &mut later.clone(), Timestamp(9_000)));
        assert_eq!(book.status("c"), Some("failed"));
        assert_eq!(book.status("nope"), None);
    }

    #[test]
    fn a_new_process_and_a_click_start_over() {
        let mut book = ServerBook::default();
        let mut rows = vec![row("a", "pending")];
        book.answered(1, Timestamp(0), &mut rows, Timestamp(100));
        let mut rows = vec![row("a", "connected")];
        book.answered(1, Timestamp(0), &mut rows, Timestamp(400));
        // Reconnect: the next connection is a new one, counted from the click.
        book.click(1, "a", Timestamp(10_000));
        let mut rows = vec![row("a", "connected")];
        assert!(book.answered(1, Timestamp(0), &mut rows, Timestamp(10_300)));
        assert_eq!(facts(&rows[0]), (Some(10_300), Some(300)));
        // Another process: nothing of the last one holds, and what is not seen starting has no time.
        let mut rows = vec![row("a", "connected")];
        assert!(book.answered(2, Timestamp(20_000), &mut rows, Timestamp(20_900)));
        assert_eq!(facts(&rows[0]), (Some(20_900), None));
    }

    #[test]
    fn an_init_that_says_connected_is_when_it_connected() {
        let mut book = ServerBook::default();
        book.init(1, Timestamp(0), &[row("a", "connected"), row("b", "pending")], Timestamp(700));
        let mut rows = vec![row("a", "connected"), row("b", "connected")];
        book.answered(1, Timestamp(0), &mut rows, Timestamp(1_500));
        assert_eq!(facts(&rows[0]), (Some(700), None));
        assert_eq!(facts(&rows[1]), (Some(1_500), Some(1_500)), "the init reported it pending");
        // A server that fails later and comes back is connected since it came back.
        let mut rows = vec![row("a", "failed"), row("b", "connected")];
        book.answered(1, Timestamp(0), &mut rows, Timestamp(5_000));
        let mut rows = vec![row("a", "connected"), row("b", "connected")];
        book.answered(1, Timestamp(0), &mut rows, Timestamp(6_000));
        assert_eq!(facts(&rows[0]), (Some(6_000), None));
        assert_eq!(facts(&rows[1]), (Some(1_500), Some(1_500)));
    }
}
