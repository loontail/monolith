//! Context and plan usage (W3-05; docs/design/chat-structured.md §14): the reads of an
//! open Usage view (decision D1 (a), ADR 0009), the "Check plan usage" click, and each
//! profile's plan limits as its chats reported them.
//!
//! - `session_usage_view` is the call of a view the user opened and that is on screen (the
//!   Usage tab, the context ring's popover): on open, and at most once after each finished
//!   turn while it stays open. The proof of it ([`ViewOpen`]) is made here and nowhere
//!   else; the runtime bounds what it yields (one request of each kind per turn), so a
//!   repeated call writes nothing. A chat that is not open in this run is not started.
//! - `session_check_plan_usage` is the click; the CLI calls the plan-usage endpoint for it
//!   (hard constraint 12: Monolith calls nothing).
//! - `profile_plan_limits` reads the profile's record (a read, nothing reaches a CLI). The
//!   record follows the chats' `rateLimitUpdated` and `planUsageReported` events: per
//!   window the latest observation wins. It only informs (hard constraint 5): nothing
//!   chooses or suggests an account from it.

use super::*;
use monolith_adapter_claude::structured::ViewOpen;
use serde_json::Value;

/// The settings key of a profile's plan limits.
pub(super) fn limits_key(id: &ProfileId) -> String {
    format!("profile.limits.{id}")
}

/// Windows kept per profile.
const MAX_WINDOWS: usize = 24;

/// One plan window as a chat of the profile last reported it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PlanWindow {
    /// The CLI's window: `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`,
    /// `overage`, …, or `model_scoped` with its `label`.
    pub window: String,
    /// The display name of a model-scoped window (`get_usage`).
    pub label: Option<String>,
    /// Share of the window used, 0-100; `None` where the CLI did not say (a
    /// `rate_limit_event` while allowed carries none).
    pub used_percent: Option<f64>,
    /// `allowed`, `allowed_warning` or `rejected` (`rate_limit_event` only).
    pub status: Option<String>,
    /// When the window resets (ms since 1970).
    pub resets_at: Option<Timestamp>,
    /// When it was reported (the event's time).
    pub observed_at: Timestamp,
}

/// A profile's plan limits: one row per window.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct PlanLimits {
    pub windows: Vec<PlanWindow>,
}

/// What an open view's call asked for (the read-only kinds written now; empty when the
/// runtime's bound or a stopped chat left nothing to ask).
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UsageViewReads {
    /// The kinds written now.
    pub asked: Vec<String>,
    /// The kinds Claude Code did not answer, and why.
    pub failed: Vec<UsageViewFailure>,
}

/// A read of a Usage view that Claude Code did not answer: refused, timed out, or not offered.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UsageViewFailure {
    /// The control subtype (`get_context_usage`, `get_settings`).
    pub subtype: String,
    pub error: CommandError,
}

fn clean(s: &str, max: usize) -> String {
    monolith_adapter_claude::stream::clean_text(monolith_adapter_claude::stream::truncate(s, max).0)
}

/// The windows an event reports: a `rateLimitUpdated` (the window that decided, and every
/// other one of `windows`; `utilization` a fraction) or a `planUsageReported` (`windows`,
/// `utilization` 0-100).
pub(super) fn windows_of(e: &Event) -> Vec<PlanWindow> {
    let p = &e.payload;
    let time = |v: &Value| v.as_i64().filter(|t| *t > 0).map(Timestamp);
    match &e.kind {
        EventKind::RateLimitUpdated => {
            let row = |window: &str, w: &Value| {
                let used = w["utilization"].as_f64().filter(|u| u.is_finite() && *u >= 0.0);
                PlanWindow {
                    window: clean(window, 64),
                    label: None,
                    // A fraction; a little over 1 while usage credits cover the rest.
                    used_percent: used.map(|u| if u <= 2.0 { u * 100.0 } else { u }),
                    status: w["status"].as_str().map(|s| clean(s, 32)),
                    resets_at: time(&w["resetsAt"]),
                    observed_at: e.ts,
                }
            };
            let named = |w: &Value| w.as_str().filter(|w| !w.is_empty()).map(str::to_string);
            let own = named(&p["rateLimitType"]);
            let mut out: Vec<PlanWindow> = own.iter().map(|w| row(w, p)).collect();
            for w in p["windows"].as_array().into_iter().flatten() {
                if let Some(name) = named(&w["window"]).filter(|n| own.as_ref() != Some(n)) {
                    out.push(row(&name, w));
                }
            }
            out.truncate(MAX_WINDOWS);
            out
        }
        EventKind::Other(k) if k == "planUsageReported" => p["windows"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|w| {
                let window = w["window"].as_str().filter(|x| !x.is_empty())?;
                Some(PlanWindow {
                    window: clean(window, 64),
                    label: w["label"].as_str().map(|l| clean(l, 200)),
                    used_percent: w["utilization"].as_f64().filter(|u| u.is_finite() && *u >= 0.0),
                    status: None,
                    resets_at: time(&w["resetsAt"]),
                    observed_at: e.ts,
                })
            })
            .collect(),
        _ => vec![],
    }
}

/// `limits` with `fresh` merged in: per window (and label) the later observation wins.
pub(super) fn merged(mut limits: PlanLimits, fresh: Vec<PlanWindow>) -> PlanLimits {
    for w in fresh {
        match limits.windows.iter_mut().find(|o| o.window == w.window && o.label == w.label) {
            Some(old) if old.observed_at <= w.observed_at => *old = w,
            Some(_) => {}
            None => limits.windows.push(w),
        }
    }
    limits.windows.truncate(MAX_WINDOWS);
    limits
}

pub(crate) fn load_limits(rt: &Runtime, profile: &ProfileId) -> PlanLimits {
    rt.store
        .setting_get(&limits_key(profile))
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

/// Keeps what a stored event says about the profile's plan windows, and tells the limit watch.
pub(super) fn remember_limits(rt: &Runtime, profile: &ProfileId, e: &Event) {
    let fresh = windows_of(e);
    if fresh.is_empty() {
        return;
    }
    let _one = rt.limits.one_report();
    let before = load_limits(rt, profile);
    let after = merged(before.clone(), fresh.clone());
    rt.limits.note(profile, &after, &fresh, &e.session_id, now());
    if after == before {
        return;
    }
    if let Ok(v) = serde_json::to_value(&after)
        && let Err(err) = rt.store.setting_set(&limits_key(profile), &v)
    {
        tracing::warn!(error = %err, "cannot keep the plan limits");
    }
}

/// The reads of an open Usage view (the Context panel; D1): called when it opens, and at
/// most once after each finished turn while it stays open and visible; `again` is its Try
/// again after a read Claude Code did not answer, which may read that kind once more. The
/// runtime sends `get_context_usage {detail:"summary"}` and `get_settings` only within its
/// bound; their answers arrive as `contextUsageReported` and `settingsReported`. A chat that
/// is not open, or has no process, asks for nothing.
#[tauri::command]
#[specta::specta]
pub async fn session_usage_view(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    again: bool,
) -> Result<UsageViewReads, CommandError> {
    let Some(live) = rt.sessions.find(&session_id) else {
        return Ok(UsageViewReads { asked: vec![], failed: vec![] });
    };
    let by = ViewOpen::visible("session_usage_view");
    let reads = live.chat.view_reads(&by, again).await;
    Ok(UsageViewReads {
        asked: reads.asked.iter().map(|s| s.wire().to_string()).collect(),
        failed: reads
            .failed
            .into_iter()
            .map(|(s, e)| UsageViewFailure { subtype: s.wire().to_string(), error: CommandError::from_core(e) })
            .collect(),
    })
}

/// "Check plan usage": `get_usage`, only on that click (the CLI calls the plan-usage
/// endpoint). Refused with `notRunning` while the chat has no process. Returns the
/// profile's plan limits after the answer.
#[tauri::command]
#[specta::specta]
pub async fn session_check_plan_usage(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
) -> Result<PlanLimits, CommandError> {
    let live = rt.sessions.get(&session_id)?;
    let usage = live.chat.check_plan_usage().await.map_err(CommandError::from_core)?;
    let profile = live.chat.profile_id().clone();
    // The event's projection keeps the record too; this answer must not wait for it.
    let e = Event::new(
        session_id,
        now(),
        EventKind::Other("planUsageReported".into()),
        monolith_core::EventSource::App,
        usage,
    );
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || Ok(merged(load_limits(&rt, &profile), windows_of(&e))))
        .await
        .map_err(CommandError::join)?
}

/// A profile's plan limits as its chats last reported them (`rate_limit_event`, "Check
/// plan usage"); empty when none did. A read; nothing reaches a CLI.
#[tauri::command]
#[specta::specta]
pub async fn profile_plan_limits(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
) -> Result<PlanLimits, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || Ok(load_limits(&rt, &profile_id))).await.map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::EventSource;
    use serde_json::json;

    fn event(kind: EventKind, ts: i64, payload: Value) -> Event {
        Event::new(SessionId::new("s1"), Timestamp(ts), kind, EventSource::Stream, payload)
    }

    #[test]
    fn rate_limit_events_and_plan_usage_fill_one_record_per_profile() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().to_path_buf() };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let profile = ProfileId::new("abcd1234");
        assert_eq!(load_limits(&rt, &profile), PlanLimits::default());
        // While allowed the CLI gives no utilization (REAL); near a limit a fraction.
        let allowed = event(
            EventKind::RateLimitUpdated,
            10,
            json!({ "status": "allowed", "resetsAt": 5_000, "utilization": null, "rateLimitType": "seven_day" }),
        );
        let warning = event(
            EventKind::RateLimitUpdated,
            20,
            json!({ "status": "allowed_warning", "resetsAt": 5_000, "utilization": 0.91, "rateLimitType": "seven_day" }),
        );
        remember_limits(&rt, &profile, &allowed);
        remember_limits(&rt, &profile, &warning);
        // An older report does not replace a newer one.
        remember_limits(&rt, &profile, &allowed);
        let limits = load_limits(&rt, &profile);
        assert_eq!(limits.windows.len(), 1);
        let w = &limits.windows[0];
        assert_eq!(
            (w.status.as_deref(), w.used_percent, w.observed_at),
            (Some("allowed_warning"), Some(91.0), Timestamp(20))
        );
        // "Check plan usage": percentages 0-100, a model-scoped window by its label.
        let usage = event(
            EventKind::Other("planUsageReported".into()),
            30,
            json!({ "available": true, "windows": [
                { "window": "five_hour", "utilization": 34.0, "resetsAt": 7_000 },
                { "window": "model_scoped", "label": "Fable", "utilization": 12.0 }
            ] }),
        );
        remember_limits(&rt, &profile, &usage);
        let limits = load_limits(&rt, &profile);
        assert_eq!(
            limits.windows.iter().map(|w| w.window.as_str()).collect::<Vec<_>>(),
            ["seven_day", "five_hour", "model_scoped"]
        );
        assert_eq!(limits.windows[2].label.as_deref(), Some("Fable"));
        assert_eq!(limits.windows[1].resets_at, Some(Timestamp(7_000)));
        let stored = rt.store.setting_get(&limits_key(&profile)).unwrap().unwrap();
        assert_eq!(stored["windows"][0]["usedPercent"], 91.0);
        // Other events and other profiles leave it alone.
        remember_limits(&rt, &profile, &event(EventKind::TurnCompleted, 40, json!({})));
        assert_eq!(load_limits(&rt, &profile).windows.len(), 3);
        assert!(load_limits(&rt, &ProfileId::new("other123")).windows.is_empty());
    }

    /// Chats of one account report on threads of their own, at the same moment too when a limit is
    /// met: no report is lost, neither from the record nor from the watch.
    #[test]
    fn reports_at_the_same_moment_all_count() {
        const CHATS: i64 = 8;
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().to_path_buf() };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let resets = now().0 + 3_600_000;
        for round in 0..20 {
            let profile = ProfileId::new(format!("abcd{round:04}"));
            let start = std::sync::Barrier::new(usize::try_from(CHATS).unwrap());
            std::thread::scope(|threads| {
                for chat in 0..CHATS {
                    let (rt, profile, start) = (&rt, &profile, &start);
                    threads.spawn(move || {
                        // One chat meets the account's limit, another a model's, the rest are told
                        // of other windows.
                        let (window, status) = match chat {
                            0 => ("five_hour".to_string(), "rejected"),
                            1 => ("seven_day_opus".to_string(), "rejected"),
                            n => (format!("window_{n}"), "allowed"),
                        };
                        let report = event(
                            EventKind::RateLimitUpdated,
                            10 + chat,
                            json!({ "status": status, "resetsAt": resets + chat, "rateLimitType": window }),
                        );
                        start.wait();
                        remember_limits(rt, profile, &report);
                    });
                }
            });
            let mut stored: Vec<String> = load_limits(&rt, &profile).windows.into_iter().map(|w| w.window).collect();
            stored.sort();
            let mut want = vec!["five_hour".to_string(), "seven_day_opus".to_string()];
            want.extend((2..CHATS).map(|n| format!("window_{n}")));
            assert_eq!(stored, want, "round {round}");
            assert_eq!(rt.limits.armed_kinds(&profile), 2, "round {round}");
        }
    }

    /// F4 (spike-v1.md): 2.1.331 reports every window with its use in one event.
    #[test]
    fn a_rate_limit_event_fills_every_window_it_reports() {
        let e = event(
            EventKind::RateLimitUpdated,
            5,
            json!({ "status": "allowed", "resetsAt": 9_000, "utilization": 0.1, "rateLimitType": "seven_day", "windows": [
                { "window": "seven_day", "utilization": 0.1, "resetsAt": 9_000, "status": "allowed" },
                { "window": "five_hour", "utilization": 1.04, "resetsAt": 4_000, "status": "rejected" },
                { "window": "" }
            ] }),
        );
        let w = windows_of(&e);
        assert_eq!(w.len(), 2);
        assert_eq!(
            (w[0].window.as_str(), w[0].used_percent, w[0].status.as_deref()),
            ("seven_day", Some(10.0), Some("allowed"))
        );
        assert_eq!(
            (w[1].window.as_str(), w[1].used_percent, w[1].status.as_deref()),
            ("five_hour", Some(104.0), Some("rejected"))
        );
        assert_eq!(w[1].resets_at, Some(Timestamp(4_000)));
        // Without a deciding window, the others still count.
        let only = event(
            EventKind::RateLimitUpdated,
            6,
            json!({ "windows": [{ "window": "five_hour", "utilization": 0.5 }] }),
        );
        assert_eq!(windows_of(&only).len(), 1);
    }

    #[test]
    fn windows_are_bounded_and_tolerant() {
        let bad = event(EventKind::RateLimitUpdated, 1, json!({ "rateLimitType": "" }));
        assert!(windows_of(&bad).is_empty());
        let odd =
            event(EventKind::RateLimitUpdated, 1, json!({ "rateLimitType": "five\u{202e}_hour", "utilization": -1 }));
        let w = &windows_of(&odd)[0];
        assert_eq!((w.window.as_str(), w.used_percent), ("five_hour", None));
        let many: Vec<Value> = (0..100).map(|i| json!({ "window": format!("w{i}"), "utilization": 1 })).collect();
        let lots = event(EventKind::Other("planUsageReported".into()), 2, json!({ "windows": many }));
        assert_eq!(merged(PlanLimits::default(), windows_of(&lots)).windows.len(), MAX_WINDOWS);
    }
}
