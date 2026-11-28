//! Background work: the CLI's task registry and its frames.
//!
//! - `system/task_started` -> `taskStarted`, `system/task_updated` -> `taskUpdated`,
//!   `system/task_notification` -> `taskEnded` (stored), `system/task_progress` ->
//!   `taskProgress` (transient), keyed by `task_id` (a subagent's `agent_id`). A resumed task
//!   keeps its id and gets a new `run_id`; run ids sort in start order, so a frame of an
//!   older run than the one shown is late and dropped (TS:5793-5805).
//! - `system/background_tasks_changed` -> `backgroundTasksChanged`: the CLI's live set
//!   (replace semantics), without ambient tasks in the list but with their count; a task of
//!   the registry the set no longer lists has ended.
//! - `tool_progress` -> `toolProgress` (transient heartbeats, with `subagent_retry`).
//! - `system/session_state_changed` -> `sessionStateChanged` (needs
//!   `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`): a cross-check for the close predicate.
//!
//! The registry stays with the chat across its processes, so a notification without
//! `tool_use_id` still finds its Agent call. The session reads its facts through
//! [`Signal`]s: the live set and the backgrounded tasks still running.

use std::collections::HashMap;

use monolith_core::{EventKind, Timestamp};
use serde_json::{Value, json};

use super::{MAX_RESULT_BYTES, Mapped, Signal, StreamMapper, clean_text, s, truncate, u};

/// The end states a task notification names (Agent SDK `SDKTaskNotificationMessage`).
const END_STATUSES: &[&str] = &["completed", "failed", "stopped"];
/// `task_updated` statuses (`patch.status`, TS:6840-6863).
const STATUSES: &[&str] = &["pending", "running", "completed", "failed", "killed", "paused"];
/// Tasks the registry remembers at most (ended ones are dropped first).
const MAX_TASKS: usize = 512;
/// Longest description or summary line kept in a task event (the end's summary keeps
/// [`MAX_RESULT_BYTES`]).
const MAX_LINE: usize = 2000;

/// One task the CLI reported (`task_started`, or a launch result).
#[derive(Clone, Debug, Default)]
pub struct TaskEntry {
    pub run_id: Option<String>,
    /// The call that first started it (the subagent block's key).
    pub tool_use_id: Option<String>,
    /// `shell`, `agent`, `workflow`, `monitor`, `mcp`, `remote` or `other` ([`task_kind`]).
    pub kind: &'static str,
    pub ambient: bool,
    /// It runs in the background (`is_backgrounded`, or an `async_launched` result).
    pub background: bool,
    /// Started and not ended yet.
    pub running: bool,
    /// The file the CLI named for its output: a shell's launch result names it while it runs,
    /// `task_notification.output_file` at its end, the runtime's own look when neither did. Read
    /// only by the runtime (never shown, never an event).
    pub output_file: Option<String>,
    /// A workflow run's phases as its last list said ([`super::workflow::progress`]): every
    /// progress event of the run carries them, so a frame without a list loses nothing.
    pub workflow: Option<Value>,
}

/// The kind of a task from its `task_type` (TS:6792-6838): `local_bash` (and the
/// PowerShell tool's tasks) are shells, `local_agent` agents, `local_workflow` workflows,
/// `mcp_task` MCP tasks, `remote_agent` cloud sessions; a monitor task (`local_monitor`,
/// `monitor`) is a monitor.
pub fn task_kind(task_type: Option<&str>) -> &'static str {
    match task_type.unwrap_or("") {
        "local_bash" | "local_powershell" | "bash" | "shell" => "shell",
        "local_agent" | "agent" => "agent",
        "local_workflow" | "workflow" => "workflow",
        "local_monitor" | "monitor" => "monitor",
        "mcp_task" | "mcp" => "mcp",
        "remote_agent" | "remote" => "remote",
        _ => "other",
    }
}

/// An id-like string field (a task, run or call id), cleaned and capped.
pub(super) fn id(v: &Value, key: &str) -> Option<String> {
    s(v, key).filter(|t| !t.is_empty() && t.len() <= 128).map(clean_text).filter(|t| !t.is_empty())
}

fn line(v: &Value, key: &str) -> Option<String> {
    s(v, key).map(|t| clean_text(truncate(t, MAX_LINE).0))
}

/// `true` when a frame of run `frame` is older than the run `shown` (run ids sort in start
/// order; a frame without a run id is never late).
fn is_late(shown: Option<&str>, frame: Option<&str>) -> bool {
    matches!((shown, frame), (Some(a), Some(b)) if b < a)
}

/// `{tokens, toolUses, durationMs}` from a task's `usage` (`total_tokens`, `tool_uses`,
/// `duration_ms`), or null.
fn task_usage(v: Option<&Value>) -> Value {
    match v.filter(|x| x.is_object()) {
        Some(x) => {
            json!({ "tokens": u(x, "total_tokens"), "toolUses": u(x, "tool_uses"), "durationMs": u(x, "duration_ms") })
        }
        None => Value::Null,
    }
}

impl StreamMapper {
    /// The registry's entry for a task id.
    pub fn task(&self, task_id: &str) -> Option<&TaskEntry> {
        self.tasks.get(task_id)
    }

    /// A task this chat knows of that still runs: started and not ended in the registry, or
    /// in the CLI's last live set.
    pub fn task_is_live(&self, task_id: &str) -> bool {
        self.tasks.get(task_id).is_some_and(|t| t.running) || self.live_set.iter().any(|t| t == task_id)
    }

    /// A main-thread tool call that runs now and can move to the background (Bash,
    /// PowerShell, an Agent call): the `background_tasks` control's target.
    pub fn foreground_call(&self, tool_use_id: &str) -> bool {
        self.tools.get(tool_use_id).is_some_and(|c| {
            matches!(c.name.as_str(), "Bash" | "PowerShell" | "Agent" | "Task")
                && self.call_info.get(tool_use_id).is_none_or(|i| i.parent.is_none())
        })
    }

    /// Where a task's output goes: the file its launch result named (a shell in the
    /// background, before or after its `task_started`), or the one the runtime found.
    pub fn note_output_file(&mut self, task_id: &str, path: String) {
        match self.tasks.get_mut(task_id) {
            Some(entry) => entry.output_file = Some(path),
            None => {
                let entry = TaskEntry {
                    kind: "shell",
                    background: true,
                    running: true,
                    output_file: Some(path),
                    ..TaskEntry::default()
                };
                self.put_task(task_id, entry);
            }
        }
    }

    /// Backgrounded tasks still running (ambient included), for the close predicate.
    fn running_background(&self) -> usize {
        self.tasks.values().filter(|t| t.running && t.background).count()
    }

    /// Records a task, dropping the oldest ended ones beyond [`MAX_TASKS`].
    fn put_task(&mut self, task_id: &str, entry: TaskEntry) {
        if !self.tasks.contains_key(task_id) {
            self.task_order.push_back(task_id.to_string());
            while self.tasks.len() >= MAX_TASKS {
                let Some(old) = self.task_order.iter().position(|t| self.tasks.get(t).is_none_or(|e| !e.running))
                else {
                    break;
                };
                if let Some(t) = self.task_order.remove(old) {
                    self.tasks.remove(&t);
                }
            }
        }
        self.tasks.insert(task_id.to_string(), entry);
    }

    /// The running-task signal, after any registry change.
    fn task_signal(&self, out: &mut Mapped) {
        out.signals.push(Signal::RunningTasks(self.running_background()));
    }

    /// An Agent call launched in the background (its result said so): the registry knows
    /// the task, so its end finds the call.
    pub(super) fn launched(&mut self, task_id: &str, tool_use_id: &str, out: &mut Mapped) {
        let mut entry = self.tasks.get(task_id).cloned().unwrap_or_default();
        entry.tool_use_id.get_or_insert_with(|| tool_use_id.to_string());
        if entry.kind.is_empty() {
            entry.kind = "agent";
        }
        if !entry.running && entry.output_file.is_none() {
            entry.running = true;
        }
        entry.background = true;
        self.put_task(task_id, entry);
        self.task_signal(out);
    }

    /// `system/task_started` (TS:6792-6838). `prompt` is what the task was asked, cut at
    /// [`MAX_LINE`]: the Agent call has all of it, unless its input was too large to keep.
    pub(super) fn task_started(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let Some(task_id) = id(v, "task_id") else { return };
        let run_id = id(v, "run_id");
        let known = self.tasks.get(&task_id).cloned();
        if is_late(known.as_ref().and_then(|t| t.run_id.as_deref()), run_id.as_deref()) {
            return;
        }
        let task_type = s(v, "task_type").map(|t| clean_text(truncate(t, 64).0));
        let kind = task_kind(task_type.as_deref());
        let tool_use_id = id(v, "tool_use_id");
        let background = v.get("is_backgrounded").and_then(Value::as_bool) == Some(true);
        let ambient = v.get("ambient").and_then(Value::as_bool) == Some(true);
        // The block of a resumed task is the one its first call made (TS:1755-1757).
        let root = known.as_ref().and_then(|t| t.tool_use_id.clone()).or_else(|| tool_use_id.clone());
        let entry = TaskEntry {
            run_id: run_id.clone(),
            tool_use_id: root.clone(),
            kind,
            ambient,
            background: background || known.as_ref().is_some_and(|t| t.background),
            running: true,
            // Named by a launch result that came first.
            output_file: known.as_ref().and_then(|t| t.output_file.clone()),
            workflow: None,
        };
        if kind == "agent"
            && entry.background
            && let Some(call) = &root
        {
            self.background.insert(task_id.clone(), call.clone());
        }
        self.put_task(&task_id, entry);
        out.events.push(self.event(
            ts,
            EventKind::TaskStarted,
            json!({
                "taskId": task_id,
                "runId": run_id,
                "toolUseId": tool_use_id,
                "rootToolUseId": root,
                "parentTaskId": id(v, "parent_task_id"),
                "depth": v.get("spawn_depth").and_then(Value::as_u64).unwrap_or(0),
                "taskType": task_type,
                "kind": kind,
                "subagentType": line(v, "subagent_type"),
                "workflowName": line(v, "workflow_name"),
                "description": line(v, "description").unwrap_or_default(),
                "prompt": line(v, "prompt").filter(|p| !p.trim().is_empty()),
                "background": background,
                "ambient": ambient,
            }),
        ));
        self.task_signal(out);
    }

    /// `system/task_progress` (TS:6761-6790): transient; `summary` is a model-written line
    /// only with `agentProgressSummaries` (off), an MCP server's status, or a workflow run's
    /// script description. A workflow run's carries its phases (`workflow`, the last list's
    /// when this frame has none) and no `lastTool`: its `last_tool_name` is the label of the
    /// agent that changed last.
    pub(super) fn task_progress(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let Some(task_id) = id(v, "task_id") else { return };
        let run_id = id(v, "run_id");
        if is_late(self.tasks.get(&task_id).and_then(|t| t.run_id.as_deref()), run_id.as_deref()) {
            return;
        }
        let rows =
            v.get("workflow_progress").and_then(Value::as_array).map(|r| super::workflow::progress(r.as_slice()));
        let known = self.tasks.get_mut(&task_id);
        let is_workflow = rows.is_some() || known.as_ref().is_some_and(|t| t.kind == "workflow");
        let workflow = match known {
            Some(t) => {
                if rows.is_some() {
                    t.workflow.clone_from(&rows);
                }
                t.workflow.clone()
            }
            None => rows,
        };
        let mut p = json!({
            "taskId": task_id,
            "runId": run_id,
            "usage": task_usage(v.get("usage")),
            "lastTool": if is_workflow { None } else { line(v, "last_tool_name") },
            "summary": line(v, "summary"),
        });
        if is_workflow {
            p["workflow"] = workflow.unwrap_or(Value::Null);
        }
        out.events.push(self.event(ts, EventKind::TaskProgress, p));
    }

    /// `system/task_updated` (TS:6840-6863): the patch fields that are present.
    pub(super) fn task_updated(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let Some(task_id) = id(v, "task_id") else { return };
        let run_id = id(v, "run_id");
        if is_late(self.tasks.get(&task_id).and_then(|t| t.run_id.as_deref()), run_id.as_deref()) {
            return;
        }
        let patch = v.get("patch").filter(|p| p.is_object()).cloned().unwrap_or_else(|| json!({}));
        let mut p = json!({ "taskId": task_id, "runId": run_id });
        let status = s(&patch, "status").filter(|st| STATUSES.contains(st));
        if let Some(st) = status {
            p["status"] = json!(st);
        }
        if let Some(d) = line(&patch, "description") {
            p["description"] = json!(d);
        }
        if let Some(e) = line(&patch, "error") {
            p["error"] = json!(e);
        }
        if let Some(t) = patch.get("end_time").filter(|t| t.is_number()) {
            p["endTime"] = t.clone();
        }
        if let Some(ms) = patch.get("total_paused_ms").and_then(Value::as_u64) {
            p["pausedMs"] = json!(ms);
        }
        let moved = patch.get("is_backgrounded").and_then(Value::as_bool);
        if let Some(b) = moved {
            p["background"] = json!(b);
        }
        out.events.push(self.event(ts, EventKind::TaskUpdated, p));
        let mut entry =
            self.tasks.get(&task_id).cloned().unwrap_or(TaskEntry { running: true, ..TaskEntry::default() });
        if matches!(status, Some("completed" | "failed" | "killed")) {
            entry.running = false;
        }
        if moved == Some(true) && !entry.background {
            entry.background = true;
            // A foreground Agent call the user moved to the background (`background_tasks`,
            // Ctrl+B): its block runs on after its call returns.
            if entry.kind == "agent"
                && let Some(call) = entry.tool_use_id.clone()
                && self.tools.contains_key(&call)
            {
                self.background.insert(task_id.clone(), call.clone());
                out.events.push(self.event(
                    ts,
                    EventKind::Other("subagentBackgrounded".into()),
                    json!({ "toolUseId": call, "taskId": task_id, "via": "moved" }),
                ));
            }
        }
        if entry.kind.is_empty() {
            entry.kind = "other";
        }
        self.put_task(&task_id, entry);
        self.task_signal(out);
    }

    /// `system/background_tasks_changed` (TS:5876-5908): the full live set; ambient tasks
    /// are counted, not listed. A backgrounded task of the registry the set no longer lists
    /// has ended (its notification may have come from an earlier process or be lost).
    pub(super) fn background_tasks(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let rows: Vec<&Value> = v.get("tasks").and_then(Value::as_array).into_iter().flatten().collect();
        let all = rows.len();
        let ambient = rows.iter().filter(|t| t.get("ambient").and_then(Value::as_bool) == Some(true)).count();
        self.live_set = rows.iter().filter_map(|t| id(t, "task_id")).collect();
        let tasks: Vec<Value> = rows
            .iter()
            .filter(|t| t.get("ambient").and_then(Value::as_bool) != Some(true))
            .map(|t| {
                let task_type = s(t, "task_type").map(|x| clean_text(truncate(x, 64).0));
                json!({
                    "taskId": id(t, "task_id"),
                    "runId": id(t, "run_id"),
                    "taskType": task_type,
                    "kind": task_kind(task_type.as_deref()),
                    "description": line(t, "description"),
                    "subagentType": line(t, "subagent_type"),
                    "parentTaskId": id(t, "parent_task_id"),
                })
            })
            .collect();
        let live = self.live_set.clone();
        for (task_id, t) in &mut self.tasks {
            if t.running && t.background && !live.contains(task_id) {
                t.running = false;
            }
        }
        out.signals.push(Signal::BackgroundTasks { all, ambient });
        out.events.push(self.event(
            ts,
            EventKind::BackgroundTasksChanged,
            json!({ "tasks": tasks, "ambient": ambient }),
        ));
        self.task_signal(out);
    }

    /// `system/task_notification`: a task completed, failed or was stopped. `toolUseId` is
    /// the call that launched it: the notification's own, else the Agent call whose launch
    /// named this task. An unknown status reads `stopped` (neither completed nor failed).
    /// `report` says that the summary is the agent's own answer (`summary_is_report`;
    /// b3-background:41), not the CLI's line about its end.
    /// `output_file` stays in the registry (the output tail reads it); it is never an event.
    /// A workflow run's end keeps its phases (`workflow`, stored): the end's own list, unless
    /// it left rows out and a progress list came before, else the last progress list.
    pub(super) fn task_notification(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let task_id = id(v, "task_id");
        let launched = task_id.as_deref().and_then(|t| self.background.remove(t));
        let known = task_id.as_deref().and_then(|t| self.tasks.get(t)).cloned();
        let tool_use_id =
            id(v, "tool_use_id").or(launched).or_else(|| known.as_ref().and_then(|t| t.tool_use_id.clone()));
        if task_id.is_none() && tool_use_id.is_none() {
            return;
        }
        if let Some(call) = &tool_use_id {
            self.background.retain(|_, c| c != call);
        }
        let status = s(v, "status").filter(|st| END_STATUSES.contains(st)).unwrap_or("stopped");
        let (summary, _) = truncate(s(v, "summary").unwrap_or(""), MAX_RESULT_BYTES);
        let mut p = json!({
            "taskId": task_id,
            "toolUseId": tool_use_id,
            "status": status,
            "summary": clean_text(summary),
            "report": v.get("summary_is_report").and_then(Value::as_bool) == Some(true),
            "runId": id(v, "run_id"),
            "reason": s(v, "reason").map(|r| clean_text(truncate(r, 64).0)),
            "usage": task_usage(v.get("usage")),
            "kind": known.as_ref().map(|t| t.kind).filter(|k| !k.is_empty()),
        });
        if v.get("ambient").and_then(Value::as_bool) == Some(true) || known.as_ref().is_some_and(|t| t.ambient) {
            p["ambient"] = Value::Bool(true);
        }
        let last = known.as_ref().and_then(|t| t.workflow.clone());
        let omitted = v.get("workflow_progress_omitted").and_then(Value::as_u64).unwrap_or(0) > 0;
        let workflow = match v.get("workflow_progress").and_then(Value::as_array) {
            Some(rows) if !omitted || last.is_none() => Some(super::workflow::progress(rows)),
            _ => last,
        };
        if let Some(w) = &workflow {
            p["workflow"] = w.clone();
        }
        out.events.push(self.event(ts, EventKind::TaskEnded, p));
        if let Some(task_id) = &task_id {
            let mut entry = known.unwrap_or(TaskEntry { kind: "other", ..TaskEntry::default() });
            entry.running = false;
            entry.workflow = workflow;
            if let Some(f) = s(v, "output_file").filter(|f| !f.is_empty() && f.len() <= 1024) {
                entry.output_file = Some(f.to_string());
            }
            if entry.tool_use_id.is_none() {
                entry.tool_use_id.clone_from(&tool_use_id);
            }
            self.put_task(task_id, entry);
        }
        self.task_signal(out);
    }

    /// `tool_progress` (TS:5717-5754): a heartbeat of a long tool call (transient), with
    /// the subagent's API retry when it waits one out (`subagent_retry`).
    // shape: the documented `tool_progress` names `subagent_retry` without its fields;
    // `attempt`, `max_retries`, `retry_delay_ms`, `error_status` follow `system/api_retry`.
    pub(super) fn tool_progress(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let Some(call) = id(v, "tool_use_id") else { return };
        let mut p = json!({
            "toolUseId": call,
            "toolName": line(v, "tool_name"),
            "parentToolUseId": id(v, "parent_tool_use_id"),
            "elapsedS": v.get("elapsed_time_seconds").and_then(Value::as_f64),
            "taskId": id(v, "task_id"),
        });
        if let Some(r) = v.get("subagent_retry").filter(|r| r.is_object()) {
            p["retry"] = json!({
                "attempt": r.get("attempt").and_then(Value::as_u64),
                "maxRetries": r.get("max_retries").and_then(Value::as_u64),
                "delayMs": r.get("retry_delay_ms").and_then(Value::as_u64),
                "errorStatus": r.get("error_status").and_then(Value::as_u64),
            });
        }
        out.events.push(self.event(ts, EventKind::ToolProgress, p));
    }

    /// `system/session_state_changed {state: idle | running | requires_action}`.
    pub(super) fn session_state(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let state = match s(v, "state") {
            Some("idle") => "idle",
            Some("running") => "running",
            Some("requires_action") => "requiresAction",
            _ => return,
        };
        out.signals.push(Signal::SessionState(state));
        out.events.push(self.event(ts, EventKind::SessionStateChanged, json!({ "state": state })));
    }

    /// The process ended: nothing it ran runs on (the registry keeps the ids for late
    /// notifications); the live set starts empty in the next process.
    pub(super) fn end_tasks(&mut self) {
        for t in self.tasks.values_mut() {
            t.running = false;
        }
        self.live_set.clear();
    }
}

/// Coalesces transient progress (`taskProgress`, `toolProgress`): the latest frame per task
/// or call waits, and all go out together at most once per [`PROGRESS_FRAME_MS`]; a frame
/// of a task whose end is published first is dropped.
#[derive(Debug, Default)]
pub struct ProgressFrames {
    pending: HashMap<String, monolith_core::Event>,
    order: Vec<String>,
    last_flush: Option<Timestamp>,
}

/// Progress frames go out at least this far apart.
pub const PROGRESS_FRAME_MS: i64 = 16;

/// The key a progress event is coalesced under, or None for any other event.
fn progress_key(e: &monolith_core::Event) -> Option<String> {
    match e.kind {
        EventKind::TaskProgress => e.payload["taskId"].as_str().map(|t| format!("task:{t}")),
        EventKind::ToolProgress => e.payload["toolUseId"].as_str().map(|t| format!("tool:{t}")),
        _ => None,
    }
}

impl ProgressFrames {
    /// Takes the progress events out of `events` (they wait here) and drops waiting ones
    /// whose task ended in `events`; returns the frame to publish now when one is due.
    pub fn take(&mut self, events: &mut Vec<monolith_core::Event>, ts: Timestamp) -> Vec<monolith_core::Event> {
        let mut kept = Vec::with_capacity(events.len());
        for e in events.drain(..) {
            if let Some(key) = progress_key(&e) {
                if !self.pending.contains_key(&key) {
                    self.order.push(key.clone());
                }
                self.pending.insert(key, e);
                continue;
            }
            if e.kind == EventKind::TaskEnded
                && let Some(t) = e.payload["taskId"].as_str()
            {
                let key = format!("task:{t}");
                self.pending.remove(&key);
                self.order.retain(|k| *k != key);
            }
            if (e.kind == EventKind::ToolCallFinished || e.kind == EventKind::ToolCallFailed)
                && let Some(t) = e.payload["toolUseId"].as_str()
            {
                let key = format!("tool:{t}");
                self.pending.remove(&key);
                self.order.retain(|k| *k != key);
            }
            kept.push(e);
        }
        *events = kept;
        self.flush_due(ts)
    }

    /// The waiting frame when its time has come (the session's timer).
    pub fn flush_due(&mut self, ts: Timestamp) -> Vec<monolith_core::Event> {
        if self.due(ts).is_some_and(|d| d <= ts) { self.flush(ts) } else { Vec::new() }
    }

    /// When the waiting frame may go out (None: nothing waits).
    pub fn due(&self, _now: Timestamp) -> Option<Timestamp> {
        if self.pending.is_empty() {
            return None;
        }
        Some(self.last_flush.map_or(Timestamp(i64::MIN), |t| Timestamp(t.0.saturating_add(PROGRESS_FRAME_MS))))
    }

    /// The waiting frame, in arrival order; the next one waits [`PROGRESS_FRAME_MS`].
    pub fn flush(&mut self, ts: Timestamp) -> Vec<monolith_core::Event> {
        if self.pending.is_empty() {
            return Vec::new();
        }
        self.last_flush = Some(ts);
        let order = std::mem::take(&mut self.order);
        order
            .into_iter()
            .filter_map(|k| self.pending.remove(&k))
            .map(|mut e| {
                e.ts = ts;
                e
            })
            .collect()
    }

    /// Drops what waits (the process ended).
    pub fn clear(&mut self) {
        self.pending.clear();
        self.order.clear();
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    fn agent_call(m: &mut StreamMapper, id: &str) {
        m.map(&json!({ "type": "assistant", "message": { "id": format!("m-{id}"), "content": [
            { "type": "tool_use", "id": id, "name": "Agent", "input": { "subagent_type": "Explore", "description": "Map it", "run_in_background": true } }
        ] } }), Timestamp(1));
    }

    fn launched(id: &str, structured: Value) -> Value {
        json!({ "type": "user", "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": id, "content": [{ "type": "text", "text": "Async agent launched successfully." }] }
        ] }, "parent_tool_use_id": null, "tool_use_result": structured })
    }

    fn sys(sub: &str, rest: Value) -> Value {
        let mut v = rest;
        v["type"] = json!("system");
        v["subtype"] = json!(sub);
        v
    }

    fn running(m: &Mapped) -> Option<usize> {
        m.signals.iter().rev().find_map(|s| match s {
            Signal::RunningTasks(n) => Some(*n),
            _ => None,
        })
    }

    #[test]
    fn a_background_agent_runs_on_until_its_task_notification() {
        let mut m = mapper();
        agent_call(&mut m, "toolu_bg");
        let r = m.map(
            &launched(
                "toolu_bg",
                json!({ "status": "async_launched", "isAsync": true, "agentId": "a5c2e8f41b09d7a36", "description": "Map it", "prompt": "...", "outputFile": "C:\\t\\a.output" }),
            ),
            Timestamp(5),
        );
        assert_eq!(
            kinds(&r),
            vec![EventKind::ToolCallFinished, EventKind::Other("subagentBackgrounded".into())],
            "launched is not stopped"
        );
        assert_eq!(
            r.events[0].payload["background"],
            json!({ "status": "async_launched", "taskId": "a5c2e8f41b09d7a36" })
        );
        assert_eq!(
            r.events[1].payload,
            json!({ "toolUseId": "toolu_bg", "taskId": "a5c2e8f41b09d7a36", "via": "launch", "status": "async_launched" })
        );
        assert_eq!(running(&r), Some(1));
        // The notification names the task only: the launch result supplies the call.
        let n = m.map(
            &json!({ "type": "system", "subtype": "task_notification", "task_id": "a5c2e8f41b09d7a36", "status": "failed", "output_file": "C:\\t\\a.output", "summary": "Agent \"Map it\" failed\u{202e}" }),
            Timestamp(9),
        );
        assert_eq!(kinds(&n), vec![EventKind::TaskEnded]);
        assert_eq!(
            n.events[0].payload,
            json!({ "taskId": "a5c2e8f41b09d7a36", "toolUseId": "toolu_bg", "status": "failed", "summary": "Agent \"Map it\" failed",
                    "report": false, "runId": null, "reason": null, "usage": null, "kind": "agent" })
        );
        assert!(EventKind::TaskEnded.persistence() == monolith_core::Persistence::Stored);
        assert!(m.background.is_empty());
        assert_eq!(running(&n), Some(0));
        assert_eq!(
            m.task("a5c2e8f41b09d7a36").unwrap().output_file.as_deref(),
            Some("C:\\t\\a.output"),
            "kept runtime-side"
        );
        assert!(!n.events[0].payload.to_string().contains("a.output"), "never in the event");
    }

    #[test]
    fn remote_launches_and_other_task_ends() {
        let mut m = mapper();
        agent_call(&mut m, "toolu_remote");
        let r = m.map(
            &launched(
                "toolu_remote",
                json!({ "status": "remote_launched", "taskId": "task_r1", "sessionUrl": "https://example.invalid/s", "description": "Map it", "prompt": "...", "outputFile": "x" }),
            ),
            Timestamp(5),
        );
        assert_eq!(r.events[0].payload["background"], json!({ "status": "remote_launched", "taskId": "task_r1" }));
        let n = m.map(
            &json!({ "type": "system", "subtype": "task_notification", "task_id": "task_r1", "tool_use_id": "toolu_remote", "status": "whatever", "summary": "" }),
            Timestamp(6),
        );
        assert_eq!(n.events[0].payload["status"], "stopped", "an unknown end reads stopped");
        assert_eq!(n.events[0].payload["toolUseId"], "toolu_remote");
        // A background Bash (no Agent call): the task id only; ambient ones say so.
        let b = m.map(
            &json!({ "type": "system", "subtype": "task_notification", "task_id": "b1", "status": "completed", "summary": "done", "ambient": true }),
            Timestamp(7),
        );
        assert_eq!(b.events[0].payload["toolUseId"], Value::Null);
        assert_eq!(b.events[0].payload["ambient"], true);
        assert!(
            m.map(&json!({ "type": "system", "subtype": "task_notification", "status": "completed" }), Timestamp(8))
                .events
                .is_empty(),
            "nothing to attribute it to"
        );
        // A completed (foreground) Agent result still stops its subagent at once.
        agent_call(&mut m, "toolu_fg");
        let f = m.map(&launched("toolu_fg", json!({ "status": "completed", "agentId": "a2" })), Timestamp(9));
        assert_eq!(kinds(&f), vec![EventKind::SubagentStopped, EventKind::ToolCallFinished]);
        assert_eq!(f.events[1].payload.get("background"), None);
    }

    /// The task frames of `SDKTaskStartedMessage`, `SDKTaskProgressMessage`,
    /// `SDKTaskUpdatedMessage` and `SDKBackgroundTasksChangedMessage` (TS:5608-5908).
    #[test]
    fn task_frames_carry_ids_runs_nesting_and_usage() {
        let mut m = mapper();
        agent_call(&mut m, "toolu_1");
        let s = m.map(
            &sys("task_started", json!({ "task_id": "a1", "run_id": "r2", "tool_use_id": "toolu_1", "description": "Map\u{202e} it",
                "task_type": "local_agent", "subagent_type": "Explore", "prompt": "Find\u{202e} every\ncaller", "is_backgrounded": true, "spawn_depth": 1 })),
            Timestamp(2),
        );
        assert_eq!(kinds(&s), vec![EventKind::TaskStarted]);
        assert_eq!(
            s.events[0].payload,
            json!({ "taskId": "a1", "runId": "r2", "toolUseId": "toolu_1", "rootToolUseId": "toolu_1", "parentTaskId": null, "depth": 1,
                    "taskType": "local_agent", "kind": "agent", "subagentType": "Explore", "workflowName": null,
                    "description": "Map it", "prompt": "Find every\ncaller", "background": true, "ambient": false })
        );
        assert_eq!(running(&s), Some(1));
        // A nested agent follows its parent task.
        let c = m.map(
            &sys(
                "task_started",
                json!({ "task_id": "a2", "run_id": "r1", "tool_use_id": "toolu_2", "task_type": "local_agent",
                "is_backgrounded": true, "spawn_depth": 2, "parent_task_id": "a1" }),
            ),
            Timestamp(3),
        );
        assert_eq!(c.events[0].payload["parentTaskId"], "a1");
        assert_eq!(c.events[0].payload["depth"], 2);
        assert!(c.events[0].payload["prompt"].is_null(), "none was sent");
        // Progress is transient and keyed by the task; a frame of an older run is late.
        let p = m.map(
            &sys("task_progress", json!({ "task_id": "a1", "run_id": "r2", "usage": { "total_tokens": 900, "tool_uses": 3, "duration_ms": 4100 }, "last_tool_name": "Grep" })),
            Timestamp(4),
        );
        assert_eq!(kinds(&p), vec![EventKind::TaskProgress]);
        assert!(p.events[0].kind.is_transient());
        assert_eq!(p.events[0].payload["usage"], json!({ "tokens": 900, "toolUses": 3, "durationMs": 4100 }));
        assert_eq!(p.events[0].payload["lastTool"], "Grep");
        assert!(
            m.map(&sys("task_progress", json!({ "task_id": "a1", "run_id": "r1" })), Timestamp(5)).events.is_empty()
        );
        // An update: only the patch fields that came.
        let u = m.map(
            &sys(
                "task_updated",
                json!({ "task_id": "a1", "run_id": "r2", "patch": { "status": "paused", "total_paused_ms": 30 } }),
            ),
            Timestamp(6),
        );
        assert_eq!(u.events[0].payload, json!({ "taskId": "a1", "runId": "r2", "status": "paused", "pausedMs": 30 }));
        // The live set: run and parent ids; ambient ones counted, not listed.
        let set = m.map(
            &sys("background_tasks_changed", json!({ "tasks": [
                { "task_id": "a1", "run_id": "r2", "task_type": "local_agent", "subagent_type": "Explore", "description": "Map it" },
                { "task_id": "a2", "run_id": "r1", "task_type": "local_agent", "parent_task_id": "a1" },
                { "task_id": "w1", "task_type": "local_monitor", "ambient": true }
            ] })),
            Timestamp(7),
        );
        assert_eq!(set.signals[0], Signal::BackgroundTasks { all: 3, ambient: 1 });
        let tasks = set.events[0].payload["tasks"].as_array().unwrap();
        assert_eq!(tasks.len(), 2);
        assert_eq!(tasks[1]["parentTaskId"], "a1");
        assert_eq!(tasks[0]["runId"], "r2");
        assert_eq!(set.events[0].payload["ambient"], 1);
        assert!(m.task_is_live("w1") && m.task_is_live("a2"));
        // A set that drops a task ends it in the registry.
        let empty = m.map(&sys("background_tasks_changed", json!({ "tasks": [] })), Timestamp(8));
        assert_eq!(running(&empty), Some(0));
        assert!(!m.task_is_live("a1"));
    }

    /// A call whose input is too large to keep is stored as its size only: the task still
    /// says what it was asked (its first 2000 bytes, cut at a character).
    #[test]
    fn a_long_prompt_survives_in_its_task() {
        let prompt = format!("Map every caller. {}", "ж".repeat(MAX_INPUT_BYTES));
        let mut m = mapper();
        let call = m.map(
            &json!({ "type": "assistant", "message": { "id": "m", "content": [
                { "type": "tool_use", "id": "toolu_1", "name": "Agent", "input": { "description": "Map it", "prompt": prompt } }
            ] } }),
            Timestamp(1),
        );
        assert_eq!(call.events[0].payload["inputTruncated"], true);
        assert!(call.events[0].payload["input"].get("prompt").is_none());
        let s = m.map(
            &sys(
                "task_started",
                json!({ "task_id": "a1", "tool_use_id": "toolu_1", "task_type": "local_agent", "prompt": prompt }),
            ),
            Timestamp(2),
        );
        let kept = s.events[0].payload["prompt"].as_str().unwrap();
        assert!(kept.starts_with("Map every caller. ж") && kept.ends_with('ж'));
        assert!((1999..=2000).contains(&kept.len()), "{}", kept.len());
        // A prompt of nothing is none.
        let blank = m.map(&sys("task_started", json!({ "task_id": "a2", "prompt": " \n" })), Timestamp(3));
        assert!(blank.events[0].payload["prompt"].is_null());
    }

    /// b3-background:32-41: the prompt on the start, and the end's summary is the agent's
    /// own answer.
    #[test]
    fn the_real_agent_keeps_its_prompt_and_its_end_is_a_report() {
        let mut m = mapper();
        let mut started = None;
        let mut ended = None;
        for l in crate::test_fixtures::recording("b3-background").lines() {
            let r: Value = serde_json::from_str(l).unwrap();
            if r["dir"] != "out" || !r["line"].is_object() {
                continue;
            }
            for e in m.map(&r["line"], Timestamp(1)).events {
                let agent = e.payload["kind"] == "agent";
                match e.kind {
                    EventKind::TaskStarted if agent => started = Some(e.payload),
                    EventKind::TaskEnded if agent => ended = Some(e.payload),
                    EventKind::TaskEnded => assert_eq!(e.payload["report"], false, "a command has none"),
                    _ => {}
                }
            }
        }
        let (started, ended) = (started.unwrap(), ended.unwrap());
        assert_eq!(started["prompt"], "Reply with only the word SUBDONE. Use no tools.");
        assert_eq!((&ended["summary"], &ended["report"]), (&json!("SUBDONE"), &json!(true)));
        assert_eq!(ended["usage"]["tokens"], 20_600);
    }

    #[test]
    fn a_foreground_agent_moved_to_the_background_keeps_running_past_its_result() {
        let mut m = mapper();
        m.map(&json!({ "type": "assistant", "message": { "id": "m", "content": [
            { "type": "tool_use", "id": "toolu_f", "name": "Agent", "input": { "subagent_type": "Plan", "description": "Plan it" } }
        ] } }), Timestamp(1));
        m.map(&sys("task_started", json!({ "task_id": "a9", "tool_use_id": "toolu_f", "task_type": "local_agent", "is_backgrounded": false })), Timestamp(2));
        let u =
            m.map(&sys("task_updated", json!({ "task_id": "a9", "patch": { "is_backgrounded": true } })), Timestamp(3));
        assert_eq!(kinds(&u), vec![EventKind::TaskUpdated, EventKind::Other("subagentBackgrounded".into())]);
        assert_eq!(u.events[1].payload, json!({ "toolUseId": "toolu_f", "taskId": "a9", "via": "moved" }));
        // Its call returns: no stop, the task's end closes it.
        let r = m.map(&launched("toolu_f", json!({ "status": "completed", "agentId": "a9" })), Timestamp(4));
        assert!(!kinds(&r).contains(&EventKind::SubagentStopped), "{:?}", kinds(&r));
        assert_eq!(r.events[0].payload["background"]["taskId"], "a9");
    }

    #[test]
    fn heartbeats_retries_and_session_states() {
        let mut m = mapper();
        let h = m.map(&json!({ "type": "tool_progress", "tool_use_id": "t1", "tool_name": "Bash", "elapsed_time_seconds": 30.5, "heartbeat": true }), Timestamp(1));
        assert_eq!(kinds(&h), vec![EventKind::ToolProgress]);
        assert!(h.events[0].kind.is_transient());
        assert_eq!(h.events[0].payload["elapsedS"], 30.5);
        let r = m.map(
            &json!({ "type": "tool_progress", "tool_use_id": "t2", "tool_name": "Agent", "task_id": "a1",
            "subagent_retry": { "attempt": 2, "max_retries": 10, "retry_delay_ms": 8000, "error_status": 529 } }),
            Timestamp(2),
        );
        assert_eq!(
            r.events[0].payload["retry"],
            json!({ "attempt": 2, "maxRetries": 10, "delayMs": 8000, "errorStatus": 529 })
        );
        let st = m.map(&sys("session_state_changed", json!({ "state": "requires_action" })), Timestamp(3));
        assert_eq!(st.signals, vec![Signal::SessionState("requiresAction")]);
        assert_eq!(st.events[0].payload, json!({ "state": "requiresAction" }));
        assert!(m.map(&sys("session_state_changed", json!({ "state": "dancing" })), Timestamp(4)).events.is_empty());
    }

    /// A workflow agent's row as 2.1.331 sends it (`workflow_progress`).
    fn wf_agent(index: u64, phase: u64, title: &str, state: &str, at: u64) -> Value {
        let mut row = json!({ "type": "workflow_agent", "index": index, "label": format!("{}:{index}", title.to_lowercase()),
            "phaseIndex": phase, "phaseTitle": title, "agentId": format!("a{index:016x}"), "model": "claude-sonnet-5-5",
            "state": state, "queuedAt": at, "lastProgressAt": at + 500,
            "promptPreview": "Strip the references to the docs from the comments of one batch of files" });
        if state != "start" {
            row["startedAt"] = json!(at + 10);
            row["tokens"] = json!(1200);
            row["toolCalls"] = json!(4);
        }
        if state == "done" {
            row["durationMs"] = json!(3000);
            row["resultPreview"] = json!("{\"edited\":3}");
        }
        row
    }

    fn wf_phases() -> Vec<Value> {
        ["Clean", "Review", "Extract", "Verify", "Write"]
            .iter()
            .enumerate()
            .map(|(i, t)| json!({ "type": "workflow_phase", "index": i + 1, "title": t }))
            .collect()
    }

    /// A workflow run as 2.1.331 reports it: its start, progress frames whose `description`
    /// and `last_tool_name` name the agent that changed last ("Clean: clean:12", "clean:12"),
    /// with the whole row list or (an agent's progress alone) none, then its end without one.
    #[test]
    fn a_workflow_reports_its_phases_never_an_agent_label_as_its_tool() {
        let mut m = mapper();
        m.map(&json!({ "type": "assistant", "message": { "id": "m-wf", "content": [
            { "type": "tool_use", "id": "toolu_wf", "name": "Workflow", "input": { "script": "export const meta = { name: 'strip-docs', phases: [{ title: 'Clean' }] }" } }
        ] } }), Timestamp(1));
        let s = m.map(
            &sys("task_started", json!({ "task_id": "w1f2", "run_id": "wf_1", "tool_use_id": "toolu_wf", "task_type": "local_workflow",
                "workflow_name": "strip-docs", "description": "Strip documentation references", "is_backgrounded": true, "spawn_depth": 0 })),
            Timestamp(2),
        );
        assert_eq!(s.events[0].payload["kind"], "workflow");
        let mut rows = wf_phases();
        rows.extend((1..=12).map(|i| wf_agent(i, 1, "Clean", if i < 12 { "done" } else { "progress" }, 1000 * i)));
        rows.push(json!({ "type": "workflow_log", "message": "batch 12 of 12" }));
        let p = m.map(
            &sys("task_progress", json!({ "task_id": "w1f2", "run_id": "wf_1", "tool_use_id": "toolu_wf", "description": "Clean: clean:12",
                "usage": { "total_tokens": 14_400, "tool_uses": 48, "duration_ms": 30_000 }, "last_tool_name": "clean:12", "workflow_progress": rows })),
            Timestamp(3),
        );
        let e = &p.events[0].payload;
        assert_eq!(e["lastTool"], Value::Null, "the label of an agent is no tool");
        let phases = e["workflow"]["phases"].as_array().unwrap();
        let titles: Vec<&str> = phases.iter().map(|r| r["title"].as_str().unwrap()).collect();
        assert_eq!(titles, ["Clean", "Review", "Extract", "Verify", "Write"]);
        assert_eq!(
            phases[0]["agents"],
            json!({ "total": 12, "queued": 0, "running": 1, "done": 11, "failed": 0, "stopped": 0, "skipped": 0 })
        );
        assert_eq!(phases[1]["agents"]["total"], 0);
        // The label names only its agent, under its phase.
        assert_eq!(
            phases[0]["listed"][11],
            json!({ "index": 12, "label": "clean:12", "state": "running", "tokens": 1200, "startedAt": 12_010 })
        );
        let mut unnamed = e.clone();
        for phase in unnamed["workflow"]["phases"].as_array_mut().unwrap() {
            phase.as_object_mut().unwrap().remove("listed");
        }
        assert!(!unnamed.to_string().contains("clean:12"), "{unnamed}");
        // An agent's progress alone: no list, the last one goes on.
        let q = m.map(
            &sys("task_progress", json!({ "task_id": "w1f2", "run_id": "wf_1", "description": "Clean: clean:12",
                "usage": { "total_tokens": 15_000, "tool_uses": 50, "duration_ms": 31_000 }, "last_tool_name": "clean:12" })),
            Timestamp(4),
        );
        assert_eq!(q.events[0].payload["workflow"], e["workflow"]);
        assert_eq!(q.events[0].payload["usage"]["tokens"], 15_000);
        // Clean is done, Review runs two agents and queues one.
        let mut rows = wf_phases();
        rows.extend((1..=12).map(|i| wf_agent(i, 1, "Clean", "done", 1000 * i)));
        rows.extend([
            wf_agent(13, 2, "Review", "progress", 20_000),
            wf_agent(14, 2, "Review", "progress", 20_100),
            wf_agent(15, 2, "Review", "start", 20_200),
        ]);
        let r = m.map(
            &sys("task_progress", json!({ "task_id": "w1f2", "run_id": "wf_1", "description": "Review: review:15",
                "usage": { "total_tokens": 17_000, "tool_uses": 56, "duration_ms": 40_000 }, "last_tool_name": "review:15", "workflow_progress": rows })),
            Timestamp(5),
        );
        let w = r.events[0].payload["workflow"].clone();
        assert_eq!(w["phases"][0]["agents"]["done"], 12);
        assert_eq!(w["phases"][0]["endedAt"], 12_000 + 10 + 3000);
        assert_eq!(
            w["phases"][1]["agents"],
            json!({ "total": 3, "queued": 1, "running": 2, "done": 0, "failed": 0, "stopped": 0, "skipped": 0 })
        );
        assert_eq!(w["agents"]["total"], 15);
        // The coalesced frame is the latest, and it has the phases.
        let mut frames = ProgressFrames::default();
        let mut batch = [p.events, q.events, r.events.clone()].concat();
        let out = frames.take(&mut batch, Timestamp(6));
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].payload["workflow"]["phases"][1]["agents"]["running"], 2);
        // Its end carries no list: the last one is kept with it (stored).
        let end = m.map(
            &sys("task_notification", json!({ "task_id": "w1f2", "tool_use_id": "toolu_wf", "status": "completed",
                "summary": "Dynamic workflow \"Strip documentation references\" completed", "output_file": "C:\\t\\w1f2.output",
                "usage": { "total_tokens": 8_540_000, "tool_uses": 900, "duration_ms": 2_714_000 } })),
            Timestamp(7),
        );
        assert_eq!(end.events[0].payload["workflow"], w);
        assert_eq!(end.events[0].payload["kind"], "workflow");
        // An end with a full list of its own wins; one that left rows out keeps the last.
        let mut rows = wf_phases();
        rows.extend((1..=3).map(|i| wf_agent(i, 5, "Write", "done", 1000 * i)));
        let own = m.map(
            &sys(
                "task_notification",
                json!({ "task_id": "w1f2", "status": "completed", "workflow_progress": rows.clone() }),
            ),
            Timestamp(8),
        );
        assert_eq!(own.events[0].payload["workflow"]["phases"][4]["agents"]["done"], 3);
        let cut = m.map(
            &sys(
                "task_notification",
                json!({ "task_id": "w1f2", "status": "completed",
                "workflow_progress": rows[..5].to_vec(), "workflow_progress_omitted": 3 }),
            ),
            Timestamp(9),
        );
        assert_eq!(cut.events[0].payload["workflow"]["phases"][4]["agents"]["done"], 3);
        // An agent's frames keep their tool and carry no phases.
        agent_call(&mut m, "toolu_a");
        m.map(
            &sys("task_started", json!({ "task_id": "a1", "tool_use_id": "toolu_a", "task_type": "local_agent" })),
            Timestamp(10),
        );
        let a = m.map(&sys("task_progress", json!({ "task_id": "a1", "last_tool_name": "Grep" })), Timestamp(11));
        assert_eq!(a.events[0].payload["lastTool"], "Grep");
        assert!(a.events[0].payload.get("workflow").is_none());
    }

    fn ev(kind: EventKind, payload: Value) -> monolith_core::Event {
        monolith_core::Event::new(
            monolith_core::SessionId::new("s1"),
            Timestamp(0),
            kind,
            monolith_core::EventSource::Stream,
            payload,
        )
    }

    /// Transient task frames go out in frames at least 16 ms apart, the latest per task,
    /// and a frame of a task that ended first is dropped.
    /// b3-background:25-26, the real frames: a background shell's file is known from its launch
    /// result, while it runs (its `task_notification` comes only at its end), and stays.
    #[test]
    fn a_running_shell_knows_its_output_file_from_its_launch() {
        let path = r"C:\Users\<user>\AppData\Local\Monolith-dev\profiles\spike-a\tmp\claude\7168faf0f15882de\00000000-0000-4000-8000-000000000542\tasks\b4x6ulr4d.output";
        let mut m = mapper();
        let mut launched = false;
        for l in include_str!("../../../../fixtures/claude/2.1.331/stream/b3-background.ndjson").lines() {
            let r: Value = serde_json::from_str(l).unwrap();
            if r["dir"] != "out" || !r["line"].is_object() {
                continue;
            }
            m.map(&r["line"], Timestamp(1));
            if !launched && r["line"]["tool_use_result"]["backgroundTaskId"] == "b4x6ulr4d" {
                launched = true;
                let t = m.task("b4x6ulr4d").unwrap();
                assert!(t.running && t.background && t.kind == "shell");
                assert_eq!(t.output_file.as_deref(), Some(path), "named by the launch, before the task's end");
            }
        }
        assert!(launched);
        let t = m.task("b4x6ulr4d").unwrap();
        assert!(!t.running);
        assert_eq!(t.output_file.as_deref(), Some(path));
        // A foreground shell names no file: the CLI holds its output (`output_file: ""` at its end).
        assert_eq!(m.task("bn3wocd02").unwrap().output_file, None);
    }

    /// The launch result can come before `task_started`: its file stays with the task.
    #[test]
    fn a_launch_result_before_the_task_start_keeps_its_file() {
        let mut m = mapper();
        m.map(&json!({ "type": "assistant", "message": { "id": "m1", "content": [
            { "type": "tool_use", "id": "t1", "name": "Bash", "input": { "command": "npm run dev", "run_in_background": true } }
        ] } }), Timestamp(1));
        m.map(&json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "t1",
            "content": "Command running in background with ID: bx1. Output is being written to: C:\\tmp\\claude\\p\\c\\tasks\\bx1.output. You will be notified when it completes." }] },
            "tool_use_result": { "stdout": "", "stderr": "", "interrupted": false, "backgroundTaskId": "bx1" } }), Timestamp(2));
        m.map(
            &json!({ "type": "system", "subtype": "task_started", "task_id": "bx1", "tool_use_id": "t1",
            "description": "npm run dev", "task_type": "local_bash", "is_backgrounded": true }),
            Timestamp(3),
        );
        let t = m.task("bx1").unwrap();
        assert_eq!(t.output_file.as_deref(), Some(r"C:\tmp\claude\p\c\tasks\bx1.output"));
        assert!(t.running && t.kind == "shell");
    }

    #[test]
    fn progress_frames_are_coalesced_into_frames_of_16_ms() {
        let mut f = ProgressFrames::default();
        let mut batch = vec![
            ev(EventKind::TaskProgress, json!({ "taskId": "a", "usage": { "tokens": 1 } })),
            ev(EventKind::TaskProgress, json!({ "taskId": "a", "usage": { "tokens": 2 } })),
            ev(EventKind::ToolProgress, json!({ "toolUseId": "t" })),
        ];
        let first = f.take(&mut batch, Timestamp(100));
        assert!(batch.is_empty());
        assert_eq!(first.len(), 2, "the first frame goes at once, the latest per task");
        assert_eq!(first[0].payload["usage"]["tokens"], 2);
        let mut more = vec![ev(EventKind::TaskProgress, json!({ "taskId": "a", "usage": { "tokens": 3 } }))];
        assert!(f.take(&mut more, Timestamp(105)).is_empty(), "waits for the frame");
        assert_eq!(f.due(Timestamp(105)), Some(Timestamp(116)));
        let mut more = vec![ev(EventKind::TaskProgress, json!({ "taskId": "a", "usage": { "tokens": 4 } }))];
        assert!(f.take(&mut more, Timestamp(110)).is_empty());
        let second = f.flush(Timestamp(116));
        assert_eq!(second.len(), 1);
        assert_eq!(second[0].payload["usage"]["tokens"], 4);
        assert_eq!(second[0].ts, Timestamp(116));
        // A frame of a task whose end is published first is dropped.
        let mut late = vec![ev(EventKind::TaskProgress, json!({ "taskId": "b" }))];
        assert!(f.take(&mut late, Timestamp(120)).is_empty());
        let mut end = vec![ev(EventKind::TaskEnded, json!({ "taskId": "b", "status": "completed" }))];
        assert!(f.take(&mut end, Timestamp(121)).is_empty());
        assert_eq!(end.len(), 1, "the end goes out");
        assert_eq!(f.due(Timestamp(140)), None, "nothing waits");
    }
}
