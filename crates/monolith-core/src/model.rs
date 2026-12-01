//! The vendor-neutral domain model. No secrets are ever part of it.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::ids::{ItemId, ProfileId, ProjectId, ProviderId, SessionId, TaskId, Timestamp, TurnId, WorktreeId};

/// One signed-in vendor identity with its own config folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: ProfileId,
    pub provider_id: ProviderId,
    pub label: String,
    /// A CSS colour such as "#4f9fd5".
    pub color: String,
    /// The vendor config folder (CLAUDE_CONFIG_DIR); `None` for the adopted default login,
    /// which spawns with the variable unset.
    pub home_dir: Option<PathBuf>,
    pub identity_pin: Option<IdentityPin>,
    pub created_at: Timestamp,
}

/// What a profile's login looked like when it was added.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct IdentityPin {
    pub auth_method: String,
    pub config_directory: PathBuf,
    pub organization_id: Option<String>,
    /// Salted hash of the account e-mail, only if the CLI reports one.
    pub email_hash: Option<String>,
    pub pinned_at: Timestamp,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: ProjectId,
    /// The name shown in the UI (never empty). New projects start with the folder name.
    pub name: String,
    pub path: PathBuf,
    pub repo: Option<RepoInfo>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub root: PathBuf,
    pub branch: Option<String>,
    pub head: Option<String>,
}

/// A git worktree Monolith created for chats.
/// Worktrees the CLI made itself (`.claude\worktrees\*`) are never one of these.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub id: WorktreeId,
    pub project_id: ProjectId,
    /// The worktree's root folder (what `git worktree add` made).
    pub path: PathBuf,
    /// `monolith/<name>`.
    pub branch: String,
    /// The branch (or commit) the user picked to start from.
    pub base: String,
    /// The commit `base` named at creation: commits past the base count from it.
    pub base_commit: Option<String>,
    /// The checkout the project lives in (its git top level). Chats in the worktree may
    /// not edit it (deny rules).
    pub main_checkout: PathBuf,
    /// The project folder relative to `main_checkout` (empty at the top level): chats run
    /// in the same place inside the worktree ([`Worktree::chat_dir`]).
    pub subdir: String,
    /// The worktree's own port range, passed to its chats as `PORT`.
    pub ports: Option<PortRange>,
    pub created_at: Timestamp,
    /// When "Remove worktree…" removed the folder; its chats stay readable.
    pub removed_at: Option<Timestamp>,
}

impl Worktree {
    /// The folder chats in this worktree run in: the project's place inside it.
    pub fn chat_dir(&self) -> PathBuf {
        let mut dir = self.path.clone();
        for part in self.subdir.split(['\\', '/']).filter(|p| !p.is_empty() && *p != "." && *p != "..") {
            dir.push(part);
        }
        dir
    }

    pub fn is_removed(&self) -> bool {
        self.removed_at.is_some()
    }
}

/// Ports `start ..= start + count - 1`, reserved for one worktree's dev servers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PortRange {
    pub start: u16,
    pub count: u16,
}

impl PortRange {
    /// The last port of the range.
    pub fn end(&self) -> u16 {
        self.start.saturating_add(self.count.saturating_sub(1))
    }

    pub fn overlaps(&self, other: &PortRange) -> bool {
        self.start <= other.end() && other.start <= self.end()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BlockKind {
    Permission,
    Question,
    Auth,
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "state", content = "kind")]
pub enum SessionStatus {
    /// Process started; the vendor has not confirmed the session yet.
    Starting,
    /// No turn runs.
    Idle,
    Working,
    /// Waiting on the user (approval, question).
    Blocked(BlockKind),
    Exited,
    Failed,
}

/// A chat whose latest turn the CLI refused at a plan limit (`turnFailed` with `cause: "limit"`),
/// with nothing sent since: the window that refused it and when that window opens again, as the
/// turn's own `limit` says. It informs only (hard constraint 5).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LimitStop {
    /// When the window resets; `None` where the CLI did not say.
    pub resets_at: Option<Timestamp>,
    /// `five_hour`, `seven_day`, `seven_day_opus`, `credits`, …; `None` where the CLI did not say.
    pub window: Option<String>,
}

/// One vendor conversation of a Monolith session; a chat can move on to another one
/// and to another account.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct VendorSessionRef {
    pub vendor_session_id: String,
    pub transcript_path: Option<PathBuf>,
    pub started_at: Timestamp,
    /// The account whose folder holds the conversation. `None`: the session's own account; a
    /// move to another account names it on every ref it had ([`Session::moves`]).
    #[serde(default)]
    pub profile_id: Option<ProfileId>,
}

/// Where a move to another account stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum MoveState {
    /// Nothing ran in the new account yet: the first launch continues the conversation there.
    Pending,
    /// The CLI took the conversation in the new account.
    Done,
    /// The CLI did not fork it: the chat cannot go on until the move is undone.
    Failed,
}

/// "Continue in <account>": the chat goes on in another
/// account in place, the same row; its first launch there continues the conversation it had.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AccountMove {
    pub from: ProfileId,
    pub to: ProfileId,
    /// The accounts' names then: the divider keeps them after an account is renamed or removed.
    pub from_name: String,
    pub to_name: String,
    pub at: Timestamp,
    /// The seq of the chat's `accountMoved` event.
    pub seq: u64,
    /// The conversation the first launch in `to` forks; `None` when nothing had been said yet
    /// (it starts a conversation of its own there).
    pub source_vendor_session: Option<String>,
    /// The conversation id assigned in `to`.
    pub vendor_session: String,
    /// The chat's `started_identity` before the move (Undo puts it back).
    pub from_identity: Option<String>,
    pub state: MoveState,
    /// How many conversation refs the chat had before the move (Undo keeps those).
    pub refs_before: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: SessionId,
    pub provider_id: ProviderId,
    pub profile_id: ProfileId,
    pub project_id: ProjectId,
    pub worktree_id: Option<WorktreeId>,
    pub vendor_sessions: Vec<VendorSessionRef>,
    pub title: String,
    pub status: SessionStatus,
    pub parent_session_id: Option<SessionId>,
    pub created_at: Timestamp,
    pub archived: bool,
    /// The fingerprint of the profile's identity pin when the chat first launched (method,
    /// organization id and e-mail hash, hashed; never the e-mail). A launch under a pin with
    /// another fingerprint is refused (`chatIdentityChanged`). `None` when
    /// the profile had no pin.
    pub started_identity: Option<String>,
    /// Where this chat continues another one from ("Branch chat"), or the chat a summary
    /// was handed off from. `None` for every other chat. `parent_session_id` names the same
    /// parent.
    pub fork: Option<ForkOrigin>,
    /// The accounts the chat went on in, oldest first; the row's
    /// `profile_id` is the last one's `to`.
    #[serde(default)]
    pub moves: Vec<AccountMove>,
}

/// How a chat came from another one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ForkKind {
    /// "Branch chat": a new chat of the same account.
    Branch,
    /// A new chat started with a summary of another one: nothing of
    /// the parent's conversation is forked and none of its events are shown.
    HandOff,
}

/// The parent a chat continues from. A branch's first launch
/// forks the parent's Claude Code conversation (`--resume <parent conversation>
/// --fork-session --session-id <own>`, with `--resume-session-at <entry>` before
/// `--session-id` for a branch from an earlier answer), and its view shows the parent's stored
/// events up to `fork_point_seq` by reference, never copied (the parent's retention still
/// applies). A hand-off only names its parent.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ForkOrigin {
    pub parent: SessionId,
    pub parent_profile: ProfileId,
    /// The parent's Claude Code conversation the fork starts from (a canonical UUID).
    pub parent_vendor_session: String,
    /// The parent's last stored event that belongs to the branch: the parent's last one when
    /// the fork was taken (its latest fork launch), or, for a branch from an earlier answer
    /// ([`ForkOrigin::resume_at`]), the last event of the conversation it keeps, which no launch
    /// moves.
    pub fork_point_seq: u64,
    /// A branch from an earlier answer: the transcript entry (a UUID, as the CLI wrote it) the
    /// fork keeps the parent's conversation up to and including (`--resume-session-at`), the
    /// uuid of that answer's text. None for a fork of the whole conversation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume_at: Option<String>,
    /// The parent's title then: the divider still names it after the parent was deleted.
    pub parent_title: String,
    pub kind: ForkKind,
    pub at: Timestamp,
    /// The CLI did not fork (its init kept the parent's id): the chat was stopped before it
    /// could continue the parent's conversation, and its launches are refused from then on.
    #[serde(default)]
    pub failed: bool,
}

impl Session {
    /// The branch fork the next launch still has to make: this chat is a branch and has not
    /// run its own conversation yet (it still follows the id Monolith assigned, and the fork
    /// did not fail). Never for a hand-off, and never once the chat moved to another account
    /// (the move's own conversation is what launches then). Whether that conversation has a
    /// transcript is the caller's check.
    pub fn pending_fork(&self) -> Option<&ForkOrigin> {
        let fork = self.fork.as_ref().filter(|f| !f.failed && f.kind == ForkKind::Branch)?;
        if !self.moves.is_empty() {
            return None;
        }
        let first = self.vendor_sessions.first()?;
        let current = self.current_vendor_session()?;
        (first.vendor_session_id == current.vendor_session_id).then_some(fork)
    }

    /// The last move to another account while nothing ran in it yet.
    pub fn pending_move(&self) -> Option<&AccountMove> {
        self.moves.last().filter(|m| m.state == MoveState::Pending)
    }

    /// The conversation id Monolith assigned in the chat's current account: the last move's,
    /// else the first one of the chat.
    pub fn assigned_vendor(&self) -> Option<&str> {
        match self.moves.last() {
            Some(m) => Some(m.vendor_session.as_str()),
            None => self.vendor_sessions.first().map(|v| v.vendor_session_id.as_str()),
        }
    }

    /// The account whose folder holds a ref's conversation.
    pub fn account_of<'a>(&'a self, r: &'a VendorSessionRef) -> &'a ProfileId {
        r.profile_id.as_ref().unwrap_or(&self.profile_id)
    }

    /// The vendor conversation the session currently follows (the latest one).
    pub fn current_vendor_session(&self) -> Option<&VendorSessionRef> {
        self.vendor_sessions.last()
    }

    /// Records a vendor conversation the CLI reported in `profile`'s folder, keeping every
    /// transcript path seen (a conversation's folder moves with `/cd`
    /// and the CLI's own worktree tools). A new id, or a known id with a transcript path other
    /// than the latest one recorded for it, is appended, so the latest path wins and the
    /// earlier ones stay. Returns whether anything changed. `id` must already be checked.
    pub fn record_vendor_session(
        &mut self,
        id: &str,
        transcript_path: Option<PathBuf>,
        ts: Timestamp,
        profile: &ProfileId,
    ) -> bool {
        let same_id = self.current_vendor_session().is_some_and(|v| v.vendor_session_id == id);
        if same_id {
            let latest_path = self
                .vendor_sessions
                .iter()
                .rev()
                .filter(|v| v.vendor_session_id == id)
                .find_map(|v| v.transcript_path.as_ref());
            match &transcript_path {
                None => return false,
                Some(p) if latest_path == Some(p) => return false,
                Some(_) => {}
            }
        }
        self.vendor_sessions.push(VendorSessionRef {
            vendor_session_id: id.to_string(),
            transcript_path,
            started_at: ts,
            profile_id: Some(profile.clone()),
        });
        true
    }

    /// The chat goes on in `to`: every conversation it had
    /// names the account it lives in, the one assigned in `to` follows, and the identity is
    /// `to`'s. The move is pending until the CLI takes it; its `seq` is its stored event's.
    pub fn move_account(&mut self, to: Moving) {
        let from = self.profile_id.clone();
        for r in &mut self.vendor_sessions {
            r.profile_id.get_or_insert_with(|| from.clone());
        }
        let refs_before = u32::try_from(self.vendor_sessions.len()).unwrap_or(u32::MAX);
        self.vendor_sessions.push(VendorSessionRef {
            vendor_session_id: to.vendor_session.clone(),
            transcript_path: None,
            started_at: to.at,
            profile_id: Some(to.to.clone()),
        });
        let from_identity = std::mem::replace(&mut self.started_identity, to.identity);
        self.moves.push(AccountMove {
            from,
            to: to.to.clone(),
            from_name: to.from_name,
            to_name: to.to_name,
            at: to.at,
            seq: 0,
            source_vendor_session: to.source,
            vendor_session: to.vendor_session,
            from_identity,
            state: MoveState::Pending,
            refs_before,
        });
        self.profile_id = to.to;
    }

    /// Takes the last move back: the account, identity and conversations as they were
    /// before it. Only a pending or failed move; whether a message followed is the caller's
    /// check. Returns the move taken back.
    pub fn undo_move(&mut self) -> Option<AccountMove> {
        if !self.moves.last().is_some_and(|m| m.state != MoveState::Done) {
            return None;
        }
        let m = self.moves.pop()?;
        self.profile_id = m.from.clone();
        self.started_identity = m.from_identity.clone();
        self.vendor_sessions.truncate(m.refs_before as usize);
        Some(m)
    }
}

/// What [`Session::move_account`] needs.
#[derive(Clone, Debug)]
pub struct Moving {
    pub to: ProfileId,
    pub from_name: String,
    pub to_name: String,
    pub source: Option<String>,
    pub vendor_session: String,
    /// The target's identity fingerprint now (the chat's `started_identity` from here on).
    pub identity: Option<String>,
    pub at: Timestamp,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session() -> Session {
        Session {
            id: SessionId::new("s1"),
            provider_id: ProviderId::new("claude"),
            profile_id: ProfileId::new("ab12cd34"),
            project_id: ProjectId::new("p1"),
            worktree_id: None,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: "a".into(),
                transcript_path: None,
                started_at: Timestamp(1),
                profile_id: None,
            }],
            title: String::new(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: Some("pin-a".into()),
            fork: None,
            moves: Vec::new(),
        }
    }

    fn own() -> ProfileId {
        ProfileId::new("ab12cd34")
    }

    fn origin() -> ForkOrigin {
        ForkOrigin {
            parent: SessionId::new("s0"),
            parent_profile: ProfileId::new("ab12cd34"),
            parent_vendor_session: "0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e".into(),
            fork_point_seq: 12,
            resume_at: None,
            parent_title: "Fix login bug".into(),
            kind: ForkKind::Branch,
            at: Timestamp(5),
            failed: false,
        }
    }

    #[test]
    fn a_fork_is_pending_until_the_chat_runs_a_conversation_of_its_own() {
        let mut s = session();
        assert!(s.pending_fork().is_none(), "not a branch");
        s.fork = Some(origin());
        assert_eq!(s.pending_fork().map(|f| f.fork_point_seq), Some(12));
        // A path for the assigned conversation changes nothing.
        s.record_vendor_session("a", Some(PathBuf::from(r"C:\c\projects\x\a.jsonl")), Timestamp(6), &own());
        assert!(s.pending_fork().is_some());
        // The CLI moved on to another conversation (`/clear`, or an id it chose itself).
        s.record_vendor_session("b", None, Timestamp(7), &own());
        assert!(s.pending_fork().is_none());
        let mut failed = session();
        failed.fork = Some(ForkOrigin { failed: true, ..origin() });
        assert!(failed.pending_fork().is_none(), "a failed fork is never made again");
    }

    /// A fork of the whole conversation stores no entry; one from an earlier answer names it,
    /// and a row stored before the field reads as a whole fork.
    #[test]
    #[allow(clippy::unwrap_used)]
    fn a_branch_from_an_earlier_answer_names_its_entry() {
        let whole = serde_json::to_value(origin()).unwrap();
        assert!(whole.get("resumeAt").is_none());
        let entry = "00000000-0000-4000-8000-000000000049";
        let at = ForkOrigin { resume_at: Some(entry.into()), ..origin() };
        let stored = serde_json::to_value(&at).unwrap();
        assert_eq!(stored["resumeAt"], entry);
        assert_eq!(serde_json::from_value::<ForkOrigin>(stored).unwrap(), at);
        assert_eq!(serde_json::from_value::<ForkOrigin>(whole).unwrap().resume_at, None);
    }

    fn moving(to: &str, source: Option<&str>, assigned: &str) -> Moving {
        Moving {
            to: ProfileId::new(to),
            from_name: "Claude Work".into(),
            to_name: "Claude Personal".into(),
            source: source.map(str::to_string),
            vendor_session: assigned.into(),
            identity: Some(format!("pin-{to}")),
            at: Timestamp(9),
        }
    }

    #[test]
    #[allow(clippy::unwrap_used)]
    fn a_move_changes_the_account_in_place_and_undo_puts_it_back() {
        let mut s = session();
        s.record_vendor_session("b", None, Timestamp(2), &own());
        let before = s.clone();
        assert_eq!(s.assigned_vendor(), Some("a"));
        s.move_account(moving("ef56ab78", Some("b"), "c"));
        assert_eq!(s.profile_id, ProfileId::new("ef56ab78"));
        assert_eq!(s.started_identity.as_deref(), Some("pin-ef56ab78"));
        assert_eq!(s.current_vendor_session().map(|v| v.vendor_session_id.as_str()), Some("c"));
        assert_eq!(s.assigned_vendor(), Some("c"), "the id assigned in the new account");
        // Every conversation names the account whose folder holds it.
        let accounts: Vec<&str> = s.vendor_sessions.iter().map(|v| s.account_of(v).as_str()).collect();
        assert_eq!(accounts, ["ab12cd34", "ab12cd34", "ef56ab78"]);
        let m = s.pending_move().unwrap();
        assert_eq!((m.from.as_str(), m.source_vendor_session.as_deref(), m.refs_before), ("ab12cd34", Some("b"), 2));
        assert_eq!(m.from_identity.as_deref(), Some("pin-a"));

        let undone = s.undo_move().unwrap();
        assert_eq!(undone.to, ProfileId::new("ef56ab78"));
        assert_eq!(s.profile_id, before.profile_id);
        assert_eq!(s.started_identity, before.started_identity);
        assert!(s.moves.is_empty());
        assert_eq!(s.vendor_sessions.len(), 2);
        assert!(s.undo_move().is_none(), "nothing left to undo");

        // A move the CLI took stays; a failed one can be undone.
        s.move_account(moving("ef56ab78", None, "d"));
        s.moves[0].state = MoveState::Done;
        assert!(s.pending_move().is_none());
        assert!(s.undo_move().is_none());
        s.moves[0].state = MoveState::Failed;
        assert!(s.undo_move().is_some());
    }

    #[test]
    fn a_hand_off_and_a_moved_chat_have_no_branch_fork() {
        let mut s = session();
        s.fork = Some(ForkOrigin { kind: ForkKind::HandOff, parent_vendor_session: String::new(), ..origin() });
        assert!(s.pending_fork().is_none(), "a hand-off forks nothing");
        let mut b = session();
        b.fork = Some(origin());
        assert!(b.pending_fork().is_some());
        b.move_account(moving("ef56ab78", Some("0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e"), "c"));
        assert!(b.pending_fork().is_none(), "the move's own conversation launches");
        assert_eq!(serde_json::to_value(ForkKind::HandOff).ok(), Some(serde_json::json!("handOff")));
        assert_eq!(serde_json::to_value(MoveState::Pending).ok(), Some(serde_json::json!("pending")));
    }

    #[test]
    fn every_transcript_path_is_kept() {
        let mut s = session();
        assert!(
            !s.record_vendor_session("a", None, Timestamp(2), &own()),
            "the same id without a path changes nothing"
        );
        let first = PathBuf::from(r"C:\c\projects\C--repo\a.jsonl");
        let moved = PathBuf::from(r"C:\c\projects\C--repo--claude-worktrees-x\a.jsonl");
        assert!(s.record_vendor_session("a", Some(first.clone()), Timestamp(3), &own()));
        assert!(!s.record_vendor_session("a", Some(first.clone()), Timestamp(4), &own()), "seen already");
        assert!(s.record_vendor_session("a", Some(moved.clone()), Timestamp(5), &own()));
        // Moving back is a change again; both paths stay recorded.
        assert!(s.record_vendor_session("a", Some(first.clone()), Timestamp(6), &own()));
        let paths: Vec<_> = s.vendor_sessions.iter().filter_map(|v| v.transcript_path.clone()).collect();
        assert_eq!(paths, vec![first.clone(), moved, first]);
        // A new conversation follows, without a path yet.
        assert!(s.record_vendor_session("b", None, Timestamp(7), &own()));
        assert_eq!(s.current_vendor_session().map(|v| v.vendor_session_id.as_str()), Some("b"));
    }

    #[test]
    fn worktree_chats_run_at_the_projects_place_and_ports_overlap() {
        // The subfolder is stored with backslashes; the folder is this system's.
        let base =
            PathBuf::from(if cfg!(windows) { r"D:\dh\worktrees\abc\cedar-3f2" } else { "/dh/worktrees/abc/cedar-3f2" });
        let w = Worktree {
            id: WorktreeId::new("w1"),
            project_id: ProjectId::new("p1"),
            path: base.clone(),
            branch: "monolith/cedar-3f2".into(),
            base: "main".into(),
            base_commit: None,
            main_checkout: PathBuf::from(if cfg!(windows) { r"C:\src\repo" } else { "/src/repo" }),
            subdir: r"packages\app".into(),
            ports: Some(PortRange { start: 41000, count: 10 }),
            created_at: Timestamp(1),
            removed_at: None,
        };
        assert_eq!(w.chat_dir(), base.join("packages").join("app"));
        let top = Worktree { subdir: String::new(), ..w.clone() };
        assert_eq!(top.chat_dir(), top.path);
        let sneaky = Worktree { subdir: r"..\..\elsewhere".into(), ..w };
        assert_eq!(sneaky.chat_dir(), base.join("elsewhere"));
        let a = PortRange { start: 41000, count: 10 };
        assert_eq!(a.end(), 41009);
        assert!(a.overlaps(&PortRange { start: 41009, count: 10 }));
        assert!(!a.overlaps(&PortRange { start: 41010, count: 10 }));
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum TurnStatus {
    Running,
    Completed,
    Interrupted,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: TurnId,
    pub session_id: SessionId,
    pub seq: u64,
    pub status: TurnStatus,
    pub usage: Option<Usage>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum ItemKind {
    UserMessage,
    AgentMessage,
    Reasoning,
    Plan,
    ToolCall,
    FileChange,
    McpCall,
    Subagent,
    Notice,
    Other(String),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: ItemId,
    pub turn_id: Option<TurnId>,
    pub kind: ItemKind,
    /// Tolerant, vendor-shaped content.
    pub payload: serde_json::Value,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type", content = "value")]
pub enum BackgroundTaskKind {
    Shell,
    Subagent,
    Workflow,
    Monitor,
    Teammate,
    McpTask,
    Other(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum TaskState {
    Running,
    RequiresAction,
    Idle,
    Done,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BackgroundTask {
    pub id: TaskId,
    pub session_id: SessionId,
    pub kind: BackgroundTaskKind,
    pub title: String,
    pub state: TaskState,
    /// Only where the transport reports it.
    pub can_cancel: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Workflow {
    pub run_id: String,
    pub session_id: SessionId,
    pub name: String,
    pub status: String,
    /// Only when a documented source carries them.
    pub phases: Option<Vec<String>>,
    pub agent_count: u32,
    pub tokens: Option<u64>,
}

/// Token and cost counters. Cost is an API-equivalent estimate, not billed on a
/// subscription.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub cost_estimate_usd: Option<f64>,
    pub context_used_pct: Option<f64>,
}

/// The result of the vendor CLI's own status command (never read from credential files).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub logged_in: bool,
    /// e.g. "claude.ai", "api_key", "none".
    pub method: Option<String>,
    pub config_directory: Option<PathBuf>,
    pub expires_at: Option<Timestamp>,
    pub organization: Option<String>,
    /// The plan's plain word as the CLI names it ("max", "team"); nothing that names a person.
    pub plan: Option<String>,
}

/// Whose plan it is: what the lines about data terms and organizations depend on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PlanKind {
    Personal,
    Organization,
    Unknown,
}

/// A plan as the vendor's adapter maps its own word for it; nothing else reads that word.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AccountPlan {
    /// The vendor's word ("max", "team_premium").
    pub word: String,
    /// As people say it ("Max", "Team Premium").
    pub label: String,
    pub kind: PlanKind,
}

/// One vendor CLI install found on the machine.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct InstallCandidate {
    pub path: PathBuf,
    pub version: Option<String>,
    pub source: String,
    pub meets_gate: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Installation {
    pub candidates: Vec<InstallCandidate>,
    /// The install Monolith launches: the first one at or above the gate.
    pub selected: Option<PathBuf>,
    pub gate: String,
}
