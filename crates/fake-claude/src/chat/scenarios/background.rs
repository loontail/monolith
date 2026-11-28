//! `background`: an Explore subagent launched in the background, as `-p` starts every
//! subagent but `web-fetch` (sub-agents.md, "Run subagents in foreground or background").
//! The Agent call gets `system/task_started`, `system/background_tasks_changed` with the
//! task, and the `async_launched` result at once, and the turn ends. After
//! `FAKE_CLAUDE_BACKGROUND_MS` of idle time the subagent reads `Cargo.toml` (its messages
//! carry `parent_tool_use_id` and `agent_id`), then `task_updated`, `task_notification`
//! with `FAKE_CLAUDE_BACKGROUND_STATUS`, the empty `background_tasks_changed`, and a
//! task-notification turn (a user message with `origin.kind: "task-notification"`, a
//! reply, a `result` with the same origin). End of input delivers the notification at once,
//! without the turn. As 2.1.331 does (its code; b3-background's agent made no tool call and
//! got none), each message of the agent that calls a tool is followed by a
//! `system/task_progress` (`last_tool_name` that tool), with a model-written `summary` only
//! when `initialize` asked for `agentProgressSummaries`. `FAKE_CLAUDE_TASK_PROGRESS_MS` adds
//! frames at that interval while it runs: not the CLI's rhythm, a load for the host's
//! coalescing.
//! A `stop_task` for it, or an interrupt without `perTaskStopAffordance` (the CLI "fails
//! closed"), ends it `stopped` with no notification turn. The prompt word `nested` adds a
//! child agent the background one spawned (`parent_task_id`, `spawn_depth: 2`), which shows no
//! work in the stream. The process totals count the calls of both. Shapes: Agent SDK reference
//! (`AgentOutput`, `SDKTaskStartedMessage`, `SDKTaskProgressMessage`, `SDKTaskUpdatedMessage`,
//! `SDKTaskNotificationMessage`, `SDKBackgroundTasksChangedMessage`).
//!
//! A `workflow` run (`workflow.rs`) lives here too (`Kind::Workflow`): the same idle time, end
//! status, `stop_task` and interrupt rules, its own `task_type` (`local_workflow`) in the live
//! set, its agents' messages spread over its time (one `task_progress` per batch, never on
//! the timer), and no work of its own at its end. So do the agents of `agents` (`agents.rs`),
//! which work step by step and end after their last one.

use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::agents::Work;
use crate::chat::turn::{Acc, api_usage};
use crate::chat::{Chat, Stop, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_BACKGROUND_MS", "<ms>", "400", "structured mode: idle time before the `background` agent or the `workflow` run ends (its task_notification)"),
    knob("FAKE_CLAUDE_BACKGROUND_STATUS", "completed|failed|stopped", "completed", "structured mode: the status of the task_notification of a `background` or `agents` agent or a `workflow` run (failed: with its reason in task_updated)"),
    knob("FAKE_CLAUDE_TASK_PROGRESS_MS", "<ms> (0: none)", "0", "structured mode: a running `background` agent also sends system/task_progress this often (not the CLI's rhythm: a load for the host's coalescing)"),
];

const DESCRIPTION: &str = "Map the crates";
const PROMPT: &str = "List the crates and what each one does";
const CHILD_DESCRIPTION: &str = "Read the manifests";
const AGENT_TYPE: &str = "Explore";
/// Why a task failed (`FAKE_CLAUDE_BACKGROUND_STATUS=failed`).
const FAILURE: &str = "API Error: 500 Internal server error";
/// The output of every response of a `background` agent, and what its requests held: the one
/// that starts its child, and the one of its work.
const OUTPUT: u64 = 40;
const SPAWNING: u64 = 700;
const WORKING: u64 = 1_160;

/// What runs in the background.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Kind {
    /// A subagent (`local_agent`): it reads a file at its end, or works step by step
    /// ([`Work`]).
    Agent,
    /// A Workflow run (`local_workflow`) with its `meta.name`. Its agents have no task id of
    /// their own, so it does no work of its own in the stream.
    Workflow(&'static str),
}

/// A background agent or workflow that has not ended yet.
pub(in crate::chat) struct Background {
    pub(super) kind: Kind,
    pub(super) task_id: String,
    pub(super) tool_use_id: String,
    pub(super) run_id: String,
    pub(super) output_file: String,
    pub(super) started: Instant,
    /// When it ends; `None` until its steps are done (`agents.rs`).
    pub(super) due: Option<Instant>,
    /// When its next `task_progress` is due (`FAKE_CLAUDE_TASK_PROGRESS_MS`), and how many
    /// it sent.
    pub(super) progress: Option<Instant>,
    pub(super) reports: u64,
    /// The agent that spawned it (a nested agent), with its depth.
    pub(super) parent: Option<String>,
    /// It spawned one itself (`background nested`).
    pub(super) spawned: bool,
    pub(super) description: &'static str,
    /// An agent's type.
    pub(super) agent_type: &'static str,
    /// The steps of an `agents` agent.
    pub(super) work: Option<Work>,
    /// A workflow run's agents, and how long the run takes (its frames spread over it).
    pub(super) run: Option<(super::workflow::Run, Duration)>,
}

impl Background {
    /// A Workflow run launched now (`workflow.rs`): it ends after the same idle time as a
    /// background agent, reports progress at the same rate and stops the same way.
    pub(super) fn workflow(
        task_id: String,
        tool_use_id: String,
        run_id: String,
        output_file: String,
        name: &'static str,
        description: &'static str,
    ) -> Background {
        let now = Instant::now();
        let life = idle_time();
        Background {
            kind: Kind::Workflow(name),
            task_id,
            tool_use_id,
            run_id,
            output_file,
            started: now,
            due: Some(now + life),
            progress: None,
            reports: 0,
            parent: None,
            spawned: false,
            description,
            agent_type: "",
            work: None,
            run: Some((super::workflow::Run::new(super::work::epoch_ms()), life)),
        }
    }

    /// When a run's next batch of agents' messages is due: its frames spread evenly over its
    /// time, the last one before its end.
    fn next_frame(&self) -> Option<Instant> {
        let (run, life) = self.run.as_ref()?;
        let all = super::workflow::Run::frames();
        let sent = run.sent();
        (sent < all).then(|| self.started + life.mul_f64((sent + 1) as f64 / (all + 1) as f64))
    }

    /// The API usage of a `background` agent's work, its last response.
    fn working(&self) -> Value {
        api_usage(WORKING, if self.spawned { SPAWNING } else { 0 }, OUTPUT)
    }

    /// The API usage of the work of a task that shows none in the stream: a child's, and a
    /// workflow's (the fake's: three phases, one agent each).
    fn unseen(&self) -> Option<Value> {
        match self.kind {
            Kind::Agent if self.work.is_none() && self.parent.is_some() => Some(self.working()),
            Kind::Agent => None,
            Kind::Workflow(_) => Some(api_usage(4_500, 0, 300)),
        }
    }

    /// The tokens and tool uses it reported so far.
    fn used(&self) -> (u64, u64) {
        match &self.work {
            Some(work) => (work.total_tokens(), work.tool_uses()),
            None => (100 * self.reports, self.reports),
        }
    }

    /// How its summaries name it.
    fn label(&self) -> String {
        match self.kind {
            Kind::Agent => format!("Agent \"{}\"", self.description),
            Kind::Workflow(name) => format!("Workflow \"{name}\""),
        }
    }

    fn kind_name(&self) -> &'static str {
        match self.kind {
            Kind::Agent => "agent",
            Kind::Workflow(_) => "workflow",
        }
    }
}

fn idle_time() -> Duration {
    let ms = std::env::var("FAKE_CLAUDE_BACKGROUND_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(400);
    Duration::from_millis(ms)
}

fn progress_interval() -> Option<Duration> {
    let ms: u64 = std::env::var("FAKE_CLAUDE_TASK_PROGRESS_MS").ok().and_then(|v| v.trim().parse().ok()).unwrap_or(0);
    (ms > 0).then(|| Duration::from_millis(ms))
}

fn end_status() -> &'static str {
    match std::env::var("FAKE_CLAUDE_BACKGROUND_STATUS").ok().as_deref() {
        Some("failed") => "failed",
        Some("stopped") => "stopped",
        _ => "completed",
    }
}

impl Chat {
    pub(super) fn background_agent(
        &mut self,
        acc: &mut Acc,
        notes: &mut Vec<String>,
        nested: bool,
    ) -> Result<(), Stop> {
        let call = self.tool_id();
        let agent_id = format!("a{}", self.s.rng.hex(16));
        let input = json!({ "subagent_type": "Explore", "description": DESCRIPTION, "prompt": PROMPT, "run_in_background": true });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": call, "name": "Agent", "input": input })],
            "tool_use",
            1,
        )?;
        let run_id = format!("run_{}", self.s.rng.hex(8));
        self.system(json!({
            "subtype": "task_started", "task_id": agent_id, "run_id": run_id, "tool_use_id": call, "description": DESCRIPTION,
            "task_type": "local_agent", "subagent_type": "Explore", "prompt": PROMPT, "is_backgrounded": true, "spawn_depth": 1
        }));
        let output_file = self.task_output_path(&agent_id);
        let now = Instant::now();
        self.background.push(Background {
            kind: Kind::Agent,
            task_id: agent_id.clone(),
            tool_use_id: call.clone(),
            run_id,
            output_file: output_file.clone(),
            started: now,
            due: Some(now + idle_time()),
            progress: progress_interval().map(|d| now + d),
            reports: 0,
            parent: None,
            spawned: nested,
            description: DESCRIPTION,
            agent_type: AGENT_TYPE,
            work: None,
            run: None,
        });
        if nested {
            // The background agent's own Agent call: a child task one level down, keyed by
            // its parent's task id.
            let child_call = self.tool_id();
            let child = format!("a{}", self.s.rng.hex(16));
            let msg = self.agent_message(
                json!([{ "type": "tool_use", "id": child_call, "name": "Agent",
                         "input": { "subagent_type": "Explore", "description": CHILD_DESCRIPTION, "prompt": "Read every Cargo.toml" } }]),
                "tool_use",
                &api_usage(SPAWNING, 0, OUTPUT),
            );
            let uuid = self.s.uuid();
            emit(&json!({ "type": "assistant", "message": msg, "parent_tool_use_id": call, "agent_id": agent_id,
                          "session_id": self.s.session_id, "uuid": uuid }));
            // The message called a tool: its progress, as the CLI reports it after each one.
            if let Some(at) = self.background.iter().position(|b| b.task_id == agent_id) {
                let mut parent = self.background.remove(at);
                self.agent_progress(&mut parent, "Agent", "Starting an agent to read the manifests");
                self.background.insert(at, parent);
            }
            let child_run = format!("run_{}", self.s.rng.hex(8));
            self.system(json!({
                "subtype": "task_started", "task_id": child, "run_id": child_run, "tool_use_id": child_call,
                "description": CHILD_DESCRIPTION, "task_type": "local_agent", "subagent_type": "Explore",
                "is_backgrounded": true, "spawn_depth": 2, "parent_task_id": agent_id
            }));
            self.background.push(Background {
                kind: Kind::Agent,
                task_id: child.clone(),
                tool_use_id: child_call,
                run_id: child_run,
                output_file: self.task_output_path(&child),
                started: now,
                due: Some(now + idle_time() / 2),
                progress: None,
                reports: 0,
                parent: Some(agent_id.clone()),
                spawned: false,
                description: CHILD_DESCRIPTION,
                agent_type: AGENT_TYPE,
                work: None,
                run: None,
            });
        }
        self.background_set();
        let text = format!(
            "Async agent launched successfully.\nagentId: {agent_id}\nThe agent is working in the background. You will be notified automatically when it completes."
        );
        self.tool_result(
            &call,
            json!([{ "type": "text", "text": text }]),
            false,
            None,
            json!({ "status": "async_launched", "isAsync": true, "agentId": agent_id, "description": DESCRIPTION,
                    "prompt": PROMPT, "outputFile": output_file, "canReadOutputFile": true }),
        );
        log("background_agent", json!({ "task_id": agent_id, "nested": nested }));
        notes.push("An Explore agent maps the crates in the background.".into());
        Ok(())
    }

    /// Where a task's output goes: `<CLAUDE_CODE_TMPDIR>\claude\<hash>\<session>\tasks\<id>.output`
    /// (the hash is the fake's), the system temp folder without the variable.
    pub(in crate::chat) fn task_output_path(&self, task_id: &str) -> String {
        let tmp =
            std::env::var_os("CLAUDE_CODE_TMPDIR").map(std::path::PathBuf::from).unwrap_or_else(std::env::temp_dir);
        tmp.join("claude")
            .join("fake-project")
            .join(&self.s.session_id)
            .join("tasks")
            .join(format!("{task_id}.output"))
            .to_string_lossy()
            .into_owned()
    }

    /// When the next background agent works, reports or ends, if one runs.
    pub(in crate::chat) fn background_due(&self) -> Option<Instant> {
        self.background
            .iter()
            .flat_map(|b| [b.due, b.progress, b.work.as_ref().and_then(Work::due), b.next_frame()])
            .flatten()
            .min()
    }

    /// Does the steps and sends the progress that are due, then ends the background agents
    /// that are due (every one with `all`, at the end of input).
    pub(in crate::chat) fn finish_background(&mut self, all: bool) {
        let now = Instant::now();
        self.step_agents(now);
        self.step_workflows(now);
        self.report_progress(now);
        let (due, rest): (Vec<Background>, Vec<Background>) =
            std::mem::take(&mut self.background).into_iter().partition(|b| all || b.due.is_some_and(|d| d <= now));
        self.background = rest;
        // Children first: a parent's end comes after its child's.
        let (mut children, mut parents): (Vec<Background>, Vec<Background>) =
            due.into_iter().partition(|b| b.parent.is_some());
        for b in children.iter_mut().chain(&mut parents) {
            self.end_background(b);
        }
        self.arm_agent_ends(now);
        if self.background.is_empty() && !self.in_turn && self.queue.is_empty() && !all {
            self.session_state("idle");
        }
    }

    /// One `system/task_progress` of a background agent after a message of it that called
    /// `tool` (shape: SDKTaskProgressMessage, `usage {total_tokens, tool_uses, duration_ms}`,
    /// `last_tool_name`): with `agentProgressSummaries`, `summary` is the model's line about it.
    fn agent_progress(&mut self, b: &mut Background, tool: &str, summary: &str) {
        b.reports += 1;
        let mut f = json!({
            "subtype": "task_progress", "task_id": b.task_id, "run_id": b.run_id, "tool_use_id": b.tool_use_id,
            "description": b.description, "subagent_type": b.agent_type, "last_tool_name": tool,
            "usage": { "total_tokens": 100 * b.reports, "tool_uses": b.reports, "duration_ms": b.started.elapsed().as_millis() as u64 }
        });
        if self.progress_summaries {
            f["summary"] = json!(summary);
        }
        self.system(f);
    }

    /// The runs' batches of agents' messages that are due, one `task_progress` each
    /// (`workflow.rs`).
    fn step_workflows(&mut self, now: Instant) {
        let mut all = std::mem::take(&mut self.background);
        for b in &mut all {
            while b.next_frame().is_some_and(|t| t <= now) {
                let Some(frame) = b.run.as_mut().and_then(|(run, _)| run.next(now)) else { break };
                self.workflow_progress(b, frame);
            }
        }
        self.background = all;
    }

    /// A run that ends with `status` reports its agents at work cut off first (`workflow.rs`).
    fn close_workflow(&mut self, b: &mut Background, status: &str) {
        if let Some(frame) = b.run.as_mut().and_then(|(run, _)| run.close(status, Instant::now())) {
            self.workflow_progress(b, frame);
        }
    }

    /// `FAKE_CLAUDE_TASK_PROGRESS_MS`: more frames of each running background agent, at that
    /// interval (a load for the host, not the CLI's rhythm; never for a workflow run).
    fn report_progress(&mut self, now: Instant) {
        let Some(every) = progress_interval() else { return };
        let mut all = std::mem::take(&mut self.background);
        for b in &mut all {
            if b.kind == Kind::Agent && b.progress.is_some_and(|t| t <= now) {
                b.progress = Some(now + every);
                self.agent_progress(b, "Read", "Reading the crates' manifests");
            }
        }
        self.background = all;
    }

    /// Ends a background agent at once as `stopped` (a `stop_task`, or an interrupt without
    /// `perTaskStopAffordance`): `task_updated` (`killed`), `task_notification` (`stopped`),
    /// the smaller set; no notification turn. Its children end first. False when no agent
    /// has that id.
    pub(in crate::chat) fn stop_background(&mut self, task_id: &str, why: &str) -> bool {
        let Some(at) = self.background.iter().position(|b| b.task_id == task_id) else { return false };
        let children: Vec<String> = self
            .background
            .iter()
            .filter(|b| b.parent.as_deref() == Some(task_id))
            .map(|b| b.task_id.clone())
            .collect();
        for c in children {
            self.stop_background(&c, why);
        }
        let at = self.background.iter().position(|b| b.task_id == task_id).unwrap_or(at);
        let mut b = self.background.remove(at);
        self.close_workflow(&mut b, "stopped");
        let ms = b.started.elapsed().as_millis() as u64;
        let (tokens, uses) = b.used();
        self.system(json!({ "subtype": "task_updated", "task_id": b.task_id, "run_id": b.run_id, "patch": { "status": "killed" } }));
        self.system(json!({
            "subtype": "task_notification", "task_id": b.task_id, "run_id": b.run_id, "tool_use_id": b.tool_use_id,
            "status": "stopped", "output_file": b.output_file, "summary": format!("{} was stopped", b.label()),
            "usage": { "total_tokens": tokens, "tool_uses": uses, "duration_ms": ms }
        }));
        self.background_set();
        // A parent that only waited for this child ends on its own again.
        self.arm_agent_ends(Instant::now());
        log("background_agent_stopped", json!({ "task_id": b.task_id, "why": why, "kind": b.kind_name() }));
        true
    }

    /// Whether a background agent (or a child of one) has this task id.
    pub(in crate::chat) fn has_background(&self, task_id: &str) -> bool {
        self.background.iter().any(|b| b.task_id == task_id)
    }

    /// The ids of the top-level background agents that run.
    pub(in crate::chat) fn background_ids(&self) -> Vec<String> {
        self.background.iter().filter(|b| b.parent.is_none()).map(|b| b.task_id.clone()).collect()
    }

    fn end_background(&mut self, b: &mut Background) {
        let status = end_status();
        self.close_workflow(b, status);
        let report = if status == "completed" { self.agent_report(b) } else { None };
        if let Some(usage) = b.unseen() {
            let model = self.s.model.clone();
            self.charge_agent(&model, &usage);
        }
        if b.work.is_none() && b.parent.is_none() && b.kind == Kind::Agent {
            // The subagent's own work, then its task's end.
            let read = self.tool_id();
            let input = json!({ "file_path": self.s.cwd.join("Cargo.toml").to_string_lossy() });
            let msg = self.agent_message(
                json!([{ "type": "tool_use", "id": read, "name": "Read", "input": input }]),
                "tool_use",
                &b.working(),
            );
            let uuid = self.s.uuid();
            emit(
                &json!({ "type": "assistant", "message": msg, "parent_tool_use_id": b.tool_use_id, "agent_id": b.task_id,
                          "subagent_type": b.agent_type, "task_description": b.description,
                          "session_id": self.s.session_id, "uuid": uuid }),
            );
            self.agent_progress(b, "Read", "Reading the workspace manifest");
            let (path, content) = (input["file_path"].as_str().unwrap_or("Cargo.toml").to_string(), "1\t[workspace]\n");
            self.tool_result(
                &read,
                json!(content),
                false,
                Some(&b.tool_use_id),
                super::results::read_text(&path, content),
            );
        }
        let ms = b.started.elapsed().as_millis() as u64;
        // shape: SDKTaskUpdatedMessage (DTS:6840-6863), `patch.error`; the text is the fake's.
        let patch = match status {
            "failed" => json!({ "status": status, "error": FAILURE }),
            _ => json!({ "status": status }),
        };
        self.system(json!({ "subtype": "task_updated", "task_id": b.task_id, "run_id": b.run_id, "patch": patch }));
        let summary = format!("{} {status}", b.label());
        // The CLI's count: the last context and all output.
        let (tokens, uses) = match (&b.work, b.kind) {
            (Some(_), _) => b.used(),
            (None, Kind::Agent) => (WORKING + OUTPUT * (1 + u64::from(b.spawned)), 1),
            (None, Kind::Workflow(_)) => (4_800, 3),
        };
        // 2.1.331 (b3-background:41): the summary may be the agent's own answer, and says so.
        self.system(json!({
            "subtype": "task_notification", "task_id": b.task_id, "run_id": b.run_id, "tool_use_id": b.tool_use_id, "status": status,
            "output_file": b.output_file, "summary": report.unwrap_or(&summary), "summary_is_report": report.is_some(),
            "usage": { "total_tokens": tokens, "tool_uses": uses, "duration_ms": ms }
        }));
        self.background_set();
        log(
            "background_agent_ended",
            json!({ "task_id": b.task_id, "status": status, "turn": !self.eof && b.parent.is_none(), "kind": b.kind_name() }),
        );
        if !self.eof && b.parent.is_none() {
            self.notification_turn(b, status, &summary);
        }
    }

    /// The turn the CLI starts on its own to deliver a task notification to the model: an init
    /// without uuids and a result that names the run. No user message is printed
    /// (b3-background:53-73).
    fn notification_turn(&mut self, b: &Background, status: &str, summary: &str) {
        let started = Instant::now();
        self.in_turn = true;
        self.interrupted = false;
        self.session_state("running");
        let origin = json!({ "kind": "task-notification", "producer": "session-task", "runId": b.run_id });
        if !self.init_sent || self.init_mode == crate::chat::InitMode::PerMessage {
            self.emit_init();
        }
        let mut acc = Acc::default();
        let text = match b.kind {
            Kind::Agent => format!("The background agent ended ({status}): {summary}."),
            Kind::Workflow(_) => format!("The workflow ended ({status}): {summary}."),
        };
        let r = self.model_call(&mut acc, vec![json!({ "type": "text", "text": text })], "end_turn", 2);
        self.in_turn = false;
        let mut result = match r {
            Ok(()) => self.result(&acc, "success", false, &text, vec![], started, "completed"),
            Err(_) => self.result(
                &acc,
                "error_during_execution",
                true,
                "",
                vec![crate::chat::turn::interrupted_error("aborted_streaming")],
                started,
                "aborted_streaming",
            ),
        };
        result["origin"] = origin;
        emit(&result);
        self.interrupted = false;
    }

    /// `system/background_tasks_changed` with the whole live set: the background agents
    /// plus the other live tasks (`work.rs`: background shells, ambient watchers).
    pub(in crate::chat) fn background_set(&mut self) {
        let mut tasks: Vec<Value> = self
            .background
            .iter()
            .map(|b| {
                let mut t = json!({ "task_id": b.task_id, "run_id": b.run_id, "description": b.description });
                match b.kind {
                    Kind::Agent => {
                        t["task_type"] = json!("local_agent");
                        t["subagent_type"] = json!(b.agent_type);
                    }
                    Kind::Workflow(_) => t["task_type"] = json!("local_workflow"),
                }
                if let Some(p) = &b.parent {
                    t["parent_task_id"] = json!(p);
                }
                t
            })
            .collect();
        tasks.extend(self.live_tasks.iter().cloned());
        self.system(json!({ "subtype": "background_tasks_changed", "tasks": tasks }));
    }

    pub(in crate::chat) fn system(&mut self, mut v: Value) {
        v["type"] = json!("system");
        v["session_id"] = json!(self.s.session_id);
        v["uuid"] = json!(self.s.uuid());
        emit(&v);
    }
}
