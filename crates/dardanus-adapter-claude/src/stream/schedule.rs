//! Scheduled work (W2-10, BT-14; docs/design/activity.md): the wakeups and session crons a
//! process holds, from the main thread's ScheduleWakeup and Cron* results (W2-09's
//! projections), as `scheduleChanged` (the whole list, replace semantics).
//!
//! Jobs fire only while the process runs and is idle (scheduled-tasks.md), so a pending one
//! keeps the chat's process: the close predicate counts it until it fires, is deleted or
//! expires. A wakeup expires [`WAKEUP_GRACE_MS`] after the time it was due (it may fire late,
//! after a busy turn, or never); a recurring cron after its `maxAgeMs` (30 days in 2.1.330),
//! a one-shot cron like a wakeup. A turn the CLI starts for a job is named only by its
//! `command_lifecycle {state: "started", wakeup_source, scheduled_for?}` frame (V1, spike-v1.md
//! F2: `loop_wakeup` for ScheduleWakeup, `schedule_wakeup` for a cron; its result has no
//! `origin`): the job due then has fired, and the turn's events carry `origin` `wakeup` or
//! `cron`. A result whose `origin` names a scheduled trigger itself still takes the due job.
//! A scheduling result Dardanus cannot read, or one from inside a subagent, leaves the process
//! busy until it ends ([`Signal::ScheduleUnknown`]: missing data counts as busy).

use dardanus_core::{EventKind, Timestamp};
use serde_json::{Value, json};

use super::{Mapped, Signal, StreamMapper, clean_text, s, truncate};

/// How long after its time a wakeup still counts as pending.
pub const WAKEUP_GRACE_MS: i64 = 5 * 60_000;
/// A recurring cron's lifetime when the result does not say (2.1.330: 30 days).
pub const CRON_MAX_AGE_MS: i64 = 30 * 24 * 60 * 60_000;
/// A job may fire this much before its time (jitter, scheduled-tasks.md).
const EARLY_MS: i64 = 90_000;
/// Jobs kept at most.
const MAX_JOBS: usize = 100;
/// `result.origin.kind` values that are not a scheduled fire (orchestration.md §2.10).
const NOT_SCHEDULED: &[&str] = &["human", "task-notification", "peer", "channel", "auto-continuation"];

/// The turn a job started, as its `command_lifecycle` frame named it.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Woken {
    /// The turn's `command_uuid`.
    uuid: String,
    /// `wakeup`, `cron`, or `scheduled` for a source Dardanus does not know.
    pub(super) kind: &'static str,
}

/// One pending wakeup or cron job.
#[derive(Clone, Debug, PartialEq)]
pub struct ScheduledJob {
    /// The cron's id, or `wakeup:<tool use id>` (a wakeup has no id of its own).
    pub id: String,
    /// `wakeup` or `cron`.
    pub source: &'static str,
    pub tool_use_id: Option<String>,
    pub human_schedule: Option<String>,
    pub recurring: bool,
    pub durable: Option<bool>,
    /// When it fires next (ms since the epoch), when known.
    pub next_fire_at: Option<i64>,
    /// When it no longer counts as pending.
    pub expires_at: Timestamp,
}

impl ScheduledJob {
    fn payload(&self) -> Value {
        json!({
            "id": self.id,
            "source": self.source,
            "toolUseId": self.tool_use_id,
            "humanSchedule": self.human_schedule,
            "recurring": self.recurring,
            "durable": self.durable,
            "nextFireAt": self.next_fire_at,
            "expiresAt": self.expires_at.0,
        })
    }
}

fn num(v: &Value, key: &str) -> Option<i64> {
    v.get(key).and_then(|n| n.as_i64().or_else(|| n.as_f64().filter(|f| f.is_finite()).map(|f| f as i64)))
}

/// A cron job from a CronCreate result or a CronList row (`id`, `humanSchedule`,
/// `recurring`, `durable`, `nextFireAt`, `maxAgeMs`).
fn cron_job(v: &Value, tool_use_id: Option<&str>, ts: Timestamp, known: Option<&ScheduledJob>) -> Option<ScheduledJob> {
    let id = s(v, "id").filter(|i| !i.is_empty() && i.len() <= 128).map(clean_text)?;
    let recurring = v.get("recurring").and_then(Value::as_bool).unwrap_or(true);
    let next = num(v, "nextFireAt");
    let expires_at = match (known, recurring) {
        (Some(k), _) => k.expires_at,
        (None, true) => Timestamp(ts.0.saturating_add(num(v, "maxAgeMs").unwrap_or(CRON_MAX_AGE_MS))),
        (None, false) => Timestamp(next.unwrap_or(ts.0).saturating_add(WAKEUP_GRACE_MS)),
    };
    Some(ScheduledJob {
        id: format!("cron:{id}"),
        source: "cron",
        tool_use_id: tool_use_id.map(str::to_string).or_else(|| known.and_then(|k| k.tool_use_id.clone())),
        human_schedule: s(v, "humanSchedule").map(|h| clean_text(truncate(h, 200).0)),
        recurring,
        durable: v.get("durable").and_then(Value::as_bool),
        next_fire_at: next,
        expires_at,
    })
}

impl StreamMapper {
    /// The pending jobs' expiry times (the close predicate's schedule facts).
    pub fn schedule_expiries(&self) -> Vec<Timestamp> {
        self.schedule.iter().map(|j| j.expires_at).collect()
    }

    /// The jobs pending now.
    pub fn scheduled(&self) -> &[ScheduledJob] {
        &self.schedule
    }

    fn schedule_changed(&self, reason: &str, ts: Timestamp, out: &mut Mapped) {
        let jobs: Vec<Value> = self.schedule.iter().map(ScheduledJob::payload).collect();
        out.events.push(self.event(ts, EventKind::ScheduleChanged, json!({ "jobs": jobs, "reason": reason })));
        out.signals.push(Signal::Schedule(self.schedule_expiries()));
    }

    /// A finished ScheduleWakeup or Cron* call (its W2-09 projection, if the shape was known).
    pub(super) fn schedule_result(
        &mut self,
        tool: &str,
        tool_use_id: &str,
        projected: Option<&Value>,
        main: bool,
        ts: Timestamp,
        out: &mut Mapped,
    ) {
        let scheduling = matches!(tool, "ScheduleWakeup" | "CronCreate");
        if !matches!(tool, "ScheduleWakeup" | "CronCreate" | "CronDelete" | "CronList") {
            return;
        }
        if !main || projected.is_none() {
            // A job may be pending that Dardanus cannot see: busy until the process ends.
            if scheduling {
                out.signals.push(Signal::ScheduleUnknown);
            }
            return;
        }
        let Some(r) = projected else { return };
        let reason = match tool {
            "ScheduleWakeup" => {
                let stopped = r.get("stopped").and_then(Value::as_bool) == Some(true);
                let cancelled = r.get("cancelledWakeups").and_then(Value::as_u64).unwrap_or(0) as usize;
                if stopped {
                    self.schedule.retain(|j| j.source != "wakeup");
                } else if cancelled > 0 {
                    let mut left = cancelled;
                    self.schedule.retain(|j| {
                        if j.source == "wakeup" && left > 0 {
                            left -= 1;
                            false
                        } else {
                            true
                        }
                    });
                }
                match num(r, "scheduledFor").filter(|_| !stopped) {
                    Some(at) => {
                        self.schedule.push(ScheduledJob {
                            id: format!("wakeup:{tool_use_id}"),
                            source: "wakeup",
                            tool_use_id: Some(tool_use_id.to_string()),
                            human_schedule: None,
                            recurring: false,
                            durable: None,
                            next_fire_at: Some(at),
                            expires_at: Timestamp(at.saturating_add(WAKEUP_GRACE_MS)),
                        });
                        "scheduled"
                    }
                    None => "stopped",
                }
            }
            "CronCreate" => {
                let Some(job) = cron_job(r, Some(tool_use_id), ts, None) else {
                    out.signals.push(Signal::ScheduleUnknown);
                    return;
                };
                self.schedule.retain(|j| j.id != job.id);
                self.schedule.push(job);
                "scheduled"
            }
            "CronDelete" => {
                let Some(id) = s(r, "id") else { return };
                let key = format!("cron:{}", clean_text(id));
                let before = self.schedule.len();
                self.schedule.retain(|j| j.id != key);
                if self.schedule.len() == before {
                    return;
                }
                "deleted"
            }
            _ => {
                // CronList: the CLI's own list of crons replaces Dardanus's (wakeups stay).
                let rows: Vec<&Value> = r.get("jobs").and_then(Value::as_array).into_iter().flatten().collect();
                let old: Vec<ScheduledJob> = self.schedule.iter().filter(|j| j.source == "cron").cloned().collect();
                self.schedule.retain(|j| j.source != "cron");
                for row in rows {
                    let key = s(row, "id").map(|i| format!("cron:{}", clean_text(i)));
                    let known = key.as_ref().and_then(|k| old.iter().find(|j| &j.id == k));
                    if let Some(job) = cron_job(row, None, ts, known) {
                        self.schedule.push(job);
                    }
                }
                "listed"
            }
        };
        if self.schedule.len() > MAX_JOBS {
            let extra = self.schedule.len() - MAX_JOBS;
            self.schedule.drain(..extra);
        }
        self.schedule_changed(reason, ts, out);
    }

    /// A top-level `command_lifecycle {command_uuid, state, wakeup_source?, scheduled_for?}`
    /// (V1, b1-main:5-45, d1-wallclock:86-123). `started` with a `wakeup_source` names the turn
    /// of a scheduled job, which has fired; without one, Claude reads that message now (E5).
    /// `completed` and `cancelled` end the turn; `queued` says nothing new.
    pub(super) fn command_lifecycle(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let Some(uuid) = s(v, "command_uuid").filter(|u| !u.is_empty() && u.len() <= 64).map(clean_text) else {
            return;
        };
        match s(v, "state") {
            Some("started") => {
                let Some(source) = s(v, "wakeup_source") else {
                    out.signals.push(Signal::MessageStarted(uuid));
                    return;
                };
                let kind = match source {
                    "loop_wakeup" => "wakeup",
                    "schedule_wakeup" => "cron",
                    _ => "scheduled",
                };
                // The turn runs from here on (its init carries no uuids).
                out.signals.push(Signal::Activity);
                self.woken = Some(Woken { uuid, kind });
                self.fire(Some(kind).filter(|k| *k != "scheduled"), num(v, "scheduled_for"), ts, out);
            }
            Some("completed" | "cancelled") if self.woken.as_ref().is_some_and(|w| w.uuid == uuid) => {
                self.woken = None;
            }
            _ => {}
        }
    }

    /// What started the turn a result without `origin` and without answered messages ends:
    /// the wakeup or cron its lifecycle frame named.
    pub(super) fn woken_origin(&mut self) -> Option<&'static str> {
        self.woken.take().map(|w| w.kind)
    }

    /// A turn ended with `origin`: one that names a scheduled trigger takes the earliest
    /// wakeup (or one-shot cron) that was due.
    pub(super) fn schedule_fired(&mut self, origin: Option<&str>, ts: Timestamp, out: &mut Mapped) {
        if origin.is_some_and(|o| !NOT_SCHEDULED.contains(&o)) {
            self.fire(None, None, ts, out);
        }
    }

    /// The job that fired: of `source` (any when unknown), the one due at `scheduled_for`,
    /// else the earliest that was due. A one-shot job is gone; a recurring cron stays, its
    /// next time unknown until the CLI says it.
    fn fire(&mut self, source: Option<&str>, scheduled_for: Option<i64>, ts: Timestamp, out: &mut Mapped) {
        // Without a named source (a result's `origin`) a recurring cron is not told apart.
        let due = |j: &ScheduledJob| {
            source.map_or(!j.recurring, |s| j.source == s)
                && j.next_fire_at.is_some_and(|t| t <= ts.0.saturating_add(EARLY_MS))
        };
        let named = |j: &ScheduledJob| {
            source.is_none_or(|s| j.source == s) && scheduled_for.is_some() && j.next_fire_at == scheduled_for
        };
        let at = self.schedule.iter().position(named).or_else(|| {
            let all = self.schedule.iter().enumerate().filter(|(_, j)| due(j));
            all.min_by_key(|(_, j)| j.next_fire_at).map(|(i, _)| i)
        });
        let Some(at) = at else { return };
        tracing::debug!(job = %self.schedule[at].id, "a scheduled job fired");
        if self.schedule[at].recurring {
            self.schedule[at].next_fire_at = None;
        } else {
            self.schedule.remove(at);
        }
        self.schedule_changed("fired", ts, out);
    }

    /// Drops the jobs whose time ran out (the session's timer); the `scheduleChanged` event
    /// and the pending expiries when any did.
    pub fn expire_schedule(&mut self, ts: Timestamp) -> Option<(dardanus_core::Event, Vec<Timestamp>)> {
        let before = self.schedule.len();
        self.schedule.retain(|j| j.expires_at > ts);
        if self.schedule.len() == before {
            return None;
        }
        let mut out = Mapped::default();
        self.schedule_changed("expired", ts, &mut out);
        out.events.pop().map(|e| (e, self.schedule_expiries()))
    }

    /// The process ended: nothing it scheduled fires any more.
    pub(super) fn end_schedule(&mut self, ts: Timestamp, out: &mut Vec<dardanus_core::Event>) {
        self.woken = None;
        if self.schedule.is_empty() {
            return;
        }
        self.schedule.clear();
        out.push(self.event(ts, EventKind::ScheduleChanged, json!({ "jobs": [], "reason": "processExited" })));
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    fn call(m: &mut StreamMapper, id: &str, name: &str, parent: Option<&str>) {
        let mut msg = json!({ "type": "assistant", "message": { "id": format!("m-{id}"), "content": [{ "type": "tool_use", "id": id, "name": name, "input": {} }] } });
        if let Some(p) = parent {
            msg["parent_tool_use_id"] = json!(p);
        }
        m.map(&msg, Timestamp(1));
    }

    fn result(m: &mut StreamMapper, id: &str, structured: Value, ts: i64) -> Mapped {
        m.map(
            &json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": "ok" }] }, "tool_use_result": structured }),
            Timestamp(ts),
        )
    }

    fn expiries(m: &Mapped) -> Option<Vec<Timestamp>> {
        m.signals.iter().find_map(|s| match s {
            Signal::Schedule(e) => Some(e.clone()),
            _ => None,
        })
    }

    /// TS:4793-4853: `ScheduleWakeupOutput` and `CronCreateOutput`, main thread only.
    #[test]
    fn wakeups_and_crons_feed_the_schedule() {
        let mut m = mapper();
        call(&mut m, "w1", "ScheduleWakeup", None);
        let w = result(
            &mut m,
            "w1",
            json!({ "scheduledFor": 1_000_000, "clampedDelaySeconds": 600, "wasClamped": false, "stopped": false, "cancelledWakeups": 0 }),
            400_000,
        );
        assert_eq!(kinds(&w), vec![EventKind::ToolCallFinished, EventKind::ScheduleChanged]);
        let p = &w.events[1].payload;
        assert_eq!(p["reason"], "scheduled");
        assert_eq!(p["jobs"][0]["id"], "wakeup:w1");
        assert_eq!(p["jobs"][0]["nextFireAt"], 1_000_000);
        assert_eq!(p["jobs"][0]["expiresAt"], 1_000_000 + WAKEUP_GRACE_MS);
        assert_eq!(expiries(&w), Some(vec![Timestamp(1_000_000 + WAKEUP_GRACE_MS)]));
        call(&mut m, "c1", "CronCreate", None);
        let c = result(
            &mut m,
            "c1",
            json!({ "id": "cron_1", "humanSchedule": "every 5 minutes", "recurring": true, "durable": false, "nextFireAt": 700_000, "maxAgeMs": 2_592_000_000_u64 }),
            400_000,
        );
        let jobs = c.events[1].payload["jobs"].as_array().unwrap().clone();
        assert_eq!(jobs.len(), 2);
        assert_eq!(jobs[1]["humanSchedule"], "every 5 minutes");
        assert_eq!(jobs[1]["expiresAt"], 400_000 + 2_592_000_000_i64);
        assert!(!c.events[1].payload.to_string().contains("prompt"));
        // The wakeup fires: a turn the CLI started on its own.
        let fired = m.map(&json!({ "type": "result", "subtype": "success", "result": "ok", "origin": { "kind": "scheduled-trigger" } }), Timestamp(990_000));
        assert!(kinds(&fired).contains(&EventKind::ScheduleChanged));
        assert_eq!(m.scheduled().len(), 1, "the cron stays");
        // A human turn takes nothing.
        let human = m.map(
            &json!({ "type": "result", "subtype": "success", "origin": { "kind": "human" } }),
            Timestamp(1_000_000),
        );
        assert!(!kinds(&human).contains(&EventKind::ScheduleChanged));
        // CronDelete.
        call(&mut m, "d1", "CronDelete", None);
        let d = result(&mut m, "d1", json!({ "id": "cron_1" }), 1_000_100);
        assert_eq!(d.events[1].payload, json!({ "jobs": [], "reason": "deleted" }));
        assert_eq!(expiries(&d), Some(vec![]));
    }

    /// F2 (spike-v1.md, d1-wallclock.ndjson): a wakeup's and a one-shot cron's turn have no
    /// `origin`; only their `command_lifecycle` frame names them. Both jobs fire from it, and
    /// nothing is left to hold the chat open.
    #[test]
    fn the_real_wakeup_and_cron_turns_fire_their_jobs() {
        let text = include_str!("../../../../fixtures/claude/2.1.331/stream/d1-wallclock.ndjson");
        // `t` is the time since the launch: the ScheduleWakeup result (t 3365) came at
        // 2026-11-24T16:39:24.893Z, its own `timestamp`.
        const LAUNCH: i64 = 1_795_538_364_893 - 3365;
        let mut m = mapper();
        let mut changes = Vec::new();
        let mut origins = Vec::new();
        for l in text.lines() {
            let r: Value = serde_json::from_str(l).unwrap();
            if r["dir"] != "out" || !r["line"].is_object() {
                continue;
            }
            let at = LAUNCH + r["t"].as_i64().unwrap();
            let out = m.map(&r["line"], Timestamp(at));
            for e in out.events {
                match e.kind {
                    EventKind::ScheduleChanged => changes.push((
                        e.payload["reason"].as_str().unwrap().to_string(),
                        e.payload["jobs"].as_array().unwrap().len(),
                    )),
                    EventKind::TurnCompleted => origins.push(e.payload["origin"]["kind"].clone()),
                    _ => {}
                }
            }
        }
        let expected: Vec<(String, usize)> =
            [("scheduled", 1), ("scheduled", 2), ("fired", 1), ("fired", 0)].map(|(r, n)| (r.into(), n)).into();
        assert_eq!(changes, expected);
        assert_eq!(origins, [json!("human"), json!("wakeup"), json!("cron"), json!("task-notification")]);
        assert!(m.schedule_expiries().is_empty(), "nothing holds the chat open");
    }

    /// F2: what the lifecycle frame names, against what else is pending.
    #[test]
    fn a_lifecycle_frame_fires_the_job_it_names() {
        let started = |uuid: &str, source: Value, at: Value| json!({ "type": "command_lifecycle", "command_uuid": uuid, "state": "started", "wakeup_source": source, "scheduled_for": at });
        let end = |uuid: &str| json!({ "type": "command_lifecycle", "command_uuid": uuid, "state": "completed" });
        let mut m = mapper();
        call(&mut m, "c0", "CronCreate", None);
        result(&mut m, "c0", json!({ "id": "every", "recurring": true, "nextFireAt": 500_000 }), 1000);
        call(&mut m, "w1", "ScheduleWakeup", None);
        result(&mut m, "w1", json!({ "scheduledFor": 500_000 }), 1000);
        call(&mut m, "w2", "ScheduleWakeup", None);
        result(&mut m, "w2", json!({ "scheduledFor": 600_000 }), 1000);
        // By its time, although another wakeup is due too.
        let f = m.map(&started("u1", json!("loop_wakeup"), json!(600_000)), Timestamp(600_100));
        assert_eq!(kinds(&f), vec![EventKind::ScheduleChanged]);
        assert_eq!(f.signals, vec![Signal::Activity, Signal::Schedule(m.schedule_expiries())]);
        assert_eq!(m.scheduled().iter().map(|j| j.id.as_str()).collect::<Vec<_>>(), ["cron:every", "wakeup:w1"]);
        let r = m.map(
            &json!({ "type": "result", "subtype": "success", "result": "ok", "num_turns": 1 }),
            Timestamp(601_000),
        );
        assert_eq!(r.events[0].payload["origin"], json!({ "kind": "wakeup" }));
        m.map(&end("u1"), Timestamp(601_001));
        // A recurring cron stays, without a next time until the CLI names one.
        let c = m.map(&started("u2", json!("schedule_wakeup"), Value::Null), Timestamp(602_000));
        assert_eq!(c.events[0].payload["reason"], "fired");
        assert_eq!(m.scheduled().len(), 2);
        assert_eq!(m.scheduled()[0].next_fire_at, None);
        // The turn's end without a result of its own forgets it: the next turn is nobody's.
        m.map(&end("u2"), Timestamp(603_000));
        let h = m.map(
            &json!({ "type": "result", "subtype": "success", "result": "ok", "num_turns": 1 }),
            Timestamp(604_000),
        );
        assert!(h.events[0].payload["origin"].is_null());
        // A human turn's result keeps its own origin, whatever was named before it.
        m.map(&started("u3", json!("later_kind"), Value::Null), Timestamp(605_000));
        assert_eq!(m.scheduled().len(), 1, "an unknown source takes the due one-shot job");
        let h = m.map(&json!({ "type": "result", "subtype": "success", "result": "x", "num_turns": 1, "origin": { "kind": "human" }, "user_message_uuids": ["m1"] }), Timestamp(606_000));
        assert_eq!(h.events[0].payload["origin"], json!({ "kind": "human" }));
    }

    /// E5 (b1-main.ndjson:13-23): a message sent mid-turn is `queued` at once and `started`
    /// when Claude reads it, inside the running turn.
    #[test]
    fn a_started_message_is_signalled_by_its_uuid() {
        let mut m = mapper();
        let frame = |state: &str| json!({ "type": "command_lifecycle", "command_uuid": "m1", "state": state, "uuid": "x", "session_id": "s" });
        assert!(m.map(&frame("queued"), Timestamp(1)).signals.is_empty());
        let s = m.map(&frame("started"), Timestamp(2));
        assert!(s.events.is_empty());
        assert_eq!(s.signals, vec![Signal::MessageStarted("m1".into())]);
        for state in ["completed", "cancelled", "something_new"] {
            let q = m.map(&frame(state), Timestamp(3));
            assert!(q.events.is_empty() && q.signals.is_empty(), "{state}");
        }
        assert!(m.map(&json!({ "type": "command_lifecycle", "state": "started" }), Timestamp(4)).signals.is_empty());
    }

    #[test]
    fn stops_lists_expiry_and_unknown_shapes() {
        let mut m = mapper();
        call(&mut m, "w1", "ScheduleWakeup", None);
        result(&mut m, "w1", json!({ "scheduledFor": 5000 }), 1000);
        call(&mut m, "w2", "ScheduleWakeup", None);
        let stop = result(&mut m, "w2", json!({ "scheduledFor": 0, "stopped": true, "cancelledWakeups": 1 }), 2000);
        assert_eq!(stop.events[1].payload["reason"], "stopped");
        assert!(m.scheduled().is_empty());
        // CronList replaces the crons with the CLI's own list.
        call(&mut m, "l1", "CronList", None);
        let l = result(
            &mut m,
            "l1",
            json!({ "jobs": [{ "id": "c9", "cron": "0 * * * *", "humanSchedule": "hourly", "prompt": "secret", "recurring": true, "nextFireAt": 9000 }] }),
            3000,
        );
        assert_eq!(l.events[1].payload["jobs"][0]["id"], "cron:c9");
        assert_eq!(l.events[1].payload["reason"], "listed");
        // Expiry by time.
        assert!(m.expire_schedule(Timestamp(4000)).is_none());
        let (e, left) = m.expire_schedule(Timestamp(3000 + CRON_MAX_AGE_MS)).unwrap();
        assert_eq!(e.payload["reason"], "expired");
        assert!(left.is_empty());
        // An unreadable result, or one inside a subagent: busy until the process ends.
        call(&mut m, "w3", "ScheduleWakeup", None);
        let u = result(&mut m, "w3", json!({ "something": "new" }), 5000);
        assert!(u.signals.contains(&Signal::ScheduleUnknown));
        call(&mut m, "w4", "ScheduleWakeup", Some("agent1"));
        let sub = m.map(
            &json!({ "type": "user", "parent_tool_use_id": "agent1", "message": { "content": [{ "type": "tool_result", "tool_use_id": "w4", "content": "ok" }] }, "tool_use_result": { "scheduledFor": 9 } }),
            Timestamp(5001),
        );
        assert!(sub.signals.contains(&Signal::ScheduleUnknown));
        assert!(m.scheduled().is_empty());
        // A process end drops what is left.
        call(&mut m, "w5", "ScheduleWakeup", None);
        result(&mut m, "w5", json!({ "scheduledFor": 99_000 }), 6000);
        let gone = m.abandon(Timestamp(7000), "processExited");
        assert!(gone.iter().any(|e| e.kind == EventKind::ScheduleChanged && e.payload["reason"] == "processExited"));
        assert!(m.scheduled().is_empty());
    }
}
