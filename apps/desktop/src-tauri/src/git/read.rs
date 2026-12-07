//! The Git views' reads. A read changes no byte of the git
//! folder, asks no remote and never runs a program the repository's settings name. It ends with
//! the last view that looks ([`read_for_views`]).
//!
//! Files that hold an AI sign-in, and files in the places the workspace guard denies, are never
//! shown from here, whatever names them (hard constraint 2): a diff of one says `protected`, its
//! bytes are refused, and the change lists leave it out.

use std::collections::HashMap;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use monolith_core::workspace::{FileKind, FsErrorCode, RootKind, RootRefusal, SaveEncoding};
use monolith_core::{RootId, Timestamp};
use monolith_git::blame::BlameError;
use monolith_git::checks::{is_commit_id, path_refusal, plain_path};
use monolith_git::conflicts::{self, side_names};
use monolith_git::diff::{self, LineKind, Source, What};
use monolith_git::graph::{GraphCommit, GraphQuery};
use monolith_git::links::{EntryKind, kind_of};
use monolith_git::merge_text;
use monolith_git::remote_url::{self, RemoteUrl};
use monolith_git::state::{self, short};
use monolith_git::status::{Change, Group, SubmoduleChange, mark_submodules};
use monolith_git::undo::Head;
use monolith_git::{BranchHeader, Checkout, Git, GitError, Probe, blob, discover, native_path, path_within, same_path};
use monolith_store::CommitOrder;
use monolith_workspace::{Below, RootSpec, Workspace, kinds};
use tauri::State;
use tauri::ipc::{Channel, InvokeResponseBody, IpcResponse};

use super::journal;
use super::registry::{self, Access, GitView, Opened, access, folder_state, read_for_views, without_git};
use super::state::{options, set_options};
use super::views::{
    Author, BlameCommit, BlamePart, BlameRun, BlameView, BlobSide, ChangeEntry, ChangeGroup, CommitView, ConflictKind,
    ConflictSide, ConflictView, DiffLine, DiffLineKind, DiffSource, DiffWhat, FileDiff, FolderState, GraphChunk,
    GraphEnd, GraphRow, HeadKind, HeadView, HistoryPage, HistoryRow, Hunk, InProgress, LineSpan, LocalRef, Located,
    MergePiece, MergeText, Oid, ParentRef, PushInfo, RangeView, RefsView, RemoteGroup, RemoteRef, RemoteView,
    RepoBrief, RepoDetail, RepoLevel, SideNames, StashRef, SubState, TagRef, Tip, TipKind, Upstream, WorktreeRef,
};
use super::{blocking, git_error, in_threads, invalid, lock, protected};
use crate::runtime::{CommandError, Runtime};

/// Changed files handed to the UI.
pub const MAX_FILES: usize = 5_000;
/// Commits one graph read may ask for.
const MAX_GRAPH: u32 = 200_000;
/// Tips one graph read may start from.
const MAX_TIPS: usize = 50_000;
/// Rows of the first chunk, and of every later one.
const FIRST_ROWS: usize = 300;
const ROWS: usize = 2_000;
/// The first rows of an ordered graph may take this long; then they come as git finds them.
/// (Under test the machine may be busy with the other tests.)
const ORDER_LIMIT: Duration = Duration::from_secs(if cfg!(test) { 30 } else { 1 });
/// A history of this many commits is remembered as one that takes too long to order, when it did
/// twice; otherwise the machine was busy.
const HUGE: u32 = 10_000;
/// Lines around each change when the view does not say.
const CONTEXT: u32 = 3;
/// How much of a diff's sides the encoding is found over.
const SAMPLE: usize = 256 << 10;
/// Files in conflict looked into for conflict markers.
const MAX_MARKED: usize = 500;

fn secs(seconds: i64) -> Timestamp {
    Timestamp(seconds.saturating_mul(1000))
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

// ---- What is never shown ----

/// Which files of a checkout are never shown.
pub(super) struct Hidden<'a> {
    ws: &'a Workspace,
    below: Below,
    top: PathBuf,
    /// Folders of the work tree, and whether each is a link to a folder.
    links: std::sync::Mutex<HashMap<String, bool>>,
}

impl<'a> Hidden<'a> {
    pub(super) fn of(ws: &'a Workspace, top: &Path) -> Hidden<'a> {
        Hidden { ws, below: ws.below(top), top: top.to_path_buf(), links: std::sync::Mutex::default() }
    }

    /// Git reaches it through a link to a folder (git for Windows follows junctions): it is a file
    /// of another folder, not of the repository, and nothing of it is shown, staged or discarded.
    pub(super) fn through_link(&self, path: &str) -> bool {
        let mut links = lock(&self.links);
        path.match_indices('/').any(|(at, _)| {
            let folder = &path[..at];
            *links.entry(folder.to_string()).or_insert_with(|| {
                kind_of(&self.top.join(native_path(folder))).is_ok_and(|kind| kind == EntryKind::DirLink)
            })
        })
    }

    /// By its name or its place. No IO.
    pub(super) fn named(&self, path: &str) -> bool {
        protected(path) || self.below.denies(path)
    }

    /// Also through a link, or as a folder that holds a denied place.
    pub(super) fn touched(&self, path: &str) -> bool {
        protected(path) || self.below.touches_denied(path)
    }

    /// Also as another name (a hard link) of a denied file: for what is read from the work tree.
    pub(super) fn on_disk(&self, path: &str) -> bool {
        if self.touched(path) {
            return true;
        }
        let file = RootSpec {
            kind: RootKind::Pick,
            path: self.top.join(native_path(path)),
            scope: String::new(),
            read_only: true,
        };
        matches!(self.ws.refusal(&file), Some(RootRefusal::Denied | RootRefusal::DataRoot))
    }
}

fn refuse_protected() -> CommandError {
    CommandError::refused("protected", "this file is never shown here")
}

fn check_path(path: &str) -> Result<(), CommandError> {
    if plain_path(path) { Ok(()) } else { Err(invalid("not a file of the repository")) }
}

/// [`check_path`] for a path of git's objects alone (`objects`): a commit's may have a name no
/// folder here could hold, and says so where the work tree would be read.
fn check_object_path(path: &str, objects: bool) -> Result<(), CommandError> {
    path_refusal(path, objects).map_or(Ok(()), |why| Err(invalid(why)))
}

fn check_id(id: &str) -> Result<(), CommandError> {
    if is_commit_id(id) { Ok(()) } else { Err(invalid("not a commit id")) }
}

// ---- Remotes ----

fn remote_views(rt: &Runtime, git: &Git, checkout: &Checkout) -> Vec<RemoteView> {
    let remotes = remote_url::remotes(&checkout.config);
    let urls: Vec<RemoteUrl> = remotes.iter().map(|r| RemoteUrl::parse(&r.fetch.url)).collect();
    let hosts = rt.git_identities.hosts_of(git, checkout, &urls);
    remotes
        .into_iter()
        .zip(urls)
        .zip(hosts)
        .map(|((r, fetch), host_id)| RemoteView {
            address: RemoteUrl::parse(&r.url).shown(),
            push_address: r.push_url.as_deref().map(|p| RemoteUrl::parse(p).shown()),
            kind: fetch.kind(),
            host_id,
            web: fetch.web(),
            host: fetch.host,
            name: r.name,
        })
        .collect()
}

// ---- A checkout's state ----

fn sub_state(s: SubmoduleChange) -> SubState {
    SubState { from: s.from, to: s.to, dirty: s.dirty }
}

fn conflict_kind(kind: monolith_git::status::ConflictKind) -> ConflictKind {
    use monolith_git::status::ConflictKind as K;
    match kind {
        K::BothChanged => ConflictKind::BothChanged,
        K::BothAdded => ConflictKind::BothAdded,
        K::BothDeleted => ConflictKind::BothDeleted,
        K::DeletedByUs => ConflictKind::DeletedByUs,
        K::DeletedByThem => ConflictKind::DeletedByThem,
        K::AddedByUs => ConflictKind::AddedByUs,
        K::AddedByThem => ConflictKind::AddedByThem,
    }
}

fn change_entry(c: Change) -> ChangeEntry {
    ChangeEntry {
        path: c.path,
        from: c.from,
        group: match c.group {
            Group::Conflict => ChangeGroup::Conflict,
            Group::Staged => ChangeGroup::Staged,
            Group::Unstaged => ChangeGroup::Unstaged,
        },
        letter: c.letter.to_string(),
        untracked: c.untracked,
        folder: c.folder,
        added: c.added,
        removed: c.removed,
        binary: c.binary,
        submodule: c.submodule.map(sub_state),
        conflict: c.conflict.map(conflict_kind),
    }
}

/// Files in conflict that the work tree has with conflict markers in them, a few at a time. One
/// that holds an AI sign-in, or that the workspace denies, is never read.
fn marked(o: &Opened, changes: &[Change], hidden: &Hidden<'_>) -> Vec<String> {
    let paths: Vec<&str> = changes
        .iter()
        .filter(|c| c.group == Group::Conflict && !hidden.on_disk(&c.path))
        .map(|c| c.path.as_str())
        .take(MAX_MARKED)
        .collect();
    let found = in_threads(&paths, |path| o.git.has_markers(o.dir(), path, true).unwrap_or(false));
    paths.iter().zip(found).filter(|(_, m)| *m == Some(true)).map(|(p, _)| (*p).to_string()).collect()
}

fn in_progress(state: state::InProgress, conflicts: bool) -> InProgress {
    match state {
        state::InProgress::Merge { from, squash } => InProgress::Merge { from, squash },
        state::InProgress::Rebase { branch, onto, step, total, subject, id } => {
            InProgress::Rebase { branch, onto, step, total, subject, conflicts, id }
        }
        state::InProgress::CherryPick { subject, remaining, id } => InProgress::CherryPick { subject, remaining, id },
        state::InProgress::Revert { subject, remaining, id } => InProgress::Revert { subject, remaining, id },
        state::InProgress::Am { step, total } => InProgress::Am { step, total },
        state::InProgress::Bisect => InProgress::Bisect,
    }
}

fn head_view(o: &Opened, header: &BranchHeader, level: RepoLevel) -> Result<HeadView, GitError> {
    if let Some(branch) = &header.head {
        let kind = if header.oid.is_some() { HeadKind::Branch } else { HeadKind::Unborn };
        return Ok(HeadView { kind, branch: Some(branch.clone()), oid: header.oid.clone(), label: branch.clone() });
    }
    let Some(oid) = header.oid.clone() else {
        return Ok(HeadView { kind: HeadKind::Unborn, branch: None, oid: None, label: String::new() });
    };
    // A tag may have been made there since: the shown checkout asks again.
    let known = lock(&o.entry.kept).label.clone().filter(|(at, _)| *at == oid && level != RepoLevel::Full);
    let label = match known {
        Some((_, label)) => label,
        None => {
            let label = o.git.detached_label(o.dir(), &oid)?;
            lock(&o.entry.kept).label = Some((oid.clone(), label.clone()));
            label
        }
    };
    Ok(HeadView { kind: HeadKind::Detached, branch: None, oid: Some(oid), label })
}

fn upstream_of(checkout: &Checkout, header: &BranchHeader) -> Option<Upstream> {
    let (branch, name) = (header.head.as_deref()?, header.upstream.clone()?);
    let of = |what: &str| checkout.config.get(&format!("branch.{branch}.{what}")).unwrap_or_default();
    let merge = of("merge");
    Some(Upstream {
        remote: of("remote").to_string(),
        branch: merge.strip_prefix("refs/heads/").unwrap_or(merge).to_string(),
        gone: !header.tracked,
        name,
    })
}

/// The remote Push takes without asking: the branch's own choice, the repository's, the one it
/// follows, or the only one.
fn push_target(checkout: &Checkout, branch: &str) -> Option<String> {
    let config = &checkout.config;
    let names: Vec<String> = remote_url::remotes(config).into_iter().map(|r| r.name).collect();
    let of_branch = |what: &str| config.get(&format!("branch.{branch}.{what}"));
    [of_branch("pushremote"), config.get("remote.pushdefault"), of_branch("remote")]
        .into_iter()
        .flatten()
        .find(|n| names.iter().any(|x| x == n))
        .map(str::to_string)
        .or_else(|| names.first().filter(|_| names.len() == 1).cloned())
}

fn push_info(
    rt: &Runtime,
    o: &Opened,
    header: &BranchHeader,
    upstream: Option<&Upstream>,
) -> Result<Option<PushInfo>, GitError> {
    let (Some(branch), Some(_)) = (&header.head, &header.oid) else { return Ok(None) };
    let Some(remote) = push_target(&o.checkout, branch) else { return Ok(None) };
    let chosen = options(rt, &o.checkout.roots).push_to.get(branch).cloned();
    let target = chosen
        .and_then(|c| c.strip_prefix(&format!("{remote}/")).map(str::to_string))
        .or_else(|| upstream.filter(|u| u.remote == remote && !u.branch.is_empty()).map(|u| u.branch.clone()))
        .unwrap_or_else(|| branch.clone());
    let name = format!("{remote}/{target}");
    let tracked = format!("refs/remotes/{name}");
    let follows = upstream.is_some_and(|u| u.remote == remote && u.branch == target && !u.gone);
    let counts = if follows { Some((header.ahead, header.behind)) } else { o.git.compared(o.dir(), &tracked)? };
    let mut info = PushInfo { remote, branch: target, name, ahead: 0, rewritten: false, new: counts.is_none() };
    if let Some((ahead, behind)) = counts {
        info.ahead = ahead;
        if ahead > 0
            && behind > 0
            && let Some(theirs) = o.git.commit_of(o.dir(), &tracked)?
        {
            info.rewritten = o.git.rewritten(o.dir(), branch, &theirs)?;
        }
    }
    Ok(Some(info))
}

/// HEAD is on a remote already.
fn pushed_head(o: &Opened, header: &BranchHeader) -> Result<bool, GitError> {
    let Some(oid) = &header.oid else { return Ok(false) };
    if header.tracked {
        return Ok(header.ahead == 0);
    }
    o.git.pushed_within(o.dir(), oid, super::PUSHED_LIMIT)
}

fn head_message(o: &Opened, header: &BranchHeader) -> Result<Option<String>, GitError> {
    let Some(oid) = &header.oid else { return Ok(None) };
    if let Some((at, message)) = &lock(&o.entry.kept).head_message
        && at == oid
    {
        return Ok(message.clone());
    }
    let message = o.git.head_message(o.dir())?;
    lock(&o.entry.kept).head_message = Some((oid.clone(), message.clone()));
    Ok(message)
}

/// The message git prepared, else the user's template. A template in a place the guard denies
/// is not read.
fn pending_message(ws: &Workspace, o: &Opened) -> Option<String> {
    let Checkout { roots, config, .. } = o.checkout.as_ref();
    state::prepared_message(roots, config).or_else(|| {
        let path = state::template_path(roots, config, o.git.home().as_deref())?;
        let spec = RootSpec { kind: RootKind::Pick, path: path.clone(), scope: String::new(), read_only: true };
        if ws.refusal(&spec).is_some() {
            return None;
        }
        state::template_text(&path, config)
    })
}

/// When somebody last fetched here.
fn fetched_at(checkout: &Checkout) -> Option<Timestamp> {
    let written = |dir: &Path| std::fs::metadata(dir.join("FETCH_HEAD")).and_then(|m| m.modified()).ok();
    let at = written(&checkout.roots.git_dir).max(written(&checkout.roots.common_dir))?;
    let ms = at.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis();
    i64::try_from(ms).ok().map(Timestamp)
}

/// A checkout's branch, changes and state.
pub fn detail(rt: &Runtime, view: &GitView, o: &Opened, level: RepoLevel) -> Result<RepoDetail, CommandError> {
    let read = || -> Result<RepoDetail, GitError> {
        let full = level == RepoLevel::Full;
        let hidden = Hidden::of(&view.ws, o.dir());
        let inner = o.entry.inner();
        // A folder as one entry would be a change even when a listed repository is all it holds.
        let coarse = level == RepoLevel::Brief && inner.is_empty() || lock(&o.entry.kept).coarse.holds(Instant::now());
        let mut submodules = if full { o.git.submodules(o.dir()) } else { Vec::new() };
        submodules.retain(|path| !hidden.touched(path));
        let mut status = std::thread::scope(|s| {
            let works = (!submodules.is_empty())
                .then(|| s.spawn(|| in_threads(&submodules, |path| o.git.submodule_work(o.dir(), path))));
            let mut status = o.git.status_read(o.dir(), coarse)?;
            let works = works.and_then(|w| w.join().ok()).unwrap_or_default();
            // One that cannot be asked has its own row with the reason.
            let works = submodules.iter().zip(works).filter_map(|(path, work)| Some((path.clone(), work?.ok()??)));
            mark_submodules(&mut status.changes, works.collect());
            Ok::<_, GitError>(status)
        })?;
        if !coarse {
            lock(&o.entry.kept).coarse.tried(Instant::now(), status.coarse);
        }
        let header = std::mem::take(&mut status.header);
        let inside = |path: &str| {
            let path = path.trim_end_matches('/');
            inner.iter().any(|i| i.eq_ignore_ascii_case(path))
        };
        let mut kept_out: Vec<String> = Vec::new();
        let mut changes: Vec<Change> = Vec::new();
        for c in status.changes {
            if c.untracked && (inside(&c.path) || hidden.through_link(&c.path)) {
                continue;
            }
            if hidden.named(&c.path) || c.from.as_deref().is_some_and(|f| hidden.named(f)) {
                if kept_out.last() != Some(&c.path) {
                    kept_out.push(c.path.clone());
                }
                // What is staged or in conflict has to be seen to be taken back.
                if c.group == Group::Unstaged {
                    continue;
                }
            }
            changes.push(c);
        }
        kept_out.sort();
        kept_out.dedup();
        let total = changes.len();
        let conflicts = changes.iter().any(|c| c.group == Group::Conflict);
        // The work in a submodule is committed there.
        let changed = changes.iter().any(|c| c.submodule.as_ref().is_none_or(SubmoduleChange::moved));
        let behind: Vec<String> = changes
            .iter()
            .filter(|c| c.group == Group::Unstaged && c.submodule.as_ref().is_some_and(SubmoduleChange::moved))
            .map(|c| c.path.clone())
            .collect();
        if level == RepoLevel::Brief {
            changes.clear();
        }
        changes.truncate(MAX_FILES);
        let upstream = upstream_of(&o.checkout, &header);

        // What takes a process each, beside each other.
        let mut head_text: Result<Option<String>, GitError> = Ok(None);
        let mut pushed: Result<bool, GitError> = Ok(false);
        let mut push: Result<Option<PushInfo>, GitError> = Ok(None);
        let mut head: Result<Option<HeadView>, GitError> = Ok(None);
        let mut counted: Result<(), GitError> = Ok(());
        std::thread::scope(|s| {
            s.spawn(|| head = head_view(o, &header, level).map(Some));
            if full {
                s.spawn(|| head_text = head_message(o, &header));
                s.spawn(|| pushed = pushed_head(o, &header));
                s.spawn(|| push = push_info(rt, o, &header, upstream.as_ref()));
                let hide = |p: &str| hidden.on_disk(p);
                counted = o.git.count_changes(o.dir(), &mut changes, &o.entry.lines, &hide);
            }
        });
        counted?;
        let head =
            head?.unwrap_or_else(|| HeadView { kind: HeadKind::Unborn, branch: None, oid: None, label: String::new() });
        let remotes = remote_views(rt, &o.git, &o.checkout);
        let brief = RepoBrief {
            head,
            ahead: header.ahead,
            behind: header.behind,
            changed,
            conflicts,
            upstream: upstream.is_some(),
            remotes: !remotes.is_empty(),
        };
        lock(&o.entry.kept).brief = Some(brief.clone());
        let state = match level {
            RepoLevel::Brief => None,
            _ => o.git.in_progress(&o.checkout.roots)?,
        };
        // What the sides of the conflicts are called: a stash that did not fit back is one.
        let sides = if state.is_none() && !(conflicts && level != RepoLevel::Brief) {
            None
        } else {
            let stash = match state {
                None => o.git.stashes(&o.checkout.roots)?.into_iter().next().map(|s| s.message),
                Some(_) => None,
            };
            let (current, incoming) = side_names(&brief.head.label, state.as_ref(), stash.as_deref());
            Some(SideNames { current, incoming })
        };
        let marked = if full { marked(o, &changes, &hidden) } else { Vec::new() };
        let op = state.map(|op| in_progress(op, conflicts));
        let pushed_head = pushed?;
        let (undo, undo_off, redo, redo_off) = match full {
            true => {
                let head = Head { branch: header.head.clone(), oid: header.oid.clone() };
                journal::state(rt, &o.git, &o.checkout, &head, op.is_some(), pushed_head)
            }
            false => (None, None, None, None),
        };
        // A hint, which must not take the state with it.
        let submodules_behind = match o.git.submodules_behind(&o.checkout, if full { &behind } else { &[] }) {
            Ok(behind) => behind,
            Err(e) => {
                tracing::info!(code = e.code(), "what the last operation left behind is not known");
                Vec::new()
            }
        };
        Ok(RepoDetail {
            upstream,
            push: push?,
            remotes,
            files: changes.into_iter().map(change_entry).collect(),
            total: count(total),
            truncated: level != RepoLevel::Brief && total > MAX_FILES,
            kept_out,
            op,
            stashes: header.stashes,
            identity: rt.git_identities.identity(&o.git, &o.checkout, header.head.as_deref()),
            undo,
            undo_off,
            redo,
            redo_off,
            pushed_head,
            head_message: head_text?,
            pending_message: if full { pending_message(&view.ws, o) } else { None },
            submodules_behind,
            fetched_at: fetched_at(&o.checkout),
            brief,
            marked,
            sides,
        })
    };
    read().map_err(git_error)
}

// ---- Refs ----

pub(super) fn refs(rt: &Runtime, view: &GitView, o: &Opened) -> Result<RefsView, CommandError> {
    let (git, checkout) = (&o.git, &o.checkout);
    let mut refs = None;
    let mut worktrees = None;
    let mut stashes = None;
    let mut checkouts = None;
    std::thread::scope(|s| {
        s.spawn(|| worktrees = Some(git.worktree_list(checkout)));
        s.spawn(|| stashes = Some(git.stashes(&checkout.roots)));
        // Which branches were checked out last only orders a few of them: unread, none.
        s.spawn(|| checkouts = Some(git.recent_checkouts(&checkout.roots).unwrap_or_default()));
        refs = Some(git.refs_read(checkout));
    });
    let lost = || GitError::Invalid("a read of the refs failed".into());
    let refs = refs.unwrap_or_else(|| Err(lost())).map_err(git_error)?;
    let worktrees = worktrees.unwrap_or_else(|| Err(lost())).map_err(git_error)?;
    let stashes = stashes.unwrap_or_else(|| Err(lost())).map_err(git_error)?;
    let here = &checkout.roots.top_level;

    let mut tips: Vec<Tip> = Vec::new();
    let current = refs.locals.iter().find(|b| b.current);
    match current {
        Some(b) => tips.push(Tip {
            oid: b.oid.clone(),
            kind: TipKind::Head,
            name: b.name.clone(),
            full: format!("refs/heads/{}", b.name),
        }),
        None => {
            // Detached, or before the first commit.
            if let Some(oid) = git.commit_of(o.dir(), "HEAD").map_err(git_error)? {
                let name = git.detached_label(o.dir(), &oid).map_err(git_error)?;
                tips.push(Tip { oid, kind: TipKind::Head, name, full: "HEAD".into() });
            }
        }
    }
    let recent: Vec<String> = checkouts
        .unwrap_or_default()
        .into_iter()
        .filter(|name| refs.locals.iter().any(|b| &b.name == name))
        .take(RECENT_BRANCHES)
        .collect();
    let elsewhere = |w: &Option<PathBuf>| w.as_ref().filter(|p| !same_path(p, here)).cloned();
    for b in refs.locals.iter().filter(|b| !b.current) {
        let kind = if elsewhere(&b.worktree).is_some() { TipKind::Worktree } else { TipKind::Local };
        tips.push(Tip { oid: b.oid.clone(), kind, name: b.name.clone(), full: format!("refs/heads/{}", b.name) });
    }
    for r in &refs.remotes {
        for b in &r.branches {
            let name = format!("{}/{}", r.name, b.name);
            tips.push(Tip { oid: b.oid.clone(), kind: TipKind::Remote, name, full: b.full.clone() });
        }
    }
    for t in &refs.tags {
        let full = format!("refs/tags/{}", t.name);
        tips.push(Tip { oid: t.oid.clone(), kind: TipKind::Tag, name: t.name.clone(), full });
    }

    let locals = refs
        .locals
        .into_iter()
        .map(|b| LocalRef {
            worktree: elsewhere(&b.worktree).map(|p| p.display().to_string()),
            name: b.name,
            oid: b.oid,
            current: b.current,
            upstream: b.upstream,
            ahead: b.ahead,
            behind: b.behind,
            gone: b.gone,
        })
        .collect();
    let mut remotes: Vec<RemoteGroup> = refs
        .remotes
        .into_iter()
        .map(|r| RemoteGroup {
            branches: r.branches.into_iter().map(|b| RemoteRef { name: b.name, full: b.full, oid: b.oid }).collect(),
            name: r.name,
            head: r.head,
        })
        .collect();
    // A remote nothing was fetched from yet.
    for r in remote_url::remotes(&checkout.config) {
        if !remotes.iter().any(|g| g.name == r.name) {
            remotes.push(RemoteGroup { name: r.name, head: None, branches: Vec::new() });
        }
    }
    Ok(RefsView {
        locals,
        remotes,
        tags: refs
            .tags
            .into_iter()
            .map(|t| TagRef { name: t.name, oid: t.oid, annotated: t.annotated, at: t.at.map(secs) })
            .collect(),
        tags_more: refs.tags_more,
        worktrees: worktree_refs(rt, view, o, worktrees),
        stashes: stashes
            .into_iter()
            .map(|s| StashRef {
                index: s.index,
                oid: s.oid,
                message: s.message,
                branch: s.branch,
                at: secs(s.at),
                base: s.base,
            })
            .collect(),
        default_branch: refs.default_branch,
        recent,
        tips,
    })
}

/// How many of the branches checked out last the refs name.
const RECENT_BRANCHES: usize = 8;

fn worktree_refs(
    rt: &Runtime,
    view: &GitView,
    o: &Opened,
    entries: Vec<monolith_git::WorktreeEntry>,
) -> Vec<WorktreeRef> {
    let rows: Vec<_> = o.entry.projects().iter().flat_map(|p| registry::worktree_rows(rt, p)).collect();
    let main = entries.first().map(|w| w.path.clone()).unwrap_or_default();
    entries
        .into_iter()
        .enumerate()
        .filter(|(_, w)| !w.bare)
        .map(|(at, w)| {
            let row = rows.iter().find(|r| same_path(&r.path, &w.path));
            let shown = same_path(&w.path, &o.checkout.roots.top_level);
            let missing = !shown && (w.prunable.is_some() || !w.path.is_dir());
            let repo = if shown {
                Some(o.entry.id.clone())
            } else if missing {
                None
            } else {
                view.register_worktree(&o.entry, &w.path, row)
            };
            WorktreeRef {
                name: crate::projects::folder_name(&w.path),
                branch: w.branch,
                oid: w.head,
                main: at == 0,
                shown,
                locked: w.locked.is_some(),
                missing,
                origin: registry::worktree_origin(row, &w.path, &main),
                repo,
                worktree_id: row.map(|r| r.id.clone()),
                chats: registry::worktree_chats(rt, row),
                path: w.path.display().to_string(),
            }
        })
        .collect()
}

// ---- History ----

/// Builds the chunks of one graph read.
struct Chunks<'a> {
    send: &'a mut dyn FnMut(GraphChunk) -> bool,
    chunk: GraphChunk,
    authors: HashMap<(String, String), u32>,
    sent: bool,
    /// The order git gives the commits in, which every chunk says.
    ordered: bool,
}

impl Chunks<'_> {
    fn take(&mut self, c: GraphCommit) -> ControlFlow<()> {
        let next = count(self.authors.len());
        let who = (c.author, c.email);
        let author = match self.authors.get(&who) {
            Some(at) => *at,
            None => {
                self.chunk.authors.push(Author { name: who.0.clone(), email: who.1.clone() });
                self.authors.insert(who, next);
                next
            }
        };
        self.chunk.rows.push(GraphRow {
            id: c.id,
            parents: c.parents,
            author,
            at: secs(c.committed),
            subject: c.subject,
        });
        if self.chunk.rows.len() >= if self.sent { ROWS } else { FIRST_ROWS } {
            return self.flush();
        }
        ControlFlow::Continue(())
    }

    fn flush(&mut self) -> ControlFlow<()> {
        if self.chunk.rows.is_empty() {
            return ControlFlow::Continue(());
        }
        self.sent = true;
        self.chunk.ordered = self.ordered;
        if (self.send)(std::mem::take(&mut self.chunk)) { ControlFlow::Continue(()) } else { ControlFlow::Break(()) }
    }
}

/// Streams the commits from `tips`, newest first. A stream that starts at the top ends an older
/// one of the same checkout, and its later pages. `ordered`: the order a page's rows came in (as
/// their chunks say), which it goes on in, whatever was found out since; none for a read from the
/// top, ordered unless ordering this history takes too long, as git finds the commits when the first
/// ones do not come in time.
pub fn graph(
    rt: &Runtime,
    o: &Opened,
    tips: &[Oid],
    skip: u32,
    limit: u32,
    ordered: Option<bool>,
    send: &mut dyn FnMut(GraphChunk) -> bool,
) -> Result<GraphEnd, CommandError> {
    if tips.len() > MAX_TIPS {
        return Err(invalid("too many refs"));
    }
    tips.iter().try_for_each(|t| check_id(t))?;
    let token = {
        let mut running = lock(&o.entry.graph);
        match running.as_ref().filter(|_| skip > 0) {
            Some(top) => top.clone(),
            None => {
                let token = o.looks.child();
                if let Some(older) = running.replace(token.clone()) {
                    older.cancel();
                }
                token
            }
        }
    };
    let roots = &o.checkout.roots;
    let picked = ordered.is_none();
    let ordered = ordered.unwrap_or_else(|| {
        options(rt, roots).order != Some(CommitOrder::Plain) && !lock(&o.entry.kept).plain.holds(Instant::now())
    });
    let query = |date_order: bool| GraphQuery { tips, skip, limit: limit.min(MAX_GRAPH), date_order };
    let mut chunks = Chunks { send, chunk: GraphChunk::default(), authors: HashMap::new(), sent: false, ordered };
    let first = (picked && ordered && skip == 0).then_some(ORDER_LIMIT);
    let read = match o.git.graph(o.dir(), query(ordered), &token, first, &mut |c| chunks.take(c)) {
        Err(GitError::Timeout(_)) if first.is_some() && !chunks.sent && chunks.chunk.rows.is_empty() => {
            // A huge history without a commit-graph file: ordering it takes too long.
            let again = lock(&o.entry.kept).plain.tried(Instant::now(), true);
            chunks.ordered = false;
            let read = o.git.graph(o.dir(), query(false), &token, None, &mut |c| chunks.take(c));
            if again && read.as_ref().is_ok_and(|r| !r.stopped && r.total >= HUGE) {
                set_options(rt, roots, |options| options.order = Some(CommitOrder::Plain));
            }
            read
        }
        read => {
            if first.is_some() && read.as_ref().is_ok_and(|r| !r.stopped) {
                lock(&o.entry.kept).plain.tried(Instant::now(), false);
            }
            read
        }
    }
    .map_err(git_error)?;
    if read.stopped {
        return Err(CommandError::refused("cancelled", "the graph is not needed any more"));
    }
    let _ = chunks.flush();
    Ok(GraphEnd { total: read.total, more: read.more, ordered: read.ordered })
}

pub(super) fn commit_view(o: &Opened, id: &str) -> Result<CommitView, CommandError> {
    check_id(id)?;
    let mut read = None;
    let mut pushed = None;
    std::thread::scope(|s| {
        s.spawn(|| pushed = Some(o.git.pushed_within(o.dir(), id, super::PUSHED_LIMIT)));
        read = Some(o.git.commit_read(o.dir(), id));
    });
    let lost = || GitError::Invalid("the commit could not be read".into());
    let c = read.unwrap_or_else(|| Err(lost())).map_err(git_error)?;
    let pushed = pushed.unwrap_or_else(|| Err(lost())).map_err(git_error)?;
    let other = c.committer != c.author || c.committer_email != c.email;
    Ok(CommitView {
        id: c.id,
        parents: c.parents.into_iter().map(|p| ParentRef { id: p.id, subject: p.subject }).collect(),
        subject: c.subject,
        body: c.body,
        author: Author { name: c.author, email: c.email },
        co_authors: c.co_authors.into_iter().map(|a| Author { name: a.name, email: a.email }).collect(),
        at: secs(c.at),
        committer: other.then_some(Author { name: c.committer, email: c.committer_email }),
        committed_at: secs(c.committed_at),
        files: c.files.into_iter().map(commit_file).collect(),
        files_truncated: c.files_truncated,
        brought_in: c.brought_in,
        in_head: c.in_head,
        pushed,
        refs: c.refs,
    })
}

/// A file of a commit, as the lists of changes show it.
fn commit_file(f: monolith_git::history::CommitFile) -> ChangeEntry {
    ChangeEntry {
        binary: f.added.is_none() && !f.submodule,
        submodule: f.submodule.then_some(SubState { from: None, to: None, dirty: false }),
        path: f.path,
        from: f.from,
        group: ChangeGroup::Staged,
        letter: f.letter.to_string(),
        untracked: f.untracked,
        folder: false,
        added: f.added,
        removed: f.removed,
        conflict: None,
    }
}

pub(super) fn range_view(o: &Opened, oldest: &str, newest: &str) -> Result<RangeView, CommandError> {
    check_id(oldest)?;
    check_id(newest)?;
    let (files, files_truncated) = o.git.range_read(o.dir(), oldest, newest).map_err(git_error)?;
    Ok(RangeView {
        oldest: oldest.to_string(),
        newest: newest.to_string(),
        files: files.into_iter().map(commit_file).collect(),
        files_truncated,
    })
}

// ---- Diffs ----

impl DiffSource {
    fn source(&self) -> Source<'_> {
        match self {
            DiffSource::Work { path, from } => Source::Work { path, from: from.as_deref() },
            DiffSource::Unstaged { path, from } => Source::Unstaged { path, from: from.as_deref() },
            DiffSource::Staged { path, from } => Source::Staged { path, from: from.as_deref() },
            DiffSource::Untracked { path } => Source::Untracked { path },
            DiffSource::Commit { id, path, from } => Source::Commit { id, path, from: from.as_deref() },
            DiffSource::Range { oldest, id, path, from } => Source::Range { oldest, id, path, from: from.as_deref() },
            DiffSource::Stash { oid, path, from } => Source::Stash { oid, path, from: from.as_deref() },
            DiffSource::Conflict { path } => Source::Conflict { path },
        }
    }

    /// Its paths and ids can be given to git.
    pub fn check(&self) -> Result<(), CommandError> {
        if let Some(why) = self.source().refusal() {
            return Err(invalid(why));
        }
        match self {
            DiffSource::Commit { id, .. } => check_id(id),
            DiffSource::Range { oldest, id, .. } => {
                check_id(oldest)?;
                check_id(id)
            }
            DiffSource::Stash { oid, .. } => check_id(oid),
            _ => Ok(()),
        }
    }

    /// [`DiffSource::check`] for lines that go into the index or the work tree: there its paths
    /// are the work tree's, whatever diff showed them.
    pub fn check_lines(&self) -> Result<(), CommandError> {
        self.check()?;
        let source = self.source();
        check_object_path(source.path(), false)?;
        source.from().map_or(Ok(()), |from| check_object_path(from, false))
    }
}

impl BlobSide {
    fn side(&self) -> blob::BlobSide<'_> {
        match self {
            BlobSide::Index { path } => blob::BlobSide::Index { path },
            BlobSide::Head { path } => blob::BlobSide::Head { path },
            BlobSide::Commit { id, path } => blob::BlobSide::Commit { id, path },
            BlobSide::Stash { oid, path } => blob::BlobSide::Stash { oid, path },
        }
    }
}

/// The text of a diff's lines: each side in the encoding found over it, and without the
/// carriage returns when every line has one.
fn diff_hunks(ws: &Workspace, hunks: Vec<diff::Hunk>) -> Vec<Hunk> {
    let lines = || hunks.iter().flat_map(|h| h.lines.iter());
    let sample = |other: LineKind| {
        let mut bytes = Vec::new();
        for l in lines().filter(|l| l.kind != other) {
            if bytes.len() >= SAMPLE {
                break;
            }
            bytes.extend_from_slice(&l.text);
            bytes.push(b'\n');
        }
        bytes
    };
    let (old, new) = (ws.decoder(&sample(LineKind::Added)), ws.decoder(&sample(LineKind::Removed)));
    let returns = lines().all(|l| l.text.ends_with(b"\r") || l.no_newline) && lines().any(|l| l.text.ends_with(b"\r"));
    hunks
        .into_iter()
        .map(|h| Hunk {
            old_start: h.old_start,
            new_start: h.new_start,
            section: new.decode(&h.section).trim_end_matches('\r').to_string(),
            lines: h
                .lines
                .into_iter()
                .map(|l| {
                    let bytes = if returns { l.text.strip_suffix(b"\r").unwrap_or(&l.text) } else { &l.text };
                    let (kind, decoder) = match l.kind {
                        LineKind::Context => (DiffLineKind::Context, &new),
                        LineKind::Added => (DiffLineKind::Add, &new),
                        LineKind::Removed => (DiffLineKind::Del, &old),
                    };
                    let text = decoder.decode(bytes);
                    DiffLine { kind, old: l.old, new: l.new, text, no_newline: l.no_newline }
                })
                .collect(),
        })
        .collect()
}

pub(super) fn file_diff(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    source: &DiffSource,
    context: Option<u32>,
) -> Result<FileDiff, CommandError> {
    source.check()?;
    let o = view.open(rt, repo)?;
    read_for_views(view, &o, |o| diff_of(view, o, &source.source(), context))
}

fn diff_of(view: &GitView, o: &Opened, src: &Source<'_>, context: Option<u32>) -> Result<FileDiff, CommandError> {
    let hidden = Hidden::of(&view.ws, o.dir());
    let never = |path: &str| if src.reads_work_tree() { hidden.on_disk(path) } else { hidden.touched(path) };
    let image = kinds::kind_from_name(src.path()) == Some(FileKind::Image);
    let shown = FileDiff {
        path: src.path().to_string(),
        from: src.from().map(str::to_string),
        what: DiffWhat::Protected,
        rev: String::new(),
        hunks: Vec::new(),
        truncated: false,
        old_mode: None,
        new_mode: None,
        old_size: None,
        new_size: None,
        submodule: None,
        image,
    };
    if never(src.path()) || src.from().is_some_and(never) {
        return Ok(shown);
    }
    let d = o.git.diff(&o.checkout, src, context.unwrap_or(CONTEXT)).map_err(git_error)?;
    Ok(FileDiff {
        what: match d.what {
            What::Text => DiffWhat::Text,
            What::Binary => DiffWhat::Binary,
            What::Submodule => DiffWhat::Submodule,
            What::NotDownloaded => DiffWhat::NotDownloaded,
            What::Empty => DiffWhat::Empty,
        },
        from: d.from,
        rev: d.rev,
        hunks: diff_hunks(&view.ws, d.hunks),
        truncated: d.truncated,
        old_mode: d.old_mode,
        new_mode: d.new_mode,
        old_size: d.old_size,
        new_size: d.new_size,
        submodule: d.submodule.map(sub_state),
        ..shown
    })
}

/// Raw bytes for the UI (`ArrayBuffer`): Tauri sends them as the IPC body, not as JSON.
#[derive(Debug)]
pub struct BlobBytes(pub Vec<u8>);

impl IpcResponse for BlobBytes {
    fn body(self) -> tauri::Result<InvokeResponseBody> {
        Ok(InvokeResponseBody::Raw(self.0))
    }
}

impl specta::Type for BlobBytes {
    fn definition(_: &mut specta::Types) -> specta::datatype::DataType {
        specta::datatype::DataType::Reference(specta_typescript::define("ArrayBuffer"))
    }
}

pub(super) fn blob_bytes(rt: &Runtime, view: &GitView, repo: &str, side: &BlobSide) -> Result<BlobBytes, CommandError> {
    let side = side.side();
    check_object_path(side.path(), side.of_objects())?;
    let o = view.open(rt, repo)?;
    if Hidden::of(&view.ws, o.dir()).touched(side.path()) {
        return Err(refuse_protected());
    }
    read_for_views(view, &o, |o| o.git.blob(&o.checkout, &side).map(BlobBytes).map_err(git_error))
}

/// HEAD of the checkout holds the file: it has a history and a blame. A file kept from the views
/// has neither.
pub(super) fn in_head(rt: &Runtime, view: &GitView, repo: &str, path: &str) -> Result<bool, CommandError> {
    check_path(path)?;
    let o = view.open(rt, repo)?;
    if Hidden::of(&view.ws, o.dir()).on_disk(path) {
        return Ok(false);
    }
    read_for_views(view, &o, |o| o.git.in_head(&o.checkout, path).map_err(git_error))
}

/// How often a streaming blame sends what git told meanwhile: the view fills in, the channel is
/// not flooded with parts of a run or two.
const BLAME_PARTS: Duration = Duration::from_millis(40);

fn blame_commit(c: &monolith_git::blame::BlameCommit) -> BlameCommit {
    BlameCommit {
        id: c.id.clone(),
        author: Author { name: c.author.clone(), email: c.email.clone() },
        time: secs(c.at),
        summary: c.summary.clone(),
        uncommitted: c.uncommitted,
    }
}

fn blame_refused(e: BlameError) -> CommandError {
    match e {
        BlameError::NotTracked => CommandError::refused("notTracked", "this file is not committed yet"),
        BlameError::Git(e) => git_error(e),
    }
}

/// The repository open for a blame of `path`, which no hidden file is.
fn blame_opened(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    path: &str,
    rev: Option<&str>,
) -> Result<Opened, CommandError> {
    check_path(path)?;
    rev.map_or(Ok(()), check_id)?;
    let o = view.open(rt, repo)?;
    let hidden = Hidden::of(&view.ws, o.dir());
    if if rev.is_none() { hidden.on_disk(path) } else { hidden.touched(path) } {
        return Err(refuse_protected());
    }
    Ok(o)
}

fn blame_view(b: monolith_git::blame::Blame) -> BlameView {
    BlameView { commits: b.commits.iter().map(blame_commit).collect(), lines: b.lines, truncated: b.truncated }
}

/// The blame without its parts.
#[cfg(test)]
pub(super) fn blame(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    path: &str,
    rev: Option<&str>,
) -> Result<BlameView, CommandError> {
    blame_streamed(rt, view, repo, path, rev, &mut |_| {})
}

/// The commit of every line, what git told sent on as it streams, at most every [`BLAME_PARTS`];
/// the answer is the whole of it. What was sent cannot be taken back: a blame that nobody looks at
/// any more ends (`cancelled`) rather than start over.
pub(super) fn blame_streamed(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    path: &str,
    rev: Option<&str>,
    send: &mut dyn FnMut(BlamePart),
) -> Result<BlameView, CommandError> {
    let o = blame_opened(rt, view, repo, path, rev)?.for_views(view);
    let mut pending = BlamePart::default();
    let mut sent: Option<Instant> = None;
    let b = o
        .git
        .blame_streamed(&o.checkout, path, rev, &mut |part| {
            pending.commits.extend(part.commits.iter().map(blame_commit));
            pending.runs.extend(part.runs.iter().map(|r| BlameRun { line: r.line, count: r.count, commit: r.commit }));
            if sent.is_none_or(|at| at.elapsed() >= BLAME_PARTS) {
                send(std::mem::take(&mut pending));
                sent = Some(Instant::now());
            }
        })
        .map_err(blame_refused)?;
    Ok(blame_view(b))
}

pub(super) fn history(
    rt: &Runtime,
    view: &GitView,
    repo: &str,
    path: &str,
    rev: Option<&str>,
    skip: u32,
) -> Result<HistoryPage, CommandError> {
    // Git's log alone: a commit's file whose name no folder here holds has its history too.
    check_object_path(path, true)?;
    rev.map_or(Ok(()), check_id)?;
    let o = view.open(rt, repo)?;
    let read = |o: &Opened| o.git.file_history(o.dir(), path, rev, skip).map_err(git_error);
    let (rows, more) = read_for_views(view, &o, read)?;
    Ok(HistoryPage {
        rows: rows
            .into_iter()
            .map(|c| HistoryRow {
                id: c.id,
                parents: c.parents,
                author: Author { name: c.author, email: c.email },
                at: secs(c.committed),
                subject: c.subject,
                path: c.path,
                from: c.from,
                letter: c.letter.to_string(),
            })
            .collect(),
        more,
    })
}

/// The largest side, and work file, the merge tool takes.
const MAX_MERGE: usize = 8 << 20;

pub(super) fn conflict(rt: &Runtime, view: &GitView, repo: &str, path: &str) -> Result<ConflictView, CommandError> {
    check_path(path)?;
    let o = view.open(rt, repo)?;
    read_for_views(view, &o, |o| conflict_of(view, o, path))
}

/// Bytes in the encoding of the file they are a version of; `None` where they are no text in it.
fn decoded(bytes: &[u8], encoding: &str) -> Option<String> {
    let known = monolith_workspace::text::encoding_for_label(encoding)?;
    monolith_workspace::text::decode(bytes, Some(known), None).ok().map(|(text, _)| text)
}

fn conflict_of(view: &GitView, o: &Opened, path: &str) -> Result<ConflictView, CommandError> {
    if Hidden::of(&view.ws, o.dir()).on_disk(path) {
        return Err(refuse_protected());
    }
    let c = o
        .git
        .conflict(&o.checkout, path)
        .map_err(git_error)?
        .ok_or_else(|| CommandError::refused("gone", "the file is in no conflict any more"))?;
    let state = o.git.in_progress(&o.checkout.roots).map_err(git_error)?;
    let branch = match o.git.current_branch(o.dir()).map_err(git_error)? {
        Some(branch) => branch,
        None => o.git.commit_of(o.dir(), "HEAD").map_err(git_error)?.map(|id| short(&id)).unwrap_or_default(),
    };
    let stash = match state {
        None => o.git.stashes(&o.checkout.roots).map_err(git_error)?.into_iter().next().map(|s| s.message),
        Some(_) => None,
    };
    let (current, incoming) = side_names(&branch, state.as_ref(), stash.as_deref());
    let side = |label: String, s: &conflicts::Side| ConflictSide {
        label,
        exists: s.exists,
        binary: s.binary || !s.plain,
        size: s.size,
    };
    let root = view.file_root(&o.entry)?;
    let mut too_large = false;
    let file = match view.ws.read_text(&root, path, None) {
        Ok(file) => Some(file),
        Err(FsErrorCode::TooLarge) => {
            too_large = true;
            None
        }
        Err(FsErrorCode::Binary | FsErrorCode::NotFound | FsErrorCode::Invalid) => None,
        Err(code) => return Err(crate::workspace::fs_error(code)),
    };
    let text_sides = [&c.current, &c.incoming].iter().all(|s| s.exists && s.plain && !s.binary);
    let merge = match &file {
        Some(file) if text_sides && file.text.len() <= MAX_MERGE => {
            let mut text = |s: &conflicts::Side| -> Result<Option<String>, CommandError> {
                let bytes = o.git.side_bytes(&o.checkout, path, s, MAX_MERGE).map_err(git_error)?;
                too_large |= bytes.is_none();
                Ok(bytes.and_then(|b| decoded(&b, &file.meta.encoding)))
            };
            let (a, b) = (text(&c.current)?, text(&c.incoming)?);
            a.zip(b).map(|(a, b)| cut_text(&file.text, &a, &b))
        }
        Some(_) if text_sides => {
            too_large = true;
            None
        }
        _ => None,
    };
    Ok(ConflictView {
        path: path.to_string(),
        kind: conflict_kind(c.kind),
        current: side(current, &c.current),
        incoming: side(incoming, &c.incoming),
        base: c.base.as_ref().map(|b| side("Base".into(), b)),
        too_large: too_large && text_sides && merge.is_none(),
        merge,
        markers: file.as_ref().is_some_and(|f| merge_text::has_blocks(&f.text)),
        version: file.as_ref().map(|f| f.version.clone()),
        encoding: file.as_ref().map(|f| SaveEncoding { encoding: f.meta.encoding.clone(), bom: f.meta.bom }),
    })
}

/// The work file cut into what merged and its conflicts, found in A and B.
fn cut_text(work: &str, current: &str, incoming: &str) -> MergeText {
    let cut = merge_text::cut(work, current, incoming);
    let span = |s: merge_text::Span| LineSpan { from: count(s.from), to: count(s.to) };
    let pieces = cut
        .pieces
        .into_iter()
        .map(|p| match p {
            merge_text::Piece::Clean(text) => MergePiece::Clean { text },
            merge_text::Piece::Conflict { current, incoming } => {
                MergePiece::Conflict { current: span(current), incoming: span(incoming) }
            }
        })
        .collect();
    MergeText { current: cut.current, incoming: cut.incoming, pieces, rebuilt: cut.rebuilt }
}

// ---- The repository of a file ----

/// The final path of `rel` in a root. A file that is gone has its nearest folder's, with the
/// rest of its path.
fn final_path(ws: &Workspace, root: &RootId, rel: &str) -> Result<PathBuf, CommandError> {
    let mut parts: Vec<&str> = rel.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    let mut rest: Vec<&str> = Vec::new();
    loop {
        match ws.external_target(root, &parts.join("/")) {
            Ok((path, _)) => return Ok(rest.iter().rev().fold(path, |p, part| p.join(part))),
            Err(FsErrorCode::NotFound) => match parts.pop() {
                Some(part) if part != ".." && part != "." => rest.push(part),
                _ => return Err(crate::workspace::fs_error(FsErrorCode::NotFound)),
            },
            Err(code) => return Err(crate::workspace::fs_error(code)),
        }
    }
}

pub(super) fn locate(rt: &Runtime, view: &GitView, root: &RootId, path: &str) -> Result<Located, CommandError> {
    crate::workspace::refresh_rules(rt, &view.ws, &rt.adapter.config().paths)?;
    let info = view.ws.root(root).ok_or_else(|| CommandError::not_found("no such folder"))?;
    // A picked file is a root of its own: its path is empty.
    let file = final_path(&view.ws, root, path)?;
    let state = |folder: FolderState| Ok(Located::State { folder });
    let Some(base) = file.parent().and_then(discover::nearest) else { return state(FolderState::None) };
    let git = match rt.git.find(rt) {
        Ok(git) => git,
        Err(e) => return state(without_git(&e)),
    };
    let a = access(&git, &view.ws, base).map_err(git_error)?;
    let Access::Open(checkout) = a else {
        if let Access::Not(Probe::NotTrusted { .. }) = &a {
            view.note_foreign(base);
        }
        return state(folder_state(&a, base));
    };
    let top = &checkout.roots.top_level;
    let rel = registry::rel_of(&file, top);
    if !path_within(&file, top) || path_within(&file, &checkout.roots.git_dir) || !plain_path(&rel) {
        return state(FolderState::None);
    }
    let entry = view.register_located(&checkout);
    tracing::debug!(repo = %entry.id, root = ?info.kind, "a file's repository");
    Ok(Located::Found { repo: entry.id.clone(), path: rel })
}

// ---- Commands ----

/// Runs `read` on a registered checkout, for its views.
async fn opened<T: Send + 'static>(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    read: impl Fn(&Runtime, &GitView, &Opened) -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?;
        read_for_views(&view, &o, |o| read(&rt, &view, o))
    })
    .await
}

/// One checkout's branch, changes and state.
#[tauri::command]
#[specta::specta]
pub async fn git_repo(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    level: RepoLevel,
) -> Result<RepoDetail, CommandError> {
    opened(rt, view, repo, move |rt, view, o| detail(rt, view, o, level)).await
}

/// Branches, remotes, tags, worktrees and stashes.
#[tauri::command]
#[specta::specta]
pub async fn git_refs(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
) -> Result<RefsView, CommandError> {
    opened(rt, view, repo, refs).await
}

/// The commits from `tips`, newest first, streamed while git prints. A page says the order of the
/// rows it goes on from (`ordered`); a read from the top leaves it to the core.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn git_graph(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    tips: Vec<Oid>,
    skip: u32,
    limit: u32,
    ordered: Option<bool>,
    on_chunk: Channel<GraphChunk>,
) -> Result<GraphEnd, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        // What was sent cannot be taken back: it does not start over.
        let o = view.open(&rt, &repo)?.for_views(&view);
        graph(&rt, &o, &tips, skip, limit, ordered, &mut |chunk| on_chunk.send(chunk).is_ok())
    })
    .await
}

/// One commit (or stash): its message, people, parents and files.
#[tauri::command]
#[specta::specta]
pub async fn git_commit_view(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    id: Oid,
) -> Result<CommitView, CommandError> {
    opened(rt, view, repo, move |_, _, o| commit_view(o, &id)).await
}

/// The files a run of commits changed together: `newest` against the first parent of `oldest`.
#[tauri::command]
#[specta::specta]
pub async fn git_range_view(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    oldest: Oid,
    newest: Oid,
) -> Result<RangeView, CommandError> {
    opened(rt, view, repo, move |_, _, o| range_view(o, &oldest, &newest)).await
}

/// One file's diff.
#[tauri::command]
#[specta::specta]
pub async fn git_diff(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    source: DiffSource,
    context: Option<u32>,
) -> Result<FileDiff, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || file_diff(&rt, &view, &repo, &source, context)).await
}

/// A file's bytes on one side (pictures), at most 16 MiB.
#[tauri::command]
#[specta::specta]
pub async fn git_blob(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    side: BlobSide,
) -> Result<BlobBytes, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || blob_bytes(&rt, &view, &repo, &side)).await
}

/// The commit of every line of a file (`notTracked` when git does not know it); what git tells on
/// the way, the newest changes first, comes on `on_part`.
#[tauri::command]
#[specta::specta]
pub async fn git_blame(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    path: String,
    rev: Option<Oid>,
    on_part: Channel<BlamePart>,
) -> Result<BlameView, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        blame_streamed(&rt, &view, &repo, &path, rev.as_deref(), &mut |part| {
            // A view that went away reads the answer, or nothing.
            let _ = on_part.send(part);
        })
    })
    .await
}

/// Whether HEAD holds a file: a file's tab offers its Blame and History then.
#[tauri::command]
#[specta::specta]
pub async fn git_in_head(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    path: String,
) -> Result<bool, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || in_head(&rt, &view, &repo, &path)).await
}

/// The commits that changed a file, through its renames.
#[tauri::command]
#[specta::specta]
pub async fn git_file_history(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    path: String,
    rev: Option<Oid>,
    skip: u32,
) -> Result<HistoryPage, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || history(&rt, &view, &repo, &path, rev.as_deref(), skip)).await
}

/// A file in conflict: its sides and its text.
#[tauri::command]
#[specta::specta]
pub async fn git_conflict(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    path: String,
) -> Result<ConflictView, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || conflict(&rt, &view, &repo, &path)).await
}

/// The repository of a file in any root, or why there is none.
#[tauri::command]
#[specta::specta]
pub async fn git_locate(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    root: RootId,
    path: String,
) -> Result<Located, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || locate(&rt, &view, &root, &path)).await
}
