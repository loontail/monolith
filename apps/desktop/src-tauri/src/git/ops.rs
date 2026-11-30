//! `git_op`: every operation the user starts.
//!
//! An operation is data. Before anything runs, its arguments are checked here (paths, names and
//! ids from the webview are never trusted), the repository is opened through the guard, the
//! classes it needs are taken, an answer is matched with the question it answers, the programs
//! the repository would run are asked about ([`super::programs`]), and the identity it acts as is
//! found. Then [`super::local`] runs it, and the answer carries the fresh state. A question comes
//! back before anything changed; a failure is a result in git's words, not an error.
//!
//! What reaches a remote ([`super::net`]) runs with Monolith's own prompt for what SSH asks
//! ([`super::prompts`]), and tells the repository's Git profile whether its sign-in worked.

use std::collections::BTreeSet;
use std::sync::Arc;

use monolith_adapter_claude::structured::UserAction;
use monolith_core::{GitProfileId, ProjectId};
use monolith_git::checks::{is_commit_id, plain_path, plain_ref_name};
use monolith_git::errors::{FailureCode, Ran, Verdict, classify};
use monolith_git::progress::Progress;
use monolith_git::remote_url::{AddressProblem, check_address};
use monolith_git::{GitError, Listener, ProcessUse, RunOut, locks};
use tauri::State;
use tauri::ipc::Channel;

use super::local::{self, Ctx, Fail, Outcome};
use super::read::detail;
use super::registry::{GitView, Opened};
use super::state::{Class, RunningOp};
use super::views::{
    GitFailure, GitOp, IgnoreWhat, OpAnswer, OpEvent, OpId, OpNeed, OpNote, OpResult, Picks, PublishTo, RepoDetail,
    RepoLevel, ResolveHow, SwitchTarget,
};
use super::{blocking, invalid, programs, protected};
use crate::runtime::{CommandError, Runtime};

/// Files one operation may name.
const MAX_PATHS: usize = 10_000;
/// The longest message.
const MAX_MESSAGE: usize = 1 << 20;
/// Lines one operation may pick.
const MAX_PICKS: usize = 200_000;
/// The longest resolved text.
const MAX_TEXT: usize = 64 << 20;

fn paths(list: &[String]) -> Result<(), CommandError> {
    if list.is_empty() || list.len() > MAX_PATHS {
        return Err(invalid("between 1 and 10000 files"));
    }
    list.iter().try_for_each(|p| path(p))
}

fn path(path: &str) -> Result<(), CommandError> {
    if plain_path(path.trim_end_matches('/')) { Ok(()) } else { Err(invalid("not a file of the repository")) }
}

/// A file Monolith may write: not one that holds an AI sign-in.
fn own(list: &[String]) -> Result<(), CommandError> {
    if list.iter().any(|p| protected(p)) {
        return Err(CommandError::refused("protected", "this file holds an AI sign-in and stays out"));
    }
    Ok(())
}

fn name(name: &str) -> Result<(), CommandError> {
    if plain_ref_name(name) { Ok(()) } else { Err(invalid("not a valid name")) }
}

fn oid(id: &str) -> Result<(), CommandError> {
    if is_commit_id(id) { Ok(()) } else { Err(invalid("not a commit id")) }
}

/// Commits one operation takes at most.
const MAX_COMMITS: usize = 100;

/// At least `least` commits and at most [`MAX_COMMITS`], each once.
fn commits(ids: &[String], least: usize) -> Result<(), CommandError> {
    if ids.len() < least || ids.len() > MAX_COMMITS {
        return Err(invalid("too few or too many commits"));
    }
    ids.iter().try_for_each(|id| oid(id))?;
    let once: BTreeSet<&String> = ids.iter().collect();
    if once.len() == ids.len() { Ok(()) } else { Err(invalid("a commit is named twice")) }
}

fn message(text: &str, empty: bool) -> Result<(), CommandError> {
    if text.len() > MAX_MESSAGE || text.contains('\0') {
        return Err(invalid("the message is too long or not text"));
    }
    if !empty && text.trim().is_empty() {
        return Err(invalid("a message is needed"));
    }
    Ok(())
}

pub(super) fn address(text: &str) -> Result<(), CommandError> {
    check_address(text).map(drop).map_err(|problem| {
        invalid(match problem {
            AddressProblem::Empty => "an address is needed",
            AddressProblem::NotAnAddress => "not an address of a repository",
            AddressProblem::Protocol => "this kind of address is not used here",
            AddressProblem::Secret => "an address never holds a password",
        })
    })
}

fn picks(p: &Picks) -> Result<(), CommandError> {
    let n = p.old.len() + p.new.len();
    if n == 0 || n > MAX_PICKS || p.old.contains(&0) || p.new.contains(&0) {
        return Err(invalid("not lines of the diff"));
    }
    Ok(())
}

fn worktree_path(path: &str) -> Result<(), CommandError> {
    if path.is_empty() || path.len() > 4096 || path.chars().any(char::is_control) || path.starts_with('-') {
        return Err(invalid("not a worktree"));
    }
    Ok(())
}

impl GitOp {
    /// The arguments are ones git may get.
    pub fn check(&self) -> Result<(), CommandError> {
        match self {
            GitOp::Stage { paths: p } => {
                paths(p)?;
                own(p)
            }
            GitOp::Unstage { paths: p } | GitOp::SubmoduleUpdate { paths: p } => paths(p),
            GitOp::MarkResolved { paths: p } | GitOp::ResolveAll { paths: p, .. } => {
                paths(p)?;
                own(p)
            }
            GitOp::StageLines { source, rev, picks: p }
            | GitOp::UnstageLines { source, rev, picks: p }
            | GitOp::DiscardLines { source, rev, picks: p } => {
                source.check()?;
                if rev.is_empty() || rev.len() > 128 || !rev.bytes().all(|b| b.is_ascii_alphanumeric()) {
                    return Err(invalid("not a version of the diff"));
                }
                picks(p)
            }
            GitOp::Discard { files } => {
                if files.is_empty() || files.len() > MAX_PATHS {
                    return Err(invalid("between 1 and 10000 files"));
                }
                files.iter().try_for_each(|f| {
                    path(&f.path)?;
                    f.from.as_deref().map_or(Ok(()), path)
                })
            }
            GitOp::Ignore {
                what: IgnoreWhat::File { path: p } | IgnoreWhat::Extension { path: p } | IgnoreWhat::Folder { path: p },
            }
            | GitOp::ResolveReset { path: p } => path(p),
            GitOp::RestoreFrom { commit, path: p } => {
                oid(commit)?;
                path(p)?;
                own(std::slice::from_ref(p))
            }
            GitOp::Commit { message: text, amend, .. } => message(text, *amend),
            GitOp::Fetch { remote } => remote.as_deref().map_or(Ok(()), name),
            GitOp::Prune { remote } | GitOp::RemoteRemove { name: remote } => name(remote),
            GitOp::Switch { to } => match to {
                SwitchTarget::Local { name: n } | SwitchTarget::Tag { name: n } => name(n),
                SwitchTarget::Remote { remote, name: n } => {
                    name(remote)?;
                    name(n)
                }
                SwitchTarget::Commit { id } => oid(id),
                SwitchTarget::Pr { number, .. } if *number == 0 => Err(invalid("not a pull request")),
                SwitchTarget::Pr { remote, .. } => name(remote),
            },
            GitOp::BranchCreate { name: n, start } => {
                name(n)?;
                start.as_deref().map_or(Ok(()), oid)
            }
            GitOp::BranchRename { from, to } | GitOp::RemoteRename { from, to } => {
                name(from)?;
                name(to)
            }
            GitOp::BranchDelete { name: n }
            | GitOp::BranchForward { name: n }
            | GitOp::BranchPush { name: n }
            | GitOp::BranchPull { name: n }
            | GitOp::TagDelete { name: n }
            | GitOp::Merge { name: n } => name(n),
            GitOp::BranchUpstream { name: n, upstream } => {
                name(n)?;
                upstream.as_ref().map_or(Ok(()), |u| {
                    name(&u.remote)?;
                    name(&u.branch)
                })
            }
            GitOp::Rebase { onto } => name(onto),
            GitOp::RemoteBranchDelete { remote, name: n }
            | GitOp::TagPush { remote, name: n }
            | GitOp::RemoteTagDelete { remote, name: n } => {
                name(remote)?;
                name(n)
            }
            GitOp::TagCreate { name: n, commit, message: text } => {
                name(n)?;
                oid(commit)?;
                text.as_deref().map_or(Ok(()), |t| message(t, false))
            }
            GitOp::RemoteAdd { name: n, address: a } | GitOp::RemoteAddress { name: n, address: a } => {
                name(n)?;
                address(a)
            }
            GitOp::RemoteCreate { to } => {
                name(&to.remote)?;
                let plain = |s: &str| !s.is_empty() && s.len() <= 255 && !s.chars().any(char::is_control);
                if !plain(&to.owner) || !monolith_hosts::create::valid_name(&to.name) {
                    return Err(invalid("not a repository's name"));
                }
                if to.description.chars().count() > monolith_hosts::create::MAX_DESCRIPTION {
                    return Err(invalid("the description is too long"));
                }
                Ok(())
            }
            GitOp::CherryPick { commit, onto } => {
                oid(commit)?;
                onto.as_deref().map_or(Ok(()), name)
            }
            GitOp::Revert { commit } | GitOp::Reset { commit, .. } => oid(commit),
            GitOp::CherryPickMany { commits: ids } | GitOp::RevertMany { commits: ids } => commits(ids, 1),
            GitOp::Squash { commits: ids, message: text } => {
                commits(ids, 2)?;
                message(text, false)
            }
            GitOp::Resolve { path: p, how } => {
                path(p)?;
                own(std::slice::from_ref(p))?;
                match how {
                    ResolveHow::Text { text, .. } if text.len() > MAX_TEXT => Err(invalid("the text is too long")),
                    _ => Ok(()),
                }
            }
            GitOp::StashPush { message: text, paths: p, .. } => {
                text.as_deref().map_or(Ok(()), |t| message(t, false))?;
                match p {
                    Some(p) => {
                        paths(p)?;
                        own(p)
                    }
                    None => Ok(()),
                }
            }
            GitOp::StashPop { oid: id } | GitOp::StashApply { oid: id } | GitOp::StashDrop { oid: id } => oid(id),
            GitOp::StashRename { oid: id, message: text } => {
                oid(id)?;
                message(text, false)
            }
            GitOp::StashBranch { oid: id, name: n } => {
                oid(id)?;
                name(n)
            }
            GitOp::WorktreeLock { path: p }
            | GitOp::WorktreeUnlock { path: p }
            | GitOp::WorktreeForget { path: p }
            | GitOp::WorktreeRemove { path: p, .. } => worktree_path(p),
            GitOp::Download { source } => source.check(),
            GitOp::StageAll
            | GitOp::UnstageAll
            | GitOp::DiscardAll
            | GitOp::Pull
            | GitOp::Push
            | GitOp::Publish
            | GitOp::ForcePush
            | GitOp::Proceed
            | GitOp::Skip
            | GitOp::Abort
            | GitOp::RemoveLock
            | GitOp::AllowLongPaths
            | GitOp::Undo
            | GitOp::Redo => Ok(()),
        }
    }

    /// What the operation holds while it runs.
    pub fn classes(&self) -> &'static [Class] {
        match self {
            GitOp::Fetch { .. }
            | GitOp::Prune { .. }
            | GitOp::Push
            | GitOp::ForcePush
            | GitOp::BranchPush { .. }
            | GitOp::RemoteBranchDelete { .. }
            | GitOp::TagPush { .. }
            | GitOp::RemoteTagDelete { .. }
            | GitOp::Download { .. } => &[Class::Net],
            // It moves a branch of its own; the files stay.
            GitOp::Publish | GitOp::BranchPull { .. } => &[Class::Net, Class::Refs],
            // A remote in the settings, and the push of a branch.
            GitOp::RemoteCreate { .. } => &[Class::Net, Class::Refs, Class::Config],
            GitOp::Pull | GitOp::SubmoduleUpdate { .. } => &[Class::Index, Class::Net],
            GitOp::Switch { to: SwitchTarget::Pr { .. } } => &[Class::Index, Class::Net, Class::Refs],
            // They change the repository's settings too.
            GitOp::BranchRename { .. }
            | GitOp::BranchDelete { .. }
            | GitOp::BranchUpstream { .. }
            | GitOp::RemoteAdd { .. }
            | GitOp::RemoteAddress { .. }
            | GitOp::RemoteRename { .. }
            | GitOp::RemoteRemove { .. } => &[Class::Refs, Class::Config],
            GitOp::BranchForward { .. }
            | GitOp::TagCreate { .. }
            | GitOp::TagDelete { .. }
            | GitOp::StashDrop { .. }
            | GitOp::StashRename { .. }
            | GitOp::WorktreeLock { .. }
            | GitOp::WorktreeUnlock { .. }
            | GitOp::WorktreeRemove { .. }
            | GitOp::WorktreeForget { .. }
            | GitOp::AllowLongPaths => &[Class::Refs],
            GitOp::Switch { .. }
            | GitOp::BranchCreate { .. }
            | GitOp::StashPush { .. }
            | GitOp::StashPop { .. }
            | GitOp::StashBranch { .. } => &[Class::Index, Class::Refs],
            GitOp::Stage { .. }
            | GitOp::StageAll
            | GitOp::Unstage { .. }
            | GitOp::UnstageAll
            | GitOp::StageLines { .. }
            | GitOp::UnstageLines { .. }
            | GitOp::DiscardLines { .. }
            | GitOp::Discard { .. }
            | GitOp::DiscardAll
            | GitOp::Ignore { .. }
            | GitOp::RestoreFrom { .. }
            | GitOp::Commit { .. }
            | GitOp::Merge { .. }
            | GitOp::Rebase { .. }
            | GitOp::CherryPick { .. }
            | GitOp::Revert { .. }
            | GitOp::CherryPickMany { .. }
            | GitOp::RevertMany { .. }
            | GitOp::Squash { .. }
            | GitOp::Reset { .. }
            | GitOp::Proceed
            | GitOp::Skip
            | GitOp::Abort
            | GitOp::Resolve { .. }
            | GitOp::ResolveReset { .. }
            | GitOp::ResolveAll { .. }
            | GitOp::MarkResolved { .. }
            | GitOp::StashApply { .. }
            | GitOp::RemoveLock
            | GitOp::Undo
            | GitOp::Redo => &[Class::Index],
        }
    }
}

impl OpAnswer {
    pub fn check(&self) -> Result<(), CommandError> {
        let sha = |s: &String| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
        match self {
            OpAnswer::Programs { shas } if shas.iter().all(sha) => Ok(()),
            OpAnswer::Programs { .. } => Err(invalid("not programs of the repository")),
            OpAnswer::Force { expected } => oid(expected),
            OpAnswer::Remote { name: n } => name(n),
            OpAnswer::Target { name: n } => name(n),
            OpAnswer::Host { host } => {
                let plain = !host.is_empty() && host.len() <= 255 && !host.chars().any(|c| c.is_control() || c == ' ');
                if plain { Ok(()) } else { Err(invalid("not a host")) }
            }
            OpAnswer::Publish { to: PublishTo::Address { address: a } } => address(a),
            OpAnswer::Publish { to: PublishTo::Host { owner, name: n, .. } } => {
                let plain = |s: &str| !s.is_empty() && s.len() <= 255 && !s.chars().any(char::is_control);
                if plain(owner) && plain(n) { Ok(()) } else { Err(invalid("not a repository's name")) }
            }
            OpAnswer::Mainline { parent: 0 } => Err(invalid("not a parent")),
            OpAnswer::Carry | OpAnswer::Stash | OpAnswer::Yes | OpAnswer::Mainline { .. } => Ok(()),
        }
    }
}

impl GitOp {
    /// It reaches a remote.
    pub fn network(&self) -> bool {
        matches!(
            self,
            GitOp::Fetch { .. }
                | GitOp::Prune { .. }
                | GitOp::Pull
                | GitOp::Push
                | GitOp::Publish
                | GitOp::RemoteCreate { .. }
                | GitOp::ForcePush
                | GitOp::BranchPush { .. }
                | GitOp::BranchPull { .. }
                | GitOp::RemoteBranchDelete { .. }
                | GitOp::TagPush { .. }
                | GitOp::RemoteTagDelete { .. }
                | GitOp::SubmoduleUpdate { .. }
                | GitOp::Download { .. }
                | GitOp::Switch { to: SwitchTarget::Pr { .. } }
        )
    }

    /// "Bring them along" and "Stash them" can clear what is in its way: it does not run in the
    /// middle of something unfinished, whose staged files a stash would take.
    pub fn carries(&self) -> bool {
        matches!(
            self,
            GitOp::Switch { .. }
                | GitOp::BranchCreate { .. }
                | GitOp::BranchForward { .. }
                | GitOp::Merge { .. }
                | GitOp::Pull
                | GitOp::Rebase { .. }
                | GitOp::CherryPick { .. }
                | GitOp::Revert { .. }
                | GitOp::CherryPickMany { .. }
                | GitOp::RevertMany { .. }
                | GitOp::StashPop { .. }
                | GitOp::StashApply { .. }
                | GitOp::Undo
                | GitOp::Redo
        )
    }

    /// Who it acts as: what makes commits has to be somebody, what reaches a remote signs in.
    fn process_use(&self) -> ProcessUse {
        if self.network() {
            return ProcessUse::Network;
        }
        match self {
            GitOp::Commit { .. }
            | GitOp::Merge { .. }
            | GitOp::Rebase { .. }
            | GitOp::CherryPick { .. }
            | GitOp::Revert { .. }
            | GitOp::CherryPickMany { .. }
            | GitOp::RevertMany { .. }
            | GitOp::Squash { .. }
            | GitOp::Proceed
            | GitOp::Skip
            | GitOp::StashPush { .. }
            | GitOp::TagCreate { message: Some(_), .. } => ProcessUse::Commit,
            _ => ProcessUse::Write,
        }
    }

    /// It moves HEAD or refs: the graph reads them again.
    fn moves_refs(&self) -> bool {
        !matches!(
            self,
            GitOp::Stage { .. }
                | GitOp::StageAll
                | GitOp::Unstage { .. }
                | GitOp::UnstageAll
                | GitOp::StageLines { .. }
                | GitOp::UnstageLines { .. }
                | GitOp::DiscardLines { .. }
                | GitOp::Discard { .. }
                | GitOp::DiscardAll
                | GitOp::Ignore { .. }
                | GitOp::RestoreFrom { .. }
                | GitOp::Resolve { .. }
                | GitOp::ResolveReset { .. }
                | GitOp::ResolveAll { .. }
                | GitOp::MarkResolved { .. }
                | GitOp::RemoveLock
                | GitOp::AllowLongPaths
                | GitOp::RemoteAdd { .. }
                | GitOp::RemoteAddress { .. }
        )
    }

    fn name(&self) -> &'static str {
        match self {
            GitOp::Stage { .. } => "stage",
            GitOp::StageAll => "stageAll",
            GitOp::Unstage { .. } => "unstage",
            GitOp::UnstageAll => "unstageAll",
            GitOp::StageLines { .. } => "stageLines",
            GitOp::UnstageLines { .. } => "unstageLines",
            GitOp::DiscardLines { .. } => "discardLines",
            GitOp::Discard { .. } => "discard",
            GitOp::DiscardAll => "discardAll",
            GitOp::Ignore { .. } => "ignore",
            GitOp::RestoreFrom { .. } => "restoreFrom",
            GitOp::Commit { amend: true, .. } => "amend",
            GitOp::Commit { .. } => "commit",
            GitOp::Fetch { .. } => "fetch",
            GitOp::Prune { .. } => "prune",
            GitOp::Pull => "pull",
            GitOp::Push => "push",
            GitOp::Publish => "publish",
            GitOp::ForcePush => "forcePush",
            GitOp::Switch { .. } => "switch",
            GitOp::BranchCreate { .. } => "branchCreate",
            GitOp::BranchRename { .. } => "branchRename",
            GitOp::BranchDelete { .. } => "branchDelete",
            GitOp::BranchForward { .. } => "branchForward",
            GitOp::BranchUpstream { .. } => "branchUpstream",
            GitOp::BranchPush { .. } => "branchPush",
            GitOp::BranchPull { .. } => "branchPull",
            GitOp::RemoteBranchDelete { .. } => "remoteBranchDelete",
            GitOp::TagCreate { .. } => "tagCreate",
            GitOp::TagDelete { .. } => "tagDelete",
            GitOp::TagPush { .. } => "tagPush",
            GitOp::RemoteTagDelete { .. } => "remoteTagDelete",
            GitOp::RemoteAdd { .. } => "remoteAdd",
            GitOp::RemoteCreate { .. } => "remoteCreate",
            GitOp::RemoteAddress { .. } => "remoteAddress",
            GitOp::RemoteRename { .. } => "remoteRename",
            GitOp::RemoteRemove { .. } => "remoteRemove",
            GitOp::Merge { .. } => "merge",
            GitOp::Rebase { .. } => "rebase",
            GitOp::CherryPick { .. } => "cherryPick",
            GitOp::Revert { .. } => "revert",
            GitOp::CherryPickMany { .. } => "cherryPickMany",
            GitOp::RevertMany { .. } => "revertMany",
            GitOp::Squash { .. } => "squash",
            GitOp::Reset { .. } => "reset",
            GitOp::Proceed => "continue",
            GitOp::Skip => "skip",
            GitOp::Abort => "abort",
            GitOp::Resolve { .. } => "resolve",
            GitOp::ResolveReset { .. } => "resolveReset",
            GitOp::ResolveAll { .. } => "resolveAll",
            GitOp::MarkResolved { .. } => "markResolved",
            GitOp::StashPush { .. } => "stashPush",
            GitOp::StashPop { .. } => "stashPop",
            GitOp::StashApply { .. } => "stashApply",
            GitOp::StashDrop { .. } => "stashDrop",
            GitOp::StashRename { .. } => "stashRename",
            GitOp::StashBranch { .. } => "stashBranch",
            GitOp::WorktreeLock { .. } => "worktreeLock",
            GitOp::WorktreeUnlock { .. } => "worktreeUnlock",
            GitOp::WorktreeRemove { .. } => "worktreeRemove",
            GitOp::WorktreeForget { .. } => "worktreeForget",
            GitOp::SubmoduleUpdate { .. } => "submoduleUpdate",
            GitOp::RemoveLock => "removeLock",
            GitOp::AllowLongPaths => "allowLongPaths",
            GitOp::Download { .. } => "download",
            GitOp::Undo => "undo",
            GitOp::Redo => "redo",
        }
    }
}

/// The answer is one to the question.
fn answers(answer: &OpAnswer, need: &OpNeed) -> bool {
    match (answer, need) {
        (OpAnswer::Programs { shas }, OpNeed::Programs { items }) => {
            let (given, asked): (BTreeSet<&String>, BTreeSet<&String>) =
                (shas.iter().collect(), items.iter().map(|i| &i.sha).collect());
            given == asked
        }
        (OpAnswer::Carry | OpAnswer::Stash, OpNeed::Overwritten { .. }) => true,
        (
            OpAnswer::Yes,
            OpNeed::Discard { .. }
            | OpNeed::Unmerged { .. }
            | OpNeed::Markers { .. }
            | OpNeed::ResetHard { .. }
            | OpNeed::WorktreeChecks(_),
        ) => true,
        (OpAnswer::Mainline { parent }, OpNeed::MergeParent { parents }) => (*parent as usize) <= parents.len(),
        (OpAnswer::Remote { name }, OpNeed::ChooseRemote { remotes }) => remotes.contains(name),
        (OpAnswer::Target { name }, OpNeed::PushTarget { options }) => options.contains(name),
        (OpAnswer::Host { host }, OpNeed::PushHost { host: asked, .. }) => host.eq_ignore_ascii_case(asked),
        (OpAnswer::Force { expected }, OpNeed::ForcePush { expected: seen, .. }) => expected == seen,
        (OpAnswer::Publish { .. }, OpNeed::Publish) | (OpAnswer::Yes, OpNeed::RemoteDelete { .. }) => true,
        _ => false,
    }
}

pub use super::prompts::Sink;

/// Hands what the runs of an operation say about their progress to the view.
struct Events<'a>(&'a (dyn Fn(OpEvent) + Sync));

impl Listener for Events<'_> {
    fn progress(&self, progress: Progress) {
        let event = match progress {
            Progress::Phase { phase, percent } => {
                OpEvent::Progress { phase: Some(phase), percent: Some(percent), line: None }
            }
            Progress::Line(line) => OpEvent::Progress { phase: None, percent: None, line: Some(line) },
        };
        (self.0)(event);
    }

    fn ran(&self, _: &RunOut) {}
}

/// The fresh state, unless git cannot say it.
fn fresh(rt: &Runtime, view: &GitView, repo: &str) -> Result<RepoDetail, CommandError> {
    // A write may have changed what the checkout is.
    let o = view.open(rt, repo)?;
    detail(rt, view, &o, RepoLevel::Full)
}

/// What git said, as the strip says it; or the question it is.
fn failure(o: &Opened, op: &GitOp, running: &RunningOp<'_>, e: &GitError) -> Result<GitFailure, OpNeed> {
    let line = e.line();
    let (code, subject, files) = match e {
        GitError::Failed { stderr, .. } => {
            let hooks: Vec<String> = local::act_of(op)
                .and_then(|act| o.git.hooks(o.dir(), act.hooks()).ok())
                .map(|h| h.present.into_iter().map(|(name, _)| name).collect())
                .unwrap_or_default();
            let lock_age = locks::index_lock_age(&o.checkout.roots.git_dir);
            match classify(&Ran { stdout: "", stderr, hooks: &hooks, lock_age }) {
                Verdict::Failed(f) => (f.code.as_str().to_string(), f.subject, f.files),
                Verdict::Overwritten { files, untracked } => return Err(OpNeed::Overwritten { files, untracked }),
            }
        }
        GitError::Timeout(_) => ("timeout".to_string(), None, Vec::new()),
        GitError::TooMuchOutput(_) => ("tooMuchOutput".to_string(), None, Vec::new()),
        _ => ("failed".to_string(), None, Vec::new()),
    };
    Ok(GitFailure { code, subject, files, line, output: running.has_output(), op: running.id })
}

/// Tells the repository's Git profile whether a run that reached a remote could sign in (`code`:
/// how it failed, if it did); one that did lets the background fetch go there again.
fn note_sign_in(rt: &Runtime, o: &Opened, code: Option<&str>) {
    let branch = monolith_git::identity::branch_of(&o.checkout.roots);
    match code.map(|c| FailureCode::ALL.into_iter().find(|f| f.as_str() == c)) {
        None => {}
        Some(Some(code)) if code.signed_in() == Some(true) => {}
        Some(Some(code)) if code.signed_in() == Some(false) => {
            rt.git_identities.note_failure(&o.git, &o.checkout, branch.as_deref(), code);
            return;
        }
        // It never got that far, or says nothing of the sign-in.
        Some(_) => return,
    }
    rt.git_identities.note_success(&o.git, &o.checkout, branch.as_deref());
    rt.git.fetcher().signed_in(o);
}

pub(crate) fn run_op(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    op: &GitOp,
    answer: Option<&OpAnswer>,
    events: &Sink,
) -> Result<OpResult, CommandError> {
    op.check()?;
    answer.map_or(Ok(()), OpAnswer::check)?;
    let o = view.open(rt, repo)?;
    if let GitOp::WorktreeRemove { path, confirmed } = op {
        return worktree_remove(rt, view, repo, op, path, confirmed, answer);
    }
    let _busy = rt.git.begin(&o.checkout.roots, op.classes())?;
    // An answer is one to the question this operation asked, a short while ago; it comes with
    // the answers to the questions it asked before that one.
    let mut given: Vec<OpAnswer> = Vec::new();
    let mut asked: Option<OpNeed> = None;
    if let Some(answer) = answer {
        let open = rt.git.answered(repo, op).filter(|open| answers(answer, &open.need));
        let open = open.ok_or_else(|| invalid("this answer is to no question"))?;
        given = open.answers;
        given.retain(|a| std::mem::discriminant(a) != std::mem::discriminant(answer));
        given.push(answer.clone());
        asked = Some(open.need);
    }
    let running = rt.git.ops().start();
    events(OpEvent::Started { id: running.id, cancellable: true });
    let ask = |need: OpNeed| {
        rt.git.ask(repo, op, &need, &given);
        Ok(OpResult::Need { need })
    };
    if let Some(act) = local::act_of(op) {
        let missing = programs::Unaccepted::of(rt, &o, op, act, local::skips_hooks(op))?;
        // Allow accepts what its dialog showed: a program that is new or another one since is
        // asked about again, never run unseen.
        let shown = match (answer, &asked) {
            (Some(OpAnswer::Programs { .. }), Some(OpNeed::Programs { items })) => {
                items.iter().map(|i| (i.name.as_str(), i.sha.as_str())).collect()
            }
            _ => BTreeSet::new(),
        };
        if !missing.is_empty() {
            if missing.all_seen(rt, &o.checkout, &shown) {
                missing.accept(rt, &o.checkout)?;
            } else {
                return ask(OpNeed::Programs { items: missing.shown(rt, &o.checkout) });
            }
        }
    }
    let mut identity = rt.git.identity(&o.git, &o.checkout.roots, op.process_use())?;
    // What SSH asks for an operation the user started is asked in the window that started it.
    let _prompt = match op.network() {
        true => match rt.git.prompts().open(running.id, Arc::clone(events)) {
            Ok(session) => {
                identity.env.push(session.env());
                Some(session)
            }
            Err(e) => {
                tracing::warn!(error = %e, "SSH asks nothing for this operation");
                None
            }
        },
        false => None,
    };
    let listener = Events(&**events);
    let ctx =
        Ctx { rt, view, o: &o, repo, name: op.name(), running: &running, identity: &identity, listener: &listener };
    let carried = local::Answers(&given).carry().is_some();
    let head = o.git.commit_of(o.dir(), "HEAD").map_err(super::git_error)?;
    let result = match local::run(&ctx, op, local::Answers(&given)) {
        Ok(Outcome::Need(need)) => return ask(need),
        Ok(Outcome::Done { note }) => {
            if op.network() {
                note_sign_in(rt, &o, None);
            }
            rt.git.upkeep_later(&o.git, &o.checkout.roots);
            let detail = fresh(rt, view, repo)?;
            let refs_moved = op.moves_refs();
            // What the move of HEAD left behind.
            let moved = detail.brief.head.oid != head;
            let behind = (moved && !detail.submodules_behind.is_empty())
                .then(|| OpNote::Submodules { paths: detail.submodules_behind.clone() });
            OpResult::Done { detail, refs_moved, note: note.or(behind) }
        }
        Err(Fail::Command(e)) => return Err(e),
        Err(Fail::Git(GitError::Cancelled { .. })) => OpResult::Cancelled { detail: fresh(rt, view, repo)? },
        Err(Fail::Git(e)) => match failure(&o, op, &running, &e) {
            Ok(failure) => {
                if op.network() {
                    note_sign_in(rt, &o, Some(&failure.code));
                }
                OpResult::Failed { failure, detail: fresh(rt, view, repo).ok() }
            }
            // In the way once more after the changes were put aside (what is there no stash
            // takes), or in the way of what cannot take them along: the files are named.
            Err(OpNeed::Overwritten { files, untracked }) if carried || !op.carries() => {
                let mut all = files;
                all.extend(untracked);
                let failure = GitFailure {
                    code: FailureCode::Failed.as_str().into(),
                    subject: all.first().cloned(),
                    line: e.line(),
                    files: all,
                    output: running.has_output(),
                    op: running.id,
                };
                OpResult::Failed { failure, detail: fresh(rt, view, repo).ok() }
            }
            Err(need) => return ask(need),
        },
        Err(Fail::Code { code, files, line }) => {
            let failure = GitFailure {
                code: code.as_str().to_string(),
                subject: files.first().cloned(),
                files,
                line,
                output: false,
                op: running.id,
            };
            OpResult::Failed { failure, detail: fresh(rt, view, repo).ok() }
        }
        Err(Fail::Host { code, subject, line }) => {
            let failure =
                GitFailure { code: code.to_string(), subject, files: Vec::new(), line, output: false, op: running.id };
            OpResult::Failed { failure, detail: fresh(rt, view, repo).ok() }
        }
    };
    Ok(result)
}
/// A worktree goes, after the dialog of its checks; the removal takes the classes itself.
fn worktree_remove(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    op: &GitOp,
    path: &str,
    confirmed: &[String],
    answer: Option<&OpAnswer>,
) -> Result<OpResult, CommandError> {
    let o = view.open(rt, repo)?;
    let rows = o.entry.projects().iter().flat_map(|p| super::registry::worktree_rows(rt, p)).collect::<Vec<_>>();
    let row =
        rows.into_iter().find(|w| monolith_git::same_path(&w.path, std::path::Path::new(path)) && !w.is_removed());
    if let Some(answer) = answer {
        let asked = rt.git.answered(repo, op).filter(|open| answers(answer, &open.need));
        if asked.is_none() {
            return Err(invalid("this answer is to no question"));
        }
    } else {
        let check = match &row {
            Some(w) => crate::worktrees::check_blocking(rt, &w.id)?,
            None => crate::worktrees::check_listed(rt, view, repo, path)?,
        };
        let need = OpNeed::WorktreeChecks(Box::new(check));
        rt.git.ask(repo, op, &need, &[]);
        return Ok(OpResult::Need { need });
    }
    match &row {
        Some(w) => {
            crate::worktrees::remove_blocking(rt, &w.id, confirmed)?;
        }
        None => crate::worktrees::remove_listed(rt, view, repo, path, confirmed)?,
    }
    Ok(OpResult::Done { detail: fresh(rt, view, repo)?, refs_moved: true, note: None })
}

/// An operation in a repository, on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_op(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    op: GitOp,
    answer: Option<OpAnswer>,
    on_event: Channel<OpEvent>,
) -> Result<OpResult, CommandError> {
    let by = UserAction::clicked("git_op");
    // Both may give a repository the profile its e-mail is of.
    let assigns = matches!(op.process_use(), ProcessUse::Commit | ProcessUse::Network);
    let (held, view) = (Arc::clone(&rt), Arc::clone(&view));
    let events: Sink = Arc::new(move |event: OpEvent| drop(on_event.send(event)));
    let done = blocking(move || run_op(&held, &view, &repo, &op, answer.as_ref(), &events)).await;
    if assigns {
        // The first commit of a repository may give it the profile its e-mail is of.
        let chats = rt.sessions.all();
        // A chat that is starting lets this wait.
        tauri::async_runtime::spawn(async move {
            for live in chats {
                live.chat.follow_tool_env(&by).await;
            }
        });
    }
    done
}

/// Stops a running operation, on the user's click. One that ended is no error.
#[tauri::command]
#[specta::specta]
pub async fn git_op_cancel(rt: State<'_, Arc<Runtime>>, op: OpId) -> Result<(), CommandError> {
    rt.git.ops().cancel(op);
    Ok(())
}

/// What an operation of this run printed (its last 16 KiB, text only).
#[tauri::command]
#[specta::specta]
pub async fn git_output(rt: State<'_, Arc<Runtime>>, op: OpId) -> Result<String, CommandError> {
    rt.git
        .ops()
        .output(op)
        .ok_or_else(|| CommandError::refused("gone", "the output of this operation is not kept any more"))
}

/// The user's answer to what SSH asks for an operation (`None`: Cancel), on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_prompt_answer(
    rt: State<'_, Arc<Runtime>>,
    id: u64,
    answer: Option<String>,
) -> Result<(), CommandError> {
    rt.git.prompts().answer(id, answer)
}

/// Clones a repository into the project's folder, on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_clone(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
    url: String,
    profile: Option<GitProfileId>,
    on_event: Channel<OpEvent>,
) -> Result<OpResult, CommandError> {
    let by = UserAction::clicked("git_clone");
    let (held, view) = (Arc::clone(&rt), Arc::clone(&view));
    let events: Sink = Arc::new(move |event: OpEvent| drop(on_event.send(event)));
    let done = blocking(move || {
        address(&url)?;
        if profile.as_ref().is_some_and(|p| !p.is_valid()) {
            return Err(invalid("not a Git profile"));
        }
        super::net::clone(&held, &view, &project, &url, profile.as_ref(), &events)
    })
    .await;
    // The new repository has its Git profile at once.
    let chats = rt.sessions.all();
    tauri::async_runtime::spawn(async move {
        for live in chats {
            live.chat.follow_tool_env(&by).await;
        }
    });
    done
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::views::{ChangeGroup, DiffSource, DiscardFile, ResetMode, ResolveSide};

    fn id() -> String {
        "a".repeat(40)
    }

    fn code(op: GitOp) -> Option<String> {
        op.check().err().and_then(|e| e.code)
    }

    fn up(remote: &str, branch: &str) -> crate::git::views::UpstreamTo {
        crate::git::views::UpstreamTo { remote: remote.into(), branch: branch.into() }
    }

    #[test]
    fn what_the_webview_names_is_checked_before_anything_runs() {
        let unstaged = || DiffSource::Unstaged { path: "a.txt".into(), from: None };
        let picked = |old: Vec<u32>, new: Vec<u32>| Picks { old, new };
        for op in [
            GitOp::Stage { paths: vec!["src/a.rs".into(), "new folder/".into()] },
            // A file's name, never an option: paths go after `--`, in `<rev>:<path>` or on stdin.
            GitOp::Stage { paths: vec!["-x".into()] },
            GitOp::StageAll,
            GitOp::StageLines { source: unstaged(), rev: "ab12".into(), picks: picked(vec![1], vec![]) },
            GitOp::Discard {
                files: vec![DiscardFile {
                    path: "b".into(),
                    from: Some("a".into()),
                    group: ChangeGroup::Staged,
                    untracked: false,
                }],
            },
            GitOp::Commit { message: String::new(), amend: true, skip_hooks: false },
            GitOp::Fetch { remote: None },
            GitOp::Switch { to: SwitchTarget::Commit { id: id() } },
            GitOp::BranchCreate { name: "feature/x".into(), start: Some(id()) },
            GitOp::BranchUpstream { name: "feature/x".into(), upstream: Some(up("my/fork", "feature/x")) },
            GitOp::BranchUpstream { name: "feature/x".into(), upstream: None },
            GitOp::BranchPush { name: "feature/x".into() },
            GitOp::BranchPull { name: "feature/x".into() },
            GitOp::RemoteAdd { name: "origin".into(), address: "git@h:o/r.git".into() },
            GitOp::Reset { commit: id(), mode: ResetMode::Hard },
            GitOp::CherryPickMany { commits: vec![id()] },
            GitOp::RevertMany { commits: vec![id(), "b".repeat(40)] },
            GitOp::Squash { commits: vec![id(), "b".repeat(40)], message: "both".into() },
            GitOp::ResolveAll { how: ResolveSide::Current, paths: vec!["a".into()] },
            GitOp::StashPush { message: None, paths: None, staged: false },
            GitOp::WorktreeLock { path: r"D:\wt\x".into() },
            GitOp::Undo,
        ] {
            assert_eq!(code(op.clone()), None, "{op:?}");
        }
        for op in [
            GitOp::Stage { paths: vec![] },
            GitOp::Stage { paths: vec!["../outside".into()] },
            GitOp::Unstage { paths: vec!["a\nb".into()] },
            GitOp::StageLines { source: unstaged(), rev: "a b".into(), picks: picked(vec![1], vec![]) },
            GitOp::StageLines { source: unstaged(), rev: "ab".into(), picks: picked(vec![], vec![]) },
            GitOp::DiscardLines { source: unstaged(), rev: "ab".into(), picks: picked(vec![0], vec![]) },
            GitOp::StageLines {
                source: DiffSource::Commit { id: "HEAD".into(), path: "a".into(), from: None },
                rev: "ab".into(),
                picks: picked(vec![1], vec![]),
            },
            GitOp::Discard { files: vec![] },
            GitOp::Commit { message: " \n".into(), amend: false, skip_hooks: false },
            GitOp::Commit { message: "a\0b".into(), amend: false, skip_hooks: false },
            GitOp::Fetch { remote: Some("--upload-pack=x".into()) },
            GitOp::Switch { to: SwitchTarget::Commit { id: "main".into() } },
            GitOp::Switch { to: SwitchTarget::Pr { remote: "origin".into(), number: 0 } },
            GitOp::Switch { to: SwitchTarget::Pr { remote: "-x".into(), number: 1 } },
            GitOp::BranchCreate { name: "a..b".into(), start: None },
            GitOp::BranchCreate { name: "x".into(), start: Some("main".into()) },
            GitOp::BranchRename { from: "a".into(), to: "-b".into() },
            GitOp::BranchUpstream { name: "-x".into(), upstream: None },
            GitOp::BranchUpstream { name: "x".into(), upstream: Some(up("--all", "main")) },
            GitOp::BranchUpstream { name: "x".into(), upstream: Some(up("origin", "a..b")) },
            GitOp::BranchPush { name: "--force".into() },
            GitOp::BranchPull { name: "a b".into() },
            GitOp::TagCreate { name: "v 1".into(), commit: id(), message: None },
            GitOp::RemoteAdd { name: "origin".into(), address: "ext::sh -c evil".into() },
            GitOp::RemoteAddress { name: "origin".into(), address: "https://me:pw@h/x".into() },
            GitOp::Merge { name: "--no-verify".into() },
            GitOp::Rebase { onto: "-i".into() },
            GitOp::CherryPick { commit: "HEAD~1".into(), onto: None },
            GitOp::CherryPickMany { commits: vec![] },
            GitOp::CherryPickMany { commits: vec!["HEAD".into()] },
            GitOp::RevertMany { commits: vec![id(), id()] },
            GitOp::RevertMany { commits: vec![id(); 101] },
            GitOp::Squash { commits: vec![id()], message: "one".into() },
            GitOp::Squash { commits: vec![id(), "b".repeat(40)], message: " \n".into() },
            GitOp::StashDrop { oid: "stash@{0}".into() },
            GitOp::StashRename { oid: id(), message: String::new() },
            GitOp::WorktreeRemove { path: "-f".into(), confirmed: vec![] },
            GitOp::RestoreFrom { commit: id(), path: "C:/x".into() },
            // The top folder itself, which would stage everything in it, and git's own folder.
            GitOp::Stage { paths: vec![".".into()] },
            GitOp::Stage { paths: vec!["./".into()] },
            GitOp::MarkResolved { paths: vec!["src/.".into()] },
            GitOp::RestoreFrom { commit: id(), path: ".git/config".into() },
            GitOp::RestoreFrom { commit: id(), path: "sub/.GIT./config".into() },
            GitOp::Discard {
                files: vec![DiscardFile {
                    path: ".git".into(),
                    from: None,
                    group: ChangeGroup::Unstaged,
                    untracked: true,
                }],
            },
            GitOp::Ignore { what: IgnoreWhat::Folder { path: "git~1/".into() } },
        ] {
            assert_eq!(code(op.clone()).as_deref(), Some("invalid"), "{op:?}");
        }
        for op in [
            GitOp::Stage { paths: vec!["sub/.credentials.json".into()] },
            GitOp::RestoreFrom { commit: id(), path: ".claude.json".into() },
            GitOp::MarkResolved { paths: vec![".CREDENTIALS.JSON".into()] },
            GitOp::StashPush { message: None, paths: Some(vec![".credentials.json".into()]), staged: false },
        ] {
            assert_eq!(code(op.clone()).as_deref(), Some("protected"), "{op:?}");
        }
        // Taking a protected file back out is never refused.
        assert_eq!(code(GitOp::Unstage { paths: vec![".credentials.json".into()] }), None);
    }

    #[test]
    fn answers_are_checked_too() {
        assert!(OpAnswer::Programs { shas: vec!["ab".repeat(32)] }.check().is_ok());
        assert!(OpAnswer::Programs { shas: vec!["x".into()] }.check().is_err());
        assert!(OpAnswer::Force { expected: "HEAD".into() }.check().is_err());
        assert!(OpAnswer::Mainline { parent: 0 }.check().is_err());
        assert!(OpAnswer::Mainline { parent: 2 }.check().is_ok());
        assert!(OpAnswer::Host { host: "a b".into() }.check().is_err());
        assert!(OpAnswer::Target { name: "origin/main".into() }.check().is_ok());
        let address = |a: &str| OpAnswer::Publish { to: PublishTo::Address { address: a.into() } }.check();
        assert!(address("https://h/o/r").is_ok() && address("--x").is_err());
    }

    #[test]
    fn an_answer_fits_its_question_only() {
        use crate::git::views::{ParentRef, ProgramKind, RepoProgram};
        let program = |sha: &str| RepoProgram {
            kind: ProgramKind::Hook,
            name: "pre-commit".into(),
            detail: String::new(),
            sha: sha.into(),
            changed: false,
        };
        let asked = OpNeed::Programs { items: vec![program(&"a".repeat(64)), program(&"b".repeat(64))] };
        let shas = |list: &[&str]| OpAnswer::Programs { shas: list.iter().map(|s| s.repeat(64)).collect() };
        assert!(answers(&shas(&["b", "a"]), &asked));
        assert!(!answers(&shas(&["a"]), &asked), "all of them or none");
        assert!(!answers(&shas(&["a", "b", "c"]), &asked));
        assert!(!answers(&OpAnswer::Yes, &asked));
        let parents = OpNeed::MergeParent {
            parents: vec![ParentRef { id: id(), subject: "a".into() }, ParentRef { id: id(), subject: "b".into() }],
        };
        assert!(answers(&OpAnswer::Mainline { parent: 2 }, &parents));
        assert!(!answers(&OpAnswer::Mainline { parent: 3 }, &parents));
        let in_the_way = OpNeed::Overwritten { files: vec!["a".into()], untracked: vec![] };
        assert!(answers(&OpAnswer::Carry, &in_the_way) && answers(&OpAnswer::Stash, &in_the_way));
        assert!(!answers(&OpAnswer::Yes, &in_the_way));
        assert!(!answers(&OpAnswer::Carry, &OpNeed::Publish), "a question of the network is not answered by a carry");
        // The network's questions take their own answers, of what was asked.
        let remotes = OpNeed::ChooseRemote { remotes: vec!["origin".into(), "fork".into()] };
        assert!(answers(&OpAnswer::Remote { name: "fork".into() }, &remotes));
        assert!(!answers(&OpAnswer::Remote { name: "elsewhere".into() }, &remotes));
        let target = OpNeed::PushTarget { options: vec!["origin/fix".into(), "origin/main".into()] };
        assert!(answers(&OpAnswer::Target { name: "origin/main".into() }, &target));
        assert!(!answers(&OpAnswer::Target { name: "origin/other".into() }, &target));
        let host =
            OpNeed::PushHost { host: "h.example".into(), fetch_host: None, address: String::new(), rewritten: true };
        assert!(answers(&OpAnswer::Host { host: "H.example".into() }, &host));
        assert!(!answers(&OpAnswer::Host { host: "other.example".into() }, &host));
        let force = OpNeed::ForcePush {
            upstream: "origin/main".into(),
            expected: id(),
            theirs: vec![],
            more: false,
            is_default: true,
        };
        assert!(answers(&OpAnswer::Force { expected: id() }, &force));
        assert!(!answers(&OpAnswer::Force { expected: "b".repeat(40) }, &force), "a lease of what was seen only");
        let publish = OpAnswer::Publish { to: PublishTo::Address { address: "https://h/o/r".into() } };
        assert!(answers(&publish, &OpNeed::Publish) && !answers(&publish, &host));
        assert!(answers(&OpAnswer::Yes, &OpNeed::RemoteDelete { remote: "o".into(), name: "x".into() }));
    }

    #[test]
    fn what_reaches_a_remote_signs_in_as_a_network_run() {
        for op in [GitOp::Fetch { remote: None }, GitOp::Pull, GitOp::Push, GitOp::Publish, GitOp::ForcePush] {
            assert_eq!(op.process_use(), ProcessUse::Network, "{op:?}");
        }
        assert_eq!(
            GitOp::Switch { to: SwitchTarget::Pr { remote: "origin".into(), number: 1 } }.process_use(),
            ProcessUse::Network
        );
        assert_eq!(
            GitOp::Commit { message: "x".into(), amend: false, skip_hooks: false }.process_use(),
            ProcessUse::Commit
        );
        assert_eq!(GitOp::StageAll.process_use(), ProcessUse::Write);
    }

    #[test]
    fn what_reaches_a_remote_and_what_moves_files_is_held() {
        assert_eq!(GitOp::Pull.classes(), [Class::Index, Class::Net]);
        assert_eq!(GitOp::Push.classes(), [Class::Net]);
        assert_eq!(GitOp::TagDelete { name: "x".into() }.classes(), [Class::Refs]);
        assert_eq!(GitOp::BranchDelete { name: "x".into() }.classes(), [Class::Refs, Class::Config]);
        assert_eq!(GitOp::StageAll.classes(), [Class::Index]);
        assert_eq!(GitOp::StashPop { oid: id() }.classes(), [Class::Index, Class::Refs]);
    }
}
