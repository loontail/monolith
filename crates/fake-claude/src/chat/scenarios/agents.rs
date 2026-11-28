//! `agents`: two agents launched in the background by one response, which then work step by
//! step while the chat is idle.
//!
//! - "Trace how a session starts" (the Sonnet id) starts two agents of its own with its second
//!   response, "Read the manifests" and "Find the tests" (the Haiku id; `parent_task_id`,
//!   `spawn_depth: 2`); "Check resize callers" runs on the chat's model.
//! - Every agent makes five responses with a tool call each, one per
//!   `FAKE_CLAUDE_AGENT_STEP_MS`, and then answers. A response's frames carry
//!   `parent_tool_use_id`, `agent_id`, `subagent_type`, `task_description` and, as the real
//!   ones (b3-background:39), the model and the `message_start` usage, whose output count
//!   is a placeholder; a response with several blocks is several frames with one message id.
//!   `system/task_progress` follows each response, before its tool's result (the CLI reports
//!   as it reads the agent's message), with the CLI's `total_tokens` (the last context and the
//!   output so far), and a `summary` only with `agentProgressSummaries`.
//! - An agent ends after its last step and its children: `task_updated`, `task_notification`
//!   with its answer as the summary (`summary_is_report: true`), the smaller set, and for a
//!   top-level agent a task-notification turn. The process totals (`modelUsage`) count every
//!   response under its model, as the real CLI's do.
//! - `stop_task`, `FAKE_CLAUDE_BACKGROUND_STATUS` and the end of input work as for
//!   `background` (`background.rs`).

use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::background::{Background, Kind};
use super::results::{grep_content, read_text};
use crate::chat::turn::{Acc, api_usage, framed};
use crate::chat::{Chat, Stop, emit};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_AGENT_STEP_MS", "<ms> (at least 1)", "400", "structured mode: the time between two steps of an `agents` agent"),
];

const SONNET: &str = "claude-sonnet-5-5";
const HAIKU: &str = "claude-haiku-5-5";

/// The context after each response of an agent (five with a tool call, then the answer).
type Contexts = [u64; 6];

/// What an agent does.
struct Plan {
    description: &'static str,
    agent_type: &'static str,
    /// Its model; None: the chat's.
    model: Option<&'static str>,
    prompt: &'static str,
    /// The tool and its target, one call per response.
    steps: [(&'static str, &'static str); 5],
    contexts: Contexts,
    /// The output of every response.
    output: u64,
    /// Its answer (Markdown).
    report: &'static str,
    /// The agents its second response starts.
    children: &'static [Plan],
}

static PLANS: [Plan; 2] = [
    Plan {
        description: "Trace how a session starts",
        agent_type: "general-purpose",
        model: Some(SONNET),
        prompt: "Map how a session starts, resizes and ends. List every caller with its file and line.",
        steps: [
            ("Read", "Cargo.toml"),
            ("Glob", "crates/**/session*.rs"),
            ("Read", "crates/runtime/src/session.rs"),
            ("Grep", "fn launch"),
            ("Read", "crates/runtime/src/lifecycle.rs"),
        ],
        contexts: [20_600, 27_400, 33_900, 40_300, 47_200, 47_900],
        output: 180,
        report: "## How a session starts\n\n1. `launch` in `lifecycle.rs` builds the command.\n2. `session.rs` owns the process.\n\nNothing else starts one.",
        children: &[
            Plan {
                description: "Read the manifests",
                agent_type: "Explore",
                model: Some(HAIKU),
                prompt: "Read every Cargo.toml and list the crates.",
                steps: [
                    ("Read", "Cargo.toml"),
                    ("Read", "crates/core/Cargo.toml"),
                    ("Read", "crates/pty/Cargo.toml"),
                    ("Read", "crates/runtime/Cargo.toml"),
                    ("Read", "crates/store/Cargo.toml"),
                ],
                contexts: [4_100, 5_300, 6_600, 7_900, 9_200, 9_400],
                output: 80,
                report: "Five crates: `core`, `pty`, `runtime`, `store` and the workspace.",
                children: &[],
            },
            Plan {
                description: "Find the tests",
                agent_type: "Explore",
                model: Some(HAIKU),
                prompt: "Find the tests that resize a terminal.",
                steps: [
                    ("Glob", "crates/**/tests/*.rs"),
                    ("Grep", "#[test]"),
                    ("Read", "crates/pty/tests/resize.rs"),
                    ("Grep", "resize("),
                    ("Read", "crates/pty/src/lib.rs"),
                ],
                contexts: [2_900, 3_600, 4_400, 5_200, 5_950, 6_100],
                output: 50,
                report: "One file: `crates/pty/tests/resize.rs`, three tests.",
                children: &[],
            },
        ],
    },
    Plan {
        description: "Check resize callers",
        agent_type: "Explore",
        model: None,
        prompt: "Find everything that calls size_for and check that each caller clamps its size.",
        steps: [
            ("Grep", "size_for"),
            ("Read", "crates/runtime/src/terminals.rs"),
            ("Grep", "resize("),
            ("Read", "crates/pty/src/resize.rs"),
            ("Grep", "size_for"),
        ],
        contexts: [14_800, 18_900, 22_700, 26_500, 30_300, 30_900],
        output: 140,
        report: "Both callers clamp:\n\n- `terminals.rs:88`\n- `resize.rs:41`",
        children: &[],
    },
];

fn step_time() -> Duration {
    let ms: u64 = std::env::var("FAKE_CLAUDE_AGENT_STEP_MS").ok().and_then(|v| v.trim().parse().ok()).unwrap_or(400);
    Duration::from_millis(ms.max(1))
}

/// An agent's work so far.
pub(super) struct Work {
    plan: &'static Plan,
    model: String,
    /// Responses made so far, the ones with a tool call among them, and when the next one
    /// with a tool call is due.
    responses: usize,
    steps: usize,
    next: Instant,
}

impl Work {
    fn new(plan: &'static Plan, chat_model: &str, now: Instant) -> Work {
        Work {
            plan,
            model: plan.model.unwrap_or(chat_model).to_string(),
            responses: 0,
            steps: 0,
            next: now + step_time(),
        }
    }

    fn working(&self) -> bool {
        self.steps < self.plan.steps.len()
    }

    /// When its next step is due, while it has one.
    pub(super) fn due(&self) -> Option<Instant> {
        self.working().then_some(self.next)
    }

    pub(super) fn tool_uses(&self) -> u64 {
        self.steps as u64
    }

    fn context(&self) -> u64 {
        self.responses.checked_sub(1).map_or(0, |i| self.plan.contexts[i.min(self.plan.contexts.len() - 1)])
    }

    /// The CLI's `total_tokens`: the last context and the output so far.
    pub(super) fn total_tokens(&self) -> u64 {
        self.context() + self.plan.output * self.responses as u64
    }

    /// The next response: its API usage, with the real output count.
    fn respond(&mut self) -> Value {
        let before = self.context();
        self.responses += 1;
        api_usage(self.context(), before, self.plan.output)
    }

    /// The next step: its tool and target, and the usage of its response.
    fn step(&mut self) -> Option<((&'static str, &'static str), Value)> {
        let step = *self.plan.steps.get(self.steps)?;
        self.steps += 1;
        Some((step, self.respond()))
    }
}

impl Chat {
    pub(super) fn agents(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let calls: Vec<String> = PLANS.iter().map(|_| self.tool_id()).collect();
        let blocks = PLANS.iter().zip(&calls).map(|(plan, call)| agent_call(plan, call)).collect();
        self.model_call(acc, blocks, "tool_use", 1)?;
        for (plan, call) in PLANS.iter().zip(calls) {
            self.launch_agent(plan, call, None);
        }
        notes.push("Two agents work in the background.".into());
        Ok(())
    }

    /// An agent of `plan` started by `call` (inside the agent `parent`, its task id and call):
    /// the set with it, its start and the call's result, in the order of 2.1.331
    /// (b3-background:31-33).
    fn launch_agent(&mut self, plan: &'static Plan, call: String, parent: Option<(&str, &str)>) {
        let task = format!("a{}", self.s.rng.hex(16));
        let run_id = format!("run_{}", self.s.rng.hex(8));
        let output_file = self.task_output_path(&task);
        let now = Instant::now();
        let work = Work::new(plan, &self.s.model, now);
        let model = work.model.clone();
        self.background.push(Background {
            kind: Kind::Agent,
            task_id: task.clone(),
            tool_use_id: call.clone(),
            run_id: run_id.clone(),
            output_file: output_file.clone(),
            started: now,
            due: None,
            progress: None,
            reports: 0,
            parent: parent.map(|(task, _)| task.to_string()),
            spawned: false,
            description: plan.description,
            agent_type: plan.agent_type,
            work: Some(work),
            run: None,
        });
        self.background_set();
        let mut started = json!({
            "subtype": "task_started", "task_id": task, "run_id": run_id, "tool_use_id": call,
            "description": plan.description, "task_type": "local_agent", "subagent_type": plan.agent_type,
            "prompt": plan.prompt, "is_backgrounded": true, "spawn_depth": if parent.is_some() { 2 } else { 1 }
        });
        if let Some((task, _)) = parent {
            started["parent_task_id"] = json!(task);
        }
        self.system(started);
        let text = format!(
            "Async agent launched successfully.\nagentId: {task}\nThe agent is working in the background. You will be notified automatically when it completes."
        );
        self.tool_result(
            &call,
            json!([{ "type": "text", "text": text }]),
            false,
            parent.map(|(_, call)| call),
            json!({ "isAsync": true, "status": "async_launched", "agentId": task, "description": plan.description,
                    "resolvedModel": model, "prompt": plan.prompt, "outputFile": output_file,
                    "canReadOutputFile": true, "canContinueAgent": true }),
        );
        log("agent_started", json!({ "task_id": task, "nested": parent.is_some() }));
    }

    /// The steps that are due, oldest agent first.
    pub(super) fn step_agents(&mut self, now: Instant) {
        let mut all = std::mem::take(&mut self.background);
        let mut spawned = Vec::new();
        for b in &mut all {
            if b.work.as_ref().and_then(Work::due).is_some_and(|due| due <= now) {
                for (plan, call) in self.step_agent(b, now) {
                    spawned.push((plan, call, b.task_id.clone(), b.tool_use_id.clone()));
                }
            }
        }
        self.background = all;
        for (plan, call, task, parent_call) in spawned {
            self.launch_agent(plan, call, Some((&task, &parent_call)));
        }
        self.arm_agent_ends(now);
    }

    /// One response with its tool call, the call's result and the progress after it. Returns
    /// the agents the response starts, with their calls.
    fn step_agent(&mut self, b: &mut Background, now: Instant) -> Vec<(&'static Plan, String)> {
        let Some(work) = b.work.as_mut() else { return Vec::new() };
        let Some(((tool, target), usage)) = work.step() else { return Vec::new() };
        work.next = now + step_time();
        let starts: &'static [Plan] = if work.steps == 2 { work.plan.children } else { &[] };
        let model = work.model.clone();
        let call = self.tool_id();
        let (input, content, structured) = self.step_io(tool, target);
        let children: Vec<(&'static Plan, String)> = starts.iter().map(|p| (p, self.tool_id())).collect();
        let mut blocks = vec![json!({ "type": "tool_use", "id": call, "name": tool, "input": input })];
        blocks.extend(children.iter().map(|(plan, call)| agent_call(plan, call)));
        self.agent_response(b, &model, blocks, &usage);
        // The CLI reports an agent's progress as it reads each of its messages that calls a
        // tool, before the tool runs; a model-written summary only with `agentProgressSummaries`.
        let (tokens, uses) = b.work.as_ref().map_or((0, 0), |w| (w.total_tokens(), w.tool_uses()));
        let mut progress = json!({
            "subtype": "task_progress", "task_id": b.task_id, "run_id": b.run_id, "tool_use_id": b.tool_use_id,
            "description": b.description, "subagent_type": b.agent_type, "last_tool_name": tool,
            "usage": { "total_tokens": tokens, "tool_uses": uses, "duration_ms": b.started.elapsed().as_millis() as u64 }
        });
        if self.progress_summaries {
            progress["summary"] = json!(format!("{tool} on {target}"));
        }
        self.system(progress);
        self.tool_result(&call, json!(content), false, Some(&b.tool_use_id), structured);
        children
    }

    /// The input, the result text and the structured result of a step.
    fn step_io(&self, tool: &str, target: &str) -> (Value, String, Value) {
        let path = self.s.cwd.join(target).to_string_lossy().into_owned();
        match tool {
            "Read" => {
                let content = "1\t// fake\n".to_string();
                let structured = read_text(&path, &content);
                (json!({ "file_path": path }), content, structured)
            }
            "Grep" => {
                let content = format!("src/lib.rs:7:{target}");
                let structured = grep_content(&content);
                (json!({ "pattern": target, "output_mode": "content" }), content, structured)
            }
            _ => (json!({ "pattern": target }), "src/lib.rs".into(), Value::Null),
        }
    }

    /// The frames of one response of an agent (one per block), counted in the process totals.
    fn agent_response(&mut self, b: &Background, model: &str, blocks: Vec<Value>, usage: &Value) {
        self.charge_agent(model, usage);
        let id = format!("msg_fake_{}", self.s.rng.hex(24));
        for block in blocks {
            emit(&json!({
                "type": "assistant",
                "message": { "id": id, "type": "message", "role": "assistant", "model": model, "content": [block],
                             "stop_reason": null, "stop_sequence": null, "usage": framed(usage) },
                "parent_tool_use_id": b.tool_use_id, "agent_id": b.task_id, "subagent_type": b.agent_type,
                "task_description": b.description, "session_id": self.s.session_id, "uuid": self.s.uuid(),
                "timestamp": crate::time::now_iso(), "request_id": format!("req_{id}")
            }));
        }
    }

    /// An `agents` agent's last response, its answer (a text frame with forwarded subagent
    /// text). None for any other task.
    pub(super) fn agent_report(&mut self, b: &mut Background) -> Option<&'static str> {
        let work = b.work.as_mut()?;
        let report = work.plan.report;
        let usage = work.respond();
        let model = work.model.clone();
        let blocks = if self.forward_text { vec![json!({ "type": "text", "text": report })] } else { Vec::new() };
        self.agent_response(b, &model, blocks, &usage);
        Some(report)
    }

    /// An agent whose steps are done ends one step later, once none of its children runs.
    pub(super) fn arm_agent_ends(&mut self, now: Instant) {
        let parents: Vec<String> = self.background.iter().filter_map(|b| b.parent.clone()).collect();
        for b in &mut self.background {
            let done = b.work.as_ref().is_some_and(|w| !w.working());
            if done && b.due.is_none() && !parents.contains(&b.task_id) {
                b.due = Some(now + step_time());
            }
        }
    }
}

fn agent_call(plan: &Plan, call: &str) -> Value {
    json!({ "type": "tool_use", "id": call, "name": "Agent",
            "input": { "subagent_type": plan.agent_type, "description": plan.description, "prompt": plan.prompt,
                       "run_in_background": true } })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    /// The totals are the sum of the responses, each token once: the CLI's `total_tokens`.
    #[test]
    fn an_agents_total_is_its_responses_counted_once() {
        let plans = PLANS.iter().chain(PLANS[0].children);
        let totals: Vec<u64> = plans
            .map(|plan| {
                let mut work = Work::new(plan, "fake-model", Instant::now());
                assert_eq!((work.total_tokens(), work.tool_uses()), (0, 0));
                let count = |u: &Value| {
                    let n = |k: &str| u[k].as_u64().unwrap();
                    n("input_tokens") + n("cache_creation_input_tokens") + n("output_tokens")
                };
                let mut sum = 0;
                while let Some((_, usage)) = work.step() {
                    sum += count(&usage);
                    assert_eq!(work.total_tokens(), sum, "{}", plan.description);
                }
                assert!(work.tool_uses() == 5 && !work.working() && work.due().is_none());
                let worked = sum;
                sum += count(&work.respond());
                assert_eq!((work.total_tokens(), work.tool_uses()), (sum, 5), "the answer is no tool use");
                worked
            })
            .collect();
        assert_eq!(totals, [48_100, 31_000, 9_600, 6_200]);
    }

    #[test]
    fn every_agent_has_a_task_and_an_answer() {
        for plan in PLANS.iter().chain(PLANS[0].children) {
            assert!(plan.contexts.windows(2).all(|w| w[1] > w[0] + 2), "{}", plan.description);
            assert!(!plan.prompt.is_empty() && !plan.report.is_empty());
            let call = agent_call(plan, "t1");
            assert_eq!(call["input"]["run_in_background"], true);
            assert_eq!(call["input"]["description"], plan.description);
        }
        assert_eq!((PLANS[0].model, PLANS[1].model), (Some(SONNET), None));
        assert!(PLANS[0].children.iter().all(|c| c.model == Some(HAIKU)));
    }
}
