//! `think`: a thinking block with `system/thinking_tokens` frames (its text omitted with
//! `FAKE_CLAUDE_THINKING_DISPLAY=omitted`). `ponder`: a long thinking block whose text is
//! omitted, as on Opus 5.5.

use std::time::Duration;

use serde_json::json;

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};
use crate::knobs::{Knob, knob};

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_THINKING_DISPLAY", "omitted", "text sent", "structured mode: thinking text is never sent (as on Opus 5.5)"),
];

impl Chat {
    pub(super) fn think(&mut self, acc: &mut Acc) -> Result<(), Stop> {
        let text = if self.thinking_omitted { "" } else { "Let me think about this carefully." };
        let thinking = json!({ "type": "thinking", "thinking": text, "signature": "sig" });
        self.model_call(acc, vec![thinking], "end_turn", 1)
    }

    pub(super) fn ponder(&mut self, acc: &mut Acc) -> Result<(), Stop> {
        // A long thinking block with omitted text: only the token estimate shows progress.
        let saved = self.delay;
        self.delay = self.delay.max(Duration::from_millis(80));
        let thinking = json!({ "type": "thinking", "thinking": "", "signature": "sig", "steps": 30 });
        let r = self.model_call(acc, vec![thinking], "end_turn", 1);
        self.delay = saved;
        r
    }
}
