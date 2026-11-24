//! Per-chat accounts (W3-04, docs/design/accounts.md; profiles.md §3.2, §3.6): what the
//! UI needs to choose the account of each new chat, and to hand a chat to a terminal.
//!
//! - **Account meta** per profile (`profile.meta.<id>`): the plan the CLI last reported
//!   (`initialize.account.subscriptionType`, checked by the adapter; nothing else of
//!   `account` reaches Dardanus) and the kind the user confirmed, with the ZDR and HIPAA
//!   answers for an organization account. The plan is a hint only; nothing chooses an
//!   account by it.
//! - **Project defaults** (`accounts.projectDefaults`) and **folder rules**
//!   (`accounts.rules`): the account a new chat in a project or folder starts with. The UI
//!   resolves the precedence (`resolveAccount` in `$lib/chats.ts`); these commands only
//!   check and store what the user set. Accounts are identities, never capacity (C5):
//!   nothing here reads usage, limits or errors.
//! - **Continue in a terminal**: the command line that resumes a chat's conversation in the
//!   user's own terminal (`CLAUDE_CONFIG_DIR=<folder> claude --resume <id>`). It carries a
//!   folder path and a conversation id, never a credential (C2); Dardanus runs nothing.

use std::sync::Arc;

use dardanus_adapter_claude::vendor;
use dardanus_core::{ProfileId, ProjectId, SessionId, Timestamp};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::profiles::{ProfileView, get_profile, is_removed, view_of};
use crate::runtime::{CommandError, Runtime};

/// The most folder rules kept.
pub const MAX_RULES: usize = 100;
/// The longest folder pattern, in characters.
pub const MAX_PATTERN_CHARS: usize = 260;

const RULES_KEY: &str = "accounts.rules";
const PROJECT_DEFAULTS_KEY: &str = "accounts.projectDefaults";

fn meta_key(id: &ProfileId) -> String {
    format!("profile.meta.{id}")
}

// ---------------------------------------------------------------------------------------
// Account meta
// ---------------------------------------------------------------------------------------

/// Personal or organization: what the data-terms warnings of a later move depend on
/// (profiles.md §3.4). The user confirms it; the plan only suggests one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AccountKind {
    Personal,
    Organization,
}

/// What Dardanus knows about an account besides its sign-in. No e-mail, no organization
/// name, no usage.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct AccountMeta {
    /// The plan the CLI last reported (`subscriptionType`, `[a-z_]{1,32}`, e.g. `max`,
    /// `team`); `None` before any chat of the account ran.
    pub plan: Option<String>,
    /// When a chat last reported it.
    pub plan_at: Option<Timestamp>,
    /// The kind the user confirmed; `None` until then (an unknown kind counts as an
    /// organization wherever it matters).
    pub kind: Option<AccountKind>,
    /// Organization accounts: the organization uses zero data retention. `None`: not
    /// answered, or "I don't know".
    pub zdr: Option<bool>,
    /// Organization accounts: the organization is set up for HIPAA. `None` as for `zdr`.
    pub hipaa: Option<bool>,
}

pub(crate) fn load_meta(rt: &Runtime, id: &ProfileId) -> AccountMeta {
    rt.store.setting_get(&meta_key(id)).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn save_meta(rt: &Runtime, id: &ProfileId, meta: &AccountMeta) -> Result<(), CommandError> {
    let v = serde_json::to_value(meta).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(&meta_key(id), &v)?;
    Ok(())
}

/// A plan a chat of `profile` reported (the `accountPlan` event): kept when it is a valid
/// plan and differs from the one kept. The kind the user confirmed stays as it is.
pub(crate) fn note_plan(rt: &Runtime, profile: &ProfileId, plan: &str, at: Timestamp) {
    if !valid_plan(plan) {
        return;
    }
    let mut meta = load_meta(rt, profile);
    if meta.plan.as_deref() == Some(plan) {
        return;
    }
    meta.plan = Some(plan.to_string());
    meta.plan_at = Some(at);
    if let Err(e) = save_meta(rt, profile, &meta) {
        tracing::warn!(error = %e, "cannot keep the account plan");
    }
}

/// `[a-z_]{1,32}` (the adapter's check, again before anything is stored).
fn valid_plan(plan: &str) -> bool {
    (1..=32).contains(&plan.len()) && plan.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
}

/// The kind the user picked, with the organization questions (ignored for a personal
/// account).
pub(crate) fn set_kind(
    rt: &Runtime,
    id: &ProfileId,
    kind: AccountKind,
    zdr: Option<bool>,
    hipaa: Option<bool>,
) -> Result<AccountMeta, CommandError> {
    get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the account was removed"));
    }
    let mut meta = load_meta(rt, id);
    meta.kind = Some(kind);
    (meta.zdr, meta.hipaa) = match kind {
        AccountKind::Personal => (None, None),
        AccountKind::Organization => (zdr, hipaa),
    };
    save_meta(rt, id, &meta)?;
    tracing::info!(profile = %id, ?kind, "account kind confirmed");
    Ok(meta)
}

// ---------------------------------------------------------------------------------------
// Project defaults and folder rules
// ---------------------------------------------------------------------------------------

/// A folder rule (profiles.md §3.6): new chats in a matching folder start with this account
/// unless the project has its own default or the draft picked another.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FolderRule {
    /// An absolute folder (`D:\work\**`): `*` stands for any part of one folder name, `**`
    /// for any number of folders, the folder itself included. Matched without case against
    /// the project's canonical folder.
    pub pattern: String,
    pub profile_id: ProfileId,
    /// Say so above the composer when a new chat here runs under another account.
    #[serde(default)]
    pub warn: bool,
}

/// A project's own default account for new chats.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDefault {
    pub project_id: ProjectId,
    pub profile_id: ProfileId,
}

/// The account choices the user set: what `resolveAccount` reads besides the draft's pick,
/// the chats and `ui.defaultProfile`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountSettings {
    /// In the order the user keeps them (a tie between equally long rules goes to the first).
    pub rules: Vec<FolderRule>,
    /// One per project at most; projects Dardanus no longer knows are left out.
    pub project_defaults: Vec<ProjectDefault>,
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum PatternError {
    #[error("the folder is empty")]
    Empty,
    #[error("the folder is longer than {MAX_PATTERN_CHARS} characters")]
    TooLong,
    #[error("use an absolute folder such as D:\\work\\** or \\\\server\\share\\**")]
    NotAbsolute,
    #[error("a folder name is empty, \".\" or \"..\"")]
    BadSegment,
    #[error("the folder contains a character a Windows path cannot have")]
    BadCharacter,
    #[error("\"**\" stands only as a whole folder name")]
    BadGlobstar,
    #[error("the drive or share part cannot contain wildcards")]
    WildcardRoot,
}

/// A folder pattern as stored: trimmed, `/` turned into `\`, without a trailing `\`, and
/// checked. Drive patterns (`D:\…`) and share patterns (`\\server\share\…`) are accepted;
/// `*` and `**` are the only wildcards.
pub fn normalize_pattern(raw: &str) -> Result<String, PatternError> {
    let text = raw.trim().replace('/', "\\");
    if text.is_empty() {
        return Err(PatternError::Empty);
    }
    if text.chars().count() > MAX_PATTERN_CHARS {
        return Err(PatternError::TooLong);
    }
    if text.chars().any(|c| c.is_control() || matches!(c, '<' | '>' | '"' | '|' | '?')) {
        return Err(PatternError::BadCharacter);
    }
    let (root, rest) = if let Some(share) = text.strip_prefix(r"\\") {
        let mut parts = share.splitn(3, '\\');
        let (server, name) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
        if server.is_empty() || name.is_empty() {
            return Err(PatternError::NotAbsolute);
        }
        if server.contains(['*', ':']) || name.contains(['*', ':']) {
            return Err(PatternError::WildcardRoot);
        }
        (format!(r"\\{server}\{name}"), parts.next().unwrap_or(""))
    } else {
        let bytes = text.as_bytes();
        let drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
        if !drive || (bytes.len() > 2 && bytes[2] != b'\\') {
            return Err(PatternError::NotAbsolute);
        }
        (format!("{}:", char::from(bytes[0]).to_ascii_uppercase()), text.get(3..).unwrap_or(""))
    };
    let rest = rest.trim_end_matches('\\');
    let mut out = root;
    if rest.is_empty() {
        out.push('\\');
        return Ok(out);
    }
    for segment in rest.split('\\') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(PatternError::BadSegment);
        }
        if segment.contains(':') {
            return Err(PatternError::BadCharacter);
        }
        if segment.contains("**") && segment != "**" {
            return Err(PatternError::BadGlobstar);
        }
        out.push('\\');
        out.push_str(segment);
    }
    Ok(out)
}

fn load_list<T: serde::de::DeserializeOwned>(rt: &Runtime, key: &str) -> Vec<T> {
    rt.store.setting_get(key).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn save_list<T: Serialize>(rt: &Runtime, key: &str, list: &[T]) -> Result<(), CommandError> {
    let v = serde_json::to_value(list).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(key, &v)?;
    Ok(())
}

/// The stored choices; defaults of projects Dardanus no longer knows are left out.
pub(crate) fn account_settings(rt: &Runtime) -> Result<AccountSettings, CommandError> {
    let known: std::collections::HashSet<ProjectId> = rt.store.list_projects()?.into_iter().map(|p| p.id).collect();
    let rules: Vec<FolderRule> = load_list(rt, RULES_KEY);
    let defaults: Vec<ProjectDefault> = load_list(rt, PROJECT_DEFAULTS_KEY);
    Ok(AccountSettings {
        rules: rules.into_iter().filter(|r| normalize_pattern(&r.pattern).is_ok()).collect(),
        project_defaults: defaults.into_iter().filter(|d| known.contains(&d.project_id)).collect(),
    })
}

/// A live (not removed) profile, or the refusal the UI words.
fn usable_profile(rt: &Runtime, id: &ProfileId) -> Result<(), CommandError> {
    get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the account was removed"));
    }
    Ok(())
}

pub(crate) fn set_project_default(
    rt: &Runtime,
    project: &ProjectId,
    profile: Option<&ProfileId>,
) -> Result<AccountSettings, CommandError> {
    rt.store.get_project(project)?.ok_or_else(|| CommandError::not_found(format!("no project {project}")))?;
    if let Some(p) = profile {
        usable_profile(rt, p)?;
    }
    let mut defaults: Vec<ProjectDefault> = load_list(rt, PROJECT_DEFAULTS_KEY);
    defaults.retain(|d| &d.project_id != project);
    if let Some(p) = profile {
        defaults.push(ProjectDefault { project_id: project.clone(), profile_id: p.clone() });
    }
    save_list(rt, PROJECT_DEFAULTS_KEY, &defaults)?;
    tracing::info!(%project, profile = profile.map(ProfileId::as_str).unwrap_or("none"), "project default account set");
    account_settings(rt)
}

/// Replaces the folder rules: every pattern checked and normalized, no pattern twice (case
/// ignored), each account live.
pub(crate) fn set_rules(rt: &Runtime, rules: Vec<FolderRule>) -> Result<AccountSettings, CommandError> {
    if rules.len() > MAX_RULES {
        return Err(CommandError::invalid(format!("at most {MAX_RULES} folder rules")));
    }
    let mut seen = std::collections::HashSet::new();
    let mut checked = Vec::with_capacity(rules.len());
    for rule in rules {
        let pattern = normalize_pattern(&rule.pattern).map_err(|e| {
            CommandError::new(crate::runtime::CommandErrorKind::InvalidValue, Some("badPattern"), e.to_string())
        })?;
        if !seen.insert(pattern.to_lowercase()) {
            return Err(CommandError::new(
                crate::runtime::CommandErrorKind::InvalidValue,
                Some("duplicatePattern"),
                format!("{pattern} has two rules"),
            ));
        }
        usable_profile(rt, &rule.profile_id)?;
        checked.push(FolderRule { pattern, profile_id: rule.profile_id, warn: rule.warn });
    }
    save_list(rt, RULES_KEY, &checked)?;
    tracing::info!(count = checked.len(), "folder rules saved");
    account_settings(rt)
}

// ---------------------------------------------------------------------------------------
// Continue in a terminal
// ---------------------------------------------------------------------------------------

/// The shell a command line is written for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Shell {
    #[serde(rename = "powershell")]
    PowerShell,
    Cmd,
    /// Git Bash and other POSIX shells.
    Posix,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ShellCommand {
    pub shell: Shell,
    pub line: String,
}

/// How to continue a chat in the user's own terminal (brief §5.5; profiles.md §3.3).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCommand {
    /// The chat's Claude Code conversation; `None` while it has none yet (no command).
    pub conversation_id: Option<String>,
    /// The account's config folder (`CLAUDE_CONFIG_DIR`); `None` for the adopted default
    /// login, which runs with the variable unset.
    pub config_dir: Option<String>,
    /// The command line per shell; empty without a conversation or for a removed account.
    pub commands: Vec<ShellCommand>,
    /// The chat's process runs in Dardanus now and holds the conversation: two processes on
    /// one conversation lose messages.
    pub lock_held: bool,
    /// The account was removed: its folder is gone, so nothing can resume the chat.
    pub profile_removed: bool,
}

/// The command lines for a config folder (`None`: the default login) and a checked
/// conversation id (a UUID). A shell whose quoting cannot carry the folder is left out.
pub fn shell_commands(config_dir: Option<&str>, conversation: &str) -> Vec<ShellCommand> {
    let resume = format!("claude --resume {conversation}");
    let Some(dir) = config_dir else {
        return [Shell::PowerShell, Shell::Cmd, Shell::Posix]
            .into_iter()
            .map(|shell| ShellCommand { shell, line: resume.clone() })
            .collect();
    };
    let mut out = vec![ShellCommand {
        shell: Shell::PowerShell,
        line: format!("$env:CLAUDE_CONFIG_DIR = '{}'; {resume}", dir.replace('\'', "''")),
    }];
    // cmd.exe expands %NAME% inside quotes and has no escape for it there.
    if !dir.contains(['%', '"', '!', '^']) {
        out.push(ShellCommand { shell: Shell::Cmd, line: format!("set \"CLAUDE_CONFIG_DIR={dir}\" && {resume}") });
    }
    out.push(ShellCommand {
        shell: Shell::Posix,
        line: format!("CLAUDE_CONFIG_DIR='{}' {resume}", dir.replace('\'', r"'\''")),
    });
    out
}

pub(crate) fn terminal_command(rt: &Runtime, id: &SessionId) -> Result<TerminalCommand, CommandError> {
    let session = rt.db()?.get_session(id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
    let profile = get_profile(rt, &session.profile_id)?;
    let removed = is_removed(rt, &profile.id);
    let conversation = session.current_vendor_session().and_then(|v| vendor::session_id(&v.vendor_session_id));
    let config_dir = profile.home_dir.as_ref().map(|d| d.to_string_lossy().into_owned());
    let locks = rt.adapter.locks();
    let lock_held = locks.is_open(id.as_str()) || conversation.as_deref().is_some_and(|c| locks.is_open(c));
    let commands = match (&conversation, removed) {
        (Some(c), false) => shell_commands(config_dir.as_deref(), c),
        _ => Vec::new(),
    };
    Ok(TerminalCommand { conversation_id: conversation, config_dir, commands, lock_held, profile_removed: removed })
}

// ---------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------

/// The folder rules and the project defaults (a read).
#[tauri::command]
#[specta::specta]
pub async fn account_settings_get(rt: State<'_, Arc<Runtime>>) -> Result<AccountSettings, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || account_settings(&rt)).await.map_err(CommandError::join)?
}

/// "Use <account> for every new chat in <project>" (`profileId`), or no project default
/// (`null`). Only the user's click calls it; it never changes `ui.defaultProfile`.
#[tauri::command]
#[specta::specta]
pub async fn project_set_default_profile(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
    profile_id: Option<ProfileId>,
) -> Result<AccountSettings, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || set_project_default(&rt, &project_id, profile_id.as_ref()))
        .await
        .map_err(CommandError::join)?
}

/// Replaces the folder rules (Settings › Accounts › Folder rules). Refused with `badPattern`,
/// `duplicatePattern` or `profileRemoved`; nothing is saved then.
#[tauri::command]
#[specta::specta]
pub async fn account_rules_set(
    rt: State<'_, Arc<Runtime>>,
    rules: Vec<FolderRule>,
) -> Result<AccountSettings, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || set_rules(&rt, rules)).await.map_err(CommandError::join)?
}

/// The kind of an account as the user confirms it, with the ZDR and HIPAA answers of an
/// organization account. Returns the account's view.
#[tauri::command]
#[specta::specta]
pub async fn profile_set_kind(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    kind: AccountKind,
    zdr: Option<bool>,
    hipaa: Option<bool>,
) -> Result<ProfileView, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        set_kind(&rt, &profile_id, kind, zdr, hipaa)?;
        view_of(&rt, &profile_id)
    })
    .await
    .map_err(CommandError::join)?
}

/// "Continue in a terminal…": the command lines that resume the chat in the user's own
/// terminal, and whether Dardanus's process still holds the conversation. A read; the UI
/// shows the line before it copies it, and Dardanus runs nothing.
#[tauri::command]
#[specta::specta]
pub async fn session_terminal_command(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
) -> Result<TerminalCommand, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || terminal_command(&rt, &session_id))
        .await
        .map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use dardanus_core::{Paths, Profile, Project, ProviderId, Session, SessionStatus, TransportKind, VendorSessionRef};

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
            policy_flags: Default::default(),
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

    #[test]
    fn patterns_are_absolute_folders_with_two_wildcards() {
        let ok = |raw: &str| normalize_pattern(raw).unwrap();
        assert_eq!(ok(r"  d:\Work\**  "), r"D:\Work\**");
        assert_eq!(ok("d:/work/*/src/"), r"D:\work\*\src");
        assert_eq!(ok(r"D:\"), r"D:\");
        assert_eq!(ok("D:"), r"D:\");
        assert_eq!(ok(r"\\server\share\team-*\**"), r"\\server\share\team-*\**");
        assert_eq!(ok(r"D:\work\client*"), r"D:\work\client*");
        let err = |raw: &str| normalize_pattern(raw).unwrap_err();
        assert_eq!(err("   "), PatternError::Empty);
        assert_eq!(err(r"work\**"), PatternError::NotAbsolute);
        assert_eq!(err(r"\work"), PatternError::NotAbsolute);
        assert_eq!(err(r"DD:\x"), PatternError::NotAbsolute);
        assert_eq!(err(r"D:work"), PatternError::NotAbsolute);
        assert_eq!(err(r"\\server"), PatternError::NotAbsolute);
        assert_eq!(err(r"\\*\share\x"), PatternError::WildcardRoot);
        assert_eq!(err(r"D:\a\\b"), PatternError::BadSegment);
        assert_eq!(err(r"D:\a\..\b"), PatternError::BadSegment);
        assert_eq!(err(r"D:\a\.\b"), PatternError::BadSegment);
        assert_eq!(err(r"D:\a?b"), PatternError::BadCharacter);
        assert_eq!(err("D:\\a\u{7}"), PatternError::BadCharacter);
        assert_eq!(err(r"D:\a\b:c"), PatternError::BadCharacter);
        assert_eq!(err(r"D:\a**"), PatternError::BadGlobstar);
        assert_eq!(err(&format!(r"D:\{}", "a".repeat(MAX_PATTERN_CHARS))), PatternError::TooLong);
    }

    #[test]
    fn rules_are_checked_and_stored_in_order() {
        let (_tmp, rt) = runtime();
        profile(&rt, "work1234", None);
        profile(&rt, "home5678", None);
        profile(&rt, "gone0000", None);
        remove(&rt, "gone0000");
        let rule = |pattern: &str, profile: &str, warn: bool| FolderRule {
            pattern: pattern.into(),
            profile_id: ProfileId::new(profile),
            warn,
        };
        let saved =
            set_rules(&rt, vec![rule("d:/work/**", "work1234", true), rule(r"D:\oss\**", "home5678", false)]).unwrap();
        assert_eq!(saved.rules, vec![rule(r"D:\work\**", "work1234", true), rule(r"D:\oss\**", "home5678", false)]);
        assert_eq!(account_settings(&rt).unwrap().rules, saved.rules);

        let code = |r: Result<AccountSettings, CommandError>| r.unwrap_err().code.unwrap_or_default();
        assert_eq!(code(set_rules(&rt, vec![rule("work", "work1234", false)])), "badPattern");
        assert_eq!(
            code(set_rules(&rt, vec![rule(r"D:\x\**", "work1234", false), rule(r"d:\X\**", "home5678", false)])),
            "duplicatePattern"
        );
        assert_eq!(code(set_rules(&rt, vec![rule(r"D:\x", "gone0000", false)])), "profileRemoved");
        assert!(set_rules(&rt, vec![rule(r"D:\x", "nope0000", false)]).is_err());
        let many = (0..=MAX_RULES).map(|i| rule(&format!(r"D:\r{i}"), "work1234", false)).collect();
        assert!(set_rules(&rt, many).is_err());
        assert_eq!(account_settings(&rt).unwrap().rules, saved.rules, "a refused set keeps the stored rules");
        assert!(set_rules(&rt, vec![]).unwrap().rules.is_empty());
    }

    #[test]
    fn a_project_default_is_one_account_and_never_the_global_default() {
        let (_tmp, rt) = runtime();
        profile(&rt, "work1234", None);
        profile(&rt, "gone0000", None);
        remove(&rt, "gone0000");
        project(&rt, "p1");
        project(&rt, "p2");
        rt.store.setting_set("ui.defaultProfile", &serde_json::json!("gone0000")).unwrap();

        let s = set_project_default(&rt, &ProjectId::new("p1"), Some(&ProfileId::new("work1234"))).unwrap();
        assert_eq!(
            s.project_defaults,
            vec![ProjectDefault { project_id: ProjectId::new("p1"), profile_id: ProfileId::new("work1234") }]
        );
        // Set again: still one entry for the project.
        let s = set_project_default(&rt, &ProjectId::new("p1"), Some(&ProfileId::new("work1234"))).unwrap();
        assert_eq!(s.project_defaults.len(), 1);
        let err = set_project_default(&rt, &ProjectId::new("p2"), Some(&ProfileId::new("gone0000"))).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("profileRemoved"));
        assert!(set_project_default(&rt, &ProjectId::new("nope"), None).is_err());
        let s = set_project_default(&rt, &ProjectId::new("p1"), None).unwrap();
        assert!(s.project_defaults.is_empty());
        assert_eq!(
            rt.store.setting_get("ui.defaultProfile").unwrap(),
            Some(serde_json::json!("gone0000")),
            "the global default is untouched"
        );

        // A project Dardanus forgot drops out of the list.
        set_project_default(&rt, &ProjectId::new("p2"), Some(&ProfileId::new("work1234"))).unwrap();
        rt.db().unwrap().delete_project(&ProjectId::new("p2")).unwrap();
        assert!(account_settings(&rt).unwrap().project_defaults.is_empty());
    }

    #[test]
    fn the_plan_is_kept_checked_and_the_kind_is_the_users() {
        let (_tmp, rt) = runtime();
        let id = profile(&rt, "work1234", None).id;
        assert_eq!(load_meta(&rt, &id), AccountMeta::default());
        note_plan(&rt, &id, "team", Timestamp(7));
        note_plan(&rt, &id, "Team <b>", Timestamp(8));
        note_plan(&rt, &id, "someone@example.invalid", Timestamp(9));
        let meta = load_meta(&rt, &id);
        assert_eq!((meta.plan.as_deref(), meta.plan_at), (Some("team"), Some(Timestamp(7))));
        assert_eq!(meta.kind, None, "a plan never confirms a kind");

        let meta = set_kind(&rt, &id, AccountKind::Organization, Some(true), None).unwrap();
        assert_eq!((meta.kind, meta.zdr, meta.hipaa), (Some(AccountKind::Organization), Some(true), None));
        note_plan(&rt, &id, "enterprise", Timestamp(10));
        assert_eq!(load_meta(&rt, &id).kind, Some(AccountKind::Organization), "a new plan keeps the user's kind");
        // A personal account has no organization answers.
        let meta = set_kind(&rt, &id, AccountKind::Personal, Some(true), Some(true)).unwrap();
        assert_eq!((meta.zdr, meta.hipaa), (None, None));
        assert_eq!(meta.plan.as_deref(), Some("enterprise"));

        let view = view_of(&rt, &id).unwrap();
        assert_eq!(view.account.kind, Some(AccountKind::Personal));
        let json = serde_json::to_value(&view.account).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "plan": "enterprise", "planAt": 10, "kind": "personal", "zdr": null, "hipaa": null })
        );
        remove(&rt, "work1234");
        assert!(set_kind(&rt, &id, AccountKind::Personal, None, None).is_err());
    }

    #[test]
    fn shell_commands_quote_the_folder_and_carry_nothing_else() {
        let id = "0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10";
        let lines = shell_commands(Some(r"C:\Users\<user>\AppData\Local\Dardanus\profiles\ab12cd34\claude"), id);
        let line = |shell: Shell| lines.iter().find(|c| c.shell == shell).map(|c| c.line.clone());
        assert_eq!(
            line(Shell::PowerShell).as_deref(),
            Some(format!(
                r"$env:CLAUDE_CONFIG_DIR = 'C:\Users\<user>\AppData\Local\Dardanus\profiles\ab12cd34\claude'; claude --resume {id}"
            ))
            .as_deref()
        );
        assert_eq!(
            line(Shell::Cmd).as_deref(),
            Some(format!(
                r#"set "CLAUDE_CONFIG_DIR=C:\Users\<user>\AppData\Local\Dardanus\profiles\ab12cd34\claude" && claude --resume {id}"#
            ))
            .as_deref()
        );
        assert!(line(Shell::Posix).unwrap().starts_with("CLAUDE_CONFIG_DIR='C:\\Users\\"));

        let odd = shell_commands(Some(r"C:\it's\100%"), id);
        assert_eq!(odd.len(), 2, "cmd cannot carry a % inside quotes");
        assert!(odd[0].line.contains(r"'C:\it''s\100%'"));
        assert!(odd[1].line.contains(r"'C:\it'\''s\100%'"));

        // The adopted default login runs with the variable unset.
        let plain = shell_commands(None, id);
        assert!(plain.iter().all(|c| c.line == format!("claude --resume {id}")));
        assert_eq!(plain.len(), 3);
    }

    #[test]
    fn the_terminal_command_needs_a_conversation_and_reports_the_lock() {
        let (_tmp, rt) = runtime();
        let home = r"C:\Users\<user>\AppData\Local\Dardanus-dev\profiles\work1234\claude";
        let p = profile(&rt, "work1234", Some(home));
        project(&rt, "p1");
        let id = SessionId::new("s1");
        let mut session = Session {
            id: id.clone(),
            provider_id: ProviderId::new("claude"),
            profile_id: p.id.clone(),
            project_id: ProjectId::new("p1"),
            worktree_id: None,
            transport: TransportKind::StreamJson,
            vendor_sessions: vec![],
            title: String::new(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
        };
        rt.db().unwrap().upsert_session(&session).unwrap();
        let none = terminal_command(&rt, &id).unwrap();
        assert_eq!((none.conversation_id.as_deref(), none.commands.len()), (None, 0));
        assert_eq!(none.config_dir.as_deref(), Some(home));

        let conversation = "0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10";
        session.vendor_sessions.push(VendorSessionRef {
            vendor_session_id: conversation.into(),
            transcript_path: None,
            started_at: Timestamp(2),
        });
        rt.db().unwrap().upsert_session(&session).unwrap();
        let cmd = terminal_command(&rt, &id).unwrap();
        assert_eq!(cmd.conversation_id.as_deref(), Some(conversation));
        assert!(!cmd.lock_held);
        assert!(cmd.commands.iter().all(|c| c.line.ends_with(&format!("claude --resume {conversation}"))));
        for c in &cmd.commands {
            assert!(!c.line.contains(".credentials") && !c.line.contains(".claude.json"), "{}", c.line);
        }

        // The chat's process holds the conversation.
        let guard = rt.adapter.locks().acquire(&p.id, &[id.to_string(), conversation.to_string()]).unwrap();
        assert!(terminal_command(&rt, &id).unwrap().lock_held);
        drop(guard);
        assert!(!terminal_command(&rt, &id).unwrap().lock_held);

        // A conversation id that is not a UUID is never put on a command line.
        session.vendor_sessions.push(VendorSessionRef {
            vendor_session_id: "x; rm -rf /".into(),
            transcript_path: None,
            started_at: Timestamp(3),
        });
        rt.db().unwrap().upsert_session(&session).unwrap();
        assert!(terminal_command(&rt, &id).unwrap().commands.is_empty());

        remove(&rt, "work1234");
        session.vendor_sessions.pop();
        rt.db().unwrap().upsert_session(&session).unwrap();
        let removed = terminal_command(&rt, &id).unwrap();
        assert!(removed.profile_removed && removed.commands.is_empty());
    }
}
