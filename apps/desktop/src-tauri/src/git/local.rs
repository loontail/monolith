//! The operations that change a repository on this computer, on
//! the user's click. Each is one or a few git commands; what can be taken back is recorded for Undo
//! ([`journal`]). A question (`need`) comes back before anything changed.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;

use monolith_core::workspace::{FileVersion, FsErrorCode, SaveEncoding};
use monolith_git::branch::Tracking;
use monolith_git::checks::is_commit_id;
use monolith_git::commit::NewCommit;
use monolith_git::conflicts::Conflict;
use monolith_git::diff::Source;
use monolith_git::errors::{FailureCode, Ran, Verdict, classify};
use monolith_git::links::{EntryKind, kind_of};
use monolith_git::patch::{LinesError, Picks};
use monolith_git::programs::Act;
use monolith_git::sequence::{Ended, Reset};
use monolith_git::snapshot::{At, Snapshot, at};
use monolith_git::stash::{NewStash, title};
use monolith_git::state::{InProgress, short};
use monolith_git::status::ConflictKind;
use monolith_git::undo::Head;
use monolith_git::{Git, GitError, Listener, ProcessIdentity, Status, discover, native_path};

use super::invalid;
use super::journal::{self, Candidate, Entry, Kind, RefMove, Stepped, Way, Writer};
use super::read::Hidden;
use super::registry::{GitView, Opened};
use super::state::{Begun, Op, RunningOp, options, set_options};
use super::views::{
    ChangeGroup, DiffSource, DiscardFile, GitOp, IgnoreWhat, OpAnswer, OpNeed, OpNote, ParentRef, ResetMode,
    ResolveHow, ResolveSide, SwitchTarget,
};
use crate::runtime::{CommandError, Runtime};

/// The subjects a dialog lists at most.
const LISTED: usize = 5;
/// The lock git left that nobody touched for this long is in nobody's hands.
const LOCK_LEFT_AFTER: std::time::Duration = monolith_git::errors::LOCK_LEFT_AFTER;

/// How an operation went.
pub enum Outcome {
    Done { note: Option<OpNote> },
    Need(OpNeed),
}

/// Why an operation did not go.
pub enum Fail {
    /// What git said.
    Git(GitError),
    /// What the app says in git's words.
    Code {
        code: FailureCode,
        files: Vec<String>,
        line: String,
    },
    Command(CommandError),
    /// What a host's interface said, in a code the strip and Add a remote's form know.
    Host {
        code: &'static str,
        subject: Option<String>,
        line: String,
    },
}

impl From<GitError> for Fail {
    fn from(e: GitError) -> Fail {
        Fail::Git(e)
    }
}

impl From<CommandError> for Fail {
    fn from(e: CommandError) -> Fail {
        Fail::Command(e)
    }
}

pub(super) type Res = Result<Outcome, Fail>;

/// What the user answered to the questions an operation asked so far, one of each kind, the
/// newest last: an operation that asked which parent of a merge stays and then about the changes
/// in its way has both answers.
#[derive(Clone, Copy, Default)]
pub struct Answers<'a>(pub &'a [OpAnswer]);

impl Answers<'_> {
    /// Yes to the operation's own question.
    pub(super) fn yes(self) -> bool {
        self.0.iter().any(|a| matches!(a, OpAnswer::Yes))
    }

    /// The changes in the way are put aside: `Some(true)` to bring them along, `Some(false)` to
    /// leave them in a stash.
    pub fn carry(self) -> Option<bool> {
        self.0.iter().rev().find_map(|a| match a {
            OpAnswer::Carry => Some(true),
            OpAnswer::Stash => Some(false),
            _ => None,
        })
    }

    /// The parent of a merge that stays.
    fn mainline(self) -> Option<u32> {
        self.0.iter().rev().find_map(|a| match a {
            OpAnswer::Mainline { parent } => Some(*parent),
            _ => None,
        })
    }
}

pub(super) fn done() -> Res {
    Ok(Outcome::Done { note: None })
}

pub(super) fn noted(note: Option<OpNote>) -> Res {
    Ok(Outcome::Done { note })
}

/// An operation that runs.
pub struct Ctx<'a> {
    pub rt: &'a Runtime,
    pub view: &'a GitView,
    pub o: &'a Opened,
    pub repo: &'a str,
    pub name: &'static str,
    pub running: &'a RunningOp<'a>,
    pub identity: &'a ProcessIdentity,
    pub listener: &'a dyn Listener,
}

impl Ctx<'_> {
    pub(super) fn git(&self) -> &Git {
        &self.o.git
    }

    pub(super) fn dir(&self) -> &Path {
        self.o.dir()
    }

    /// One git step of the operation; `own_locks`: what it locks it holds until it is done.
    pub(super) fn run<T>(
        &self,
        own_locks: bool,
        f: impl FnOnce(&monolith_git::WriteRun<'_>) -> Result<T, GitError>,
    ) -> Result<T, GitError> {
        self.run_as(self.identity, own_locks, f)
    }

    /// [`Ctx::run`] as `identity`: one built after an earlier step changed what it depends on.
    pub(super) fn run_as<T>(
        &self,
        identity: &ProcessIdentity,
        own_locks: bool,
        f: impl FnOnce(&monolith_git::WriteRun<'_>) -> Result<T, GitError>,
    ) -> Result<T, GitError> {
        let op = Op { name: self.name, repo: self.repo, roots: &self.o.checkout.roots, own_locks };
        self.rt.git.step(self.git(), &op, self.running, identity, Some(self.listener), f)
    }

    /// A step that must not be stopped by the user's Cancel: it puts back what the operation set
    /// aside.
    fn rescue<T>(&self, f: impl FnOnce(&monolith_git::WriteRun<'_>) -> Result<T, GitError>) -> Result<T, GitError> {
        let running = self.rt.git.ops().start();
        let op = Op { name: self.name, repo: self.repo, roots: &self.o.checkout.roots, own_locks: false };
        self.rt.git.step(self.git(), &op, &running, self.identity, None, f)
    }

    pub(super) fn head(&self) -> Result<Head, GitError> {
        self.git().head_of(self.dir())
    }

    fn hidden(&self) -> Hidden<'_> {
        Hidden::of(&self.view.ws, self.dir())
    }

    pub(super) fn record(&self, kind: Kind, entry: &Entry) {
        journal::record(self.rt, &self.o.checkout, kind, entry);
    }

    fn status(&self) -> Result<Status, GitError> {
        self.git().status(self.dir())
    }

    /// Files and the index's entries of `paths`, as they are.
    fn keep(&self, paths: &[String]) -> Result<(Snapshot, Vec<monolith_git::index::IndexEntry>), GitError> {
        let paths = plain_paths(paths);
        let snapshot = self.run(false, |r| self.git().keep_files(&self.o.checkout, &paths, r))?;
        Ok((snapshot, self.git().index_entries(self.dir(), &paths)?))
    }

    /// [`Ctx::keep`] after the operation stopped, cancelled or not: what it left is kept for Undo.
    fn keep_left(&self, paths: &[String]) -> Result<(Snapshot, Vec<monolith_git::index::IndexEntry>), GitError> {
        let paths = plain_paths(paths);
        let snapshot = self.rescue(|r| self.git().keep_files(&self.o.checkout, &paths, r))?;
        Ok((snapshot, self.git().index_entries(self.dir(), &paths)?))
    }

    fn writer(&self) -> Writer<'_> {
        Writer { view: self.view, o: self.o }
    }

    /// Paths of the repository that go to the Recycle Bin.
    fn trash(&self, paths: &[String]) -> Result<(), CommandError> {
        let there: Vec<String> = paths
            .iter()
            .map(|p| p.trim_end_matches('/').to_string())
            .filter(|p| std::fs::symlink_metadata(self.dir().join(native_path(p))).is_ok())
            .collect();
        if there.is_empty() {
            return Ok(());
        }
        let root = self.view.write_root(&self.o.entry)?;
        self.view.ws.trash(&root, &there, 0).map_err(crate::workspace::fs_error)
    }

    /// Files Monolith never touches among `paths`, and files git reaches through a link to a
    /// folder: refused.
    pub(super) fn refuse_hidden(&self, paths: &[String]) -> Result<(), CommandError> {
        let hidden = self.hidden();
        if let Some(p) = paths.iter().find(|p| hidden.on_disk(p.trim_end_matches('/'))) {
            if super::protected(p) {
                return Err(CommandError::refused("protected", "this file holds an AI sign-in and stays out"));
            }
            return Err(CommandError::refused("denied", "this file is in a place Monolith does not open"));
        }
        if paths.iter().any(|p| hidden.through_link(p)) {
            return Err(invalid("not a file of the repository"));
        }
        Ok(())
    }
}

// ---- The changes of a checkout ----

/// A changed file of a checkout.
struct Change {
    /// Without the `/` git gives an untracked folder.
    path: String,
    /// The old name of a rename.
    from: Option<String>,
    staged: bool,
    /// The work tree has a change of it the index has not.
    work: bool,
    untracked: bool,
}

/// What `stage all`, `discard all` and a stash of everything take: every change but conflicts and
/// the repositories inside, and what is kept out; from one status read.
struct Changes {
    files: Vec<Change>,
    kept: Vec<Change>,
    /// Untracked files git reaches through a link to a folder: no part of the repository.
    linked: bool,
    status: Status,
}

impl Changes {
    /// The names of what is kept out.
    fn kept_out(&self, staged_only: bool) -> Vec<String> {
        let mut names: Vec<String> =
            self.kept.iter().filter(|c| !staged_only || c.staged).map(|c| c.path.clone()).collect();
        names.sort();
        names.dedup();
        names
    }
}

fn changes(ctx: &Ctx<'_>) -> Result<Changes, GitError> {
    let status = ctx.status()?;
    let (hidden, inner) = (ctx.hidden(), ctx.o.entry.inner());
    let inside = |p: &str| inner.iter().any(|i| i.eq_ignore_ascii_case(p));
    let (mut files, mut kept, mut linked) = (Vec::new(), Vec::new(), false);
    let mut take = |change: Change| {
        if hidden.on_disk(&change.path) || change.from.as_deref().is_some_and(|f| hidden.named(f)) {
            kept.push(change);
        } else {
            files.push(change);
        }
    };
    for c in &status.changed {
        if ConflictKind::parse(&c.code).is_some() {
            continue;
        }
        let (staged, work) = (!c.code.starts_with('.'), !c.code.ends_with('.'));
        take(Change { path: c.path.clone(), from: c.from.clone(), staged, work, untracked: false });
    }
    for p in status.untracked.iter().map(|p| p.trim_end_matches('/')).filter(|p| !inside(p)) {
        if hidden.through_link(p) {
            linked = true;
            continue;
        }
        take(Change { path: p.to_string(), from: None, staged: false, work: true, untracked: true });
    }
    Ok(Changes { files, kept, linked, status })
}

fn kept_out(files: Vec<String>) -> Option<OpNote> {
    (!files.is_empty()).then_some(OpNote::KeptOut { files })
}

/// What a stash that is to take every change (or, with `staged`, every staged one) is given:
/// `None` when it takes them all, else every file by its name but those Monolith never touches,
/// which stay where they are (the second list), and those of a linked folder. An empty list:
/// nothing is left to take. Git names no files of a stash of what is staged: with such a file
/// staged it is refused, as a commit is.
fn stash_paths(ctx: &Ctx<'_>, staged: bool) -> Result<(Option<Vec<String>>, Vec<String>), Fail> {
    let all = changes(ctx)?;
    let kept = all.kept_out(staged);
    // What is staged is never in a linked folder: git stages none of it from here.
    if kept.is_empty() && (staged || !all.linked) {
        return Ok((None, kept));
    }
    if staged {
        let words = "a file that holds an AI sign-in is staged; unstage it first";
        return Err(CommandError::refused("protected", words).into());
    }
    let mut files: Vec<String> = Vec::new();
    for c in all.files {
        files.push(c.path);
        files.extend(c.from);
    }
    Ok((Some(files), kept))
}

/// What a stage takes: files, files that became folders and are staged as gone, and what is kept
/// out of a folder.
#[derive(Default)]
struct Staging {
    files: Vec<String>,
    gone: Vec<String>,
    kept: Vec<String>,
}

/// The files a stage of `paths` takes: an untracked folder is the files in it, a file that became
/// a folder is staged as gone, and a link to a folder only as git lists it itself (git for Windows
/// would take what a junction leads to). `known`: the status, when it was read just now.
fn staging(ctx: &Ctx<'_>, paths: &[String], known: Option<&Status>) -> Result<Staging, Fail> {
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Place {
        File,
        Folder,
        Link,
    }
    let mut out = Staging::default();
    let plain: Vec<&str> = paths.iter().map(|p| p.trim_end_matches('/')).collect();
    let place = |path: &str| {
        let full = ctx.dir().join(native_path(path));
        if kind_of(&full).is_ok_and(|k| k == EntryKind::DirLink) {
            Place::Link
        } else if std::fs::symlink_metadata(&full).is_ok_and(|m| m.is_dir()) && !discover::has_git(&full) {
            Place::Folder
        } else {
            Place::File
        }
    };
    let places: Vec<Place> = plain.iter().map(|p| place(p)).collect();
    if places.iter().all(|p| *p == Place::File) {
        out.files = plain.iter().map(|p| (*p).to_string()).collect();
        return Ok(out);
    }
    let read;
    let status = match known {
        Some(status) => status,
        None => {
            read = ctx.status()?;
            &read
        }
    };
    let codes: HashMap<&str, &str> = status.changed.iter().map(|c| (c.path.as_str(), c.code.as_str())).collect();
    let hidden = ctx.hidden();
    for (path, place) in plain.into_iter().zip(places) {
        if place == Place::File {
            out.files.push(path.to_string());
        } else if place == Place::Link {
            // A link git keeps as one (a symbolic link it may make), never what it leads to.
            if !codes.contains_key(path) && !status.untracked.iter().any(|u| u == path) {
                return Err(invalid("not a file of the repository").into());
            }
            out.files.push(path.to_string());
        } else if codes.get(path).is_some_and(|code| code.ends_with(['D', 'T'])) {
            out.gone.push(path.to_string());
        } else if status.untracked.iter().any(|u| u.trim_end_matches('/') == path || u.starts_with(&format!("{path}/")))
        {
            for inner in ctx.git().untracked_in(ctx.dir(), path)? {
                if hidden.through_link(&inner) {
                    continue;
                }
                if hidden.on_disk(&inner) { out.kept.push(inner) } else { out.files.push(inner) }
            }
        } else {
            return Err(invalid("not a file of the repository").into());
        }
    }
    Ok(out)
}

fn stage_paths(ctx: &Ctx<'_>, paths: &[String]) -> Res {
    ctx.refuse_hidden(paths)?;
    let Staging { files, gone, kept } = staging(ctx, paths, None)?;
    if !gone.is_empty() {
        ctx.run(true, |r| ctx.git().stage_removed(ctx.dir(), &gone, r))?;
    }
    if !files.is_empty() {
        ctx.run(true, |r| ctx.git().stage(ctx.dir(), &files, r))?;
    }
    noted(kept_out(kept))
}

fn stage_all(ctx: &Ctx<'_>) -> Res {
    let all = changes(ctx)?;
    let unstaged: Vec<String> = all.files.iter().filter(|c| c.work).map(|c| c.path.clone()).collect();
    if unstaged.is_empty() {
        return noted(kept_out(all.kept_out(false)));
    }
    let Staging { files, gone, mut kept } = staging(ctx, &unstaged, Some(&all.status))?;
    if !gone.is_empty() {
        ctx.run(true, |r| ctx.git().stage_removed(ctx.dir(), &gone, r))?;
    }
    if !files.is_empty() {
        ctx.run(true, |r| ctx.git().stage(ctx.dir(), &files, r))?;
    }
    kept.extend(all.kept_out(false));
    noted(kept_out(kept))
}

fn unstage_all(ctx: &Ctx<'_>) -> Res {
    let status = ctx.status()?;
    let mut paths: Vec<String> = Vec::new();
    for c in status.changed.iter().filter(|c| !c.code.starts_with('.') && ConflictKind::parse(&c.code).is_none()) {
        paths.push(c.path.clone());
        paths.extend(c.from.clone());
    }
    if !paths.is_empty() {
        ctx.run(true, |r| ctx.git().unstage(ctx.dir(), &paths, r))?;
    }
    done()
}

// ---- Lines ----

fn source(source: &DiffSource) -> Source<'_> {
    match source {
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

fn picks(p: &super::views::Picks) -> Picks {
    Picks { old: p.old.iter().copied().collect(), new: p.new.iter().copied().collect() }
}

fn lines_error(e: LinesError) -> Fail {
    match e {
        LinesError::Stale => CommandError::refused("stale", "the diff changed meanwhile").into(),
        LinesError::Filtered => CommandError::refused("filtered", "git converts this file").into(),
        LinesError::NotText => invalid("not lines of a text").into(),
        LinesError::Git(e) => Fail::Git(e),
    }
}

fn lines(ctx: &Ctx<'_>, op: &GitOp) -> Res {
    let (GitOp::StageLines { source: s, rev, picks: p }
    | GitOp::UnstageLines { source: s, rev, picks: p }
    | GitOp::DiscardLines { source: s, rev, picks: p }) = op
    else {
        return Err(invalid("not lines").into());
    };
    let src = source(s);
    let mut paths = vec![src.path().to_string()];
    paths.extend(src.from().map(str::to_string));
    ctx.refuse_hidden(&paths)?;
    let (git, c, picked) = (ctx.git(), &ctx.o.checkout, picks(p));
    match op {
        GitOp::StageLines { .. } => {
            ctx.run(true, |r| Ok(git.stage_lines(c, &src, rev, &picked, r)))
                .map_err(Fail::Git)?
                .map_err(lines_error)?;
        }
        GitOp::UnstageLines { .. } => {
            ctx.run(true, |r| Ok(git.unstage_lines(c, &src, rev, &picked, r)))
                .map_err(Fail::Git)?
                .map_err(lines_error)?;
        }
        _ => return discard_lines(ctx, &src, rev, &picked),
    }
    done()
}

fn version_of(bytes: &[u8]) -> FileVersion {
    use sha2::{Digest, Sha256};
    let sha = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    FileVersion { size: bytes.len() as u64, mtime_ms: 0, tag: String::new(), sha256: Some(sha) }
}

fn discard_lines(ctx: &Ctx<'_>, src: &Source<'_>, rev: &str, picks: &Picks) -> Res {
    let path = src.path().to_string();
    let file = ctx.dir().join(native_path(&path));
    let work = match at(ctx.dir(), &path) {
        At::File(_) => Some(std::fs::read(&file).map_err(GitError::Io)?),
        At::Nothing => None,
        At::Other => return Err(invalid("not a file").into()),
    };
    let bytes = ctx.git().without_lines(&ctx.o.checkout, src, rev, picks, work.as_deref().unwrap_or_default());
    let bytes = bytes.map_err(lines_error)?;
    let head = ctx.head()?;
    let before = ctx.keep(std::slice::from_ref(&path))?;
    let root = ctx.view.write_root(&ctx.o.entry)?;
    if work.is_none() {
        ctx.view.ws.create_parents(&root, &path).map_err(crate::workspace::fs_error)?;
    }
    let expected = work.as_deref().map(version_of);
    match ctx.view.ws.write_bytes(&root, &path, &bytes, expected.as_ref(), true) {
        Ok(_) => {}
        Err(FsErrorCode::Conflict) => return Err(CommandError::refused("stale", "the file changed meanwhile").into()),
        Err(code) => return Err(crate::workspace::fs_error(code).into()),
    }
    let after = ctx.keep(std::slice::from_ref(&path))?;
    ctx.record(Kind::DiscardLines, &Entry::files(path.clone(), head, before, after).without_index());
    done()
}

// ---- Files ----

/// Each once, in their order, without the `/` of a folder.
fn plain_paths<'a>(paths: impl IntoIterator<Item = &'a String>) -> Vec<String> {
    let mut seen = HashSet::new();
    paths.into_iter().map(|p| p.trim_end_matches('/').to_string()).filter(|p| seen.insert(p.clone())).collect()
}

fn discard(ctx: &Ctx<'_>, files: &[DiscardFile], answers: Answers<'_>) -> Res {
    if files.iter().any(|f| f.group == ChangeGroup::Conflict) {
        return Err(invalid("a file in conflict is resolved, not discarded").into());
    }
    let paths = plain_paths(files.iter().flat_map(|f| std::iter::once(&f.path).chain(&f.from)));
    ctx.refuse_hidden(&paths)?;
    if !answers.yes() {
        let missing =
            paths.iter().filter(|p| !matches!(at(ctx.dir(), p), At::File(_) | At::Nothing)).cloned().collect();
        let (untracked, tracked): (Vec<&DiscardFile>, Vec<&DiscardFile>) = files.iter().partition(|f| f.untracked);
        return Ok(Outcome::Need(OpNeed::Discard {
            files: tracked.iter().map(|f| f.path.clone()).collect(),
            untracked: untracked.iter().map(|f| f.path.clone()).collect(),
            snapshot_missing: missing,
        }));
    }
    let head = ctx.head()?;
    let before = ctx.keep(&paths)?;
    // Which of the staged ones HEAD holds, in one read.
    let staged = plain_paths(
        files
            .iter()
            .filter(|f| !f.untracked && f.group != ChangeGroup::Unstaged)
            .flat_map(|f| std::iter::once(&f.path).chain(&f.from)),
    );
    let in_head = match &head.oid {
        Some(oid) => ctx.git().in_tree_all(ctx.dir(), oid, &staged)?,
        None => HashSet::new(),
    };
    let (mut work, mut both, mut forget, mut trash) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for f in files {
        let path = f.path.trim_end_matches('/').to_string();
        if f.untracked {
            trash.push(path);
        } else if f.group == ChangeGroup::Unstaged {
            work.push(path);
        } else {
            for p in std::iter::once(path).chain(f.from.clone()) {
                if in_head.contains(&p) {
                    both.push(p);
                } else {
                    forget.push(p.clone());
                    trash.push(p);
                }
            }
        }
    }
    // The Recycle Bin first: when it refuses a file nothing is lost yet.
    let steps = || -> Result<(), Fail> {
        ctx.trash(&trash)?;
        if !work.is_empty() {
            ctx.run(true, |r| ctx.git().restore_files(ctx.dir(), &work, r))?;
        }
        if !both.is_empty() {
            ctx.run(true, |r| ctx.git().restore_both(ctx.dir(), &both, r))?;
        }
        if !forget.is_empty() {
            ctx.run(true, |r| ctx.git().forget(ctx.dir(), &forget, r))?;
        }
        Ok(())
    };
    let stepped = steps();
    // What it did is kept also when a step did not go, cancelled or refused: Undo brings it back
    // (a folder, which no snapshot keeps, it does not).
    match ctx.keep_left(&paths) {
        Ok(after) if after != before && (!before.0.files.is_empty() || after.1 != before.1) => {
            let label = paths.first().cloned().unwrap_or_default();
            ctx.record(Kind::Discard, &Entry::files(label, head, before, after));
        }
        Ok(_) => {}
        Err(e) => tracing::warn!(code = e.code(), "what a discard did cannot be kept for Undo"),
    }
    stepped?;
    done()
}

fn discard_all(ctx: &Ctx<'_>, answers: Answers<'_>) -> Res {
    let all = changes(ctx)?;
    let kept = all.kept_out(false);
    let files: Vec<DiscardFile> = all
        .files
        .into_iter()
        .map(|c| DiscardFile {
            path: c.path,
            from: c.from,
            group: if c.staged { ChangeGroup::Staged } else { ChangeGroup::Unstaged },
            untracked: c.untracked,
        })
        .collect();
    if files.is_empty() {
        return noted(kept_out(kept));
    }
    match discard(ctx, &files, answers)? {
        Outcome::Done { .. } => noted(kept_out(kept)),
        need => Ok(need),
    }
}

/// A line of `.gitignore` that matches exactly `path` (or every file of its extension).
pub fn ignore_line(what: &IgnoreWhat) -> Result<String, CommandError> {
    let escape = |text: &str| {
        let mut out = String::with_capacity(text.len());
        for c in text.chars() {
            if matches!(c, '\\' | '*' | '?' | '[' | ']' | '!' | '#') {
                out.push('\\');
            }
            out.push(c);
        }
        // Trailing spaces count only when escaped.
        let kept = out.trim_end_matches(' ').len();
        let spaces = out.len() - kept;
        out.truncate(kept);
        out.push_str(&"\\ ".repeat(spaces));
        out
    };
    Ok(match what {
        IgnoreWhat::File { path } => format!("/{}", escape(path.trim_end_matches('/'))),
        IgnoreWhat::Folder { path } => format!("/{}/", escape(path.trim_end_matches('/'))),
        IgnoreWhat::Extension { path } => {
            let name = path.trim_end_matches('/').rsplit('/').next().unwrap_or_default();
            match name.rsplit_once('.') {
                Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() => format!("*.{}", escape(ext)),
                _ => return Err(invalid("the file has no extension")),
            }
        }
    })
}

/// `.gitignore` with `line` at its end, in its own line ends.
pub fn with_line(old: &[u8], line: &str) -> Vec<u8> {
    let returns = old.windows(2).any(|w| w == b"\r\n");
    let eol: &[u8] = if returns { b"\r\n" } else { b"\n" };
    let mut out = old.to_vec();
    if !out.is_empty() && !out.ends_with(b"\n") {
        out.extend_from_slice(eol);
    }
    out.extend_from_slice(line.as_bytes());
    out.extend_from_slice(eol);
    out
}

fn ignore(ctx: &Ctx<'_>, what: &IgnoreWhat) -> Res {
    let line = ignore_line(what)?;
    let name = ".gitignore".to_string();
    let old = match at(ctx.dir(), &name) {
        At::File(_) => Some(std::fs::read(ctx.dir().join(&name)).map_err(GitError::Io)?),
        At::Nothing => None,
        At::Other => return Err(invalid("the repository's .gitignore is no file").into()),
    };
    let head = ctx.head()?;
    let before = ctx.keep(std::slice::from_ref(&name))?;
    let root = ctx.view.write_root(&ctx.o.entry)?;
    let bytes = with_line(old.as_deref().unwrap_or_default(), &line);
    match ctx.view.ws.write_bytes(&root, &name, &bytes, old.as_deref().map(version_of).as_ref(), false) {
        Ok(_) => {}
        Err(FsErrorCode::Conflict) => return Err(CommandError::refused("stale", "the file changed meanwhile").into()),
        Err(code) => return Err(crate::workspace::fs_error(code).into()),
    }
    let after = ctx.keep(std::slice::from_ref(&name))?;
    ctx.record(Kind::Ignore, &Entry::files(line, head, before, after).without_index());
    done()
}

fn restore_from(ctx: &Ctx<'_>, commit: &str, path: &str) -> Res {
    let paths = [path.to_string()];
    ctx.refuse_hidden(&paths)?;
    let head = ctx.head()?;
    let before = ctx.keep(&paths)?;
    if ctx.git().in_tree(ctx.dir(), commit, path)? {
        ctx.run(true, |r| ctx.git().restore_from(ctx.dir(), commit, path, r))?;
    } else {
        ctx.trash(&paths)?;
    }
    let after = ctx.keep(&paths)?;
    ctx.record(Kind::Restore, &Entry::files(path, head, before, after).without_index());
    done()
}

// ---- Commits ----

pub(super) fn in_progress(ctx: &Ctx<'_>) -> Result<Option<InProgress>, GitError> {
    ctx.git().in_progress(&ctx.o.checkout.roots)
}

pub(super) fn unfinished(what: &InProgress) -> CommandError {
    let name = match what {
        InProgress::Merge { .. } => "merge",
        InProgress::Rebase { .. } => "rebase",
        InProgress::CherryPick { .. } => "cherry-pick",
        InProgress::Revert { .. } => "revert",
        InProgress::Am { .. } => "patches being applied",
        InProgress::Bisect => "bisect",
    };
    CommandError::refused("unfinished", format!("finish the {name} first"))
}

fn commit(ctx: &Ctx<'_>, message: &str, amend: bool, skip_hooks: bool) -> Res {
    let state = in_progress(ctx)?;
    match &state {
        Some(s @ (InProgress::Rebase { .. } | InProgress::CherryPick { .. } | InProgress::Revert { .. })) => {
            return Err(unfinished(s).into());
        }
        Some(s @ (InProgress::Am { .. } | InProgress::Bisect)) if amend => return Err(unfinished(s).into()),
        Some(s @ InProgress::Merge { .. }) if amend => return Err(unfinished(s).into()),
        _ => {}
    }
    let status = ctx.status()?;
    let hidden = ctx.hidden();
    let staged = || status.changed.iter().filter(|f| !f.code.starts_with('.'));
    if staged().any(|f| hidden.named(&f.path) || f.from.as_deref().is_some_and(|p| hidden.named(p))) {
        return Err(
            CommandError::refused("protected", "a file that holds an AI sign-in is staged; unstage it first").into()
        );
    }
    if !amend && state.is_none() && staged().next().is_none() {
        return Err(invalid("nothing is staged").into());
    }
    let before = ctx.head()?;
    let new = NewCommit { message, amend, skip_hooks };
    let made = || {
        ctx.run(false, |r| ctx.git().commit(ctx.dir(), &new, r))?;
        done()
    };
    // The commit that ends a merge brings back what was put aside for it.
    let out = if matches!(state, Some(InProgress::Merge { .. })) { aside_back(ctx, made)? } else { made()? };
    let after = ctx.head()?;
    let concluded = matches!(state, Some(InProgress::Merge { squash: false, .. }));
    let kind = match () {
        _ if amend => Kind::Amend,
        _ if concluded => Kind::Merge,
        _ => Kind::Commit,
    };
    // A merge this app began is called by what it merged; any other by its commit.
    let begun = ctx.rt.git.end_wait(&ctx.o.checkout.roots).filter(|_| concluded);
    let kind = if begun.as_ref().is_some_and(|b| b.kind == Kind::Pull.as_str()) { Kind::Pull } else { kind };
    let (label, before) = begun.map_or((String::new(), before), |b| (b.label, b.before));
    ctx.record(kind, &Entry::moved(label, before, after));
    Ok(out)
}

// ---- Where HEAD is ----

/// The commit a ref names (`refs/...`).
fn commit_named(ctx: &Ctx<'_>, full: &str) -> Result<String, Fail> {
    ctx.git().commit_of(ctx.dir(), full)?.ok_or_else(|| gone_fail(full))
}

pub(super) fn gone_fail(what: &str) -> Fail {
    Fail::Code { code: FailureCode::Gone, files: Vec::new(), line: format!("{what} is not there") }
}

/// Runs `f` with the changes put aside first when the user said so: for Carry they come back
/// after it, whatever it did. Files that hold an AI sign-in, and files in places Monolith does
/// not open, never go into the stash: they stay where they are.
pub(super) fn carried(ctx: &Ctx<'_>, answers: Answers<'_>, label: &str, f: impl FnOnce() -> Res) -> Res {
    let Some(carry) = answers.carry() else { return f() };
    let message = format!("Before {label}");
    let before = ctx.head()?;
    let (named, kept) = stash_paths(ctx, false)?;
    let stash = match &named {
        Some(files) if files.is_empty() => None,
        _ => {
            let new = NewStash { message: Some(&message), paths: named.as_deref(), staged: false };
            ctx.run(true, |r| ctx.git().stash_push(ctx.dir(), &new, r))?
        }
    };
    if !carry && let Some(oid) = &stash {
        let entry = Entry {
            stash: Some(oid.clone()),
            message: Some(message.clone()),
            stashed: named.clone(),
            ..Entry::moved(&message, before.clone(), before)
        };
        ctx.record(Kind::StashPush, &entry);
    }
    let out = f();
    brought_back(ctx, stash.filter(|_| carry), out, kept)
}

/// Pull and rebase put the changed tracked files aside by themselves, as git's own autostash
/// does, and bring them back with what was staged staged again: git's autostash brings all of it
/// back unstaged. Untracked files stay for git, which asks about those in its way; an answer to
/// that question is `carried`'s. A changed file Monolith never touches stays where it is; with
/// `clean` (a rebase, which needs every tracked file as committed) it refuses the operation.
pub(super) fn autostashed(
    ctx: &Ctx<'_>,
    answers: Answers<'_>,
    label: &str,
    clean: bool,
    f: impl FnOnce() -> Res,
) -> Res {
    let all = changes(ctx)?;
    if clean {
        refuse_kept(&all)?;
    }
    if answers.carry().is_some() {
        return carried(ctx, answers, label, f);
    }
    let mut paths: Vec<String> = Vec::new();
    for c in all.files.into_iter().filter(|c| !c.untracked) {
        paths.push(c.path);
        paths.extend(c.from);
    }
    if paths.is_empty() {
        return f();
    }
    let message = format!("Before {label}");
    let new = NewStash { message: Some(&message), paths: Some(&paths), staged: false };
    let stash = ctx.run(true, |r| ctx.git().stash_push(ctx.dir(), &new, r))?;
    let out = f();
    brought_back(ctx, stash, out, Vec::new())
}

/// A rebase needs every tracked file as committed: one Monolith never touches that has changes
/// refuses it, as it can neither stay where it is nor go into a stash (nothing of an AI sign-in
/// is copied into the repository).
pub(super) fn untouchable(ctx: &Ctx<'_>) -> Result<(), Fail> {
    refuse_kept(&changes(ctx)?)
}

fn refuse_kept(all: &Changes) -> Result<(), Fail> {
    let Some(c) = all.kept.iter().find(|c| !c.untracked) else { return Ok(()) };
    let files = vec![c.path.clone()];
    if super::protected(&c.path) || c.from.as_deref().is_some_and(super::protected) {
        let line = format!("{} holds an AI sign-in and has changes", c.path);
        return Err(Fail::Code { code: FailureCode::Protected, files, line });
    }
    let line = format!("{} has changes in a place Monolith does not open", c.path);
    Err(Fail::Code { code: FailureCode::Failed, files, line })
}

/// The changes `stash` put aside for `out` come back. What stopped on conflicts keeps them for
/// its end, when git brings them back however it ends (`waits_with`); what does not fit back
/// waits in the stash, and the note says so. What only tells how it went (what became of a
/// branch) yields to the files that stayed out.
fn brought_back(ctx: &Ctx<'_>, stash: Option<String>, out: Res, kept: Vec<String>) -> Res {
    let back = stash.and_then(|oid| match in_progress(ctx) {
        Ok(Some(_)) => waits_with(ctx, &oid),
        _ => popped(ctx, &oid),
    });
    match out {
        Ok(Outcome::Done { note: own }) => {
            let (own, told) = match own {
                Some(told @ OpNote::Tracking { .. }) => (None, Some(told)),
                own => (own, None),
            };
            Ok(Outcome::Done { note: back.or(own).or(kept_out(kept)).or(told) })
        }
        other => other,
    }
}

/// The stash `oid` goes off the stash list to git's place for the end of the rebase or merge that
/// stopped. A pick or a revert has no such place: it waits in the stash.
fn waits_with(ctx: &Ctx<'_>, oid: &str) -> Option<OpNote> {
    let roots = &ctx.o.checkout.roots;
    let given = ctx.rescue(|r| {
        if !ctx.git().put_aside(roots, oid, r)? {
            return Ok(false);
        }
        ctx.git().stash_drop(roots, oid, r).map(|_| true)
    });
    match given {
        Ok(true) => None,
        Ok(false) => Some(OpNote::CarryConflict),
        Err(e) => {
            tracing::warn!(code = e.code(), "changes put aside were not given to what stopped");
            Some(OpNote::CarryConflict)
        }
    }
}

/// The stash `oid` comes back with what was staged staged again; on conflicts it stays.
fn popped(ctx: &Ctx<'_>, oid: &str) -> Option<OpNote> {
    match ctx.rescue(|r| ctx.git().stash_apply(&ctx.o.checkout.roots, oid, true, r)) {
        Ok(false) => None,
        Ok(true) => Some(OpNote::CarryConflict),
        Err(e) => {
            tracing::warn!(code = e.code(), "changes that were put aside did not come back");
            Some(OpNote::CarryConflict)
        }
    }
}

/// Runs `f`, a step of what is in progress (Continue, Skip, Abort, the commit that ends a merge),
/// with what git keeps for its end on the stash list meanwhile: once it is over it comes back with
/// what was staged staged again (git's own end would bring it back unstaged); when it stopped
/// again it goes back to git's place. On the list nothing is lost if the app ends half way.
fn aside_back(ctx: &Ctx<'_>, f: impl FnOnce() -> Res) -> Res {
    let roots = &ctx.o.checkout.roots;
    let Some(oid) = ctx.git().kept_aside(roots).ok().flatten() else { return f() };
    let title = ctx.git().stash_own_title(ctx.dir(), &oid).ok().flatten().unwrap_or_else(|| "autostash".into());
    if let Err(e) = ctx.rescue(|r| ctx.git().stash_store(ctx.dir(), &oid, &title, r)) {
        tracing::warn!(code = e.code(), "what git keeps for the end stays with git");
        return f();
    }
    if let Err(e) = ctx.rescue(|r| ctx.git().take_aside(roots, &oid, r)) {
        tracing::warn!(code = e.code(), "what git keeps for the end stays with git");
        if let Err(e) = ctx.rescue(|r| ctx.git().stash_drop(roots, &oid, r)) {
            tracing::warn!(code = e.code(), "a stash is on the list twice");
        }
        return f();
    }
    let out = f();
    let back = match in_progress(ctx) {
        Ok(Some(_)) => waits_with(ctx, &oid),
        _ => popped(ctx, &oid),
    };
    match out {
        Ok(Outcome::Done { note }) => Ok(Outcome::Done { note: back.or(note) }),
        other => other,
    }
}

/// Something git does not know is in the way of a move of HEAD. Files a stash takes are asked
/// about once; ignored ones, which no stash takes, and what is still there after the changes were
/// put aside, are a failure that names them.
fn in_the_way(ctx: &Ctx<'_>, answers: Answers<'_>, paths: Vec<String>) -> Res {
    let ignored = ctx.git().ignored(ctx.dir(), &paths)?;
    if answers.carry().is_some() || !ignored.is_empty() {
        let first = ignored.first().or(paths.first()).cloned().unwrap_or_default();
        let line = format!("{first} is in the way and is not a file git keeps");
        return Err(Fail::Code { code: FailureCode::Failed, files: paths, line });
    }
    Ok(Outcome::Need(OpNeed::Overwritten { files: Vec::new(), untracked: paths }))
}

pub(super) fn switch(ctx: &Ctx<'_>, to: &SwitchTarget, answer: Answers<'_>) -> Res {
    if let SwitchTarget::Remote { remote, name } = to {
        return switch_remote(ctx, remote, name, answer);
    }
    let before = ctx.head()?;
    let (git, dir) = (ctx.git(), ctx.dir());
    let label = match to {
        SwitchTarget::Local { name } | SwitchTarget::Tag { name } => name.clone(),
        SwitchTarget::Remote { remote, name } => format!("{remote}/{name}"),
        SwitchTarget::Commit { id } => short(id),
        SwitchTarget::Pr { .. } => return Err(invalid("a pull request is fetched first").into()),
    };
    let tag = match to {
        SwitchTarget::Tag { name } => Some(commit_named(ctx, &format!("refs/tags/{name}"))?),
        _ => None,
    };
    carried(ctx, answer, &label, || {
        ctx.run(true, |r| match to {
            SwitchTarget::Local { name } => git.switch_branch(dir, name, r),
            SwitchTarget::Commit { id } => git.switch_detached(dir, id, r),
            SwitchTarget::Tag { .. } => git.switch_detached(dir, tag.as_deref().unwrap_or_default(), r),
            SwitchTarget::Remote { .. } => Err(GitError::Invalid("a remote branch goes as a local one".into())),
            SwitchTarget::Pr { .. } => Err(GitError::Invalid("a pull request is fetched first".into())),
        })?;
        let after = ctx.head()?;
        if after != before {
            ctx.record(Kind::Switch, &Entry::moved(label.clone(), before.clone(), after));
        }
        done()
    })
}

/// A remote branch is checked out as the local branch of its name, made where there is none. One
/// that has nothing the remote branch has not goes there too: before HEAD goes to it, so that the
/// files are written once, or with HEAD where it is checked out here. One with commits of its own,
/// one that follows another branch and one checked out in another worktree stay where they are.
/// Undo takes it back in one step; the note says what became of the branch.
fn switch_remote(ctx: &Ctx<'_>, remote: &str, name: &str, answer: Answers<'_>) -> Res {
    let (git, dir) = (ctx.git(), ctx.dir());
    let before = ctx.head()?;
    let switched = before.branch.as_deref() != Some(name);
    let note = |made, forwarded, ahead, behind, follows| {
        let branch = name.to_string();
        Some(OpNote::Tracking { branch, switched, made, forwarded, ahead, behind, follows })
    };
    let plan = git.tracking(dir, remote, name)?;
    if matches!(plan, Tracking::Forward { .. }) {
        // A reset or a branch moved under it would end it without a word.
        match in_progress(ctx)? {
            Some(InProgress::Bisect) | None => {}
            Some(state) => return Err(unfinished(&state).into()),
        }
    }
    match plan {
        Tracking::Make => carried(ctx, answer, name, || {
            ctx.run(true, |r| git.switch_tracking(dir, remote, name, r))?;
            ctx.record(Kind::Switch, &Entry::moved(name, before.clone(), ctx.head()?));
            noted(note(true, false, 0, 0, None))
        }),
        Tracking::Forward { at, to } if !switched => carried(ctx, answer, name, || {
            // `reset --keep` moves whatever HEAD is on, from wherever it is: a commit made or a
            // switch since the branch was read is never taken off or moved.
            let now = ctx.head()?;
            if now != before || now.oid.as_deref() != Some(at.as_str()) {
                let line = format!("{name} moved meanwhile; nothing changed");
                return Err(Fail::Code { code: FailureCode::Failed, files: Vec::new(), line });
            }
            let blocked = ctx.run(true, |r| git.keep_move(&ctx.o.checkout, &to, r))?;
            if !blocked.is_empty() {
                return in_the_way(ctx, answer, blocked);
            }
            ctx.record(Kind::Merge, &Entry::moved(format!("{remote}/{name}"), before.clone(), ctx.head()?));
            noted(note(false, true, 0, 0, None))
        }),
        Tracking::Forward { at, to } => carried(ctx, answer, name, || {
            let full = format!("refs/heads/{name}");
            let record = |after: Head| {
                let mut entry = Entry::moved(name, before.clone(), after);
                entry.refs = vec![RefMove { name: full.clone(), before: Some(at.clone()), after: Some(to.clone()) }];
                ctx.record(Kind::Switch, &entry);
            };
            ctx.run(false, |r| git.put_ref(dir, &full, &to, Some(&at), r))?;
            let went = ctx.run(true, |r| git.switch_branch(dir, name, r));
            let after = ctx.head();
            if let Err(e) = went {
                match after {
                    // HEAD did not get there: the branch goes back, and nothing changed.
                    Ok(h) if h.branch.as_deref() != Some(name) => {
                        if let Err(again) = ctx.rescue(|r| git.put_ref(dir, &full, &at, Some(&to), r)) {
                            tracing::warn!(code = again.code(), "a branch went forward and HEAD did not follow");
                        }
                    }
                    // It got there and what ran after it failed (a hook) or was cancelled: that is
                    // told, and Undo takes both back.
                    Ok(h) => record(h),
                    // Where HEAD is is not known: nothing more is touched.
                    Err(_) => {}
                }
                return Err(e.into());
            }
            record(after?);
            noted(note(false, true, 0, 0, None))
        }),
        Tracking::Stay { ahead, behind, follows, .. } if !switched => noted(note(false, false, ahead, behind, follows)),
        Tracking::Stay { ahead, behind, follows, .. } => carried(ctx, answer, name, || {
            ctx.run(true, |r| git.switch_branch(dir, name, r))?;
            ctx.record(Kind::Switch, &Entry::moved(name, before.clone(), ctx.head()?));
            noted(note(false, false, ahead, behind, follows))
        }),
    }
}

fn branch_create(ctx: &Ctx<'_>, name: &str, start: Option<&str>, switch: bool, answer: Answers<'_>) -> Res {
    let before = ctx.head()?;
    let start = match start {
        Some(oid) => oid.to_string(),
        None => before.oid.clone().ok_or_else(|| CommandError::refused("noCommits", "there is no commit yet"))?,
    };
    let made = RefMove { name: format!("refs/heads/{name}"), before: None, after: Some(start.clone()) };
    if !switch {
        // The branch alone: HEAD, the index and the files stay as they are.
        ctx.run(false, |r| ctx.git().branch_at(ctx.dir(), name, &start, r))?;
        let mut entry = Entry::moved(name, before.clone(), before);
        entry.refs = vec![made];
        ctx.record(Kind::BranchCreate, &entry);
        return done();
    }
    carried(ctx, answer, name, || {
        ctx.run(true, |r| ctx.git().switch_new(ctx.dir(), name, &start, r))?;
        let mut entry = Entry::moved(name, before.clone(), ctx.head()?);
        entry.refs = vec![made.clone()];
        ctx.record(Kind::BranchCreate, &entry);
        done()
    })
}

fn branch_rename(ctx: &Ctx<'_>, from: &str, to: &str) -> Res {
    let before = ctx.head()?;
    let oid = ctx.git().ref_oid(ctx.dir(), &format!("refs/heads/{from}"))?.ok_or_else(|| gone_fail(from))?;
    ctx.run(false, |r| ctx.git().branch_rename(ctx.dir(), from, to, r))?;
    let mut entry = Entry::moved(to, before, ctx.head()?);
    entry.refs = vec![
        RefMove { name: format!("refs/heads/{from}"), before: Some(oid.clone()), after: None },
        RefMove { name: format!("refs/heads/{to}"), before: None, after: Some(oid) },
    ];
    ctx.record(Kind::BranchRename, &entry);
    done()
}

fn branch_delete(ctx: &Ctx<'_>, name: &str, answer: Answers<'_>) -> Res {
    let full = format!("refs/heads/{name}");
    let oid = ctx.git().ref_oid(ctx.dir(), &full)?.ok_or_else(|| gone_fail(name))?;
    if !answer.yes() {
        let (subjects, more) = ctx.git().only_on(ctx.dir(), name, LISTED)?;
        return Ok(Outcome::Need(OpNeed::Unmerged { branch: name.to_string(), subjects, more }));
    }
    let settings = ctx.git().branch_settings(&ctx.o.checkout, name);
    let head = ctx.head()?;
    ctx.run(false, |r| ctx.git().branch_delete(ctx.dir(), name, r))?;
    let mut entry = Entry::moved(name, head.clone(), head);
    entry.refs = vec![RefMove { name: full, before: Some(oid), after: None }];
    entry.settings = settings;
    ctx.record(Kind::BranchDelete, &entry);
    done()
}

fn branch_forward(ctx: &Ctx<'_>, name: &str, answer: Answers<'_>) -> Res {
    let Some((at, to)) = ctx.git().forward_of(ctx.dir(), name)? else { return done() };
    let before = ctx.head()?;
    if before.branch.as_deref() == Some(name) {
        return carried(ctx, answer, name, || {
            // `reset --keep` moves whatever HEAD is on, from wherever it is: a commit made or a
            // switch since the branch was read is never taken off or moved.
            let now = ctx.head()?;
            if now != before || now.oid.as_deref() != Some(at.as_str()) {
                let line = format!("{name} moved meanwhile; nothing changed");
                return Err(Fail::Code { code: FailureCode::Failed, files: Vec::new(), line });
            }
            let blocked = ctx.run(true, |r| ctx.git().keep_move(&ctx.o.checkout, &to, r))?;
            if !blocked.is_empty() {
                return in_the_way(ctx, answer, blocked);
            }
            ctx.record(Kind::Merge, &Entry::moved(name, before.clone(), ctx.head()?));
            done()
        });
    }
    let full = format!("refs/heads/{name}");
    ctx.run(false, |r| ctx.git().put_ref(ctx.dir(), &full, &to, Some(&at), r))?;
    let mut entry = Entry::moved(name, before.clone(), before);
    entry.refs = vec![RefMove { name: full, before: Some(at), after: Some(to) }];
    ctx.record(Kind::Forward, &entry);
    done()
}

fn tag_create(ctx: &Ctx<'_>, name: &str, commit: &str, message: Option<&str>) -> Res {
    ctx.run(false, |r| ctx.git().tag_create(ctx.dir(), name, commit, message, r))?;
    let full = format!("refs/tags/{name}");
    let object = ctx.git().ref_oid(ctx.dir(), &full)?.ok_or_else(|| gone_fail(name))?;
    let head = ctx.head()?;
    let mut entry = Entry::moved(name, head.clone(), head);
    entry.refs = vec![RefMove { name: full, before: None, after: Some(object) }];
    ctx.record(Kind::TagCreate, &entry);
    done()
}

fn tag_delete(ctx: &Ctx<'_>, name: &str) -> Res {
    let full = format!("refs/tags/{name}");
    let object = ctx.git().ref_oid(ctx.dir(), &full)?.ok_or_else(|| gone_fail(name))?;
    ctx.run(false, |r| ctx.git().delete_ref(ctx.dir(), &full, &object, r))?;
    let head = ctx.head()?;
    let mut entry = Entry::moved(name, head.clone(), head);
    entry.refs = vec![RefMove { name: full, before: Some(object), after: None }];
    ctx.record(Kind::TagDelete, &entry);
    done()
}

// ---- What takes commits from elsewhere ----

/// A sequence ended: what it did can be taken back; one that stopped waits.
pub(super) fn ended(ctx: &Ctx<'_>, kind: Kind, label: &str, before: Head, end: Ended) -> Res {
    let note = end.autostash_conflict.then_some(OpNote::AutostashConflict);
    if end.stopped {
        let begun = Begun { kind: kind.as_str(), before, label: label.to_string() };
        ctx.rt.git.begin_wait(&ctx.o.checkout.roots, begun);
        return noted(note.or(Some(OpNote::Stopped)));
    }
    let after = ctx.head()?;
    if after != before {
        ctx.record(kind, &Entry::moved(label, before, after));
    }
    noted(note)
}

fn merge(ctx: &Ctx<'_>, name: &str, answer: Answers<'_>) -> Res {
    let full = ctx.git().full_ref(ctx.dir(), name)?.ok_or_else(|| gone_fail(name))?;
    let before = ctx.head()?;
    carried(ctx, answer, name, || {
        let end = ctx.run(false, |r| ctx.git().merge(&ctx.o.checkout.roots, &full, r))?;
        ended(ctx, Kind::Merge, name, before.clone(), end)
    })
}

/// Onto a branch or a tag by its name, or onto a commit by its whole id (as git reads a whole id,
/// before a name that looks the same); a commit is named by its first digits.
fn rebase(ctx: &Ctx<'_>, onto: &str, answer: Answers<'_>) -> Res {
    let (target, label) = if is_commit_id(onto) {
        let label = short(onto);
        ctx.git().subject(ctx.dir(), onto)?.ok_or_else(|| gone_fail(&label))?;
        (onto.to_string(), label)
    } else {
        (ctx.git().full_ref(ctx.dir(), onto)?.ok_or_else(|| gone_fail(onto))?, onto.to_string())
    };
    let before = ctx.head()?;
    autostashed(ctx, answer, &label, true, || {
        let end = ctx.run(false, |r| ctx.git().rebase(&ctx.o.checkout.roots, &target, r))?;
        ended(ctx, Kind::Rebase, &label, before.clone(), end)
    })
}

/// The parents of a merge, when `commit` is one and the user did not say which one stays.
fn parents_of(ctx: &Ctx<'_>, commit: &str, answer: Answers<'_>) -> Result<Result<Option<u32>, OpNeed>, Fail> {
    if let Some(parent) = answer.mainline() {
        return Ok(Ok(Some(parent)));
    }
    let mut parents = Vec::new();
    while let Some(id) = ctx.git().parent(ctx.dir(), commit, u32::try_from(parents.len() + 1).unwrap_or(u32::MAX))? {
        let subject = ctx.git().subject(ctx.dir(), &id)?.unwrap_or_default();
        parents.push(ParentRef { id, subject });
    }
    Ok(if parents.len() > 1 { Err(OpNeed::MergeParent { parents }) } else { Ok(None) })
}

fn cherry_pick(ctx: &Ctx<'_>, commit: &str, onto: Option<&str>, answer: Answers<'_>) -> Res {
    let mainline = match parents_of(ctx, commit, answer)? {
        Ok(m) => m,
        Err(need) => return Ok(Outcome::Need(need)),
    };
    let label = ctx.git().subject(ctx.dir(), commit)?.ok_or_else(|| gone_fail(&short(commit)))?;
    carried(ctx, answer, &label, || {
        let before = ctx.head()?;
        if let Some(branch) = onto.filter(|b| before.branch.as_deref() != Some(*b)) {
            ctx.run(true, |r| ctx.git().switch_branch(ctx.dir(), branch, r))?;
            ctx.record(Kind::Switch, &Entry::moved(branch, before, ctx.head()?));
        }
        let before = ctx.head()?;
        let end = ctx.run(false, |r| ctx.git().cherry_pick(&ctx.o.checkout.roots, commit, mainline, r))?;
        ended(ctx, Kind::CherryPick, &label, before, end)
    })
}

fn revert(ctx: &Ctx<'_>, commit: &str, answer: Answers<'_>) -> Res {
    let before = ctx.head()?;
    let head = before.oid.clone().ok_or_else(|| CommandError::refused("noCommits", "there is no commit yet"))?;
    if !ctx.git().is_ancestor(ctx.dir(), commit, &head)? {
        return Err(invalid("the commit is not in this branch").into());
    }
    let mainline = match parents_of(ctx, commit, answer)? {
        Ok(m) => m,
        Err(need) => return Ok(Outcome::Need(need)),
    };
    let label = ctx.git().subject(ctx.dir(), commit)?.unwrap_or_default();
    carried(ctx, answer, &label, || {
        let end = ctx.run(false, |r| ctx.git().revert(&ctx.o.checkout.roots, commit, mainline, r))?;
        ended(ctx, Kind::Revert, &label, before.clone(), end)
    })
}

/// A pick or revert of several takes no merge: each would need the parent it is compared with.
fn no_merges(ctx: &Ctx<'_>, commits: &[String]) -> Result<(), Fail> {
    for commit in commits {
        if ctx.git().parent(ctx.dir(), commit, 2)?.is_some() {
            return Err(invalid("a merge is among the commits").into());
        }
    }
    Ok(())
}

/// What the commits are called while they are on their way: the last one's subject.
fn last_subject(ctx: &Ctx<'_>, commits: &[String]) -> Result<String, Fail> {
    let last = commits.last().ok_or_else(|| Fail::from(invalid("no commits")))?;
    ctx.git().subject(ctx.dir(), last)?.ok_or_else(|| gone_fail(&short(last)))
}

fn cherry_pick_many(ctx: &Ctx<'_>, commits: &[String], answer: Answers<'_>) -> Res {
    no_merges(ctx, commits)?;
    let label = last_subject(ctx, commits)?;
    carried(ctx, answer, &label, || {
        let before = ctx.head()?;
        let end = ctx.run(false, |r| ctx.git().cherry_pick_all(&ctx.o.checkout.roots, commits, r))?;
        ended(ctx, Kind::CherryPick, &label, before, end)
    })
}

fn revert_many(ctx: &Ctx<'_>, commits: &[String], answer: Answers<'_>) -> Res {
    let before = ctx.head()?;
    let head = before.oid.clone().ok_or_else(|| CommandError::refused("noCommits", "there is no commit yet"))?;
    for commit in commits {
        if !ctx.git().is_ancestor(ctx.dir(), commit, &head)? {
            return Err(invalid("a commit is not in this branch").into());
        }
    }
    no_merges(ctx, commits)?;
    let label = last_subject(ctx, commits)?;
    carried(ctx, answer, &label, || {
        let end = ctx.run(false, |r| ctx.git().revert_all(&ctx.o.checkout.roots, commits, r))?;
        ended(ctx, Kind::Revert, &label, before.clone(), end)
    })
}

/// The work tree and the index stay as they are: nothing is put aside, nothing can be in the way.
fn squash(ctx: &Ctx<'_>, commits: &[String], message: &str) -> Res {
    if let Some(state) = in_progress(ctx)? {
        return Err(unfinished(&state).into());
    }
    let before = ctx.head()?;
    if before.branch.is_none() {
        return Err(invalid("HEAD is on no branch").into());
    }
    let made = ctx.run(false, |r| ctx.git().squash(ctx.dir(), commits, message, r))?;
    // Called by the commit it made, which the buttons read its subject from.
    ctx.record(Kind::Squash, &Entry::moved(made.made, before, ctx.head()?));
    done()
}

fn reset(ctx: &Ctx<'_>, commit: &str, mode: ResetMode, answer: Answers<'_>) -> Res {
    let before = ctx.head()?;
    let label = short(commit);
    let index_before = ctx.run(false, |r| ctx.git().index_tree(ctx.dir(), r))?;
    if mode != ResetMode::Hard {
        let how = if mode == ResetMode::Soft { Reset::Soft } else { Reset::Mixed };
        ctx.run(true, |r| ctx.git().reset(ctx.dir(), how, commit, r))?;
        let mut entry = Entry::moved(label, before, ctx.head()?);
        entry.index_before = index_before;
        entry.index_after = ctx.run(false, |r| ctx.git().index_tree(ctx.dir(), r))?;
        ctx.record(Kind::Reset, &entry);
        return done();
    }
    // What a hard reset writes over: changed files, and what the target has where something
    // git does not know is.
    let status = ctx.status()?;
    let mut files: BTreeSet<String> = BTreeSet::new();
    for c in &status.changed {
        files.insert(c.path.clone());
        files.extend(c.from.clone());
    }
    files.extend(ctx.git().in_the_way(&ctx.o.checkout, commit)?);
    let files: Vec<String> = files.into_iter().collect();
    ctx.refuse_hidden(&files)?;
    if !answer.yes() {
        return Ok(Outcome::Need(OpNeed::ResetHard { files }));
    }
    let kept = ctx.keep(&files)?;
    // Kept before git runs: an app that ends half way leaves the files for Undo.
    let target = Head { branch: before.branch.clone(), oid: Some(commit.to_string()) };
    let ahead = Entry { files_before: kept.0.files.clone(), ..Entry::moved(label.clone(), before.clone(), target) };
    let row = journal::record(ctx.rt, &ctx.o.checkout, Kind::HardReset, &ahead);
    let reset = ctx.run(true, |r| ctx.git().reset(ctx.dir(), Reset::Hard, commit, r));
    // What it did, also when git stopped half way (cancelled): Undo brings the files back.
    let left = (|| -> Result<Entry, GitError> {
        let after = ctx.keep_left(&files)?;
        let mut entry = Entry::moved(label, before, ctx.head()?);
        entry.files_before = kept.0.files;
        entry.files_after = after.0.files;
        entry.index_before = index_before;
        entry.index_after = ctx.rescue(|r| ctx.git().index_tree(ctx.dir(), r))?;
        Ok(entry)
    })();
    match (left, row) {
        (Ok(entry), row) => {
            let did = reset.is_ok() || entry.before != entry.after || entry.files_before != entry.files_after;
            match row {
                Some(row) => journal::settle(ctx.rt, row, did.then_some(&entry)),
                None if did => ctx.record(Kind::HardReset, &entry),
                None => {}
            }
        }
        // What was kept before it ran stays: its files come back over whatever git left.
        (Err(e), _) => tracing::warn!(code = e.code(), "what a hard reset left cannot be read"),
    }
    reset?;
    done()
}

/// What is in progress, or that nothing is.
fn the_state(ctx: &Ctx<'_>) -> Result<InProgress, Fail> {
    in_progress(ctx)?.ok_or_else(|| invalid("nothing is in progress").into())
}

/// A sequence went on: when it is over what it did can be taken back.
fn went_on(ctx: &Ctx<'_>, state: &InProgress, before: Head, end: Ended) -> Res {
    if end.stopped || in_progress(ctx)?.is_some() {
        return noted(Some(OpNote::Stopped));
    }
    let kind = match state {
        InProgress::Merge { .. } => Kind::Merge,
        InProgress::Rebase { .. } => Kind::Rebase,
        InProgress::CherryPick { .. } => Kind::CherryPick,
        InProgress::Revert { .. } => Kind::Revert,
        InProgress::Am { .. } | InProgress::Bisect => {
            ctx.rt.git.end_wait(&ctx.o.checkout.roots);
            return done();
        }
    };
    // A pull that stopped is a merge or a rebase now, and is taken back as the pull.
    let begun =
        ctx.rt.git.end_wait(&ctx.o.checkout.roots).filter(|b| b.kind == kind.as_str() || b.kind == Kind::Pull.as_str());
    let (kind, label, before) = match begun {
        Some(b) if b.kind == Kind::Pull.as_str() => (Kind::Pull, b.label, b.before),
        Some(b) => (kind, b.label, b.before),
        // Begun outside: only a merge has not moved HEAD before its end.
        None if kind == Kind::Merge => (kind, String::new(), before),
        None => return noted(end.autostash_conflict.then_some(OpNote::AutostashConflict)),
    };
    let after = ctx.head()?;
    if after != before {
        ctx.record(kind, &Entry::moved(label, before, after));
    }
    noted(end.autostash_conflict.then_some(OpNote::AutostashConflict))
}

fn proceed(ctx: &Ctx<'_>, answer: Answers<'_>) -> Res {
    let state = the_state(ctx)?;
    let left = ctx.git().unmerged(ctx.dir())?;
    if !left.is_empty() {
        return Err(Fail::Code { code: FailureCode::ConflictsLeft, line: "conflicts are left".into(), files: left });
    }
    if !answer.yes() {
        let mut marked = Vec::new();
        for path in ctx.git().resolved(ctx.dir())? {
            if ctx.git().has_markers(ctx.dir(), &path, false)? {
                marked.push(path);
            }
        }
        if !marked.is_empty() {
            return Ok(Outcome::Need(OpNeed::Markers { files: marked }));
        }
    }
    let before = ctx.head()?;
    aside_back(ctx, || {
        let end = ctx.run(false, |r| ctx.git().proceed(&ctx.o.checkout.roots, &state, r))?;
        went_on(ctx, &state, before, end)
    })
}

fn skip(ctx: &Ctx<'_>) -> Res {
    let state = the_state(ctx)?;
    let before = ctx.head()?;
    aside_back(ctx, || {
        let end = ctx.run(false, |r| ctx.git().skip(&ctx.o.checkout.roots, &state, r))?;
        went_on(ctx, &state, before, end)
    })
}

fn abort(ctx: &Ctx<'_>) -> Res {
    let state = the_state(ctx)?;
    aside_back(ctx, || {
        let end = match state {
            InProgress::Merge { squash: true, .. } => {
                ctx.git().forget_squash(&ctx.o.checkout.roots)?;
                Ended::default()
            }
            _ => ctx.run(false, |r| ctx.git().abort(&ctx.o.checkout.roots, &state, r))?,
        };
        ctx.rt.git.end_wait(&ctx.o.checkout.roots);
        noted(end.autostash_conflict.then_some(OpNote::AutostashConflict))
    })
}

// ---- Conflicts ----

fn conflict_of(ctx: &Ctx<'_>, path: &str) -> Result<Conflict, Fail> {
    ctx.git().conflict(&ctx.o.checkout, path)?.ok_or_else(|| gone_fail(path))
}

/// A side is taken; one that is not there is the file gone.
fn take(ctx: &Ctx<'_>, path: &str, current: bool) -> Result<(), Fail> {
    let c = conflict_of(ctx, path)?;
    let side = if current { &c.current } else { &c.incoming };
    let paths = [path.to_string()];
    if side.exists {
        ctx.run(true, |r| ctx.git().take_side(ctx.dir(), path, current, r))?;
        ctx.run(true, |r| ctx.git().stage(ctx.dir(), &paths, r))?;
    } else {
        ctx.trash(&paths)?;
        ctx.run(true, |r| ctx.git().forget(ctx.dir(), &paths, r))?;
    }
    Ok(())
}

fn resolve(ctx: &Ctx<'_>, path: &str, how: &ResolveHow) -> Res {
    let paths = [path.to_string()];
    ctx.refuse_hidden(&paths)?;
    match how {
        ResolveHow::Text { text, version } => {
            conflict_of(ctx, path)?;
            let root = ctx.view.write_root(&ctx.o.entry)?;
            let meta = ctx.view.ws.read_text(&root, path, None).map_err(crate::workspace::fs_error)?.meta;
            let encoding = SaveEncoding { encoding: meta.encoding, bom: meta.bom };
            match ctx.view.ws.write_text(&root, path, text, &encoding, Some(version), false) {
                Ok(_) => {}
                Err(FsErrorCode::Conflict) => {
                    return Err(CommandError::refused("stale", "the file changed meanwhile").into());
                }
                Err(code) => return Err(crate::workspace::fs_error(code).into()),
            }
            ctx.run(true, |r| ctx.git().stage(ctx.dir(), &paths, r))?;
        }
        ResolveHow::Current => take(ctx, path, true)?,
        ResolveHow::Incoming => take(ctx, path, false)?,
        ResolveHow::Keep => {
            conflict_of(ctx, path)?;
            match at(ctx.dir(), path) {
                At::Nothing => ctx.run(true, |r| ctx.git().forget(ctx.dir(), &paths, r))?,
                _ => ctx.run(true, |r| ctx.git().stage(ctx.dir(), &paths, r))?,
            }
        }
        ResolveHow::Delete => {
            conflict_of(ctx, path)?;
            ctx.trash(&paths)?;
            ctx.run(true, |r| ctx.git().forget(ctx.dir(), &paths, r))?;
        }
    }
    done()
}

/// Every one of `paths` is a file git holds in conflict, or, with `resolved`, held in one before it
/// was staged: never a folder, which would take every file in it along.
fn in_conflict(ctx: &Ctx<'_>, paths: &[String], resolved: bool) -> Result<(), Fail> {
    ctx.refuse_hidden(paths)?;
    let mut known: HashSet<String> = ctx.git().unmerged(ctx.dir())?.into_iter().collect();
    if resolved {
        known.extend(ctx.git().resolved(ctx.dir())?);
    }
    match paths.iter().find(|p| !known.contains(p.as_str())) {
        Some(_) => Err(invalid("not a file in conflict").into()),
        None => Ok(()),
    }
}

fn mark_resolved(ctx: &Ctx<'_>, paths: &[String], answer: Answers<'_>) -> Res {
    in_conflict(ctx, paths, false)?;
    if !answer.yes() {
        let mut marked = Vec::new();
        for p in paths {
            if ctx.git().has_markers(ctx.dir(), p, true)? {
                marked.push(p.clone());
            }
        }
        if !marked.is_empty() {
            return Ok(Outcome::Need(OpNeed::Markers { files: marked }));
        }
    }
    let (there, gone): (Vec<String>, Vec<String>) =
        paths.iter().cloned().partition(|p| at(ctx.dir(), p) != At::Nothing);
    if !there.is_empty() {
        ctx.run(true, |r| ctx.git().stage(ctx.dir(), &there, r))?;
    }
    if !gone.is_empty() {
        ctx.run(true, |r| ctx.git().forget(ctx.dir(), &gone, r))?;
    }
    done()
}

// ---- The stash ----

fn stash_push(ctx: &Ctx<'_>, message: Option<&str>, paths: Option<&[String]>, staged: bool) -> Res {
    let (named, kept) = match paths {
        Some(paths) => {
            ctx.refuse_hidden(paths)?;
            (Some(plain_paths(paths)), Vec::new())
        }
        // Everything (or all that is staged), but what Monolith never touches: then every other
        // file by its name.
        None => stash_paths(ctx, staged)?,
    };
    if named.as_ref().is_some_and(Vec::is_empty) {
        return noted(kept_out(kept));
    }
    let before = ctx.head()?;
    let new = NewStash { message, paths: named.as_deref(), staged };
    let Some(oid) = ctx.run(true, |r| ctx.git().stash_push(ctx.dir(), &new, r))? else { return noted(kept_out(kept)) };
    let label = ctx.git().stash_of(&ctx.o.checkout.roots, &oid)?.message;
    let mut entry = Entry::moved(label, before.clone(), before);
    entry.stash = Some(oid);
    entry.message = message.map(str::to_string);
    entry.stashed = named;
    entry.staged = staged;
    ctx.record(Kind::StashPush, &entry);
    noted(kept_out(kept))
}

fn stash_apply(ctx: &Ctx<'_>, oid: &str, drop: bool, answer: Answers<'_>) -> Res {
    let roots = &ctx.o.checkout.roots;
    let found = ctx.git().stash_of(roots, oid)?;
    let hidden = ctx.hidden();
    let paths: Vec<String> =
        ctx.git().stash_files(ctx.dir(), oid)?.all().into_iter().filter(|p| !hidden.touched(p)).collect();
    carried(ctx, answer, &found.message, || {
        let head = ctx.head()?;
        let before = ctx.keep(&paths)?;
        let conflicts = ctx.run(true, |r| ctx.git().stash_apply(roots, oid, drop, r))?;
        let after = ctx.keep(&paths)?;
        let mut entry = Entry::files(found.message.clone(), head, before, after);
        entry.stash = Some(oid.to_string());
        entry.title = Some(found.title.clone());
        ctx.record(if drop { Kind::StashPop } else { Kind::StashApply }, &entry);
        noted(conflicts.then_some(OpNote::Stopped))
    })
}

fn stash_drop(ctx: &Ctx<'_>, oid: &str) -> Res {
    let found = ctx.git().stash_of(&ctx.o.checkout.roots, oid)?;
    let title = ctx.run(false, |r| ctx.git().stash_drop(&ctx.o.checkout.roots, oid, r))?;
    let head = ctx.head()?;
    let mut entry = Entry::moved(found.message, head.clone(), head);
    entry.stash = Some(oid.to_string());
    entry.title = Some(title);
    ctx.record(Kind::StashDrop, &entry);
    done()
}

fn stash_rename(ctx: &Ctx<'_>, oid: &str, message: &str) -> Res {
    let found = ctx.git().stash_of(&ctx.o.checkout.roots, oid)?;
    let new = title(message, found.branch.as_deref());
    let old = ctx.run(false, |r| ctx.git().stash_rename(&ctx.o.checkout.roots, oid, &new, r))?;
    let head = ctx.head()?;
    let mut entry = Entry::moved(message, head.clone(), head);
    entry.stash = Some(oid.to_string());
    entry.title = Some(old);
    entry.message = Some(new);
    ctx.record(Kind::StashRename, &entry);
    done()
}

fn stash_branch(ctx: &Ctx<'_>, oid: &str, name: &str) -> Res {
    let conflicts = ctx.run(true, |r| ctx.git().stash_branch(&ctx.o.checkout.roots, oid, name, r))?;
    noted(conflicts.then_some(OpNote::Stopped))
}

// ---- Worktrees ----

fn worktree(ctx: &Ctx<'_>, op: &GitOp) -> Res {
    let (git, c) = (ctx.git(), &ctx.o.checkout);
    match op {
        GitOp::WorktreeLock { path } => ctx.run(false, |r| git.worktree_lock(c, Path::new(path), r))?,
        GitOp::WorktreeUnlock { path } => ctx.run(false, |r| git.worktree_unlock(c, Path::new(path), r))?,
        GitOp::WorktreeForget { path } => {
            ctx.run(false, |r| git.worktree_forget(c, Path::new(path), r))?;
            for row in ctx.o.entry.projects().iter().flat_map(|p| super::registry::worktree_rows(ctx.rt, p)) {
                if monolith_git::same_path(&row.path, Path::new(path)) {
                    ctx.rt
                        .db()?
                        .set_worktree_removed(&row.id, monolith_adapter_claude::session::now())
                        .map_err(CommandError::from)?;
                    crate::worktree_setup::forget_worktree(&ctx.rt.store, &row.id);
                }
            }
        }
        _ => return Err(invalid("not a worktree operation").into()),
    }
    done()
}

// ---- Locks and limits ----

fn remove_lock(ctx: &Ctx<'_>) -> Res {
    let git_dir = &ctx.o.checkout.roots.git_dir;
    let Some(age) = monolith_git::locks::index_lock_age(git_dir) else { return done() };
    let lock = git_dir.join("index.lock");
    let line = "another git process holds the index".to_string();
    if age < LOCK_LEFT_AFTER || std::fs::remove_file(lock).is_err() {
        return Err(Fail::Code { code: FailureCode::IndexLocked, files: Vec::new(), line });
    }
    tracing::info!(op = "removeLock", "git operation");
    done()
}

fn allow_long_paths(ctx: &Ctx<'_>) -> Res {
    set_options(ctx.rt, &ctx.o.checkout.roots, |o| o.long_paths = true);
    ctx.rt.git.reload_rules(ctx.rt);
    debug_assert!(options(ctx.rt, &ctx.o.checkout.roots).long_paths);
    done()
}

// ---- Undo and Redo ----

fn off(why: &str) -> Fail {
    CommandError::refused("stale", why.to_string()).into()
}

/// Git's refusal to write over files somebody changed: those files.
fn overwritten(e: &GitError) -> Option<Vec<String>> {
    let GitError::Failed { stderr, .. } = e else { return None };
    match classify(&Ran { stdout: "", stderr, hooks: &[], lock_age: None }) {
        Verdict::Overwritten { mut files, untracked } => {
            files.extend(untracked);
            Some(files)
        }
        Verdict::Failed(_) => None,
    }
}

fn in_the_way_of_redo(files: Vec<String>) -> Fail {
    let line = format!("{} changed since; the reset would write over it", files.first().cloned().unwrap_or_default());
    Fail::Code { code: FailureCode::Failed, files, line }
}

fn undo_redo(ctx: &Ctx<'_>, way: Way, answer: Answers<'_>) -> Res {
    let (rt, git, c) = (ctx.rt, ctx.git(), &ctx.o.checkout);
    if let Some(state) = in_progress(ctx)? {
        return Err(unfinished(&state).into());
    }
    let head = ctx.head()?;
    let cand: Option<Candidate> = match way {
        Way::Undo => journal::undo_candidate(rt, git, c, &head)?,
        Way::Redo => journal::redo_candidate(rt, git, c, &head),
    };
    let Some(mut cand) = cand else {
        return Err(off(if way == Way::Undo { "nothing to undo" } else { "nothing to redo" }));
    };
    let pushed = match head.oid.as_deref() {
        Some(oid) if way == Way::Undo => {
            let header = git.status_read(ctx.dir(), true)?.header;
            if header.tracked { header.ahead == 0 } else { git.pushed_within(ctx.dir(), oid, super::PUSHED_LIMIT)? }
        }
        _ => false,
    };
    if let Some(why) = journal::blocked(git, c, &cand, way, pushed, true)? {
        return Err(off(match why {
            super::views::UndoOff::Pushed => "this commit is already pushed",
            super::views::UndoOff::Unfinished => "something is unfinished",
            super::views::UndoOff::Changed => "the files changed since",
            super::views::UndoOff::Nothing => "nothing to undo",
        }));
    }
    // A stash of everything is pushed again without what Monolith never touches.
    let mut kept = Vec::new();
    if (cand.kind, way) == (Kind::StashPush, Way::Redo) && cand.entry.stashed.is_none() {
        let (named, out) = stash_paths(ctx, cand.entry.staged)?;
        if named.as_ref().is_some_and(Vec::is_empty) {
            return Err(off("there is nothing to put aside"));
        }
        (cand.entry.stashed, kept) = (named, out);
    }
    // Redo of a hard reset writes over what the reset kept, and nothing else: whatever else is in
    // its way stays, and the redo does not go.
    let again_hard = (cand.kind, way) == (Kind::HardReset, Way::Redo);
    let label = format!("{} {}", if way == Way::Undo { "undo" } else { "redo" }, cand.kind.as_str());
    let carry = if again_hard { Answers::default() } else { answer };
    carried(ctx, carry, &label, || {
        let runner = |f: &mut dyn FnMut(&monolith_git::WriteRun<'_>) -> Result<(), GitError>| ctx.run(true, f);
        let rescue = |f: &mut dyn FnMut(&monolith_git::WriteRun<'_>) -> Result<(), GitError>| ctx.rescue(f);
        let stepped = journal::step(&ctx.writer(), &cand, way, &runner, &rescue);
        let changed = match stepped {
            Ok(Stepped::Done(changed)) => changed,
            Ok(Stepped::InTheWay(paths)) if again_hard => return Err(in_the_way_of_redo(paths)),
            Ok(Stepped::InTheWay(paths)) => return in_the_way(ctx, answer, paths),
            Err(journal::StepError::Moved) => return Err(off("HEAD moved meanwhile")),
            Err(journal::StepError::Conflicts) => {
                journal::stepped(rt, c, &cand, way, None);
                return noted(Some(OpNote::Stopped));
            }
            Err(journal::StepError::Git(e)) => match overwritten(&e) {
                Some(files) if again_hard => return Err(in_the_way_of_redo(files)),
                _ => return Err(Fail::Git(e)),
            },
            Err(journal::StepError::Command(e)) => return Err(Fail::Command(e)),
        };
        journal::stepped(rt, c, &cand, way, changed.as_deref());
        // The message of a commit taken back goes into the draft.
        let undone = cand.entry.after.oid.as_deref().filter(|_| way == Way::Undo && cand.kind == Kind::Commit);
        let draft = match undone {
            Some(oid) => git.message_of(ctx.dir(), oid)?,
            None => None,
        };
        noted(draft.map(|message| OpNote::Draft { message }).or(kept_out(kept)))
    })
}

// ---- All of them ----

/// What the programs of a repository are asked about for an operation; `None` where it starts
/// none of them.
pub fn act_of(op: &GitOp) -> Option<Act> {
    Some(match op {
        GitOp::Stage { .. }
        | GitOp::StageAll
        | GitOp::Unstage { .. }
        | GitOp::UnstageAll
        | GitOp::StageLines { .. }
        | GitOp::UnstageLines { .. } => Act::Index,
        GitOp::Discard { .. }
        | GitOp::DiscardAll
        | GitOp::RestoreFrom { .. }
        | GitOp::Resolve { .. }
        | GitOp::ResolveReset { .. }
        | GitOp::ResolveAll { .. }
        | GitOp::MarkResolved { .. } => Act::Files,
        GitOp::Commit { .. } => Act::Commit,
        GitOp::Switch { to: SwitchTarget::Pr { .. } } => Act::PullRequest,
        GitOp::BranchCreate { switch: false, .. } => Act::Refs,
        GitOp::Switch { .. }
        | GitOp::BranchCreate { .. }
        | GitOp::BranchForward { .. }
        | GitOp::Reset { .. }
        | GitOp::StashPush { .. }
        | GitOp::StashPop { .. }
        | GitOp::StashApply { .. }
        | GitOp::StashBranch { .. }
        | GitOp::Undo
        | GitOp::Redo => Act::Move,
        GitOp::Merge { .. }
        | GitOp::Rebase { .. }
        | GitOp::CherryPick { .. }
        | GitOp::Revert { .. }
        | GitOp::CherryPickMany { .. }
        | GitOp::RevertMany { .. }
        | GitOp::Proceed
        | GitOp::Skip
        | GitOp::Abort => Act::Sequence,
        GitOp::Squash { .. } => Act::Rewrite,
        GitOp::TagCreate { message: Some(_), .. } => Act::Tag,
        GitOp::BranchRename { .. }
        | GitOp::BranchDelete { .. }
        | GitOp::BranchUpstream { .. }
        | GitOp::TagCreate { .. }
        | GitOp::TagDelete { .. }
        | GitOp::RemoteAdd { .. }
        | GitOp::RemoteAddress { .. }
        | GitOp::RemoteRename { .. }
        | GitOp::RemoteRemove { .. }
        | GitOp::StashDrop { .. }
        | GitOp::StashRename { .. } => Act::Refs,
        GitOp::DiscardLines { .. }
        | GitOp::Ignore { .. }
        | GitOp::WorktreeLock { .. }
        | GitOp::WorktreeUnlock { .. }
        | GitOp::WorktreeForget { .. }
        | GitOp::WorktreeRemove { .. }
        | GitOp::RemoveLock
        | GitOp::AllowLongPaths => return None,
        // A branch that is not checked out moves as a fetch moves it.
        GitOp::Fetch { .. } | GitOp::Prune { .. } | GitOp::BranchPull { .. } => Act::Fetch,
        GitOp::Pull => Act::Pull,
        GitOp::Push
        | GitOp::RemoteCreate { .. }
        | GitOp::ForcePush
        | GitOp::BranchPush { .. }
        | GitOp::RemoteBranchDelete { .. }
        | GitOp::TagPush { .. }
        | GitOp::RemoteTagDelete { .. } => Act::Push,
        GitOp::SubmoduleUpdate { .. } => Act::Submodules,
        GitOp::Download { .. } => Act::Fetch,
    })
}

/// It may run hooks that make commits (`--no-verify` aside).
pub fn skips_hooks(op: &GitOp) -> bool {
    matches!(op, GitOp::Commit { skip_hooks: true, .. })
}

/// Runs a local operation.
pub fn run(ctx: &Ctx<'_>, op: &GitOp, answer: Answers<'_>) -> Res {
    match op {
        GitOp::Stage { paths } => stage_paths(ctx, paths),
        GitOp::StageAll => stage_all(ctx),
        GitOp::Unstage { paths } => {
            ctx.run(true, |r| ctx.git().unstage(ctx.dir(), paths, r))?;
            done()
        }
        GitOp::UnstageAll => unstage_all(ctx),
        GitOp::StageLines { .. } | GitOp::UnstageLines { .. } | GitOp::DiscardLines { .. } => lines(ctx, op),
        GitOp::Discard { files } => discard(ctx, files, answer),
        GitOp::DiscardAll => discard_all(ctx, answer),
        GitOp::Ignore { what } => ignore(ctx, what),
        GitOp::RestoreFrom { commit, path } => restore_from(ctx, commit, path),
        GitOp::Commit { message, amend, skip_hooks } => commit(ctx, message, *amend, *skip_hooks),
        GitOp::Switch { to: SwitchTarget::Pr { .. } } => super::net::run(ctx, op, answer),
        GitOp::Switch { to } => switch(ctx, to, answer),
        GitOp::BranchCreate { name, start, switch } => branch_create(ctx, name, start.as_deref(), *switch, answer),
        GitOp::BranchRename { from, to } => branch_rename(ctx, from, to),
        GitOp::BranchDelete { name } => branch_delete(ctx, name, answer),
        GitOp::BranchForward { name } => branch_forward(ctx, name, answer),
        GitOp::BranchUpstream { name, upstream } => {
            let to = upstream.as_ref().map(|u| (u.remote.as_str(), u.branch.as_str()));
            ctx.run(false, |r| ctx.git().set_upstream(ctx.dir(), name, to, r))?;
            done()
        }
        GitOp::TagCreate { name, commit, message } => tag_create(ctx, name, commit, message.as_deref()),
        GitOp::TagDelete { name } => tag_delete(ctx, name),
        GitOp::RemoteAdd { name, address } => {
            ctx.run(false, |r| ctx.git().remote_add(ctx.dir(), name, address, r))?;
            done()
        }
        GitOp::RemoteAddress { name, address } => {
            ctx.run(false, |r| ctx.git().remote_address(ctx.dir(), name, address, r))?;
            done()
        }
        GitOp::RemoteRename { from, to } => {
            ctx.run(false, |r| ctx.git().remote_rename(ctx.dir(), from, to, r))?;
            done()
        }
        GitOp::RemoteRemove { name } => {
            ctx.run(false, |r| ctx.git().remote_remove(ctx.dir(), name, r))?;
            done()
        }
        GitOp::Merge { name } => merge(ctx, name, answer),
        GitOp::Rebase { onto } => rebase(ctx, onto, answer),
        GitOp::CherryPick { commit, onto } => cherry_pick(ctx, commit, onto.as_deref(), answer),
        GitOp::Revert { commit } => revert(ctx, commit, answer),
        GitOp::CherryPickMany { commits } => cherry_pick_many(ctx, commits, answer),
        GitOp::RevertMany { commits } => revert_many(ctx, commits, answer),
        GitOp::Squash { commits, message } => squash(ctx, commits, message),
        GitOp::Reset { commit, mode } => reset(ctx, commit, *mode, answer),
        GitOp::Proceed => proceed(ctx, answer),
        GitOp::Skip => skip(ctx),
        GitOp::Abort => abort(ctx),
        GitOp::Resolve { path, how } => resolve(ctx, path, how),
        GitOp::ResolveReset { path } => {
            in_conflict(ctx, std::slice::from_ref(path), true)?;
            ctx.run(true, |r| ctx.git().conflict_again(ctx.dir(), path, r))?;
            done()
        }
        GitOp::ResolveAll { how, paths } => {
            ctx.refuse_hidden(paths)?;
            for path in paths {
                take(ctx, path, *how == ResolveSide::Current)?;
            }
            done()
        }
        GitOp::MarkResolved { paths } => mark_resolved(ctx, paths, answer),
        GitOp::StashPush { message, paths, staged } => stash_push(ctx, message.as_deref(), paths.as_deref(), *staged),
        GitOp::StashPop { oid } => stash_apply(ctx, oid, true, answer),
        GitOp::StashApply { oid } => stash_apply(ctx, oid, false, answer),
        GitOp::StashDrop { oid } => stash_drop(ctx, oid),
        GitOp::StashRename { oid, message } => stash_rename(ctx, oid, message),
        GitOp::StashBranch { oid, name } => stash_branch(ctx, oid, name),
        GitOp::WorktreeLock { .. } | GitOp::WorktreeUnlock { .. } | GitOp::WorktreeForget { .. } => worktree(ctx, op),
        GitOp::RemoveLock => remove_lock(ctx),
        GitOp::AllowLongPaths => allow_long_paths(ctx),
        GitOp::Undo => undo_redo(ctx, Way::Undo, answer),
        GitOp::Redo => undo_redo(ctx, Way::Redo, answer),
        GitOp::Fetch { .. }
        | GitOp::Prune { .. }
        | GitOp::Pull
        | GitOp::Push
        | GitOp::RemoteCreate { .. }
        | GitOp::ForcePush
        | GitOp::BranchPush { .. }
        | GitOp::BranchPull { .. }
        | GitOp::RemoteBranchDelete { .. }
        | GitOp::TagPush { .. }
        | GitOp::RemoteTagDelete { .. }
        | GitOp::SubmoduleUpdate { .. }
        | GitOp::Download { .. } => super::net::run(ctx, op, answer),
        // The removal takes its classes itself (`ops::worktree_remove`).
        GitOp::WorktreeRemove { .. } => Err(invalid("a worktree is removed after its checks").into()),
    }
}
