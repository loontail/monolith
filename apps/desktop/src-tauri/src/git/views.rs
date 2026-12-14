//! The Git contract's types as the webview sees them:
//! repositories, their detail, refs, history, diffs, operations and events. The shapes only;
//! what fills them is next to it.

use monolith_core::workspace::{FileVersion, RootRefusal, SaveEncoding};
use monolith_core::{GitHostId, GitProfileId, HostKind, RepoIdentity, SessionId, Timestamp, WorktreeId};
use serde::{Deserialize, Serialize};

use crate::worktrees::RemovalCheck;

/// 16 hex digits, valid for one run.
pub type RepoId = String;
/// 40 or 64 hex digits.
pub type Oid = String;
/// An operation of this run.
pub type OpId = u64;

// ---- Repositories ----

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RepoKind {
    /// The repository the project folder is in.
    Root,
    Nested,
    Submodule,
    /// A worktree of another listed repository (`parent`).
    Worktree,
}

impl RepoKind {
    pub fn as_str(self) -> &'static str {
        match self {
            RepoKind::Root => "root",
            RepoKind::Nested => "nested",
            RepoKind::Submodule => "submodule",
            RepoKind::Worktree => "worktree",
        }
    }

    pub fn parse(text: &str) -> Option<RepoKind> {
        [RepoKind::Root, RepoKind::Nested, RepoKind::Submodule, RepoKind::Worktree]
            .into_iter()
            .find(|k| k.as_str() == text)
    }
}

/// The state of a project's folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FolderState {
    Ok,
    /// No repository in this folder.
    None,
    /// The folder is gone.
    Missing,
    /// The workspace guard refuses the folder.
    Refused {
        reason: RootRefusal,
    },
    /// The folder's repository belongs to another Windows user.
    NotTrusted {
        path: String,
    },
    /// The folder is a repository without files.
    Bare,
    GitMissing,
    GitTooOld {
        found: String,
    },
    /// Git cannot read the folder's repository; `code` is a failure code (`damaged`, `failed`).
    Broken {
        code: String,
        detail: String,
    },
}

/// Why a listed repository cannot be opened.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RepoProblem {
    NotTrusted { path: String },
    Refused { reason: RootRefusal },
    Missing,
    Bare,
    Broken { code: String, detail: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WorktreeOrigin {
    /// Made by Monolith for chats.
    Monolith,
    /// Made by the CLI (`.claude\worktrees\*`).
    Cli,
    /// Made by someone else.
    External,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoChat {
    pub id: SessionId,
    pub title: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeFacts {
    pub origin: WorktreeOrigin,
    /// The Monolith worktree's row.
    pub worktree_id: Option<WorktreeId>,
    /// Its chats (Monolith worktrees).
    pub chats: Vec<RepoChat>,
    pub locked: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HeadKind {
    Branch,
    Detached,
    /// No commit yet.
    Unborn,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HeadView {
    pub kind: HeadKind,
    pub branch: Option<String>,
    pub oid: Option<Oid>,
    /// The branch, the tag exactly at a detached HEAD, else its first digits.
    pub label: String,
}

/// What the repository menu shows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoBrief {
    pub head: HeadView,
    pub ahead: u32,
    pub behind: u32,
    /// Something to commit.
    pub changed: bool,
    pub conflicts: bool,
    /// The branch follows another one.
    pub upstream: bool,
    /// The repository has a remote.
    pub remotes: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoView {
    pub id: RepoId,
    /// The same in every run: the path key of the checkout's git folder.
    pub key: String,
    /// The folder's name.
    pub name: String,
    /// Relative to the project folder ("" for the folder itself); the full path outside it.
    pub rel: String,
    /// The checkout's folder.
    pub path: String,
    pub kind: RepoKind,
    /// The repository a worktree belongs to.
    pub parent: Option<RepoId>,
    pub worktree: Option<WorktreeFacts>,
    pub identity: Option<RepoIdentity>,
    /// As last read in this run.
    pub brief: Option<RepoBrief>,
    /// What its HEAD names when the list is handed out (the branch, else the tag a detached HEAD is
    /// at, else its commit's first digits), as its files say: no git runs for it.
    pub head: Option<String>,
    /// It cannot be opened: no command takes its id.
    pub problem: Option<RepoProblem>,
}

/// A project's repositories.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoList {
    pub folder: FolderState,
    pub repos: Vec<RepoView>,
    /// The folder is being looked through; `GitEvent::repos` brings the result.
    pub scanning: bool,
    /// The walk stopped early (a huge tree).
    pub partial: bool,
}

/// The branch a new repository would start on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FirstBranch {
    pub name: String,
    /// It is the user's `init.defaultBranch`, not Monolith's own `main`.
    pub configured: bool,
}

/// How much of a checkout is read.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RepoLevel {
    /// Branch and "something changed".
    Brief,
    /// The changed files, without line counts and without the work in submodules: each of those
    /// is a repository of its own and tells its files itself.
    Files,
    /// Everything: what the repository on screen shows.
    Full,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Upstream {
    /// `origin/main`.
    pub name: String,
    /// "." for a local branch.
    pub remote: String,
    pub branch: String,
    /// Its ref is gone.
    pub gone: bool,
}

/// Where Push goes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PushInfo {
    pub remote: String,
    pub branch: String,
    /// `origin/main`.
    pub name: String,
    /// Commits it does not have.
    pub ahead: u32,
    /// The branch left commits it had pushed (an amend, a rebase).
    pub rewritten: bool,
    /// The remote has no such branch yet.
    pub new: bool,
}

/// A remote; no address here has a user's name or a secret in it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteView {
    pub name: String,
    pub address: String,
    pub push_address: Option<String>,
    pub host: Option<String>,
    pub kind: Option<HostKind>,
    pub host_id: Option<GitHostId>,
    /// The repository's page, where the host's kind is known.
    pub web: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ChangeGroup {
    Conflict,
    Staged,
    Unstaged,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ConflictKind {
    BothChanged,
    BothAdded,
    BothDeleted,
    DeletedByUs,
    DeletedByThem,
    AddedByUs,
    AddedByThem,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SubState {
    pub from: Option<Oid>,
    pub to: Option<Oid>,
    /// Work inside the submodule that is not committed there.
    pub dirty: bool,
}

/// One changed file; a file changed on both sides is two entries.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChangeEntry {
    /// Relative to the checkout, with `/`.
    pub path: String,
    pub from: Option<String>,
    pub group: ChangeGroup,
    /// `M` `T` `A` `D` `R` `C`, or `!` for a conflict.
    pub letter: String,
    pub untracked: bool,
    /// An untracked folder as one entry.
    pub folder: bool,
    /// Null for a binary file or when the lines were not counted.
    pub added: Option<u32>,
    pub removed: Option<u32>,
    pub binary: bool,
    pub submodule: Option<SubState>,
    pub conflict: Option<ConflictKind>,
}

/// What a checkout is in the middle of. `id`: the commit a rebase, a pick or a revert stopped at,
/// where git says.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum InProgress {
    Merge {
        from: String,
        squash: bool,
    },
    Rebase {
        branch: String,
        onto: String,
        step: u32,
        total: u32,
        subject: Option<String>,
        conflicts: bool,
        id: Option<Oid>,
    },
    CherryPick {
        subject: String,
        remaining: u32,
        id: Option<Oid>,
    },
    Revert {
        subject: String,
        remaining: u32,
        id: Option<Oid>,
    },
    Am {
        step: u32,
        total: u32,
    },
    Bisect,
}

/// What the two sides of a checkout's conflicts are called: a branch, or a commit's first digits.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SideNames {
    /// Ours: what is checked out (in a rebase, what it goes onto).
    pub current: String,
    /// Theirs: what comes in.
    pub incoming: String,
}

/// What Undo or Redo would do.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UndoView {
    pub kind: String,
    pub label: String,
}

/// Why Undo or Redo is off.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum UndoOff {
    Nothing,
    /// The commit is on a remote.
    Pushed,
    /// Something is unfinished.
    Unfinished,
    /// The files changed since.
    Changed,
}

/// A checkout's state.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoDetail {
    pub brief: RepoBrief,
    pub upstream: Option<Upstream>,
    pub push: Option<PushInfo>,
    pub remotes: Vec<RemoteView>,
    /// Conflicts, staged, unstaged; each by path. The first 5000.
    pub files: Vec<ChangeEntry>,
    /// All changes.
    pub total: u32,
    pub truncated: bool,
    /// Changed files that hold an AI sign-in: they are never shown, staged or committed.
    pub kept_out: Vec<String>,
    pub op: Option<InProgress>,
    pub stashes: u32,
    pub identity: RepoIdentity,
    pub undo: Option<UndoView>,
    pub undo_off: Option<UndoOff>,
    pub redo: Option<UndoView>,
    pub redo_off: Option<UndoOff>,
    /// HEAD is on a remote.
    pub pushed_head: bool,
    /// HEAD's message, unless there is none or it is too long to be edited here.
    pub head_message: Option<String>,
    /// The message git prepared, or the user's template.
    pub pending_message: Option<String>,
    /// Submodules the last move of HEAD left at their old commit.
    pub submodules_behind: Vec<String>,
    pub fetched_at: Option<Timestamp>,
    /// The files in conflict whose text in the work tree still has conflict markers.
    pub marked: Vec<String>,
    /// What the sides of its conflicts are called, while something is unfinished or in conflict.
    pub sides: Option<SideNames>,
}

// ---- Refs and history ----

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LocalRef {
    pub name: String,
    pub oid: Oid,
    pub current: bool,
    pub upstream: Option<String>,
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    /// The upstream's ref is gone.
    pub gone: bool,
    /// Another checkout has it checked out (its folder).
    pub worktree: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRef {
    /// Without the remote's name.
    pub name: String,
    /// `refs/remotes/origin/main`.
    pub full: String,
    pub oid: Oid,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteGroup {
    pub name: String,
    /// Its default branch.
    pub head: Option<String>,
    pub branches: Vec<RemoteRef>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TagRef {
    pub name: String,
    /// The commit it names.
    pub oid: Oid,
    pub annotated: bool,
    pub at: Option<Timestamp>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeRef {
    pub path: String,
    /// The folder's name.
    pub name: String,
    pub branch: Option<String>,
    pub oid: Option<Oid>,
    /// The repository's main checkout.
    pub main: bool,
    /// The checkout these refs were read in.
    pub shown: bool,
    pub locked: bool,
    /// Its folder is gone.
    pub missing: bool,
    pub origin: WorktreeOrigin,
    /// To show it: its id, when it can be opened.
    pub repo: Option<RepoId>,
    pub worktree_id: Option<WorktreeId>,
    pub chats: Vec<RepoChat>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StashRef {
    pub index: u32,
    pub oid: Oid,
    pub message: String,
    pub branch: Option<String>,
    pub at: Timestamp,
    /// The commit it was made on: the graph draws it there.
    pub base: Option<Oid>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TipKind {
    /// HEAD's branch, or a detached HEAD.
    Head,
    Local,
    /// A local branch checked out in another worktree.
    Worktree,
    Remote,
    Tag,
}

/// A ref at a commit of the graph.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Tip {
    pub oid: Oid,
    pub kind: TipKind,
    /// `main`, `origin/main`, `v1.0`.
    pub name: String,
    /// `refs/heads/main`, or `HEAD`.
    pub full: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RefsView {
    pub locals: Vec<LocalRef>,
    pub remotes: Vec<RemoteGroup>,
    /// Newest first, 2000.
    pub tags: Vec<TagRef>,
    pub tags_more: bool,
    pub worktrees: Vec<WorktreeRef>,
    pub stashes: Vec<StashRef>,
    /// The branch work goes into.
    pub default_branch: Option<String>,
    /// Local branches checked out here last, newest first, as HEAD's reflog says; eight at most.
    pub recent: Vec<String>,
    pub tips: Vec<Tip>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Author {
    pub name: String,
    pub email: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GraphRow {
    pub id: Oid,
    pub parents: Vec<Oid>,
    /// The position in the authors of all chunks so far.
    pub author: u32,
    /// When it entered the history (commit time), the time the graph's order goes by.
    pub at: Timestamp,
    pub subject: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GraphChunk {
    /// Authors this chunk adds.
    pub authors: Vec<Author>,
    pub rows: Vec<GraphRow>,
    /// The read's order: every parent after all its children, else as git found them. The pages
    /// that go on from its rows ask for the same.
    pub ordered: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GraphEnd {
    pub total: u32,
    pub more: bool,
    /// Every parent came after all its children.
    pub ordered: bool,
}

// ---- Finding and filtering ----

/// Where a filter's text is looked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TextIn {
    /// Subject and body.
    pub messages: bool,
    /// The start of the id.
    pub hashes: bool,
    /// The author's name and address.
    pub authors: bool,
}

/// The commits a filter of the graph keeps: each condition that is given, and of the authors any.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GraphFilter {
    /// Empty: any.
    pub text: String,
    pub look_in: TextIn,
    /// Letter case counts.
    pub case: bool,
    /// `text` is a regular expression.
    pub regex: bool,
    /// Authors by [`AuthorCount::key`].
    pub authors: Vec<String>,
    /// Author time: from, and before.
    pub since: Option<Timestamp>,
    pub until: Option<Timestamp>,
}

/// The commits are counted by day: each day before `end` (the end of the user's today), back to
/// the oldest commit's.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DayCounts {
    pub end: Timestamp,
}

/// Commits a filter keeps, newest first.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FilterChunk {
    pub ids: Vec<Oid>,
}

/// An author and the commits of theirs the filter's other conditions keep.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AuthorCount {
    pub name: String,
    pub email: String,
    /// How a filter names them: the address in lower case, or the name without one.
    pub key: String,
    pub count: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FilterEnd {
    pub matched: u32,
    /// Commits the tips reach.
    pub total: u32,
    /// More were kept than were sent.
    pub more: bool,
    /// Most commits first.
    pub authors: Vec<AuthorCount>,
    /// The commits of each day the conditions other than time keep, from the oldest commit's day to
    /// the last before the asked-for end, oldest first.
    pub days: Vec<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ParentRef {
    pub id: Oid,
    pub subject: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitView {
    pub id: Oid,
    pub parents: Vec<ParentRef>,
    pub subject: String,
    pub body: String,
    pub author: Author,
    /// Who its message's `Co-authored-by` trailers name (an e-mail may be empty).
    pub co_authors: Vec<Author>,
    pub at: Timestamp,
    /// When somebody else committed it.
    pub committer: Option<Author>,
    pub committed_at: Timestamp,
    /// Against the first parent.
    pub files: Vec<ChangeEntry>,
    pub files_truncated: bool,
    /// Of a merge: the commits it brought in (its other parents reach them, its first does not).
    pub brought_in: Option<u32>,
    /// HEAD contains it.
    pub in_head: bool,
    /// A remote branch contains it.
    pub pushed: bool,
    /// Full ref names.
    pub refs: Vec<String>,
}

/// What a run of commits changed together (`DiffSource::Range` shows each file).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RangeView {
    pub oldest: Oid,
    pub newest: Oid,
    /// The newest against the first parent of the oldest.
    pub files: Vec<ChangeEntry>,
    pub files_truncated: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRow {
    pub id: Oid,
    /// The commits of the history it comes after: the file's graph is drawn with them.
    pub parents: Vec<Oid>,
    pub author: Author,
    /// When it entered the history (commit time), the time the order goes by.
    pub at: Timestamp,
    pub subject: String,
    /// The file's path in that commit.
    pub path: String,
    /// Its path before, where that commit renamed or copied it.
    pub from: Option<String>,
    pub letter: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub rows: Vec<HistoryRow>,
    pub more: bool,
}

// ---- Diffs ----

/// Which diff of a file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum DiffSource {
    /// The work tree against HEAD.
    Work { path: String, from: Option<String> },
    /// The work tree against the index.
    Unstaged { path: String, from: Option<String> },
    /// The index against HEAD.
    Staged { path: String, from: Option<String> },
    /// A file git does not track: all added.
    Untracked { path: String },
    /// A commit against its first parent.
    Commit { id: Oid, path: String, from: Option<String> },
    /// A run of commits together, its oldest one to `id` along first parents: `id` against the
    /// first parent of `oldest`.
    Range { oldest: Oid, id: Oid, path: String, from: Option<String> },
    /// A stash against what it was made on.
    Stash { oid: Oid, path: String, from: Option<String> },
    /// A file in conflict: the work tree against HEAD.
    Conflict { path: String },
}

/// A file's bytes on one side.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum BlobSide {
    Index { path: String },
    Head { path: String },
    Commit { id: Oid, path: String },
    Stash { oid: Oid, path: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DiffWhat {
    Text,
    Binary,
    Submodule,
    /// The file holds an AI sign-in: never shown.
    Protected,
    /// A partial clone without the content.
    NotDownloaded,
    /// No change of the content (a rename or a mode change may be there).
    Empty,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DiffLineKind {
    Context,
    Add,
    Del,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub old: Option<u32>,
    pub new: Option<u32>,
    pub text: String,
    /// The file ends here without a line break.
    pub no_newline: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    pub old_start: u32,
    pub new_start: u32,
    pub section: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub from: Option<String>,
    pub what: DiffWhat,
    /// The same as long as the same lines are changed; line operations give it back.
    pub rev: String,
    pub hunks: Vec<Hunk>,
    /// The rest is not shown (4 MiB, 60 000 lines).
    pub truncated: bool,
    pub old_mode: Option<String>,
    pub new_mode: Option<String>,
    pub old_size: Option<u64>,
    pub new_size: Option<u64>,
    pub submodule: Option<SubState>,
    /// The file's name says it is a picture.
    pub image: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    pub id: Oid,
    pub author: Author,
    pub time: Timestamp,
    pub summary: String,
    /// Not a commit: the line is not committed yet.
    pub uncommitted: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BlameView {
    pub commits: Vec<BlameCommit>,
    /// The position in `commits` of each line (4 294 967 295: one git did not tell, where it stopped).
    pub lines: Vec<u32>,
    /// More than 200 000 lines.
    pub truncated: bool,
}

/// Lines git gave one commit: `count` lines from `line` (0-based), of the commit at `commit`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BlameRun {
    pub line: u32,
    pub count: u32,
    pub commit: u32,
}

/// What a blame told since its last part, as git tells it (the newest changes first): the commits
/// it found, which follow those of the parts before in the blame's list, and the runs of lines it
/// gave a commit.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BlamePart {
    pub commits: Vec<BlameCommit>,
    pub runs: Vec<BlameRun>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConflictSide {
    /// A branch, or a commit's first digits.
    pub label: String,
    pub exists: bool,
    /// No text: a binary file, a link or a submodule.
    pub binary: bool,
    pub size: u64,
}

/// Lines `[from, to)` of a side's text.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LineSpan {
    pub from: u32,
    pub to: u32,
}

/// A piece of the merged file, in order.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum MergePiece {
    /// What merged (or what somebody wrote there), as the work file holds it, line breaks and all.
    Clean { text: String },
    /// A conflict: its lines in A and in B.
    Conflict { current: LineSpan, incoming: LineSpan },
}

/// What the merge tool shows of a text file in conflict.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MergeText {
    /// A: the current side's whole text, as it would stand in the work tree.
    pub current: String,
    /// B: the incoming side's.
    pub incoming: String,
    pub pieces: Vec<MergePiece>,
    /// A and B are what the work file holds of them around its conflicts: it was edited inside one.
    pub rebuilt: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConflictView {
    pub path: String,
    pub kind: ConflictKind,
    pub current: ConflictSide,
    pub incoming: ConflictSide,
    pub base: Option<ConflictSide>,
    /// Both sides and the work file are text: what the merge tool shows.
    pub merge: Option<MergeText>,
    /// Both sides are text but one of them or the work file is too large for the merge tool.
    pub too_large: bool,
    /// The work file's version and encoding: what Save writes over.
    pub version: Option<FileVersion>,
    pub encoding: Option<SaveEncoding>,
    /// Conflict markers are left in the work file.
    pub markers: bool,
}

/// The repository of a file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Located {
    Found { repo: RepoId, path: String },
    State { folder: FolderState },
}

// ---- Pull requests ----

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PrState {
    /// No remote on a host that has pull requests.
    None,
    SignIn {
        host: String,
    },
    /// The sign-in may not list them.
    Scope {
        host: String,
    },
    Ok,
    Failed {
        message: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PrLabel {
    PullRequests,
    MergeRequests,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PrItemState {
    Review,
    Approved,
    Changes,
    Failed,
    Draft,
    Conflict,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PrItem {
    pub number: u32,
    pub title: String,
    pub url: String,
    pub author: String,
    pub state: PrItemState,
    pub branch: String,
    pub same_repository: bool,
    pub remote: String,
    /// Of the second remote of the list (`upstream`): its row says so.
    pub second: bool,
    /// Its head can be checked out here: a branch of this repository, or one the host keeps a
    /// ref of in it (GitHub, GitLab).
    pub can_check_out: bool,
    pub updated: Timestamp,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PrList {
    pub state: PrState,
    pub label: PrLabel,
    pub host_id: Option<GitHostId>,
    pub items: Vec<PrItem>,
}

// ---- Add a remote ----

/// What Monolith can do with a host of the repository's profile in Add a remote.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HostAccess {
    /// Its repositories can be listed.
    Ready,
    /// Its sign-in ended (Settings › Git profiles signs in again).
    SignedOut,
    /// The sign-in reaches repositories with git only (an SSH key, a token without the interface).
    GitOnly,
}

/// Who may see a repository on a host.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RepoVisibility {
    Public,
    Private,
    Internal,
}

/// A host of the repository's Git profile, as Add a remote lists it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteHostView {
    pub host_id: GitHostId,
    pub kind: HostKind,
    /// `GitHub`.
    pub name: String,
    /// `github.com`, `git.example.com:8443`.
    pub address: String,
    pub login: String,
    pub access: HostAccess,
    /// A new repository can be made there.
    pub can_create: bool,
    /// Who may see a new one, as the host asks it.
    pub visibilities: Vec<RepoVisibility>,
    /// The profile signs in to it with an SSH key: its SSH addresses come first.
    pub ssh: bool,
    /// The account's picture as this run last kept it (a `data:` address).
    pub picture: Option<String>,
}

/// The hosts of a repository's Git profile.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteHosts {
    pub profile_id: Option<GitProfileId>,
    /// The profile's label.
    pub profile: Option<String>,
    pub hosts: Vec<RemoteHostView>,
}

/// A repository on a host, as Add a remote lists it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HostedRepoView {
    /// The owner, group path, workspace or project key.
    pub owner: String,
    pub name: String,
    pub description: String,
    pub visibility: RepoVisibility,
    pub fork: bool,
    /// `owner/name` of the repository it was forked from, when the host said.
    pub parent: Option<String>,
    pub https: Option<String>,
    pub ssh: Option<String>,
    /// When it changed last; 0 where the host does not say.
    pub pushed: Timestamp,
    /// The sign-in may push to it; none where the host does not say.
    pub push: Option<bool>,
}

/// What one host of the profile lists.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HostRepos {
    pub host_id: GitHostId,
    /// Who may own a new repository there, the account first; on a host that makes none, the
    /// owners of what is listed.
    pub owners: Vec<String>,
    pub repos: Vec<HostedRepoView>,
    /// The host has more than were read: a search there finds the rest.
    pub truncated: bool,
    /// The account's picture (a `data:` address).
    pub picture: Option<String>,
}

/// The repository a remote of this one was forked from: the usual `upstream`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ForkParent {
    pub host_id: GitHostId,
    /// The remote that is the fork (`origin`).
    pub remote: String,
    /// The fork's `owner/name`.
    pub fork: String,
    pub repo: HostedRepoView,
}

/// What Check access found of an address.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AccessCheck {
    Reachable {
        branches: u32,
        /// Its default branch.
        head: Option<String>,
    },
    Failed {
        failure: GitFailure,
    },
}

/// A new repository on a host of the repository's profile, added here as a remote.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NewRemote {
    pub host_id: GitHostId,
    pub owner: String,
    pub name: String,
    /// Empty for none.
    pub description: String,
    /// None where the host decides.
    pub visibility: Option<RepoVisibility>,
    /// The remote's name here.
    pub remote: String,
    /// Its SSH address, else its https one.
    pub ssh: bool,
    /// HEAD's branch is pushed there and follows it.
    pub push: bool,
}

/// An author whose picture the graph wants, by one of their commits.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarAsk {
    pub email: String,
    pub commit: Oid,
}

/// An author's picture from the repository's connected host.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AvatarFace {
    pub email: String,
    /// A `data:` address of a PNG, JPEG, GIF or WebP; none without a connected host, or when the
    /// host has no picture of the author's own.
    pub image: Option<String>,
}

// ---- Operations ----

/// Lines of a diff: numbers of removed lines (old side) and of added lines (new side).
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Picks {
    pub old: Vec<u32>,
    pub new: Vec<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SwitchTarget {
    Local {
        name: String,
    },
    Remote {
        remote: String,
        name: String,
    },
    Commit {
        id: Oid,
    },
    Tag {
        name: String,
    },
    /// A listed pull request of a remote: each repository numbers its own.
    Pr {
        remote: String,
        number: u32,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiscardFile {
    pub path: String,
    pub from: Option<String>,
    pub group: ChangeGroup,
    pub untracked: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum IgnoreWhat {
    File {
        path: String,
    },
    /// Every file of the path's extension.
    Extension {
        path: String,
    },
    Folder {
        path: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ResetMode {
    Soft,
    Mixed,
    Hard,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ResolveHow {
    Text { text: String, version: FileVersion },
    Current,
    Incoming,
    Keep,
    Delete,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ResolveSide {
    Current,
    Incoming,
}

/// A remote's branch a local branch follows.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpstreamTo {
    pub remote: String,
    /// Its name there, without the remote's.
    pub branch: String,
}

/// An operation, started by the user's click or key.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum GitOp {
    Stage {
        paths: Vec<String>,
    },
    StageAll,
    Unstage {
        paths: Vec<String>,
    },
    UnstageAll,
    StageLines {
        source: DiffSource,
        rev: String,
        picks: Picks,
    },
    UnstageLines {
        source: DiffSource,
        rev: String,
        picks: Picks,
    },
    DiscardLines {
        source: DiffSource,
        rev: String,
        picks: Picks,
    },
    Discard {
        files: Vec<DiscardFile>,
    },
    DiscardAll,
    Ignore {
        what: IgnoreWhat,
    },
    RestoreFrom {
        commit: Oid,
        path: String,
    },
    Commit {
        message: String,
        amend: bool,
        skip_hooks: bool,
    },
    Fetch {
        remote: Option<String>,
    },
    Prune {
        remote: String,
    },
    Pull,
    Push,
    ForcePush,
    Switch {
        to: SwitchTarget,
    },
    /// A branch at `start` (HEAD's commit without one). With `switch` HEAD goes to it and the
    /// uncommitted changes come along; without, only the branch is made.
    BranchCreate {
        name: String,
        start: Option<String>,
        switch: bool,
    },
    BranchRename {
        from: String,
        to: String,
    },
    BranchDelete {
        name: String,
    },
    BranchForward {
        name: String,
    },
    /// A branch follows a remote's branch from now on, or (`None`) nothing.
    BranchUpstream {
        name: String,
        upstream: Option<UpstreamTo>,
    },
    /// Push of a branch that is not checked out: to what it follows, else published to a remote.
    BranchPush {
        name: String,
    },
    /// Pull of a branch that is not checked out: what it follows fetched into it, only forward.
    BranchPull {
        name: String,
    },
    RemoteBranchDelete {
        remote: String,
        name: String,
    },
    TagCreate {
        name: String,
        commit: Oid,
        message: Option<String>,
    },
    TagDelete {
        name: String,
    },
    TagPush {
        remote: String,
        name: String,
    },
    RemoteTagDelete {
        remote: String,
        name: String,
    },
    RemoteAdd {
        name: String,
        address: String,
    },
    /// A new repository on a host, added as a remote; HEAD's branch pushed there on request.
    RemoteCreate {
        to: NewRemote,
    },
    RemoteAddress {
        name: String,
        address: String,
    },
    RemoteRename {
        from: String,
        to: String,
    },
    RemoteRemove {
        name: String,
    },
    Merge {
        name: String,
    },
    /// HEAD's branch onto a branch or a tag (its name) or onto a commit (its whole id).
    Rebase {
        onto: String,
    },
    CherryPick {
        commit: Oid,
        onto: Option<String>,
    },
    Revert {
        commit: Oid,
    },
    /// Several commits onto HEAD, in the order given (oldest first); none of them a merge.
    CherryPickMany {
        commits: Vec<Oid>,
    },
    /// Several commits of HEAD taken back, in the order given (newest first); none a merge.
    RevertMany {
        commits: Vec<Oid>,
    },
    /// Commits next to each other on HEAD's own line made one with `message`.
    Squash {
        commits: Vec<Oid>,
        message: String,
    },
    Reset {
        commit: Oid,
        mode: ResetMode,
    },
    /// Continue, Skip and Abort (Stop) of what is in progress.
    Proceed,
    Skip,
    Abort,
    Resolve {
        path: String,
        how: ResolveHow,
    },
    ResolveReset {
        path: String,
    },
    ResolveAll {
        how: ResolveSide,
        paths: Vec<String>,
    },
    MarkResolved {
        paths: Vec<String>,
    },
    StashPush {
        message: Option<String>,
        paths: Option<Vec<String>>,
        staged: bool,
    },
    StashPop {
        oid: Oid,
    },
    StashApply {
        oid: Oid,
    },
    StashDrop {
        oid: Oid,
    },
    StashRename {
        oid: Oid,
        message: String,
    },
    StashBranch {
        oid: Oid,
        name: String,
    },
    WorktreeLock {
        path: String,
    },
    WorktreeUnlock {
        path: String,
    },
    WorktreeRemove {
        path: String,
        confirmed: Vec<String>,
    },
    WorktreeForget {
        path: String,
    },
    SubmoduleUpdate {
        paths: Vec<String>,
    },
    RemoveLock,
    AllowLongPaths,
    Download {
        source: DiffSource,
    },
    Undo,
    Redo,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OpEvent {
    Started {
        id: OpId,
        cancellable: bool,
    },
    Progress {
        phase: Option<String>,
        percent: Option<u8>,
        line: Option<String>,
    },
    /// SSH asks the user something for this operation (the Prompt dialog); the answer
    /// is `git_prompt_answer(id, …)`.
    Prompt {
        id: u64,
        prompt: PromptKind,
    },
    /// The question went: answered, or its operation ended.
    PromptEnded {
        id: u64,
    },
}

/// What SSH asks, as Monolith shows it. Names are SSH's, shortened; never an answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PromptKind {
    /// The passphrase of an SSH key (its file name).
    Passphrase { key: Option<String> },
    /// The PIN of a security key.
    Pin { key: Option<String> },
    /// A host SSH does not know: trust it from now on? `key`: its type and fingerprint.
    HostKey { host: String, key: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ProgramKind {
    Hook,
    Config,
}

/// A program (or an address) the repository itself names.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoProgram {
    pub kind: ProgramKind,
    pub name: String,
    /// The hook's path or the setting's value.
    pub detail: String,
    pub sha: String,
    /// It was accepted before and is another one now.
    pub changed: bool,
}

/// A question; nothing has changed yet.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OpNeed {
    Programs { items: Vec<RepoProgram> },
    Overwritten { files: Vec<String>, untracked: Vec<String> },
    ForcePush { upstream: String, expected: Oid, theirs: Vec<String>, more: bool, is_default: bool },
    PushTarget { options: Vec<String> },
    PushHost { host: String, fetch_host: Option<String>, address: String, rewritten: bool },
    ChooseRemote { remotes: Vec<String> },
    Unmerged { branch: String, subjects: Vec<String>, more: bool },
    Discard { files: Vec<String>, untracked: Vec<String>, snapshot_missing: Vec<String> },
    RemoteDelete { remote: String, name: String },
    MergeParent { parents: Vec<ParentRef> },
    Markers { files: Vec<String> },
    ResetHard { files: Vec<String> },
    WorktreeChecks(Box<RemovalCheck>),
}

/// The user's answer to an [`OpNeed`].
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OpAnswer {
    Programs {
        shas: Vec<String>,
    },
    /// Bring the changes along.
    Carry,
    /// Stash them.
    Stash,
    Force {
        expected: Oid,
    },
    Target {
        name: String,
    },
    Host {
        host: String,
    },
    Remote {
        name: String,
    },
    Yes,
    Mainline {
        parent: u32,
    },
}

/// What a finished operation left to say.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OpNote {
    /// Changes that were brought along did not fit back: they wait in a stash.
    CarryConflict,
    AutostashConflict,
    /// Files that hold an AI sign-in stayed out.
    KeptOut {
        files: Vec<String>,
    },
    Submodules {
        paths: Vec<String>,
    },
    /// It stopped on conflicts.
    Stopped,
    /// An undone commit's message, for an empty draft.
    Draft {
        message: String,
    },
    /// A remote branch was checked out as the local branch of its name, `branch`.
    Tracking {
        branch: String,
        /// HEAD went to it: it was not checked out here.
        switched: bool,
        /// It was made, following the remote branch.
        made: bool,
        /// It went forward to the remote branch.
        forwarded: bool,
        /// The commits it has that the remote branch has not, and the other way round.
        ahead: u32,
        behind: u32,
        /// The other branch it follows (`upstream/main`): it stayed where it was.
        follows: Option<String>,
    },
}

/// A failed operation.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitFailure {
    /// `authNeeded`, `behind`, `hookFailed`, …
    pub code: String,
    /// What the sentence names.
    pub subject: Option<String>,
    pub files: Vec<String>,
    /// The first line git printed that says something.
    pub line: String,
    /// There is output to show (`git_output`).
    pub output: bool,
    pub op: OpId,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OpResult {
    Done { detail: RepoDetail, refs_moved: bool, note: Option<OpNote> },
    Need { need: OpNeed },
    Failed { failure: GitFailure, detail: Option<RepoDetail> },
    Cancelled { detail: RepoDetail },
}

// ---- Events ----

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RepoChange {
    WorkTree,
    Index,
    Head,
    Refs,
    Stash,
    Op,
    Config,
    Fetch,
}

/// What a watch sends.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum GitEvent {
    /// The folder was looked through.
    Repos {
        list: RepoList,
    },
    Changed {
        repo: RepoId,
        what: Vec<RepoChange>,
    },
    /// A fetch in the background ended.
    Fetched {
        repo: RepoId,
    },
    /// The checkout is not watched: read it now and then. Without one it is the project's folder:
    /// repositories that come and go in it are not heard of.
    WatchLost {
        repo: Option<RepoId>,
    },
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::worktrees::{CheckState, RemovalItem};
    use monolith_core::IdentitySource;
    use serde_json::{Value, json};

    fn value<T: Serialize>(v: &T) -> Value {
        serde_json::to_value(v).unwrap()
    }

    /// The tag of each value, as the UI matches on it.
    fn tags<T: Serialize>(tag: &str, values: &[T]) -> Vec<String> {
        values
            .iter()
            .map(|v| match value(v) {
                Value::String(s) => s,
                v => v[tag].as_str().unwrap().to_string(),
            })
            .collect()
    }

    fn detail() -> RepoDetail {
        let head = HeadView { kind: HeadKind::Unborn, branch: None, oid: None, label: String::new() };
        RepoDetail {
            brief: RepoBrief {
                head,
                ahead: 0,
                behind: 0,
                changed: false,
                conflicts: false,
                upstream: false,
                remotes: false,
            },
            upstream: None,
            push: None,
            remotes: Vec::new(),
            files: Vec::new(),
            total: 0,
            truncated: false,
            kept_out: Vec::new(),
            op: None,
            stashes: 0,
            identity: RepoIdentity {
                profile_id: None,
                source: IdentitySource::None,
                name: String::new(),
                email: String::new(),
                signing: false,
                drift: None,
                drift_detail: None,
                remote: None,
                sign_in: None,
            },
            undo: None,
            undo_off: Some(UndoOff::Nothing),
            redo: None,
            redo_off: None,
            pushed_head: false,
            head_message: None,
            pending_message: None,
            submodules_behind: Vec::new(),
            fetched_at: None,
            marked: Vec::new(),
            sides: None,
        }
    }

    #[test]
    fn what_the_folder_and_the_views_are_told() {
        assert_eq!(
            value(&FolderState::NotTrusted { path: "C:/x".into() }),
            json!({ "state": "notTrusted", "path": "C:/x" })
        );
        assert_eq!(
            tags(
                "state",
                &[
                    FolderState::Ok,
                    FolderState::None,
                    FolderState::Missing,
                    FolderState::Refused { reason: RootRefusal::Denied },
                    FolderState::Bare,
                    FolderState::GitMissing,
                    FolderState::GitTooOld { found: "2.30.0".into() },
                    FolderState::Broken { code: "damaged".into(), detail: String::new() },
                ]
            ),
            ["ok", "none", "missing", "refused", "bare", "gitMissing", "gitTooOld", "broken"]
        );
        assert_eq!(
            value(&RepoProblem::Refused { reason: RootRefusal::DataRoot }),
            json!({ "kind": "refused", "reason": "dataRoot" })
        );
        assert_eq!(
            value(&Located::Found { repo: "r".into(), path: "a/b".into() }),
            json!({ "kind": "found", "repo": "r", "path": "a/b" })
        );
        assert_eq!(
            value(&GitEvent::Changed { repo: "r".into(), what: vec![RepoChange::WorkTree] }),
            json!({ "kind": "changed", "repo": "r", "what": ["workTree"] })
        );
        assert_eq!(value(&GitEvent::Fetched { repo: "r".into() }), json!({ "kind": "fetched", "repo": "r" }));
        assert_eq!(
            value(&InProgress::CherryPick { subject: "x".into(), remaining: 2, id: None })["kind"],
            "cherryPick"
        );
        assert_eq!(
            tags("", &[UndoOff::Nothing, UndoOff::Pushed, UndoOff::Unfinished, UndoOff::Changed]),
            ["nothing", "pushed", "unfinished", "changed"]
        );
        assert_eq!(
            tags(
                "kind",
                &[
                    PrState::None,
                    PrState::SignIn { host: "h".into() },
                    PrState::Scope { host: "h".into() },
                    PrState::Ok,
                    PrState::Failed { message: "m".into() },
                ]
            ),
            ["none", "signIn", "scope", "ok", "failed"]
        );
        assert_eq!(
            tags(
                "",
                &[
                    PrItemState::Review,
                    PrItemState::Approved,
                    PrItemState::Changes,
                    PrItemState::Failed,
                    PrItemState::Draft,
                    PrItemState::Conflict,
                ]
            ),
            ["review", "approved", "changes", "failed", "draft", "conflict"]
        );
    }

    #[test]
    fn what_an_operation_answers() {
        let failure = GitFailure {
            code: "behind".into(),
            subject: None,
            files: Vec::new(),
            line: String::new(),
            output: false,
            op: 1,
        };
        assert_eq!(
            tags(
                "kind",
                &[
                    OpResult::Done { detail: detail(), refs_moved: true, note: None },
                    OpResult::Need { need: OpNeed::ChooseRemote { remotes: Vec::new() } },
                    OpResult::Failed { failure, detail: None },
                    OpResult::Cancelled { detail: detail() },
                ]
            ),
            ["done", "need", "failed", "cancelled"]
        );
        assert_eq!(value(&OpResult::Done { detail: detail(), refs_moved: true, note: None })["refsMoved"], true);
        assert_eq!(
            tags(
                "kind",
                &[
                    OpNote::CarryConflict,
                    OpNote::AutostashConflict,
                    OpNote::KeptOut { files: Vec::new() },
                    OpNote::Submodules { paths: Vec::new() },
                    OpNote::Stopped,
                ]
            ),
            ["carryConflict", "autostashConflict", "keptOut", "submodules", "stopped"]
        );
        let tracking = OpNote::Tracking {
            branch: "dev".into(),
            switched: true,
            made: false,
            forwarded: true,
            ahead: 0,
            behind: 0,
            follows: None,
        };
        assert_eq!(
            value(&tracking),
            json!({ "kind": "tracking", "branch": "dev", "switched": true, "made": false, "forwarded": true,
                "ahead": 0, "behind": 0, "follows": null })
        );
        assert_eq!(
            value(&OpEvent::Started { id: 3, cancellable: true }),
            json!({ "kind": "started", "id": 3, "cancellable": true })
        );
        assert_eq!(
            value(&OpEvent::Progress { phase: Some("Receiving objects".into()), percent: Some(45), line: None }),
            json!({ "kind": "progress", "phase": "Receiving objects", "percent": 45, "line": null })
        );
        assert_eq!(
            value(&OpEvent::Prompt {
                id: 2,
                prompt: PromptKind::HostKey { host: "h".into(), key: "ED25519 k".into() }
            }),
            json!({ "kind": "prompt", "id": 2, "prompt": { "kind": "hostKey", "host": "h", "key": "ED25519 k" } })
        );
        assert_eq!(value(&OpEvent::PromptEnded { id: 2 }), json!({ "kind": "promptEnded", "id": 2 }));
        assert_eq!(
            tags(
                "kind",
                &[
                    PromptKind::Passphrase { key: None },
                    PromptKind::Pin { key: None },
                    PromptKind::HostKey { host: String::new(), key: String::new() },
                ]
            ),
            ["passphrase", "pin", "hostKey"]
        );
    }

    #[test]
    fn what_an_operation_asks() {
        let (name, files) = (|| "x".to_string(), Vec::<String>::new);
        let program = |kind| RepoProgram { kind, name: name(), detail: name(), sha: name(), changed: false };
        let check = RemovalCheck {
            path: r"C:\wt".into(),
            branch: None,
            worktree: None,
            checks: vec![RemovalItem {
                id: "locked".into(),
                state: CheckState::Blocks,
                count: 1,
                items: files(),
                detail: None,
            }],
            can_remove: false,
            needs_confirm: files(),
            cli_worktrees: Vec::new(),
        };
        let all = [
            OpNeed::Programs { items: vec![program(ProgramKind::Hook), program(ProgramKind::Config)] },
            OpNeed::Overwritten { files: files(), untracked: files() },
            OpNeed::ForcePush { upstream: name(), expected: name(), theirs: files(), more: false, is_default: true },
            OpNeed::PushTarget { options: files() },
            OpNeed::PushHost { host: name(), fetch_host: None, address: name(), rewritten: false },
            OpNeed::ChooseRemote { remotes: files() },
            OpNeed::Unmerged { branch: name(), subjects: files(), more: false },
            OpNeed::Discard { files: files(), untracked: files(), snapshot_missing: files() },
            OpNeed::RemoteDelete { remote: name(), name: name() },
            OpNeed::MergeParent { parents: vec![ParentRef { id: name(), subject: name() }] },
            OpNeed::Markers { files: files() },
            OpNeed::ResetHard { files: files() },
            OpNeed::WorktreeChecks(Box::new(check)),
        ];
        assert_eq!(
            tags("kind", &all),
            [
                "programs",
                "overwritten",
                "forcePush",
                "pushTarget",
                "pushHost",
                "chooseRemote",
                "unmerged",
                "discard",
                "remoteDelete",
                "mergeParent",
                "markers",
                "resetHard",
                "worktreeChecks"
            ]
        );
        assert_eq!(value(&all[2])["isDefault"], true);
        assert_eq!(value(&all[7])["snapshotMissing"], json!([]));
        // A removal's checks stand beside the tag.
        assert_eq!(value(&all[12])["canRemove"], false);
        assert_eq!(value(&all[0])["items"][1]["kind"], "config");
    }

    #[test]
    fn operations_and_answers_are_read_as_they_are_written() {
        let op = |v: Value| serde_json::from_value::<GitOp>(v);
        assert_eq!(
            op(json!({ "op": "commit", "message": "x", "amend": false, "skipHooks": true })).unwrap(),
            GitOp::Commit { message: "x".into(), amend: false, skip_hooks: true }
        );
        assert_eq!(op(json!({ "op": "undo" })).unwrap(), GitOp::Undo);
        let lines = op(json!({
            "op": "stageLines",
            "source": { "kind": "unstaged", "path": "a", "from": null },
            "rev": "r",
            "picks": { "old": [1], "new": [2, 3] }
        }));
        assert!(matches!(lines.unwrap(), GitOp::StageLines { picks, .. } if picks.new == [2, 3]));
        assert_eq!(
            op(json!({ "op": "switch", "to": { "kind": "pr", "remote": "upstream", "number": 7 } })).unwrap(),
            GitOp::Switch { to: SwitchTarget::Pr { remote: "upstream".into(), number: 7 } }
        );
        assert!(op(json!({ "op": "format" })).is_err());
        assert!(op(json!({ "op": "publish" })).is_err(), "Add a remote makes and pushes a new repository");
        let answer: OpAnswer = serde_json::from_value(json!({ "kind": "remote", "name": "origin" })).unwrap();
        assert!(matches!(answer, OpAnswer::Remote { .. }));
    }

    #[test]
    fn kinds_survive_the_database() {
        for k in [RepoKind::Root, RepoKind::Nested, RepoKind::Submodule, RepoKind::Worktree] {
            assert_eq!(RepoKind::parse(k.as_str()), Some(k));
        }
        assert_eq!(RepoKind::parse("other"), None);
    }
}
