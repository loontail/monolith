//! AI accounts: what is kept of an account besides its sign-in, the
//! account each project was used with last, and the events that tell the UI of changes.
//!
//! - **Account meta** per profile (`profile.meta.<id>`): the plan the CLI last named (the sign-in
//!   check, then each chat's `initialize`), mapped by the adapter to a plan and its kind. Nothing
//!   else of the CLI's account facts is kept (the e-mail and organization name a chat's
//!   `initialize` or `auth status` names are shown from memory only, profiles.rs), and nothing
//!   chooses an account by a plan.
//!   Beside it the sign the user chose for the account (its colour is the profile's own).
//! - **Its folder**: the user may open the account's own folder in the system's file manager
//!   ([`profile_open_folder`]); nothing of it is listed or read in the app.
//! - **Project memory** (`project.account.<project>`): the account the last chat started in a
//!   project ran under. Only a chat that started writes it ([`remember_project`], called by
//!   `session_start`); a limit, an error or a sign-in never does (hard constraint 5).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};

use monolith_adapter_claude::facts::FactsMemory;
use monolith_adapter_claude::{signin, stream};
use monolith_core::mark::{self, Sign, SignProblem};
use monolith_core::{AccountPlan, ProfileId, ProjectId, Timestamp};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::profiles::{ProfileView, get_profile, is_removed, view_of};
use crate::runtime::{CommandError, Runtime};

// ---------------------------------------------------------------------------------------
// What the UI is told
// ---------------------------------------------------------------------------------------

/// Emitted (event name `account-changed`) when an account was linked, renamed, checked, signed out
/// or removed, or its plan, expiry, e-mail or organization became known: the UI reads the
/// accounts again.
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

    /// The accounts' facts of this run changed (a chat's `initialize` or a sign-in check named
    /// an e-mail or an organization, a sign-out forgot them): the UI reads the accounts again.
    pub fn follow_facts(app: &AppHandle, facts: &FactsMemory) {
        use tauri_specta::Event as _;
        let app = app.clone();
        facts.on_change(Box::new(move |id: &ProfileId| {
            if let Err(e) = (AccountChanged { profile_id: id.clone() }).emit(&app) {
                tracing::warn!(error = %e, "cannot tell the window of an account");
            }
        }));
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
    /// The sign the user chose for the account (`monolith_core::mark::GLYPHS`); `None`: its letter.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glyph: Option<String>,
    /// The emoji the user chose instead (`monolith_core::mark::check_emoji`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emoji: Option<String>,
    /// One or two letters the user typed instead of its first letter.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub letters: Option<String>,
}

impl AccountMeta {
    /// A plan's word as it is kept; `None` for anything else.
    pub(crate) fn of_word(word: &str, at: Timestamp) -> Option<AccountMeta> {
        Some(AccountMeta { plan: Some(stream::plan(word)?), plan_at: Some(at), ..AccountMeta::default() })
    }

    /// What the account shows on its colour: what of it there is (still).
    pub(crate) fn sign(&self) -> Sign {
        Sign::stored(self.glyph.as_deref(), self.emoji.as_deref(), self.letters.as_deref())
    }

    /// Keeps a sign: its parts, each where there is one.
    fn set_sign(&mut self, sign: Sign) {
        self.glyph = sign.glyph.map(str::to_string);
        self.emoji = sign.emoji;
        self.letters = sign.letters;
    }

    /// Whether anything is kept: a meta without plan and sign is no row.
    fn is_empty(&self) -> bool {
        self.plan.is_none() && self.glyph.is_none() && self.emoji.is_none() && self.letters.is_none()
    }
}

pub(crate) fn load_meta(rt: &Runtime, id: &ProfileId) -> AccountMeta {
    rt.store.setting_get(&meta_key(id)).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn save_meta(rt: &Runtime, id: &ProfileId, meta: &AccountMeta) -> Result<(), CommandError> {
    if meta.is_empty() {
        rt.store.setting_delete(&meta_key(id))?;
        return Ok(());
    }
    let v = serde_json::to_value(meta).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(&meta_key(id), &v)?;
    Ok(())
}

/// One change of a meta after the other: a plan a chat names and a sign the user picks at the same
/// moment both stay.
static META_TURN: Mutex<()> = Mutex::new(());

fn meta_turn() -> MutexGuard<'static, ()> {
    META_TURN.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A plan the CLI named for `profile` (a chat's `accountPlan`, or a sign-in check): kept when it
/// differs from the one kept. The rest of the meta stays.
pub(crate) fn note_plan(rt: &Runtime, profile: &ProfileId, word: &str, at: Timestamp) {
    let Some(named) = AccountMeta::of_word(word, at) else { return };
    let _turn = meta_turn();
    let mut meta = load_meta(rt, profile);
    if meta.plan == named.plan {
        return;
    }
    meta.plan = named.plan;
    meta.plan_at = named.plan_at;
    match save_meta(rt, profile, &meta) {
        Ok(()) => rt.account_events.account(profile),
        Err(e) => tracing::warn!(error = %e.message, "cannot keep the account plan"),
    }
}

/// How an account looks: one of the palette's colours, and one of the signs, an emoji or letters.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountLook {
    /// One of the palette's colours (`monolith_core::mark::COLORS`), #rrggbb.
    pub color: String,
    /// One of `monolith_core::mark::GLYPHS`; `initial` is its letter, or its letters, or its emoji.
    pub glyph: String,
    /// An emoji of the set instead of the sign.
    #[serde(default)]
    pub emoji: Option<String>,
    /// One or two letters of its own, with `initial`.
    #[serde(default)]
    pub letters: Option<String>,
}

fn look_invalid(what: &str) -> CommandError {
    CommandError::new(crate::runtime::CommandErrorKind::InvalidValue, Some("lookInvalid"), what.to_string())
}

impl AccountLook {
    /// The look as it is kept: its colour as the palette has it, and its sign. `lookInvalid` for a
    /// colour or a sign there is not.
    pub(crate) fn checked(&self) -> Result<(&'static str, Sign), CommandError> {
        Ok((self.color()?, self.sign()?))
    }

    fn color(&self) -> Result<&'static str, CommandError> {
        mark::check_color(&self.color).ok_or_else(|| look_invalid("no colour of an account"))
    }

    fn sign(&self) -> Result<Sign, CommandError> {
        Sign::check(&self.glyph, self.emoji.as_deref(), self.letters.as_deref()).map_err(|problem| {
            look_invalid(match problem {
                SignProblem::Glyph => "no sign of an account",
                SignProblem::Emoji => "no emoji of the set",
                SignProblem::Letters => "the letters of an account are one or two letters or digits",
            })
        })
    }
}

/// The colours accounts get, in the order they are linked: the UI's `AVATAR_COLORS`
/// (lib/identity.ts), which only shows them. Any other of the palette is the user's choice.
pub(crate) const COLORS: [&str; 8] =
    ["#8457c9", "#2f6fd0", "#108178", "#677181", "#b03f8e", "#5a5fd0", "#4a7193", "#aa4c7b"];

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
/// its plan (an organization's chats stay an organization's) and its own "Chats may continue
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

/// How an account looks: one of the palette's colours (or the one it has) and one of the signs
/// (`initial`: its letter, or the letters given), or an emoji. Refused: `lookInvalid`,
/// `profileRemoved`.
#[tauri::command]
#[specta::specta]
pub async fn profile_set_look(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    look: AccountLook,
) -> Result<ProfileView, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || set_look(&rt, &profile_id, &look)).await.map_err(CommandError::join)?
}

fn set_look(rt: &Runtime, id: &ProfileId, look: &AccountLook) -> Result<ProfileView, CommandError> {
    let sign = look.sign()?;
    let mut profile = get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the account was removed"));
    }
    // The colour it has stays one, also where the list has it no more.
    if !profile.color.eq_ignore_ascii_case(&look.color) {
        profile.color = look.color()?.to_string();
        rt.db()?.upsert_profile(&profile)?;
    }
    {
        let _turn = meta_turn();
        let mut meta = load_meta(rt, id);
        meta.set_sign(sign);
        save_meta(rt, id, &meta)?;
    }
    rt.account_events.account(id);
    view_of(rt, id)
}

/// Opens the system's file manager on the account's own folder (its `CLAUDE_CONFIG_DIR`), on the
/// user's click in Settings. Only the user looks into it: nothing of it is listed or read here.
/// Refused: `noFolder` (the login of the user's own terminal has no folder of Monolith's),
/// `profileRemoved`.
#[tauri::command]
#[specta::specta]
pub async fn profile_open_folder(rt: State<'_, Arc<Runtime>>, profile_id: ProfileId) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        let dir = own_folder(&rt, &profile_id)?;
        crate::platform::open_folder(&dir).map_err(|e| {
            tracing::warn!(error = %e, "cannot open an account's folder");
            CommandError::new(
                crate::runtime::CommandErrorKind::Platform,
                Some("notShown"),
                "the folder could not be opened",
            )
        })
    })
    .await
    .map_err(CommandError::join)?
}

/// The account's own folder, while it is there to be opened.
fn own_folder(rt: &Runtime, id: &ProfileId) -> Result<std::path::PathBuf, CommandError> {
    let profile = get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the account was removed"));
    }
    profile.home_dir.ok_or_else(|| CommandError::refused("noFolder", "the account has no folder of its own"))
}

/// The meta of an account that is being linked: its plan, if the check named one, and its sign.
pub(crate) fn first_meta(plan: Option<AccountMeta>, sign: Sign) -> Option<AccountMeta> {
    let mut meta = plan.unwrap_or_default();
    meta.set_sign(sign);
    (!meta.is_empty()).then_some(meta)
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

    /// Only an account with a folder of its own, and not removed, has one to open.
    #[test]
    fn the_folder_is_the_accounts_own() {
        let (_tmp, rt) = runtime();
        profile(&rt, "ab12cd34", Some(r"C:\Users\<user>\profiles\ab12cd34\claude"));
        profile(&rt, "default", None);
        profile(&rt, "gone0001", Some(r"C:\Users\<user>\profiles\gone0001\claude"));
        remove(&rt, "gone0001");
        assert_eq!(
            own_folder(&rt, &ProfileId::new("ab12cd34")).unwrap(),
            std::path::PathBuf::from(r"C:\Users\<user>\profiles\ab12cd34\claude")
        );
        let code = |id: &str| own_folder(&rt, &ProfileId::new(id)).unwrap_err().code;
        assert_eq!(code("default").as_deref(), Some("noFolder"));
        assert_eq!(code("gone0001").as_deref(), Some("profileRemoved"));
        let kind = own_folder(&rt, &ProfileId::new("nobody00")).unwrap_err().kind;
        assert_eq!(kind, crate::runtime::CommandErrorKind::NotFound);
    }

    /// One plan per account, mapped once; the kind comes with the word.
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

    /// One rule for names, and no two accounts with the same one; a removed account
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
        let ui = include_str!("../../../../packages/design-system/src/base/identity.ts");
        let list = ui.split("AVATAR_COLORS").nth(1).and_then(|t| t.split("];").next()).unwrap();
        let listed: Vec<&str> = list.split('\'').filter(|t| t.starts_with('#')).collect();
        assert_eq!(listed, COLORS, "the design system's list");
    }

    #[test]
    fn the_signs_are_the_ones_the_ui_draws() {
        let ui = include_str!("../../../../packages/design-system/src/base/identity.ts");
        let groups =
            ui.split("export const GLYPH_GROUPS = [").nth(1).and_then(|t| t.split("] as const;").next()).unwrap();
        let mut listed = vec!["initial"];
        for group in groups.split("glyphs: [").skip(1) {
            let names = group.split(']').next().unwrap();
            listed.extend(names.split('\'').skip(1).step_by(2));
        }
        assert_eq!(listed, mark::GLYPHS);
    }

    #[test]
    fn the_palette_is_the_one_the_ui_draws() {
        let ui = include_str!("../../../../packages/design-system/src/base/identity.ts");
        let list = ui.split("export const IDENTITY_COLORS").nth(1).and_then(|t| t.split("];").next()).unwrap();
        let listed: Vec<&str> = list.split('\'').filter(|t| t.starts_with('#')).collect();
        assert_eq!(listed, mark::COLORS);
        // What new accounts take is of it.
        assert!(COLORS.iter().all(|c| mark::check_color(c) == Some(*c)));
    }

    /// The user's colour and sign: checked, kept beside the plan (which a chat may name meanwhile),
    /// and never for a removed account.
    #[test]
    fn an_account_takes_the_look_the_user_chose() {
        let (_tmp, rt) = runtime();
        let id = profile(&rt, "work1234", None).id;
        let look = |color: &str, glyph: &str| AccountLook {
            color: color.into(),
            glyph: glyph.into(),
            emoji: None,
            letters: None,
        };
        let code = |r: Result<ProfileView, CommandError>| r.unwrap_err().code.unwrap_or_default();
        assert_eq!(code(set_look(&rt, &id, &look("#123456", "star"))), "lookInvalid", "not a colour of the list");
        assert_eq!(code(set_look(&rt, &id, &look(COLORS[1], "Star"))), "lookInvalid");
        assert_eq!(code(set_look(&rt, &id, &look("red;x", "star"))), "lookInvalid");
        assert_eq!(view_of(&rt, &id).unwrap().glyph, "initial", "nothing of what was refused");
        // The colour it has is one, though the list has it no more.
        let kept = set_look(&rt, &id, &look("#5B8DEF", "moon")).unwrap();
        assert_eq!((kept.profile.color.as_str(), kept.glyph.as_str()), ("#5b8def", "moon"));

        note_plan(&rt, &id, "team", Timestamp(7));
        let view = set_look(&rt, &id, &look(&COLORS[5].to_uppercase(), "star")).unwrap();
        assert_eq!((view.profile.color.as_str(), view.glyph.as_str()), (COLORS[5], "star"));
        assert_eq!(view.plan.as_ref().map(|p| p.word.as_str()), Some("team"), "the plan stays");
        note_plan(&rt, &id, "max_20x", Timestamp(8));
        let view = view_of(&rt, &id).unwrap();
        assert_eq!((view.glyph.as_str(), view.plan.unwrap().word.as_str()), ("star", "max_20x"), "the sign stays");

        // The letter again: no sign is kept; a meta of nothing is no row.
        let other = profile(&rt, "home5678", None).id;
        assert_eq!(set_look(&rt, &other, &look(COLORS[2], "heart")).unwrap().glyph, "heart");
        assert_eq!(set_look(&rt, &other, &look(COLORS[2], "initial")).unwrap().glyph, "initial");
        assert_eq!(rt.store.setting_get(&meta_key(&other)).unwrap(), None);
        // What is no sign (any more) is the letter.
        rt.store.setting_set(&meta_key(&other), &serde_json::json!({ "glyph": "gone" })).unwrap();
        assert_eq!(view_of(&rt, &other).unwrap().glyph, "initial");

        remove(&rt, "home5678");
        assert_eq!(code(set_look(&rt, &other, &look(COLORS[0], "star"))), "profileRemoved");
        assert_eq!(code(set_look(&rt, &ProfileId::new("none0000"), &look(COLORS[0], "star"))), "");
    }

    /// An emoji or letters of its own instead of the sign, in any colour of the palette; each kept,
    /// read back, and refused when it is none.
    #[test]
    fn an_account_takes_an_emoji_or_letters() {
        let (_tmp, rt) = runtime();
        let id = profile(&rt, "work1234", None).id;
        let look = |glyph: &str, emoji: Option<&str>, letters: Option<&str>| AccountLook {
            color: "#C7454F".into(),
            glyph: glyph.into(),
            emoji: emoji.map(Into::into),
            letters: letters.map(Into::into),
        };
        let view = set_look(&rt, &id, &look("rocket", Some("waving_hand-dark"), None)).unwrap();
        assert_eq!(view.profile.color, "#c7454f", "a colour of the palette no new account takes");
        assert_eq!(
            (view.glyph.as_str(), view.emoji.as_deref(), view.letters.as_deref()),
            ("initial", Some("waving_hand-dark"), None)
        );
        assert_eq!(
            rt.store.setting_get(&meta_key(&id)).unwrap(),
            Some(serde_json::json!({ "plan": null, "planAt": null, "emoji": "waving_hand-dark" }))
        );
        let view = set_look(&rt, &id, &look("initial", None, Some("cp"))).unwrap();
        assert_eq!((view.emoji, view.letters.as_deref()), (None, Some("CP")));
        let code = |r: Result<ProfileView, CommandError>| r.unwrap_err().code.unwrap_or_default();
        assert_eq!(code(set_look(&rt, &id, &look("initial", Some("logo"), None))), "lookInvalid");
        assert_eq!(code(set_look(&rt, &id, &look("initial", None, Some("abc")))), "lookInvalid");
        assert_eq!(view_of(&rt, &id).unwrap().letters.as_deref(), Some("CP"), "nothing of what was refused");
        // The wire: what an older window sends, without either.
        let older: AccountLook =
            serde_json::from_value(serde_json::json!({ "color": COLORS[0], "glyph": "moon" })).unwrap();
        assert_eq!((older.emoji, older.letters), (None, None));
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
