//! Undo and Redo: what Monolith's own operations did, kept per
//! checkout in `git_journal`, and, for what happened outside, HEAD's reflog.
//!
//! An entry holds what is needed to go back and forth: HEAD before and after, the refs it moved,
//! the index (a tree, or the entries of its paths) and files as they were (a snapshot). Each step
//! first looks whether everything is still as it was left: otherwise it is off (`changed`), and
//! nothing is touched. HEAD moves with `reset --keep` or `--soft`, never `--hard`; files come back
//! through the workspace guard's write.

use std::time::Duration;

use monolith_adapter_claude::session::now;
use monolith_core::workspace::{FileVersion, FsErrorCode};
use monolith_core::{RootId, Timestamp};
use monolith_git::checks::is_commit_id;
use monolith_git::index::IndexEntry;
use monolith_git::sequence::Reset;
use monolith_git::snapshot::{FileState, Snapshot};
use monolith_git::stash::NewStash;
use monolith_git::state::short;
use monolith_git::undo::{Head, OutsideKind};
use monolith_git::{Checkout, Git, GitError, native_path};
use monolith_store::{JournalRow, path_key};
use serde::{Deserialize, Serialize};

use super::registry::{GitView, Opened};
use super::views::{UndoOff, UndoView};
use crate::runtime::{CommandError, Runtime};

/// Entries kept per checkout, and for how long; snapshots of files less long: git lets go of their
/// objects after two weeks.
const KEPT: u32 = 50;
const KEPT_FOR: Duration = Duration::from_secs(30 * 24 * 60 * 60);
const FILES_KEPT_FOR: Duration = Duration::from_secs(10 * 24 * 60 * 60);
/// Entries looked through for one that can still be used.
const LOOKED_AT: usize = 20;

/// What an entry is of.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Commit,
    Amend,
    Switch,
    BranchCreate,
    BranchDelete,
    BranchRename,
    /// A branch that is not checked out went forward.
    Forward,
    TagCreate,
    TagDelete,
    Merge,
    /// The upstream brought in by Pull, merged or rebased onto.
    Pull,
    Rebase,
    CherryPick,
    Revert,
    /// Commits of the branch made one; its label is the id of the commit it made.
    Squash,
    /// Soft or mixed.
    Reset,
    HardReset,
    StashPush,
    StashPop,
    StashApply,
    StashDrop,
    StashRename,
    Discard,
    DiscardLines,
    Restore,
    Ignore,
}

const KINDS: [Kind; 26] = [
    Kind::Commit,
    Kind::Amend,
    Kind::Switch,
    Kind::BranchCreate,
    Kind::BranchDelete,
    Kind::BranchRename,
    Kind::Forward,
    Kind::TagCreate,
    Kind::TagDelete,
    Kind::Merge,
    Kind::Pull,
    Kind::Rebase,
    Kind::CherryPick,
    Kind::Revert,
    Kind::Squash,
    Kind::Reset,
    Kind::HardReset,
    Kind::StashPush,
    Kind::StashPop,
    Kind::StashApply,
    Kind::StashDrop,
    Kind::StashRename,
    Kind::Discard,
    Kind::DiscardLines,
    Kind::Restore,
    Kind::Ignore,
];

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Commit => "commit",
            Kind::Amend => "amend",
            Kind::Switch => "switch",
            Kind::BranchCreate => "branchCreate",
            Kind::BranchDelete => "branchDelete",
            Kind::BranchRename => "branchRename",
            Kind::Forward => "forward",
            Kind::TagCreate => "tagCreate",
            Kind::TagDelete => "tagDelete",
            Kind::Merge => "merge",
            Kind::Pull => "pull",
            Kind::Rebase => "rebase",
            Kind::CherryPick => "cherryPick",
            Kind::Revert => "revert",
            Kind::Squash => "squash",
            Kind::Reset => "reset",
            Kind::HardReset => "hardReset",
            Kind::StashPush => "stashPush",
            Kind::StashPop => "stashPop",
            Kind::StashApply => "stashApply",
            Kind::StashDrop => "stashDrop",
            Kind::StashRename => "stashRename",
            Kind::Discard => "discard",
            Kind::DiscardLines => "discardLines",
            Kind::Restore => "restore",
            Kind::Ignore => "ignore",
        }
    }

    fn parse(text: &str) -> Option<Kind> {
        KINDS.into_iter().find(|k| k.as_str() == text)
    }

    /// It brings files back that were written over.
    fn has_files(self) -> bool {
        matches!(
            self,
            Kind::HardReset
                | Kind::StashPop
                | Kind::StashApply
                | Kind::Discard
                | Kind::DiscardLines
                | Kind::Restore
                | Kind::Ignore
        )
    }

    fn of(outside: OutsideKind) -> Kind {
        match outside {
            OutsideKind::Commit => Kind::Commit,
            OutsideKind::Amend => Kind::Amend,
            OutsideKind::Merge | OutsideKind::Pull | OutsideKind::Reset => Kind::Merge,
            OutsideKind::Rebase => Kind::Rebase,
            OutsideKind::CherryPick => Kind::CherryPick,
            OutsideKind::Revert => Kind::Revert,
            OutsideKind::Switch => Kind::Switch,
        }
    }
}

/// A ref an operation moved: its whole name, where it was and where it went (`None`: not there).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefMove {
    pub name: String,
    pub before: Option<String>,
    pub after: Option<String>,
}

/// What it takes to go back and forth.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    /// What the buttons name: a subject, a branch, a file.
    pub label: String,
    pub before: Head,
    pub after: Head,
    pub refs: Vec<RefMove>,
    /// The index as a tree, where it moves as a whole.
    pub index_before: Option<String>,
    pub index_after: Option<String>,
    /// The index's entries of these paths, where only they changed.
    pub paths: Vec<String>,
    pub entries_before: Vec<IndexEntry>,
    pub entries_after: Vec<IndexEntry>,
    pub files_before: Vec<FileState>,
    pub files_after: Vec<FileState>,
    /// A stash's message (a commit's is never kept: it is in the commit).
    pub message: Option<String>,
    /// The stash entry's commit, and what it was called.
    pub stash: Option<String>,
    pub title: Option<String>,
    /// What a stash took: `None` everything.
    pub stashed: Option<Vec<String>>,
    /// The stash took what was staged only.
    pub staged: bool,
    /// A deleted branch's settings.
    pub settings: Vec<(String, String)>,
}

impl Entry {
    /// A step of HEAD alone.
    pub fn moved(label: impl Into<String>, before: Head, after: Head) -> Entry {
        Entry { label: label.into(), before, after, ..Entry::default() }
    }

    /// Files and index entries as an operation found and left them.
    pub fn files(
        label: impl Into<String>,
        head: Head,
        before: (Snapshot, Vec<IndexEntry>),
        after: (Snapshot, Vec<IndexEntry>),
    ) -> Entry {
        let paths = before.0.files.iter().map(|f| f.path.clone()).collect();
        Entry {
            label: label.into(),
            before: head.clone(),
            after: head,
            paths,
            entries_before: before.1,
            entries_after: after.1,
            files_before: before.0.files,
            files_after: after.0.files,
            ..Entry::default()
        }
    }

    /// Files only: the index is none of its business.
    pub fn without_index(mut self) -> Entry {
        self.paths.clear();
        self.entries_before.clear();
        self.entries_after.clear();
        self
    }

    /// The objects it needs.
    fn objects(&self) -> Vec<&str> {
        let contents = self.files_before.iter().chain(&self.files_after).filter_map(|f| f.content.as_ref());
        let mut ids: Vec<&str> = contents.map(|c| c.oid.as_str()).collect();
        ids.extend(self.stash.as_deref());
        ids.extend(self.index_before.as_deref());
        ids.extend(self.index_after.as_deref());
        ids.extend(self.refs.iter().flat_map(|r| r.before.as_deref().into_iter().chain(r.after.as_deref())));
        ids.sort_unstable();
        ids.dedup();
        ids
    }
}

/// Which way.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Way {
    Undo,
    Redo,
}

/// What would be taken back or done again.
#[derive(Clone, Debug)]
pub struct Candidate {
    /// Its row; `None` for what was done outside.
    pub row: Option<i64>,
    pub kind: Kind,
    pub entry: Entry,
    pub at: Timestamp,
}

impl Kind {
    /// What it is called is a commit's subject: it is read from the commit, never kept.
    fn named_by_commit(self) -> bool {
        matches!(self, Kind::Commit | Kind::Amend | Kind::CherryPick | Kind::Revert)
    }
}

impl Candidate {
    /// What the buttons say of it.
    pub fn view(&self, git: &Git, c: &Checkout) -> UndoView {
        let label = match (&self.entry.label, &self.entry.after.oid) {
            (label, Some(oid)) if label.is_empty() && (self.kind.named_by_commit() || self.kind == Kind::Merge) => {
                git.subject(&c.roots.top_level, oid).ok().flatten().unwrap_or_default()
            }
            (made, _) if self.kind == Kind::Squash && is_commit_id(made) => {
                git.subject(&c.roots.top_level, made).ok().flatten().unwrap_or_else(|| short(made))
            }
            (label, _) => label.clone(),
        };
        UndoView { kind: self.kind.as_str().to_string(), label }
    }
}

fn checkout_key(c: &Checkout) -> String {
    path_key(&c.roots.git_dir)
}

fn ago(span: Duration) -> Timestamp {
    Timestamp(now().0 - i64::try_from(span.as_millis()).unwrap_or(i64::MAX))
}

/// Keeps what an operation did; what was taken back before cannot be done again now. Its row.
pub fn record(rt: &Runtime, c: &Checkout, kind: Kind, entry: &Entry) -> Option<i64> {
    let key = checkout_key(c);
    let mut entry = entry.clone();
    if kind.named_by_commit() {
        entry.label.clear();
    }
    let kept = serde_json::to_string(&entry).map_err(|e| e.to_string()).and_then(|data| {
        let store = &rt.store;
        store.forget_undone(&key).map_err(|e| e.to_string())?;
        let row = store.add_git_journal(&key, kind.as_str(), now(), true, &data).map_err(|e| e.to_string())?;
        store.trim_git_journal(&key, KEPT, ago(KEPT_FOR)).map_err(|e| e.to_string())?;
        Ok(row)
    });
    kept.map_err(|e| tracing::warn!(error = %e, "what an operation did cannot be kept for Undo")).ok()
}

/// What an operation that was kept before it ran ([`record`], so that an app that ends half way
/// leaves it for Undo) did in the end; `None`: nothing, it is forgotten.
pub fn settle(rt: &Runtime, row: i64, entry: Option<&Entry>) {
    let settled = match entry {
        Some(entry) => serde_json::to_string(entry)
            .map_err(|e| e.to_string())
            .and_then(|data| rt.store.move_git_journal(row, true, Some(&data)).map_err(|e| e.to_string())),
        None => rt.store.delete_git_journal(row).map_err(|e| e.to_string()),
    };
    if let Err(e) = settled {
        tracing::warn!(error = %e, "what an operation did cannot be kept for Undo");
    }
}

/// What was taken back of what happened outside, so that it can be done again.
fn record_undone(rt: &Runtime, c: &Checkout, kind: Kind, entry: &Entry) {
    let key = checkout_key(c);
    let kept = serde_json::to_string(entry)
        .map_err(|e| e.to_string())
        .and_then(|data| rt.store.add_git_journal(&key, kind.as_str(), now(), false, &data).map_err(|e| e.to_string()));
    if let Err(e) = kept {
        tracing::warn!(error = %e, "what was taken back cannot be kept for Redo");
    }
}

fn candidate_of(row: &JournalRow) -> Option<Candidate> {
    let kind = Kind::parse(&row.kind)?;
    let entry = serde_json::from_str(&row.data).ok()?;
    Some(Candidate { row: Some(row.id), kind, entry, at: row.at })
}

/// The newest entry one way that can still be used: one that is unreadable, too old for its files
/// or whose objects git let go of is dropped.
fn top(rt: &Runtime, git: &Git, c: &Checkout, done: bool) -> Option<Candidate> {
    let key = checkout_key(c);
    for _ in 0..LOOKED_AT {
        let row = rt.store.git_journal_top(&key, done).ok()??;
        let usable = candidate_of(&row).filter(|cand| {
            let fresh = !cand.kind.has_files() || cand.at >= ago(FILES_KEPT_FOR);
            fresh && git.has_objects(c, &cand.entry.objects()).unwrap_or(false)
        });
        match usable {
            Some(cand) => return Some(cand),
            None => {
                if let Err(e) = rt.store.delete_git_journal(row.id) {
                    tracing::warn!(error = %e, "an entry for Undo cannot be dropped");
                    return None;
                }
            }
        }
    }
    None
}

/// What Undo would take back now: the newest entry while HEAD is where it left it, else what
/// HEAD's reflog says was done outside.
pub fn undo_candidate(rt: &Runtime, git: &Git, c: &Checkout, head: &Head) -> Result<Option<Candidate>, GitError> {
    if let Some(cand) = top(rt, git, c, true)
        && cand.entry.after == *head
    {
        return Ok(Some(cand));
    }
    // HEAD is where Monolith's own Undo moved it: the reflog's newest line is that step, which is
    // nothing done outside (taking it back would be the Redo).
    if top(rt, git, c, false)
        .is_some_and(|undone| undone.entry.before == *head && undone.entry.before != undone.entry.after)
    {
        return Ok(None);
    }
    let Some(outside) = git.outside(c, head)? else { return Ok(None) };
    let kind = Kind::of(outside.kind);
    let label = match kind {
        Kind::Switch if is_commit_id(&outside.label) => short(&outside.label),
        _ => outside.label,
    };
    let entry = Entry::moved(label, outside.before, head.clone());
    Ok(Some(Candidate { row: None, kind, entry, at: now() }))
}

/// What Redo would do again now: the newest entry taken back while HEAD is where that left it.
/// HEAD moved since: what was taken back is forgotten.
pub fn redo_candidate(rt: &Runtime, git: &Git, c: &Checkout, head: &Head) -> Option<Candidate> {
    let cand = top(rt, git, c, false)?;
    if cand.entry.before == *head {
        return Some(cand);
    }
    if let Err(e) = rt.store.forget_undone(&checkout_key(c)) {
        tracing::warn!(error = %e, "what was taken back cannot be forgotten");
    }
    None
}

/// Undo takes commits off the branch that this operation made: they may be somebody else's by
/// now. A fast-forward, a reset and what moved HEAD outside to a commit that was there brought
/// nothing of their own; taking them back rewrites nothing that was published.
fn takes_back_made(git: &Git, dir: &std::path::Path, cand: &Candidate) -> Result<bool, GitError> {
    Ok(match cand.kind {
        Kind::Commit | Kind::Amend | Kind::Rebase | Kind::CherryPick | Kind::Revert | Kind::Squash => true,
        // A merge commit of its own: two parents, the first where HEAD was.
        Kind::Merge => match (&cand.entry.after.oid, &cand.entry.before.oid) {
            (Some(after), Some(before)) => {
                git.parent(dir, after, 2)?.is_some() && git.parent(dir, after, 1)?.as_deref() == Some(before.as_str())
            }
            _ => false,
        },
        // A pull that merged, or that put this branch's own commits on top of the remote's: a
        // fast-forward brought only what was there.
        Kind::Pull => match (&cand.entry.after.oid, &cand.entry.before.oid) {
            (Some(after), Some(before)) => {
                let merged = git.parent(dir, after, 2)?.is_some()
                    && git.parent(dir, after, 1)?.as_deref() == Some(before.as_str());
                merged || !git.is_ancestor(dir, before, after)?
            }
            _ => false,
        },
        _ => false,
    })
}

/// Why a step cannot be taken now; `None` when it can. The candidate's HEAD is where it is now.
/// `thorough`: every kept file is read again (right before the step); otherwise a file whose size
/// and write time did not change since it was last read counts as it was, which the buttons of a
/// view that refreshes often use.
pub fn blocked(
    git: &Git,
    c: &Checkout,
    cand: &Candidate,
    way: Way,
    pushed_head: bool,
    thorough: bool,
) -> Result<Option<UndoOff>, GitError> {
    let dir = &c.roots.top_level;
    let e = &cand.entry;
    let undo = way == Way::Undo;
    if undo && pushed_head && takes_back_made(git, dir, cand)? {
        return Ok(Some(UndoOff::Pushed));
    }
    let changed = Ok(Some(UndoOff::Changed));
    // Files, index and refs are as the last step left them.
    let (files, entries, index) = if undo {
        (&e.files_after, &e.entries_after, &e.index_after)
    } else {
        (&e.files_before, &e.entries_before, &e.index_before)
    };
    let holds = |f: &FileState| if thorough { f.holds(dir) } else { f.holds_as_seen(dir) };
    if !files.iter().all(holds) || git.index_entries(dir, &e.paths)? != *entries {
        return changed;
    }
    if let Some(tree) = index
        && !git.index_is(dir, tree)?
    {
        return changed;
    }
    for r in &e.refs {
        let now = if undo { &r.after } else { &r.before };
        if git.ref_oid(dir, &r.name)? != *now {
            return changed;
        }
    }
    let listed = |oid: &str| -> Result<bool, GitError> { Ok(git.stashes(&c.roots)?.iter().any(|s| s.oid == oid)) };
    let stash = e.stash.as_deref().unwrap_or_default();
    let fits = match (cand.kind, way) {
        // Redo of a commit makes HEAD what was committed: only while the index holds it.
        (Kind::Commit | Kind::Amend, Way::Redo) => {
            e.after.oid.as_deref().is_none_or(|oid| git.index_is(dir, oid).unwrap_or(false))
        }
        // The stash is on top (and, right before the step, nothing it holds was touched since).
        (Kind::StashPush, Way::Undo) if !thorough => git.stash_top(dir)?.as_deref() == Some(stash),
        (Kind::StashPush, Way::Undo) => {
            let top = git.stash_top(dir)?;
            let held: std::collections::HashSet<String> = match &e.stashed {
                Some(paths) => paths.iter().cloned().collect(),
                None => git.stash_files(dir, stash)?.all().into_iter().collect(),
            };
            let status = git.status(dir)?;
            let touched = status.changed.iter().map(|f| &f.path).chain(&status.untracked).any(|p| held.contains(p));
            top.as_deref() == Some(stash) && !touched
        }
        (Kind::StashPop | Kind::StashApply, Way::Redo) | (Kind::StashRename, _) | (Kind::StashDrop, Way::Redo) => {
            listed(stash)?
        }
        (Kind::StashDrop, Way::Undo) => !listed(stash)?,
        _ => true,
    };
    Ok((!fits).then_some(UndoOff::Changed))
}

/// The buttons' state for a checkout: what each would do, or why it is off.
pub fn state(
    rt: &Runtime,
    git: &Git,
    c: &Checkout,
    head: &Head,
    unfinished: bool,
    pushed_head: bool,
) -> (Option<UndoView>, Option<UndoOff>, Option<UndoView>, Option<UndoOff>) {
    let side = |cand: Option<Candidate>, way: Way| -> (Option<UndoView>, Option<UndoOff>) {
        // Undo says why it is off while something is unfinished, Redo only what it would redo.
        if unfinished && (way == Way::Undo || cand.is_some()) {
            return (cand.map(|cand| cand.view(git, c)), Some(UndoOff::Unfinished));
        }
        let Some(cand) = cand else { return (None, Some(UndoOff::Nothing)) };
        let off = blocked(git, c, &cand, way, pushed_head, false).unwrap_or_else(|e| {
            tracing::info!(code = e.code(), "whether Undo can go is not known");
            Some(UndoOff::Changed)
        });
        (Some(cand.view(git, c)), off)
    };
    let undo = undo_candidate(rt, git, c, head).unwrap_or_else(|e| {
        tracing::info!(code = e.code(), "what Undo would take back is not known");
        None
    });
    let redo = redo_candidate(rt, git, c, head);
    let (undo, undo_off) = side(undo, Way::Undo);
    let (redo, redo_off) = side(redo, Way::Redo);
    (undo, undo_off, redo, redo_off)
}

/// What a step needs to write files.
pub struct Writer<'a> {
    pub view: &'a GitView,
    pub o: &'a Opened,
}

impl Writer<'_> {
    /// Files become what `to` says, where they are what `from` says (the caller looked). When one
    /// of them cannot be written, those written before go back to what `from` says: the files are
    /// all as they were, or all as `to` says.
    pub fn restore(&self, from: &[FileState], to: &[FileState]) -> Result<(), CommandError> {
        let root = self.view.write_root(&self.o.entry)?;
        let mut written: Vec<&FileState> = Vec::new();
        let Err(e) = self.write_files(&root, from, to, &mut written) else { return Ok(()) };
        let back_from: Vec<FileState> = written.iter().map(|s| (*s).clone()).collect();
        let back_to: Vec<FileState> = written
            .iter()
            .map(|s| {
                let was = from.iter().find(|f| f.path == s.path);
                was.cloned().unwrap_or_else(|| FileState { path: s.path.clone(), content: None })
            })
            .collect();
        if let Err(again) = self.write_files(&root, &back_from, &back_to, &mut Vec::new()) {
            tracing::warn!(code = again.code.as_deref().unwrap_or_default(), "files written half way stay so");
        }
        Err(e)
    }

    fn write_files<'s>(
        &self,
        root: &RootId,
        from: &[FileState],
        to: &'s [FileState],
        written: &mut Vec<&'s FileState>,
    ) -> Result<(), CommandError> {
        let ws = &self.view.ws;
        let mut gone: Vec<&'s FileState> = Vec::new();
        for state in to {
            let was = from.iter().find(|f| f.path == state.path).and_then(|f| f.content.as_ref());
            let expected =
                was.map(|c| FileVersion { size: c.size, mtime_ms: 0, tag: String::new(), sha256: Some(c.sha.clone()) });
            match &state.content {
                Some(content) => {
                    let bytes = self
                        .o
                        .git
                        .kept_bytes(&self.o.checkout, content)
                        .map_err(super::git_error)?
                        .ok_or_else(|| CommandError::refused("gone", "git let go of what was kept"))?;
                    if expected.is_none() {
                        ws.create_parents(root, &state.path).map_err(crate::workspace::fs_error)?;
                    }
                    match ws.write_bytes(root, &state.path, &bytes, expected.as_ref(), true) {
                        Ok(_) => written.push(state),
                        Err(FsErrorCode::Conflict) => {
                            return Err(CommandError::refused("stale", "the file changed meanwhile"));
                        }
                        Err(code) => return Err(crate::workspace::fs_error(code)),
                    }
                }
                None if was.is_some() => gone.push(state),
                None => {}
            }
        }
        if !gone.is_empty() {
            let paths: Vec<String> = gone.iter().map(|s| s.path.clone()).collect();
            ws.trash(root, &paths, 0).map_err(crate::workspace::fs_error)?;
            written.extend(gone);
        }
        Ok(())
    }

    /// Paths of the checkout that are there go to the Recycle Bin.
    fn trash(&self, paths: &[String]) -> Result<(), CommandError> {
        let top = self.o.dir();
        let there: Vec<String> =
            paths.iter().filter(|p| std::fs::symlink_metadata(top.join(native_path(p))).is_ok()).cloned().collect();
        if there.is_empty() {
            return Ok(());
        }
        let root = self.view.write_root(&self.o.entry)?;
        self.view.ws.trash(&root, &there, 0).map_err(crate::workspace::fs_error)
    }
}

/// Runs one git step of the operation that takes the step.
pub type Runner<'a> =
    dyn Fn(&mut dyn FnMut(&monolith_git::WriteRun<'_>) -> Result<(), GitError>) -> Result<(), GitError> + 'a;

/// How a step went.
pub enum Stepped {
    /// With what is to be kept of it from now on, when that changed.
    Done(Option<Box<Entry>>),
    /// Something git does not know is in the way; nothing was touched.
    InTheWay(Vec<String>),
}

/// Takes `cand` back, or does it again. The caller looked that it can ([`blocked`]) and holds the
/// repository; HEAD is compared again right before each command. `rescue` runs what puts a step
/// that did not go back where it began, which no Cancel stops.
pub fn step(
    w: &Writer<'_>,
    cand: &Candidate,
    way: Way,
    run: &Runner<'_>,
    rescue: &Runner<'_>,
) -> Result<Stepped, StepError> {
    let (o, git) = (w.o, &w.o.git);
    let dir = o.dir();
    let e = &cand.entry;
    let (from, to) = if way == Way::Undo { (&e.after, &e.before) } else { (&e.before, &e.after) };
    // As it was when the step was offered, right before it is taken.
    let head = git.head_of(dir)?;
    if head != *from {
        return Err(StepError::Moved);
    }
    let undo = way == Way::Undo;
    let pick =
        |before: &'_ Option<String>, after: &'_ Option<String>| if undo { before.clone() } else { after.clone() };
    let mut in_the_way = Vec::new();
    match cand.kind {
        Kind::Commit | Kind::Amend => {
            let target = to.oid.clone();
            run(&mut |r| match (&target, &from.oid) {
                (Some(oid), _) if head.oid.is_some() => git.reset(dir, Reset::Soft, oid, r),
                // Before the first commit there is no HEAD to reset.
                (Some(oid), _) => {
                    let branch = to.branch.as_deref().ok_or_else(|| GitError::Invalid("no branch".into()))?;
                    git.put_ref(dir, &format!("refs/heads/{branch}"), oid, None, r)
                }
                (None, Some(at)) => git.unborn_again(dir, at, r),
                (None, None) => Ok(()),
            })?;
        }
        // A branch the switch took forward goes back after HEAD left it, and forward again before
        // HEAD goes to it: never under HEAD.
        Kind::Switch if undo => {
            run(&mut |r| go_to(git, dir, to, r))?;
            move_refs(git, dir, &e.refs, true, run)?;
        }
        Kind::Switch => {
            move_refs(git, dir, &e.refs, false, run)?;
            if let Err(err) = run(&mut |r| go_to(git, dir, to, r)) {
                if !e.refs.is_empty()
                    && git.head_of(dir).is_ok_and(|now| now == *from)
                    && let Err(again) = move_refs(git, dir, &e.refs, true, rescue)
                {
                    tracing::warn!(code = again.code(), "a branch went forward again and HEAD did not follow");
                }
                return Err(err.into());
            }
        }
        Kind::BranchCreate => {
            let made = e.refs.first().ok_or_else(|| GitError::Invalid("no branch".into()))?;
            let name = made.name.strip_prefix("refs/heads/").unwrap_or(&made.name).to_string();
            let start = made.after.clone().ok_or_else(|| GitError::Invalid("no start".into()))?;
            // Made without switching to it: HEAD stayed, only the branch comes and goes.
            let switched = e.before != e.after;
            if undo && !switched {
                run(&mut |r| git.delete_ref(dir, &made.name, &start, r))?;
            } else if undo {
                run(&mut |r| {
                    go_to(git, dir, to, r)?;
                    git.delete_ref(dir, &made.name, &start, r)
                })?;
            } else if switched {
                run(&mut |r| git.switch_new(dir, &name, &start, r))?;
            } else {
                run(&mut |r| git.branch_at(dir, &name, &start, r))?;
            }
        }
        Kind::BranchDelete => {
            let gone = e.refs.first().ok_or_else(|| GitError::Invalid("no branch".into()))?;
            let oid = gone.before.clone().ok_or_else(|| GitError::Invalid("no commit".into()))?;
            let name = gone.name.strip_prefix("refs/heads/").unwrap_or(&gone.name).to_string();
            if undo {
                run(&mut |r| {
                    git.put_ref(dir, &gone.name, &oid, None, r)?;
                    git.put_branch_settings(dir, &e.settings, r)
                })?;
            } else {
                run(&mut |r| git.branch_delete(dir, &name, r))?;
            }
        }
        Kind::BranchRename => {
            let [old, new] = e.refs.as_slice() else { return Err(GitError::Invalid("not a rename".into()).into()) };
            let short = |r: &RefMove| r.name.strip_prefix("refs/heads/").unwrap_or(&r.name).to_string();
            let (a, b) = if undo { (short(new), short(old)) } else { (short(old), short(new)) };
            run(&mut |r| git.branch_rename(dir, &a, &b, r))?;
        }
        Kind::Forward | Kind::TagCreate | Kind::TagDelete => move_refs(git, dir, &e.refs, undo, run)?,
        Kind::Merge | Kind::Pull | Kind::Rebase | Kind::CherryPick | Kind::Revert | Kind::Squash => {
            let oid = to.oid.clone().ok_or_else(|| GitError::Invalid("no commit".into()))?;
            let mut blocked = Vec::new();
            run(&mut |r| {
                blocked = git.keep_move(&o.checkout, &oid, r)?;
                Ok(())
            })?;
            in_the_way = blocked;
        }
        Kind::Reset => {
            let oid = to.oid.clone().ok_or_else(|| GitError::Invalid("no commit".into()))?;
            let tree = pick(&e.index_before, &e.index_after);
            run(&mut |r| {
                git.reset(dir, Reset::Soft, &oid, r)?;
                match &tree {
                    Some(tree) => git.put_index_tree(dir, tree, r),
                    None => Ok(()),
                }
            })?;
        }
        Kind::HardReset if undo => return undo_hard(w, e, run, rescue),
        Kind::HardReset => return redo_hard(w, e, run, rescue),
        Kind::StashPush => {
            let oid = e.stash.clone().ok_or_else(|| GitError::Invalid("no stash".into()))?;
            if undo {
                let mut conflicts = false;
                run(&mut |r| {
                    conflicts = git.stash_apply(&o.checkout.roots, &oid, true, r)?;
                    Ok(())
                })?;
                if conflicts {
                    return Err(StepError::Conflicts);
                }
            } else {
                let paths = e.stashed.clone();
                let new = NewStash { message: e.message.as_deref(), paths: paths.as_deref(), staged: e.staged };
                let mut made = None;
                run(&mut |r| {
                    made = git.stash_push(dir, &new, r)?;
                    Ok(())
                })?;
                let made = made.ok_or_else(|| GitError::Invalid("there was nothing to put aside".into()))?;
                return Ok(Stepped::Done(Some(Box::new(Entry { stash: Some(made), ..e.clone() }))));
            }
        }
        Kind::StashPop | Kind::StashApply => {
            let oid = e.stash.clone().ok_or_else(|| GitError::Invalid("no stash".into()))?;
            if undo {
                w.restore(&e.files_after, &e.files_before)?;
                run(&mut |r| git.put_index_entries(dir, &e.paths, &e.entries_before, r))?;
                let listed = git.stashes(&o.checkout.roots)?.iter().any(|s| s.oid == oid);
                if cand.kind == Kind::StashPop && !listed {
                    let title = e.title.clone().unwrap_or_default();
                    run(&mut |r| git.stash_store(dir, &oid, &title, r))?;
                }
            } else {
                let drop = cand.kind == Kind::StashPop;
                run(&mut |r| git.stash_apply(&o.checkout.roots, &oid, drop, r).map(drop_bool))?;
            }
        }
        Kind::StashDrop => {
            let oid = e.stash.clone().ok_or_else(|| GitError::Invalid("no stash".into()))?;
            let title = e.title.clone().unwrap_or_default();
            if undo {
                run(&mut |r| git.stash_store(dir, &oid, &title, r))?;
            } else {
                run(&mut |r| git.stash_drop(&o.checkout.roots, &oid, r).map(drop))?;
            }
        }
        Kind::StashRename => {
            let oid = e.stash.clone().ok_or_else(|| GitError::Invalid("no stash".into()))?;
            let name = if undo { e.title.clone() } else { e.message.clone() }.unwrap_or_default();
            run(&mut |r| git.stash_rename(&o.checkout.roots, &oid, &name, r).map(drop))?;
        }
        Kind::Discard | Kind::DiscardLines | Kind::Restore | Kind::Ignore => {
            let (files_from, files_to) =
                if undo { (&e.files_after, &e.files_before) } else { (&e.files_before, &e.files_after) };
            let entries = if undo { &e.entries_before } else { &e.entries_after };
            w.restore(files_from, files_to)?;
            if !e.paths.is_empty() {
                run(&mut |r| git.put_index_entries(dir, &e.paths, entries, r))?;
            }
        }
    }
    if !in_the_way.is_empty() {
        return Ok(Stepped::InTheWay(in_the_way));
    }
    Ok(Stepped::Done(None))
}

fn drop_bool(_: bool) {}

/// HEAD goes where `head` was: to its branch, else to its commit.
fn go_to(git: &Git, dir: &std::path::Path, head: &Head, r: &monolith_git::WriteRun<'_>) -> Result<(), GitError> {
    match (&head.branch, &head.oid) {
        (Some(branch), _) => git.switch_branch(dir, branch, r),
        (None, Some(oid)) => git.switch_detached(dir, oid, r),
        (None, None) => Err(GitError::Invalid("nowhere to go".into())),
    }
}

/// The refs an entry moved go where they were before it (`back`), or where it left them; each
/// only from where the other side has it.
fn move_refs(git: &Git, dir: &std::path::Path, refs: &[RefMove], back: bool, run: &Runner<'_>) -> Result<(), GitError> {
    for m in refs {
        let (now_at, then) = if back { (&m.after, &m.before) } else { (&m.before, &m.after) };
        run(&mut |r| match (then, now_at) {
            (Some(then), now_at) => git.put_ref(dir, &m.name, then, now_at.as_deref(), r),
            (None, Some(now_at)) => git.delete_ref(dir, &m.name, now_at, r),
            (None, None) => Ok(()),
        })?;
    }
    Ok(())
}

/// Undo of a hard reset, never with `--hard`: HEAD goes back with `reset --keep`, which takes
/// along every file that differs between the two commits and that nobody changed since (also
/// those the reset wrote over, which it left as the commit has them), and refuses where somebody
/// did. Then the files the reset wrote over get their bytes back, over what the move left at their
/// paths, and the index is as it was. When a file cannot be written, the files written go back
/// and so does HEAD: the step can be taken again.
fn undo_hard(w: &Writer<'_>, e: &Entry, run: &Runner<'_>, rescue: &Runner<'_>) -> Result<Stepped, StepError> {
    let (o, git) = (w.o, &w.o.git);
    let dir = o.dir();
    let (Some(back), Some(at)) = (e.before.oid.clone(), e.after.oid.clone()) else {
        return Err(GitError::Invalid("no commit".into()).into());
    };
    let mut blocked = Vec::new();
    run(&mut |r| {
        blocked = git.keep_move(&o.checkout, &back, r)?;
        Ok(())
    })?;
    if !blocked.is_empty() {
        return Ok(Stepped::InTheWay(blocked));
    }
    let paths: Vec<String> = e.files_before.iter().map(|f| f.path.clone()).collect();
    let mut moved = Snapshot::default();
    let restored = run(&mut |r| {
        moved = git.keep_files(&o.checkout, &paths, r)?;
        Ok(())
    })
    .map_err(StepError::from)
    .and_then(|()| w.restore(&moved.files, &e.files_before).map_err(StepError::from));
    if let Err(err) = restored {
        if let Err(again) = rescue(&mut |r| git.keep_move(&o.checkout, &at, r).map(drop)) {
            tracing::warn!(code = again.code(), "an undo of a hard reset stopped half way");
        }
        return Err(err);
    }
    if let Some(tree) = &e.index_before {
        run(&mut |r| git.put_index_tree(dir, tree, r))?;
    }
    Ok(Stepped::Done(None))
}

/// Redo of a hard reset, never with `--hard`: what the reset wrote over (and kept, as the
/// snapshot shows it holds still) goes first, the way Discard takes it: HEAD's version, or out of
/// the index and to the Recycle Bin. Then HEAD moves with `reset --keep`, which refuses where
/// anything else would be written over. When it does not go, the files the step took get their
/// bytes back and the index is as it was.
fn redo_hard(w: &Writer<'_>, e: &Entry, run: &Runner<'_>, rescue: &Runner<'_>) -> Result<Stepped, StepError> {
    let (o, git) = (w.o, &w.o.git);
    let dir = o.dir();
    let (Some(at), Some(to)) = (e.before.oid.clone(), e.after.oid.clone()) else {
        return Err(GitError::Invalid("no commit".into()).into());
    };
    let paths: Vec<String> = e.files_before.iter().map(|f| f.path.clone()).collect();
    let held = git.in_tree_all(dir, &at, &paths)?;
    let (both, out): (Vec<String>, Vec<String>) = paths.iter().cloned().partition(|p| held.contains(p));
    let mut blocked = Vec::new();
    let moved = (|| -> Result<(), StepError> {
        w.trash(&out)?;
        if !out.is_empty() {
            run(&mut |r| git.forget(dir, &out, r))?;
        }
        if !both.is_empty() {
            run(&mut |r| git.restore_both(dir, &both, r))?;
        }
        run(&mut |r| {
            blocked = git.keep_move(&o.checkout, &to, r)?;
            Ok(())
        })?;
        Ok(())
    })();
    if matches!(moved, Ok(())) && blocked.is_empty() {
        return Ok(Stepped::Done(None));
    }
    let mut left = Snapshot::default();
    let back = rescue(&mut |r| {
        left = git.keep_files(&o.checkout, &paths, r)?;
        Ok(())
    })
    .map_err(StepError::from)
    .and_then(|()| w.restore(&left.files, &e.files_before).map_err(StepError::from))
    .and_then(|()| match &e.index_before {
        Some(tree) => rescue(&mut |r| git.put_index_tree(dir, tree, r)).map_err(StepError::from),
        None => Ok(()),
    });
    if back.is_err() {
        tracing::warn!("a redo of a hard reset stopped half way");
    }
    moved.map(|()| Stepped::InTheWay(blocked))
}

/// Why a step did not go.
pub enum StepError {
    /// HEAD is somewhere else now.
    Moved,
    /// What came back does not fit what is there.
    Conflicts,
    Git(GitError),
    Command(CommandError),
}

impl From<GitError> for StepError {
    fn from(e: GitError) -> StepError {
        StepError::Git(e)
    }
}

impl From<CommandError> for StepError {
    fn from(e: CommandError) -> StepError {
        StepError::Command(e)
    }
}

/// The step was taken: the entry goes the other way, with what changed of it.
pub fn stepped(rt: &Runtime, c: &Checkout, cand: &Candidate, way: Way, changed: Option<&Entry>) {
    let data = changed.and_then(|e| serde_json::to_string(e).ok());
    let moved = match cand.row {
        Some(row) => rt.store.move_git_journal(row, way == Way::Redo, data.as_deref()).map_err(|e| e.to_string()),
        None => {
            record_undone(rt, c, cand.kind, changed.unwrap_or(&cand.entry));
            Ok(())
        }
    };
    if let Err(e) = moved {
        tracing::warn!(error = %e, "an entry for Undo cannot be moved");
    }
}
