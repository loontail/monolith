//! The limit watch: says when an account's plan limit has
//! reset. It only informs (hard constraint 5): nothing is written to any CLI, no chat goes on by
//! itself, and no text names or offers another account.
//!
//! - **What blocks** ([`blocked_until`]), from the account's record (`profile.limits.<id>`, kept by
//!   sessions/usage.rs): the account's own windows together, until the last refusing one resets;
//!   a model's window on its own, unless the account is blocked longer anyway. Extra-usage windows
//!   (`overage*`) never count.
//! - **Armed** per account and kind, with the chat that met the limit last. A newer report that
//!   does not refuse disarms silently. At start it arms from the stored records, so a restart does
//!   not lose a reset; one that passed while the app was closed stays silent.
//! - **One check** at least every 30 seconds by the wall clock while something is armed, so a
//!   computer that slept is not missed. Due: with "A limit resets" on, Windows' notification, or,
//!   where Windows does not say it (the window is in front, its notifications are off), a notice of
//!   the UI's. That is decided once, here ([`reset_of`]); the event [`LimitReset`] comes always and
//!   carries it. Each reset is said once.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use monolith_adapter_claude::session::now;
use monolith_core::{ProfileId, SessionId, Timestamp};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_specta::Event as _;

use crate::notifications;
use crate::runtime::Runtime;
use crate::sessions::usage::{self, PlanLimits, PlanWindow};
use crate::settings::{SettingKey, flag};

/// The longest time between two checks while something is armed.
const CHECK_EVERY: Duration = Duration::from_secs(30);

/// Emitted (event name `limit-reset`) when a limit of an account has reset.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct LimitReset {
    pub profile_id: ProfileId,
    /// The account's label.
    pub label: String,
    /// The model whose own limit it was ("Opus"); `None` for the account's limit.
    pub window: Option<String>,
    /// The chat that met the limit last, when it is known and still there.
    pub session_id: Option<SessionId>,
    /// The UI says it: the switch is on, and Windows did not.
    pub notice: bool,
}

/// What a window limits.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum LimitKind {
    /// The account (five hours, a week, windows this build does not know).
    General,
    /// One model, by its name ("" when the CLI did not say which).
    Model(String),
}

impl LimitKind {
    /// Extra usage is not a limit of the plan.
    fn of(w: &PlanWindow) -> Option<LimitKind> {
        match w.window.as_str() {
            o if o.starts_with("overage") => None,
            // Other programs' use of the account: no chat waits for it.
            "seven_day_oauth_apps" => None,
            "seven_day_opus" => Some(LimitKind::Model("Opus".into())),
            "seven_day_sonnet" => Some(LimitKind::Model("Sonnet".into())),
            // The weekly bucket of the models extra usage covers: the CLI's own limit messages
            // call it the Fable limit (2.1.331).
            "seven_day_overage_included" => Some(LimitKind::Model("Fable".into())),
            "model_scoped" => Some(LimitKind::Model(w.label.clone().unwrap_or_default())),
            _ => Some(LimitKind::General),
        }
    }

    fn model(&self) -> Option<&str> {
        match self {
            LimitKind::Model(name) if !name.is_empty() => Some(name),
            LimitKind::Model(_) | LimitKind::General => None,
        }
    }
}

/// The window refuses requests: the CLI said so, or a plan-usage answer (which has no status)
/// says that all of it is used. The UI's `limitState` (lib/accounts/limits.ts) has the same table
/// of cases.
fn refuses(w: &PlanWindow) -> bool {
    match w.status.as_deref() {
        Some(status) => status == "rejected",
        None => w.used_percent.is_some_and(|used| used >= 100.0),
    }
}

/// Until when each kind is blocked at `now`. A refusing window whose reset is not known leaves its
/// kind out: there is no moment to wait for. One whose reset is past blocks no more.
pub(crate) fn blocked_until(limits: &PlanLimits, now: Timestamp) -> BTreeMap<LimitKind, Timestamp> {
    let mut until: BTreeMap<LimitKind, Option<Timestamp>> = BTreeMap::new();
    for w in limits.windows.iter().filter(|w| refuses(w)) {
        let Some(kind) = LimitKind::of(w) else { continue };
        // The account goes on with extra usage.
        if kind == LimitKind::General && limits.using_extra {
            continue;
        }
        if w.resets_at.is_some_and(|at| at <= now) {
            continue;
        }
        let entry = until.entry(kind).or_insert(w.resets_at);
        *entry = match (*entry, w.resets_at) {
            (Some(a), Some(b)) => Some(a.max(b)),
            _ => None,
        };
    }
    let general = until.get(&LimitKind::General).copied();
    until
        .into_iter()
        .filter_map(|(kind, at)| {
            let covered = match (&kind, general) {
                (LimitKind::Model(_), Some(Some(general))) => at.is_some_and(|at| general >= at),
                // The account is blocked for an unknown time.
                (LimitKind::Model(_), Some(None)) => true,
                _ => false,
            };
            at.filter(|_| !covered).map(|at| (kind, at))
        })
        .collect()
}

/// The last reset among the refusing windows of a kind, past ones included.
fn last_reset(limits: &PlanLimits, kind: &LimitKind) -> Option<Timestamp> {
    limits
        .windows
        .iter()
        .filter(|w| refuses(w) && LimitKind::of(w).as_ref() == Some(kind))
        .filter_map(|w| w.resets_at)
        .max()
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Armed {
    until: Timestamp,
    session: Option<SessionId>,
}

/// A limit that has reset.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Due {
    pub profile: ProfileId,
    pub kind: LimitKind,
    pub session: Option<SessionId>,
}

type Announce = Arc<dyn Fn(Due) + Send + Sync>;

#[derive(Default)]
struct Inner {
    armed: BTreeMap<(ProfileId, LimitKind), Armed>,
    /// What says that a limit has reset; `None` until the app runs.
    announce: Option<Announce>,
    /// The check runs.
    checking: bool,
}

/// What is armed, and the check over it.
#[derive(Default)]
pub struct LimitWatch {
    inner: Mutex<Inner>,
    record: Mutex<()>,
}

impl LimitWatch {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Held while an account's record is read, changed, handed over ([`LimitWatch::note`]) and
    /// written: chats report on threads of their own, and a report that does not see the one before
    /// would undo it, here and in the store.
    pub(crate) fn one_report(&self) -> MutexGuard<'_, ()> {
        self.record.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Arms from the stored records and starts to check.
    fn start(self: &Arc<Self>, records: &[(ProfileId, PlanLimits)], now: Timestamp, announce: Announce) {
        let mut inner = self.lock();
        for (profile, limits) in records {
            for (kind, until) in blocked_until(limits, now) {
                inner.armed.entry((profile.clone(), kind)).or_insert(Armed { until, session: None });
            }
        }
        inner.announce = Some(announce);
        self.ensure_checking(&mut inner);
    }

    /// The account's record changed: `fresh` is what `session` just reported (none: the user's
    /// "Check"), `limits` the record with it.
    pub(crate) fn note(
        self: &Arc<Self>,
        profile: &ProfileId,
        limits: &PlanLimits,
        fresh: &[PlanWindow],
        session: Option<&SessionId>,
        now: Timestamp,
    ) {
        let blocked = blocked_until(limits, now);
        let mut inner = self.lock();
        inner.armed.retain(|(p, kind), a| {
            p != profile
                || blocked.contains_key(kind)
                // Due and not said yet: a report about other windows does not swallow it.
                || (a.until <= now && last_reset(limits, kind) == Some(a.until))
        });
        for (kind, until) in blocked {
            let met = fresh.iter().any(|w| refuses(w) && LimitKind::of(w).as_ref() == Some(&kind));
            let armed = inner.armed.entry((profile.clone(), kind)).or_insert(Armed { until, session: None });
            armed.until = until;
            if met && let Some(session) = session {
                armed.session = Some(session.clone());
            }
        }
        self.ensure_checking(&mut inner);
    }

    /// How many limits of an account are armed.
    #[cfg(test)]
    pub(crate) fn armed_kinds(&self, profile: &ProfileId) -> usize {
        self.lock().armed.keys().filter(|(p, _)| p == profile).count()
    }

    /// Takes out what is due at `now`.
    fn take_due(&self, now: Timestamp) -> (Vec<Due>, Option<Announce>) {
        let mut inner = self.lock();
        let mut due = Vec::new();
        inner.armed.retain(|(profile, kind), armed| {
            let is_due = armed.until <= now;
            if is_due {
                due.push(Due { profile: profile.clone(), kind: kind.clone(), session: armed.session.clone() });
            }
            !is_due
        });
        if inner.armed.is_empty() {
            inner.checking = false;
        }
        (due, inner.announce.clone())
    }

    /// How long until the next look: until the first reset, at most [`CHECK_EVERY`].
    fn wait(&self, now: Timestamp) -> Duration {
        let first = self.lock().armed.values().map(|a| a.until.0.saturating_sub(now.0)).min();
        let ms = first.and_then(|ms| u64::try_from(ms).ok()).unwrap_or(0);
        Duration::from_millis(ms).clamp(Duration::from_millis(50), CHECK_EVERY)
    }

    /// Starts the check when something is armed and none runs.
    fn ensure_checking(self: &Arc<Self>, inner: &mut Inner) {
        if inner.checking || inner.armed.is_empty() || inner.announce.is_none() {
            return;
        }
        inner.checking = true;
        let watch = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(watch.wait(now())).await;
                let (due, announce) = watch.take_due(now());
                if let Some(announce) = announce
                    && !due.is_empty()
                {
                    // Store reads and Windows calls.
                    let said = tauri::async_runtime::spawn_blocking(move || due.into_iter().for_each(|d| announce(d)));
                    if let Err(e) = said.await {
                        tracing::error!(error = %e, "cannot say that a limit has reset");
                    }
                }
                if !watch.lock().checking {
                    break;
                }
            }
        });
    }
}

/// At start: arms from the stored records and announces from now on.
pub fn start(app: &AppHandle, rt: &Arc<Runtime>) {
    let (handle, runtime) = (app.clone(), Arc::clone(rt));
    let records: Vec<(ProfileId, PlanLimits)> = rt
        .store
        .list_profiles()
        .unwrap_or_default()
        .into_iter()
        .filter(|p| !crate::profiles::is_removed(rt, &p.id))
        .map(|p| {
            let limits = usage::load_limits(rt, &p.id);
            (p.id, limits)
        })
        .collect();
    rt.limits.start(&records, now(), Arc::new(move |due| announce(&handle, &runtime, due)));
}

/// Says that a limit has reset.
fn announce(app: &AppHandle, rt: &Runtime, due: Due) {
    let Some(event) = reset_of(rt, due, |reset| notifications::limit_reset(app, reset)) else { return };
    tracing::info!(
        profile = %event.profile_id,
        model = event.window.is_some(),
        notice = event.notice,
        "a limit has reset"
    );
    if let Err(e) = event.emit(app) {
        tracing::warn!(error = %e, "cannot send a limit reset");
    }
}

/// The event of a reset, once `windows` was asked to say it (only with the switch on; it answers
/// whether it did): the UI says what Windows did not, so it is said exactly once. `None` when the
/// account is gone.
fn reset_of(rt: &Runtime, due: Due, windows: impl FnOnce(&LimitReset) -> bool) -> Option<LimitReset> {
    let mut event = event_of(rt, due)?;
    event.notice = flag(&rt.store, SettingKey::NotificationsLimitResets) && !windows(&event);
    Some(event)
}

/// What a reset is; `None` when the account is gone. A chat that is gone is left out.
fn event_of(rt: &Runtime, due: Due) -> Option<LimitReset> {
    let db = rt.db().ok()?;
    let profile = db.get_profile(&due.profile).ok().flatten()?;
    if crate::profiles::is_removed(rt, &profile.id) {
        return None;
    }
    let session_id = due.session.filter(|id| db.get_session(id).ok().flatten().is_some());
    let window = due.kind.model().map(str::to_string);
    Some(LimitReset { profile_id: profile.id, label: profile.label, window, session_id, notice: false })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    const H: i64 = 3_600_000;
    const NOW: Timestamp = Timestamp(1_000 * H);

    fn at(hours: i64) -> Timestamp {
        Timestamp(NOW.0 + hours * H)
    }

    fn w(window: &str, status: Option<&str>, used: Option<f64>, resets: Option<i64>) -> PlanWindow {
        PlanWindow {
            window: window.into(),
            label: None,
            used_percent: used,
            status: status.map(str::to_string),
            resets_at: resets.map(at),
            observed_at: NOW,
        }
    }

    fn rejected(window: &str, hours: i64) -> PlanWindow {
        w(window, Some("rejected"), Some(100.0), Some(hours))
    }

    fn scoped(label: &str, hours: i64) -> PlanWindow {
        PlanWindow { label: Some(label.into()), ..rejected("model_scoped", hours) }
    }

    fn limits(windows: Vec<PlanWindow>) -> PlanLimits {
        PlanLimits { windows, ..PlanLimits::default() }
    }

    fn blocked(windows: Vec<PlanWindow>) -> Vec<(LimitKind, i64)> {
        blocked_until(&limits(windows), NOW).into_iter().map(|(k, t)| (k, (t.0 - NOW.0) / H)).collect()
    }

    fn model(name: &str) -> LimitKind {
        LimitKind::Model(name.into())
    }

    /// The account's windows count together; the cases the UI's `limitState` has too.
    #[test]
    fn the_account_is_blocked_until_its_last_refusing_window_resets() {
        use LimitKind::General;
        assert!(blocked(vec![]).is_empty());
        assert!(blocked(vec![w("five_hour", Some("allowed"), Some(42.0), Some(2))]).is_empty());
        assert!(blocked(vec![w("five_hour", Some("allowed_warning"), Some(99.6), Some(2))]).is_empty());
        assert_eq!(blocked(vec![rejected("five_hour", 2)]), [(General, 2)]);
        assert_eq!(blocked(vec![rejected("five_hour", 2), rejected("seven_day", 50)]), [(General, 50)]);
        // A window this build does not know is the account's.
        assert_eq!(blocked(vec![rejected("five_hour", 2), rejected("some_new_window", 9)]), [(General, 9)]);
        // Reset in the past: not any more. Without a time: no moment to wait for.
        assert!(blocked(vec![rejected("five_hour", -1)]).is_empty());
        assert!(blocked(vec![rejected("five_hour", 0)]).is_empty());
        assert_eq!(blocked(vec![rejected("five_hour", -1), rejected("seven_day", 3)]), [(General, 3)]);
        assert!(blocked(vec![w("seven_day", Some("rejected"), None, None)]).is_empty());
        assert!(blocked(vec![rejected("five_hour", 2), w("seven_day", Some("rejected"), None, None)]).is_empty());
        // Extra usage is not a limit of the plan.
        assert!(blocked(vec![rejected("overage", 5), rejected("overage_monthly", 9)]).is_empty());
        // "Check plan usage" answers without a status: all of it used means refused; a CLI that
        // says "allowed" over 100 % goes on with extra usage.
        assert_eq!(blocked(vec![w("five_hour", None, Some(100.0), Some(2))]), [(General, 2)]);
        assert!(blocked(vec![w("five_hour", None, Some(99.6), Some(2))]).is_empty());
        assert!(blocked(vec![w("five_hour", Some("allowed"), Some(104.0), Some(2))]).is_empty());
        // What other programs use of the account stops no chat.
        assert!(blocked(vec![rejected("seven_day_oauth_apps", 5)]).is_empty());
    }

    /// The CLI goes on with extra usage: the account is not blocked, a model's own limit stands.
    #[test]
    fn extra_usage_in_use_blocks_nothing_of_the_account() {
        let mut record = limits(vec![rejected("five_hour", 2), rejected("seven_day_opus", 30)]);
        assert_eq!(blocked_until(&record, NOW).len(), 2);
        record.using_extra = true;
        let left: Vec<LimitKind> = blocked_until(&record, NOW).into_keys().collect();
        assert_eq!(left, [model("Opus")]);
    }

    #[test]
    fn a_models_window_counts_on_its_own_unless_the_account_is_blocked_longer() {
        use LimitKind::General;
        assert_eq!(blocked(vec![rejected("seven_day_opus", 30)]), [(model("Opus"), 30)]);
        assert_eq!(
            blocked(vec![rejected("seven_day_opus", 30), rejected("seven_day_sonnet", 9), scoped("Fable", 4)]),
            [(model("Fable"), 4), (model("Opus"), 30), (model("Sonnet"), 9)]
        );
        // General over model.
        assert_eq!(blocked(vec![rejected("seven_day", 40), rejected("seven_day_opus", 30)]), [(General, 40)]);
        assert_eq!(blocked(vec![rejected("seven_day", 30), rejected("seven_day_opus", 30)]), [(General, 30)]);
        assert_eq!(
            blocked(vec![rejected("five_hour", 2), rejected("seven_day_opus", 30)]),
            [(General, 2), (model("Opus"), 30)]
        );
        assert!(blocked(vec![w("seven_day", Some("rejected"), None, None), rejected("seven_day_opus", 30)]).is_empty());
        // Two windows of the same model: the later one.
        assert_eq!(blocked(vec![scoped("Fable", 4), scoped("Fable", 6)]), [(model("Fable"), 6)]);
        // The stream's bucket of the models extra usage covers is that model's, not the account's.
        assert_eq!(blocked(vec![rejected("seven_day_overage_included", 7)]), [(model("Fable"), 7)]);
        assert_eq!(
            blocked(vec![rejected("seven_day_overage_included", 7), scoped("Fable", 4)]),
            [(model("Fable"), 7)]
        );
    }

    fn watch() -> Arc<LimitWatch> {
        Arc::new(LimitWatch::default())
    }

    fn p(id: &str) -> ProfileId {
        ProfileId::new(id)
    }

    fn s(id: &str) -> SessionId {
        SessionId::new(id)
    }

    /// What a chat reported, as sessions/usage.rs hands it over (the record is the report here).
    fn report(watch: &Arc<LimitWatch>, profile: &str, session: &str, now: Timestamp, windows: Vec<PlanWindow>) {
        let fresh = windows.clone();
        watch.note(&p(profile), &limits(windows), &fresh, Some(&s(session)), now);
    }

    fn due(watch: &LimitWatch, now: Timestamp) -> Vec<(String, LimitKind, Option<String>)> {
        let (due, _) = watch.take_due(now);
        due.into_iter()
            .map(|d| (d.profile.as_str().to_string(), d.kind, d.session.map(|s| s.as_str().to_string())))
            .collect()
    }

    #[test]
    fn a_reset_is_said_once_at_the_latest_reset_with_the_chat_that_met_it_last() {
        let watch = watch();
        report(&watch, "work1234", "s1", NOW, vec![rejected("five_hour", 2)]);
        report(&watch, "work1234", "s2", at(1), vec![rejected("five_hour", 2), rejected("seven_day", 5)]);
        // Another window's news keeps the chat that met the limit.
        let record = limits(vec![rejected("five_hour", 2), rejected("seven_day", 5)]);
        watch.note(&p("work1234"), &record, &[w("overage", Some("allowed"), None, None)], Some(&s("s3")), at(1));
        report(&watch, "home1234", "s4", at(1), vec![rejected("five_hour", 4)]);
        assert!(due(&watch, at(2)).is_empty(), "the five-hour reset is not the last one");
        assert_eq!(due(&watch, at(4)), [("home1234".into(), LimitKind::General, Some("s4".into()))]);
        assert_eq!(due(&watch, at(5)), [("work1234".into(), LimitKind::General, Some("s2".into()))]);
        assert!(due(&watch, at(6)).is_empty(), "once");
        // The record still names the past reset: nothing arms again.
        watch.note(&p("work1234"), &record, &[], Some(&s("s2")), at(6));
        assert!(due(&watch, at(9)).is_empty());
    }

    #[test]
    fn a_report_that_does_not_refuse_disarms_silently() {
        let watch = watch();
        report(&watch, "work1234", "s1", NOW, vec![rejected("five_hour", 2), rejected("seven_day_opus", 9)]);
        report(
            &watch,
            "work1234",
            "s1",
            at(1),
            vec![w("five_hour", Some("allowed"), Some(1.0), Some(6)), rejected("seven_day_opus", 9)],
        );
        assert!(due(&watch, at(3)).is_empty());
        assert_eq!(due(&watch, at(9)), [("work1234".into(), model("Opus"), Some("s1".into()))]);
        // After the reset too, when the check has not run yet: the user already goes on.
        report(&watch, "work1234", "s1", NOW, vec![rejected("five_hour", 2)]);
        report(&watch, "work1234", "s1", at(3), vec![w("five_hour", Some("allowed"), Some(1.0), Some(8))]);
        assert!(due(&watch, at(3)).is_empty());
    }

    #[test]
    fn a_due_reset_is_not_swallowed_by_a_report_about_other_windows() {
        let watch = watch();
        let armed = rejected("five_hour", 2);
        report(&watch, "work1234", "s1", NOW, vec![armed.clone()]);
        let other = w("seven_day", Some("allowed"), Some(3.0), Some(90));
        watch.note(
            &p("work1234"),
            &limits(vec![armed, other.clone()]),
            std::slice::from_ref(&other),
            Some(&s("s1")),
            Timestamp(at(2).0 + 10),
        );
        assert_eq!(due(&watch, at(3)), [("work1234".into(), LimitKind::General, Some("s1".into()))]);
    }

    #[test]
    fn a_general_block_that_grows_past_a_models_takes_its_place() {
        let watch = watch();
        report(&watch, "work1234", "s1", NOW, vec![rejected("seven_day_opus", 9)]);
        report(&watch, "work1234", "s1", at(1), vec![rejected("seven_day_opus", 9), rejected("seven_day", 12)]);
        assert!(due(&watch, at(9)).is_empty());
        assert_eq!(due(&watch, at(12)), [("work1234".into(), LimitKind::General, Some("s1".into()))]);
    }

    /// After a restart the stored records arm it; a reset that passed meanwhile stays silent.
    #[test]
    fn it_arms_from_the_stored_records() {
        let watch = watch();
        let records = [
            (p("work1234"), limits(vec![rejected("five_hour", 2)])),
            (p("home1234"), limits(vec![rejected("five_hour", -3)])),
            (p("spare123"), limits(vec![w("five_hour", Some("allowed"), Some(10.0), Some(2))])),
        ];
        {
            // `start` without the check's task.
            let mut inner = watch.lock();
            inner.checking = true;
        }
        watch.start(&records, NOW, Arc::new(|_| {}));
        assert_eq!(due(&watch, at(2)), [("work1234".into(), LimitKind::General, None)], "which chat is not known");
        assert!(due(&watch, at(4)).is_empty());
        assert!(!watch.lock().checking, "nothing armed: the check ends");
    }

    #[test]
    fn the_check_looks_at_the_first_reset_and_at_least_every_half_minute() {
        let watch = watch();
        assert_eq!(watch.wait(NOW), Duration::from_millis(50));
        report(&watch, "work1234", "s1", NOW, vec![rejected("five_hour", 2)]);
        assert_eq!(watch.wait(NOW), CHECK_EVERY);
        assert_eq!(watch.wait(Timestamp(at(2).0 - 1_500)), Duration::from_millis(1_500));
        assert_eq!(watch.wait(at(3)), Duration::from_millis(50), "overdue (the computer slept)");
    }

    /// The whole way with the real check: armed, due, announced once, and the check ends.
    #[test]
    fn the_check_announces_and_ends() {
        let watch = watch();
        let said = Arc::new(Mutex::new(Vec::new()));
        let (tx, rx) = std::sync::mpsc::channel();
        let into = Arc::clone(&said);
        watch.start(
            &[],
            now(),
            Arc::new(move |due| {
                into.lock().unwrap().push(due);
                tx.send(()).unwrap();
            }),
        );
        assert!(!watch.lock().checking, "nothing armed, no check");
        let until = Timestamp(now().0 + 300);
        let window = PlanWindow { resets_at: Some(until), ..rejected("five_hour", 0) };
        watch.note(
            &p("work1234"),
            &limits(vec![window.clone()]),
            std::slice::from_ref(&window),
            Some(&s("s1")),
            Timestamp(until.0 - 300),
        );
        rx.recv_timeout(Duration::from_secs(10)).unwrap();
        let wait = std::time::Instant::now();
        while watch.lock().checking && wait.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!watch.lock().checking);
        let said = said.lock().unwrap();
        assert_eq!(said.len(), 1);
        assert_eq!(said[0], Due { profile: p("work1234"), kind: LimitKind::General, session: Some(s("s1")) });
    }

    /// A runtime whose store knows one account.
    fn runtime_with(profile: &monolith_core::Profile) -> (tempfile::TempDir, Arc<Runtime>) {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        rt.db().unwrap().upsert_profile(profile).unwrap();
        (tmp, rt)
    }

    fn account() -> monolith_core::Profile {
        use monolith_core::*;
        Profile {
            id: ProfileId::new("work1234"),
            provider_id: ProviderId::new("claude"),
            label: "Claude Work".into(),
            color: "#fff".into(),
            home_dir: None,
            identity_pin: None,
            created_at: Timestamp(1),
        }
    }

    /// Windows' notification or the UI's notice, never both and never neither, whatever the window
    /// does meanwhile: one answer decides.
    #[test]
    fn a_reset_is_said_by_windows_or_by_the_ui() {
        let profile = account();
        let (_tmp, rt) = runtime_with(&profile);
        let due = || Due { profile: profile.id.clone(), kind: LimitKind::General, session: None };
        // Windows said it: the window was not in front.
        assert!(!reset_of(&rt, due(), |_| true).unwrap().notice);
        // It did not: the window is in front, or its notifications are off.
        assert!(reset_of(&rt, due(), |_| false).unwrap().notice);
        // The switch is off: neither, and the event still comes (the accounts read it).
        rt.store.setting_set("notifications.limitResets", &serde_json::json!(false)).unwrap();
        let event = reset_of(&rt, due(), |_| unreachable!("Windows is not asked")).unwrap();
        assert!(!event.notice);
        assert_eq!(serde_json::to_value(&event).unwrap()["notice"], false);
        let gone = Due { profile: p("nobody12"), kind: LimitKind::General, session: None };
        assert_eq!(reset_of(&rt, gone, |_| unreachable!("the account is gone")), None);
    }

    #[test]
    fn the_event_names_its_account_and_a_chat_that_is_still_there() {
        assert_eq!(LimitReset::NAME, "limit-reset");
        let profile = account();
        let (_tmp, rt) = runtime_with(&profile);
        let due = |kind: LimitKind| Due { profile: profile.id.clone(), kind, session: Some(s("gone")) };
        let event = event_of(&rt, due(LimitKind::General)).unwrap();
        assert_eq!((event.label.as_str(), event.window, event.session_id), ("Claude Work", None, None));
        let event = event_of(&rt, due(model("Opus"))).unwrap();
        assert_eq!(event.window.as_deref(), Some("Opus"));
        assert_eq!(event_of(&rt, due(model(""))).unwrap().window, None, "a model without a name");
        let gone = Due { profile: p("nobody12"), kind: LimitKind::General, session: None };
        assert_eq!(event_of(&rt, gone), None);
        let json = serde_json::to_value(&event).unwrap();
        assert_eq!(json["profileId"], "work1234");
        assert!(json["sessionId"].is_null());
    }
}
