//! Bypass permissions in a chat (hard constraint 7 as amended by the user on 2026-11-24:
//! in any folder; roadmap W3-03, W3-03b; ADR 0011). The adapter, not the UI, decides whether
//! a launch may make the mode selectable:
//!
//! - **where:** any chat's folder, the project's own checkout and a Dardanus worktree alike;
//!   only a chat of a removed worktree is refused ([`place_block`]: it can only be read);
//! - **opt-in:** only a chat the user opted in, in Dardanus's own dialog, on a click
//!   (`session_set_bypass_opt_in`); it lasts for that chat across transparent restarts
//!   until turned off and is never a default for a project, a new chat or all chats;
//! - **policy:** never where `permissions.disableBypassPermissionsMode` is `"disable"` in
//!   any scope Dardanus can read ([`policy_block`], W2-12's PolicyView). What Dardanus
//!   cannot read (server-managed settings, `--restricted`) is the CLI's to refuse, and its
//!   refusal is shown as it is (C8: never worked around).
//!
//! What a launch passes ([`BypassLaunch`]): `--allow-dangerously-skip-permissions` on every
//! launch of an opted-in chat where the policy allows it, and `--permission-mode
//! bypassPermissions` only with that flag and only while the chat's last pick is Bypass.
//! `--dangerously-skip-permissions` is never passed, and `permissions.defaultMode:
//! bypassPermissions` and `skipDangerousModePermissionPrompt` are never written
//! (`plugin::check_settings`); [`check_args`] is the last look at every structured launch's
//! command line.

use dardanus_core::{PolicyEffect, PolicyView, StartSession};

/// Makes bypass selectable in the launched process (`set_permission_mode bypassPermissions`
/// then switches to it; protocol.md §1.11).
pub const ALLOW_FLAG: &str = "--allow-dangerously-skip-permissions";
/// The CLI's mode name for bypass.
pub const BYPASS_MODE: &str = "bypassPermissions";
/// Never passed by any launch (it starts in bypass without a per-chat opt-in).
pub const SKIP_FLAG: &str = "--dangerously-skip-permissions";

/// Why a chat cannot use bypass now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Block {
    /// The chat's worktree was removed (the chat can only be read).
    WorktreeRemoved,
    /// `permissions.disableBypassPermissionsMode` turns it off (any scope).
    Policy,
}

impl Block {
    /// The code events and refusals carry.
    pub fn code(self) -> &'static str {
        match self {
            Block::WorktreeRemoved => "worktreeRemoved",
            Block::Policy => "policy",
        }
    }

    /// What the user reads.
    pub fn message(self) -> &'static str {
        match self {
            Block::WorktreeRemoved => "this chat's worktree was removed",
            Block::Policy => "Bypass permissions is turned off by policy (permissions.disableBypassPermissionsMode)",
        }
    }
}

/// Whether `start`'s chat may use bypass by its place (the policy apart): any folder may,
/// since the user's decision of 2026-11-24; only a chat of a removed Dardanus worktree may
/// not (it can only be read, W2-11). Reads nothing.
pub fn place_block(start: &StartSession) -> Option<Block> {
    start.worktree.as_ref().is_some_and(dardanus_core::Worktree::is_removed).then_some(Block::WorktreeRemoved)
}

/// The policy's word on bypass: `Some(Block::Policy)` where any readable scope sets
/// `permissions.disableBypassPermissionsMode` to `"disable"`.
pub fn policy_block(view: &PolicyView) -> Option<Block> {
    view.has(PolicyEffect::BypassUnavailable).then_some(Block::Policy)
}

/// [`place_block`], then [`policy_block`].
pub fn block(start: &StartSession, policy: Option<&PolicyView>) -> Option<Block> {
    place_block(start).or_else(|| policy.and_then(policy_block))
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
    /// No opt-in: no flag, whatever the folder.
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
        return Err(format!("{ALLOW_FLAG} is passed only for an opted-in chat where policy allows"));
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

    /// A plain project chat as the desktop opens one.
    fn plain() -> StartSession {
        StartSession {
            session: Session {
                id: SessionId::new("s1"),
                provider_id: ProviderId::new("claude"),
                profile_id: ProfileId::new("ab12cd34"),
                project_id: ProjectId::new("p"),
                worktree_id: None,
                transport: TransportKind::StreamJson,
                vendor_sessions: vec![],
                title: String::new(),
                status: SessionStatus::Starting,
                parent_session_id: None,
                created_at: Timestamp(1),
                archived: false,
                started_identity: None,
                fork: None,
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
            project: Project { id: ProjectId::new("p"), name: "p".into(), path: PathBuf::from(r"C:\repo"), repo: None },
            worktree: None,
            permission_mode: None,
            model: None,
            effort: None,
            cols: 80,
            rows: 24,
        }
    }

    fn in_worktree(removed: Option<Timestamp>) -> StartSession {
        let mut s = plain();
        s.session.worktree_id = Some(WorktreeId::new("wt1"));
        s.worktree = Some(Worktree {
            id: WorktreeId::new("wt1"),
            project_id: ProjectId::new("p"),
            path: PathBuf::from(r"C:\dh\worktrees\0123456789ab\cedar-3f2"),
            branch: "dardanus/cedar-3f2".into(),
            base: "main".into(),
            base_commit: None,
            main_checkout: PathBuf::from(r"C:\repo"),
            subdir: String::new(),
            ports: None,
            created_at: Timestamp(1),
            removed_at: removed,
        });
        s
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

    /// The user's decision of 2026-11-24: any folder; only a removed worktree's chat is not.
    #[test]
    fn any_folder_may_use_bypass_but_a_removed_worktrees_chat() {
        assert_eq!(place_block(&plain()), None, "the project's own folder");
        assert_eq!(place_block(&in_worktree(None)), None, "a Dardanus worktree");
        assert_eq!(place_block(&in_worktree(Some(Timestamp(2)))), Some(Block::WorktreeRemoved));
    }

    #[test]
    fn the_policy_turns_it_off_in_any_scope() {
        let off = policy_with(PolicyEffect::BypassUnavailable);
        let other = policy_with(PolicyEffect::AutoUnavailable);
        for start in [plain(), in_worktree(None)] {
            assert_eq!(block(&start, Some(&off)), Some(Block::Policy));
            assert_eq!(block(&start, Some(&other)), None, "disableAutoMode is Auto's, not bypass's");
            assert_eq!(block(&start, None), None);
        }
        assert_eq!(
            block(&in_worktree(Some(Timestamp(2))), Some(&off)),
            Some(Block::WorktreeRemoved),
            "the place first"
        );
    }

    #[test]
    fn a_launch_passes_the_flag_only_with_the_opt_in_and_nothing_blocking() {
        assert_eq!(BypassLaunch::resolve(false, None), BypassLaunch::OFF);
        assert_eq!(BypassLaunch::resolve(false, Some(Block::Policy)), BypassLaunch::OFF);
        assert!(BypassLaunch::OFF.args().is_empty());
        let on = BypassLaunch::resolve(true, None);
        assert_eq!(on.args(), vec![ALLOW_FLAG]);
        for b in [Block::WorktreeRemoved, Block::Policy] {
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
