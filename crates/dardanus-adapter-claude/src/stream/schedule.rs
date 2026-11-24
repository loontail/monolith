//! Scheduled work (W2-10, BT-14; docs/design/activity.md): the wakeups and session crons a
//! process holds, from the main thread's ScheduleWakeup and Cron* results (W2-09's
//! projections), as `scheduleChanged` (the whole list, replace semantics).
//!
//! Jobs fire only while the process runs and is idle (scheduled-tasks.md), so a pending one
//! keeps the chat's process: the close predicate counts it until it fires, is deleted or
//! expires. A wakeup expires [`WAKEUP_GRACE_MS`] after the time it was due (it may fire late,
//! after a busy turn, or never); a recurring cron after its `maxAgeMs` (30 days in 2.1.330),
//! a one-shot cron like a wakeup. A turn the CLI started for a job (a `result` whose
//! `origin` is none of the host or task origins) takes the job that was due. A scheduling
//! result Dardanus cannot read, or one from inside a subagent, leaves the process busy until
//! it ends ([`Signal::ScheduleUnknown`]: missing data counts as busy).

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

    /// A turn ended with `origin`: one the CLI started for a scheduled job takes the
    /// earliest wakeup (or one-shot cron) that was due.
    pub(super) fn schedule_fired(&mut self, origin: Option<&str>, ts: Timestamp, out: &mut Mapped) {
        let Some(kind) = origin.filter(|o| !NOT_SCHEDULED.contains(o)) else { return };
        let due = |j: &ScheduledJob| !j.recurring && j.next_fire_at.is_some_and(|t| t <= ts.0.saturating_add(EARLY_MS));
        let Some(at) = self
            .schedule
            .iter()
            .enumerate()
            .filter(|(_, j)| due(j))
            .min_by_key(|(_, j)| j.next_fire_at)
            .map(|(i, _)| i)
        else {
            return;
        };
        tracing::debug!(origin = kind, job = %self.schedule[at].id, "a scheduled job fired");
        self.schedule.remove(at);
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
