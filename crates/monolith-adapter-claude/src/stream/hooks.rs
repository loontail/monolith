//! Hook runs (CT-2; docs/design/chat-structured.md §2). With `--include-hook-events` the CLI
//! reports the hooks it runs: `system/hook_started`, `hook_progress` (quiet) and
//! `hook_response` (the Agent SDK reference; Notification, SessionEnd, PreCompact and
//! PostCompact hooks are never reported, SessionStart and Setup ones always are).
//!
//! [`HookTracker`] pairs a run's frames by `hook_id` and gives one stored `hookRun` per
//! response: what ran, how it ended and how long it took. A hook's output can hold anything
//! (secrets, file contents), so `stdout`, `stderr` and `output` never leave this module; the
//! one exception is the transient `hookProblem` of a failed or blocking run, the first line of
//! what the hook said, with credential-shaped words masked ([`problem_line`]).
//!
//! Bounds: at most [`MAX_OPEN`] runs wait for their response, and at most
//! [`MAX_RUNS_PER_SECOND`] runs of one process and second are kept (a failed or blocking run is
//! kept always); one `hookRun {skipped}` counts the rest when the second is over.
//!
//! Monolith's own bridge hook ([`crate::plugin::HOOK_EVENTS`]) is a hook like any other to the
//! CLI. Its frames are dropped, unless something else handles the event too: the frames do not
//! say whose hook they are ([`crate::hooks_config`]).

use std::collections::{BTreeSet, HashMap, VecDeque};

use monolith_core::mcp_library::{MASK, secret_name, secret_shape};
use monolith_core::redact::{MASK as REDACTED, redact};
use monolith_core::{Event, EventKind, Timestamp};
use serde_json::{Value, json};

use super::{Mapped, StreamMapper, s, truncate};
use crate::extcli::clean_line;

/// Runs that wait for their response; the oldest is forgotten past this.
pub const MAX_OPEN: usize = 256;
/// Runs kept per second and process.
pub const MAX_RUNS_PER_SECOND: u32 = 50;
const WINDOW_MS: i64 = 1000;
/// Characters kept of a hook's name (`PreToolUse:Write`), its event and its id.
const MAX_NAME: usize = 200;
const MAX_EVENT: usize = 64;
const MAX_ID: usize = 100;
/// Characters kept of a problem, and how much of a hook's output is looked at for it.
const MAX_PROBLEM: usize = 300;
const MAX_LINES: usize = 1000;
const MAX_LINE_BYTES: usize = 4 << 10;

/// A run whose response has not come.
#[derive(Debug)]
struct OpenRun {
    started: Timestamp,
    /// Its place among the process's starts (1, 2, …).
    order: u64,
}

/// The runs of the current second.
#[derive(Debug)]
struct Second {
    began: Timestamp,
    kept: u32,
    skipped: u64,
    /// The first skipped run's start.
    skipped_from: Timestamp,
}

impl Second {
    fn at(ts: Timestamp) -> Second {
        Second { began: ts, kept: 0, skipped: 0, skipped_from: ts }
    }

    fn end(&self) -> Timestamp {
        Timestamp(self.began.0.saturating_add(WINDOW_MS))
    }

    /// It is over at `ts` (or the clock went back).
    fn over(&self, ts: Timestamp) -> bool {
        ts >= self.end() || ts < self.began
    }
}

/// The hook runs of a chat's process.
#[derive(Debug, Default)]
pub(super) struct HookTracker {
    open: HashMap<String, OpenRun>,
    /// The open runs' ids, oldest first.
    waiting: VecDeque<String>,
    starts: u64,
    /// The events only Monolith's own hook handles in this process.
    own: Vec<&'static str>,
    second: Option<Second>,
}

/// How a run ended. `Blocked` is the CLI's `error` with exit code 2, which stops the call.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RunOutcome {
    Success,
    Failed,
    Blocked,
    Cancelled,
}

impl RunOutcome {
    fn of(outcome: Option<&str>, exit_code: Option<i64>) -> RunOutcome {
        match (outcome, exit_code) {
            (Some("success"), _) | (None, Some(0)) => RunOutcome::Success,
            (Some("cancelled"), _) => RunOutcome::Cancelled,
            (_, Some(2)) => RunOutcome::Blocked,
            _ => RunOutcome::Failed,
        }
    }

    fn wire(self) -> &'static str {
        match self {
            RunOutcome::Success => "success",
            RunOutcome::Failed => "failed",
            RunOutcome::Blocked => "blocked",
            RunOutcome::Cancelled => "cancelled",
        }
    }

    /// Failed and blocking runs are never skipped, and say why.
    fn is_problem(self) -> bool {
        matches!(self, RunOutcome::Failed | RunOutcome::Blocked)
    }
}

/// Whether a stdout line reports a hook run. Hooks run in an idle chat too (a watched file, an
/// asynchronous one that reports later), so these lines are no sign of its work.
pub fn is_frame(v: &Value) -> bool {
    s(v, "type") == Some("system") && s(v, "subtype").is_some_and(|t| t.starts_with("hook_"))
}

/// A one-line field of a frame, cleaned, at most `max` characters.
fn field(v: &Value, key: &str, max: usize) -> Option<String> {
    let text = clean_line(truncate(s(v, key)?, MAX_LINE_BYTES).0, MAX_LINE_BYTES);
    let text: String = text.chars().take(max).collect();
    (!text.is_empty()).then_some(text)
}

impl HookTracker {
    /// A new process: nothing is open any more. `own` are the events Monolith's bridge hook
    /// handles and nothing else does, as far as the launch knows.
    fn launched(&mut self, own: Vec<&'static str>) {
        *self = HookTracker { own, ..HookTracker::default() };
    }

    fn is_own(&self, v: &Value) -> bool {
        s(v, "hook_event").is_some_and(|e| self.own.contains(&e))
    }

    fn started(&mut self, v: &Value, ts: Timestamp) {
        if self.is_own(v) {
            return;
        }
        let Some(id) = field(v, "hook_id", MAX_ID) else { return };
        self.starts += 1;
        if self.open.insert(id.clone(), OpenRun { started: ts, order: self.starts }).is_none() {
            self.waiting.push_back(id);
        }
        while self.waiting.len() > MAX_OPEN {
            if let Some(old) = self.waiting.pop_front() {
                self.open.remove(&old);
            }
        }
    }

    /// What one response gives: the skipped runs of a second that is over, the run itself and
    /// its problem.
    fn response(&mut self, v: &Value, ts: Timestamp) -> Vec<(EventKind, Value)> {
        let mut out: Vec<(EventKind, Value)> = self.end_second(ts).into_iter().collect();
        if self.is_own(v) {
            return out;
        }
        let event = field(v, "hook_event", MAX_EVENT);
        let name = field(v, "hook_name", MAX_NAME).or_else(|| event.clone());
        let (Some(id), Some(name)) = (field(v, "hook_id", MAX_ID), name) else { return out };
        let event =
            event.unwrap_or_else(|| name.split(':').next().unwrap_or_default().chars().take(MAX_EVENT).collect());
        let exit_code = v.get("exit_code").and_then(Value::as_i64);
        let outcome = RunOutcome::of(s(v, "outcome"), exit_code);
        let run = self.open.remove(&id);
        if run.is_some() {
            self.waiting.retain(|w| *w != id);
        }
        // A response whose start was never seen has no duration.
        let started = run.as_ref().map_or(ts, |r| r.started);
        if !self.keeps(outcome, started, ts) {
            return out;
        }
        out.push((
            EventKind::HookRun,
            json!({
                "hookId": id,
                "event": event,
                "name": name,
                "outcome": outcome.wire(),
                "exitCode": exit_code,
                "startedAt": started.0,
                "durationMs": run.as_ref().map(|r| (ts.0 - r.started.0).max(0)),
                "order": run.map(|r| r.order),
            }),
        ));
        if outcome.is_problem()
            && let Some(text) = ["stderr", "output"].iter().find_map(|k| problem_line(s(v, k)?))
        {
            out.push((EventKind::HookProblem, json!({ "hookId": id, "text": text })));
        }
        out
    }

    /// Whether a run is kept: the second's first [`MAX_RUNS_PER_SECOND`], and every problem.
    fn keeps(&mut self, outcome: RunOutcome, started: Timestamp, ts: Timestamp) -> bool {
        let second = self.second.get_or_insert_with(|| Second::at(ts));
        if second.kept < MAX_RUNS_PER_SECOND || outcome.is_problem() {
            second.kept = second.kept.saturating_add(1);
            return true;
        }
        if second.skipped == 0 {
            second.skipped_from = started;
        }
        second.skipped += 1;
        false
    }

    /// Ends the current second when it is over.
    fn end_second(&mut self, ts: Timestamp) -> Option<(EventKind, Value)> {
        if self.second.as_ref().is_some_and(|w| w.over(ts)) { self.close_second() } else { None }
    }

    /// Ends the current second: its skipped runs, when there are any.
    fn close_second(&mut self) -> Option<(EventKind, Value)> {
        let second = self.second.take().filter(|w| w.skipped > 0)?;
        Some((EventKind::HookRun, json!({ "skipped": second.skipped, "startedAt": second.skipped_from.0 })))
    }

    /// When [`Self::end_second`] has skipped runs to report.
    fn due(&self) -> Option<Timestamp> {
        self.second.as_ref().filter(|w| w.skipped > 0).map(Second::end)
    }
}

/// The first line of a hook's own words that says anything: escapes and hidden characters
/// dropped, credentials masked, at most [`MAX_PROBLEM`] characters.
fn problem_line(output: &str) -> Option<String> {
    output.lines().take(MAX_LINES).find_map(|line| {
        let (line, cut) = truncate(line, MAX_LINE_BYTES);
        // What a cut left of the last word may be the start of a credential.
        let line = if cut { line.rsplit_once(char::is_whitespace).map_or("", |(kept, _)| kept) } else { line };
        let line = clean_line(line, MAX_LINE_BYTES);
        if line.is_empty() {
            return None;
        }
        // One mask: the log redaction's own ("Bearer …", `token=…`, a URL's user) reads the same.
        let line = redact(&line).replace(REDACTED, MASK);
        let words: Vec<String> = line.split(' ').map(mask_word).collect();
        let text = words.join(" ");
        if text.chars().count() <= MAX_PROBLEM {
            return Some(text);
        }
        let kept: String = text.chars().take(MAX_PROBLEM - 1).collect();
        Some(format!("{kept}…"))
    })
}

/// What separates the parts of a word that [`mask_word`] looks at.
const PART_ENDS: &[char] = &['"', '\'', '`', '=', ':', ',', ';', '(', ')', '[', ']', '{', '}', '<', '>', '|', '&', '?'];

/// A word with its credential-shaped parts masked: each part on its own (`"ghp_…",`), the value
/// of a `token=…`, and the whole word when it is one only as a whole.
fn mask_word(word: &str) -> String {
    let mut out = String::with_capacity(word.len());
    let mut named_secret = false;
    for piece in word.split_inclusive(PART_ENDS) {
        let (part, end) = match piece.char_indices().next_back().filter(|(_, c)| PART_ENDS.contains(c)) {
            Some((at, c)) => (&piece[..at], Some(c)),
            None => (piece, None),
        };
        let secret = !part.is_empty() && (named_secret || secret_shape(part));
        out.push_str(if secret { MASK } else { part });
        out.extend(end);
        // `token="…"`: the quote does not end what the name says.
        named_secret = (end == Some('=') && secret_name(part)) || (named_secret && part.is_empty());
    }
    if secret_shape(&out) { MASK.to_string() } else { out }
}

impl StreamMapper {
    pub(super) fn hook_started(&mut self, v: &Value, ts: Timestamp) {
        self.hooks.started(v, ts);
    }

    pub(super) fn hook_response(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        for (kind, payload) in self.hooks.response(v, ts) {
            out.events.push(self.event(ts, kind, payload));
        }
    }

    /// A process starts: the events its bridge hook handles and nothing else does.
    pub fn hooks_launched(&mut self, own: Vec<&'static str>) {
        self.hooks.launched(own);
    }

    /// The events whose frames are dropped as Monolith's own hook's.
    pub fn own_hook_events(&self) -> &[&'static str] {
        &self.hooks.own
    }

    /// Something the process loaded handles `events` too: their frames are kept from now on.
    pub fn hooks_also_handled(&mut self, events: &BTreeSet<&'static str>) {
        self.hooks.own.retain(|e| !events.contains(e));
    }

    /// When skipped runs are to be reported (None: there are none).
    pub fn hooks_due(&self) -> Option<Timestamp> {
        self.hooks.due()
    }

    /// The skipped runs of a second that is over (the session's timer).
    pub fn flush_hooks(&mut self, ts: Timestamp) -> Option<Event> {
        let (kind, payload) = self.hooks.end_second(ts)?;
        Some(self.event(ts, kind, payload))
    }

    /// The process ended: what waited is forgotten, the skipped runs are reported.
    pub(super) fn end_hooks(&mut self, ts: Timestamp, out: &mut Vec<Event>) {
        if let Some((kind, payload)) = self.hooks.close_second() {
            out.push(self.event(ts, kind, payload));
        }
        self.hooks.launched(Vec::new());
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::super::tests::{kinds, mapper};
    use super::*;

    fn started(id: &str, name: &str) -> Value {
        json!({ "type": "system", "subtype": "hook_started", "hook_id": id, "hook_name": name,
            "hook_event": name.split(':').next(), "uuid": "u", "session_id": "v" })
    }

    fn response(id: &str, name: &str, outcome: &str, exit_code: Option<i64>) -> Value {
        let mut v = json!({ "type": "system", "subtype": "hook_response", "hook_id": id, "hook_name": name,
            "hook_event": name.split(':').next(), "outcome": outcome, "stdout": "", "stderr": "", "output": "",
            "uuid": "u", "session_id": "v" });
        if let Some(code) = exit_code {
            v["exit_code"] = json!(code);
        }
        v
    }

    fn runs(m: &Mapped) -> Vec<&Value> {
        m.events.iter().filter(|e| e.kind == EventKind::HookRun).map(|e| &e.payload).collect()
    }

    #[test]
    fn a_run_is_its_started_frame_and_its_response() {
        let mut m = mapper();
        assert!(m.map(&started("h1", "PreToolUse:Write"), Timestamp(100)).events.is_empty());
        let out = m.map(&response("h1", "PreToolUse:Write", "success", Some(0)), Timestamp(141));
        assert_eq!(kinds(&out), vec![EventKind::HookRun]);
        let e = &out.events[0];
        assert_eq!((e.ts, e.source), (Timestamp(141), monolith_core::EventSource::Stream));
        assert!(e.raw.is_none() && out.signals.is_empty() && out.control.is_none());
        assert_eq!(
            e.payload,
            json!({
                "hookId": "h1", "event": "PreToolUse", "name": "PreToolUse:Write", "outcome": "success",
                "exitCode": 0, "startedAt": 100, "durationMs": 41, "order": 1
            })
        );
        // Progress stays quiet.
        let progress =
            json!({ "type": "system", "subtype": "hook_progress", "hook_id": "h1", "hook_name": "x", "stdout": "y" });
        assert!(m.map(&progress, Timestamp(150)).events.is_empty());
    }

    #[test]
    fn a_hook_frame_is_told_from_the_chats_own_lines() {
        assert!(is_frame(&started("h", "Stop")) && is_frame(&response("h", "Stop", "success", None)));
        assert!(is_frame(&json!({ "type": "system", "subtype": "hook_progress" })));
        for other in [
            json!({ "type": "system", "subtype": "init" }),
            json!({ "type": "system" }),
            json!({ "type": "hook_started", "subtype": "hook_started" }),
            json!({ "type": "result", "subtype": "success" }),
            json!(null),
        ] {
            assert!(!is_frame(&other), "{other}");
        }
    }

    #[test]
    fn parallel_runs_are_paired_by_id_and_keep_the_order_they_started_in() {
        let mut m = mapper();
        for (n, id) in ["a", "b", "c"].into_iter().enumerate() {
            m.map(&started(id, "PostToolUse:Edit"), Timestamp(10 + n as i64));
        }
        let mut seen = Vec::new();
        for (id, at) in [("c", 20), ("a", 35), ("b", 50)] {
            let out = m.map(&response(id, "PostToolUse:Edit", "success", Some(0)), Timestamp(at));
            let p = runs(&out)[0].clone();
            seen.push((p["hookId"].as_str().unwrap().to_string(), p["order"].as_u64(), p["durationMs"].as_i64()));
        }
        assert_eq!(
            seen,
            [("c".into(), Some(3), Some(8)), ("a".into(), Some(1), Some(25)), ("b".into(), Some(2), Some(39))]
        );
    }

    #[test]
    fn how_a_run_ended() {
        let mut m = mapper();
        for (outcome, code, want) in [
            ("success", Some(0), "success"),
            // An HTTP hook has no exit code.
            ("success", None, "success"),
            ("error", Some(1), "failed"),
            ("error", None, "failed"),
            ("error", Some(2), "blocked"),
            ("cancelled", None, "cancelled"),
            ("cancelled", Some(2), "cancelled"),
            ("from_the_future", Some(0), "failed"),
            ("from_the_future", Some(2), "blocked"),
        ] {
            m.map(&started("h", "Stop"), Timestamp(1));
            let out = m.map(&response("h", "Stop", outcome, code), Timestamp(2));
            let p = runs(&out)[0];
            assert_eq!(p["outcome"], want, "{outcome} {code:?}");
            assert_eq!(p["exitCode"], json!(code));
        }
        // Without a word the exit code says it.
        for (code, want) in [(Some(0), "success"), (Some(2), "blocked"), (Some(7), "failed"), (None, "failed")] {
            let mut v = response("h", "Stop", "", code);
            v.as_object_mut().unwrap().remove("outcome");
            assert_eq!(runs(&m.map(&v, Timestamp(3)))[0]["outcome"], want, "{code:?}");
        }
    }

    /// The output of a hook reaches no stored event, and the problem is transient.
    #[test]
    fn no_output_is_kept() {
        let mut m = mapper();
        let mut stored = String::new();
        for (n, (outcome, code)) in [("success", 0), ("error", 1), ("error", 2), ("cancelled", 1)].iter().enumerate() {
            let id = format!("h{n}");
            let mut s = started(&id, "PreToolUse:Bash");
            s["stdout"] = json!("OUTPUT-MARK");
            let mut r = response(&id, "PreToolUse:Bash", outcome, Some(*code));
            for key in ["stdout", "stderr", "output"] {
                r[key] = json!("OUTPUT-MARK line one\nOUTPUT-MARK line two");
            }
            r["extra"] = json!({ "nested": "OUTPUT-MARK" });
            for frame in [s, r] {
                for e in m.map(&frame, Timestamp(10)).events {
                    if e.kind.is_transient() {
                        assert_eq!(e.kind, EventKind::HookProblem);
                        assert_eq!(e.payload, json!({ "hookId": id, "text": "OUTPUT-MARK line one" }));
                    } else {
                        stored.push_str(&serde_json::to_string(&e).unwrap());
                    }
                }
            }
        }
        assert!(stored.contains("hookRun") && !stored.contains("OUTPUT-MARK"), "{stored}");
    }

    #[test]
    fn only_failed_and_blocked_runs_say_why() {
        let mut m = mapper();
        for (outcome, code, says) in
            [("success", 0, false), ("cancelled", 1, false), ("error", 1, true), ("error", 2, true)]
        {
            let mut v = response("h", "PreToolUse:Bash", outcome, Some(code));
            v["stderr"] = json!("\n  \u{1b}[31m\u{1b}[0m \r\n\u{1b}[31mNot allowed\u{202e} here\u{1b}[0m\r\nmore");
            v["output"] = json!("the output");
            let out = m.map(&v, Timestamp(5));
            let problem = out.events.iter().find(|e| e.kind == EventKind::HookProblem);
            assert_eq!(problem.is_some(), says, "{outcome} {code}");
            if let Some(e) = problem {
                assert_eq!(e.payload, json!({ "hookId": "h", "text": "Not allowed here" }));
            }
        }
        // Without a word on stderr, the output; without either, nothing.
        let mut v = response("h", "Stop", "error", Some(1));
        v["stderr"] = json!("\n\n");
        v["output"] = json!("{\"reason\":\"no tests\"}");
        let out = m.map(&v, Timestamp(6));
        assert_eq!(out.events[1].payload["text"], "{\"reason\":\"no tests\"}");
        v["output"] = json!("   ");
        assert_eq!(kinds(&m.map(&v, Timestamp(7))), vec![EventKind::HookRun]);
    }

    #[test]
    fn a_problem_masks_credentials_and_is_short() {
        let token = format!("ghp_{}", "a1B2c3D4e5F6".repeat(3));
        for (said, shown) in [
            (
                "check-path.ps1: C:\\work\\atlas is outside, exit 1",
                "check-path.ps1: C:\\work\\atlas is outside, exit 1",
            ),
            (&*format!("push refused for {token}"), "push refused for •••"),
            (&*format!("GITHUB_TOKEN=\"{token}\","), "GITHUB_TOKEN=\"•••\","),
            (&*format!("{{\"key\":\"{token}\"}}"), "{\"key\":\"•••\"}"),
            ("password=hunter2 rejected", "password=••• rejected"),
            ("db_password='hunter2' rejected", "db_password='•••' rejected"),
            ("cannot reach https://bot:hunter2@git.example/x", "cannot reach https://•••@git.example/x"),
            ("Authorization: Bearer abcdef", "Authorization: Bearer •••"),
            (&*format!("GITHUB_TOKEN={token} refused"), "GITHUB_TOKEN=••• refused"),
            ("a key=value pair of a token", "a key=••• pair of a token"),
        ] {
            assert_eq!(problem_line(said).as_deref(), Some(shown), "{said}");
        }
        let long = problem_line(&"ü ".repeat(1000)).unwrap();
        assert_eq!(long.chars().count(), MAX_PROBLEM);
        assert!(long.ends_with('…'));
        // A line longer than what is looked at loses its last, cut word.
        let cut = problem_line(&format!("why {}{token}", "x".repeat(MAX_LINE_BYTES - 10))).unwrap();
        assert_eq!(cut, "why");
        let one = "y".repeat(2 * MAX_LINE_BYTES);
        assert_eq!(problem_line(&format!("{one}\nthen this")).as_deref(), Some("then this"));
        assert_eq!(problem_line(""), None);
        assert_eq!(
            problem_line(&format!(
                "{}why",
                "
"
                .repeat(MAX_LINES - 1)
            ))
            .as_deref(),
            Some("why")
        );
        assert_eq!(
            problem_line(&format!(
                "{}why",
                " 
"
                .repeat(MAX_LINES)
            )),
            None,
            "bounded"
        );
    }

    #[test]
    fn names_are_one_clean_line() {
        let mut m = mapper();
        let long = "n".repeat(300);
        let name = format!("PreToolUse:\u{1b}[31mWr\u{202e}ite\u{1b}[0m\n{long}");
        let mut v = response("h\n1", &name, "success", Some(0));
        v["hook_event"] = json!("PreToolUse");
        let out = m.map(&v, Timestamp(1));
        let p = runs(&out)[0];
        assert_eq!(p["name"].as_str().unwrap().chars().count(), MAX_NAME);
        assert!(p["name"].as_str().unwrap().starts_with("PreToolUse:Write nnn"), "{}", p["name"]);
        assert_eq!(p["hookId"], "h 1");
        // A response without a start: no duration and no place.
        assert_eq!((p["startedAt"].as_i64(), &p["durationMs"], &p["order"]), (Some(1), &Value::Null, &Value::Null));
        // Missing fields.
        let bare = json!({ "type": "system", "subtype": "hook_response", "hook_id": "h", "hook_name": "Stop:x" });
        assert_eq!(runs(&m.map(&bare, Timestamp(2)))[0]["event"], "Stop");
        let bare = json!({ "type": "system", "subtype": "hook_response", "hook_id": "h", "hook_event": "Stop" });
        assert_eq!(runs(&m.map(&bare, Timestamp(3)))[0]["name"], "Stop");
        for nothing in [json!({ "hook_name": "Stop" }), json!({ "hook_id": "h" }), json!({ "hook_id": 7 })] {
            let mut v = nothing;
            v["type"] = json!("system");
            v["subtype"] = json!("hook_response");
            assert!(m.map(&v, Timestamp(4)).events.is_empty(), "{v}");
        }
    }

    #[test]
    fn open_runs_are_bounded() {
        let mut m = mapper();
        for n in 0..=MAX_OPEN {
            m.map(&started(&format!("h{n}"), "PreToolUse:Read"), Timestamp(1));
        }
        assert_eq!((m.hooks.open.len(), m.hooks.waiting.len()), (MAX_OPEN, MAX_OPEN));
        // The oldest was forgotten: its response still counts, without a duration.
        let out = m.map(&response("h0", "PreToolUse:Read", "success", Some(0)), Timestamp(5));
        assert_eq!(runs(&out)[0]["durationMs"], Value::Null);
        let out = m.map(&response("h1", "PreToolUse:Read", "success", Some(0)), Timestamp(5));
        assert_eq!(runs(&out)[0]["durationMs"], 4);
        assert_eq!((m.hooks.open.len(), m.hooks.waiting.len()), (MAX_OPEN - 1, MAX_OPEN - 1));
        // The same id twice is one run.
        m.map(&started("h2", "PreToolUse:Read"), Timestamp(9));
        assert_eq!(m.hooks.waiting.len(), MAX_OPEN - 1);
    }

    #[test]
    fn a_second_keeps_fifty_runs_and_counts_the_rest() {
        let mut m = mapper();
        let run = |m: &mut StreamMapper, n: i64, outcome: &str, code: i64, at: i64| {
            let id = format!("h{n}");
            m.map(&started(&id, "PreToolUse:Read"), Timestamp(at));
            m.map(&response(&id, "PreToolUse:Read", outcome, Some(code)), Timestamp(at))
        };
        let kept: usize = (0..60).map(|n| run(&mut m, n, "success", 0, 1000 + n).events.len()).sum();
        assert_eq!(kept, 50);
        // Problems are always kept, also past the fifty.
        assert_eq!(runs(&run(&mut m, 60, "error", 1, 1060)).len(), 1);
        assert_eq!(runs(&run(&mut m, 61, "error", 2, 1061)).len(), 1);
        assert!(run(&mut m, 62, "cancelled", 1, 1062).events.is_empty());
        // The second is over: the rest is counted once, then the next run follows.
        assert_eq!(m.hooks_due(), Some(Timestamp(2000)));
        assert!(m.flush_hooks(Timestamp(1999)).is_none());
        let out = run(&mut m, 63, "success", 0, 2000);
        assert_eq!(runs(&out)[0], &json!({ "skipped": 11, "startedAt": 1050 }));
        assert_eq!(runs(&out)[1]["hookId"], "h63");
        assert_eq!(m.hooks_due(), None);
        // The timer does it when no frame follows.
        for n in 100..160 {
            run(&mut m, n, "success", 0, 2500);
        }
        assert_eq!(m.hooks_due(), Some(Timestamp(3000)));
        let e = m.flush_hooks(Timestamp(3000)).unwrap();
        assert_eq!((e.kind, e.payload), (EventKind::HookRun, json!({ "skipped": 11, "startedAt": 2500 })));
        assert!(m.flush_hooks(Timestamp(9000)).is_none());
        // And the end of the process; the next one counts anew.
        for n in 200..260 {
            run(&mut m, n, "success", 0, 5000);
        }
        let end = m.abandon(Timestamp(5001), "processExited");
        assert!(end.iter().any(|e| e.kind == EventKind::HookRun && e.payload["skipped"] == 10), "{end:?}");
        let out = run(&mut m, 300, "success", 0, 5002);
        assert_eq!(runs(&out)[0]["order"], 1);
        // A clock that goes back ends the second too.
        for n in 400..460 {
            run(&mut m, n, "success", 0, 5003);
        }
        assert_eq!(runs(&run(&mut m, 500, "success", 0, 100)).len(), 2);
    }

    /// Monolith's own bridge hook leaves no trace, unless something else handles its event.
    #[test]
    fn the_bridge_hooks_frames_are_dropped() {
        let mut m = mapper();
        m.hooks_launched(vec!["Elicitation"]);
        let run = |m: &mut StreamMapper, name: &str| {
            m.map(&started("h", name), Timestamp(1));
            let mut v = response("h", name, "error", Some(1));
            v["stderr"] = json!("why");
            kinds(&m.map(&v, Timestamp(2))).len()
        };
        assert_eq!(run(&mut m, "Elicitation:issues"), 0);
        assert!(m.hooks.open.is_empty());
        // Monolith registers no ElicitationResult hook: that one is the user's.
        assert_eq!(run(&mut m, "ElicitationResult:issues"), 2);
        assert_eq!(run(&mut m, "PreToolUse:Write"), 2);
        m.hooks_also_handled(&BTreeSet::from(["Elicitation"]));
        assert!(m.own_hook_events().is_empty());
        assert_eq!(run(&mut m, "Elicitation:issues"), 2);
        // The next process is told anew; without the hook route nothing is dropped.
        m.hooks_launched(vec!["Elicitation"]);
        assert_eq!(run(&mut m, "Elicitation:issues"), 0);
        m.hooks_launched(Vec::new());
        assert_eq!(run(&mut m, "Elicitation:issues"), 2);
    }
}
