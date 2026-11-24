//! Bypass permissions in Dardanus worktree chats (hard constraint 7 as written; roadmap
//! W3-03 and D2; ADR 0011). The adapter, not the UI, decides whether a launch may make the
//! mode selectable:
//!
//! - **where:** only a chat whose working folder is a registered Dardanus worktree that was
//!   not removed ([`place_block`]); never the project's own checkout, a non-git folder or
//!   one of the CLI's own `.claude\worktrees\*`;
//! - **opt-in:** only a chat the user opted in, in Dardanus's own dialog, on a click
//!   (`session_set_bypass_opt_in`); it lasts for that chat across transparent restarts
//!   until turned off and is never a default for a project or for all chats;
//! - **policy:** never where `permissions.disableBypassPermissionsMode` is `"disable"` in
//!   any scope Dardanus can read ([`policy_block`], W2-12's PolicyView). What Dardanus
//!   cannot read (server-managed settings, `--restricted`) is the CLI's to refuse, and its
//!   refusal is shown as it is (C8: never worked around).
//!
//! What a launch passes ([`BypassLaunch`]): `--allow-dangerously-skip-permissions` on every
//! launch of an opted-in chat where the place and the policy allow it, and
//! `--permission-mode bypassPermissions` only with that flag and only while the chat's last
//! pick is Bypass. `--dangerously-skip-permissions` is never passed, and
//! `permissions.defaultMode: bypassPermissions` and `skipDangerousModePermissionPrompt` are
//! never written (`plugin::check_settings`); [`check_args`] is the last look at every
//! structured launch's command line.

use std::path::{Component, Path};

use dardanus_core::{PolicyEffect, PolicyView, StartSession};

/// Makes bypass selectable in the launched process (`set_permission_mode bypassPermissions`
/// then switches to it; protocol.md §1.11).
pub const ALLOW_FLAG: &str = "--allow-dangerously-skip-permissions";
/// The CLI's mode name for bypass.
pub const BYPASS_MODE: &str = "bypassPermissions";
/// Never passed by any launch (it starts in bypass without a per-chat opt-in).
pub const SKIP_FLAG: &str = "--dangerously-skip-permissions";
/// The branch prefix of every Dardanus worktree (dardanus-git's `location::BRANCH_PREFIX`).
pub const BRANCH_PREFIX: &str = "dardanus/";

/// Why a chat cannot use bypass now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Block {
    /// The chat does not run in a Dardanus worktree (the project's own folder).
    NotWorktree,
    /// Its worktree was removed (the chat can only be read).
    WorktreeRemoved,
    /// The folder is not where Dardanus makes its worktrees, or not a linked worktree.
    NotDardanusWorktree,
    /// `permissions.disableBypassPermissionsMode` turns it off (any scope).
    Policy,
}

impl Block {
    /// The code events and refusals carry.
    pub fn code(self) -> &'static str {
        match self {
            Block::NotWorktree => "notWorktree",
            Block::WorktreeRemoved => "worktreeRemoved",
            Block::NotDardanusWorktree => "notDardanusWorktree",
            Block::Policy => "policy",
        }
    }

    /// What the user reads.
    pub fn message(self) -> &'static str {
        match self {
            Block::NotWorktree => "Bypass permissions is only available in a Dardanus worktree chat",
            Block::WorktreeRemoved => "this chat's worktree was removed",
            Block::NotDardanusWorktree => "this chat's folder is not a Dardanus worktree",
            Block::Policy => "Bypass permissions is turned off by policy (permissions.disableBypassPermissionsMode)",
        }
    }
}

/// Lowercase, backslashes, no trailing separator: the folders compared here are local
/// drive paths that Dardanus itself recorded.
fn key(path: &Path) -> String {
    let text = path.to_string_lossy().replace('/', "\\").to_lowercase();
    let text = text.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(text);
    text.trim_end_matches('\\').to_string()
}

/// A plain absolute path without `.` or `..` parts (no way around the location check).
fn plain(path: &Path) -> bool {
    path.is_absolute()
        && path.components().all(|c| matches!(c, Component::Prefix(_) | Component::RootDir | Component::Normal(_)))
}

/// Whether `path` is where Dardanus makes worktrees for `checkout`: directly in a
/// `<repo-hash>` folder under `worktrees_root` (`Location::DardanusHome`), or in the
/// checkout's `.dardanus\worktrees\` (`Location::InRepo`). Both locations stay accepted so
/// the S3 flip of `LOCATION` changes nothing here.
fn in_dardanus_location(path: &Path, worktrees_root: &Path, checkout: &Path) -> bool {
    if !plain(path) {
        return false;
    }
    let parent = |p: &Path| p.parent().map(Path::to_path_buf);
    let (Some(hash_dir), Some(name)) = (parent(path), path.file_name()) else { return false };
    if name.is_empty() {
        return false;
    }
    let home = parent(&hash_dir).is_some_and(|root| key(&root) == key(worktrees_root))
        && hash_dir.file_name().is_some_and(|h| {
            let h = h.to_string_lossy();
            h.len() == 12 && h.bytes().all(|b| b.is_ascii_hexdigit())
        });
    let in_repo = key(&hash_dir) == key(&checkout.join(".dardanus").join("worktrees"));
    home || in_repo
}

/// Whether `start`'s chat may use bypass at all, by its place (the policy apart):
/// `None` when it runs in a registered Dardanus worktree. The worktree is the registry row
/// the desktop passed (`StartSession.worktree`, from the store); checked here again: the
/// session is recorded in it, it is the project's, it was not removed, its branch is a
/// `dardanus/` branch, its folder is in a Dardanus location (never the checkout itself and
/// never the CLI's `.claude\worktrees\*`), and that folder is a linked worktree (its `.git`
/// is a file). Reads one file's metadata.
pub fn place_block(start: &StartSession, worktrees_root: &Path) -> Option<Block> {
    let Some(w) = &start.worktree else { return Some(Block::NotWorktree) };
    if start.session.worktree_id.as_ref() != Some(&w.id) || w.project_id != start.project.id {
        return Some(Block::NotWorktree);
    }
    if w.is_removed() {
        return Some(Block::WorktreeRemoved);
    }
    if !w.branch.starts_with(BRANCH_PREFIX) || w.branch.len() <= BRANCH_PREFIX.len() {
        return Some(Block::NotDardanusWorktree);
    }
    if key(&w.path) == key(&w.main_checkout) || !in_dardanus_location(&w.path, worktrees_root, &w.main_checkout) {
        return Some(Block::NotDardanusWorktree);
    }
    if !w.path.join(".git").is_file() {
        return Some(Block::NotDardanusWorktree);
    }
    None
}

/// The policy's word on bypass: `Some(Block::Policy)` where any readable scope sets
/// `permissions.disableBypassPermissionsMode` to `"disable"`.
pub fn policy_block(view: &PolicyView) -> Option<Block> {
    view.has(PolicyEffect::BypassUnavailable).then_some(Block::Policy)
}

/// [`place_block`], then [`policy_block`].
pub fn block(start: &StartSession, worktrees_root: &Path, policy: Option<&PolicyView>) -> Option<Block> {
    place_block(start, worktrees_root).or_else(|| policy.and_then(policy_block))
}

/// What one launch of a chat does about bypass.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BypassLaunch {
    /// The chat's opt-in at this launch.
    pub opted_in: bool,
    /// The launch passes [`ALLOW_FLAG`]: opted in, and nothing blocks it.
    pub flag: bool,
    /// Why an opted-in chat could not have it (`None` when it has it or did not ask).
    pub blocked: Option<Block>,
}

impl BypassLaunch {
    /// No opt-in: no flag, whatever the place.
    pub const OFF: BypassLaunch = BypassLaunch { opted_in: false, flag: false, blocked: None };

    pub fn resolve(opted_in: bool, block: Option<Block>) -> BypassLaunch {
        if !opted_in {
            return BypassLaunch::OFF;
        }
        BypassLaunch { opted_in, flag: block.is_none(), blocked: block }
    }

    /// The arguments: [`ALLOW_FLAG`] with the flag, nothing otherwise.
    pub fn args(&self) -> Vec<String> {
        if self.flag { vec![ALLOW_FLAG.to_string()] } else { Vec::new() }
    }

    /// The `--permission-mode` value for the chat's last pick `wanted`: Bypass only with
    /// the flag (after a transparent restart too); otherwise Bypass becomes Manual
    /// (`default`) and the caller says why. Other modes pass unchanged.
    pub fn launch_mode(&self, wanted: &str) -> (String, bool) {
        if wanted == BYPASS_MODE && !self.flag {
            return ("default".to_string(), true);
        }
        (wanted.to_string(), false)
    }

    /// The `processStarted.bypass` payload.
    pub fn payload(&self) -> serde_json::Value {
        serde_json::json!({
            "optIn": self.opted_in,
            "flag": self.flag,
            "blocked": self.blocked.map(Block::code),
        })
    }
}

/// The last look at a structured launch's command line: [`SKIP_FLAG`] never, and
/// [`ALLOW_FLAG`] and `--permission-mode bypassPermissions` only when `flag` (the launch's
/// [`BypassLaunch::flag`]). Returns what was wrong.
pub fn check_args(args: &[String], flag: bool) -> Result<(), String> {
    if args.iter().any(|a| a == SKIP_FLAG) {
        return Err(format!("{SKIP_FLAG} is never passed"));
    }
    if !flag && args.iter().any(|a| a == ALLOW_FLAG) {
        return Err(format!("{ALLOW_FLAG} is passed only for an opted-in worktree chat"));
    }
    let bypass_mode = args.windows(2).any(|w| w[0] == "--permission-mode" && w[1] == BYPASS_MODE)
        || args.iter().any(|a| a == &format!("--permission-mode={BYPASS_MODE}"));
    if bypass_mode && (!flag || !args.iter().any(|a| a == ALLOW_FLAG)) {
        return Err("--permission-mode bypassPermissions is passed only with the opt-in's flag".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use dardanus_core::*;
    use std::path::PathBuf;

    struct Fixture {
        _tmp: tempfile::TempDir,
        root: PathBuf,
        start: StartSession,
    }

    /// A worktree chat as the desktop opens one: a registered worktree under
    /// `<root>\<12 hex>\<name>` with a `.git` file, and the session recorded in it.
    fn fixture() -> Fixture {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("worktrees");
        let checkout = tmp.path().join("repo");
        let path = root.join("0123456789ab").join("cedar-3f2");
        std::fs::create_dir_all(&path).unwrap();
        std::fs::create_dir_all(&checkout).unwrap();
        std::fs::write(path.join(".git"), "gitdir: x\n").unwrap();
        let w = Worktree {
            id: WorktreeId::new("wt1"),
            project_id: ProjectId::new("p"),
            path,
            branch: "dardanus/cedar-3f2".into(),
            base: "main".into(),
            base_commit: None,
            main_checkout: checkout.clone(),
            subdir: String::new(),
            ports: None,
            created_at: Timestamp(1),
            removed_at: None,
        };
        let start = StartSession {
            session: Session {
                id: SessionId::new("s1"),
                provider_id: ProviderId::new("claude"),
                profile_id: ProfileId::new("ab12cd34"),
                project_id: ProjectId::new("p"),
                worktree_id: Some(WorktreeId::new("wt1")),
                transport: TransportKind::StreamJson,
                vendor_sessions: vec![],
                title: String::new(),
                status: SessionStatus::Starting,
                parent_session_id: None,
                created_at: Timestamp(1),
                archived: false,
                started_identity: None,
            },
            profile: Profile {
                id: ProfileId::new("ab12cd34"),
                provider_id: ProviderId::new("claude"),
                label: "P".into(),
                color: "#abc".into(),
                home_dir: None,
                env_allowlist: vec![],
                identity_pin: None,
                policy_flags: PolicyFlags::default(),
                created_at: Timestamp(1),
            },
            project: Project { id: ProjectId::new("p"), name: "p".into(), path: checkout, repo: None },
            worktree: Some(w),
            permission_mode: None,
            model: None,
            effort: None,
            cols: 80,
            rows: 24,
        };
        Fixture { _tmp: tmp, root, start }
    }

    fn policy_with(effect: PolicyEffect) -> PolicyView {
        PolicyView {
            profile_id: ProfileId::new("ab12cd34"),
            project_id: None,
            keys: vec![PolicyKey {
                key: "permissions.disableBypassPermissionsMode".into(),
                source: PolicySource { kind: PolicySourceKind::UserSettings, location: "settings.json".into() },
                effect,
            }],
            may_apply_unknown: false,
            notes: vec![],
        }
    }

    #[test]
    fn only_a_registered_dardanus_worktree_chat_may_use_bypass() {
        let f = fixture();
        assert_eq!(place_block(&f.start, &f.root), None);
        // The project's own folder (no worktree).
        let mut s = f.start.clone();
        s.worktree = None;
        assert_eq!(place_block(&s, &f.root), Some(Block::NotWorktree));
        // A worktree the session is not recorded in, or another project's.
        let mut s = f.start.clone();
        s.session.worktree_id = None;
        assert_eq!(place_block(&s, &f.root), Some(Block::NotWorktree));
        let mut s = f.start.clone();
        s.project.id = ProjectId::new("other");
        assert_eq!(place_block(&s, &f.root), Some(Block::NotWorktree));
        // Removed.
        let mut s = f.start.clone();
        s.worktree.as_mut().unwrap().removed_at = Some(Timestamp(2));
        assert_eq!(place_block(&s, &f.root), Some(Block::WorktreeRemoved));
        // Not a dardanus/ branch (the CLI's own worktrees use `worktree-<name>`).
        let mut s = f.start.clone();
        s.worktree.as_mut().unwrap().branch = "worktree-cedar".into();
        assert_eq!(place_block(&s, &f.root), Some(Block::NotDardanusWorktree));
        let mut s = f.start.clone();
        s.worktree.as_mut().unwrap().branch = "dardanus/".into();
        assert_eq!(place_block(&s, &f.root), Some(Block::NotDardanusWorktree));
        // The main checkout itself, a folder outside the locations, the CLI's own folder,
        // a path with `..`.
        let checkout = f.start.project.path.clone();
        for path in [
            checkout.clone(),
            checkout.parent().unwrap().join("elsewhere").join("cedar-3f2"),
            checkout.join(".claude").join("worktrees").join("cedar-3f2"),
            f.root.join("0123456789ab").join("..").join("0123456789ab").join("cedar-3f2"),
            f.root.join("not-a-hash").join("cedar-3f2"),
            f.root.join("cedar-3f2"),
        ] {
            let mut s = f.start.clone();
            s.worktree.as_mut().unwrap().path = path.clone();
            assert_eq!(place_block(&s, &f.root), Some(Block::NotDardanusWorktree), "{}", path.display());
        }
        // A folder without a linked worktree's `.git` file.
        std::fs::remove_file(f.start.worktree.as_ref().unwrap().path.join(".git")).unwrap();
        assert_eq!(place_block(&f.start, &f.root), Some(Block::NotDardanusWorktree));
        std::fs::create_dir(f.start.worktree.as_ref().unwrap().path.join(".git")).unwrap();
        assert_eq!(place_block(&f.start, &f.root), Some(Block::NotDardanusWorktree), "a .git folder: a checkout");
    }

    #[test]
    fn the_in_repository_location_counts_too() {
        let f = fixture();
        let checkout = f.start.project.path.clone();
        let path = checkout.join(".dardanus").join("worktrees").join("oak-1a2");
        std::fs::create_dir_all(&path).unwrap();
        std::fs::write(path.join(".git"), "gitdir: x\n").unwrap();
        let mut s = f.start.clone();
        s.worktree.as_mut().unwrap().path = path;
        assert_eq!(place_block(&s, &f.root), None);
    }

    #[test]
    fn the_policy_turns_it_off_in_any_scope() {
        let f = fixture();
        let off = policy_with(PolicyEffect::BypassUnavailable);
        let other = policy_with(PolicyEffect::AutoUnavailable);
        assert_eq!(block(&f.start, &f.root, Some(&off)), Some(Block::Policy));
        assert_eq!(block(&f.start, &f.root, Some(&other)), None, "disableAutoMode is Auto's, not bypass's");
        assert_eq!(block(&f.start, &f.root, None), None);
        let mut s = f.start.clone();
        s.worktree = None;
        assert_eq!(block(&s, &f.root, Some(&off)), Some(Block::NotWorktree), "the place first");
    }

    #[test]
    fn a_launch_passes_the_flag_only_with_the_opt_in_and_nothing_blocking() {
        assert_eq!(BypassLaunch::resolve(false, None), BypassLaunch::OFF);
        assert_eq!(BypassLaunch::resolve(false, Some(Block::Policy)), BypassLaunch::OFF);
        assert!(BypassLaunch::OFF.args().is_empty());
        let on = BypassLaunch::resolve(true, None);
        assert_eq!(on.args(), vec![ALLOW_FLAG]);
        for b in [Block::NotWorktree, Block::WorktreeRemoved, Block::NotDardanusWorktree, Block::Policy] {
            let l = BypassLaunch::resolve(true, Some(b));
            assert!(l.args().is_empty(), "{b:?}");
            assert_eq!(l.blocked, Some(b));
            assert_eq!(l.launch_mode(BYPASS_MODE), ("default".to_string(), true));
        }
        // The last pick: Bypass only with the flag; other picks unchanged.
        assert_eq!(on.launch_mode(BYPASS_MODE), (BYPASS_MODE.to_string(), false));
        assert_eq!(on.launch_mode("plan"), ("plan".to_string(), false));
        assert_eq!(BypassLaunch::OFF.launch_mode(BYPASS_MODE), ("default".to_string(), true));
        assert_eq!(BypassLaunch::OFF.launch_mode("acceptEdits"), ("acceptEdits".to_string(), false));
        assert_eq!(on.payload(), serde_json::json!({ "optIn": true, "flag": true, "blocked": null }));
        assert_eq!(
            BypassLaunch::resolve(true, Some(Block::Policy)).payload(),
            serde_json::json!({ "optIn": true, "flag": false, "blocked": "policy" })
        );
    }

    #[test]
    fn the_command_line_check_refuses_every_bypass_enabler_without_the_flag() {
        let v = |a: &[&str]| a.iter().map(|s| (*s).to_string()).collect::<Vec<_>>();
        assert!(check_args(&v(&["-p", "--permission-mode", "default"]), false).is_ok());
        assert!(check_args(&v(&["-p", ALLOW_FLAG, "--permission-mode", "default"]), true).is_ok());
        assert!(check_args(&v(&["-p", ALLOW_FLAG, "--permission-mode", BYPASS_MODE]), true).is_ok());
        // Never the skip flag, opted in or not.
        assert!(check_args(&v(&["-p", SKIP_FLAG]), false).is_err());
        assert!(check_args(&v(&["-p", ALLOW_FLAG, SKIP_FLAG]), true).is_err());
        // The allow flag and the mode only with the opt-in's flag.
        assert!(check_args(&v(&["-p", ALLOW_FLAG]), false).is_err());
        assert!(check_args(&v(&["-p", "--permission-mode", BYPASS_MODE]), false).is_err());
        assert!(check_args(&v(&["-p", "--permission-mode", BYPASS_MODE]), true).is_err(), "the mode without the flag");
        assert!(check_args(&v(&["-p", &format!("--permission-mode={BYPASS_MODE}")]), false).is_err());
    }
}
