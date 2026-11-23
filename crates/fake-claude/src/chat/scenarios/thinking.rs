//! `think`: a thinking block with `system/thinking_tokens` frames; its text is omitted, as
//! on Opus 5.5 (protocol.md §0 item 2), unless `FAKE_CLAUDE_THINKING_DISPLAY=summarized`.
//! `ponder`: a long thinking block whose text is always omitted.

use std::time::Duration;

use serde_json::json;

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};
use crate::knobs::{Knob, knob};

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_THINKING_DISPLAY", "omitted|summarized", "omitted", "structured mode: thinking text omitted (Opus 5.5 default) or sent as a summary"),
];

/// `FAKE_CLAUDE_THINKING_DISPLAY`: only `summarized` sends thinking text.
pub(crate) fn thinking_omitted(var: Option<&str>) -> bool {
    var.map(str::trim) != Some("summarized")
}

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

#[cfg(test)]
mod tests {
    use super::thinking_omitted;

    /// F2: thinking text is omitted unless the summarized display is asked for.
    #[test]
    fn f2_thinking_is_omitted_by_default() {
        assert!(thinking_omitted(None));
        assert!(thinking_omitted(Some("omitted")));
        assert!(!thinking_omitted(Some("summarized")));
    }
}
