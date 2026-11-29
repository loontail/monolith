//! Work that outlives the turn, for the host's close predicate (`may_close`) and its
//! task controls:
//!
//! - `bgshell`: a Bash call run in the background (`run_in_background: true`): its task
//!   starts (`system/task_started`, `local_bash`, named by the call's description as the
//!   real CLI names it), joins the live set (`system/background_tasks_changed`) and stays
//!   there until the process ends or a `stop_task` ends it. It writes its output file
//!   (`<CLAUDE_CODE_TMPDIR>\claude\<hash>\<session>\tasks\<id>.output`, only with an
//!   explicit `CLAUDE_CODE_TMPDIR`; `FAKE_CLAUDE_TASK_OUTPUT=cli` writes none, so only
//!   `get_task_output` has it), and its result names that file ("Output is being written
//!   to: <path>", b3-background:26) either way;
//! - `watcher`: an ambient task (a watcher the CLI keeps on its own) joins the live set;
//! - `wakeup`: a ScheduleWakeup call (`ScheduleWakeupOutput`); the wakeup fires while the
//!   chat is idle after `FAKE_CLAUDE_WAKEUP_S` (600; the word `soon`: 3 s): a turn without a
//!   user message and without `origin`, named by its `command_lifecycle` frames only
//!   (`wakeup_source: "loop_wakeup"`, `scheduled_for`; d1-wallclock.ndjson);
//! - `cron`: a CronCreate call (`CronCreateOutput`: a recurring session cron, every 5
//!   minutes, ending after 30 days; it never fires in the fake); with `oneshot`, a one-shot
//!   cron that fires like the wakeup (`wakeup_source: "schedule_wakeup"`);
//! - `stale` (with `wakeup`): the wakeup's time lies 298 s in the past and it never fires;
//! - `peer`: a turn another session injected (`isReplay`, `origin.kind: "peer"`).
//!
//! A background shell that still runs keeps the process alive after the end of input, silent
//! (d2-stdin-closed: 22 minutes and more; here at most 60 s), and
//! `FAKE_CLAUDE_EOF_LINGER_MS` does so without one.
//!
//! shape: `background_tasks_changed` carries the full live set,
//! `tasks: [{task_id, task_type, description, subagent_type?, ambient?}]` (TS:5876-5909);
//! the task types and texts here are the fake's.

use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_WAKEUP_S", "<seconds>", "600", "structured mode: the `wakeup` delay (the prompt word `soon`: 3 s)"),
    knob("FAKE_CLAUDE_TASK_OUTPUT", "file|cli", "file", "structured mode: a `bgshell` task writes its output file (file) or only answers get_task_output (cli)"),
    knob("FAKE_CLAUDE_EOF_LINGER_MS", "<ms> (at most 60000)", "60000 while a background shell runs, else 0", "structured mode: after the end of input the process stays this long before it exits (a CLI finishing background work, V1)"),
];

/// How long the process outlives its input: `FAKE_CLAUDE_EOF_LINGER_MS`, else 60 s while one
/// of its background shells runs.
pub(in crate::chat) fn eof_linger(shells: usize) -> Duration {
    let ms: Option<u64> = std::env::var("FAKE_CLAUDE_EOF_LINGER_MS").ok().and_then(|v| v.trim().parse().ok());
    Duration::from_millis(ms.unwrap_or(if shells > 0 { 60_000 } else { 0 }).min(60_000))
}

/// The lines a background shell prints.
/// The dev server's description, its call's and so its task's.
const DEV_SERVER: &str = "Start the dev server";

const SHELL_OUTPUT: &str =
    "> dev\n> vite --port 5173\n\n  VITE ready in 312 ms\n  \u{1b}[32m➜\u{1b}[0m  Local: http://localhost:5173/\n";

/// A pending wakeup or one-shot cron.
pub(in crate::chat) struct Wakeup {
    tool_use_id: String,
    due: Instant,
    /// The wakeup's `scheduledFor`; `None` for a cron (its frame names no time).
    scheduled_for: Option<u64>,
}

fn wakeup_delay(lower: &str) -> Duration {
    if lower.contains("soon") {
        return Duration::from_secs(3);
    }
    let s = std::env::var("FAKE_CLAUDE_WAKEUP_S").ok().and_then(|v| v.trim().parse().ok()).unwrap_or(600);
    Duration::from_secs(s)
}

pub(super) fn epoch_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl Chat {
    pub(super) fn background_shell(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input = json!({ "command": "npm run dev", "description": DEV_SERVER, "run_in_background": true });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input })],
            "tool_use",
            1,
        )?;
        let task = format!("bash_{}", self.live_tasks.len() + 1);
        // The task is named by the call's description (the command when it has none).
        self.system(json!({
            "subtype": "task_started", "task_id": task, "tool_use_id": id, "description": DEV_SERVER,
            "task_type": "local_bash", "is_backgrounded": true, "spawn_depth": 0
        }));
        let path = self.task_output_path(&task);
        let to_file = std::env::var("FAKE_CLAUDE_TASK_OUTPUT").ok().as_deref().map(str::trim) != Some("cli");
        if to_file && std::env::var_os("CLAUDE_CODE_TMPDIR").is_some() {
            let path = std::path::PathBuf::from(&path);
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(&path, SHELL_OUTPUT);
        }
        // The result names the file (b3-background:26), with or without one written.
        self.tool_result(
            &id,
            json!(format!(
                "Command running in background with ID: {task}. Output is being written to: {path}. You will be \
                 notified when it completes. To check interim output, use Read on that file path."
            )),
            false,
            None,
            json!({ "stdout": "", "stderr": "", "interrupted": false, "isImage": false, "noOutputExpected": false,
                    "backgroundTaskId": task }),
        );
        self.live_tasks
            .push(json!({ "task_id": task, "tool_use_id": id, "task_type": "local_bash", "description": DEV_SERVER }));
        self.background_set();
        notes.push("The dev server runs in the background.".into());
        Ok(())
    }

    pub(super) fn ambient_watcher(&mut self, notes: &mut Vec<String>) {
        let task = format!("watch_{}", self.live_tasks.len() + 1);
        self.live_tasks.push(
            json!({ "task_id": task, "task_type": "local_monitor", "description": "Watching the build", "ambient": true }),
        );
        self.background_set();
        notes.push("A watcher keeps an eye on the build.".into());
    }

    pub(super) fn schedule_wakeup(&mut self, lower: &str, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let delay = wakeup_delay(lower);
        let input = json!({ "delaySeconds": delay.as_secs(), "prompt": "Check the build again", "reason": "the build is still running" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "ScheduleWakeup", "input": input })],
            "tool_use",
            1,
        )?;
        // `stale`: the time was 298 s ago and it never fires (a wakeup the CLI missed; a host
        // that keeps a wakeup 5 minutes past its time lets it go 2 s later).
        let stale = lower.contains("stale");
        let at = if stale { epoch_ms().saturating_sub(298_000) } else { epoch_ms() + delay.as_millis() as u64 };
        self.tool_result(
            &id,
            json!(format!("Wakeup scheduled in {} seconds.", delay.as_secs())),
            false,
            None,
            // 2.1.331 (d1-wallclock:45): no `stopped` or `cancelledWakeups` while nothing was.
            json!({ "scheduledFor": at, "clampedDelaySeconds": delay.as_secs(), "wasClamped": false }),
        );
        if !stale {
            self.wakeups.push(Wakeup { tool_use_id: id.clone(), due: Instant::now() + delay, scheduled_for: Some(at) });
        }
        log("wakeup_scheduled", json!({ "tool_use_id": id, "delay_s": delay.as_secs() }));
        notes.push(format!("A wakeup is scheduled in {} seconds.", delay.as_secs()));
        Ok(())
    }

    pub(super) fn schedule_cron(&mut self, lower: &str, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        if lower.contains("oneshot") {
            return self.schedule_oneshot(lower, acc, notes);
        }
        let id = self.tool_id();
        let input = json!({ "cron": "*/5 * * * *", "prompt": "Check the deploy", "recurring": true, "durable": false });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "CronCreate", "input": input })],
            "tool_use",
            1,
        )?;
        let job = format!("cron_{}", self.s.rng.hex(6));
        self.tool_result(
            &id,
            json!(format!("Scheduled job {job}: every 5 minutes.")),
            false,
            None,
            json!({ "id": job, "humanSchedule": "every 5 minutes", "recurring": true, "durable": false,
                    "nextFireAt": epoch_ms() + 300_000, "maxAgeMs": 2_592_000_000_u64 }),
        );
        log("cron_created", json!({ "id": job }));
        notes.push("A job checks the deploy every 5 minutes.".into());
        Ok(())
    }

    /// `cron oneshot`: a one-shot session cron (d1-wallclock:72-76). `humanSchedule` reads
    /// like a recurring one, as the real CLI's does.
    fn schedule_oneshot(&mut self, lower: &str, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let delay = wakeup_delay(lower);
        let input =
            json!({ "cron": "45 18 * * *", "recurring": false, "durable": false, "prompt": "Check the deploy" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "CronCreate", "input": input })],
            "tool_use",
            1,
        )?;
        let job = self.s.rng.hex(8);
        self.tool_result(
            &id,
            json!(format!("Scheduled one-shot task {job} (Every day at 6:45 PM). It will fire once then auto-delete.")),
            false,
            None,
            json!({ "id": job, "humanSchedule": "Every day at 6:45 PM", "recurring": false, "durable": false,
                    "nextFireAt": epoch_ms() + delay.as_millis() as u64 }),
        );
        self.wakeups.push(Wakeup { tool_use_id: id, due: Instant::now() + delay, scheduled_for: None });
        log("cron_created", json!({ "id": job, "oneshot": true }));
        notes.push(format!("A one-shot job checks the deploy in {} seconds.", delay.as_secs()));
        Ok(())
    }

    /// `peer`: a turn another session injected, as the CLI prints it (an `isReplay` user
    /// message with `origin.kind: "peer"`, TS:1858).
    pub(super) fn peer_message(&mut self) {
        emit(&json!({ "type": "user", "isReplay": true, "origin": { "kind": "peer" },
                      "message": { "role": "user", "content": [{ "type": "text", "text": "From the other session: the rebase is done." }] },
                      "parent_tool_use_id": null, "session_id": self.s.session_id, "uuid": self.s.uuid() }));
    }

    /// When the next wakeup fires, if one is pending.
    pub(in crate::chat) fn wakeup_due(&self) -> Option<Instant> {
        self.wakeups.iter().map(|w| w.due).min()
    }

    /// The earliest wakeup fires: a turn the CLI starts without a user message (2.1.330
    /// fires only while the process is idle, scheduled-tasks.md). Only its `command_lifecycle`
    /// frames name it: `started` before the init, `completed` after the result, which has
    /// neither `origin` nor uuids (d1-wallclock:88-124).
    pub(in crate::chat) fn fire_wakeup(&mut self) {
        let Some(at) = self.wakeups.iter().enumerate().min_by_key(|(_, w)| w.due).map(|(i, _)| i) else { return };
        let w = self.wakeups.remove(at);
        let started = Instant::now();
        self.in_turn = true;
        self.interrupted = false;
        self.session_state("running");
        let turn = self.s.uuid();
        if self.offers("msg_lifecycle_v1") {
            let mut frame = self.lifecycle_frame(&turn, "started");
            match w.scheduled_for {
                Some(at) => {
                    frame["wakeup_source"] = json!("loop_wakeup");
                    frame["scheduled_for"] = json!(at);
                }
                None => frame["wakeup_source"] = json!("schedule_wakeup"),
            }
            emit(&frame);
        }
        if !self.init_sent || self.init_mode == crate::chat::InitMode::PerMessage {
            self.emit_init();
        }
        let mut acc = Acc::default();
        let text = "Checked the build again: it passed.".to_string();
        let r = self.model_call(&mut acc, vec![json!({ "type": "text", "text": text })], "end_turn", 2);
        self.in_turn = false;
        let result = match r {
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
        emit(&result);
        self.lifecycle(&turn, "completed");
        self.interrupted = false;
        log("wakeup_fired", json!({ "tool_use_id": w.tool_use_id }));
        if self.background.is_empty() && self.queue.is_empty() {
            self.session_state("idle");
        }
    }

    /// `stop_task` for a live shell or watcher: it leaves the set with a `stopped`
    /// notification. False when no live task has that id.
    pub(in crate::chat) fn stop_live_task(&mut self, task_id: &str) -> bool {
        let Some(at) = self.live_tasks.iter().position(|t| t["task_id"] == task_id) else { return false };
        let t = self.live_tasks.remove(at);
        self.system(json!({ "subtype": "task_updated", "task_id": task_id, "patch": { "status": "killed" } }));
        let mut n = json!({
            "subtype": "task_notification", "task_id": task_id, "status": "stopped",
            "output_file": self.task_output_path(task_id), "summary": format!("{} was stopped", t["description"].as_str().unwrap_or("The task")),
        });
        if let Some(call) = t.get("tool_use_id") {
            n["tool_use_id"] = call.clone();
        }
        if t.get("ambient").and_then(Value::as_bool) == Some(true) {
            n["ambient"] = json!(true);
        }
        self.system(n);
        self.background_set();
        log("live_task_stopped", json!({ "task_id": task_id }));
        true
    }

    /// `get_task_output` (sdk.d.ts:4570-4600): the last 8 KiB of a shell or monitor task;
    /// an agent's or an unknown id is an error.
    pub(in crate::chat) fn task_output(&self, task_id: &str) -> Result<Value, String> {
        if self.has_background(task_id) {
            return Err(format!("Task {task_id} is not a shell or monitor task"));
        }
        let Some(t) = self.live_tasks.iter().find(|t| t["task_id"] == task_id) else {
            return Err(format!("No task found with ID: {task_id}"));
        };
        let output = if t["task_type"] == "local_bash" { SHELL_OUTPUT } else { "build ok\n" };
        Ok(json!({ "output": output, "total_bytes": output.len(), "truncated": false }))
    }
}
