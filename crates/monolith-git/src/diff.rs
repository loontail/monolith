//! One file's diff, in the bytes git compares: hunks with
//! line numbers, and a `rev` that says whether the same change is still there.
//!
//! Nothing is decoded here: the caller decodes what it shows, and line picks work on bytes.
//!
//! A diff is of one file: git takes a folder's name for everything in it, also files that are
//! never shown. Patches of other files are passed over, and with nothing else it is no file.

use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::checkout::Checkout;
use crate::checks::{is_commit_id, path_refusal};
use crate::discover;
use crate::errors::FailureCode;
use crate::invocation::Kind;
use crate::native_path;
use crate::run::{Git, GitError, LONG_READ_TIMEOUT, MAX_STDOUT};
use crate::status::SubmoduleChange;

/// Kept of a diff's text; the rest is cut (`truncated`), but counts for the `rev`.
pub const MAX_TEXT: usize = 4 << 20;
/// Kept of a diff's lines.
pub const MAX_LINES: usize = 60_000;
/// Context lines asked for at most (a whole file).
pub const MAX_CONTEXT: u32 = 1_000_000;
/// The size of a file that becomes additions (untracked, or before the first commit).
const MAX_ADDED: u64 = MAX_TEXT as u64;

/// Which diff of a file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source<'a> {
    /// The work tree against HEAD.
    Work { path: &'a str, from: Option<&'a str> },
    /// The work tree against the index.
    Unstaged { path: &'a str, from: Option<&'a str> },
    /// The index against HEAD.
    Staged { path: &'a str, from: Option<&'a str> },
    /// A file git does not track: all added.
    Untracked { path: &'a str },
    /// A commit against its first parent.
    Commit { id: &'a str, path: &'a str, from: Option<&'a str> },
    /// A run of commits together: `id` against the first parent of `oldest` (nothing, where
    /// `oldest` has no parent here).
    Range { oldest: &'a str, id: &'a str, path: &'a str, from: Option<&'a str> },
    /// A stash against what it was made on.
    Stash { oid: &'a str, path: &'a str, from: Option<&'a str> },
    /// A file in conflict: the work tree against HEAD.
    Conflict { path: &'a str },
}

impl<'a> Source<'a> {
    pub fn path(&self) -> &'a str {
        match self {
            Source::Work { path, .. }
            | Source::Unstaged { path, .. }
            | Source::Staged { path, .. }
            | Source::Untracked { path }
            | Source::Commit { path, .. }
            | Source::Range { path, .. }
            | Source::Stash { path, .. }
            | Source::Conflict { path } => path,
        }
    }

    pub fn from(&self) -> Option<&'a str> {
        match self {
            Source::Work { from, .. }
            | Source::Unstaged { from, .. }
            | Source::Staged { from, .. }
            | Source::Commit { from, .. }
            | Source::Range { from, .. }
            | Source::Stash { from, .. } => *from,
            Source::Untracked { .. } | Source::Conflict { .. } => None,
        }
    }

    /// The diff reads the file in the work tree.
    pub fn reads_work_tree(&self) -> bool {
        matches!(
            self,
            Source::Work { .. } | Source::Unstaged { .. } | Source::Untracked { .. } | Source::Conflict { .. }
        )
    }

    /// The diff is of two trees of git's objects (a commit, a run of commits, a stash): its paths
    /// are never a file's on disk, so they may be named as no folder here could hold them.
    pub fn of_objects(&self) -> bool {
        matches!(self, Source::Commit { .. } | Source::Range { .. } | Source::Stash { .. })
    }

    /// Why git is not given its paths; `None` where it is.
    pub fn refusal(&self) -> Option<&'static str> {
        let objects = self.of_objects();
        path_refusal(self.path(), objects).or_else(|| self.from().and_then(|f| path_refusal(f, objects)))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineKind {
    Context,
    Added,
    Removed,
}

/// One line of a hunk.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Line {
    pub kind: LineKind,
    /// 1-based line numbers on each side.
    pub old: Option<u32>,
    pub new: Option<u32>,
    /// Without its line feed; a carriage return before it is still there.
    pub text: Vec<u8>,
    /// The file ends here without a line feed.
    pub no_newline: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Hunk {
    pub old_start: u32,
    pub new_start: u32,
    /// What git shows after the second `@@`.
    pub section: Vec<u8>,
    pub lines: Vec<Line>,
}

/// What a diff is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum What {
    Text,
    Binary,
    Submodule,
    /// A partial clone without the content.
    NotDownloaded,
    /// No change of the content (a mode change or a rename may still be there).
    Empty,
}

/// One file's diff.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileDiff {
    pub what: What,
    /// The old path of a rename or copy, when git paired them.
    pub from: Option<String>,
    /// Stands for the changed lines with their sides and numbers: the same whatever the
    /// context, another one as soon as a changed line differs.
    pub rev: String,
    pub hunks: Vec<Hunk>,
    /// The diff goes on.
    pub truncated: bool,
    pub old_mode: Option<String>,
    pub new_mode: Option<String>,
    /// The objects compared (`None` for "there is none" and for the work tree).
    pub old_oid: Option<String>,
    pub new_oid: Option<String>,
    /// Sizes of a binary file's sides.
    pub old_size: Option<u64>,
    pub new_size: Option<u64>,
    pub submodule: Option<SubmoduleChange>,
}

fn empty(what: What) -> FileDiff {
    FileDiff {
        what,
        from: None,
        rev: String::new(),
        hunks: Vec::new(),
        truncated: false,
        old_mode: None,
        new_mode: None,
        old_oid: None,
        new_oid: None,
        old_size: None,
        new_size: None,
        submodule: None,
    }
}

/// `-12,3` or `-12`: the start and the count.
fn range(text: &str) -> Option<(u32, u32)> {
    match text.split_once(',') {
        Some((start, count)) => Some((start.parse().ok()?, count.parse().ok()?)),
        None => Some((text.parse().ok()?, 1)),
    }
}

/// `@@ -1,2 +3,4 @@ section`.
fn hunk_header(line: &[u8]) -> Option<(u32, u32, u32, u32, Vec<u8>)> {
    let rest = line.strip_prefix(b"@@ -")?;
    let end = rest.windows(3).position(|w| w == b" @@")?;
    let ranges = std::str::from_utf8(&rest[..end]).ok()?;
    let (old, new) = ranges.split_once(" +")?;
    let (old_start, old_count) = range(old)?;
    let (new_start, new_count) = range(new)?;
    let section = rest[end + 3..].strip_prefix(b" ").unwrap_or(&rest[end + 3..]);
    Some((old_start, old_count, new_start, new_count, section.to_vec()))
}

fn nothing(oid: &str) -> bool {
    oid.bytes().all(|b| b == b'0')
}

/// Reads a patch as it arrives.
struct Parser {
    partial: Vec<u8>,
    diff: FileDiff,
    hash: Sha256,
    /// Lines still to come in the hunk, per side.
    left: (u32, u32),
    /// The next line's numbers.
    at: (u32, u32),
    /// The last line kept or hashed may be told that it has no line feed.
    last: Option<LineKind>,
    kept_lines: usize,
    kept_bytes: usize,
    changed: bool,
    binary: bool,
    submodule: bool,
    /// The first lines of the patches it may read; any when there are none.
    only: Vec<String>,
    /// In a patch of another file.
    skipping: bool,
    /// There was a patch of the file, and one of another.
    own: bool,
    foreign: bool,
}

/// A name in the first line of a patch: in quotes when it holds a quote or a backslash.
pub(crate) fn quoted(prefix: &str, name: &str) -> String {
    if !name.contains(['"', '\\']) {
        return format!("{prefix}{name}");
    }
    format!("\"{prefix}{}\"", name.replace('\\', "\\\\").replace('"', "\\\""))
}

/// The first lines a patch of one file may have: its name on both sides, or the old one and the
/// new one; the old one alone when git did not pair them.
fn first_lines(path: &str, from: Option<&str>) -> Vec<String> {
    let line = |old: &str, new: &str| format!("diff --git {} {}", quoted("a/", old), quoted("b/", new));
    let mut out = vec![line(path, path)];
    if let Some(from) = from {
        out.extend([line(from, path), line(from, from)]);
    }
    out
}

impl Parser {
    /// Reads patches of this file only.
    fn of(path: &str, from: Option<&str>) -> Parser {
        Parser { only: first_lines(path, from), ..Parser::new() }
    }

    fn new() -> Parser {
        Parser {
            partial: Vec::new(),
            diff: empty(What::Empty),
            hash: Sha256::new(),
            left: (0, 0),
            at: (0, 0),
            last: None,
            kept_lines: 0,
            kept_bytes: 0,
            changed: false,
            binary: false,
            submodule: false,
            only: Vec::new(),
            skipping: false,
            own: false,
            foreign: false,
        }
    }

    /// Nothing more can come: its patch is over, and the file has no other name.
    fn is_done(&self) -> bool {
        self.skipping && self.own && self.only.len() == 1
    }

    fn feed(&mut self, bytes: &[u8]) {
        for piece in bytes.split_inclusive(|b| *b == b'\n') {
            match piece.split_last() {
                Some((b'\n', body)) => {
                    if self.partial.is_empty() {
                        self.line(body);
                    } else {
                        let mut line = std::mem::take(&mut self.partial);
                        line.extend_from_slice(body);
                        self.line(&line);
                    }
                }
                _ => self.partial.extend_from_slice(piece),
            }
        }
    }

    fn finish(mut self) -> FileDiff {
        if !self.partial.is_empty() {
            let line = std::mem::take(&mut self.partial);
            self.line(&line);
        }
        for part in [&self.diff.old_mode, &self.diff.new_mode] {
            self.hash.update(part.as_deref().unwrap_or("-"));
        }
        if self.binary || self.submodule {
            for part in [&self.diff.old_oid, &self.diff.new_oid] {
                self.hash.update(part.as_deref().unwrap_or("-"));
            }
        }
        self.diff.rev = self.hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        self.diff.what = if self.submodule {
            What::Submodule
        } else if self.binary {
            What::Binary
        } else if self.changed {
            What::Text
        } else {
            What::Empty
        };
        if self.diff.what != What::Text {
            self.diff.hunks.clear();
        }
        self.diff
    }

    fn line(&mut self, line: &[u8]) {
        if self.skipping {
            // Every line of a patch that could hold text of the file starts with another byte.
            if line.starts_with(b"diff --git ") {
                self.header(line);
            }
            return;
        }
        if self.left != (0, 0) {
            return self.body(line);
        }
        if line.starts_with(b"\\") {
            return self.no_newline();
        }
        if let Some((old, old_count, new, new_count, section)) = hunk_header(line) {
            self.left = (old_count, new_count);
            self.at = (old, new);
            if !self.diff.truncated {
                self.diff.hunks.push(Hunk { old_start: old, new_start: new, section, lines: Vec::new() });
            }
            return;
        }
        self.header(line);
    }

    fn header(&mut self, line: &[u8]) {
        if line.starts_with(b"diff --git ") {
            self.skipping = !self.only.is_empty() && !self.only.iter().any(|first| first.as_bytes() == line);
            self.foreign |= self.skipping;
            self.own |= !self.skipping;
            return;
        }
        let text = String::from_utf8_lossy(line);
        if let Some(mode) = text.strip_prefix("old mode ") {
            self.diff.old_mode = Some(mode.to_string());
        } else if let Some(mode) = text.strip_prefix("new mode ") {
            self.diff.new_mode = Some(mode.to_string());
        } else if let Some(mode) = text.strip_prefix("deleted file mode ") {
            self.diff.old_mode = Some(mode.to_string());
            self.submodule |= mode == "160000";
        } else if let Some(mode) = text.strip_prefix("new file mode ") {
            self.diff.new_mode = Some(mode.to_string());
            self.submodule |= mode == "160000";
        } else if let Some(rest) = text.strip_prefix("index ") {
            let (oids, mode) = rest.split_once(' ').unwrap_or((rest, ""));
            self.submodule |= mode == "160000";
            if let Some((old, new)) = oids.split_once("..") {
                let known = |o: &str| (!nothing(o)).then(|| o.to_string());
                // The two patches of a changed type: the old side of the first, the new of the
                // second.
                self.diff.old_oid = self.diff.old_oid.take().or(known(old));
                self.diff.new_oid = known(new).or(self.diff.new_oid.take());
            }
        } else if let Some(from) = text.strip_prefix("rename from ").or_else(|| text.strip_prefix("copy from ")) {
            self.diff.from = Some(unquoted(from));
        } else if text.starts_with("Binary files ") && text.ends_with(" differ") {
            self.binary = true;
        }
    }

    fn body(&mut self, line: &[u8]) {
        let (mark, text) = match line.split_first() {
            Some((mark, text)) => (*mark, text),
            // An empty context line some settings strip to nothing.
            None => (b' ', line),
        };
        let kind = match mark {
            b'+' => LineKind::Added,
            b'-' => LineKind::Removed,
            b'\\' => return self.no_newline(),
            _ => LineKind::Context,
        };
        if self.submodule {
            self.subproject(kind, text);
        }
        let (old, new) = match kind {
            LineKind::Context => (Some(self.at.0), Some(self.at.1)),
            LineKind::Removed => (Some(self.at.0), None),
            LineKind::Added => (None, Some(self.at.1)),
        };
        if old.is_some() {
            self.at.0 += 1;
            self.left.0 = self.left.0.saturating_sub(1);
        }
        if new.is_some() {
            self.at.1 += 1;
            self.left.1 = self.left.1.saturating_sub(1);
        }
        if kind != LineKind::Context {
            self.changed = true;
            self.hash.update([mark]);
            self.hash.update(old.or(new).unwrap_or(0).to_le_bytes());
            self.hash.update((text.len() as u64).to_le_bytes());
            self.hash.update(text);
        }
        self.last = Some(kind);
        if self.kept_lines >= MAX_LINES || self.kept_bytes + text.len() > MAX_TEXT {
            self.diff.truncated = true;
        }
        if self.diff.truncated {
            return;
        }
        self.kept_lines += 1;
        self.kept_bytes += text.len();
        if let Some(h) = self.diff.hunks.last_mut() {
            h.lines.push(Line { kind, old, new, text: text.to_vec(), no_newline: false });
        }
    }

    fn no_newline(&mut self) {
        match self.last {
            Some(LineKind::Context) | None => {}
            Some(_) => self.hash.update(b"\\"),
        }
        if !self.diff.truncated
            && let Some(line) = self.diff.hunks.last_mut().and_then(|h| h.lines.last_mut())
        {
            line.no_newline = true;
        }
    }

    /// `Subproject commit <id>`.
    fn subproject(&mut self, kind: LineKind, text: &[u8]) {
        let text = String::from_utf8_lossy(text);
        let Some(id) = text.strip_prefix("Subproject commit ") else { return };
        let change = self.diff.submodule.get_or_insert(SubmoduleChange { from: None, to: None, dirty: false });
        match kind {
            LineKind::Removed => change.from = Some(id.to_string()),
            LineKind::Added => change.to = Some(id.to_string()),
            LineKind::Context => {}
        }
    }
}

/// A path git quoted (control characters, quotes and backslashes): `"a\tb"`.
fn unquoted(text: &str) -> String {
    let Some(inner) = text.strip_prefix('"').and_then(|t| t.strip_suffix('"')) else { return text.to_string() };
    let mut out: Vec<u8> = Vec::new();
    let mut bytes = inner.bytes().peekable();
    while let Some(b) = bytes.next() {
        if b != b'\\' {
            out.push(b);
            continue;
        }
        match bytes.next() {
            Some(b'n') => out.push(b'\n'),
            Some(b't') => out.push(b'\t'),
            Some(b'r') => out.push(b'\r'),
            Some(d @ b'0'..=b'7') => {
                let mut value = u32::from(d - b'0');
                for _ in 0..2 {
                    if let Some(d) = bytes.next_if(|d| (b'0'..=b'7').contains(d)) {
                        value = value * 8 + u32::from(d - b'0');
                    }
                }
                out.push(u8::try_from(value & 0xff).unwrap_or(b'?'));
            }
            Some(other) => out.push(other),
            None => {}
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A diff that adds every line of `bytes`.
fn additions(bytes: &[u8], truncated: bool) -> FileDiff {
    if bytes.contains(&0) {
        let mut diff = empty(What::Binary);
        diff.new_size = Some(bytes.len() as u64);
        diff.rev = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
        return diff;
    }
    let mut parser = Parser::new();
    parser.diff.new_mode = Some("100644".into());
    let lines = bytes.split_inclusive(|b| *b == b'\n').count();
    if lines > 0 {
        parser.line(format!("@@ -0,0 +1,{lines} @@").as_bytes());
        for line in bytes.split_inclusive(|b| *b == b'\n') {
            let body = line.strip_suffix(b"\n").unwrap_or(line);
            let mut patched = Vec::with_capacity(body.len() + 1);
            patched.push(b'+');
            patched.extend_from_slice(body);
            parser.line(&patched);
            if body.len() == line.len() {
                parser.no_newline();
            }
        }
    }
    let mut diff = parser.finish();
    diff.truncated |= truncated;
    diff
}

/// A file of the work tree, up to the cap and whether there is more. `None` when it is no
/// plain file. Never through a link that leads out of `top`.
fn work_file(top: &Path, path: &str) -> Result<Option<(Vec<u8>, u64)>, GitError> {
    use std::io::Read;
    let full = top.join(native_path(path));
    let meta = std::fs::symlink_metadata(&full)?;
    if !meta.is_file() {
        return Ok(None);
    }
    if !crate::path_within(&std::fs::canonicalize(&full)?, &std::fs::canonicalize(top)?) {
        return Err(GitError::Invalid("the file is outside the repository".into()));
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&full)?.take(MAX_ADDED).read_to_end(&mut bytes)?;
    Ok(Some((bytes, meta.len())))
}

/// Before the subcommand: a patch that always has the same form.
const FORM: &[&str] = &["-c", "diff.suppressBlankEmpty=false", "--literal-pathspecs"];

const FLAGS: &[&str] = &[
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--full-index",
    "--no-relative",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--inter-hunk-context=0",
    "--submodule=short",
    "--ignore-submodules=dirty",
];

impl Git {
    /// The diff of one file with `context` lines around each change.
    pub fn diff(&self, checkout: &Checkout, source: &Source<'_>, context: u32) -> Result<FileDiff, GitError> {
        let (path, from) = (source.path(), source.from());
        if let Some(why) = source.refusal() {
            return Err(GitError::Invalid(why.into()));
        }
        let top = &checkout.roots.top_level;
        let unified = format!("-U{}", context.min(MAX_CONTEXT));
        // The patch of the file; `None` when there were patches of other files only.
        let ask = |command: &[&str], revs: &[&str], renames: &str| -> Result<Option<FileDiff>, GitError> {
            let mut args: Vec<&str> = FORM.to_vec();
            args.extend(command);
            args.extend(FLAGS);
            args.extend([renames, &unified]);
            args.extend(revs);
            args.push("--");
            args.extend(from);
            args.push(path);
            let mut parser = Parser::of(path, from);
            let mut taken = 0usize;
            let spec = self.read_spec(top, &args).limit(LONG_READ_TIMEOUT);
            let out = self.stream(spec, &mut |bytes| {
                taken += bytes.len();
                parser.feed(bytes);
                let over = taken > MAX_STDOUT;
                if over || parser.is_done() { ControlFlow::Break(()) } else { ControlFlow::Continue(()) }
            })?;
            if out.stopped {
                parser.diff.truncated |= !parser.is_done();
            } else if !out.success() {
                let e = out.failure();
                if e.cause() == Some(FailureCode::NotDownloaded) {
                    return Ok(Some(empty(What::NotDownloaded)));
                }
                return Err(e);
            }
            if parser.foreign && !parser.own {
                return Ok(None);
            }
            let mut diff = parser.finish();
            if diff.what == What::Binary {
                self.sizes(top, source, &mut diff)?;
            }
            self.with_lfs(checkout, source, diff).map(Some)
        };
        let find = |command: &[&str], revs: &[&str]| -> Result<Option<FileDiff>, GitError> {
            match ask(command, revs, "-M")? {
                // In a folder of that name git may have found the file it was renamed to.
                None => ask(command, revs, "--no-renames"),
                found => Ok(found),
            }
        };
        let no_file = || GitError::Invalid("not one file of the repository".into());
        let run = |command: &[&str], revs: &[&str]| find(command, revs)?.ok_or_else(no_file);
        match source {
            Source::Untracked { .. } => self.added_file(top, path),
            Source::Work { .. } | Source::Conflict { .. } => {
                if !self.born(top)? {
                    return self.added_file(top, path);
                }
                let diff = find(&["diff"], &["HEAD"])?;
                let nothing = |d: &FileDiff| d.what == What::Empty && d.old_mode.is_none() && d.new_mode.is_none();
                if diff.as_ref().is_none_or(nothing) && self.is_untracked(top, path)? {
                    return self.added_file(top, path);
                }
                self.with_work(top, path, diff.ok_or_else(no_file)?)
            }
            Source::Unstaged { .. } => self.with_work(top, path, run(&["diff"], &[])?),
            Source::Staged { .. } => run(&["diff", "--cached"], &[]),
            Source::Commit { id, .. } => {
                if !is_commit_id(id) {
                    return Err(GitError::Invalid("not a commit id".into()));
                }
                match self.parent(top, id, 1)? {
                    Some(parent) => run(&["diff-tree", "-r", "-p", "--no-commit-id"], &[&parent, id]),
                    None => run(&["diff-tree", "-r", "-p", "--no-commit-id", "--root"], &[id]),
                }
            }
            Source::Range { oldest, id, .. } => {
                if !is_commit_id(oldest) || !is_commit_id(id) {
                    return Err(GitError::Invalid("not a commit id".into()));
                }
                let base = self.base_of(top, oldest)?;
                run(&["diff-tree", "-r", "-p", "--no-commit-id"], &[&base, id])
            }
            Source::Stash { oid, .. } => {
                if !is_commit_id(oid) {
                    return Err(GitError::Invalid("not a stash".into()));
                }
                let base = self.parent(top, oid, 1)?.ok_or_else(|| GitError::Invalid("the stash is gone".into()))?;
                let diff = run(&["diff-tree", "-r", "-p", "--no-commit-id"], &[&base, oid])?;
                if diff.what == What::Empty
                    && diff.old_mode.is_none()
                    && let Some(untracked) = self.parent(top, oid, 3)?
                {
                    // Untracked files are in a commit of their own.
                    return run(&["diff-tree", "-r", "-p", "--no-commit-id", "--root"], &[&untracked]);
                }
                Ok(diff)
            }
        }
    }

    /// A submodule's diff with the work in it that is not committed there.
    fn with_work(&self, top: &Path, path: &str, mut diff: FileDiff) -> Result<FileDiff, GitError> {
        let unchanged = diff.what == What::Empty && discover::has_git(&top.join(native_path(path)));
        if diff.what != What::Submodule && !(unchanged && self.is_gitlink(top, path)?) {
            return Ok(diff);
        }
        // What cannot be asked is not known to hold any.
        let work = self.submodule_work(top, path).ok().flatten().unwrap_or_default();
        match &mut diff.submodule {
            Some(state) => state.dirty = work.any(),
            None if work.any() => {
                diff.what = What::Submodule;
                diff.submodule = Some(SubmoduleChange { from: work.head.clone(), to: work.head, dirty: true });
            }
            None => {}
        }
        Ok(diff)
    }

    /// A file git does not track and does not ignore.
    pub(crate) fn is_untracked(&self, top: &Path, path: &str) -> Result<bool, GitError> {
        let args = ["--literal-pathspecs", "ls-files", "-z", "--others", "--exclude-standard", "--", path];
        let out = self.read(top, &args)?;
        Ok(out.split(|b| *b == 0).any(|p| p == path.as_bytes()))
    }

    fn added_file(&self, top: &Path, path: &str) -> Result<FileDiff, GitError> {
        match work_file(top, path) {
            Ok(Some((bytes, size))) => {
                let mut diff = additions(&bytes, size > MAX_ADDED);
                if diff.what == What::Binary {
                    diff.new_size = Some(size);
                }
                Ok(diff)
            }
            Ok(None) => Ok(empty(What::Binary)),
            Err(GitError::Io(e)) if e.kind() == std::io::ErrorKind::NotFound => Ok(empty(What::Empty)),
            Err(e) => Err(e),
        }
    }

    /// The `n`th parent of a commit.
    pub fn parent(&self, dir: &Path, id: &str, n: u32) -> Result<Option<String>, GitError> {
        let spec = format!("{id}^{n}^{{commit}}");
        let out = self.run(dir, &["rev-parse", "--verify", "--quiet", "--end-of-options", &spec], Kind::Read)?;
        Ok(out.success().then(|| out.text()).filter(|p| is_commit_id(p)))
    }

    /// What a run of commits from `oldest` is compared with: its first parent, or the empty tree
    /// where it has none here (the first commit, or a shallow clone's last).
    pub(crate) fn base_of(&self, dir: &Path, oldest: &str) -> Result<String, GitError> {
        match self.parent(dir, oldest, 1)? {
            Some(parent) => Ok(parent),
            None => self.empty_tree(dir),
        }
    }

    /// The id of the tree with nothing in it, in the repository's own hash.
    fn empty_tree(&self, dir: &Path) -> Result<String, GitError> {
        let spec = self.read_spec(dir, &["hash-object", "-t", "tree", "--stdin"]).stdin(Vec::new());
        let id = self.execute(spec)?.ok()?.text();
        if is_commit_id(&id) {
            Ok(id)
        } else {
            Err(GitError::Parse { command: "hash-object".into(), detail: "not an object id".into() })
        }
    }

    /// The sizes of a binary file's sides.
    fn sizes(&self, top: &Path, source: &Source<'_>, diff: &mut FileDiff) -> Result<(), GitError> {
        let ids: Vec<&String> = diff.old_oid.iter().chain(&diff.new_oid).collect();
        let mut sizes = std::collections::HashMap::new();
        if !ids.is_empty() {
            let mut input = String::new();
            for id in &ids {
                input.push_str(id);
                input.push('\n');
            }
            let spec = self
                .read_spec(top, &["cat-file", "--batch-check=%(objectname) %(objectsize)"])
                .stdin(input.into_bytes());
            for line in self.execute(spec)?.text().lines() {
                if let Some((id, size)) = line.split_once(' ')
                    && let Ok(size) = size.parse::<u64>()
                {
                    sizes.insert(id.to_string(), size);
                }
            }
        }
        diff.old_size = diff.old_oid.as_ref().and_then(|id| sizes.get(id).copied());
        diff.new_size = diff.new_oid.as_ref().and_then(|id| sizes.get(id).copied());
        if source.reads_work_tree() && diff.new_size.is_none() {
            let file: PathBuf = top.join(native_path(source.path()));
            diff.new_size = std::fs::symlink_metadata(file).ok().filter(|m| m.is_file()).map(|m| m.len());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;
    use crate::testing::{commit_all, conflict, git, git_ok, git_try, head, init_repo, snapshot, with_env};

    fn shown(diff: &FileDiff) -> Vec<String> {
        diff.hunks
            .iter()
            .flat_map(|h| &h.lines)
            .map(|l| {
                let mark = match l.kind {
                    LineKind::Context => ' ',
                    LineKind::Added => '+',
                    LineKind::Removed => '-',
                };
                let n = |n: Option<u32>| n.map_or("_".to_string(), |n| n.to_string());
                let end = if l.no_newline { "\\" } else { "" };
                format!("{mark}{}:{} {}{end}", n(l.old), n(l.new), String::from_utf8_lossy(&l.text))
            })
            .collect()
    }

    fn patch(raw: &[u8], chunk: usize) -> FileDiff {
        let mut p = Parser::new();
        raw.chunks(chunk).for_each(|c| p.feed(c));
        p.finish()
    }

    #[test]
    fn patches_parse_in_any_split_and_content_that_looks_like_headers_is_content() {
        let raw = b"diff --git a/x b/x\nindex 1111..2222 100644\n--- a/x\n+++ b/x\n\
@@ -1,4 +1,5 @@ fn main()\n one\n--- a/x\n+++ b/x\n+@@ -1 +1 @@\n \n-diff --git\n+last\n\\ No newline at end of file\n\
@@ -10 +12 @@\n-old\r\n+new\r\n";
        for chunk in [1, 5, 4096] {
            let d = patch(raw, chunk);
            assert_eq!(
                shown(&d),
                [
                    " 1:1 one",
                    "-2:_ -- a/x",
                    "+_:2 ++ b/x",
                    "+_:3 @@ -1 +1 @@",
                    " 3:4 ",
                    "-4:_ diff --git",
                    "+_:5 last\\",
                    "-10:_ old\r",
                    "+_:12 new\r",
                ]
            );
            assert_eq!((d.hunks.len(), d.hunks[0].section.as_slice()), (2, &b"fn main()"[..]));
            assert_eq!((d.what, d.old_oid.as_deref(), d.new_oid.as_deref()), (What::Text, Some("1111"), Some("2222")));
        }
    }

    #[test]
    fn the_rev_stands_for_the_changed_lines_whatever_the_context() {
        let with = b"@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n";
        let without = b"@@ -2 +2 @@\n-b\n+B\n";
        let moved = b"@@ -3 +3 @@\n-b\n+B\n";
        let other = b"@@ -2 +2 @@\n-b\n+C\n";
        let ended = b"@@ -2 +2 @@\n-b\n+B\n\\ No newline at end of file\n";
        let rev = |raw: &[u8]| patch(raw, 64).rev;
        assert_eq!(rev(with), rev(without));
        for different in [&moved[..], other, ended] {
            assert_ne!(rev(with), rev(different));
        }
        assert_eq!(rev(with).len(), 64);
    }

    #[test]
    fn long_diffs_are_cut_and_still_have_their_rev() {
        let many = |last: &str| {
            let mut raw = format!("@@ -0,0 +1,{} @@\n", MAX_LINES + 2);
            for i in 0..=MAX_LINES {
                raw.push_str(&format!("+{i}\n"));
            }
            raw.push_str(&format!("+{last}\n"));
            patch(raw.as_bytes(), 64 << 10)
        };
        let (a, b) = (many("x"), many("y"));
        assert!(a.truncated);
        assert_eq!(a.hunks[0].lines.len(), MAX_LINES);
        assert_ne!(a.rev, b.rev, "a line past the cut counts");
        let wide = format!("@@ -0,0 +1,3 @@\n+{0}\n+{0}\n+{0}\n", "x".repeat(MAX_TEXT / 2));
        let d = patch(wide.as_bytes(), 64 << 10);
        assert!(d.truncated && d.hunks[0].lines.len() == 2);
    }

    #[test]
    fn a_patch_is_of_one_file_under_its_names() {
        let read = |line: &str| {
            let mut p = Parser::of("new name", Some("old name"));
            p.feed(format!("{line}\n").as_bytes());
            p.foreign
        };
        for own in
            ["diff --git a/new name b/new name", "diff --git a/old name b/new name", "diff --git a/old name b/old name"]
        {
            assert!(!read(own), "{own}");
        }
        for other in ["diff --git a/new name/x b/new name/x", "diff --git a/x b/new name", "diff --git \"a/x\" b/x"] {
            assert!(read(other), "{other}");
        }
        assert_eq!(first_lines("a\"b\\c", None), ["diff --git \"a/a\\\"b\\\\c\" \"b/a\\\"b\\\\c\""]);
        // What looks like a first line inside a hunk is its text.
        let mut p = Parser::of("x", None);
        p.feed(b"diff --git a/x b/x\n@@ -1 +1 @@\n-diff --git a/y b/y\n+x\n");
        assert!(!p.foreign && !p.is_done());
        // Patches of others are passed over, and nothing of them is kept.
        let raw = b"diff --git a/x/y b/x/y\ndeleted file mode 160000\nBinary files a and b differ\n\
@@ -1 +0,0 @@\n-diff --git a/x b/x\n\
diff --git a/x b/x\nnew file mode 100644\n@@ -0,0 +1 @@\n+own\n\
diff --git a/x/z b/x/z\n@@ -0,0 +1 @@\n+theirs\n";
        for size in [1, 7, 1000] {
            let mut p = Parser::of("x", None);
            raw.chunks(size).for_each(|c| p.feed(c));
            assert!(p.foreign && p.own && p.is_done());
            let d = p.finish();
            assert_eq!((d.what, shown(&d)), (What::Text, vec!["+_:1 own".to_string()]), "{size}");
            assert_eq!((d.old_mode, d.new_mode.as_deref()), (None, Some("100644")));
        }
    }

    #[test]
    fn a_name_that_was_a_file_and_is_a_folder_is_shown_and_the_other_way_round() {
        let Some(r) = repo() else { return };
        // What is staged, and the same as a commit.
        let of = |path: &'static str| {
            let d = r.diff(Source::Staged { path, from: None });
            commit_all(&r.git, &r.dir, "changed");
            let id = head(&r.git, &r.dir);
            assert_eq!(r.diff(Source::Commit { id: &id, path, from: None }), d, "{path}");
            shown(&d)
        };
        let add = || git_ok(&r.git, &r.dir, &["add", "-A"]);
        r.write("a.txt", b"one\ntwo\n");
        commit_all(&r.git, &r.dir, "file");
        // A file becomes a folder, with files that are never shown.
        std::fs::remove_file(r.dir.join("a.txt")).unwrap();
        std::fs::create_dir(r.dir.join("a.txt")).unwrap();
        for name in ["b", "secret"] {
            r.write(&format!("a.txt/{name}"), b"other\n");
        }
        add();
        assert_eq!(of("a.txt"), ["-1:_ one", "-2:_ two"]);
        // The folder becomes a file again.
        std::fs::remove_dir_all(r.dir.join("a.txt")).unwrap();
        r.write("a.txt", b"three\n");
        let work = r.diff(Source::Work { path: "a.txt", from: None });
        assert_eq!(shown(&work), ["+_:1 three"], "untracked yet");
        add();
        assert_eq!(of("a.txt"), ["+_:1 three"]);
        // Git takes the file in the folder for where the file went.
        std::fs::remove_file(r.dir.join("a.txt")).unwrap();
        std::fs::create_dir(r.dir.join("a.txt")).unwrap();
        r.write("a.txt/b", b"three\n");
        add();
        assert_eq!(of("a.txt"), ["-1:_ three"]);
        let id = head(&r.git, &r.dir);
        let moved = r.diff(Source::Commit { id: &id, path: "a.txt/b", from: Some("a.txt") });
        assert_eq!((moved.what, moved.from.as_deref()), (What::Empty, Some("a.txt")));
        // A submodule becomes a folder.
        let sub = init_repo(&r.git, &r.dir.join("sub"));
        add();
        commit_all(&r.git, &r.dir, "submodule");
        let at = head(&r.git, &sub);
        std::fs::remove_dir_all(sub.join(".git")).unwrap();
        git_ok(&r.git, &r.dir, &["rm", "-q", "--cached", "sub"]);
        add();
        let gone = r.diff(Source::Staged { path: "sub", from: None });
        assert_eq!((gone.what, gone.submodule.unwrap().from), (What::Submodule, Some(at)));
    }

    #[test]
    fn quoted_paths_are_unquoted() {
        assert_eq!(unquoted("plain name"), "plain name");
        assert_eq!(unquoted(r#""a\tb\"c\\d""#), "a\tb\"c\\d");
        assert_eq!(unquoted(r#""\303\274""#), "ü");
    }

    struct Repo {
        _tmp: tempfile::TempDir,
        git: Git,
        dir: PathBuf,
    }

    impl Repo {
        fn diff(&self, source: Source<'_>) -> FileDiff {
            self.git.diff(&self.git.checkout(&self.dir).unwrap(), &source, 3).unwrap()
        }

        fn write(&self, path: &str, text: &[u8]) {
            std::fs::write(self.dir.join(path), text).unwrap();
        }
    }

    fn repo() -> Option<Repo> {
        let git = git()?;
        let tmp = crate::testing::tempdir();
        let dir = init_repo(&git, &tmp.path().join("repo"));
        Some(Repo { _tmp: tmp, git, dir })
    }

    #[test]
    fn every_source_of_one_file() {
        let Some(r) = repo() else { return };
        r.write("f.txt", b"a\nb\nc\n");
        commit_all(&r.git, &r.dir, "f");
        r.write("f.txt", b"a\nSTAGED\nc\n");
        git_ok(&r.git, &r.dir, &["add", "f.txt"]);
        r.write("f.txt", b"a\nSTAGED\nc\nwork\n");
        r.write("new.txt", b"one\ntwo");
        let before = snapshot(&r.dir.join(".git"));
        assert_eq!(
            shown(&r.diff(Source::Staged { path: "f.txt", from: None })),
            [" 1:1 a", "-2:_ b", "+_:2 STAGED", " 3:3 c"]
        );
        let unstaged = r.diff(Source::Unstaged { path: "f.txt", from: None });
        assert_eq!(shown(&unstaged).last().map(String::as_str), Some("+_:4 work"));
        assert_eq!(
            shown(&r.diff(Source::Work { path: "f.txt", from: None })),
            [" 1:1 a", "-2:_ b", "+_:2 STAGED", " 3:3 c", "+_:4 work"]
        );
        let new = r.diff(Source::Untracked { path: "new.txt" });
        assert_eq!(shown(&new), ["+_:1 one", "+_:2 two\\"]);
        assert_eq!(new.what, What::Text);
        // Against HEAD it is all added too; an ignored file, or none, is no change.
        assert_eq!(r.diff(Source::Work { path: "new.txt", from: None }), new);
        r.write("x.local", b"ignored\n");
        for path in ["x.local", "README.md", "never was"] {
            assert_eq!(r.diff(Source::Work { path, from: None }).what, What::Empty, "{path}");
        }
        std::fs::remove_file(r.dir.join("x.local")).unwrap();
        let id = head(&r.git, &r.dir);
        let commit = r.diff(Source::Commit { id: &id, path: "f.txt", from: None });
        assert_eq!(shown(&commit), ["+_:1 a", "+_:2 b", "+_:3 c"]);
        assert_eq!(commit.new_mode.as_deref(), Some("100644"));
        // A root commit, and a file the commit did not touch.
        let root = git_ok(&r.git, &r.dir, &["rev-list", "--max-parents=0", "HEAD"]);
        assert_eq!(r.diff(Source::Commit { id: &root, path: "README.md", from: None }).what, What::Text);
        assert_eq!(r.diff(Source::Commit { id: &id, path: "README.md", from: None }).what, What::Empty);
        assert_eq!(snapshot(&r.dir.join(".git")), before, "a read touched the git folder");
        // Refused before anything runs.
        let c = r.git.checkout(&r.dir).unwrap();
        // A folder is no file, whatever is in it.
        git_ok(&r.git, &r.dir, &["add", "new.txt"]);
        r.write("src/lib.rs", b"changed\n");
        for source in [
            Source::Unstaged { path: "src", from: None },
            Source::Work { path: "src", from: None },
            Source::Commit { id: &root, path: "src", from: None },
        ] {
            let refused = r.git.diff(&c, &source, 3).unwrap_err();
            assert!(matches!(refused, GitError::Invalid(_)), "{source:?}: {refused}");
        }
        // Nothing of the folder comes with a file either.
        r.write("f.txt", b"changed\n");
        let only = r.diff(Source::Unstaged { path: "f.txt", from: Some("src") });
        assert!(shown(&only).iter().any(|l| l.contains("changed")));
        assert_eq!(r.git.diff(&c, &Source::Unstaged { path: "f.txt", from: None }, 3).unwrap(), only);
        git_ok(&r.git, &r.dir, &["add", "src"]);
        assert!(r.git.diff(&c, &Source::Staged { path: "src", from: None }, 3).is_err());
        for bad in ["../x", "C:/x", ".git/config"] {
            assert!(r.git.diff(&c, &Source::Unstaged { path: bad, from: None }, 3).is_err(), "{bad}");
        }
        // A name, never an option.
        assert_eq!(r.diff(Source::Unstaged { path: "-p", from: None }).what, What::Empty);
        assert!(r.git.diff(&c, &Source::Commit { id: "HEAD", path: "f.txt", from: None }, 3).is_err());
        assert!(r.git.diff(&c, &Source::Stash { oid: "stash@{0}", path: "f.txt", from: None }, 3).is_err());
        assert_eq!(r.diff(Source::Untracked { path: "gone.txt" }).what, What::Empty);
    }

    #[test]
    fn a_run_of_commits_is_one_diff_from_the_parent_of_its_oldest() {
        let Some(r) = repo() else { return };
        let root = head(&r.git, &r.dir);
        r.write("f.txt", b"a\nb\nc\n");
        commit_all(&r.git, &r.dir, "f");
        let base = head(&r.git, &r.dir);
        let mut run = Vec::new();
        // Changed, changed back and changed again; a file added then taken away; one renamed.
        for (text, step) in [(&b"a\nB\nc\n"[..], "one"), (b"a\nb\nc\n", "two"), (b"A\nb\nc\n", "three")] {
            r.write("f.txt", text);
            if step == "one" {
                r.write("gone.txt", b"for a while\n");
                std::fs::rename(r.dir.join("README.md"), r.dir.join("READ.md")).unwrap();
            }
            if step == "two" {
                std::fs::remove_file(r.dir.join("gone.txt")).unwrap();
            }
            commit_all(&r.git, &r.dir, step);
            run.push(head(&r.git, &r.dir));
        }
        let (oldest, newest) = (run[0].as_str(), run[2].as_str());
        let range = |path, from| r.diff(Source::Range { oldest, id: newest, path, from });
        assert_eq!(shown(&range("f.txt", None)), ["-1:_ a", "+_:1 A", " 2:2 b", " 3:3 c"]);
        let all = r.git.diff(
            &r.git.checkout(&r.dir).unwrap(),
            &Source::Range { oldest, id: newest, path: "f.txt", from: None },
            3,
        );
        assert_eq!(all.unwrap().rev, range("f.txt", None).rev);
        assert_eq!(range("gone.txt", None).what, What::Empty);
        let moved = range("READ.md", Some("README.md"));
        assert_eq!((moved.what, moved.from.as_deref()), (What::Empty, Some("README.md")));
        // The files of the run together, as git counts them.
        let (files, cut) = r.git.range_read(&r.dir, oldest, newest).unwrap();
        let listed: Vec<(String, char, Option<u32>)> =
            files.iter().map(|f| (f.path.clone(), f.letter, f.added)).collect();
        assert_eq!(listed, [("READ.md".to_string(), 'R', Some(0)), ("f.txt".to_string(), 'M', Some(1))]);
        assert_eq!((files[0].from.as_deref(), cut), (Some("README.md"), false));
        // One commit is a run of one: its own diff.
        let one = Source::Range { oldest: &run[1], id: &run[1], path: "f.txt", from: None };
        let own = Source::Commit { id: &run[1], path: "f.txt", from: None };
        assert_eq!(r.diff(one), r.diff(own));
        assert_eq!(r.git.range_read(&r.dir, &base, &base).unwrap().0.len(), 1);
        // From the first commit everything is added.
        let whole = r.diff(Source::Range { oldest: &root, id: newest, path: "f.txt", from: None });
        assert_eq!(shown(&whole), ["+_:1 A", "+_:2 b", "+_:3 c"]);
        let (files, _) = r.git.range_read(&r.dir, &root, newest).unwrap();
        assert!(files.iter().all(|f| f.letter == 'A') && files.iter().any(|f| f.path == "src/lib.rs"));
        // Ids only, never a name or a range git would read.
        let c = r.git.checkout(&r.dir).unwrap();
        for (oldest, id) in [("HEAD~2", newest), (oldest, "HEAD"), ("--all", newest)] {
            let refused = r.git.diff(&c, &Source::Range { oldest, id, path: "f.txt", from: None }, 3).unwrap_err();
            assert!(matches!(refused, GitError::Invalid(_)), "{oldest} {id}: {refused}");
            assert!(matches!(r.git.range_read(&r.dir, oldest, id), Err(GitError::Invalid(_))));
        }
    }

    #[test]
    fn the_context_decides_what_is_around_a_change() {
        let Some(r) = repo() else { return };
        let text: String = (1..=40).map(|i| format!("line {i}\n")).collect();
        r.write("f.txt", text.as_bytes());
        commit_all(&r.git, &r.dir, "f");
        r.write("f.txt", text.replace("line 5\n", "LINE 5\n").replace("line 30\n", "LINE 30\n").as_bytes());
        let c = r.git.checkout(&r.dir).unwrap();
        let of = |context: u32| r.git.diff(&c, &Source::Unstaged { path: "f.txt", from: None }, context).unwrap();
        let (three, whole, none) = (of(3), of(u32::MAX), of(0));
        assert_eq!((three.hunks.len(), whole.hunks.len(), none.hunks.len()), (2, 1, 2));
        assert_eq!(whole.hunks[0].lines.len(), 42);
        assert_eq!((none.hunks[0].lines.len(), none.hunks[0].old_start), (2, 5));
        assert!(three.rev == whole.rev && whole.rev == none.rev);
    }

    #[test]
    fn renames_modes_binaries_types_and_deletions() {
        let Some(r) = repo() else { return };
        r.write("pic.bin", &[0u8, 1, 2, 3]);
        r.write("run.sh", b"#!/bin/sh\necho\n");
        r.write("long.txt", "a line\n".repeat(30).as_bytes());
        commit_all(&r.git, &r.dir, "files");
        git_ok(&r.git, &r.dir, &["mv", "long.txt", "moved file.txt"]);
        git_ok(&r.git, &r.dir, &["update-index", "--chmod=+x", "run.sh"]);
        r.write("pic.bin", &[0u8, 9, 9, 9, 9, 9]);
        std::fs::remove_file(r.dir.join("README.md")).unwrap();
        let moved = r.diff(Source::Staged { path: "moved file.txt", from: Some("long.txt") });
        assert_eq!((moved.what, moved.from.as_deref()), (What::Empty, Some("long.txt")));
        let mode = r.diff(Source::Staged { path: "run.sh", from: None });
        assert_eq!(
            (mode.what, mode.old_mode.as_deref(), mode.new_mode.as_deref()),
            (What::Empty, Some("100644"), Some("100755"))
        );
        let pic = r.diff(Source::Unstaged { path: "pic.bin", from: None });
        assert_eq!((pic.what, pic.old_size, pic.new_size), (What::Binary, Some(4), Some(6)));
        let gone = r.diff(Source::Unstaged { path: "README.md", from: None });
        assert_eq!((shown(&gone), gone.old_mode.as_deref()), (vec!["-1:_ # test".to_string()], Some("100644")));
        r.write("fresh.bin", &[1u8, 0, 2]);
        let fresh = r.diff(Source::Untracked { path: "fresh.bin" });
        assert_eq!((fresh.what, fresh.new_size), (What::Binary, Some(3)));
    }

    #[test]
    fn line_ends_and_bytes_are_kept_as_git_compares_them() {
        let Some(r) = repo() else { return };
        // CRLF in the repository, Latin-1 bytes, no line feed at the end.
        r.write("crlf.txt", b"a\r\nb\r\n");
        r.write("latin.txt", b"caf\xe9\nx\n");
        commit_all(&r.git, &r.dir, "bytes");
        r.write("crlf.txt", b"a\r\nB\r\nc");
        r.write("latin.txt", b"caf\xe9!\nx\n");
        let crlf = r.diff(Source::Unstaged { path: "crlf.txt", from: None });
        let texts: Vec<&[u8]> = crlf.hunks[0].lines.iter().map(|l| l.text.as_slice()).collect();
        assert_eq!(texts, [&b"a\r"[..], b"b\r", b"B\r", b"c"]);
        assert!(crlf.hunks[0].lines[3].no_newline && !crlf.hunks[0].lines[1].no_newline);
        let latin = r.diff(Source::Unstaged { path: "latin.txt", from: None });
        assert_eq!(latin.hunks[0].lines[0].text, b"caf\xe9");
    }

    #[test]
    fn stashes_with_tracked_and_untracked_files() {
        let Some(r) = repo() else { return };
        r.write("README.md", b"# test\nstashed\n");
        r.write("new.txt", b"new\n");
        git_ok(&r.git, &r.dir, &["stash", "push", "-q", "--include-untracked"]);
        let oid = git_ok(&r.git, &r.dir, &["rev-parse", "stash@{0}"]);
        let tracked = r.diff(Source::Stash { oid: &oid, path: "README.md", from: None });
        assert_eq!(shown(&tracked), [" 1:1 # test", "+_:2 stashed"]);
        let new = r.diff(Source::Stash { oid: &oid, path: "new.txt", from: None });
        assert_eq!(shown(&new), ["+_:1 new"]);
        assert_eq!(r.diff(Source::Stash { oid: &oid, path: "src/lib.rs", from: None }).what, What::Empty);
    }

    #[test]
    fn a_conflict_is_the_work_tree_against_head() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let dir = conflict(&git, &tmp.path().join("repo"));
        assert!(!git_try(&git, &dir, &["merge", "side"]));
        let d = git.diff(&git.checkout(&dir).unwrap(), &Source::Conflict { path: "f.txt" }, 3).unwrap();
        assert!(shown(&d).contains(&"+_:2 <<<<<<< HEAD".to_string()), "{:?}", shown(&d));
    }

    #[test]
    fn before_the_first_commit_everything_is_added() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let dir = tmp.path().join("new");
        std::fs::create_dir_all(&dir).unwrap();
        git_ok(&git, &dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a.txt"), "a\n").unwrap();
        git_ok(&git, &dir, &["add", "a.txt"]);
        let c = git.checkout(&dir).unwrap();
        for source in [Source::Work { path: "a.txt", from: None }, Source::Staged { path: "a.txt", from: None }] {
            assert_eq!(shown(&git.diff(&c, &source, 3).unwrap()), ["+_:1 a"], "{source:?}");
        }
    }

    #[test]
    fn submodules_show_the_commits_they_moved_between() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let lib = init_repo(&git, &tmp.path().join("lib"));
        let old = head(&git, &lib);
        let dir = init_repo(&git, &tmp.path().join("repo"));
        let url = lib.display().to_string();
        git_ok(&git, &dir, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &url, "lib"]);
        commit_all(&git, &dir, "submodule");
        let sub = dir.join("lib");
        std::fs::write(sub.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &sub, "in the submodule");
        std::fs::write(sub.join("README.md"), "dirty\n").unwrap();
        let d = git.diff(&git.checkout(&dir).unwrap(), &Source::Unstaged { path: "lib", from: None }, 3).unwrap();
        assert_eq!(d.what, What::Submodule);
        let s = d.submodule.unwrap();
        assert_eq!((s.from, s.to, s.dirty), (Some(old), Some(head(&git, &sub)), true));
        assert!(d.hunks.is_empty());
    }

    #[test]
    fn a_partial_clone_says_what_is_not_downloaded_and_fetches_nothing() {
        let Some(git) = with_env(&[]) else { return };
        let tmp = crate::testing::tempdir();
        let src = init_repo(&git, &tmp.path().join("src"));
        git_ok(&git, &src, &["config", "uploadpack.allowFilter", "true"]);
        std::fs::write(src.join("README.md"), "# two\n").unwrap();
        commit_all(&git, &src, "two");
        let url = format!("file://{}", src.display().to_string().replace('\\', "/"));
        git_ok(&git, tmp.path(), &["clone", "-q", "--filter=blob:none", &url, "part"]);
        let part = tmp.path().join("part");
        let id = head(&git, &part);
        let before = snapshot(&part.join(".git"));
        let d = git
            .diff(&git.checkout(&part).unwrap(), &Source::Commit { id: &id, path: "README.md", from: None }, 3)
            .unwrap();
        assert_eq!(d.what, What::NotDownloaded);
        assert_eq!(snapshot(&part.join(".git")), before, "a read downloaded something");
    }

    /// A commit made where a folder holds any name: its files are diffed and read from git's
    /// objects, also with a name no Windows folder holds; the work tree's side says why not.
    #[test]
    fn a_commits_names_no_windows_folder_holds_are_read_from_its_objects() {
        let Some(r) = repo() else { return };
        let names = ["docs/EDD: Practice Booking.md", "docs/what?.md", "docs/dots.", "docs/CON", "docs/a<b>|\"c\".md"];
        r.write("blob.txt", b"one\ntwo\n");
        let blob = git_ok(&r.git, &r.dir, &["hash-object", "-w", "blob.txt"]);
        std::fs::remove_file(r.dir.join("blob.txt")).unwrap();
        for name in names {
            let entry = format!("100644,{blob},{name}");
            git_ok(&r.git, &r.dir, &["-c", "core.protectNTFS=false", "update-index", "--add", "--cacheinfo", &entry]);
        }
        git_ok(&r.git, &r.dir, &["commit", "-q", "-m", "made elsewhere"]);
        let id = head(&r.git, &r.dir);
        let before = snapshot(&r.dir.join(".git"));
        for path in names {
            let commit = r.diff(Source::Commit { id: &id, path, from: None });
            assert_eq!(shown(&commit), ["+_:1 one", "+_:2 two"], "{path}");
            let range = r.diff(Source::Range { oldest: &id, id: &id, path, from: None });
            assert_eq!(range, commit, "{path}");
        }
        let c = r.git.checkout(&r.dir).unwrap();
        let named = names[0];
        let bytes = r.git.blob(&c, &crate::blob::BlobSide::Commit { id: &id, path: named }).unwrap();
        assert_eq!(bytes, b"one\ntwo\n");
        for path in names {
            let (history, _) = r.git.file_history(&r.dir, path, Some(&id), 0).unwrap();
            assert_eq!(history.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), [id.as_str()], "{path}");
        }
        assert_eq!(snapshot(&r.dir.join(".git")), before, "a read touched the git folder");
        // On Windows, where the work tree would be read, it is not, and says why; where a folder
        // holds the name, it is read as any other's (the file is not there: it was never written).
        fn says<T: std::fmt::Debug>(e: Result<T, GitError>) -> String {
            match e {
                Err(GitError::Invalid(why)) => why,
                other => panic!("{other:?}"),
            }
        }
        let work = r.git.diff(&c, &Source::Work { path: named, from: None }, 3);
        let head = r.git.blob(&c, &crate::blob::BlobSide::Head { path: named });
        if crate::HOLDS_COLON {
            assert_eq!(shown(&work.unwrap()), ["-1:_ one", "-2:_ two"]);
            assert_eq!(head.unwrap(), b"one\ntwo\n");
        } else {
            assert!(says(work).contains("commits only"));
            assert!(says(head).contains("commits only"));
        }
        // A step out of the repository is refused for commits too.
        assert!(r.git.diff(&c, &Source::Commit { id: &id, path: "docs/../x", from: None }, 3).is_err());
    }

    /// Where a folder holds a name with `:` (macOS), such a file of the work tree is diffed,
    /// staged, read from the index, unstaged and discarded as any other; `1:x.md` is its own file,
    /// never stage 1 of `x.md` beside it.
    #[test]
    fn a_work_trees_names_with_a_colon_are_files_as_any_other_where_a_folder_holds_them() {
        use crate::blob::BlobSide;
        use crate::testing::go;
        if !crate::HOLDS_COLON {
            return;
        }
        let Some(r) = repo() else { return };
        let named = "docs/EDD: Practice Booking.md";
        std::fs::create_dir_all(r.dir.join("docs")).unwrap();
        r.write("x.md", b"x\n");
        commit_all(&r.git, &r.dir, "x");
        r.write(named, b"# Practice booking\n");
        r.write("1:x.md", b"one\n");
        let c = r.git.checkout(&r.dir).unwrap();
        assert_eq!(shown(&r.diff(Source::Untracked { path: named })), ["+_:1 # Practice booking"]);
        assert_eq!(shown(&r.diff(Source::Work { path: "1:x.md", from: None })), ["+_:1 one"]);
        let paths = [named.to_string(), "1:x.md".to_string()];
        r.git.stage(&r.dir, &paths, &go().run()).unwrap();
        let staged = git_ok(&r.git, &r.dir, &["diff", "--cached", "--name-only", "-z"]);
        let mut staged: Vec<&str> = staged.split('\0').filter(|p| !p.is_empty()).collect();
        staged.sort_unstable();
        assert_eq!(staged, ["1:x.md", named]);
        assert_eq!(shown(&r.diff(Source::Staged { path: "1:x.md", from: None })), ["+_:1 one"]);
        assert_eq!(shown(&r.diff(Source::Staged { path: named, from: None })), ["+_:1 # Practice booking"]);
        assert_eq!(r.git.blob(&c, &BlobSide::Index { path: "1:x.md" }).unwrap(), b"one\n");
        assert_eq!(r.git.blob(&c, &BlobSide::Index { path: "x.md" }).unwrap(), b"x\n");
        r.write("1:x.md", b"one\ntwo\n");
        assert_eq!(shown(&r.diff(Source::Unstaged { path: "1:x.md", from: None })), [" 1:1 one", "+_:2 two"]);
        // Discarded from the index's version; the file beside it is left as it was.
        r.git.restore_files(&r.dir, &["1:x.md".to_string()], &go().run()).unwrap();
        assert_eq!(std::fs::read(r.dir.join("1:x.md")).unwrap(), b"one\n");
        assert_eq!(std::fs::read(r.dir.join("x.md")).unwrap(), b"x\n");
        r.git.unstage(&r.dir, &paths, &go().run()).unwrap();
        assert_eq!(git_ok(&r.git, &r.dir, &["diff", "--cached", "--name-only"]), "");
        assert_eq!(shown(&r.diff(Source::Untracked { path: "1:x.md" })), ["+_:1 one"]);
    }

    #[test]
    fn untracked_files_are_not_read_through_a_link_out_of_the_repository() {
        let Some(r) = repo() else { return };
        let outside = r.dir.parent().unwrap().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("x.txt"), "x\n").unwrap();
        crate::testing::link(&r.dir.join("linked"), &outside);
        let c = r.git.checkout(&r.dir).unwrap();
        assert!(r.git.diff(&c, &Source::Untracked { path: "linked/x.txt" }, 3).is_err());
    }
}
