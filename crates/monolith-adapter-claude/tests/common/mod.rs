//! What the tests that read real recordings share: the newest fixtures folder
//! (`fixtures/claude/<version>`, `scrub_fixtures::fixtures`) and the events a chat gets from one
//! recording, from the mapper alone or as the session makes them.

#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;
use std::path::PathBuf;

use monolith_adapter_claude::stream::extensions::{CommandFold, mcp_status};
use monolith_adapter_claude::stream::usage::context_usage;
use monolith_adapter_claude::stream::{
    ControlIn, ProgressFrames, Signal, StreamMapper, initialize_events, interrupted,
};
use monolith_adapter_claude::structured::effective_settings;
use monolith_core::{Event, EventKind, EventSource, SessionId, Timestamp};
use serde_json::{Value, json};

/// The newest version folder: its version and its path.
pub fn newest() -> (String, PathBuf) {
    scrub_fixtures::fixtures::newest()
}

/// One recording: `{t, dir, line}` rows (`t` ms from its start, `dir` `in` or `out`).
pub struct Recording {
    pub name: String,
    pub rows: Vec<Value>,
}

/// Every recording of the newest folder, by name.
pub fn recordings() -> Vec<Recording> {
    scrub_fixtures::fixtures::recordings(&newest().1)
        .into_iter()
        .map(|(name, path)| {
            let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            let rows = text.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()).collect();
            Recording { name, rows }
        })
        .collect()
}

pub fn recording(name: &str) -> Recording {
    recordings().into_iter().find(|r| r.name == name).unwrap_or_else(|| panic!("no recording {name}"))
}

fn at(row: &Value) -> Timestamp {
    Timestamp(row["t"].as_i64().unwrap_or(0))
}

fn out_lines(rec: &Recording) -> impl Iterator<Item = (Timestamp, &Value)> {
    rec.rows.iter().filter(|r| r["dir"] == "out" && r["line"].is_object()).map(|r| (at(r), &r["line"]))
}

/// The mapper's events for the recording's stdout lines, at the recording's times.
pub fn mapped(rec: &Recording) -> Vec<Event> {
    let mut mapper = StreamMapper::new(SessionId::new("s1"));
    out_lines(rec).flat_map(|(t, line)| mapper.map(line, t).events).collect()
}

/// The events of what the CLI answered to a control request the recording sent (its
/// subtype), as the session reads them: `initialize` (`ChatShared::on_initialized`), the launch's
/// `get_settings`, `get_context_usage` and `mcp_status` (`structured/launch_reads.rs`; a server's
/// `connectedAt` and `startedInMs` are the session's own and left out).
fn answered(subtype: &str, body: &Value, mapper: &mut StreamMapper) -> Vec<(EventKind, Value)> {
    match subtype {
        "initialize" => initialize_events(body),
        "get_settings" => vec![(EventKind::Other("settingsReported".into()), effective_settings(body).payload())],
        "get_context_usage" => vec![(EventKind::ContextUsageReported, context_usage(body))],
        "mcp_status" => {
            let servers = mcp_status(body);
            mapper.learn_mcp_status(&servers);
            vec![(EventKind::McpStatusChanged, json!({ "servers": servers, "trigger": "launch" }))]
        }
        _ => Vec::new(),
    }
}

/// What the session adds to a turn's end (`ChatShared::on_line`, `Signal::TurnEnded`): the
/// turn's own cost as the difference of the CLI's running totals (`costUsd`; the first turn of
/// a resumed conversation has none), and `interrupted` on the failure an interrupt caused.
#[derive(Default)]
struct TurnEnds {
    last_total: Option<f64>,
    resumed: bool,
    interrupt_sent: bool,
}

impl TurnEnds {
    fn apply(&mut self, signals: &[Signal], events: &mut [Event]) {
        for sig in signals {
            match sig {
                Signal::TurnEnded { failed, total_cost_usd, .. } => {
                    let delta = match (total_cost_usd, self.last_total) {
                        (Some(t), Some(last)) if *t >= last => Some(t - last),
                        (Some(t), None) if !self.resumed => Some(*t),
                        _ => None,
                    };
                    if let Some(t) = total_cost_usd {
                        self.last_total = Some(*t);
                    }
                    for e in events.iter_mut() {
                        match e.kind {
                            EventKind::TurnCompleted => {
                                if let Some(d) = delta {
                                    e.payload["costUsd"] = json!((d * 1_000_000.0).round() / 1_000_000.0);
                                }
                            }
                            EventKind::TurnFailed if *failed && self.interrupt_sent => interrupted(&mut e.payload),
                            _ => {}
                        }
                    }
                    self.interrupt_sent = false;
                }
                Signal::EmptyResult { total_cost_usd: Some(t), .. } => self.last_total = Some(*t),
                _ => {}
            }
        }
    }
}

/// The events a chat gets from the recording, as `ChatShared::on_line` makes them: the
/// mapper's, task progress in frames (`ProgressFrames`), the `/` commands folded
/// (`CommandFold`), the turn ends' cost and interrupts ([`TurnEnds`]), the answers to the
/// recording's own control requests, and at the end what the process left open
/// (`StreamMapper::abandon`). A recording whose name says `resume` or `fork` continues a
/// conversation. Left out: what needs the session's queue (`messagesStarted`, Send now's mark).
pub fn session_events(rec: &Recording) -> Vec<Event> {
    let session = SessionId::new("s1");
    let mut mapper = StreamMapper::new(session.clone());
    let mut progress = ProgressFrames::default();
    let mut commands = CommandFold::default();
    let resumed = rec.name.contains("resume") || rec.name.contains("fork");
    let mut ends = TurnEnds { resumed, ..TurnEnds::default() };
    let mut asked: HashMap<String, String> = HashMap::new();
    let mut out = Vec::new();
    let mut last = Timestamp(0);
    for row in &rec.rows {
        let t = at(row);
        last = t;
        out.extend(progress.flush_due(t));
        out.extend(commands.flush_due(t));
        let line = &row["line"];
        if row["dir"] == "in" {
            if line["type"] == "control_request"
                && let (Some(id), Some(subtype)) = (line["request_id"].as_str(), line["request"]["subtype"].as_str())
            {
                ends.interrupt_sent |= subtype == "interrupt";
                asked.insert(id.to_string(), subtype.to_string());
            }
            continue;
        }
        if row["dir"] != "out" || !line.is_object() {
            continue;
        }
        let m = mapper.map(line, t);
        let mut events = m.events;
        let frame = progress.take(&mut events, t);
        events.extend(frame);
        commands.take(&mut events, t);
        ends.apply(&m.signals, &mut events);
        if let Some(ControlIn::Response { request_id, result: Ok(body) }) = &m.control
            && let Some(subtype) = asked.get(request_id)
        {
            let read = answered(subtype, body, &mut mapper);
            events.extend(read.into_iter().map(|(k, p)| Event::new(session.clone(), t, k, EventSource::Stream, p)));
        }
        commands.publishing(&events);
        out.extend(events);
    }
    out.extend(progress.flush(last));
    out.extend(commands.flush(last));
    out.extend(mapper.abandon(last, "processExited"));
    out
}

/// An event kind's name as the UI reads it (`kindName`): the variant, or the name of `other`.
pub fn kind_name(kind: &EventKind) -> String {
    let v = serde_json::to_value(kind).unwrap_or_default();
    let name = if v["type"] == "other" { &v["value"] } else { &v["type"] };
    name.as_str().unwrap_or("?").to_string()
}
