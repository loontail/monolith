//! The chat's processes: opening a chat, the launch (trust gate, flags, spawn, the
//! `initialize` handshake), the stdout and stderr readers, the per-process task with its
//! timers (card expiry, the idle ceiling), the exit cleanup, and the user's send, Stop
//! and process end.

use super::*;
use crate::hooks_config;
use crate::plugin::HOOK_EVENTS;

/// How long app exit waits in total for every chat to end after their stdin closed, before
/// the job ends what is left (BT-15).
pub const EXIT_GRACE: Duration = Duration::from_millis(2500);

/// How long a send or launch waits for a process whose input is closed but that has not
/// ended yet, before it says Claude Code is finishing background work (BT-14). The job ends
/// such a process after `stop_grace` ([`ChatShared::close_input`]).
pub const BACKGROUND_WORK_WAIT: Duration = Duration::from_secs(2);

/// What the shared close predicate looks at (roadmap W2-03, W2-10; [`CloseFacts::may_close`]).
/// The idle ceiling, "Stop idle chats of <account>" (BT-10) and automatic eviction close a
/// chat's process only while it holds. Data Monolith does not have counts as busy.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CloseFacts {
    /// A process runs, answered its launch (ready) and is not ending already.
    pub running: bool,
    /// A turn runs (a message was sent and its result has not come).
    pub turn: bool,
    /// Open cards (permission, question, plan, elicitation).
    pub open_cards: usize,
    /// Control requests Monolith sent that wait for their response.
    pub control_requests: usize,
    /// The last `background_tasks_changed` set, ambient tasks included.
    pub background_tasks: usize,
    /// Of that set, the ambient tasks (watchers; they count, BT-14).
    pub ambient_tasks: usize,
    /// Backgrounded tasks of the CLI's registry still running (`task_started` without its
    /// end), in case the set has not caught up.
    pub running_tasks: usize,
    /// Pending wakeups and session crons that have not expired (W2-10).
    pub scheduled: usize,
    /// A scheduling result Monolith could not read: a job may be pending.
    pub schedule_unknown: bool,
    /// The CLI's own session state says `running` or `requires_action` (P15 cross-check).
    pub cli_busy: bool,
}

impl CloseFacts {
    /// No turn, no open card, no pending control request, no background task (ambient
    /// included), no wakeup or session cron that may be pending, and the CLI does not say
    /// it runs (brief §11).
    pub fn may_close(&self) -> bool {
        self.quiet() && self.held_by().is_empty()
    }

    /// Nothing the user waits for: a running process with no turn, card or pending control
    /// request (background work may still run).
    pub fn quiet(&self) -> bool {
        self.running && !self.turn && self.open_cards == 0 && self.control_requests == 0
    }

    /// What keeps a quiet chat's process: `background` (tasks), `watcher` (ambient tasks),
    /// `schedule` (wakeups and crons, known or not) and `cliBusy` (only the CLI's state).
    pub fn held_by(&self) -> Vec<&'static str> {
        let mut out = Vec::new();
        if self.background_tasks > self.ambient_tasks || self.running_tasks > 0 {
            out.push("background");
        }
        if self.ambient_tasks > 0 {
            out.push("watcher");
        }
        if self.scheduled > 0 || self.schedule_unknown {
            out.push("schedule");
        }
        if out.is_empty() && self.cli_busy {
            out.push("cliBusy");
        }
        out
    }

    /// What archiving would stop (chat.md 2.15, "Stop and archive?"): `turn` (a turn, or a card
    /// that waits), then what [`CloseFacts::held_by`] names. A control request on its way is not
    /// work of the user's: it ends with the process, and the next start applies what it asked.
    pub fn work(&self) -> Vec<&'static str> {
        let held = self.held_by();
        if !self.turn && self.open_cards == 0 {
            return held;
        }
        // The CLI says it runs because of the turn.
        std::iter::once("turn").chain(held.into_iter().filter(|h| *h != "cliBusy")).collect()
    }
}

/// The chat's background facts at a process start or end: nothing of the last process holds.
fn reset_background(st: &mut ChatState) {
    st.background = 0;
    st.ambient = 0;
    st.running_tasks = 0;
    st.schedule.clear();
    st.schedule_unknown = false;
    st.cli_busy = false;
    st.held_noted = false;
}

/// The idle-ceiling note's text (`idleCeilingHeld.message`; the UI shows its own words).
fn held_message(reasons: &[&str]) -> String {
    let why = match reasons.first().copied() {
        Some("schedule") => "a loop is scheduled",
        Some("watcher") => "a watcher is running",
        Some("background") => "background work is running",
        _ => "Claude Code reports it is still working",
    };
    format!("This chat stays open past its idle time: {why}.")
}

/// Polls every future until all are done (app exit and "Stop idle chats" wait for many
/// chats at once, not one after the other).
pub(crate) async fn join_all<F: std::future::Future>(futures: Vec<F>) {
    let mut futures: Vec<Option<std::pin::Pin<Box<F>>>> = futures.into_iter().map(|f| Some(Box::pin(f))).collect();
    std::future::poll_fn(|cx| {
        let mut pending = false;
        for slot in &mut futures {
            if let Some(f) = slot {
                if f.as_mut().poll(cx).is_ready() {
                    *slot = None;
                } else {
                    pending = true;
                }
            }
        }
        if pending { std::task::Poll::Pending } else { std::task::Poll::Ready(()) }
    })
    .await;
}

/// App exit (BT-15): every chat's stdin closes at once (an end of input; nothing is
/// written), then they get `grace` in total to end, then the job ends what is left. With
/// `by` (the user's confirmed quit), a chat whose turn runs gets the control-protocol
/// interrupt first, as Stop does. Returns how many processes the job had to end.
pub async fn end_all(chats: &[Arc<ChatSession>], by: Option<&UserAction>, grace: Duration) -> usize {
    let started = tokio::time::Instant::now();
    join_all(chats.iter().map(|c| c.end_input(by)).collect()).await;
    let left = grace.saturating_sub(started.elapsed());
    join_all(chats.iter().map(|c| c.wait_stopped(left)).collect()).await;
    let left: Vec<&Arc<ChatSession>> = chats.iter().filter(|c| c.is_running()).collect();
    for chat in &left {
        tracing::warn!(session = %chat.id, "the chat did not end within the exit grace; ending it through the job");
    }
    join_all(left.iter().map(|c| c.terminate_process()).collect::<Vec<_>>()).await;
    left.len()
}

/// The user's stop of several chats at once (an account's sign-out, after its dialog): each says
/// that it was stopped, then they end as [`end_all`] ends them.
pub async fn stop_all(chats: &[Arc<ChatSession>], by: &UserAction, grace: Duration) -> usize {
    for chat in chats.iter().filter(|c| c.is_running()) {
        tracing::info!(session = %chat.id, by = by.command(), "stopping a chat of the account");
        chat.shared.publish(vec![app_event(&chat.id, EventKind::Other("stopRequested".into()), json!({}))]);
    }
    end_all(chats, Some(by), grace).await
}

/// A bounded tail of stderr (never stored raw; an excerpt explains a failed start).
#[derive(Default)]
pub(super) struct Tail {
    lines: std::collections::VecDeque<String>,
}

impl Tail {
    pub(super) fn push(&mut self, line: String) {
        if line.trim().is_empty() {
            return;
        }
        if self.lines.len() >= STDERR_LINES {
            self.lines.pop_front();
        }
        self.lines.push_back(stream::truncate(&line, 2000).0.to_string());
    }

    /// The last few lines, cleaned and redacted, for an error message.
    pub(super) fn excerpt(&self) -> Option<String> {
        let last: Vec<&str> = self.lines.iter().rev().take(5).map(String::as_str).collect();
        if last.is_empty() {
            return None;
        }
        let text = last.into_iter().rev().collect::<Vec<_>>().join("\n");
        let text = monolith_core::redact::redact(&stream::clean_text(&text)).into_owned();
        Some(stream::truncate(&text, 1000).0.to_string())
    }
}

/// What one stdout line became on the reader thread.
enum Line {
    Json(Value),
    Invalid,
    TooLong(usize),
}

/// Reads stdout as NDJSON with a per-line cap (blocking thread).
fn read_lines(file: File, tx: mpsc::Sender<Line>) {
    let mut reader = BufReader::with_capacity(1 << 16, file);
    let mut buf: Vec<u8> = Vec::new();
    let mut dropping = false;
    let mut dropped = 0usize;
    loop {
        let chunk = match reader.fill_buf() {
            Ok([]) | Err(_) => break,
            Ok(c) => c,
        };
        let (take, end) = match chunk.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        if dropping {
            dropped += take;
        } else if buf.len() + take > stream::MAX_LINE_BYTES {
            dropping = true;
            dropped = buf.len() + take;
            buf.clear();
        } else {
            buf.extend_from_slice(&chunk[..take]);
        }
        reader.consume(take);
        if end {
            let line = if dropping {
                dropping = false;
                Line::TooLong(std::mem::take(&mut dropped))
            } else {
                let text = String::from_utf8_lossy(&buf);
                let t = text.trim();
                if t.is_empty() {
                    buf.clear();
                    continue;
                }
                match serde_json::from_str::<Value>(t) {
                    Ok(v) => Line::Json(v),
                    Err(_) => Line::Invalid,
                }
            };
            buf.clear();
            if tx.blocking_send(line).is_err() {
                return;
            }
        }
    }
}

/// The bytes of one stderr line that are kept; the tail cuts its lines shorter still.
const STDERR_LINE_BYTES: usize = 8 << 10;

/// Keeps the last stderr lines (blocking thread); nothing is logged. It reads to the end however
/// much the CLI writes, keeping only the start of each line: a pipe nobody reads any more would
/// stall the CLI's next write or fail it.
fn read_stderr(file: impl Read, tail: Arc<Mutex<Tail>>) {
    let mut reader = BufReader::with_capacity(1 << 16, file);
    let mut line: Vec<u8> = Vec::new();
    let keep = |line: &mut Vec<u8>, part: &[u8]| {
        let room = STDERR_LINE_BYTES.saturating_sub(line.len());
        line.extend_from_slice(&part[..part.len().min(room)]);
    };
    loop {
        let chunk = match reader.fill_buf() {
            Ok([]) | Err(_) => break,
            Ok(c) => c,
        };
        let read = chunk.len();
        for part in chunk.split_inclusive(|b| *b == b'\n') {
            match part.strip_suffix(b"\n") {
                Some(done) => {
                    keep(&mut line, done);
                    lock(&tail).push(String::from_utf8_lossy(&line).trim_end().to_string());
                    line.clear();
                }
                None => keep(&mut line, part),
            }
        }
        reader.consume(read);
    }
    if !line.is_empty() {
        lock(&tail).push(String::from_utf8_lossy(&line).trim_end().to_string());
    }
}

/// T10: the chat started under another identity pin of its profile than the one it has
/// now (the stored fingerprints only; nothing new is read). A chat of a profile without a
/// pin has none and is not refused.
fn identity_changed(start: &StartSession) -> bool {
    match (&start.session.started_identity, &start.profile.identity_pin) {
        (Some(started), Some(pin)) => crate::identity::pin_fingerprint(pin) != *started,
        _ => false,
    }
}

impl ClaudeAdapter {
    /// Opens a chat: no process yet ([`ChatSession::launch`] or the first
    /// [`ChatSession::send`] starts one).
    pub fn open_chat(self: &Arc<Self>, req: ChatRequest) -> Result<ChatSession, AdapterError> {
        let start = req.start;
        if !crate::plugin::is_safe_id(start.session.id.as_str()) {
            return Err(AdapterError::Invalid(format!("session id {:?}", start.session.id)));
        }
        if !start.profile.id.is_valid() || start.session.profile_id != start.profile.id {
            return Err(AdapterError::Invalid("the session does not belong to this profile".into()));
        }
        check_chat_options(&start)?;
        let first = start.session.vendor_sessions.first().map(|v| v.vendor_session_id.clone());
        let vendor = match start.session.current_vendor_session() {
            Some(v) => Some(
                vendor::session_id(&v.vendor_session_id)
                    .ok_or_else(|| AdapterError::Invalid("the conversation id is not a UUID".into()))?,
            ),
            None => None,
        };
        if first.is_none() {
            return Err(AdapterError::Invalid("a chat needs a conversation id assigned by Monolith".into()));
        }
        let id = start.session.id.clone();
        let profile = start.profile.id.clone();
        let mode = start.permission_mode.clone().unwrap_or_else(|| "default".to_string());
        let shared = Arc::new(ChatShared {
            id: id.clone(),
            adapter: Arc::clone(self),
            bus: EventBus::new(id.clone()),
            state: Mutex::new(ChatState {
                start,
                trusted: req.trusted_fingerprint,
                vendor,
                mode,
                mode_pending: 0,
                proc: None,
                generation: 0,
                launching: false,
                ultracode: req.ultracode,
                bypass_opt_in: req.bypass_opt_in,
                add_dirs: merge_folders(&[], &req.add_dirs),
                extensions: req.extensions,
                status: "exited",
                reason: None,
                pending: HashMap::new(),
                turn_running: false,
                interrupt_sent: false,
                background: 0,
                ambient: 0,
                running_tasks: 0,
                schedule: Vec::new(),
                schedule_unknown: false,
                cli_busy: false,
                held_noted: false,
                queued: Vec::new(),
                last_total_cost: None,
                last_activity: now(),
                closed: false,
                faulted: false,
                hold_error: false,
                cost_known: !req.resume,
                queue: Default::default(),
            }),
            mapper: Mutex::new(StreamMapper::new(id.clone())),
            launch_lock: tokio::sync::Mutex::new(()),
            options_lock: tokio::sync::Mutex::new(()),
            options: self.config.session.clone(),
            seq: AtomicU64::new(0),
            cli_version: Mutex::new(String::new()),
            timer_wakeups: AtomicU64::new(0),
            policy: Mutex::new(None),
            progress: Mutex::new(stream::ProgressFrames::default()),
            commands: Mutex::new(stream::extensions::CommandFold::default()),
            outputs: Mutex::new(HashMap::new()),
            read_rates: Mutex::new(HashMap::new()),
            servers: Mutex::new(Default::default()),
            probe: req.probe,
        });
        Ok(ChatSession { id, profile, shared })
    }
}

impl ChatShared {
    /// Starts a process if none runs (the caller holds `launch_lock`).
    pub(super) async fn ensure_running(self: &Arc<Self>) -> Result<Arc<Proc>, CoreError> {
        if let Some(p) = self.current() {
            let ending = *p.exited.borrow()
                || !p.input.is_open()
                || p.stop_requested.load(Ordering::Acquire)
                || p.child.wait(Some(Duration::ZERO)).is_some();
            if !ending {
                return Ok(p);
            }
            // Its cleanup releases the conversation lock the next launch needs. A process
            // that ended already is cleaning up (bounded); one that still runs with its input
            // closed is finishing background work: a short wait, then the user is told and
            // may stop it (BT-14), instead of a long wait and `conversationOpen`. The job
            // ends it after the grace.
            let ended = *p.exited.borrow() || p.child.wait(Some(Duration::ZERO)).is_some();
            let wait = if ended { Duration::from_secs(20) } else { BACKGROUND_WORK_WAIT };
            let mut rx = p.exited.clone();
            let _ = tokio::time::timeout(wait, async {
                while !*rx.borrow() {
                    if rx.changed().await.is_err() {
                        break;
                    }
                }
            })
            .await;
            if !*p.exited.borrow() && p.child.wait(Some(Duration::ZERO)).is_none() {
                return Err(policy(
                    "backgroundWork",
                    "Claude Code is finishing background work in this chat; stop it to continue",
                ));
            }
        }
        self.launch_now().await
    }

    /// Waits (at most `chat_ready_wait`) until the process is ready; refused when it was refused or
    /// ended meanwhile.
    async fn settled_launch(&self, proc: &Proc) -> Result<(), CoreError> {
        if !*proc.ready.borrow() {
            let mut rx = proc.ready.subscribe();
            let mut exited = proc.exited.clone();
            let _ = tokio::time::timeout(self.options.chat_ready_wait, async {
                loop {
                    if *rx.borrow() || *exited.borrow() {
                        break;
                    }
                    tokio::select! {
                        r = rx.changed() => if r.is_err() { break },
                        r = exited.changed() => if r.is_err() { break },
                    }
                }
            })
            .await;
        }
        {
            let st = lock(&self.state);
            if st.hold_error {
                let reason = st.reason.clone().unwrap_or_else(|| "notRunning".into());
                return Err(policy(&reason, "the chat's process was refused or ended before it could take anything"));
            }
        }
        if *proc.exited.borrow() {
            return Err(policy("notRunning", "the chat's process ended before it could take anything"));
        }
        Ok(())
    }

    async fn launch_now(self: &Arc<Self>) -> Result<Arc<Proc>, CoreError> {
        let (target, profile) = {
            let st = lock(&self.state);
            if st.closed {
                return Err(policy("notRunning", "the chat was closed"));
            }
            // T10: a chat never continues silently under another sign-in of its account.
            // Refused before anything happens: no event, no process, no write.
            if identity_changed(&st.start) {
                return Err(policy(
                    "chatIdentityChanged",
                    "this chat started under a different sign-in of this account; it stays readable but cannot continue under the current one",
                ));
            }
            // W3-12: a branch whose fork failed never tries again (its own conversation was
            // never made; a launch now could only continue the parent's).
            if st.start.session.fork.as_ref().is_some_and(|f| f.failed) {
                return Err(policy(
                    "forkFailed",
                    "Claude Code did not branch this chat's conversation; it stays readable, branch the original again",
                ));
            }
            // A move the CLI did not take (accounts-settings.md 6.6.5): nothing runs until it is
            // undone.
            if st.start.session.moves.last().is_some_and(|m| m.state == MoveState::Failed) {
                return Err(policy(
                    "continueFailed",
                    "Claude Code did not continue this chat's conversation here; undo the move to go on",
                ));
            }
            (st.vendor.clone(), st.start.profile.clone())
        };
        // BT-07: `--resume` only when the conversation has a transcript; otherwise the same
        // id again with `--session-id` (a process that ended before its first message left
        // none, and neither does a `/clear` before the next message). A chat whose own
        // conversation has none yet forks what it continues: a pending move's copy in this
        // account (6.6.3), or a branch's parent (W3-12).
        let adapter = Arc::clone(&self.adapter);
        let resume = tokio::task::spawn_blocking(move || {
            let dir = adapter.account_config_dir(&profile)?;
            target.filter(|id| vendor::has_transcript(&dir, id))
        })
        .await
        .unwrap_or(None);
        let fork = match &resume {
            Some(_) => None,
            None => {
                let st = lock(&self.state);
                let s = &st.start.session;
                match s.pending_move() {
                    Some(m) => m.source_vendor_session.clone(),
                    None => s.pending_fork().map(|f| f.parent_vendor_session.clone()),
                }
            }
        };
        let (req, trusted, ultracode, choices) = {
            let mut st = lock(&self.state);
            st.launching = true;
            st.hold_error = false;
            let mut out = Vec::new();
            self.refresh(&mut st, &mut out);
            drop(st);
            self.publish(out);
            let st = lock(&self.state);
            let mut start = st.start.clone();
            start.permission_mode = Some(st.mode.clone());
            (LaunchRequest { start, resume, fork }, st.trusted.clone(), st.ultracode, st.extensions.clone())
        };
        let result = self.spawn(req, trusted, ultracode, choices).await;
        let mut out = Vec::new();
        let mut st = lock(&self.state);
        st.launching = false;
        match &result {
            Ok(p) => {
                st.proc = Some(Arc::clone(p));
                st.turn_running = false;
                st.interrupt_sent = false;
                reset_background(&mut st);
                st.last_activity = now();
                self.refresh(&mut st, &mut out);
            }
            Err(e) => {
                let code = e.code();
                self.set_error(&mut st, code, &mut out);
            }
        }
        drop(st);
        self.publish(out);
        result.map_err(AdapterError::into_core)
    }

    async fn spawn(
        self: &Arc<Self>,
        req: LaunchRequest,
        trusted: Option<String>,
        ultracode: bool,
        choices: monolith_core::ExtensionChoices,
    ) -> Result<Arc<Proc>, AdapterError> {
        // Monolith's trust gate (spec §1): what the folder runs, against what the user
        // trusted. Checked on every launch, resumes included; a resume also covers the mods
        // in the conversation's own mods folder, which load without asking (SDK-30).
        let cwd_source = req
            .start
            .worktree
            .as_ref()
            .map_or_else(|| req.start.project.path.clone(), monolith_core::Worktree::chat_dir);
        let cwd = crate::adapter::normalize_cwd(&cwd_source)?;
        // A fork resumes the parent's conversation, so the parent's session mods load (W3-12).
        let mods = req
            .resume
            .as_deref()
            .or(req.fork.as_deref())
            .and_then(crate::vendor::session_id)
            .and_then(|id| self.adapter.account_config_dir(&req.start.profile).map(|dir| (dir, id)));
        let report = tokio::task::spawn_blocking(move || {
            let report = trust::inspect(&cwd);
            match mods {
                Some((dir, id)) => report.with_session_mods(trust::session_mods(&dir, &id)),
                None => report,
            }
        })
        .await
        .map_err(|e| AdapterError::Io(e.to_string()))?;
        if let Some(item) = report.blocking() {
            return Err(AdapterError::ProjectCredentialHelper(format!("{} in {}", item.name, item.source)));
        }
        if trusted.as_deref() != Some(report.launch_fingerprint().as_str()) {
            return Err(AdapterError::TrustRequired);
        }

        let mut extra: Vec<(String, String)> =
            STREAM_ENV.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect();
        extra.extend(crate::env::worktree_port_env(req.start.worktree.as_ref()));
        // Ultracode with a level of its own goes in the generated settings.
        let settings_ultracode = ultracode && req.start.effort.is_some();
        let tools_epoch = self.adapter.tools_epoch(&req.start.profile.id);
        let prepared = self.adapter.prepare(&req, &extra, settings_ultracode, Some(&choices)).await?;
        let own_hooks = self.own_hook_events(prepared.hook_route, &req.start.profile, report.items).await;
        // The mode, model and bypass opt-in as the user wants them now: a change made while
        // `prepare` ran (seconds: detection, `auth status`) is not lost (BT-04). Then the
        // policy may turn Auto into Manual, and Bypass needs the opt-in's flag (ADR 0011).
        let (mode, model, opted_in) = {
            let st = lock(&self.state);
            (st.mode.clone(), st.start.model.clone(), st.bypass_opt_in)
        };
        let mut probe = req.start.clone();
        (probe.permission_mode, probe.model) = (Some(mode.clone()), model.clone());
        check_chat_options(&probe)?;
        let bypass =
            crate::bypass::BypassLaunch::resolve(opted_in, crate::bypass::block(&req.start, Some(&prepared.policy)));
        let (mode, mut policy_events) = self.launch_policy(&prepared.policy, &mode);
        let (mode, bypass_events) = self.launch_bypass(&bypass, &mode);
        policy_events.extend(bypass_events);
        let mut args: Vec<String> = STREAM_FLAGS.iter().map(|s| (*s).to_string()).collect();
        args.extend(prepared.session_args());
        // The project's folders and the chat's own, on every launch (resumes too); `--add-dir` is
        // variadic, so a flag follows it.
        let mut given = self.adapter.project_folders(&req.start.project.id);
        given.extend(lock(&self.state).add_dirs.iter().cloned());
        let (folders, skipped) = crate::adapter::add_dir_args(&given);
        if !skipped.is_empty() {
            tracing::warn!(session = %self.id, skipped = skipped.len(), "chat folders left out of the launch");
        }
        let passed: Vec<&String> = folders.iter().skip(1).step_by(2).collect();
        let passed = json!(passed);
        args.extend(folders);
        // The opt-in's flag on every launch of an opted-in chat (resumes too).
        args.extend(bypass.args());
        args.extend(["--permission-mode".to_string(), mode.clone()]);
        args.extend(crate::adapter::model_args(model.as_deref(), prepared.resumed));
        args.extend(effort_args(req.start.effort.as_deref(), ultracode));
        args.extend(crate::adapter::thinking_display_args(self.adapter.thinking_summaries()));
        if let Some(bad) = args.iter().find(|a| FORBIDDEN_FLAGS.contains(&a.as_str())) {
            return Err(AdapterError::Invalid(format!("{bad} is never passed")));
        }
        crate::bypass::check_args(&args, bypass.flag).map_err(AdapterError::Invalid)?;
        let crate::adapter::Prepared {
            hub,
            session_id,
            cwd,
            vendor_id,
            resumed,
            fork,
            cli,
            guard,
            cli_hold,
            bridge_rx,
            runtime_dir,
            generated,
            child_env,
            undo,
            policy,
            hook_route,
            checklist,
            tool_env,
            ..
        } = prepared;
        // The fork continues a moved chat's conversation, not a branch's parent.
        let moved = fork.is_some() && req.start.session.pending_move().is_some();
        let config = PipeConfig::new(cli.exe.clone(), args, child_env.into_pairs(), cwd.clone());
        let child = tokio::task::spawn_blocking(move || PipeChild::spawn(&config))
            .await
            .map_err(|e| AdapterError::Io(e.to_string()))?
            .map_err(|e| AdapterError::Spawn(e.to_string()))?;
        drop(cli_hold);
        undo.disarm();
        *lock(&self.cli_version) = cli.version.to_string();

        let child = Arc::new(child);
        let pid = child.pid();
        let (stdout, stderr, stdin) = (child.take_stdout(), child.take_stderr(), child.take_stdin());
        let input = match super::input::Input::start(stdin, pid) {
            Ok(input) => input,
            Err(e) => {
                child.terminate();
                hub.unsubscribe(&session_id);
                remove_runtime_dir(&runtime_dir);
                return Err(AdapterError::Io(e.to_string()));
            }
        };
        let (exit_tx, exit_rx) = watch::channel(false);
        let (ready_tx, _ready_rx) = watch::channel(false);
        lock(&self.mapper).hooks_launched(own_hooks);
        let generation = {
            let mut st = lock(&self.state);
            st.generation += 1;
            // The launch's mode (the policy may have turned Auto into Manual), unless the
            // user's own change is on its way (BT-04).
            if st.mode_pending == 0 {
                st.mode.clone_from(&mode);
            }
            st.generation
        };
        let proc = Arc::new(Proc {
            generation,
            started_at: now(),
            pid,
            child: Arc::clone(&child),
            input,
            outgoing: Mutex::new(HashMap::new()),
            ready: ready_tx,
            exited: exit_rx,
            stop_requested: AtomicBool::new(false),
            idle_exit: AtomicBool::new(false),
            refused: AtomicBool::new(false),
            refused_by: std::sync::OnceLock::new(),
            stderr: Arc::new(Mutex::new(Tail::default())),
            runtime_files: generated.clone(),
            files_checked_at: Mutex::new(now()),
            tampered: AtomicBool::new(false),
            initialize_id: self.next_id("init"),
            launch_reads: Mutex::new(Default::default()),
            view_reads: Mutex::new(Default::default()),
            mcp_watch: Mutex::new(Default::default()),
            capabilities: Mutex::new(None),
            capture: Capture::open(&self.adapter.config.paths, &self.id),
            bypass,
            hook_route,
            cwd: cwd.clone(),
            tool_env,
            tool_env_changed: AtomicBool::new(false),
            choices: Mutex::new(choices.clone()),
            tools_epoch,
            fork: fork.clone().map(|source| ForkLaunch { source, own: vendor_id.clone(), moved }),
            fork_checked: AtomicBool::new(false),
        });
        let (line_tx, line_rx) = mpsc::channel::<Line>(1024);
        let (code_tx, code_rx) = oneshot::channel::<Option<u32>>();
        let threads = (|| -> std::io::Result<()> {
            if let Some(out) = stdout {
                std::thread::Builder::new()
                    .name(format!("chat-stdout-{pid}"))
                    .spawn(move || read_lines(out, line_tx))?;
            }
            if let Some(err) = stderr {
                let tail = Arc::clone(&proc.stderr);
                std::thread::Builder::new().name(format!("chat-stderr-{pid}")).spawn(move || read_stderr(err, tail))?;
            }
            let waiter = Arc::clone(&child);
            std::thread::Builder::new().name(format!("chat-exit-{pid}")).spawn(move || {
                let _ = code_tx.send(waiter.wait(None));
            })?;
            Ok(())
        })();
        if let Err(e) = threads {
            child.terminate();
            hub.unsubscribe(&session_id);
            remove_runtime_dir(&runtime_dir);
            return Err(AdapterError::Io(e.to_string()));
        }

        let mut initial = vec![app_event(
            &session_id,
            EventKind::ProcessStarted,
            json!({
                "pid": pid,
                // The account it runs under (W3-04): every chat has one for its whole life.
                "profileId": req.start.profile.id,
                "exe": cli.exe,
                "cliVersion": cli.version.to_string(),
                "vendorSessionId": vendor_id,
                "resumed": resumed,
                "cwd": cwd,
                "permissionMode": mode,
                "model": model,
                "effort": req.start.effort,
                "ultracode": ultracode,
                // This process has the agent's task tools (the setting "Checklist").
                "checklist": checklist,
                "addDirs": passed,
                "forwardSubagentText": FORWARD_SUBAGENT_TEXT,
                "perTaskStopAffordance": PER_TASK_STOP_AFFORDANCE,
                "bypass": bypass.payload(),
                // W3-07: the plugin's Elicitation hook was registered (else no plugin).
                "elicitationHook": hook_route,
                // How many extension choices this launch wrote.
                "extensionChoices": choices.count(),
                // A fork launch: a branch's parent (W3-12), or a moved chat's conversation in
                // this account's copy (`move`, accounts-settings.md 6.6.3).
                "fork": fork.as_ref().map(|source| json!({ "source": source, "move": moved })),
            }),
        )];
        initial.extend(policy_events);
        *lock(&self.policy) = Some(policy);
        self.publish(initial);
        tracing::info!(session = %session_id, pid, resumed, "chat process started");

        let task_shared = Arc::clone(self);
        let task_proc = Arc::clone(&proc);
        tokio::spawn(run(task_shared, task_proc, line_rx, bridge_rx, code_rx, runtime_dir, guard, exit_tx, hub));

        // The launch's protocol handshake (the SDK sends the same): its response marks the
        // process ready and lists the slash commands. `account` is read for
        // `apiKeySource` only.
        self.client(&proc).send_initialize().await;
        Ok(proc)
    }

    /// The launch under the policy read for it (roadmap W2-12): Auto falls back to Manual
    /// where `disableAutoMode` applies (the CLI refuses `--permission-mode auto` there), and
    /// the chat gets a `policyViewChanged` event when the policy differs from the one of its
    /// last launch. Returns the mode to launch with and the events; the view becomes the
    /// chat's once the process started.
    fn launch_policy(&self, view: &PolicyView, mode: &str) -> (String, Vec<Event>) {
        let mut events = Vec::new();
        let changed = match lock(&self.policy).as_ref() {
            Some(last) => !last.same_policy(view),
            None => !view.is_clear(),
        };
        if changed {
            let payload = serde_json::to_value(view).unwrap_or(Value::Null);
            events.push(app_event(&self.id, EventKind::PolicyViewChanged, payload));
        }
        if mode == "auto" && view.has(PolicyEffect::AutoUnavailable) {
            events.push(warning(&self.id, "autoOffByPolicy", "Auto is turned off by policy; this chat runs in Manual"));
            return ("default".to_string(), events);
        }
        (mode.to_string(), events)
    }

    /// Managed `allowManagedPermissionRulesOnly` in the policy of the latest launch: cards
    /// offer no rule-saving options (B2 HOOK-37, SET-25).
    pub(super) fn rules_only(&self) -> bool {
        lock(&self.policy).as_ref().is_some_and(|p| p.has(PolicyEffect::NoRememberRules))
    }

    /// The hook events only Monolith's bridge hook handles in the process that starts: their
    /// frames leave no trace ([`stream::hooks`]). `trusted` is what the project runs.
    async fn own_hook_events(
        &self,
        hook_route: bool,
        profile: &Profile,
        trusted: Vec<trust::TrustItem>,
    ) -> Vec<&'static str> {
        if !hook_route {
            return Vec::new();
        }
        let config_dir = self.adapter.account_config_dir(profile);
        let managed = self.adapter.config.policy.clone();
        let handled = tokio::task::spawn_blocking(move || {
            hooks_config::handled_at_launch(HOOK_EVENTS, config_dir.as_deref(), &managed, &trusted)
        })
        .await
        .unwrap_or_default();
        HOOK_EVENTS.iter().copied().filter(|e| !handled.contains(e)).collect()
    }

    /// An init that loaded plugins: the hook events they handle too are theirs as well.
    async fn note_plugin_hooks(&self, events: &[Event]) {
        let init = stream::init_event(events).filter(|e| e.kind == EventKind::VendorSessionStarted);
        let Some(plugins) = init.and_then(|e| e.payload["loadedPlugins"].as_array()) else { return };
        let paths: Vec<PathBuf> = plugins.iter().filter_map(|p| p["path"].as_str()).map(PathBuf::from).collect();
        let own = lock(&self.mapper).own_hook_events().to_vec();
        if paths.is_empty() || own.is_empty() {
            return;
        }
        let roots: Vec<PathBuf> = {
            let st = lock(&self.state);
            let cwd = st.start.worktree.as_ref().map_or_else(|| st.start.project.path.clone(), |w| w.chat_dir());
            self.adapter.account_config_dir(&st.start.profile).into_iter().chain([cwd]).collect()
        };
        let handled = tokio::task::spawn_blocking(move || hooks_config::handled_by_plugins(&own, &paths, &roots)).await;
        lock(&self.mapper).hooks_also_handled(&handled.unwrap_or_default());
    }

    pub(super) async fn on_line(self: &Arc<Self>, proc: &Arc<Proc>, v: Value) {
        if let Some(c) = &proc.capture {
            c.stdout(&v);
        }
        // W3-12, 6.6.5: what a process the init guard stopped still printed belongs to the
        // source's conversation, not to this chat.
        if matches!(proc.refused_by.get(), Some(&"forkFailed" | &"continueFailed")) {
            return;
        }
        let ts = now();
        let mapped = {
            let mut m = lock(&self.mapper);
            m.map(&v, ts)
        };
        let mut events = mapped.events;
        // Task progress goes out in frames at least 16 ms apart, the latest per task.
        let frame = lock(&self.progress).take(&mut events, ts);
        events.extend(frame);
        // The `/` commands change up to three times while the account's skills load (F12).
        lock(&self.commands).take(&mut events, ts);
        self.keep_attachments(mapped.attachments, &mut events).await;
        self.note_plugin_hooks(&events).await;
        self.note_init_servers(proc, &events);
        let quiet = match &mapped.control {
            Some(ControlIn::Response { request_id, .. }) => {
                lock(&proc.outgoing).get(request_id).is_some_and(|request| request.quiet)
            }
            _ => stream::hooks::is_frame(&v),
        };
        let mut out_after: Vec<Event> = Vec::new();
        let mut refuse: Option<(String, String)> = None;
        let mut settings_lost: Option<String> = None;
        let mut fork_failed = false;
        {
            let mut st = lock(&self.state);
            // Hooks that run in an idle chat and the launch's reads keep its process up no longer.
            if !quiet {
                st.last_activity = ts;
            }
            for sig in &mapped.signals {
                match sig {
                    Signal::Init { session_id, api_key_source, cli_version, capabilities, .. } => {
                        // A turn starts: nothing waits for a turn of its own any more.
                        st.queue.waiting = 0;
                        // W3-12, the init guard: a fork launch that kept the parent's id is
                        // stopped, and nothing of its init is adopted.
                        if self.fork_kept_source(proc, &mut st, session_id.as_deref(), &mut events) {
                            fork_failed = true;
                            continue;
                        }
                        self.adopt_vendor(&mut st, session_id.as_deref(), &mut events, ts);
                        // What this process offers, and the profile's record (gating, the
                        // CLI-version notice).
                        self.note_init(proc, &st, cli_version.as_deref(), capabilities, &mut out_after);
                        match api_key_source {
                            // Refused before the process counts as ready: no send slips in.
                            Some(source) if source != "none" => refuse = Some((source.clone(), "init".into())),
                            _ => {
                                proc.ready.send_replace(true);
                            }
                        }
                    }
                    Signal::Reset { session_id } => {
                        if self.fork_kept_source(proc, &mut st, session_id.as_deref(), &mut events) {
                            fork_failed = true;
                            continue;
                        }
                        self.adopt_vendor(&mut st, session_id.as_deref(), &mut events, ts);
                    }
                    Signal::Activity => {
                        st.queue.waiting = 0;
                        if !st.turn_running {
                            st.turn_running = true;
                        }
                    }
                    Signal::MessageStarted(uuid) => {
                        // E5: a queued message Claude reads now can no longer be taken back;
                        // its bubble joins the conversation here.
                        let before = st.queued.len();
                        st.queued.retain(|q| q.uuid != *uuid);
                        if st.queued.len() < before {
                            events.push(app_event(
                                &self.id,
                                EventKind::Other("messagesStarted".into()),
                                json!({ "itemIds": [uuid] }),
                            ));
                        }
                    }
                    Signal::TurnEnded { failed, total_cost_usd, queued, answered } => {
                        // An open Usage view may read once more (D1, `ViewLedger`).
                        lock(&proc.view_reads).turn_ended();
                        let interrupted = st.interrupt_sent;
                        // Messages waiting for turns of their own keep the chat working (BT-09).
                        st.turn_running = *queued > 0;
                        st.interrupt_sent = false;
                        st.queued.retain(|q| !answered.contains(&q.uuid));
                        if *queued == 0 {
                            st.queued.clear();
                        }
                        let delta = match (total_cost_usd, st.last_total_cost) {
                            (Some(t), Some(last)) if *t >= last => Some(t - last),
                            (Some(t), None) if st.cost_known => Some(*t),
                            _ => None,
                        };
                        if let Some(t) = total_cost_usd {
                            st.last_total_cost = Some(*t);
                        }
                        // What still waits; a Send now's interrupt (W3-08).
                        self.queue_on_result(&mut st, *failed, *queued, &mut events);
                        for e in events.iter_mut() {
                            match e.kind {
                                EventKind::TurnCompleted => {
                                    if let Some(d) = delta {
                                        e.payload["costUsd"] = json!((d * 1_000_000.0).round() / 1_000_000.0);
                                    }
                                }
                                EventKind::TurnFailed if *failed && interrupted => {
                                    crate::stream::interrupted(&mut e.payload);
                                }
                                _ => {}
                            }
                        }
                    }
                    Signal::EmptyResult { total_cost_usd, queued } => {
                        // No turn ended (F6); the running cost it names is where the next
                        // turn's counts from, and what waits keeps the chat working.
                        st.turn_running = *queued > 0;
                        st.queue.waiting = *queued;
                        if let Some(t) = total_cost_usd {
                            st.last_total_cost = Some(*t);
                        }
                    }
                    Signal::PermissionMode(m) => {
                        // Not while the user's own change is on its way (BT-04). Bypass only
                        // while the chat is opted in (ADR 0011).
                        let offered = LAUNCH_PERMISSION_MODES.contains(&m.as_str())
                            || (m == crate::bypass::BYPASS_MODE && st.bypass_opt_in);
                        if offered && st.mode_pending == 0 {
                            st.mode = m.clone();
                        }
                    }
                    Signal::BackgroundTasks { all, ambient } => {
                        st.background = *all;
                        st.ambient = *ambient;
                    }
                    Signal::RunningTasks(n) => st.running_tasks = *n,
                    Signal::Schedule(expiries) => st.schedule.clone_from(expiries),
                    Signal::ScheduleUnknown => st.schedule_unknown = true,
                    Signal::SessionState(state) => st.cli_busy = *state != "idle",
                    Signal::SettingsNotInEffect(text) => {
                        if self.names_own_settings(proc, text) {
                            settings_lost = Some(text.clone());
                        }
                    }
                    Signal::ElicitationComplete { .. } => {}
                }
            }
            // A new hold gets its own note once the last one ended.
            if self.close_facts(&st, proc).may_close() {
                st.held_noted = false;
            }
            self.refresh(&mut st, &mut out_after);
        }
        // W3-07: a confirmed URL-mode elicitation closes its open card (no answer goes back).
        for sig in &mapped.signals {
            if let Signal::ElicitationComplete { server, elicitation_id } = sig {
                self.on_elicitation_complete(proc, server, elicitation_id, &mut out_after);
            }
        }
        events.extend(out_after);
        self.publish(events);
        if fork_failed {
            self.refuse_fork(proc).await;
            return;
        }
        if let Some((source, _)) = refuse {
            self.refuse_api_key(proc, &source, false).await;
            return;
        }
        if let Some(text) = settings_lost {
            self.refuse_settings(proc, &text).await;
            return;
        }
        if let Some(control) = mapped.control {
            self.on_control(proc, control).await;
        }
        if !proc.tampered.load(Ordering::Acquire) {
            self.check_files(proc, false).await;
        }
    }

    pub(super) fn next_deadline(&self, proc: &Proc) -> Option<Timestamp> {
        let st = lock(&self.state);
        let mut next: Option<Timestamp> = None;
        let mut consider = |t: Timestamp| next = Some(next.map_or(t, |n| n.min(t)));
        for c in st.pending.values().filter(|c| c.generation == proc.generation) {
            if let Some(t) = c.expires_at {
                consider(t);
            }
        }
        // The idle ceiling only while the close predicate holds (what `on_timer` closes on);
        // otherwise a past deadline would wake the loop at once, over and over (BT-02).
        // While background work holds a quiet chat, the ceiling's time brings its note once
        // per hold (`held_noted`), and every pending job's expiry (which may let it close).
        let facts = self.close_facts(&st, proc);
        if let Some(idle) = self.options.chat_idle_exit
            && (facts.may_close() || (facts.quiet() && !st.held_noted))
        {
            let ms = i64::try_from(idle.as_millis()).unwrap_or(i64::MAX);
            consider(Timestamp(st.last_activity.0.saturating_add(ms)));
        }
        if proc.tool_env_changed.load(Ordering::Acquire) && facts.may_close() {
            consider(now());
        }
        for t in &st.schedule {
            consider(*t);
        }
        drop(st);
        if let Some(t) = lock(&self.progress).due(now()) {
            consider(t);
        }
        if let Some(t) = lock(&self.commands).due() {
            consider(t);
        }
        if let Some(t) = lock(&self.mapper).hooks_due() {
            consider(t);
        }
        next
    }

    /// The close predicate's facts for `proc` (the caller holds the state lock).
    pub(super) fn close_facts(&self, st: &ChatState, proc: &Proc) -> CloseFacts {
        let current = st.proc.as_ref().is_some_and(|p| p.generation == proc.generation);
        CloseFacts {
            running: current
                && *proc.ready.borrow()
                && !*proc.exited.borrow()
                && !proc.idle_exit.load(Ordering::Acquire)
                && !proc.stop_requested.load(Ordering::Acquire)
                && !proc.refused.load(Ordering::Acquire),
            turn: st.turn_running,
            open_cards: st.pending.len(),
            control_requests: lock(&proc.outgoing).values().filter(|request| !request.quiet).count(),
            background_tasks: st.background,
            ambient_tasks: st.ambient,
            running_tasks: st.running_tasks,
            scheduled: st.schedule.len(),
            schedule_unknown: st.schedule_unknown,
            cli_busy: st.cli_busy,
        }
    }

    /// Closes the process's stdin (an end of input: nothing is written, C4) and has the job
    /// end the process if it is still there after `grace`. The CLI outlives its input for as
    /// long as a background shell runs (V1 Part D: 22 minutes and more, silent, F19), so
    /// nothing waits for it past the grace.
    pub(super) fn close_input(&self, proc: &Arc<Proc>, grace: Duration) {
        // Never waits: a write the CLI does not read stays with the input's writer.
        if !proc.input.close() {
            return;
        }
        let id = self.id.clone();
        let child = Arc::clone(&proc.child);
        let mut exited = proc.exited.clone();
        tokio::spawn(async move {
            let ended = tokio::time::timeout(grace, async {
                while !*exited.borrow() {
                    if exited.changed().await.is_err() {
                        break;
                    }
                }
            })
            .await
            .is_ok();
            if !ended {
                tracing::info!(session = %id, "the process outlived its closed input; ending it through the job");
                child.terminate();
            }
        });
    }

    /// Closes the input of a chat that may close, once; the next message resumes it.
    fn idle_exit(&self, proc: &Arc<Proc>, why: &str) -> Option<Event> {
        if proc.idle_exit.swap(true, Ordering::AcqRel) {
            return None;
        }
        tracing::info!(session = %self.id, why, "closing an idle chat's stdin");
        self.close_input(proc, self.options.stop_grace);
        Some(app_event(&self.id, EventKind::Other("idleExit".into()), json!({})))
    }

    pub(super) async fn on_timer(&self, proc: &Arc<Proc>) {
        self.timer_wakeups.fetch_add(1, Ordering::Relaxed);
        let ts = now();
        let expired: Vec<(RequestId, Card)> = {
            let mut st = lock(&self.state);
            let ids: Vec<RequestId> = st
                .pending
                .iter()
                .filter(|(_, c)| c.generation == proc.generation && c.expires_at.is_some_and(|t| t <= ts))
                .map(|(k, _)| k.clone())
                .collect();
            ids.into_iter().filter_map(|k| st.pending.remove(&k).map(|c| (k, c))).collect()
        };
        let mut out = Vec::new();
        for (id, card) in expired {
            self.refuse_card(proc, &card, "Denied: no answer in time.");
            out.push(app_event(
                &self.id,
                EventKind::InteractionClosed,
                json!({ "requestId": id, "reason": "expired" }),
            ));
        }
        // Progress whose frame is due.
        out.extend(lock(&self.progress).flush_due(ts));
        out.extend(lock(&self.commands).flush_due(ts));
        // Hook runs past the second's cap, counted once.
        out.extend(lock(&self.mapper).flush_hooks(ts));
        // Jobs whose time ran out no longer hold the chat; the idle clock starts again.
        let expired_jobs = lock(&self.mapper).expire_schedule(ts);
        if let Some((event, left)) = expired_jobs {
            let mut st = lock(&self.state);
            st.schedule = left;
            st.last_activity = ts;
            drop(st);
            out.push(event);
        }
        if proc.tool_env_changed.load(Ordering::Acquire) {
            let close = {
                let st = lock(&self.state);
                self.close_facts(&st, proc).may_close()
            };
            if close {
                out.extend(self.idle_exit(proc, "the folder's Git profile changed"));
            }
        }
        if let Some(idle) = self.options.chat_idle_exit {
            let (close, held) = {
                let mut st = lock(&self.state);
                let ms = i64::try_from(idle.as_millis()).unwrap_or(i64::MAX);
                let facts = self.close_facts(&st, proc);
                let past = ts.0 >= st.last_activity.0.saturating_add(ms);
                let held = (past && facts.quiet() && !facts.may_close() && !st.held_noted).then(|| {
                    st.held_noted = true;
                    (facts.held_by(), st.schedule.iter().max().copied())
                });
                (facts.may_close() && past, held)
            };
            if close {
                out.extend(self.idle_exit(proc, "idle ceiling"));
            }
            if let Some((reasons, until)) = held {
                // Extending the ceiling writes nothing; the chat says why it stays open.
                tracing::info!(session = %self.id, ?reasons, "idle ceiling held by background work");
                out.push(app_event(
                    &self.id,
                    EventKind::Other("idleCeilingHeld".into()),
                    json!({ "reasons": reasons, "until": until.map(|t| t.0), "message": held_message(&reasons) }),
                ));
            }
        }
        let mut st = lock(&self.state);
        self.refresh(&mut st, &mut out);
        drop(st);
        self.publish(out);
    }

    /// A handler panicked: open cards are denied, sends are refused from now on.
    pub(super) async fn fault(&self, proc: &Arc<Proc>, what: &str) {
        tracing::error!(session = %self.id, what, "a chat handler panicked");
        {
            let mut st = lock(&self.state);
            if st.faulted {
                return;
            }
            st.faulted = true;
        }
        self.deny_all(proc, "internalError", "Denied: Monolith hit an internal error.").await;
        self.publish(vec![warning(
            &self.id,
            "internalError",
            "Monolith hit an internal error in this chat; stop it and start a new one.",
        )]);
    }
}

/// Exit cleanup that runs even if the task ends early (panic outside a handler).
struct ExitGuard {
    shared: Arc<ChatShared>,
    proc: Arc<Proc>,
    runtime_dir: PathBuf,
    exited_tx: watch::Sender<bool>,
    launch: Option<LaunchGuard>,
    hub: Arc<crate::hub::BridgeHub>,
    done: bool,
}

impl Drop for ExitGuard {
    fn drop(&mut self) {
        if !self.done {
            tracing::error!(session = %self.shared.id, "the chat task ended early; cleaning up");
            {
                let mut st = lock(&self.shared.state);
                st.pending.retain(|_, c| c.generation != self.proc.generation);
                if st.proc.as_ref().is_some_and(|p| p.generation == self.proc.generation) {
                    st.proc = None;
                }
                st.turn_running = false;
            }
            self.hub.unsubscribe(&self.shared.id);
            self.proc.child.terminate();
            let removed = remove_runtime_dir(&self.runtime_dir);
            drop(self.launch.take());
            self.shared.bus.publish(vec![app_event(
                &self.shared.id,
                EventKind::ProcessExited,
                json!({ "exitCode": null, "stopRequested": false, "runtimeRemoved": removed, "internalError": true }),
            )]);
        }
        let _ = self.exited_tx.send(true);
    }
}

async fn sleep_until(deadline: Option<tokio::time::Instant>) {
    match deadline {
        Some(d) => tokio::time::sleep_until(d).await,
        None => std::future::pending::<()>().await,
    }
}

/// Runs `f`; a panic in it faults the chat instead of ending the task.
async fn contained<F: std::future::Future<Output = ()>>(shared: &ChatShared, proc: &Arc<Proc>, what: &str, f: F) {
    let mut f = Box::pin(f);
    let caught = std::future::poll_fn(|cx| {
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f.as_mut().poll(cx))) {
            Ok(std::task::Poll::Ready(())) => std::task::Poll::Ready(false),
            Ok(std::task::Poll::Pending) => std::task::Poll::Pending,
            Err(_) => std::task::Poll::Ready(true),
        }
    })
    .await;
    if caught {
        shared.fault(proc, what).await;
    }
}

#[allow(clippy::too_many_arguments)]
async fn run(
    shared: Arc<ChatShared>,
    proc: Arc<Proc>,
    mut lines: mpsc::Receiver<Line>,
    mut bridge: SessionMessages,
    mut code_rx: oneshot::Receiver<Option<u32>>,
    runtime_dir: PathBuf,
    launch: LaunchGuard,
    exited_tx: watch::Sender<bool>,
    hub: Arc<crate::hub::BridgeHub>,
) {
    let mut guard = ExitGuard {
        shared: Arc::clone(&shared),
        proc: Arc::clone(&proc),
        runtime_dir: runtime_dir.clone(),
        exited_tx,
        launch: Some(launch),
        hub: Arc::clone(&hub),
        done: false,
    };
    let mut bridge_open = true;
    let mut stdout_open = true;
    let mut exit_code: Option<Option<u32>> = None;
    let mut warned_long = false;
    loop {
        let deadline = shared.next_deadline(&proc).map(|t| {
            let wait = u64::try_from((t.0 - now().0).max(0)).unwrap_or(0);
            tokio::time::Instant::now() + Duration::from_millis(wait)
        });
        tokio::select! {
            biased;
            line = lines.recv(), if stdout_open => match line {
                Some(Line::Json(v)) => contained(&shared, &proc, "stdout line", shared.on_line(&proc, v)).await,
                Some(Line::Invalid) => tracing::debug!(session = %shared.id, "a stdout line was not JSON"),
                Some(Line::TooLong(n)) => {
                    if !warned_long {
                        warned_long = true;
                        shared.publish(vec![app_event(&shared.id, EventKind::Warning, json!({
                            "code": "lineTooLong", "bytes": n,
                            "message": "Claude Code sent a message larger than 16 MiB; it was dropped.",
                        }))]);
                    }
                }
                None => stdout_open = false,
            },
            msg = bridge.recv(), if bridge_open => match msg {
                Some(m) => contained(&shared, &proc, "bridge message", shared.on_bridge(&proc, m)).await,
                None => bridge_open = false,
            },
            code = &mut code_rx, if exit_code.is_none() => {
                exit_code = Some(code.unwrap_or(None));
                // The rest of stdout, briefly: a descendant may hold the pipe open.
                let until = tokio::time::Instant::now() + DRAIN_AFTER_EXIT;
                while stdout_open {
                    match tokio::time::timeout_at(until, lines.recv()).await {
                        Ok(Some(Line::Json(v))) => contained(&shared, &proc, "stdout line", shared.on_line(&proc, v)).await,
                        Ok(Some(_)) => {}
                        Ok(None) | Err(_) => stdout_open = false,
                    }
                }
                break;
            },
            () = sleep_until(deadline), if deadline.is_some() => contained(&shared, &proc, "timer", shared.on_timer(&proc)).await,
        }
        if !stdout_open && exit_code.is_none() {
            // stdout ended first: the exit follows (bounded).
            if let Ok(code) = tokio::time::timeout(Duration::from_secs(5), &mut code_rx).await {
                exit_code = Some(code.unwrap_or(None));
            }
            break;
        }
    }
    let code = exit_code.flatten();
    let launch = guard.launch.take();
    finish(&shared, &proc, &hub, code, runtime_dir, launch).await;
    guard.done = true;
}

/// Exit cleanup: open cards close (the call is gone with the process), running tool calls
/// fail, the token is revoked, the job ends what is left, the runtime folder goes, the locks
/// are released, then `processExited`.
async fn finish(
    shared: &Arc<ChatShared>,
    proc: &Arc<Proc>,
    hub: &crate::hub::BridgeHub,
    exit_code: Option<u32>,
    runtime_dir: PathBuf,
    launch: Option<LaunchGuard>,
) {
    let ts = now();
    let mut out = Vec::new();
    {
        let mut st = lock(&shared.state);
        let ids: Vec<RequestId> =
            st.pending.iter().filter(|(_, c)| c.generation == proc.generation).map(|(k, _)| k.clone()).collect();
        for id in ids {
            st.pending.remove(&id);
            out.push(app_event(
                &shared.id,
                EventKind::InteractionClosed,
                json!({ "requestId": id, "reason": "sessionEnded" }),
            ));
        }
        st.turn_running = false;
        st.interrupt_sent = false;
        reset_background(&mut st);
        st.queued.clear();
    }
    out.extend(lock(&shared.mapper).abandon(ts, "processExited"));
    lock(&shared.progress).clear();
    out.extend(lock(&shared.commands).flush(ts));
    for (_, request) in lock(&proc.outgoing).drain() {
        let _ = request.answer.send(Err(ControlError::Ended));
    }
    hub.unsubscribe(&shared.id);
    proc.child.terminate();
    let dir = runtime_dir.clone();
    let removed = tokio::task::spawn_blocking(move || remove_runtime_dir(&dir)).await.unwrap_or(false);
    if !removed {
        tracing::warn!(dir = %runtime_dir.display(), "the runtime folder could not be removed; the startup sweep will retry");
    }
    drop(launch);
    let stop_requested = proc.stop_requested.load(Ordering::Acquire);
    let idle_exit = proc.idle_exit.load(Ordering::Acquire);
    let clean = stop_requested || idle_exit || exit_code == Some(0);
    let mut payload = json!({
        "exitCode": exit_code,
        "stopRequested": stop_requested,
        "idleExit": idle_exit,
        "runtimeRemoved": removed,
        "pid": proc.pid,
    });
    if !clean && let Some(excerpt) = lock(&proc.stderr).excerpt() {
        payload["error"] = Value::String(excerpt);
    }
    // BT-12: the stop was Monolith's refusal, not the user's Stop (the error status stays).
    if proc.refused.load(Ordering::Acquire) {
        let by = proc.refused_by.get().copied().unwrap_or("apiKeySource");
        payload["refused"] = Value::String(by.into());
    }
    out.push(app_event(&shared.id, EventKind::ProcessExited, payload));
    {
        let mut st = lock(&shared.state);
        if st.proc.as_ref().is_some_and(|p| p.generation == proc.generation) {
            st.proc = None;
        }
        if !st.hold_error {
            if clean {
                st.status = "exited";
                st.reason = if idle_exit { Some("idle".into()) } else { None };
                out.push(app_event(
                    &shared.id,
                    EventKind::StatusChanged,
                    json!({ "state": "exited", "reason": st.reason, "status": SessionStatus::Exited }),
                ));
            } else {
                shared.set_error(&mut st, "processExited", &mut out);
            }
        }
    }
    tracing::info!(session = %shared.id, ?exit_code, stop_requested, idle_exit, "chat process ended");
    shared.publish(out);
}

impl ChatSession {
    /// Starts the process now (session start); a no-op while one runs.
    pub async fn launch(&self) -> Result<(), CoreError> {
        let _one = self.shared.launch_lock.lock().await;
        self.shared.ensure_running().await.map(|_| ())
    }

    /// Starts the chat's process without a message, on the user's click (Start in the Context
    /// panel): the launch of a send, with its refusals. Nothing is written but the launch's own
    /// requests; the idle ceiling ends the process like any other.
    pub async fn wake(&self, by: &UserAction) -> Result<(), CoreError> {
        let _one = self.shared.launch_lock.lock().await;
        tracing::info!(session = %self.id, by = by.command(), "waking the chat");
        if lock(&self.shared.state).faulted {
            return Err(policy("internalError", "Monolith hit an internal error in this chat"));
        }
        let proc = self.shared.ensure_running().await?;
        self.shared.settled_launch(&proc).await
    }

    /// Waits up to `timeout` until no process runs.
    pub async fn wait_stopped(&self, timeout: Duration) -> bool {
        let Some(proc) = self.shared.current() else { return true };
        let mut rx = proc.exited.clone();
        tokio::time::timeout(timeout, async {
            while !*rx.borrow() {
                if rx.changed().await.is_err() {
                    break;
                }
            }
        })
        .await
        .is_ok()
    }

    /// One user message (spec §4 `session_send`): text and attachments as content blocks,
    /// `origin: {kind: "human"}`. Starts (resumes) the process first when none runs.
    /// `Queued` while a turn runs or a card is open: the CLI queues it.
    pub async fn send(&self, msg: ChatMessage) -> Result<SendOutcome, CoreError> {
        self.send_message(msg).await.map(|sent| sent.outcome)
    }

    /// [`ChatSession::send`], with the item id of the message's `userPrompt` event (the
    /// message's uuid on the wire), so the composer's bubble is confirmed by that id.
    pub async fn send_message(&self, msg: ChatMessage) -> Result<SentMessage, CoreError> {
        let MessageParts { blocks, listed: attachments, images } = message_parts(&msg)?;
        let _one = self.shared.launch_lock.lock().await;
        // Checked under the lock: a send that waited for an archive does not start a turn in it.
        if lock(&self.shared.state).start.session.archived {
            return Err(policy("chatArchived", "this chat is archived; unarchive it to continue"));
        }
        if lock(&self.shared.state).faulted {
            return Ok(SentMessage { outcome: SendOutcome::Held("internalError".into()), item_id: None });
        }
        // A process launched before its bypass opt-in, its choices or the account's tools
        // changed restarts now, if it may close.
        self.shared.restart_if_needed().await;
        let proc = self.shared.ensure_running().await?;
        self.shared.settled_launch(&proc).await?;
        let uuid = uuid::Uuid::new_v4().to_string();
        let queued = {
            let mut st = lock(&self.shared.state);
            let queued = st.turn_running || !st.pending.is_empty();
            if queued {
                // Its content too, for Send now (W3-08: written again with `priority: "now"`).
                let kept = super::actions::QueuedMessage {
                    uuid: uuid.clone(),
                    text: msg.text.clone(),
                    blocks: Some(blocks.clone()),
                    listed: attachments.clone(),
                };
                super::actions::QueuedMessage::keep(&mut st.queued, kept);
            }
            queued
        };
        // The prompt is published before the line is written, so it precedes everything
        // the CLI answers with on the timeline.
        let mut prompt = app_event(
            &self.id,
            EventKind::UserPrompt,
            json!({ "text": msg.text, "attachments": attachments, "queued": queued }),
        );
        prompt.item_id = Some(monolith_core::ItemId::new(uuid.clone()));
        let mut out = vec![prompt];
        self.shared.keep_attachments(images, &mut out).await;
        {
            let mut st = lock(&self.shared.state);
            st.turn_running = true;
            self.shared.refresh(&mut st, &mut out);
        }
        self.shared.publish(out);
        if let Err(e) = self.shared.write_message(&proc, &stream::user_message(&uuid, blocks), &uuid).await {
            let mut out = vec![not_sent(&self.id, &uuid)];
            let mut st = lock(&self.shared.state);
            st.turn_running = false;
            st.queued.retain(|q| q.uuid != uuid);
            self.shared.refresh(&mut st, &mut out);
            drop(st);
            self.shared.publish(out);
            return Err(e);
        }
        let outcome = if queued { SendOutcome::Queued } else { SendOutcome::Sent };
        Ok(SentMessage { outcome, item_id: Some(monolith_core::ItemId::new(uuid)) })
    }

    /// Closes the chat: the process ends through the job (no write) and the event stream
    /// ends.
    pub async fn close(&self) {
        lock(&self.shared.state).closed = true;
        let _ = SessionHandle::terminate(self).await;
        self.shared.bus.close();
    }

    /// The user's Stop: the interrupt while a turn runs, then stdin closes (the CLI ends
    /// and cancels its open prompts), a bounded wait, then the job.
    pub(super) async fn stop_process(&self) -> monolith_core::Result<()> {
        let by = UserAction::clicked("session_stop");
        let Some(proc) = self.shared.current() else { return Ok(()) };
        if *proc.exited.borrow() {
            return Ok(());
        }
        if proc.stop_requested.swap(true, Ordering::AcqRel) {
            return Err(policy("stopSent", "Stop was already sent; end the process instead"));
        }
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("stopRequested".into()), json!({}))]);
        let working = {
            let mut st = lock(&self.shared.state);
            let w = st.turn_running && !st.interrupt_sent;
            if w {
                st.interrupt_sent = true;
            }
            w
        };
        if working {
            let _ = self.shared.interrupt(&proc, &by, true, Duration::from_secs(2)).await;
        }
        self.shared.close_input(&proc, self.shared.options.stop_grace);
        let _ = self.wait_stopped(self.shared.options.close_wait()).await;
        Ok(())
    }

    /// What the close predicate sees now; `None` while no process runs.
    pub fn close_facts(&self) -> Option<CloseFacts> {
        let proc = self.shared.current()?;
        let st = lock(&self.shared.state);
        Some(self.shared.close_facts(&st, &proc))
    }

    /// The shared close predicate (roadmap W2-03): a process runs and nothing in it may be
    /// lost by closing it. False while no process runs.
    pub fn may_close(&self) -> bool {
        self.close_facts().is_some_and(|f| f.may_close())
    }

    /// "Stop idle chats of <account>" (BT-10, the user's click): closes stdin (an end of
    /// input; nothing is written) if the close predicate still holds, checked again here.
    /// Returns whether it closed; the caller waits for the exit (at most
    /// [`SessionOptions::close_wait`]: the job ends what outlives the grace). One send or
    /// launch at a time: a send that is under way finishes first (and then the chat is busy).
    pub async fn close_idle(&self, by: &UserAction) -> bool {
        let _one = self.shared.launch_lock.lock().await;
        let Some(proc) = self.shared.current() else { return false };
        {
            let st = lock(&self.shared.state);
            if !self.shared.close_facts(&st, &proc).may_close() {
                return false;
            }
            proc.stop_requested.store(true, Ordering::Release);
        }
        tracing::info!(session = %self.id, by = by.command(), "closing an idle chat's input");
        self.shared.publish(vec![app_event(&self.id, EventKind::Other("stopRequested".into()), json!({}))]);
        self.shared.close_input(&proc, self.shared.options.stop_grace);
        true
    }

    /// Archive, on the user's click (docs/design/redesign/chat.md 2.15). One send or launch at a
    /// time: a message on its way is sent first and then counts as the turn. Without a process, or
    /// with one that ends already, nothing more happens; an idle one (a process still starting
    /// included) ends quietly: its input closes, nothing is written. Work that would stop refuses
    /// with what it is ([`CloseFacts::work`]) unless `stop`, the answer of "Stop and archive?":
    /// then it stops as Stop does. From here on the chat takes no message (`chatArchived`) until
    /// [`ChatSession::unarchive`].
    pub async fn archive(&self, by: &UserAction, stop: bool) -> Result<(), Vec<&'static str>> {
        let one = self.shared.launch_lock.lock().await;
        let mut stops = false;
        if let Some(proc) = self.shared.current().filter(|p| !*p.exited.borrow()) {
            let ending = proc.stop_requested.load(Ordering::Acquire)
                || proc.idle_exit.load(Ordering::Acquire)
                || proc.refused.load(Ordering::Acquire);
            if !ending {
                let work = {
                    let st = lock(&self.shared.state);
                    self.shared.close_facts(&st, &proc).work()
                };
                if work.is_empty() {
                    proc.stop_requested.store(true, Ordering::Release);
                    tracing::info!(session = %self.id, by = by.command(), "archive closes an idle chat's input");
                    self.shared.publish(vec![app_event(&self.id, EventKind::Other("stopRequested".into()), json!({}))]);
                    self.shared.close_input(&proc, self.shared.options.stop_grace);
                } else if stop {
                    stops = true;
                } else {
                    return Err(work);
                }
            }
        }
        lock(&self.shared.state).start.session.archived = true;
        drop(one);
        if stops && let Err(e) = self.stop_process().await {
            // A Stop the user sent meanwhile ends it as well.
            tracing::debug!(session = %self.id, error = %e, "stop before archive");
        }
        Ok(())
    }

    /// Unarchive (the bar, the menu, Undo): the chat takes messages again. Nothing reaches the CLI.
    pub fn unarchive(&self) {
        lock(&self.shared.state).start.session.archived = false;
    }

    /// Whether the chat is archived: it takes no message.
    pub fn archived(&self) -> bool {
        lock(&self.shared.state).start.session.archived
    }

    /// The user's click on a Git profile may have changed what the programs of this chat's folder
    /// get (docs/design/redesign/git-profiles.md 6.14). A process started with something else
    /// ends like an idle one: at once when the close predicate holds, else after its turn. The
    /// next message resumes it.
    pub async fn follow_tool_env(&self, by: &UserAction) {
        let _one = self.shared.launch_lock.lock().await;
        let Some(proc) = self.shared.current() else { return };
        let changed = self.shared.adapter.tool_env_of(&proc.cwd) != proc.tool_env;
        proc.tool_env_changed.store(changed, Ordering::Release);
        let close = changed && {
            let st = lock(&self.shared.state);
            self.shared.close_facts(&st, &proc).may_close()
        };
        if close {
            tracing::info!(session = %self.id, by = by.command(), "a Git profile's click ends an idle chat's process");
            let ended = self.shared.idle_exit(&proc, "the folder's Git profile changed");
            self.shared.publish(ended.into_iter().collect());
        }
    }

    /// App exit (BT-15, [`end_all`]): stdin closes (nothing is written); with `by`, the
    /// user's confirmed quit, a running turn is interrupted first.
    pub(super) async fn end_input(&self, by: Option<&UserAction>) {
        let Some(proc) = self.shared.current() else { return };
        if *proc.exited.borrow() {
            return;
        }
        proc.stop_requested.store(true, Ordering::Release);
        if let Some(by) = by {
            let working = {
                let mut st = lock(&self.shared.state);
                let w = st.turn_running && !st.interrupt_sent;
                if w {
                    st.interrupt_sent = true;
                }
                w
            };
            if working {
                // Like Stop: the queued messages go too, so the quit is not held up (BT-09).
                let _ = self.shared.interrupt(&proc, by, true, Duration::from_secs(1)).await;
            }
        }
        // [`end_all`] ends through the job what is left after its own, shorter grace.
        self.shared.close_input(&proc, self.shared.options.stop_grace);
    }

    /// Ends the process tree at once through the job; nothing is written ("End process",
    /// or what app exit could not end gracefully).
    pub(super) async fn terminate_process(&self) -> monolith_core::Result<()> {
        let Some(proc) = self.shared.current() else { return Ok(()) };
        proc.stop_requested.store(true, Ordering::Release);
        proc.child.terminate();
        if !self.wait_stopped(Duration::from_secs(15)).await {
            return Err(CoreError::Io("the chat process did not end".into()));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::super::*;
    use super::*;

    #[test]
    fn flags_never_include_the_forbidden_ones() {
        for f in STREAM_FLAGS {
            assert!(!FORBIDDEN_FLAGS.contains(f));
        }
        assert!(STREAM_FLAGS.contains(&"--permission-prompt-tool"));
        let tail = Tail { lines: ["x".into(), "Authorization: Bearer abcdefabcdef".into()].into_iter().collect() };
        let e = tail.excerpt().unwrap();
        assert!(!e.contains("abcdefabcdef"), "{e}");
    }

    /// Endless stderr: `total` bytes of one long line, then lines of their own.
    struct Noise {
        left: usize,
        rest: std::io::Cursor<Vec<u8>>,
    }

    impl Read for Noise {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if self.left == 0 {
                return self.rest.read(buf);
            }
            let n = buf.len().min(self.left);
            buf[..n].fill(b'x');
            self.left -= n;
            Ok(n)
        }
    }

    /// A CLI that writes far more to stderr than is kept is still read to the end (its pipe
    /// never stalls it), and the tail holds its last lines, each cut short.
    #[test]
    fn stderr_is_read_to_the_end_and_only_its_tail_is_kept() {
        let tail = Arc::new(Mutex::new(Tail::default()));
        let last = (0..60).map(|i| format!("line {i}\n")).collect::<String>() + "the end without a newline";
        let mut noise = Noise { left: 80 << 20, rest: std::io::Cursor::new(last.into_bytes()) };
        read_stderr(&mut noise, Arc::clone(&tail));
        assert_eq!(noise.left, 0);
        assert_eq!(noise.rest.position(), noise.rest.get_ref().len() as u64, "everything was read");
        let tail = lock(&tail);
        assert_eq!(tail.lines.len(), STDERR_LINES);
        assert_eq!(tail.lines.back().map(String::as_str), Some("the end without a newline"));
        assert_eq!(tail.lines.front().map(String::as_str), Some("line 21"));
        assert!(tail.excerpt().unwrap().ends_with("line 59\nthe end without a newline"));

        // One long line is kept only in part.
        let tail = Arc::new(Mutex::new(Tail::default()));
        read_stderr(Noise { left: 1 << 20, rest: std::io::Cursor::new(b"\nnext\n".to_vec()) }, Arc::clone(&tail));
        let tail = lock(&tail);
        assert_eq!(tail.lines.len(), 2);
        assert!(tail.lines[0].len() <= STDERR_LINE_BYTES && tail.lines[0].bytes().all(|b| b == b'x'));
        assert_eq!(tail.lines[1], "next");
    }

    #[test]
    fn archive_names_the_turn_a_card_and_what_holds_the_process() {
        let idle = CloseFacts { running: true, ..CloseFacts::default() };
        assert!(idle.work().is_empty());
        // A control request on its way, or a process not ready yet, is no work of the user's.
        assert!(CloseFacts { control_requests: 1, ..idle }.work().is_empty());
        assert!(CloseFacts::default().work().is_empty());
        assert_eq!(CloseFacts { turn: true, cli_busy: true, ..idle }.work(), ["turn"]);
        assert_eq!(CloseFacts { open_cards: 1, scheduled: 2, ..idle }.work(), ["turn", "schedule"]);
        assert_eq!(
            CloseFacts { background_tasks: 2, ambient_tasks: 1, schedule_unknown: true, ..idle }.work(),
            ["background", "watcher", "schedule"]
        );
        assert_eq!(CloseFacts { cli_busy: true, ..idle }.work(), ["cliBusy"]);
    }
}
