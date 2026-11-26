//! Settings, Permissions (docs/design/permissions.md; ADR 0032): the permission rules of an account,
//! read from the settings files, and the removal of one.
//!
//! - `permission_rules_list` reads files only: it needs no chat, no CLI and no sign-in.
//! - `permission_rule_remove` takes one rule out of the file it stands in, on the user's click;
//!   `permission_rule_restore` is the page's Undo. Nothing else in Monolith writes a rule: the CLI
//!   saves those of a permission card itself. A page cannot add a rule: an Undo names a removal of
//!   this run, which is kept here with the rule's own text ([`RuleUndos`]), in memory only.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard};

use monolith_adapter_claude::rules::{self, ProjectFolder};
use monolith_adapter_claude::settings_edit::{Applied, SettingsError, SettingsOp};
use monolith_adapter_claude::structured::UserAction;
use monolith_core::{ProfileId, RuleBehavior, RuleRef, RulesView, SettingsPlace};
use serde::Serialize;
use tauri::{AppHandle, State};

use crate::library::account;
use crate::runtime::{CommandError, Runtime};
use crate::settings_files::{self, Known, ToolsChanged, refused};

/// The removals that can be taken back; the oldest goes when there are more.
const MAX_UNDOS: usize = 500;

/// A list's turn: no other change of it runs while this is held.
type Turn = tokio::sync::OwnedMutexGuard<()>;

/// The list of one file. The account's file is the account's own.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct ListKey {
    profile: Option<ProfileId>,
    place: SettingsPlace,
    list: RuleBehavior,
}

impl ListKey {
    fn new(profile: &ProfileId, place: &SettingsPlace, list: RuleBehavior) -> ListKey {
        let own = *place == SettingsPlace::User;
        ListKey { profile: own.then(|| profile.clone()), place: place.clone(), list }
    }
}

/// A rule's place in its list: it stands there, or it was taken out (the removal's number).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Slot {
    Here,
    Gone(u64),
}

struct Removal {
    number: u64,
    profile: ProfileId,
    key: ListKey,
    /// The inverse, with its place at the time.
    undo: SettingsOp,
}

#[derive(Default)]
struct Removals {
    last: u64,
    held: VecDeque<Removal>,
    /// Each list as it was when this run first took something out of it, so that a rule comes back
    /// between its neighbours whatever was taken out or put back meanwhile.
    lists: HashMap<ListKey, Vec<Slot>>,
}

/// The slot of the rule that stands at `index`.
fn slot_of(slots: &mut Vec<Slot>, index: usize) -> usize {
    let (mut at, mut before) = (0, 0);
    loop {
        if at == slots.len() {
            slots.push(Slot::Here);
        }
        if slots[at] == Slot::Here {
            if before == index {
                return at;
            }
            before += 1;
        }
        at += 1;
    }
}

/// The removals of this run.
#[derive(Default)]
pub struct RuleUndos {
    inner: Mutex<Removals>,
    /// One change of a list at a time: a removal is kept, and an Undo finds its place, with the list
    /// as the change before it left it.
    turns: Mutex<HashMap<ListKey, Arc<tokio::sync::Mutex<()>>>>,
}

impl RuleUndos {
    fn lock(&self) -> MutexGuard<'_, Removals> {
        self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Waits until no other change of the list runs; the list is this one's until the guard goes.
    async fn turn(&self, key: &ListKey) -> Turn {
        let turn = {
            let mut turns = self.turns.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            Arc::clone(turns.entry(key.clone()).or_default())
        };
        turn.lock_owned().await
    }

    /// The turn of a removal from the list of `place`.
    async fn removal_turn(&self, profile: &ProfileId, place: &SettingsPlace, list: RuleBehavior) -> Turn {
        self.turn(&ListKey::new(profile, place, list)).await
    }

    /// The turn of an Undo, then its file and the operation that puts the rule back at the place it
    /// has now; `notFound` for a removal that is not known (any more).
    async fn undo_turn(
        &self,
        profile: &ProfileId,
        name: &str,
    ) -> Result<(Turn, SettingsPlace, SettingsOp), CommandError> {
        let unknown = || refused(SettingsError::NotFound);
        let turn = self.turn(&self.list_of(profile, name).ok_or_else(unknown)?).await;
        let (place, op) = self.find(profile, name).ok_or_else(unknown)?;
        Ok((turn, place, op))
    }

    /// The list a removal of the account was taken out of.
    fn list_of(&self, profile: &ProfileId, name: &str) -> Option<ListKey> {
        let number: u64 = name.strip_prefix("rule-")?.parse().ok()?;
        let all = self.lock();
        all.held.iter().find(|r| r.number == number && r.profile == *profile).map(|r| r.key.clone())
    }

    /// What a removal did, kept so that it can be taken back.
    fn removed(
        &self,
        profile: &ProfileId,
        place: &SettingsPlace,
        index: usize,
        done: Applied,
    ) -> Result<RuleRemoved, CommandError> {
        let undo = done.undo.and_then(|undo| self.keep(profile, place, index, undo));
        Ok(RuleRemoved { etag: done.etag, undo: undo.ok_or_else(|| refused(SettingsError::Verify))? })
    }

    /// What an Undo did; it cannot be taken back twice.
    fn restored(&self, name: &str, done: Applied) -> RuleRestored {
        self.done(name);
        let index = match done.undo {
            Some(SettingsOp::RemoveRule { index, .. }) => u32::try_from(index).unwrap_or(u32::MAX),
            _ => 0,
        };
        RuleRestored { before: done.was, etag: done.etag, index }
    }

    /// Keeps the removal of the rule that stood at `index`; its name.
    fn keep(&self, profile: &ProfileId, place: &SettingsPlace, index: usize, undo: SettingsOp) -> Option<String> {
        let SettingsOp::InsertRule { list, .. } = &undo else { return None };
        let key = ListKey::new(profile, place, *list);
        let mut all = self.lock();
        all.last += 1;
        let number = all.last;
        let slots = all.lists.entry(key.clone()).or_default();
        let at = slot_of(slots, index);
        slots[at] = Slot::Gone(number);
        all.held.push_back(Removal { number, profile: profile.clone(), key, undo });
        if all.held.len() > MAX_UNDOS
            && let Some(old) = all.held.pop_front()
            && let Some(slots) = all.lists.get_mut(&old.key)
        {
            slots.retain(|s| *s != Slot::Gone(old.number));
        }
        Some(format!("rule-{number}"))
    }

    /// The operation that takes a removal of the account back: the file, and what goes into it
    /// where.
    fn find(&self, profile: &ProfileId, name: &str) -> Option<(SettingsPlace, SettingsOp)> {
        let number: u64 = name.strip_prefix("rule-")?.parse().ok()?;
        let all = self.lock();
        let removal = all.held.iter().find(|r| r.number == number && r.profile == *profile)?;
        let slots = all.lists.get(&removal.key)?;
        let before = slots.iter().take_while(|s| **s != Slot::Gone(number)).filter(|s| **s == Slot::Here).count();
        let mut undo = removal.undo.clone();
        if let SettingsOp::InsertRule { index, .. } = &mut undo {
            *index = before;
        }
        Some((removal.key.place.clone(), undo))
    }

    /// It was taken back.
    fn done(&self, name: &str) {
        let Some(number) = name.strip_prefix("rule-").and_then(|n| n.parse::<u64>().ok()) else { return };
        let mut all = self.lock();
        let Some(at) = all.held.iter().position(|r| r.number == number) else { return };
        if let Some(removal) = all.held.remove(at)
            && let Some(slots) = all.lists.get_mut(&removal.key)
            && let Some(slot) = slots.iter_mut().find(|s| **s == Slot::Gone(number))
        {
            *slot = Slot::Here;
        }
    }
}

/// The rules of the account's settings file, of every project's two and of the organization, and the
/// files that cannot be read. Reads files only.
#[tauri::command]
#[specta::specta]
pub async fn permission_rules_list(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
) -> Result<RulesView, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || list(&rt, &profile_id)).await.map_err(CommandError::join)?
}

fn list(rt: &Runtime, profile_id: &ProfileId) -> Result<RulesView, CommandError> {
    let profile = account(rt, profile_id)?;
    let projects: Vec<ProjectFolder> =
        rt.db()?.list_projects()?.into_iter().map(|p| ProjectFolder { id: p.id, name: p.name, path: p.path }).collect();
    let config_dir = rt.adapter.account_config_dir(&profile);
    Ok(rules::list(config_dir.as_deref(), &projects, &rt.adapter.config().policy))
}

/// What a removal did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RuleRemoved {
    /// What the file is now.
    pub etag: String,
    /// The removal's name, for `permission_rule_restore`.
    pub undo: String,
}

/// Takes one rule out of the file it stands in, on the user's click: that list entry and nothing
/// else. Refused: `settingsChanged` (the file is not what the page saw; nothing is written),
/// `managed`, `ownSetup` (the user's own setup, until they confirmed), and what keeps a file from
/// being read or written (`settingsInvalid`, `settingsReadOnly`, `settingsLink`, `settingsBusy`, …).
#[tauri::command]
#[specta::specta]
pub async fn permission_rule_remove(
    rt: State<'_, Arc<Runtime>>,
    app: AppHandle,
    profile_id: ProfileId,
    rule: RuleRef,
    own_setup_confirmed: bool,
) -> Result<RuleRemoved, CommandError> {
    let by = UserAction::clicked("permission_rule_remove");
    let index = rule.index as usize;
    let _turn = rt.rule_undos.removal_turn(&profile_id, &rule.file, rule.list).await;
    let op = SettingsOp::RemoveRule { list: rule.list, index, raw: rule.raw };
    let known = Known::Etag(&rule.etag);
    let done = settings_files::edit(&rt, &by, &profile_id, &rule.file, known, op, own_setup_confirmed).await?;
    ToolsChanged::send(&app, &profile_id, &rule.file);
    rt.rule_undos.removed(&profile_id, &rule.file, index, done)
}

/// What an Undo did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RuleRestored {
    /// What the file was: not what the page knows, when something else changed it meanwhile.
    pub before: String,
    /// What the file is now.
    pub etag: String,
    /// The rule's place in its list.
    pub index: u32,
}

/// The page's Undo: puts a rule back that was removed in this run, between its old neighbours,
/// whatever else changed in the file. Refused like a removal, and `notFound` for a removal that is
/// not known (any more).
#[tauri::command]
#[specta::specta]
pub async fn permission_rule_restore(
    rt: State<'_, Arc<Runtime>>,
    app: AppHandle,
    profile_id: ProfileId,
    undo: String,
    own_setup_confirmed: bool,
) -> Result<RuleRestored, CommandError> {
    let by = UserAction::clicked("permission_rule_restore");
    let (_turn, place, op) = rt.rule_undos.undo_turn(&profile_id, &undo).await?;
    let done = settings_files::edit(&rt, &by, &profile_id, &place, Known::Now, op, own_setup_confirmed).await?;
    ToolsChanged::send(&app, &profile_id, &place);
    Ok(rt.rule_undos.restored(&undo, done))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings_files::tests::{Setup, setup};

    include!("ipc/acl_commands.rs");

    /// A rule is removed and put back by the Settings page alone: the app commands that name
    /// permissions or rules are the mode change, this page's three and the accounts' folder rules,
    /// which pick an account.
    #[test]
    fn only_the_settings_page_removes_rules() {
        let named: Vec<&str> =
            APP_COMMANDS.iter().copied().filter(|c| c.contains("permission") || c.contains("rule")).collect();
        assert_eq!(
            named,
            [
                "session_set_permission_mode",
                "permission_rules_list",
                "permission_rule_remove",
                "permission_rule_restore",
                "account_rules_set"
            ]
        );
    }

    #[cfg(windows)]
    impl Setup {
        /// The account's rules of a list, as the page shows them.
        fn rules(&self) -> Vec<(String, u32, String)> {
            let view = list(&self.rt, &self.profile.id).unwrap();
            assert!(view.problems.is_empty());
            view.rows.into_iter().map(|r| (r.raw, r.index, r.etag)).collect()
        }

        async fn remove(&self, raw: &str) -> Result<RuleRemoved, CommandError> {
            let view = list(&self.rt, &self.profile.id).unwrap();
            let row = view.rows.into_iter().find(|r| r.raw == raw).unwrap();
            let rule = RuleRef { file: row.file, list: row.list, index: row.index, raw: row.raw, etag: row.etag };
            self.remove_ref(rule).await
        }

        /// What `permission_rule_remove` does, without the window.
        async fn remove_ref(&self, rule: RuleRef) -> Result<RuleRemoved, CommandError> {
            let (by, me) = (UserAction::clicked("test"), &self.profile.id);
            let index = rule.index as usize;
            let _turn = self.rt.rule_undos.removal_turn(me, &rule.file, rule.list).await;
            let op = SettingsOp::RemoveRule { list: rule.list, index, raw: rule.raw };
            let done = settings_files::edit(&self.rt, &by, me, &rule.file, Known::Etag(&rule.etag), op, false).await?;
            self.rt.rule_undos.removed(me, &rule.file, index, done)
        }

        /// What `permission_rule_restore` does, without the window.
        async fn restore(&self, undo: &str) -> Result<RuleRestored, CommandError> {
            let (by, me) = (UserAction::clicked("test"), &self.profile.id);
            let (_turn, place, op) = self.rt.rule_undos.undo_turn(me, undo).await?;
            let done = settings_files::edit(&self.rt, &by, me, &place, Known::Now, op, false).await?;
            Ok(self.rt.rule_undos.restored(undo, done))
        }

        fn raws(&self) -> Vec<String> {
            self.rules().into_iter().map(|(raw, _, _)| raw).collect()
        }
    }

    const RULES: &str = "{\n  \"permissions\": {\n    \"allow\": [\n      \"a\",\n      \"b\",\n      \"c\",\n      \"d\"\n    ]\n  }\n}\n";

    #[cfg(windows)]
    #[tokio::test]
    async fn a_signed_out_account_without_a_chat_lists_and_removes() {
        let s = setup();
        assert!(s.rules().is_empty(), "no file yet");
        std::fs::write(s.account_file(), RULES).unwrap();
        std::fs::write(s.project_file("settings.local.json"), r#"{"permissions":{"ask":["git"]}}"#).unwrap();
        assert_eq!(s.raws(), ["a", "b", "c", "d", "git"]);
        let gone = s.remove("b").await.unwrap();
        s.remove("git").await.unwrap();
        assert_eq!(s.raws(), ["a", "c", "d"]);
        assert_eq!(gone.etag, s.rules()[0].2, "the page knows the file again without reading it");
        assert_eq!(std::fs::read_to_string(s.account_file()).unwrap(), RULES.replace("      \"b\",\n", ""));
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn rules_come_back_between_their_neighbours_in_any_order() {
        for order in [[0, 1, 2], [2, 1, 0], [1, 2, 0], [1, 0, 2], [0, 2, 1], [2, 0, 1]] {
            let s = setup();
            std::fs::write(s.account_file(), RULES).unwrap();
            let names = ["a", "c", "b"];
            let mut undos = Vec::new();
            for raw in names {
                undos.push(s.remove(raw).await.unwrap().undo);
            }
            assert_eq!(s.raws(), ["d"]);
            for i in order {
                let before = s.rules()[0].2.clone();
                let back = s.restore(&undos[i]).await.unwrap();
                assert_eq!(back.before, before);
                let now = s.rules();
                assert_eq!((&*now[back.index as usize].0, &now[0].2), (names[i], &back.etag));
            }
            assert_eq!(std::fs::read_to_string(s.account_file()).unwrap(), RULES, "{order:?}");
            let again = s.restore(&undos[0]).await.unwrap_err();
            assert_eq!(again.code.as_deref(), Some("notFound"), "once");
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_changed_file_is_not_written_and_an_undo_still_finds_its_place() {
        let s = setup();
        std::fs::write(s.account_file(), RULES).unwrap();
        let row = list(&s.rt, &s.profile.id).unwrap().rows.remove(0);
        let gone = s.remove("b").await.unwrap();
        let stale = RuleRef { file: row.file, list: row.list, index: row.index, raw: row.raw, etag: row.etag };
        assert_eq!(s.remove_ref(stale).await.unwrap_err().code.as_deref(), Some("settingsChanged"));
        let theirs = RULES.replace("      \"b\",\n", "").replace("\"d\"", "\"d\",\n      \"theirs\"");
        std::fs::write(s.account_file(), &theirs).unwrap();
        s.restore(&gone.undo).await.unwrap();
        assert_eq!(s.raws(), ["a", "b", "c", "d", "theirs"]);
        // Nothing is left of the file but itself.
        let gone = s.remove("theirs").await.unwrap();
        std::fs::write(s.account_file(), "{}").unwrap();
        s.restore(&gone.undo).await.unwrap();
        assert_eq!(s.raws(), ["theirs"]);
    }

    /// Review finding: Undos clicked close together in one list each wait for the one before, so
    /// none is refused and each comes back between its old neighbours.
    #[cfg(windows)]
    #[tokio::test]
    async fn undos_close_together_each_find_their_place() {
        let s = setup();
        std::fs::write(s.account_file(), RULES).unwrap();
        let mut undos = Vec::new();
        for raw in ["a", "b", "c"] {
            undos.push(s.remove(raw).await.unwrap().undo);
        }
        let (one, two, three) = tokio::join!(s.restore(&undos[1]), s.restore(&undos[0]), s.restore(&undos[2]));
        for back in [one, two, three] {
            back.unwrap();
        }
        assert_eq!(std::fs::read_to_string(s.account_file()).unwrap(), RULES, "byte for byte");
    }

    #[test]
    fn an_undo_is_the_accounts_own_and_bounded() {
        let undos = RuleUndos::default();
        let (me, other) = (ProfileId::new("ab12cd34"), ProfileId::new("ef56ab78"));
        let op = |index| SettingsOp::InsertRule { list: RuleBehavior::Deny, index, raw: "x".into(), cut: None };
        let first = undos.keep(&me, &SettingsPlace::User, 3, op(3)).unwrap();
        assert!(undos.find(&me, &first).is_some());
        assert!(undos.find(&other, &first).is_none());
        for bad in ["", "rule-", "rule-x", "rule-99", "1"] {
            assert!(undos.find(&me, bad).is_none(), "{bad}");
            undos.done(bad);
        }
        assert!(
            undos
                .keep(
                    &me,
                    &SettingsPlace::User,
                    0,
                    SettingsOp::RemoveRule { list: RuleBehavior::Deny, index: 0, raw: "x".into() }
                )
                .is_none()
        );
        for _ in 0..MAX_UNDOS {
            undos.keep(&me, &SettingsPlace::User, 0, op(0)).unwrap();
        }
        assert!(undos.find(&me, &first).is_none(), "the oldest went");
    }
}
