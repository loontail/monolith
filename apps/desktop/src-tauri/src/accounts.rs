//! AI accounts (docs/design/accounts.md): what is kept of an account besides its sign-in, the
//! account each project was used with last, and the events that tell the UI of changes.
//!
//! - **Account meta** per profile (`profile.meta.<id>`): the plan the CLI last named (the sign-in
//!   check, then each chat's `initialize`), mapped by the adapter to a plan and its kind. Nothing
//!   else of the CLI's account facts reaches Monolith, and nothing chooses an account by a plan.
//! - **Project memory** (`project.account.<project>`): the account the last chat started in a
//!   project ran under. Only a chat that started writes it ([`remember_project`], called by
//!   `session_start`); a limit, an error or a sign-in never does (hard constraint 5).

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

use monolith_adapter_claude::{signin, stream};
use monolith_core::{AccountPlan, ProfileId, ProjectId, Timestamp};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::profiles::{ProfileView, get_profile, is_removed, view_of};
use crate::runtime::{CommandError, Runtime};

// ---------------------------------------------------------------------------------------
// What the UI is told
// ---------------------------------------------------------------------------------------

/// Emitted (event name `account-changed`) when an account was linked, renamed, checked, signed out
/// or removed, or its plan or expiry became known: the UI reads the accounts again.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct AccountChanged {
    pub profile_id: ProfileId,
}

/// Emitted (event name `limits-changed`) when an account's record of its plan windows changed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct LimitsChanged {
    pub profile_id: ProfileId,
}

type Tell<T> = Box<dyn Fn(T) + Send + Sync>;

/// The way of both events to the UI; before the app runs (and in tests) nobody is told.
#[derive(Default)]
pub struct AccountEvents {
    account: OnceLock<Tell<AccountChanged>>,
    limits: OnceLock<Tell<LimitsChanged>>,
}

impl AccountEvents {
    pub fn connect(&self, app: &AppHandle) {
        fn tell<T: tauri_specta::Event + Serialize + Clone>(app: &AppHandle) -> Tell<T> {
            let app = app.clone();
            Box::new(move |event: T| {
                if let Err(e) = event.emit(&app) {
                    tracing::warn!(error = %e, "cannot tell the window of an account");
                }
            })
        }
        let _ = self.account.set(tell(app));
        let _ = self.limits.set(tell(app));
    }

    pub(crate) fn account(&self, id: &ProfileId) {
        if let Some(tell) = self.account.get() {
            tell(AccountChanged { profile_id: id.clone() });
        }
    }

    pub(crate) fn limits(&self, id: &ProfileId) {
        if let Some(tell) = self.limits.get() {
            tell(LimitsChanged { profile_id: id.clone() });
        }
    }
}

// ---------------------------------------------------------------------------------------
// Account meta
// ---------------------------------------------------------------------------------------

pub(crate) fn meta_key(id: &ProfileId) -> String {
    format!("profile.meta.{id}")
}

/// What Monolith knows about an account besides its sign-in. No e-mail, no organization
/// name, no usage.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct AccountMeta {
    /// The plan the CLI last named; `None` before it named one.
    pub plan: Option<AccountPlan>,
    /// When it did.
    pub plan_at: Option<Timestamp>,
}

impl AccountMeta {
    /// A plan's word as it is kept; `None` for anything else.
    pub(crate) fn of_word(word: &str, at: Timestamp) -> Option<AccountMeta> {
        Some(AccountMeta { plan: Some(stream::plan(word)?), plan_at: Some(at) })
    }
}

pub(crate) fn load_meta(rt: &Runtime, id: &ProfileId) -> AccountMeta {
    rt.store.setting_get(&meta_key(id)).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

/// A plan the CLI named for `profile` (a chat's `accountPlan`, or a sign-in check): kept when it
/// differs from the one kept.
pub(crate) fn note_plan(rt: &Runtime, profile: &ProfileId, word: &str, at: Timestamp) {
    let Some(meta) = AccountMeta::of_word(word, at) else { return };
    if load_meta(rt, profile).plan == meta.plan {
        return;
    }
    let saved = serde_json::to_value(&meta)
        .map_err(|e| e.to_string())
        .and_then(|v| rt.store.setting_set(&meta_key(profile), &v).map_err(|e| e.to_string()));
    match saved {
        Ok(()) => rt.account_events.account(profile),
        Err(e) => tracing::warn!(error = %e, "cannot keep the account plan"),
    }
}

/// The colours accounts get, in the order they are linked: the UI's `AVATAR_COLORS`
/// (lib/identity.ts), which only shows them.
pub(crate) const COLORS: [&str; 8] =
    ["#8457c9", "#2f6fd0", "#108178", "#3d4450", "#b03f8e", "#5a5fd0", "#4a7193", "#9c3f6f"];

/// The colour of the next account: the first none of `used` has, else they start over.
pub(crate) fn next_color(used: &[String]) -> &'static str {
    let free = COLORS.iter().find(|c| !used.iter().any(|u| u.eq_ignore_ascii_case(c)));
    free.copied().unwrap_or(COLORS[used.len() % COLORS.len()])
}

/// A name for an account as it is kept, or why it cannot be one: `labelInvalid`, or `labelTaken`
/// when another account that was not removed (or the one being linked) has it, whatever the case.
pub(crate) fn free_label(rt: &Runtime, label: &str, own: Option<&ProfileId>) -> Result<String, CommandError> {
    let label = signin::check_label(label).map_err(|e| {
        CommandError::new(crate::runtime::CommandErrorKind::InvalidValue, Some("labelInvalid"), e.to_string())
    })?;
    if label_taken(rt, &label, own)? {
        return Err(CommandError::refused("labelTaken", "another account has this name"));
    }
    Ok(label)
}

/// Whether an account that was not removed, or the one being linked, has this name.
pub(crate) fn label_taken(rt: &Runtime, label: &str, own: Option<&ProfileId>) -> Result<bool, CommandError> {
    let name = label.to_lowercase();
    let mut live = rt.db()?.list_profiles()?;
    live.retain(|p| !is_removed(rt, &p.id));
    live.extend(rt.links.pending());
    Ok(live.iter().any(|p| Some(&p.id) != own && p.label.trim().to_lowercase() == name))
}

/// The name, or the first of "<name> 2", "<name> 3", … nobody has.
pub(crate) fn numbered_label(rt: &Runtime, label: &str, own: &ProfileId) -> Result<String, CommandError> {
    let mut candidate = label.to_string();
    for n in 2.. {
        if !label_taken(rt, &candidate, Some(own))? {
            break;
        }
        // Still a name of the allowed length.
        let short: String = label.chars().take(signin::MAX_LABEL_CHARS - 4).collect();
        candidate = format!("{} {n}", short.trim_end());
    }
    Ok(candidate)
}

// ---------------------------------------------------------------------------------------
// The account a project was used with last
// ---------------------------------------------------------------------------------------

fn project_key(id: &ProjectId) -> String {
    format!("project.account.{id}")
}

/// A chat of `profile` started in `project` (`session_start`, after its launch).
pub(crate) fn remember_project(rt: &Runtime, project: &ProjectId, profile: &ProfileId) {
    if let Err(e) = rt.store.setting_set(&project_key(project), &serde_json::json!(profile)) {
        tracing::warn!(error = %e, "cannot keep the project's account");
    }
}

fn memory(rt: &Runtime) -> Result<HashMap<ProjectId, ProfileId>, CommandError> {
    let mut out = HashMap::new();
    for project in rt.store.list_projects()? {
        let kept = rt.store.setting_get(&project_key(&project.id))?;
        if let Some(profile) = kept.and_then(|v| serde_json::from_value::<ProfileId>(v).ok()) {
            out.insert(project.id, profile);
        }
    }
    Ok(out)
}

/// What is kept of a removed account besides its row and its state goes with it. `readable`: its
/// chats stay readable, so its row stays, and with it what decides where those chats may go on:
/// its plan (an organization's chats stay an organization's, A5) and its own "Chats may continue
/// in" switches. No chat can continue in it any more.
pub(crate) fn forget_account(rt: &Runtime, id: &ProfileId, readable: bool) -> Result<(), CommandError> {
    for (project, profile) in memory(rt)? {
        if &profile == id {
            rt.store.setting_delete(&project_key(&project))?;
        }
    }
    if !readable {
        rt.store.setting_delete(&meta_key(id))?;
    }
    crate::sessions::continue_in::forget_rules(rt, id, !readable)?;
    crate::sessions::forget_account(rt, id)
}

// ---------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------

/// The account the last chat of each project started under (a read; a project without one is not
/// in it). A removed account stays until its projects are used again; the UI skips it.
#[tauri::command]
#[specta::specta]
pub async fn project_accounts(rt: State<'_, Arc<Runtime>>) -> Result<HashMap<ProjectId, ProfileId>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || memory(&rt)).await.map_err(CommandError::join)?
}

/// Renames an account. Refused: `labelInvalid`, `labelTaken`.
#[tauri::command]
#[specta::specta]
pub async fn profile_rename(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    label: String,
) -> Result<ProfileView, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || rename(&rt, &profile_id, &label)).await.map_err(CommandError::join)?
}

fn rename(rt: &Runtime, id: &ProfileId, label: &str) -> Result<ProfileView, CommandError> {
    let mut profile = get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the account was removed"));
    }
    profile.label = free_label(rt, label, Some(id))?;
    rt.db()?.upsert_profile(&profile)?;
    rt.account_events.account(id);
    view_of(rt, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::{Paths, PlanKind, Profile, Project, ProviderId};

    fn runtime() -> (tempfile::TempDir, Arc<Runtime>) {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        (tmp, rt)
    }

    fn profile(rt: &Runtime, id: &str, home: Option<&str>) -> Profile {
        let p = Profile {
            id: ProfileId::new(id),
            provider_id: ProviderId::new("claude"),
            label: id.to_string(),
            color: "#5b8def".into(),
            home_dir: home.map(std::path::PathBuf::from),
            env_allowlist: vec![],
            identity_pin: None,
            created_at: Timestamp(1),
        };
        rt.db().unwrap().upsert_profile(&p).unwrap();
        p
    }

    fn project(rt: &Runtime, id: &str) -> Project {
        let p = Project { id: ProjectId::new(id), name: id.into(), path: format!(r"C:\src\{id}").into(), repo: None };
        rt.db().unwrap().upsert_project(&p).unwrap();
        p
    }

    fn remove(rt: &Runtime, id: &str) {
        let key = format!("profile.state.{id}");
        rt.store.setting_set(&key, &serde_json::json!({ "removedAt": 5 })).unwrap();
    }

    /// 6.3: one plan per account, mapped once; the kind comes with the word.
    #[test]
    fn the_plan_is_kept_with_its_kind() {
        let (_tmp, rt) = runtime();
        let id = profile(&rt, "work1234", None).id;
        assert_eq!(load_meta(&rt, &id), AccountMeta::default());
        note_plan(&rt, &id, "team", Timestamp(7));
        note_plan(&rt, &id, "Team <b>", Timestamp(8));
        note_plan(&rt, &id, "someone@example.invalid", Timestamp(9));
        let meta = load_meta(&rt, &id);
        let plan = meta.plan.unwrap();
        assert_eq!((plan.word.as_str(), plan.label.as_str(), plan.kind), ("team", "Team", PlanKind::Organization));
        assert_eq!(meta.plan_at, Some(Timestamp(7)));
        note_plan(&rt, &id, "max_20x", Timestamp(10));
        let view = view_of(&rt, &id).unwrap();
        assert_eq!(
            serde_json::to_value(&view.plan).unwrap(),
            serde_json::json!({ "word": "max_20x", "label": "Max 20x", "kind": "personal" })
        );
        // What cannot be read is no plan.
        rt.store.setting_set(&meta_key(&id), &serde_json::json!({ "plan": "team" })).unwrap();
        assert_eq!(load_meta(&rt, &id), AccountMeta::default());
    }

    /// S2, S17: one rule for names, and no two accounts with the same one; a removed account (S4)
    /// and the account itself do not count.
    #[test]
    fn a_name_is_free_or_taken_whatever_its_case() {
        let (_tmp, rt) = runtime();
        let work = profile(&rt, "work1234", None).id;
        profile(&rt, "home5678", None);
        profile(&rt, "gone0000", None);
        remove(&rt, "gone0000");
        let code = |r: Result<String, CommandError>| r.unwrap_err().code.unwrap_or_default();
        assert_eq!(code(free_label(&rt, " HOME5678 ", None)), "labelTaken");
        assert_eq!(code(free_label(&rt, "  ", None)), "labelInvalid");
        assert_eq!(code(free_label(&rt, &"x".repeat(41), None)), "labelInvalid");
        assert_eq!(free_label(&rt, "gone0000", None).unwrap(), "gone0000");
        assert_eq!(free_label(&rt, "Work1234", Some(&work)).unwrap(), "Work1234");
        assert_eq!(rename(&rt, &work, "  Claude Work ").unwrap().profile.label, "Claude Work");
        assert_eq!(rename(&rt, &work, "home5678").unwrap_err().code.as_deref(), Some("labelTaken"));
        assert_eq!(rename(&rt, &ProfileId::new("gone0000"), "x").unwrap_err().code.as_deref(), Some("profileRemoved"));
        assert_eq!(numbered_label(&rt, "Claude Work", &ProfileId::new("new")).unwrap(), "Claude Work 2");
        assert_eq!(numbered_label(&rt, "Claude Work", &work).unwrap(), "Claude Work");
    }

    #[test]
    fn colours_are_given_in_order_and_start_over() {
        assert_eq!(next_color(&[]), "#8457c9");
        assert_eq!(next_color(&["#8457C9".into()]), "#2f6fd0");
        assert_eq!(next_color(&["#2f6fd0".into(), "#123456".into()]), "#8457c9");
        let all: Vec<String> = COLORS.iter().map(|c| c.to_string()).collect();
        assert_eq!(next_color(&all), COLORS[0]);
        let ui = include_str!("../../src/lib/identity.ts");
        let list = ui.split("AVATAR_COLORS").nth(1).and_then(|t| t.split("];").next()).unwrap();
        let listed: Vec<&str> = list.split('\'').filter(|t| t.starts_with('#')).collect();
        assert_eq!(listed, COLORS, "the design system's list");
    }

    /// The memory of a project follows the chats that started, and goes with the project or the
    /// account.
    #[test]
    fn a_project_remembers_the_account_it_was_used_with() {
        let (_tmp, rt) = runtime();
        let (work, home) = (profile(&rt, "work1234", None).id, profile(&rt, "home5678", None).id);
        let (p1, p2) = (project(&rt, "p1").id, project(&rt, "p2").id);
        assert!(memory(&rt).unwrap().is_empty());
        remember_project(&rt, &p1, &work);
        remember_project(&rt, &p2, &home);
        remember_project(&rt, &p1, &home);
        remember_project(&rt, &p1, &work);
        assert_eq!(memory(&rt).unwrap(), HashMap::from([(p1.clone(), work.clone()), (p2.clone(), home.clone())]));
        rt.store.setting_set(&project_key(&p2), &serde_json::json!({ "odd": 1 })).unwrap();
        assert_eq!(memory(&rt).unwrap(), HashMap::from([(p1.clone(), work.clone())]), "an unreadable value is none");
        forget_account(&rt, &work, false).unwrap();
        assert!(memory(&rt).unwrap().is_empty());
    }
}
