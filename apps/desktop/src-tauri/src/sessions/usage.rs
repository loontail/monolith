//! Context usage of a chat and plan limits of an account (W3-05; docs/design/chat-structured.md
//! §14; docs/design/redesign/accounts-settings.md 6.5).
//!
//! - `session_usage_view` is the call of a view the user opened and that is on screen (the
//!   Context panel's Usage and Loaded tabs, and their Try again): on open, and at most once after
//!   each finished turn while it stays open. The proof of it ([`ViewOpen`]) is made here and
//!   nowhere else; the runtime bounds what it yields (one request of each kind per turn), so a
//!   repeated call writes nothing. A chat that is not open in this run is not started.
//! - An account's record (`profile.limits.<id>`) follows its chats' `rateLimitUpdated` and
//!   `planUsageReported` events: per window the latest observation wins. `profiles_limits` reads
//!   it; a change is told with `limits-changed`.
//! - `profiles_limits_refresh` is the account menu or the accounts' page the user opened: a chat
//!   of the account that runs is asked, at most once a minute; no process is ever started for it.
//! - `profile_limits_check` is the user's click: a chat that runs is asked, else a process of its
//!   own that only asks and ends (`ClaudeAdapter::usage_probe`).
//!
//! The CLI calls its plan-usage endpoint for both; Monolith calls nothing (hard constraint 12). The
//! record only informs (hard constraint 5): nothing chooses or suggests an account from it.

use super::lifecycle::{check_launchable_profile, launch_refusal};
use super::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{ReadGrant, UserAction, ViewOpen};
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

/// An account's plan limits: one row per window.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct PlanLimits {
    pub windows: Vec<PlanWindow>,
    /// The CLI goes on with extra usage: a window that is used up stops nothing.
    pub using_extra: bool,
    /// When it last said so, or that it does not.
    pub extra_at: Option<Timestamp>,
}

/// What one report says of an account's limits.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Report {
    windows: Vec<PlanWindow>,
    /// Whether extra usage is in use, where it says so, and when.
    extra: Option<(bool, Timestamp)>,
}

/// How often an account's plan usage is asked for at most, ms.
const ASK_EVERY_MS: i64 = 60_000;

/// When each account was last asked for its plan usage.
#[derive(Default)]
pub struct UsageReads {
    at: Mutex<HashMap<ProfileId, Timestamp>>,
}

impl UsageReads {
    fn recent(&self, id: &ProfileId, now: Timestamp) -> bool {
        lock(&self.at).get(id).is_some_and(|at| now.0 < at.0.saturating_add(ASK_EVERY_MS))
    }

    /// Takes the account's turn to be asked; false: it was asked less than a minute ago.
    fn take(&self, id: &ProfileId, now: Timestamp) -> bool {
        if self.recent(id, now) {
            return false;
        }
        lock(&self.at).insert(id.clone(), now);
        true
    }

    /// The account did not answer: the next time may ask again.
    fn release(&self, id: &ProfileId) {
        lock(&self.at).remove(id);
    }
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

/// What an event reports.
pub(super) fn report_of(e: &Event) -> Report {
    let extra = match &e.kind {
        EventKind::RateLimitUpdated => e.payload["usingExtra"].as_bool().map(|on| (on, e.ts)),
        _ => None,
    };
    Report { windows: windows_of(e), extra }
}

/// The windows an event reports: a `rateLimitUpdated` (the window that decided, and every
/// other one of `windows`; `utilization` a fraction) or a `planUsageReported` (`windows`,
/// `utilization` 0-100).
fn windows_of(e: &Event) -> Vec<PlanWindow> {
    let p = &e.payload;
    let time = |v: &Value| v.as_i64().filter(|t| *t > 0).map(Timestamp);
    match &e.kind {
        EventKind::RateLimitUpdated => {
            let row = |window: &str, w: &Value| {
                let used = w["utilization"].as_f64().filter(|u| u.is_finite() && *u >= 0.0);
                PlanWindow {
                    window: clean(window, 64),
                    label: None,
                    // A fraction; over 1 while extra usage covers the rest.
                    used_percent: used.map(|u| u * 100.0),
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
        EventKind::Other(k) if k == "planUsageReported" => usage_windows(p, e.ts),
        _ => vec![],
    }
}

/// The windows of a plan-usage answer (`stream::usage::plan_usage`).
fn usage_windows(usage: &Value, at: Timestamp) -> Vec<PlanWindow> {
    usage["windows"]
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
                resets_at: w["resetsAt"].as_i64().filter(|t| *t > 0).map(Timestamp),
                observed_at: at,
            })
        })
        .collect()
}

/// `limits` with `fresh` merged in: per window (and label), and for the extra usage, the later
/// observation wins.
fn merged(mut limits: PlanLimits, fresh: Report) -> PlanLimits {
    for w in fresh.windows {
        match limits.windows.iter_mut().find(|o| o.window == w.window && o.label == w.label) {
            Some(old) if old.observed_at <= w.observed_at => *old = w,
            Some(_) => {}
            None => limits.windows.push(w),
        }
    }
    limits.windows.truncate(MAX_WINDOWS);
    if let Some((on, at)) = fresh.extra
        && limits.extra_at.is_none_or(|last| last <= at)
    {
        limits.using_extra = on;
        limits.extra_at = Some(at);
    }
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

/// Keeps what a stored event says about the account's limits.
pub(super) fn remember_limits(rt: &Runtime, profile: &ProfileId, e: &Event) {
    remember(rt, profile, report_of(e), Some(&e.session_id));
}

/// Keeps a report, tells the limit watch, and the UI when it changed something.
fn remember(rt: &Runtime, profile: &ProfileId, fresh: Report, session: Option<&SessionId>) {
    if fresh == Report::default() {
        return;
    }
    let _one = rt.limits.one_report();
    let before = load_limits(rt, profile);
    let after = merged(before.clone(), fresh.clone());
    rt.limits.note(profile, &after, &fresh.windows, session, now());
    if after == before {
        return;
    }
    if let Ok(v) = serde_json::to_value(&after)
        && let Err(err) = rt.store.setting_set(&limits_key(profile), &v)
    {
        tracing::warn!(error = %err, "cannot keep the plan limits");
        return;
    }
    rt.account_events.limits(profile);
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

/// The plan limits of every account that was not removed, as their chats last reported them; an
/// account nothing was reported of is not in it. A read; nothing reaches a CLI.
#[tauri::command]
#[specta::specta]
pub async fn profiles_limits(rt: State<'_, Arc<Runtime>>) -> Result<HashMap<ProfileId, PlanLimits>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || all_limits(&rt)).await.map_err(CommandError::join)?
}

fn all_limits(rt: &Runtime) -> Result<HashMap<ProfileId, PlanLimits>, CommandError> {
    let live = rt.store.list_profiles()?.into_iter().filter(|p| !is_removed(rt, &p.id));
    Ok(live.map(|p| (p.id.clone(), load_limits(rt, &p.id))).filter(|(_, l)| *l != PlanLimits::default()).collect())
}

/// The running chats of an account.
fn running_of(rt: &Runtime, profile: &ProfileId) -> Vec<Arc<LiveSession>> {
    rt.sessions.all().into_iter().filter(|s| s.chat.profile_id() == profile && s.chat.is_running()).collect()
}

/// Fresh figures for the account menu or the accounts' page the user opened: an account with a
/// running chat is asked through it, at most once a minute; no process is started. What they
/// answer arrives as `limits-changed`.
#[tauri::command]
#[specta::specta]
pub async fn profiles_limits_refresh(
    rt: State<'_, Arc<Runtime>>,
    profile_ids: Vec<ProfileId>,
) -> Result<(), CommandError> {
    let by = ViewOpen::visible("profiles_limits_refresh");
    for id in profile_ids {
        let running = running_of(&rt, &id);
        if running.is_empty() || !rt.usage_reads.take(&id, now()) {
            continue;
        }
        let mut answered = false;
        for live in running {
            // A chat that is not ready yet is no answer; the next one may be.
            if live.chat.plan_usage(ReadGrant::from(&by)).await.is_ok() {
                answered = true;
                break;
            }
        }
        if !answered {
            rt.usage_reads.release(&id);
        }
    }
    Ok(())
}

/// "Check": the account's plan usage on the user's click, from a chat of it that runs, else from a
/// process that only asks and ends. At most once a minute: sooner the record is returned as it is.
/// Refused: `notSignedIn`, `signInRunning`, `profileRemoved`, `profileBusy`, `profileCap`,
/// `policyVersionBlocked`, `usageUnavailable` (the CLI has no limits to report).
#[tauri::command]
#[specta::specta]
pub async fn profile_limits_check(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
) -> Result<PlanLimits, CommandError> {
    let rt = Arc::clone(&rt);
    let by = UserAction::clicked("profile_limits_check");
    rt.check_cdp()?;
    check_launchable_profile(&rt, &profile_id)?;
    let profile = get_profile(&rt, &profile_id)?;
    if rt.usage_reads.recent(&profile_id, now()) {
        return Ok(load_limits(&rt, &profile_id));
    }
    let mut usage = None;
    for live in running_of(&rt, &profile_id) {
        match live.chat.plan_usage(ReadGrant::from(&by)).await {
            Ok(answer) => {
                usage = Some((answer, Some(live.id.clone())));
                break;
            }
            Err(e) if error_code(&e) == Some("notRunning") => {}
            Err(e) => return Err(CommandError::from_core(e)),
        }
    }
    if usage.is_none() {
        let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Launch)?;
        let answer = rt.adapter.usage_probe(&by, &profile).await;
        let answer = answer.map_err(|e| launch_refusal(&rt, &profile_id, CommandError::from_core(e)))?;
        usage = Some((answer, None));
    }
    let (answer, session) = usage.unwrap_or_default();
    if answer["available"] == false {
        return Err(CommandError::refused("usageUnavailable", "Claude Code reports no limits for this account"));
    }
    rt.usage_reads.take(&profile_id, now());
    tauri::async_runtime::spawn_blocking(move || {
        let report = Report { windows: usage_windows(&answer, now()), extra: None };
        remember(&rt, &profile_id, report, session.as_ref());
        Ok(load_limits(&rt, &profile_id))
    })
    .await
    .map_err(CommandError::join)?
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
        assert_eq!(merged(PlanLimits::default(), report_of(&lots)).windows.len(), MAX_WINDOWS);
    }

    /// S5: a fraction is a fraction, however large; S6: extra usage is kept, the latest word wins.
    #[test]
    fn extra_usage_and_large_fractions_are_kept_as_reported() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().to_path_buf() };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let id = ProfileId::new("abcd1234");
        let report = |ts: i64, used: f64, extra: Value| {
            let w = json!([{ "window": "five_hour", "utilization": used, "status": "allowed", "resetsAt": 9_000 }]);
            event(EventKind::RateLimitUpdated, ts, json!({ "windows": w, "usingExtra": extra }))
        };
        remember_limits(&rt, &id, &report(10, 2.4, json!(true)));
        let limits = load_limits(&rt, &id);
        assert_eq!(limits.windows[0].used_percent, Some(240.0));
        assert!(limits.using_extra && limits.extra_at == Some(Timestamp(10)));
        // An older word, and a report that says nothing of it, change nothing.
        remember_limits(&rt, &id, &report(5, 0.1, json!(false)));
        remember_limits(&rt, &id, &report(11, 2.5, Value::Null));
        assert!(load_limits(&rt, &id).using_extra);
        remember_limits(&rt, &id, &report(12, 0.2, json!(false)));
        assert!(!load_limits(&rt, &id).using_extra);
        // Only the extra usage changed: kept, too.
        remember_limits(&rt, &id, &event(EventKind::RateLimitUpdated, 13, json!({ "usingExtra": true })));
        assert!(load_limits(&rt, &id).using_extra);
    }

    #[test]
    fn an_account_is_asked_at_most_once_a_minute() {
        let reads = UsageReads::default();
        let (a, b) = (ProfileId::new("a"), ProfileId::new("b"));
        assert!(reads.take(&a, Timestamp(1_000)));
        assert!(!reads.take(&a, Timestamp(60_999)), "a minute has not passed");
        assert!(reads.take(&b, Timestamp(1_000)), "another account");
        assert!(reads.recent(&a, Timestamp(60_999)) && !reads.recent(&a, Timestamp(61_000)));
        assert!(reads.take(&a, Timestamp(61_000)));
        reads.release(&a);
        assert!(reads.take(&a, Timestamp(61_001)), "it did not answer");
    }

    /// Every live account with a record, in one read; a removed one is not in it.
    #[test]
    fn all_limits_are_the_live_accounts() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().to_path_buf() };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        for id in ["live0001", "none0002", "gone0003"] {
            let p = Profile {
                id: ProfileId::new(id),
                provider_id: ProviderId::new("claude"),
                label: id.into(),
                color: "#abc".into(),
                home_dir: None,
                env_allowlist: vec![],
                identity_pin: None,
                created_at: Timestamp(1),
            };
            rt.db().unwrap().upsert_profile(&p).unwrap();
        }
        let full = event(
            EventKind::Other("planUsageReported".into()),
            1,
            json!({ "windows": [{ "window": "five_hour", "utilization": 38 }] }),
        );
        remember_limits(&rt, &ProfileId::new("live0001"), &full);
        remember_limits(&rt, &ProfileId::new("gone0003"), &full);
        rt.store.setting_set("profile.state.gone0003", &json!({ "removedAt": 5 })).unwrap();
        let all = all_limits(&rt).unwrap();
        assert_eq!(all.keys().map(ProfileId::as_str).collect::<Vec<_>>(), ["live0001"]);
        assert_eq!(all[&ProfileId::new("live0001")].windows[0].used_percent, Some(38.0));
    }
}
