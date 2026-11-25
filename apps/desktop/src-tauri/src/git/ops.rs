//! `git_op`: every operation the user starts (docs/design/redesign/git.md 6.4, 6.15).
//!
//! An operation is data. Before anything runs, its arguments are checked here (paths, names and
//! ids from the webview are never trusted), the repository is opened through the guard, and the
//! classes it needs are taken. The operations themselves arrive with the write pipeline
//! (gt-1b local ones, gt-3 the network); until then they answer `notBuilt`, which no view asks
//! for.

use std::sync::Arc;

use monolith_core::{GitProfileId, ProjectId};
use monolith_git::checks::{is_commit_id, plain_path, plain_ref_name};
use monolith_git::remote_url::{AddressProblem, check_address};
use tauri::State;
use tauri::ipc::Channel;

use super::registry::GitView;
use super::state::Class;
use super::views::{GitOp, IgnoreWhat, OpAnswer, OpEvent, OpId, OpResult, Picks, PublishTo, ResolveHow, SwitchTarget};
use super::{blocking, invalid, project_of, protected};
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

fn message(text: &str, empty: bool) -> Result<(), CommandError> {
    if text.len() > MAX_MESSAGE || text.contains('\0') {
        return Err(invalid("the message is too long or not text"));
    }
    if !empty && text.trim().is_empty() {
        return Err(invalid("a message is needed"));
    }
    Ok(())
}

fn address(text: &str) -> Result<(), CommandError> {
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
                SwitchTarget::Pr { number } if *number == 0 => Err(invalid("not a pull request")),
                SwitchTarget::Pr { .. } => Ok(()),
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
            | GitOp::TagDelete { name: n }
            | GitOp::Merge { name: n } => name(n),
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
            GitOp::CherryPick { commit, onto } => {
                oid(commit)?;
                onto.as_deref().map_or(Ok(()), name)
            }
            GitOp::Revert { commit } | GitOp::Reset { commit, .. } => oid(commit),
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

    /// What the operation holds while it runs (docs/design/redesign/git.md 6.2).
    pub fn classes(&self) -> &'static [Class] {
        match self {
            GitOp::Fetch { .. }
            | GitOp::Prune { .. }
            | GitOp::Push
            | GitOp::ForcePush
            | GitOp::RemoteBranchDelete { .. }
            | GitOp::TagPush { .. }
            | GitOp::RemoteTagDelete { .. }
            | GitOp::Download { .. } => &[Class::Net],
            GitOp::Publish => &[Class::Net, Class::Refs],
            GitOp::Pull | GitOp::SubmoduleUpdate { .. } => &[Class::Index, Class::Net],
            GitOp::Switch { to: SwitchTarget::Pr { .. } } => &[Class::Index, Class::Net, Class::Refs],
            // They change the repository's settings too.
            GitOp::BranchRename { .. }
            | GitOp::BranchDelete { .. }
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

fn not_built() -> CommandError {
    CommandError::refused("notBuilt", "this operation arrives with the write pipeline")
}

pub(super) fn run_op(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    op: &GitOp,
    answer: Option<&OpAnswer>,
) -> Result<OpResult, CommandError> {
    op.check()?;
    answer.map_or(Ok(()), OpAnswer::check)?;
    let o = view.open(rt, repo)?;
    let _busy = rt.git.begin(&o.checkout.roots, op.classes())?;
    Err(not_built())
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
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    drop(on_event);
    blocking(move || run_op(&rt, &view, &repo, &op, answer.as_ref())).await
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

/// Clones a repository into the project's folder, on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_clone(
    rt: State<'_, Arc<Runtime>>,
    project: ProjectId,
    url: String,
    profile: Option<GitProfileId>,
    on_event: Channel<OpEvent>,
) -> Result<OpResult, CommandError> {
    let rt = Arc::clone(&rt);
    drop(on_event);
    blocking(move || clone(&rt, &project, &url, profile.as_ref())).await
}

pub(super) fn clone(
    rt: &Runtime,
    project: &ProjectId,
    url: &str,
    profile: Option<&GitProfileId>,
) -> Result<OpResult, CommandError> {
    address(url)?;
    if profile.is_some_and(|p| !p.is_valid()) {
        return Err(invalid("not a Git profile"));
    }
    project_of(rt, project)?;
    Err(not_built())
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

    #[test]
    fn what_the_webview_names_is_checked_before_anything_runs() {
        let unstaged = || DiffSource::Unstaged { path: "a.txt".into(), from: None };
        let picked = |old: Vec<u32>, new: Vec<u32>| Picks { old, new };
        for op in [
            GitOp::Stage { paths: vec!["src/a.rs".into(), "new folder/".into()] },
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
            GitOp::RemoteAdd { name: "origin".into(), address: "git@h:o/r.git".into() },
            GitOp::Reset { commit: id(), mode: ResetMode::Hard },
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
            GitOp::Stage { paths: vec!["-x".into()] },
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
            GitOp::Switch { to: SwitchTarget::Pr { number: 0 } },
            GitOp::BranchCreate { name: "a..b".into(), start: None },
            GitOp::BranchCreate { name: "x".into(), start: Some("main".into()) },
            GitOp::BranchRename { from: "a".into(), to: "-b".into() },
            GitOp::TagCreate { name: "v 1".into(), commit: id(), message: None },
            GitOp::RemoteAdd { name: "origin".into(), address: "ext::sh -c evil".into() },
            GitOp::RemoteAddress { name: "origin".into(), address: "https://me:pw@h/x".into() },
            GitOp::Merge { name: "--no-verify".into() },
            GitOp::Rebase { onto: "-i".into() },
            GitOp::CherryPick { commit: "HEAD~1".into(), onto: None },
            GitOp::StashDrop { oid: "stash@{0}".into() },
            GitOp::StashRename { oid: id(), message: String::new() },
            GitOp::WorktreeRemove { path: "-f".into(), confirmed: vec![] },
            GitOp::RestoreFrom { commit: id(), path: "C:/x".into() },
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
    fn what_reaches_a_remote_and_what_moves_files_is_held() {
        assert_eq!(GitOp::Pull.classes(), [Class::Index, Class::Net]);
        assert_eq!(GitOp::Push.classes(), [Class::Net]);
        assert_eq!(GitOp::TagDelete { name: "x".into() }.classes(), [Class::Refs]);
        assert_eq!(GitOp::BranchDelete { name: "x".into() }.classes(), [Class::Refs, Class::Config]);
        assert_eq!(GitOp::StageAll.classes(), [Class::Index]);
        assert_eq!(GitOp::StashPop { oid: id() }.classes(), [Class::Index, Class::Refs]);
    }
}
