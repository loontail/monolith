//! The operations that change a repository on this computer (docs/design/redesign/git.md 6.4), on
//! the user's click. Each is one or a few git commands; what can be taken back is recorded for Undo
//! ([`journal`]). A question (`need`) comes back before anything changed.

use std::collections::BTreeSet;
use std::path::Path;

use monolith_core::workspace::{FileVersion, FsErrorCode, SaveEncoding};
use monolith_git::commit::NewCommit;
use monolith_git::conflicts::Conflict;
use monolith_git::diff::Source;
use monolith_git::errors::FailureCode;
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
    /// What a host's interface said, in a code the strip and the Publish dialog know.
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
        let op = Op { name: self.name, repo: self.repo, roots: &self.o.checkout.roots, own_locks };
        self.rt.git.step(self.git(), &op, self.running, self.identity, Some(self.listener), f)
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
        let snapshot = self.run(false, |r| self.git().keep_files(&self.o.checkout, paths, r))?;
        let tracked: Vec<String> = paths.iter().filter(|p| !p.ends_with('/')).cloned().collect();
        Ok((snapshot, self.git().index_entries(self.dir(), &tracked)?))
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

    /// Files Monolith never touches among `paths`: refused.
    pub(super) fn refuse_hidden(&self, paths: &[String]) -> Result<(), CommandError> {
        let hidden = self.hidden();
        if let Some(p) = paths.iter().find(|p| hidden.on_disk(p.trim_end_matches('/'))) {
            if super::protected(p) {
                return Err(CommandError::refused("protected", "this file holds an AI sign-in and stays out"));
            }
            return Err(CommandError::refused("denied", "this file is in a place Monolith does not open"));
        }
        Ok(())
    }
}

// ---- The changes of a checkout ----

/// What `stage all`, `discard all` and a stash of everything take: every change but conflicts and
/// the repositories inside, and what is kept out.
struct Changes {
    /// Path, the old one of a rename, staged, untracked.
    files: Vec<(String, Option<String>, bool, bool)>,
    kept_out: Vec<String>,
}

fn changes(ctx: &Ctx<'_>) -> Result<Changes, GitError> {
    let status = ctx.status()?;
    let (hidden, inner) = (ctx.hidden(), ctx.o.entry.inner());
    let inside = |p: &str| inner.iter().any(|i| i.eq_ignore_ascii_case(p.trim_end_matches('/')));
    let mut out = Changes { files: Vec::new(), kept_out: Vec::new() };
    let mut take = |path: &str, from: Option<&String>, staged: bool, untracked: bool| {
        if hidden.on_disk(path) || from.is_some_and(|f| hidden.named(f)) {
            out.kept_out.push(path.to_string());
        } else {
            out.files.push((path.to_string(), from.cloned(), staged, untracked));
        }
    };
    for c in &status.changed {
        if ConflictKind::parse(&c.code).is_some() {
            continue;
        }
        let staged = !c.code.starts_with('.');
        take(&c.path, c.from.as_ref(), staged, false);
    }
    for p in status.untracked.iter().filter(|p| !inside(p)) {
        take(p, None, false, true);
    }
    out.kept_out.sort();
    out.kept_out.dedup();
    Ok(out)
}

fn kept_out(files: Vec<String>) -> Option<OpNote> {
    (!files.is_empty()).then_some(OpNote::KeptOut { files })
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
/// a folder is staged as gone.
fn staging(ctx: &Ctx<'_>, paths: &[String]) -> Result<Staging, Fail> {
    let Staging { mut files, mut gone, mut kept } = Staging::default();
    let hidden = ctx.hidden();
    let mut status: Option<Status> = None;
    for p in paths {
        let path = p.trim_end_matches('/');
        let full = ctx.dir().join(native_path(path));
        let folder = std::fs::symlink_metadata(&full).is_ok_and(|m| m.is_dir()) && !discover::has_git(&full);
        if !folder || kind_of(&full).is_ok_and(|k| k == EntryKind::DirLink) {
            files.push(path.to_string());
            continue;
        }
        let status = match &mut status {
            Some(s) => s,
            None => status.insert(ctx.status()?),
        };
        let tracked = status.changed.iter().find(|c| c.path == path);
        if tracked.is_some_and(|c| c.code.ends_with(['D', 'T'])) {
            gone.push(path.to_string());
        } else if status.untracked.iter().any(|u| u.trim_end_matches('/') == path || u.starts_with(&format!("{path}/")))
        {
            for inner in ctx.git().untracked_in(ctx.dir(), path)? {
                if hidden.on_disk(&inner) { kept.push(inner) } else { files.push(inner) }
            }
        } else {
            return Err(invalid("not a file of the repository").into());
        }
    }
    Ok(Staging { files, gone, kept })
}

fn stage_paths(ctx: &Ctx<'_>, paths: &[String]) -> Res {
    ctx.refuse_hidden(paths)?;
    let Staging { files, gone, kept } = staging(ctx, paths)?;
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
    let unstaged: Vec<String> = {
        let status = ctx.status()?;
        let work_side = |p: &str| status.changed.iter().any(|c| c.path == p && !c.code.ends_with('.'));
        all.files.iter().filter(|(p, _, _, u)| *u || work_side(p)).map(|(p, ..)| p.clone()).collect()
    };
    if unstaged.is_empty() {
        return noted(kept_out(all.kept_out));
    }
    let Staging { files, gone, mut kept } = staging(ctx, &unstaged)?;
    if !gone.is_empty() {
        ctx.run(true, |r| ctx.git().stage_removed(ctx.dir(), &gone, r))?;
    }
    if !files.is_empty() {
        ctx.run(true, |r| ctx.git().stage(ctx.dir(), &files, r))?;
    }
    kept.extend(all.kept_out);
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

fn discard(ctx: &Ctx<'_>, files: &[DiscardFile], answer: Option<&OpAnswer>) -> Res {
    if files.iter().any(|f| f.group == ChangeGroup::Conflict) {
        return Err(invalid("a file in conflict is resolved, not discarded").into());
    }
    let mut paths: Vec<String> = Vec::new();
    for f in files {
        paths.push(f.path.clone());
        paths.extend(f.from.clone());
    }
    paths.dedup();
    ctx.refuse_hidden(&paths)?;
    if !matches!(answer, Some(OpAnswer::Yes)) {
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
    let born = head.oid.is_some();
    let before = ctx.keep(&paths)?;
    let in_head = |p: &str| -> Result<bool, GitError> {
        Ok(born && ctx.git().commit_of(ctx.dir(), "HEAD")?.is_some() && ctx.git().in_tree(ctx.dir(), "HEAD", p)?)
    };
    let (mut work, mut both, mut forget, mut trash) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for f in files {
        if f.untracked {
            trash.push(f.path.clone());
        } else if f.group == ChangeGroup::Unstaged {
            work.push(f.path.clone());
        } else {
            for p in std::iter::once(&f.path).chain(&f.from) {
                if in_head(p)? {
                    both.push(p.clone());
                } else {
                    forget.push(p.clone());
                    trash.push(p.clone());
                }
            }
        }
    }
    if !work.is_empty() {
        ctx.run(true, |r| ctx.git().restore_files(ctx.dir(), &work, r))?;
    }
    if !both.is_empty() {
        ctx.run(true, |r| ctx.git().restore_both(ctx.dir(), &both, r))?;
    }
    if !forget.is_empty() {
        ctx.run(true, |r| ctx.git().forget(ctx.dir(), &forget, r))?;
    }
    ctx.trash(&trash)?;
    let after = ctx.keep(&paths)?;
    let label = paths.first().cloned().unwrap_or_default();
    ctx.record(Kind::Discard, &Entry::files(label, head, before, after));
    done()
}

fn discard_all(ctx: &Ctx<'_>, answer: Option<&OpAnswer>) -> Res {
    let all = changes(ctx)?;
    let files: Vec<DiscardFile> = all
        .files
        .into_iter()
        .map(|(path, from, staged, untracked)| DiscardFile {
            path,
            from,
            group: if staged { ChangeGroup::Staged } else { ChangeGroup::Unstaged },
            untracked,
        })
        .collect();
    if files.is_empty() {
        return noted(kept_out(all.kept_out));
    }
    match discard(ctx, &files, answer)? {
        Outcome::Done { .. } => noted(kept_out(all.kept_out)),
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
    ctx.run(false, |r| ctx.git().commit(ctx.dir(), &new, r))?;
    let after = ctx.head()?;
    let concluded = matches!(state, Some(InProgress::Merge { squash: false, .. }));
    let kind = match () {
        _ if amend => Kind::Amend,
        _ if concluded => Kind::Merge,
        _ => Kind::Commit,
    };
    // A merge this app began is called by what it merged; any other by its commit.
    let begun = ctx.rt.git.end_wait(&ctx.o.checkout.roots).filter(|_| concluded);
    let (label, before) = begun.map_or((String::new(), before), |b| (b.label, b.before));
    ctx.record(kind, &Entry::moved(label, before, after));
    done()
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
/// after it, whatever it did.
pub(super) fn carried(ctx: &Ctx<'_>, answer: Option<&OpAnswer>, label: &str, f: impl FnOnce() -> Res) -> Res {
    let (carry, keep) = match answer {
        Some(OpAnswer::Carry) => (true, false),
        Some(OpAnswer::Stash) => (false, true),
        _ => return f(),
    };
    let message = format!("Before {label}");
    let before = ctx.head()?;
    let new = NewStash { message: Some(&message), paths: None, staged: false };
    let stash = ctx.run(true, |r| ctx.git().stash_push(ctx.dir(), &new, r))?;
    if keep && let Some(oid) = &stash {
        let entry = Entry {
            stash: Some(oid.clone()),
            message: Some(message.clone()),
            ..Entry::moved(&message, before.clone(), before)
        };
        ctx.record(Kind::StashPush, &entry);
    }
    let out = f();
    let Some(oid) = stash.filter(|_| carry) else { return out };
    let conflicts = ctx.rescue(|r| ctx.git().stash_apply(&ctx.o.checkout.roots, &oid, true, r));
    let note = match conflicts {
        Ok(false) => None,
        Ok(true) => Some(OpNote::CarryConflict),
        Err(e) => {
            tracing::warn!(code = e.code(), "changes that were carried along did not come back");
            Some(OpNote::CarryConflict)
        }
    };
    match out {
        Ok(Outcome::Done { note: own }) => Ok(Outcome::Done { note: note.or(own) }),
        other => other,
    }
}

pub(super) fn switch(ctx: &Ctx<'_>, to: &SwitchTarget, answer: Option<&OpAnswer>) -> Res {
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
            SwitchTarget::Remote { remote, name } => git.switch_tracking(dir, remote, name, r).map(drop),
            SwitchTarget::Commit { id } => git.switch_detached(dir, id, r),
            SwitchTarget::Tag { .. } => git.switch_detached(dir, tag.as_deref().unwrap_or_default(), r),
            SwitchTarget::Pr { .. } => Err(GitError::Invalid("a pull request is fetched first".into())),
        })?;
        let after = ctx.head()?;
        if after != before {
            ctx.record(Kind::Switch, &Entry::moved(label.clone(), before.clone(), after));
        }
        done()
    })
}

fn branch_create(ctx: &Ctx<'_>, name: &str, start: Option<&str>, answer: Option<&OpAnswer>) -> Res {
    let before = ctx.head()?;
    let start = match start {
        Some(oid) => oid.to_string(),
        None => before.oid.clone().ok_or_else(|| CommandError::refused("noCommits", "there is no commit yet"))?,
    };
    let full = format!("refs/heads/{name}");
    carried(ctx, answer, name, || {
        ctx.run(true, |r| ctx.git().switch_new(ctx.dir(), name, &start, r))?;
        let mut entry = Entry::moved(name, before.clone(), ctx.head()?);
        entry.refs = vec![RefMove { name: full.clone(), before: None, after: Some(start.clone()) }];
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

fn branch_delete(ctx: &Ctx<'_>, name: &str, answer: Option<&OpAnswer>) -> Res {
    let full = format!("refs/heads/{name}");
    let oid = ctx.git().ref_oid(ctx.dir(), &full)?.ok_or_else(|| gone_fail(name))?;
    if !matches!(answer, Some(OpAnswer::Yes)) {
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

fn branch_forward(ctx: &Ctx<'_>, name: &str, answer: Option<&OpAnswer>) -> Res {
    let Some((at, to)) = ctx.git().forward_of(ctx.dir(), name)? else { return done() };
    let before = ctx.head()?;
    if before.branch.as_deref() == Some(name) {
        return carried(ctx, answer, name, || {
            let blocked = ctx.run(true, |r| ctx.git().keep_move(&ctx.o.checkout, &to, r))?;
            if !blocked.is_empty() {
                return Ok(Outcome::Need(OpNeed::Overwritten { files: Vec::new(), untracked: blocked }));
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

fn merge(ctx: &Ctx<'_>, name: &str, answer: Option<&OpAnswer>) -> Res {
    let full = ctx.git().full_ref(ctx.dir(), name)?.ok_or_else(|| gone_fail(name))?;
    let before = ctx.head()?;
    carried(ctx, answer, name, || {
        let end = ctx.run(false, |r| ctx.git().merge(&ctx.o.checkout.roots, &full, r))?;
        ended(ctx, Kind::Merge, name, before.clone(), end)
    })
}

fn rebase(ctx: &Ctx<'_>, onto: &str) -> Res {
    let full = ctx.git().full_ref(ctx.dir(), onto)?.ok_or_else(|| gone_fail(onto))?;
    let before = ctx.head()?;
    let end = ctx.run(false, |r| ctx.git().rebase(&ctx.o.checkout.roots, &full, r))?;
    ended(ctx, Kind::Rebase, onto, before, end)
}

/// The parents of a merge, when `commit` is one and the user did not say which one stays.
fn parents_of(ctx: &Ctx<'_>, commit: &str, answer: Option<&OpAnswer>) -> Result<Result<Option<u32>, OpNeed>, Fail> {
    if let Some(OpAnswer::Mainline { parent }) = answer {
        return Ok(Ok(Some(*parent)));
    }
    let mut parents = Vec::new();
    while let Some(id) = ctx.git().parent(ctx.dir(), commit, u32::try_from(parents.len() + 1).unwrap_or(u32::MAX))? {
        let subject = ctx.git().subject(ctx.dir(), &id)?.unwrap_or_default();
        parents.push(ParentRef { id, subject });
    }
    Ok(if parents.len() > 1 { Err(OpNeed::MergeParent { parents }) } else { Ok(None) })
}

fn cherry_pick(ctx: &Ctx<'_>, commit: &str, onto: Option<&str>, answer: Option<&OpAnswer>) -> Res {
    let mainline = match parents_of(ctx, commit, answer)? {
        Ok(m) => m,
        Err(need) => return Ok(Outcome::Need(need)),
    };
    let label = ctx.git().subject(ctx.dir(), commit)?.ok_or_else(|| gone_fail(&short(commit)))?;
    let carry = answer.filter(|a| matches!(a, OpAnswer::Carry | OpAnswer::Stash));
    carried(ctx, carry, &label, || {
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

fn revert(ctx: &Ctx<'_>, commit: &str, answer: Option<&OpAnswer>) -> Res {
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
    let carry = answer.filter(|a| matches!(a, OpAnswer::Carry | OpAnswer::Stash));
    carried(ctx, carry, &label, || {
        let end = ctx.run(false, |r| ctx.git().revert(&ctx.o.checkout.roots, commit, mainline, r))?;
        ended(ctx, Kind::Revert, &label, before.clone(), end)
    })
}

fn reset(ctx: &Ctx<'_>, commit: &str, mode: ResetMode, answer: Option<&OpAnswer>) -> Res {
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
    if !matches!(answer, Some(OpAnswer::Yes)) {
        return Ok(Outcome::Need(OpNeed::ResetHard { files }));
    }
    let kept = ctx.keep(&files)?;
    ctx.run(true, |r| ctx.git().reset(ctx.dir(), Reset::Hard, commit, r))?;
    let after = ctx.keep(&files)?;
    let mut entry = Entry::moved(label, before, ctx.head()?);
    entry.files_before = kept.0.files;
    entry.files_after = after.0.files;
    entry.index_before = index_before;
    entry.index_after = ctx.run(false, |r| ctx.git().index_tree(ctx.dir(), r))?;
    ctx.record(Kind::HardReset, &entry);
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
    let begun = ctx.rt.git.end_wait(&ctx.o.checkout.roots).filter(|b| b.kind == kind.as_str());
    let (label, before) = match begun {
        Some(b) => (b.label, b.before),
        // Begun outside: only a merge has not moved HEAD before its end.
        None if kind == Kind::Merge => (String::new(), before),
        None => return noted(end.autostash_conflict.then_some(OpNote::AutostashConflict)),
    };
    let after = ctx.head()?;
    if after != before {
        ctx.record(kind, &Entry::moved(label, before, after));
    }
    noted(end.autostash_conflict.then_some(OpNote::AutostashConflict))
}

fn proceed(ctx: &Ctx<'_>, answer: Option<&OpAnswer>) -> Res {
    let state = the_state(ctx)?;
    let left = ctx.git().unmerged(ctx.dir())?;
    if !left.is_empty() {
        return Err(Fail::Code { code: FailureCode::ConflictsLeft, line: "conflicts are left".into(), files: left });
    }
    if !matches!(answer, Some(OpAnswer::Yes)) {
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
    let end = ctx.run(false, |r| ctx.git().proceed(&ctx.o.checkout.roots, &state, r))?;
    went_on(ctx, &state, before, end)
}

fn skip(ctx: &Ctx<'_>) -> Res {
    let state = the_state(ctx)?;
    let before = ctx.head()?;
    let end = ctx.run(false, |r| ctx.git().skip(&ctx.o.checkout.roots, &state, r))?;
    went_on(ctx, &state, before, end)
}

fn abort(ctx: &Ctx<'_>) -> Res {
    let state = the_state(ctx)?;
    match state {
        InProgress::Merge { squash: true, .. } => ctx.git().forget_squash(&ctx.o.checkout.roots)?,
        _ => drop(ctx.run(false, |r| ctx.git().abort(&ctx.o.checkout.roots, &state, r))?),
    }
    ctx.rt.git.end_wait(&ctx.o.checkout.roots);
    done()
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

fn mark_resolved(ctx: &Ctx<'_>, paths: &[String], answer: Option<&OpAnswer>) -> Res {
    if !matches!(answer, Some(OpAnswer::Yes)) {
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
    let mut kept = Vec::new();
    let mut named: Option<Vec<String>> = paths.map(<[String]>::to_vec);
    if let Some(paths) = paths {
        ctx.refuse_hidden(paths)?;
    } else if !staged {
        // Everything, but what Monolith never touches: then every other file by its name.
        let all = changes(ctx)?;
        if !all.kept_out.is_empty() {
            let mut files: Vec<String> = Vec::new();
            for (path, from, ..) in all.files {
                files.push(path);
                files.extend(from);
            }
            if files.is_empty() {
                return noted(kept_out(all.kept_out));
            }
            named = Some(files);
            kept = all.kept_out;
        }
    }
    let before = ctx.head()?;
    let new = NewStash { message, paths: named.as_deref(), staged };
    let Some(oid) = ctx.run(true, |r| ctx.git().stash_push(ctx.dir(), &new, r))? else { return noted(kept_out(kept)) };
    let label = ctx.git().stash_of(&ctx.o.checkout.roots, &oid)?.message;
    let mut entry = Entry::moved(label, before.clone(), before);
    entry.stash = Some(oid);
    entry.message = message.map(str::to_string);
    entry.stashed = named;
    ctx.record(Kind::StashPush, &entry);
    noted(kept_out(kept))
}

fn stash_apply(ctx: &Ctx<'_>, oid: &str, drop: bool, answer: Option<&OpAnswer>) -> Res {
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

fn undo_redo(ctx: &Ctx<'_>, way: Way, answer: Option<&OpAnswer>) -> Res {
    let (rt, git, c) = (ctx.rt, ctx.git(), &ctx.o.checkout);
    if let Some(state) = in_progress(ctx)? {
        return Err(unfinished(&state).into());
    }
    let head = ctx.head()?;
    let cand: Option<Candidate> = match way {
        Way::Undo => journal::undo_candidate(rt, git, c, &head)?,
        Way::Redo => journal::redo_candidate(rt, git, c, &head),
    };
    let Some(cand) = cand else {
        return Err(off(if way == Way::Undo { "nothing to undo" } else { "nothing to redo" }));
    };
    let pushed = match head.oid.as_deref() {
        Some(oid) if way == Way::Undo => {
            let header = git.status_read(ctx.dir(), true)?.header;
            if header.tracked { header.ahead == 0 } else { git.pushed(ctx.dir(), oid)? }
        }
        _ => false,
    };
    if let Some(why) = journal::blocked(git, c, &cand, way, pushed)? {
        return Err(off(match why {
            super::views::UndoOff::Pushed => "this commit is already pushed",
            super::views::UndoOff::Unfinished => "something is unfinished",
            super::views::UndoOff::Changed => "the files changed since",
            super::views::UndoOff::Nothing => "nothing to undo",
        }));
    }
    let label = format!("{} {}", if way == Way::Undo { "undo" } else { "redo" }, cand.kind.as_str());
    carried(ctx, answer, &label, || {
        let runner = |f: &mut dyn FnMut(&monolith_git::WriteRun<'_>) -> Result<(), GitError>| ctx.run(true, f);
        let stepped = journal::step(&ctx.writer(), &cand, way, &runner);
        let changed = match stepped {
            Ok(Stepped::Done(changed)) => changed,
            Ok(Stepped::InTheWay(paths)) => {
                return Ok(Outcome::Need(OpNeed::Overwritten { files: Vec::new(), untracked: paths }));
            }
            Err(journal::StepError::Moved) => return Err(off("HEAD moved meanwhile")),
            Err(journal::StepError::Conflicts) => {
                journal::stepped(rt, c, &cand, way, None);
                return noted(Some(OpNote::Stopped));
            }
            Err(journal::StepError::Git(e)) => return Err(Fail::Git(e)),
            Err(journal::StepError::Command(e)) => return Err(Fail::Command(e)),
        };
        journal::stepped(rt, c, &cand, way, changed.as_deref());
        // The message of a commit taken back goes into the draft.
        let undone = cand.entry.after.oid.as_deref().filter(|_| way == Way::Undo && cand.kind == Kind::Commit);
        let draft = match undone {
            Some(oid) => git.message_of(ctx.dir(), oid)?,
            None => None,
        };
        noted(draft.map(|message| OpNote::Draft { message }))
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
        | GitOp::Proceed
        | GitOp::Skip
        | GitOp::Abort => Act::Sequence,
        GitOp::TagCreate { message: Some(_), .. } => Act::Tag,
        GitOp::BranchRename { .. }
        | GitOp::BranchDelete { .. }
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
        GitOp::Fetch { .. } | GitOp::Prune { .. } => Act::Fetch,
        GitOp::Pull => Act::Sequence,
        GitOp::Push
        | GitOp::Publish
        | GitOp::ForcePush
        | GitOp::RemoteBranchDelete { .. }
        | GitOp::TagPush { .. }
        | GitOp::RemoteTagDelete { .. } => Act::Push,
        GitOp::SubmoduleUpdate { .. } | GitOp::Download { .. } => Act::Fetch,
    })
}

/// It may run hooks that make commits (`--no-verify` aside).
pub fn skips_hooks(op: &GitOp) -> bool {
    matches!(op, GitOp::Commit { skip_hooks: true, .. })
}

/// Runs a local operation.
pub fn run(ctx: &Ctx<'_>, op: &GitOp, answer: Option<&OpAnswer>) -> Res {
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
        GitOp::BranchCreate { name, start } => branch_create(ctx, name, start.as_deref(), answer),
        GitOp::BranchRename { from, to } => branch_rename(ctx, from, to),
        GitOp::BranchDelete { name } => branch_delete(ctx, name, answer),
        GitOp::BranchForward { name } => branch_forward(ctx, name, answer),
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
        GitOp::Rebase { onto } => rebase(ctx, onto),
        GitOp::CherryPick { commit, onto } => cherry_pick(ctx, commit, onto.as_deref(), answer),
        GitOp::Revert { commit } => revert(ctx, commit, answer),
        GitOp::Reset { commit, mode } => reset(ctx, commit, *mode, answer),
        GitOp::Proceed => proceed(ctx, answer),
        GitOp::Skip => skip(ctx),
        GitOp::Abort => abort(ctx),
        GitOp::Resolve { path, how } => resolve(ctx, path, how),
        GitOp::ResolveReset { path } => {
            ctx.refuse_hidden(std::slice::from_ref(path))?;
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
        | GitOp::Publish
        | GitOp::ForcePush
        | GitOp::RemoteBranchDelete { .. }
        | GitOp::TagPush { .. }
        | GitOp::RemoteTagDelete { .. }
        | GitOp::SubmoduleUpdate { .. }
        | GitOp::Download { .. } => super::net::run(ctx, op, answer),
        // The removal takes its classes itself (`ops::worktree_remove`).
        GitOp::WorktreeRemove { .. } => Err(invalid("a worktree is removed after its checks").into()),
    }
}
