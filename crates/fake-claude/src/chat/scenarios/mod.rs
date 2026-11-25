//! Prompt-triggered scenarios, one file each. A turn runs the ones its prompt names in
//! the order of `Chat::scenarios`; each adds its model calls and tool results and may
//! add a note to the closing reply. A new scenario is a file here, a `mod` line and one
//! `if` in `Chat::scenarios`; its environment knobs are a `KNOBS` table in its file,
//! added to `knobs`.

mod agent;
mod agents;
mod ask;
mod background;
mod bash;
mod big;
mod commands;
mod denials;
mod edit;
mod elicit;
mod failures;
mod hooks;
mod mcpcall;
mod notices;
mod outside;
mod pair;
mod plan;
mod previews;
mod read;
mod results;
mod settings;
mod skill;
mod thinking;
mod todo;
mod usage;
mod vanish;
mod work;
mod workflow;

pub(super) use thinking::thinking_omitted;
pub(super) use usage::capped;

use super::turn::Acc;
use super::{Chat, Stop};
use crate::knobs::Knob;

pub(super) use background::Background;
pub(super) use commands::command;
pub(super) use hooks::IdleHooks;
pub(super) use results::shaped;
pub(super) use work::{Wakeup, eof_linger};

/// The scenarios' knobs (`crate::knobs`).
pub(super) fn knobs() -> impl Iterator<Item = &'static Knob> {
    [
        thinking::KNOBS,
        background::KNOBS,
        agents::KNOBS,
        work::KNOBS,
        results::KNOBS,
        settings::KNOBS,
        usage::KNOBS,
        commands::KNOBS,
        edit::KNOBS,
        elicit::KNOBS,
    ]
    .into_iter()
    .flatten()
}

impl Chat {
    /// Runs the scenarios that words of the prompt (`lower`: lowercased) name, in a fixed
    /// order.
    pub(super) fn scenarios(
        &mut self,
        lower: &str,
        prompt: &str,
        acc: &mut Acc,
        notes: &mut Vec<String>,
    ) -> Result<(), Stop> {
        if lower.contains("think") {
            self.think(acc)?;
        }
        if lower.contains("read") {
            self.read_file(acc, notes)?;
        }
        if lower.contains("outside") {
            self.read_outside(acc, notes)?;
        }
        if lower.contains("tool") || lower.contains("perm") || lower.contains("hidden") || lower.contains("interact") {
            self.bash(lower, acc, notes)?;
        }
        if lower.contains("editfile") || lower.contains("editcard") {
            self.edit_file(prompt, lower, acc, notes)?;
        }
        if lower.contains("editpair") {
            self.edit_pair(prompt, acc, notes)?;
        }
        if lower.contains("ponder") {
            self.ponder(acc)?;
        }
        if lower.contains("big") {
            self.big_result(acc, notes)?;
        }
        if lower.contains("agents") {
            self.agents(acc, notes)?;
        } else if lower.contains("agent") {
            self.subagent(acc, notes)?;
        }
        if lower.contains("background") {
            self.background_agent(acc, notes, lower.contains("nested"))?;
        }
        if lower.contains("workflow") {
            self.workflow(acc, notes)?;
        }
        if lower.contains("todo") {
            self.todos(acc, notes)?;
        }
        if lower.contains("touchfile") || lower.contains("touchbeside") {
            self.touch_file(lower.contains("touchbeside"), acc, notes)?;
        }
        if lower.contains("ask") {
            self.ask_question(acc, notes)?;
        }
        if lower.contains("plan") {
            self.exit_plan(acc, notes)?;
        }
        if lower.contains("elicit") {
            self.elicit(lower, notes)?;
        }
        if lower.contains("bgshell") {
            self.background_shell(acc, notes)?;
        }
        if lower.contains("watcher") {
            self.ambient_watcher(notes);
        }
        if lower.contains("wakeup") {
            self.schedule_wakeup(lower, acc, notes)?;
        }
        if lower.contains("cron") {
            self.schedule_cron(lower, acc, notes)?;
        }
        if lower.contains("peer") {
            self.peer_message();
        }
        if lower.contains("vanish") {
            self.vanish(acc)?;
        }
        if lower.contains("screenshot") {
            self.screenshot(acc, notes)?;
        }
        if lower.contains("previews") {
            self.previews(acc, notes)?;
        }
        if lower.contains("notify") {
            self.notify();
        }
        if lower.contains("refusal") {
            self.refuse(notes);
        }
        if lower.contains("declined") {
            self.decline();
        }
        if lower.contains("diskfull") {
            self.disk_full(acc);
        }
        if lower.contains("hookrun") {
            self.hook_runs()?;
        }
        if lower.contains("hookflood") || lower.contains("hookfails") {
            self.hook_flood(lower.contains("hookfails"));
        }
        if lower.contains("hookidle") {
            self.hooks_while_idle();
        }
        if lower.contains("skill") {
            self.skill(acc, notes)?;
        }
        if lower.contains("mcpcall") {
            self.mcp_call(acc, notes)?;
        }
        if lower.contains("autodeny") {
            self.auto_deny(acc, notes)?;
        }
        if lower.contains("ruledeny") {
            self.rule_deny(acc, notes)?;
        }
        if lower.contains("classifier") {
            self.classifier_notice();
        }
        if lower.contains("limits") {
            self.plan_limits(notes);
        }
        if lower.contains("loginsoon") {
            self.login_soon(acc, notes);
        }
        Ok(())
    }
}
